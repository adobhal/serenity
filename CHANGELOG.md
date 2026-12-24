# Changelog

All notable changes to the Serenity (Warehouse Republic operations) platform are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning is semantic when release tags are cut.

## [1.3.0] — 2026-12-24

### Changed

- **Dependencies** (Dependabot PRs #1–#13, merged in batches with CI fixes):
  - **CI**: `pnpm/action-setup` v6, `actions/setup-node` v7, `actions/checkout` v7.
  - **Toolchain**: TypeScript 6, ESLint 10, Vite 8, `@vitejs/plugin-react` 6.
  - **UI & apps**: Ant Design 6, `@ant-design/icons` 6.
  - **Runtime libs**: BullMQ 6, nodemailer 10; patch/minor bumps for Drizzle, Argon2, `tsx`, `@types/pg`, `cron-parser`, and related lockfile entries.
  - **Testing**: `@testing-library/jest-dom` 8.

### Fixed

- **nodemailer 10 typing** (`apps/api/src/lib/email.ts`): use `Transporter` type import instead of `nodemailer.Transporter` namespace.
- **TypeScript 6 CSS imports**: `apps/customer-portal/src/vite-env.d.ts` and `tsconfig.json` include for Vite client types.
- **`@whrep/ui` Vitest + plugin-react 6**: explicit `vite` 8 devDependency so Vitest config loads under Vite 8.

## [1.2.0] — 2026-12-24

### Added

- **Database migrations**:
  - `0002_webhook_secret_ciphertext.sql` — stores encrypted WMS webhook signing secrets in `webhook_secret_ciphertext`.
  - `0003_performance_indexes.sql` — adds dock-conflict, trigram notes, and partial unbilled projects/trucking indexes.
  - `0004_own_wms_sequences.sql` — sets `OWNED BY` on `wms_events_id_seq` and `billable_charges_id_seq` so `pg_get_serial_sequence()` and `reset_all_sequences()` include both tables.
- **OpenAPI component schemas** (`apps/api/src/lib/openapi-schemas.ts`): maps `@whrep/contracts` Zod schemas into OpenAPI 3.1 components and declares schemas on auth and health routes.
- **Observability**: slow-request warning logs (≥2s) in the API, DB pool counts in `GET /api/v1/health/ready`, and 60-second BullMQ queue metric logging in the worker.
- **Read replica & pool configuration**: optional `DATABASE_READ_URL`, `DATABASE_POOL_MAX`, and `DATABASE_READ_POOL_MAX` in `createDb` (`packages/db/src/client.ts`), used by operations summary tiles and warehouse/customer read queries.
- **Billable charges API & UI**: exposed `GET /api/v1/billable-charges` and wired WMS billable charges, dynamic current-month bounds, Reconcile Push UI, and stable idempotency keys into Staff Web Invoices.
- **Staff Web UX & lookup helpers**: paginated server-typeahead `CustomerLookupSelect`, debounced inbound dock-conflict checks (`useDebouncedValue`), `runSyncOrQueueExport` export helper, and missing CRUD/action controls across Operations, Billing, and Admin views.
- **Expanded tests**: `e2e/portal-inbounds-api.spec.ts` (verifying portal inbound list omits `charges`), `wms-classification-context-cache.test.ts`, strict parameter parser tests (`params.test.ts`), webhook key-rotation and Redis production URL tests, session revocation exclusion tests, and consumer-group backlog / `reclaimPending` tests.

### Changed

- **Export policy & sync row caps** (`apps/api/src/lib/export-async-policy.ts`, `apps/staff-web/src/lib/async-export.ts`): synchronous CSV exports enforce a 15,000-row cap and require async export jobs for ranges > 62 days or unbounded non-`today` list views; aligned async export filters (`view=today`, `customer_id`, `status`) and business-timezone day boundaries with synchronous exports.
- **High-throughput WMS consumer & nightly backup** (`apps/worker`):
  - Batched WMS event upserts (`75` rows/chunk) and `billable_charges` inserts inside a single batch transaction, with a 60s TTL cache and once-per-batch rule sorting (`wms-classification-context-cache.ts`).
  - Paginated nightly Dropbox CSV backup reads in 2,000-row pages, exporting `Has POD` (Yes/No) with CSV formula neutralization instead of raw S3 keys.
- **API & UI efficiency**: `GET /api/v1/wms-events` omits the JSONB `payload` column on list queries; FBA SKU sync uses batched deletes/inserts and parallel updates; Bill.com customer lookups cache for 10 minutes; portal login reuses `refresh()` return value to avoid duplicate `/auth/me` calls; `buildPortalInboundWhere` centralizes portal inbound filters.
- **Legacy importer reporting**: included `LEGACY_IMPORT_PENDING_SCOPES` in `runLegacyImport` verification output.
- **Infrastructure**: preserved `X-Forwarded-Proto` and keepalive headers in `infra/nginx.conf`, set portal `client_max_body_size 30m`, bound local `infra/docker-compose.yml` ports to loopback (`127.0.0.1`), and copied all workspace `package.json` manifests in `infra/Dockerfile.api` and `infra/Dockerfile.worker`.

### Fixed

- **WMS event stream reliability**: computed Redis Streams backlog from consumer-group `pending + lag` (`XINFO GROUPS`) instead of total `XLEN`; added `XAUTOCLAIM` pending-entry reclamation; dead-lettered matched events missing a resolved warehouse or Bill.com customer ID; protected `billed` events on reprocess upserts; re-enqueued reset events onto `eventStream` in `POST /api/v1/wms-events/reprocess` with warehouse scoping.
- **API validation, concurrency & consistency**: added strict positive-int/date/time parameter parsers (`apps/api/src/lib/params.ts`); guarded `close`/`cancel`/`ship`/`complete`/`delivery` state transitions against concurrent races; serialized FBA receipt mutations with `FOR SHARE`; validated incoming FBA SKU IDs belong to the target removal; preserved `user_warehouses` when `warehouse_ids` is omitted on `PATCH /users/:id`; opened `/jobs/runs` and `/access/jobs` to export-only staff (scoped to own jobs); standardized `/wms-events` and invoice response fields to `snake_case`; implemented `sort_by`/`sort_dir` and `GET /prospects?q=...`.
- **Orphan POD cleanup**: added a 60-minute `LastModified` grace window and error counter (`apps/worker/src/jobs/orphan-pod-cleanup.ts`).
- **Frontend reliability**: preserved FBA SKU IDs during edits so receipts are not cascade-deleted, fixed `"All"` status filters on FBA/Outbounds, wrapped async UI action handlers in `try/catch`, and validated per-step fields in `ProspectFormPage`.

### Security

- **WMS webhook secret encryption & raw-body HMAC**: encrypted signing secrets at rest with AES-256-GCM via dedicated `WMS_WEBHOOK_ENCRYPTION_KEY` (with rotation fallback to `SESSION_SECRET`) and verified HMAC-SHA256 signatures against raw request bodies.
- **Async export trust boundary**: worker reloads filters from `job_runs` and re-resolves warehouse scope from the requester's Postgres record (ignoring BullMQ payload filters); Extensiv exports intersect requested warehouse codes with assigned sites; exports default to deny when scope is restricted/unassigned.
- **Auth & session hardening**: switched invite/reset emails to opaque single-use query tokens (`/accept-invite?t=…`, `/reset-password/complete?t=…`) and sunset legacy `uid/token` paths; enforced Google Workspace `hd` domain matching `GOOGLE_ALLOWED_DOMAIN`; added session auth snapshots and per-surface dev cookies (`whrep_staff_sid` / `whrep_portal_sid`); revoked other sessions on password change; restricted `POST /api-keys` to session-authenticated users; split manual backup trigger permission (`jobs.backup.trigger`); enforced `outbounds.ship` on create/edit and prevented reopening canceled outbounds.
- **Production & rate-limit hardening**: replaced non-atomic Redis rate limiting with an atomic Lua script; gated production `/openapi.json` behind staff auth; added API `Content-Security-Policy`; enforced `TRUST_PROXY`, non-default S3 credentials, Mailgun credentials when `EMAIL_PROVIDER=mailgun`, and TLS (`rediss://`) or auth on production `REDIS_URL`.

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

[1.2.0]: https://github.com/adobhal/serenity/compare/d13814a...HEAD
[1.1.0]: https://github.com/adobhal/serenity/compare/fd0a101...d13814a
[1.0.0]: https://github.com/adobhal/serenity/releases/tag/v1.0.0