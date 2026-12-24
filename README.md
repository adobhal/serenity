# Serenity — Warehouse Republic Operations Platform

Greenfield **TypeScript** monorepo that replaces legacy `whrep-admin`. It is the operational layer between **Extensiv (WMS)**, **Bill.com (AR)**, and Warehouse Republic’s warehouses and customers: dock scheduling, outbound PODs, FBA removals, billing projects, local invoices, customer portal, RBAC, and a pluggable **WMS event stream** for future billing automation.

For product scope, workflows, and handover detail, see [`specification.md`](./specification.md).

| Surface | Local URL | Production hostname |
| --- | --- | --- |
| Staff app | http://localhost:5173 | `admin.warehouserepublic.com` |
| Customer portal | http://localhost:5174 | `portal.warehouserepublic.com` |
| API | http://localhost:3001 (`/api/v1`) | Same-origin `/api` behind each app (nginx) |

---

## Stack

| Layer | Choice |
| --- | --- |
| Monorepo | **pnpm** workspaces + **Turborepo** |
| Runtime | **Node.js** ≥ 22 (CI uses 24) |
| API | **Fastify**, **Zod**, **OpenAPI 3.1** (`/api/v1`) |
| Data | **PostgreSQL 16**, **Drizzle ORM**, explicit SQL migrations |
| Sessions / cache / queues / streams | **Redis 7** (sessions, CSRF, BullMQ, Redis Streams) |
| Background work | **BullMQ** worker (exports, nightly Dropbox CSV, WMS classifier, maintenance) |
| Web | **React 19**, **Vite**, **React Router**, **TanStack Query**, **Ant Design** |
| Auth | Redis-backed sessions, `httpOnly` cookies, CSRF; **Argon2id** + legacy Django hash verify; optional **Google** staff SSO; scoped **API keys** for integrations |
| Files | **S3-compatible** storage (MinIO locally, R2/S3 in prod) |
| Tests | **Vitest** (unit + API route tests), **Playwright** (e2e) |
| CI | **GitHub Actions** — typecheck, lint, OpenAPI drift check, build, test, e2e |

---

## Repository layout

```text
apps/
  api/                 Fastify API — staff, portal, health, WMS ingestion
  worker/              BullMQ jobs + batched WMS event-stream consumer
  staff-web/           Internal operations SPA
  customer-portal/     Customer-facing SPA
packages/
  contracts/           Zod schemas, RBAC catalog, seed profiles, shared constants
  events/              EventStream adapter (Redis Streams today; Kafka/SQS-ready)
  db/                  Drizzle schema, migrations, seeds, legacy data importer
  api-client/          Typed HTTP client generated from OpenAPI
  ui/                  Shared Ant Design shell, auth helpers, global CSS
infra/
  docker-compose.yml   Postgres, Redis, Mailpit, MinIO (+ bucket init)
  Dockerfile.*         API, worker, static web images
  nginx.conf           Reverse proxy pattern for production
e2e/                   Playwright specs (auth, health, portal shell)
```

---

## Prerequisites

- **Node.js** ≥ 22 and **pnpm** 10.15 (see `packageManager` in root `package.json`)
- **Docker** (or local Postgres 16, Redis 7, and S3-compatible storage)

---

## Local development

### 1. Environment and infrastructure

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
pnpm install
pnpm db:migrate
pnpm db:seed
```

Default database: `postgres://whrep:whrep@localhost:5432/whrep`

### 2. Run apps

Start all dev processes (**API, worker, staff-web, and customer-portal**) in parallel via Turborepo:

```bash
pnpm dev
```

Or run an individual service (for example, the worker standalone for async CSV exports, nightly backups, WMS stream consumption, and orphan POD cleanup):

```bash
pnpm --filter @whrep/worker dev
```

| Service | Port | Notes |
| --- | --- | --- |
| API | 3001 | `GET /api/v1/health/live`, `GET /api/v1/health/ready` |
| Worker | — | BullMQ scheduler (`whrep-scheduled`) + Redis Streams WMS consumer |
| Staff web | 5173 | Proxies `/api` → API with `X-App-Surface: staff` |
| Customer portal | 5174 | Proxies `/api` → API with `X-App-Surface: portal` |
| Mailpit UI | 8025 | SMTP `localhost:1025` — invites & resets |
| MinIO | 9000 (API), 9001 (console) | Bucket `whrep-pod` created by compose init |

### 3. Seed admin (local & CI)

After `pnpm db:seed`, a full **Operations Admin** exists:

| Field | Default |
| --- | --- |
| Email | `admin@warehouserepublic.com` |
| Password | `ChangeMeAdmin#2026` |

