# Changelog

All notable changes to the Serenity (Warehouse Republic operations) platform are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning is semantic when release tags are cut.

## [1.1.0] — 2026-12-24

### Added

- **Sample dataset seeder** (`packages/db/src/seed-sample.ts`, `pnpm db:seed:sample`): idempotent local/staging seed with 10 users spanning all 5 RBAC profiles, warehouse scopes, inactive accounts, and 3 customer portal accounts (`portal.apex@example.com`, `portal.lumina@example.com`, `portal.summit@example.com`), plus realistic operational, billing, WMS event, prospect, job, and audit data.
- **Centralized worker configuration** (`apps/worker/src/config.ts`): Zod-validated env config with production fail-fast guards rejecting missing `DATABASE_URL`, `REDIS_URL`, or default `minioadmin` S3 credentials (`apps/worker/src/config.test.ts`).
- **Expanded test coverage**:
  - `@whrep/customer-portal`: Vitest + Testing Library setup (`vitest.config.ts`, `src/test/setup.ts`) and `src/app-shell.integration.test.tsx` (unauthenticated redirect, staff-session rejection, customer rendering).
  - `@whrep/worker`: unit tests for nightly Dropbox CSV backup (`nightly-backup.test.ts`), WMS event-stream classifier consumer (`wms-stream-consumer.test.ts`), and warehouse-scope intersection (`export-warehouse-scope.test.ts`).
  - `@whrep/api`: WMS event ingestion route tests (`wms-events.test.ts` — HMAC-SHA256 verification, replay window, `202 Accepted`, and `503` backpressure with `Retry-After`).
  - Playwright E2E: authenticated customer portal login test (`e2e/portal-auth.spec.ts`) backed by `pnpm db:seed:sample` in `e2e/global-setup.ts` and `.github/workflows/ci.yml`.

### Changed

- **Modularized API routes** (zero OpenAPI contract drift):
  - Split `apps/api/src/routes/billing.ts` into `routes/billing/{shared,projects,trucking,invoices,integrations}.ts`.
  - Split `apps/api/src/routes/admin.ts` into `routes/admin/{shared,users,api-keys,profiles,audit-jobs}.ts`.
- **Modularized SPAs & route-level code splitting**:
  - Split `apps/staff-web/src/pages/{operations,billing,admin}.tsx` into 13 focused modules under `pages/{operations,billing,admin}/` with barrel re-exports preserved.
  - Split `apps/customer-portal/src/App.tsx` into `pages/{inbounds,outbounds,fba}.tsx`.
  - Wrapped route page components in `React.lazy()` + `<Suspense>` and configured Vite vendor `manualChunks` (`react-vendor`, `query`, `antd`), reducing main entry bundles from 1,540 kB → 110 kB (`staff-web`) and 1,292 kB → 94 kB (`customer-portal`).
- **Graceful Redis shutdown in API**: tracked and closed the duplicated BullMQ Redis connection via `closeScheduledQueue()` (`apps/api/src/lib/scheduled-queue.ts`, `apps/api/src/server.ts`).
- **Stabilized `GoogleStaffSignIn` effect** (`packages/ui/src/google-staff-sign-in.tsx`): stored `onSuccess`/`onError` callbacks in refs so inline parent handlers do not re-initialize Google Identity Services.

### Fixed

- **Async export warehouse-scope bypass** (`apps/worker/src/jobs/export-warehouse-scope.ts`, `apps/worker/src/jobs/async-export.ts`): intersected `allowed_warehouse_ids` with explicit `warehouse_id` filters and wired `resolveExportWarehouseIds()` directly into `async-export.ts`.
- **Reproducible container builds** (`infra/Dockerfile.{api,worker,web}`): removed `|| pnpm install` fallback so `--frozen-lockfile` is strictly enforced in Docker builds.

### Security

