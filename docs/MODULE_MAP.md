# Module map

Fast navigation for humans and coding agents: **domain → API routes → staff UI → portal UI → primary permissions → worker jobs**.

Product behavior and edge cases live in [`specification.md`](../specification.md). Permission codes are defined in [`packages/contracts/src/permissions.ts`](../packages/contracts/src/permissions.ts).

---

## How to use this map

1. Pick the **domain** row for your feature.
2. Edit only the listed paths (avoid whole-repo search).
3. If the change touches request/response shapes, start in `@whrep/contracts` and run `pnpm openapi:check`.
4. Run package-scoped checks when possible (`pnpm --filter @whrep/api test`, etc.) or repo-wide [`scripts/verify-quick.sh`](../scripts/verify-quick.sh).

---

## Core platform

| Domain | API | Staff web | Portal | Key permissions | Worker / notes |
| --- | --- | --- | --- | --- | --- |
| Health | `apps/api/src/routes/health.ts` | (proxy) | (proxy) | — | — |
| Auth & sessions | `apps/api/src/routes/auth.ts` | login routes in `App.tsx` | login routes in `App.tsx` | public + `account.self` | Redis sessions, CSRF in `middleware/auth.ts` |
| OpenAPI export | `apps/api/src/openapi-export.ts` | — | — | staff session in prod | Regenerate via `pnpm openapi:generate` |

---

## Master data & access

| Domain | API | Staff web | Portal | Key permissions | Worker / notes |
| --- | --- | --- | --- | --- | --- |
| Warehouses | `routes/warehouses.ts` | `pages/admin/warehouses.tsx` | — | `warehouses.view`, `warehouses.manage` | — |
| Customers | `routes/customers.ts` | `pages/admin/customers.tsx` | — | `customers.view`, `customers.manage`, `customers.portal.manage` | Portal users under `/customers/:id/portal-users` |
| Users | `routes/admin/users.ts` | `pages/admin/users-profiles.tsx` (`/users`) | — | `users.view`, `users.manage` | `DELETE /users/:id`; last access-admin guard |
| Profiles | `routes/admin/profiles.ts` | `pages/admin/users-profiles.tsx` (`/access/profiles`) | — | `access.profiles.view`, `access.profiles.manage` | Clone/delete profile routes |
| API keys | `routes/admin/api-keys.ts` | `pages/admin/jobs-keys-audit.tsx` | — | `api_keys.manage` | Session-created keys only |
| Audit & jobs | `routes/admin/audit-jobs.ts` | `pages/admin/jobs-keys-audit.tsx`, `/access/audit` | — | `audit.view`, `jobs.*` | BullMQ job runs; manual backup trigger |
| Async exports | `routes/admin/audit-jobs.ts` (`POST /exports/:kind`) | list export buttons in ops/billing pages | — | per export permission | `worker/jobs/async-export.ts`, `export-job-trusted-filters.ts` |

---

## Operations

| Domain | API | Staff web | Portal | Key permissions | Worker / notes |
| --- | --- | --- | --- | --- | --- |
| Ops summary KPIs | `routes/operations.ts` | snapshot on list pages (`@whrep/ui` operational summary) | — | varies by tile | Optional `DATABASE_READ_URL` |
| Inbounds | `routes/inbounds.ts` | `pages/operations/inbounds.tsx` | `customer-portal/pages/inbounds.tsx` | staff: `inbounds.*`; portal: `portal.inbounds.view` | Sync export cap; async via exports |
| Outbounds & POD | `routes/outbounds.ts` | `pages/operations/outbounds.tsx` | `customer-portal/pages/outbounds.tsx` | staff: `outbounds.*`; portal: `portal.outbounds.view` | POD storage `lib/storage.ts`; `worker/jobs/orphan-pod-cleanup.ts` |
| FBA removals | `routes/fba.ts` | `pages/operations/fba.tsx` | `customer-portal/pages/fba.tsx` | staff: `fba.*`; portal: `portal.fba.view` | Receipt concurrency in API |

---

## Billing & integrations

