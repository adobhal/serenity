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
| Data | **PostgreSQL 16** (optional read replica), **Drizzle ORM**, explicit numbered SQL migrations (`0001`–`0004`) |
| Sessions / cache / queues / streams | **Redis 7** (sessions, CSRF, BullMQ, Redis Streams) |
| Background work | **BullMQ** 6 worker (exports, nightly Dropbox CSV, WMS classifier, maintenance) |
| Web | **React 19**, **Vite** 8, **TypeScript** 6, **React Router**, **TanStack Query**, **Ant Design** 6 (`@vitejs/plugin-react` 6) |
| Auth | Redis-backed sessions, `httpOnly` cookies, CSRF; **Argon2id** + legacy Django hash verify; optional **Google** staff SSO; scoped **API keys** for integrations |
| Files | **S3-compatible** storage (MinIO locally, R2/S3 in prod) |
| Tests | **Vitest** 3 (unit + API route tests), **Playwright** (e2e), **ESLint** 10 |
| CI | **GitHub Actions** (`checkout` v7, `setup-node` v7, `pnpm/action-setup` v6) — typecheck, lint, OpenAPI drift check, build, test, e2e |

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

Default database: `postgres://whrep:whrep@localhost:5432/whrep` (Docker Compose binds local services to `127.0.0.1`).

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

- **Users & access** — Profiles, page-level permissions, warehouse scoping, opaque single-use invites/password reset, API keys (session-created), audit logging, Google Workspace staff SSO (`hd`-enforced when configured).
- **Master data** — Dynamic warehouses, customers (with Bill.com customer linking and paginated server-typeahead lookup), portal user management.
- **Operations** — Inbounds (debounced dock overlap warnings, list views), outbounds (POD upload with magic-byte checks & secure download), FBA removals, batched SKU sync with ownership validation, concurrent-safe receipts (`FOR SHARE`), and bounded sync/async CSV exports (15,000-row sync cap; >62-day or unbounded list views queue async jobs).
- **Billing** — Projects, trucking (list filters e.g. `sent_to_bill`), local invoices with WMS `billable-charges` attachment and Reconcile Push UI, two-phase **Bill.com** v2/v3 push, catalog management, Extensiv charge CSV export, WMS event ingestion + batched classifier worker (60s master-data cache, consumer-group `pending + lag` backpressure, `XAUTOCLAIM` reclamation, DLQ reprocessing).
- **Observability** — Slow-request logging (≥2s), DB pool readiness metrics on `/api/v1/health/ready`, and periodic BullMQ queue metrics in the worker.
- **Staff UX** — Operations **snapshot** strip on list routes (parallel read-replica queries, shared contracts for tile hrefs), **Jobs & integrations** (`/access/jobs`, accessible to export-only staff scoped to own jobs), shared `@whrep/ui` shell with **AppShellGate** (no unauthenticated chrome flash).
- **Customer portal** — Scoped APIs (shared filter helpers, internal fields like `charges` excluded) and SPA; post-login landing respects `/auth/me` `landing_path`.
- **Reports & prospects** — Staff reporting endpoints (with automatic async export queuing) and multi-step prospect evaluation workflow (email notifications when configured).

Integrations (Bill.com, Extensiv, Dropbox, Mailgun) are **server-side only**; credentials live in env / secret manager — never in git.

---

## API contract & client

OpenAPI is exported from the API and drives the typed client:

```bash
pnpm openapi:generate    # export openapi.json + regenerate api-client types
pnpm openapi:check       # CI: fail if generated artifacts are stale
```

Shared request/response shapes and permission codes live in `@whrep/contracts` and are registered as OpenAPI 3.1 component schemas (`registerOpenApiSchemas`). In production, `GET /openapi.json` requires staff authentication. Cross-app helpers (e.g. operations summary paths, CSV formatters) are tested in `@whrep/contracts` so staff UI and API stay aligned.

---

## Development harness (agents & contributors)

Optimized for **small vertical slices** and **cheap verification** (see [`AGENTS.md`](./AGENTS.md) and [`docs/MODULE_MAP.md`](./docs/MODULE_MAP.md)).

| Step | Action |
| --- | --- |
| 1 | Anchor work to [`specification.md`](./specification.md) + a row in [`docs/MODULE_MAP.md`](./docs/MODULE_MAP.md) (domain → API → UI → permissions). |
| 2 | Implement contracts → DB migration (if needed) → API → OpenAPI → staff/portal UI → worker (if async). |
| 3 | Verify with **`pnpm verify:quick`** (typecheck, lint, OpenAPI drift, unit tests — **no e2e**). |
| 4 | Run **`pnpm e2e`** before merge when auth, routing, or portal/staff shell behavior changes. |

```bash
pnpm verify:quick    # same gates as scripts/verify-quick.sh
```

During iteration, prefer **`pnpm --filter @whrep/<package> test`** over full monorepo test runs.

---

## Testing

### Unit and package tests

```bash
pnpm test
```

Runs **Vitest** across all workspace packages (contracts, events, db schema smoke, api-client, API lib + route tests, worker, `@whrep/ui`, staff-web, and customer-portal integration tests).

### Coverage gate (shared pure logic)

```bash
pnpm test:coverage
```