Override with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` before seeding.

The seed also synchronizes the **permission catalog**, five **system profiles** (`Operations Admin`, `Warehouse Operator`, `Billing Specialist`, `Read-only Staff`, `Customer Viewer`), and default **billing categories**. Warehouses are dynamic (never hardcoded); set comma-separated `SEED_WAREHOUSES` if you want initial warehouses seeded automatically, or create them in the Staff app.

To populate realistic local **sample data and demo users** across all profiles, warehouse scopes, and customer portal accounts (idempotent):

```bash
pnpm db:seed:sample
```

### 4. Optional: legacy data import

```bash
LEGACY_DATABASE_URL=postgres://... pnpm db:import
```

Currently imports **warehouses** and **customers** and resets PostgreSQL sequences (supports `--dry-run`); remaining legacy tables are tracked in [`docs/MIGRATION.md`](./docs/MIGRATION.md).

---

## Product features (implemented)

High-level map of what ships in this repo:

- **Users & access** — Profiles, page-level permissions, warehouse scoping, invites/password reset, API keys, audit logging, Google staff SSO (when configured).
- **Master data** — Dynamic warehouses, customers (with Bill.com customer linking), portal user management.
- **Operations** — Inbounds (dock overlap warnings, list views), outbounds (POD upload with magic-byte checks & secure download), FBA removals, SKUs, concurrent-safe receipts.
- **Billing** — Projects, trucking (list filters e.g. `sent_to_bill`), local invoices, two-phase **Bill.com** v2/v3 push, catalog management, Extensiv charge CSV export, WMS event ingestion foundation + classifier worker.
- **Staff UX** — Operations **snapshot** strip on list routes (shared contracts for tile hrefs), **Jobs & integrations** (`/access/jobs`), shared `@whrep/ui` shell with **AppShellGate** (no unauthenticated chrome flash).
- **Customer portal** — Scoped APIs and SPA; post-login landing respects `/auth/me` `landing_path`.
- **Reports & prospects** — Staff reporting endpoints and prospect evaluation workflow (email notifications when configured).

Integrations (Bill.com, Extensiv, Dropbox, Mailgun) are **server-side only**; credentials live in env / secret manager — never in git.

---

## API contract & client

OpenAPI is exported from the API and drives the typed client:

```bash
pnpm openapi:generate    # export openapi.json + regenerate api-client types
pnpm openapi:check       # CI: fail if generated artifacts are stale
```

Shared request/response shapes and permission codes live in `@whrep/contracts`. Cross-app helpers (e.g. operations summary paths, CSV formatters) are tested there so staff UI and API stay aligned.

---

## Testing

### Unit and package tests

```bash
pnpm test
```

Runs **Vitest** across all workspace packages (contracts, db schema smoke, api-client, API lib + route tests, worker, `@whrep/ui`, staff-web integration tests). Customer portal currently has no Vitest files (`passWithNoTests`).

### Coverage gate (shared pure logic)

```bash
pnpm test:coverage
```

Enforces **≥ 90%** lines/statements on a deliberate subset: contracts, api-client HTTP layer, API security/export/list helpers, UI shell gate, worker export scoping. Full route handlers and React pages are covered by route/integration/e2e tests instead.

### API smoke against real Postgres

```bash
RUN_DB_SMOKE=1 DATABASE_URL=postgres://whrep:whrep@localhost:5432/whrep \
  SESSION_SECRET=dev-only-change-in-production-min-32-chars \
  CSRF_SECRET=dev-only-csrf-secret-change-in-production \
  pnpm --filter @whrep/api test src/routes/smoke.integration.test.ts
```

### End-to-end (Playwright)

```bash
pnpm e2e:install   # once per machine — Chromium
pnpm e2e
```

Global setup runs `pnpm db:migrate` and `pnpm db:seed` (warns locally if DB is down). Playwright starts the API plus staff and portal Vite dev servers. CI uses `whrep_test` on Postgres service containers with the seed admin credentials above.

Current e2e coverage: portal login shell, staff login + seed admin → Inbounds, protected-route redirects, staff health via proxy.

---

## Quality checks (same as CI)

```bash
pnpm typecheck
pnpm lint
pnpm format:check   # optional: pnpm format
pnpm build
pnpm test
pnpm test:coverage  # recommended before merging shared-logic changes
```

---

## Security model (summary)

- **Browser apps** use same-origin `/api` with **Redis sessions** (60 min sliding idle, 12 hr absolute), `httpOnly` cookie (`__Host-whrep_sid` when `COOKIE_SECURE=true`, `whrep_sid` in local HTTP), **`X-CSRF-Token`** on mutating requests, and per-hostname isolation (`X-App-Surface: staff` vs `portal`).
- **Passwords**: Argon2id for new hashes; legacy Django `pbkdf2_sha256` verified on login then rehashed.
- **RBAC**: Fine-grained permission codes; middleware enforces staff vs customer and warehouse scope on data routes.
- **Files**: PODs stored in private object storage (`customers/` prefix); downloads require authorization (no public buckets).
- **Machine traffic**: Scoped Bearer API keys, plus per-connection HMAC-SHA256 webhook signatures on WMS ingestion (`POST /api/v1/integrations/wms/:connectionId/events`).

---

## Deployment notes

- Build production images from `infra/Dockerfile.api`, `infra/Dockerfile.worker`, and `infra/Dockerfile.web`.
- Terminate TLS and route `admin.*` / `portal.*` to static assets while proxying `/api` to the API service (`infra/nginx.conf` is the reference).
- Set strong `SESSION_SECRET`, `CSRF_SECRET`, and `COOKIE_SECURE=true` in production.
- Run at least one **worker** replica for queued exports and scheduled jobs.

---

## Documentation

| Document | Purpose |
| --- | --- |
| [`specification.md`](./specification.md) | Authoritative product & workflow spec |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Setup, PR checklist, package map |
| [`SECURITY.md`](./SECURITY.md) | Vulnerability reporting & hardening |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Engineering architecture overview |
| [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | Staging/production deployment |
| [`docs/MIGRATION.md`](./docs/MIGRATION.md) | Legacy whrep-admin cutover |
| [`AGENTS.md`](./AGENTS.md) | Cursor / automation agent guide |
| [`.env.example`](./.env.example) | Configuration keys & local defaults |
| [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) | CI pipeline |

---

## License

Proprietary — see [`LICENSE`](./LICENSE). Warehouse Republic internal use.