| Domain | API | Staff web | Portal | Key permissions | Worker / notes |
| --- | --- | --- | --- | --- | --- |
| Projects | `routes/billing/projects.ts` | `pages/billing/projects.tsx` | — | `projects.view`, `projects.manage` | `lead_user_id` blocks user delete |
| Trucking | `routes/billing/trucking.ts` | `pages/billing/trucking.tsx` | — | `trucking.view`, `trucking.manage` | — |
| Local invoices | `routes/billing/invoices.ts` | `pages/billing/invoices.tsx` | — | `invoices.view`, `invoices.manage`, `invoices.push` | Bill.com two-phase push |
| Bill.com / Extensiv | `routes/billing/integrations.ts` | `pages/billing/extensiv.tsx`, invoice compose | — | `bill.catalog.read`, `extensiv.export`, etc. | Server-side credentials only |
| WMS billing admin | `routes/wms-events.ts` | `pages/billing/wms-billing.tsx` | — | `billing.events.view`, `integrations.wms.*` | Categories, codes, rules, connections |
| WMS event ingest | `routes/wms-events.ts` (`POST /integrations/wms/:id/events`) | — | — | HMAC webhook or API key | `worker/jobs/wms-stream-consumer.ts`, Redis Streams |

Billing route barrels: `routes/billing.ts` registers `projects`, `trucking`, `invoices`, `integrations` modules.

---

## Reports, prospects, portal API

| Domain | API | Staff web | Portal | Key permissions | Worker / notes |
| --- | --- | --- | --- | --- | --- |
| Reports | `routes/admin/audit-jobs.ts` + export routes | `pages/admin/reports-prospects.tsx` | — | `reports.view` | Large exports → async jobs |
| Prospects | `routes/prospects.ts` | `pages/admin/reports-prospects.tsx` | — | `prospects.view`, `prospects.submit` | Email when configured |
| Portal read APIs | `routes/portal.ts` | — | SPA consumes `/portal/*` | `portal.*` | No billing `charges` in portal responses |

---

## Shared packages (edit first for cross-cutting changes)

| Package | Path | When to touch |
| --- | --- | --- |
| Contracts & RBAC | `packages/contracts/src/{schemas,permissions,constants}.ts` | New fields, validation, permission codes |
| DB schema | `packages/db/src/schema.ts` + `migrations/*.sql` | Persistent model changes → `pnpm db:migrate` |
| API client | `packages/api-client` | **Generated** — never hand-edit `openapi.ts` |
| UI shell | `packages/ui/src/{auth-ui,shell-gate}.tsx` | Auth gate, shared pages, account |
| Events | `packages/events` | Stream broker interface |

---

## Worker job index

| Job | Source | Trigger |
| --- | --- | --- |
| Async CSV exports | `apps/worker/src/jobs/async-export.ts` | `POST /exports/:kind`, large list exports |
| Nightly Dropbox backup | `apps/worker/src/jobs/nightly-backup.ts` | `BACKUP_CRON` |
| Orphan POD cleanup | `apps/worker/src/jobs/orphan-pod-cleanup.ts` | `ORPHAN_POD_CRON` |
| WMS classifier consumer | `apps/worker/src/jobs/wms-stream-consumer.ts` | Redis Stream `EVENT_STREAM_KEY` |
| Export warehouse scope | `apps/worker/src/jobs/export-warehouse-scope.ts` | Used by async export |

Entry: `apps/worker/src/index.ts` — config in `apps/worker/src/config.ts`.

---

## Test anchors (prefer extending over new patterns)

| Layer | Location |
| --- | --- |
| API auth/RBAC smoke | `apps/api/src/routes/api.test.ts` |
| API lib unit tests | `apps/api/src/lib/*.test.ts` |
| Live DB smoke (optional) | `apps/api/src/routes/smoke.integration.test.ts` (`RUN_DB_SMOKE=1`) |
| Worker pure logic | `apps/worker/src/**/*.test.ts` |
| Contracts / permissions | `packages/contracts/src/contracts.test.ts` |
| Staff shell | `apps/staff-web/src/**/*.integration.test.tsx` |
| Portal shell | `apps/customer-portal/src/app-shell.integration.test.tsx` |
| E2E (auth + thin happy paths) | `e2e/*.spec.ts` — run at PR end, not every edit |