Enforces **≥ 90%** lines/statements on a deliberate subset: contracts, api-client HTTP layer, API security/export/list helpers, UI shell gate, worker export scoping. Full route handlers and React pages are covered by route/integration/e2e tests instead.

### API smoke against real Postgres

```bash
RUN_DB_SMOKE=1 DATABASE_URL=postgres://whrep:whrep@localhost:5432/whrep \
  SESSION_SECRET=dev-only-change-in-production-min-32-chars \
  pnpm --filter @whrep/api test src/routes/smoke.integration.test.ts
```

### End-to-end (Playwright)

```bash
pnpm e2e:install   # once per machine — Chromium
pnpm e2e
```

Global setup runs `pnpm db:migrate` and `pnpm db:seed:sample` (warns locally if DB is down). Playwright starts the API plus staff and portal Vite dev servers. CI uses `whrep_test` on Postgres service containers with the seed admin credentials above.

Current e2e coverage: portal login shell, authenticated customer portal login + portal inbounds API redaction (`charges` excluded), staff login + seed admin → Inbounds, protected-route redirects, staff health via proxy.

---

## Quality checks

**Fast loop (most feature PRs):**

```bash
pnpm verify:quick
```

**Full CI parity (before merge to `main`):**

```bash
pnpm typecheck
pnpm lint
pnpm format:check   # optional: pnpm format
pnpm openapi:check
pnpm build
pnpm test
pnpm test:coverage  # recommended when changing shared pure logic
pnpm e2e            # Postgres + Redis; see Testing section
```

---

## Security model (summary)

- **Browser apps** use same-origin `/api` with **Redis sessions** (60 min sliding idle, 12 hr absolute, cached auth snapshots), `httpOnly` cookie (`__Host-whrep_sid` when `COOKIE_SECURE=true`, per-surface `whrep_staff_sid` / `whrep_portal_sid` in local HTTP), **`X-CSRF-Token`** on mutating requests, and reverse-proxy surface enforcement (`X-App-Surface: staff` vs `portal`).
- **Passwords & recovery**: Argon2id for new hashes; legacy Django `pbkdf2_sha256` verified on login then rehashed; changing password revokes other active sessions; invites/resets use single-use opaque query tokens (`/accept-invite?t=…`, `/reset-password/complete?t=…`).
- **RBAC & export trust boundary**: Fine-grained permission codes enforced server-side (including warehouse scope); async export workers reload filters from `job_runs` and re-resolve requester warehouse scope from Postgres rather than trusting queue payloads.
- **Files**: PODs stored in private object storage (`customers/` prefix); downloads require authorization (no public buckets); nightly Dropbox backups export `Has POD` (Yes/No) with CSV formula neutralization.
- **Machine traffic & webhooks**: Scoped Bearer API keys (session-authenticated creation), atomic Lua rate limiting, and per-connection raw-body HMAC-SHA256 webhook signatures on WMS ingestion (`POST /api/v1/integrations/wms/:connectionId/events`) with AES-256-GCM encrypted secrets at rest (`WMS_WEBHOOK_ENCRYPTION_KEY`).

---

## Deployment notes

- Run `pnpm db:migrate` on deploy to apply SQL migrations (`0001_initial.sql` through `0004_own_wms_sequences.sql`).
- Build production images from `infra/Dockerfile.api`, `infra/Dockerfile.worker`, and `infra/Dockerfile.web`.
- Terminate TLS and route `admin.*` / `portal.*` to static assets while proxying `/api` to the API service (`infra/nginx.conf` is the reference; set `TRUST_PROXY=1` behind nginx).
- Production startup fails fast unless `SESSION_SECRET`, `WMS_WEBHOOK_ENCRYPTION_KEY`, `COOKIE_SECURE=true`, non-default S3 credentials, and TLS (`rediss://`) or auth on `REDIS_URL` are configured (plus Mailgun credentials when `EMAIL_PROVIDER=mailgun`). CSRF defense uses per-session tokens in Redis.
- Optional: set `DATABASE_READ_URL` (with `DATABASE_POOL_MAX` / `DATABASE_READ_POOL_MAX`) to offload read-heavy summary/list queries to a PostgreSQL replica.
- Run at least one **worker** replica for queued exports, WMS event classification, and scheduled jobs.

---

## Documentation

| Document | Purpose |
| --- | --- |
| [`specification.md`](./specification.md) | Authoritative product & workflow spec |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Setup, PR checklist, package map |
| [`SECURITY.md`](./SECURITY.md) | Vulnerability reporting & hardening |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Engineering architecture overview |
| [`docs/MODULE_MAP.md`](./docs/MODULE_MAP.md) | Domain → API routes → UI pages → permissions (agent navigation) |
| [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | Staging/production deployment |
| [`docs/PRODUCTION_CONFIGURATION.md`](./docs/PRODUCTION_CONFIGURATION.md) | Production sizing, env config, security & monitoring blueprint |
| [`docs/MIGRATION.md`](./docs/MIGRATION.md) | Legacy whrep-admin cutover |
| [`AGENTS.md`](./AGENTS.md) | Automation agent guide |
| [`.env.example`](./.env.example) | Configuration keys & local defaults |
| [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) | CI pipeline |

---

## License

Proprietary — see [`LICENSE`](./LICENSE). Warehouse Republic internal use.