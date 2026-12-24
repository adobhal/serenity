# Architecture overview

Short engineering map of the Serenity monorepo. Product detail lives in [`specification.md`](../specification.md).

## Goals

- One **TypeScript** codebase for API, worker, staff UI, and customer portal.
- **Shared contracts** (Zod + permissions) so API and SPAs do not drift.
- **Same-origin** browser APIs with **Redis sessions** and per-hostname cookie isolation.
- **Pluggable event stream** for WMS telemetry today (Redis Streams) and Kafka/SQS later without rewriting billing domain code.

## Repository packages

```text
apps/api          HTTP /api/v1 — auth, RBAC, domain routes, OpenAPI export
apps/worker       BullMQ + scheduled jobs + WMS stream consumer batches
apps/staff-web    Internal SPA (Vite → nginx in prod)
apps/customer-portal   External SPA

packages/contracts   Schemas, enums, PERMISSION_CATALOG, SEED_PROFILES, ops-summary helpers
packages/db          Drizzle schema, SQL migrations, seed, legacy import
packages/events      EventStreamAdapter (producer/consumer abstraction)
packages/api-client  fetch wrapper + generated OpenAPI types
packages/ui          App shell, AppShellGate, shared Ant Design patterns, global CSS
```

**Dependency rule:** `contracts` and `db` must not import from `apps`. Apps depend inward on packages.

## Request paths (browser)

1. Browser loads SPA from staff or portal hostname.
2. SPA calls **relative** `/api/v1/...` (Vite proxy locally; nginx in prod).
3. Proxy sets **`X-App-Surface`**: `staff` | `portal` so the API enforces surface-specific auth and routes.
4. API middleware: session load → CSRF (mutations) → RBAC → warehouse scope → handler.
5. Handler uses Drizzle via `@whrep/db`; returns Zod-validated JSON.

Staff-only and portal-only route modules are registered in the API; customers never receive staff permission codes in session payloads.

## Authentication

| Actor | Mechanism |
| --- | --- |
| Staff browser | Email/password and/or Google ID token → Redis session → `httpOnly` cookie (`__Host-whrep_sid` when `COOKIE_SECURE=true`, `whrep_sid` in local HTTP) + `X-CSRF-Token` on mutations |
| Portal browser | Email/password (invite flow) → same session machinery, `X-App-Surface: portal` |
| Integrations | Scoped `Authorization: Bearer` API keys; WMS ingestion (`POST /api/v1/integrations/wms/:connectionId/events`, up to 500 events / 10 MB, returns `202 Accepted`) accepts Bearer API key or per-connection HMAC-SHA256 webhook signature |

Sessions expire after **60 minutes** sliding idle or **12 hours** absolute, with a per-user Redis set (`whrep:user_sess:<userId>`) for instant revocation. CSRF tokens are returned on `/api/v1/auth/me` and `GET /api/v1/auth/csrf`.

Passwords: **Argon2id** for new hashes; verify legacy **pbkdf2_sha256** once, then upgrade.

## Data stores

| Store | Use |
| --- | --- |
| **PostgreSQL** | All transactional entities; monthly partitions for high-volume `wms_events`; SQL migrations tracked in `_schema_migrations` |
| **Redis** | Sessions (+ per-user index for revocation), CSRF, rate limits, integration token cache, BullMQ, Redis Streams |
| **S3-compatible** | POD binaries (`customers/` prefix), large async CSV export results |

## Background processing

The **worker** process (`apps/worker`) shares code and env with the API but does not serve HTTP.

- **BullMQ queue `whrep-scheduled`** (concurrency 2):
  - `nightly_dropbox_backup` — cron `BACKUP_CRON` (default `0 2 * * *` in `APP_TIMEZONE`), 3 attempts with exponential backoff
  - `ensure_wms_partitions` — cron `0 1 1 * *`, pre-creates current + next 2 months of `wms_events` partitions
  - `orphan_pod_cleanup` — cron `ORPHAN_POD_CRON` (default `0 3 * * 0` in `APP_TIMEZONE`), deletes unreferenced S3 keys under `customers/`
  - `async_export_inbounds`, `async_export_outbounds`, `async_export_extensiv` — on-demand large CSV exports (triggered when date range exceeds **62 days** inclusive or `forceAsync`, uploaded to S3)
- **WMS event stream consumer loop** — reads batches (`EVENT_STREAM_BATCH_SIZE`, default 200) from `EVENT_STREAM_KEY` under consumer group `EVENT_STREAM_GROUP` and classifies into billing codes / `billable_charges`.
- Failed BullMQ jobs optionally POST to `JOB_ALERT_WEBHOOK_URL` (Slack-compatible JSON payload).

## Integrations (server-side only)

- **Bill.com** v2/v3 — customers, catalog, draft invoice push (two-phase reconcile)
- **Extensiv** — charges CSV export, token cache in Redis
- **Mailgun** / SMTP — transactional email
- **Google** — staff ID token verification
- **Dropbox** — operational CSV drops

Credentials never reach browser bundles.

## Frontends

- **React 19** + **Ant Design** + **TanStack Query** for server state.
- **`@whrep/ui`**: `AppShellGate` prevents flashing staff/portal chrome before auth redirect; shared top bar and layout tokens.
- **Operations snapshot** strip on staff list routes — hrefs validated via `@whrep/contracts` (`operations-summary.ts`).

## API contract pipeline

Fastify routes declare Zod schemas → OpenAPI 3.1 export → `openapi-typescript` generates `packages/api-client`. CI **`openapi:check`** fails on drift.

## Testing strategy

| Layer | Tool | Scope |
| --- | --- | --- |
| Pure logic | Vitest + coverage gate | contracts, api-client, API `src/lib`, ui shell-gate, worker scoping |
| API routes | Vitest + Fastify inject | RBAC, operations summary, auth flows (mocked DB where needed) |
| DB smoke | Vitest + real Postgres | `RUN_DB_SMOKE=1` integration file |
| UI | Vitest + Testing Library | `@whrep/ui`, staff shell integration |
| E2E | Playwright | Login, redirects, health, seed admin path |

See [`README.md`](../README.md) and [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Related docs

- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — staging/production rollout
- [`MIGRATION.md`](./MIGRATION.md) — legacy cutover
- [`SECURITY.md`](../SECURITY.md) — reporting and hardening