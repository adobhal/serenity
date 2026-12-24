# Changelog

All notable changes to the Serenity (Warehouse Republic operations) platform are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning is semantic when release tags are cut.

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

[1.0.0]: https://github.com/adobhal/serenity/releases/tag/v1.0.0