- **Login credential ordering & surface enforcement** (`apps/api/src/routes/auth.ts`): moved `verifyPassword()` before surface/tenant checks to prevent user-type enumeration on invalid passwords, and gave the reverse-proxy `X-App-Surface` header precedence over `body.app_surface` (rejecting mismatched values with `403`).
- **Hardened nginx headers** (`infra/nginx.conf`): added host-specific `Content-Security-Policy` (allowing `accounts.google.com` on staff host only, strict `'self'` on customer portal), `Permissions-Policy`, and documented HSTS configuration for TLS termination.

## [1.0.0] — 2026-12-23

### Added

**Platform**

- pnpm + Turborepo monorepo with shared ESLint, Prettier, Vitest, and GitHub Actions CI (typecheck, lint, OpenAPI check, build, unit tests, Playwright e2e).
- Docker Compose local stack: PostgreSQL 16, Redis 7, Mailpit, MinIO (`infra/docker-compose.yml`).
- Production-oriented Dockerfiles for API, worker, and static web (`infra/`).
- nginx reference config for same-origin `/api` on staff and portal hostnames.

**Packages**

- `@whrep/contracts` — Zod schemas, permission catalog with dependencies, five seed profiles, CSV helpers, operations-summary contracts.
- `@whrep/db` — Drizzle schema, SQL migrations (incl. `pg_trgm`, partitioned `wms_events`), seeds, legacy import tooling.
- `@whrep/events` — Event stream adapter (Redis Streams; swappable broker interface).
- `@whrep/api-client` — Session + CSRF aware client with OpenAPI-generated types.
- `@whrep/ui` — Shared shell, `AppShellGate`, auth test helpers, global CSS design tokens.

**API (`apps/api`)**

- Fastify `/api/v1` with OpenAPI 3.1 export, Pino logging, health endpoints.
- Redis sessions, CSRF, Argon2id + legacy Django password verification, Google staff SSO hooks, invites/resets, API keys.
- RBAC middleware, warehouse scoping, audit logging.
- Domain routes: auth, users/profiles, warehouses, customers (+ portal users), inbounds, outbounds (POD storage), FBA removals/SKUs/receipts, billing (projects, trucking, invoices, Bill.com push, Extensiv export), WMS events, portal, prospects, operations summary, admin/jobs.

**Worker (`apps/worker`)**

- BullMQ workers: nightly Dropbox CSV backup, async large exports, WMS event-stream classifier batches, maintenance jobs.

**Staff web (`apps/staff-web`)**

- React 19 + Ant Design SPA: operations lists, billing workflows, jobs/integrations, ops KPI snapshot on list routes, dock overlap warnings.

**Customer portal (`apps/customer-portal`)**

- Scoped customer SPA with landing path from `/auth/me`.

**Testing**

- Vitest across packages; coverage gate on shared pure logic (`pnpm test:coverage`, ≥90% lines).
- API route tests + optional Postgres smoke (`RUN_DB_SMOKE=1`).
- Playwright e2e: staff/portal auth, seed admin login, health via proxy.

### Security

- Server-side sessions only (no localStorage tokens); separate staff vs portal hostnames.
- POD upload magic-byte checks, SHA-256, authorized downloads.
- Scoped API keys for machine callers.

### Documentation

- `README.md`, `specification.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/MIGRATION.md`, `AGENTS.md`.

### Known gaps / follow-up

- Legacy importer (`packages/db/src/import-legacy.ts`) currently imports warehouses, customers, and resets sequences (`--dry-run` supported); users and operational/billing tables still need to be added before full staging cutover.
- Production cutover and full legacy import rehearsal on staging (operational tasks).
- Dedicated portal seed user for customer-login e2e (optional).
- Open product decisions in specification §13 (invoice notes, warehouse backfill policy, etc.).

[1.1.0]: https://github.com/adobhal/serenity/compare/fd0a101...HEAD
[1.0.0]: https://github.com/adobhal/serenity/releases/tag/v1.0.0