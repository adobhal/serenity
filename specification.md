# Warehouse Republic Operations Platform
## Greenfield Application Specification — Handover Document

| | |
| --- | --- |
| **Document** | Complete build specification for a new application |
| **Status** | **Implemented in repo** — MVP feature set complete per build sequence §12; staging cutover & UAT remain operational tasks (see [`docs/MIGRATION.md`](./docs/MIGRATION.md)) |
| **Implementation notes** | See [`CHANGELOG.md`](./CHANGELOG.md) and [`README.md`](./README.md). Open gaps: extending `packages/db/src/import-legacy.ts` beyond warehouses/customers for full legacy table cutover, staging import rehearsal & production deploy, optional portal seed user for e2e customer login, unresolved product decisions in §13 |
| **Date** | 2026-12-23 (America/Chicago) |
| **Audience** | Product owner, engineering, QA, operations, billing |
| **Build type** | Clean greenfield rewrite. The new system is built from this document. The current `whrep-admin` application is a reference for business behavior and a source of data to migrate. It is not the codebase to extend. |

This document remains the authoritative product and workflow reference. Engineering onboarding, local setup, and operations runbooks live alongside it in the repository (`README.md`, `docs/`).

---

## 1. Purpose

Warehouse Republic operates multiple warehouses managed dynamically in the platform (so locations can be added, renamed, or deactivated without code changes). Extensiv is the warehouse management system. Bill.com is the accounts-receivable system. This platform is the operational system for the work those products do not cover:

1. Schedule and track inbound dock appointments.
2. Track outbound FBA shipments and store proof of delivery.
3. Manage Amazon FBA removal orders, SKU packing details, and receiving.
4. Record billable warehouse projects and trucking charges.
5. Compose local invoices and push them into Bill.com draft invoices.
6. Export Extensiv charges.
7. Maintain warehouse and customer master records and give each customer a private portal for their own shipments and removals.
8. Administer users through profiles and page-level permissions.
9. Provide a high-throughput, event-driven foundation to ingest WMS operational event streams from Extensiv and future Warehouse Management Systems, categorize and code events for billing, and feed billable charges into local invoices and Bill.com.

The new platform replaces the current internal admin panel. Day-one launch must support every workflow operations and billing use today, with corrected security, access control, data integrity, and an extensible event-streaming architecture for upcoming WMS integrations.

---

## 2. Technology stack

The stack below is the stack to build. Do not carry forward Django, Python, Semantic UI, cookie-token auth from the old app, or the old deployment scripts.

### 2.1 Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | **TypeScript** everywhere | One language for API, workers, staff app, and customer portal |
| Runtime | **Node.js 24 LTS** | Current LTS |
| Monorepo | **pnpm workspaces + Turborepo** | Shared contracts and one CI pipeline |
| API | **Fastify** | HTTP API, schema validation, OpenAPI generation |
| Validation and contract | **Zod** + **OpenAPI 3.1** | Request/response schemas shared with both web apps |
| Database | **PostgreSQL 16** | Relational model, constraints, transactions |
| ORM and migrations | **Drizzle ORM** + SQL migrations | Typed schema, explicit SQL |
| Cache, sessions, queues, streams | **Redis 7** (with Redis Streams) | Sole server-side session store, rate limits, Bill.com/Extensiv tokens, job queue, and initial event stream broker |
| Background jobs & stream workers | **BullMQ** + pluggable `EventStream` consumer interface | Nightly backups, retries, async exports, and high-throughput batched WMS event ingestion/classification (swappable to Kafka/Redpanda/SQS without rewriting domain code) |
| Staff web app | **React 19 + Vite + React Router + TanStack Query + Ant Design** | Internal operations and billing UI |
| Customer portal | **React 19 + Vite + React Router + TanStack Query + Ant Design** | External customer UI, separate app and hostname |
| Auth | Server-side sessions in **Redis 7** (sole source of truth, with per-user session index for instant revocation), `__Host-` **httpOnly Secure SameSite=Lax** cookie, CSRF token; **scoped API keys** (`Authorization: Bearer`) for machine-to-machine callers and WMS event producers | Browser apps never store tokens in localStorage; separate hostnames isolate cookies cleanly; external integrations do not rely on browser cookies |
| Password hashing | **Argon2id**; verify legacy Django `pbkdf2_sha256` on first login and rehash | Migrated users keep their passwords |
| Staff SSO | **Google Identity Services** ID token, verified server-side | Optional staff login for `@warehouserepublic.com` |
| Email | **Mailgun** | Invites, password reset, prospect notifications |
| File storage | **S3-compatible object storage** (AWS S3 or Cloudflare R2) | Proof-of-delivery files |
| Operational CSV drop | **Dropbox API** with OAuth refresh token | Nightly inbound/outbound CSV files operations already consume |
| Billing integration | **Bill.com API v2 and v3**, server-side only | Customers, catalog items, draft invoices |
| WMS integration | **Extensiv API**, server-side only | Charges CSV export |
| API docs | OpenAPI generated from Zod schemas | Contract for web apps and tests |
| Unit / API tests | **Vitest** | Domain, permission, and integration tests |
| Browser tests | **Playwright** | Critical workflows and permission denials |
| Lint / format | ESLint + Prettier | Shared config |
| Packaging | **Docker** images for API, worker, and static web apps | Same artifact in staging and production |
| Reverse proxy / TLS | **nginx** or the hosting platform’s TLS terminator | Separate hostnames |
| CI | **GitHub Actions** | Typecheck, lint, tests, image build |
| Observability | **Pino** JSON logs, health endpoints, error and job alerts | Operable production system |
| Secrets | Environment / secret manager | No secrets in git |

### 2.2 Repository layout

```text
whrep-platform/
  apps/
    api/                 Fastify API (staff, portal, and machine/event ingestion endpoints)
    worker/              BullMQ workers, schedulers, and batched WMS event-stream consumers
    staff-web/           Internal React app
    customer-portal/     Customer React app
  packages/
    contracts/           Zod schemas, enums, permission codes, page catalog, event envelopes
    events/              Pluggable EventStream producer/consumer abstraction (Redis Streams/BullMQ now; Kafka/Redpanda/SQS-ready)
    api-client/          Typed client generated from OpenAPI
    ui/                  Shared Ant Design components and formatters
    db/                  Drizzle schema, migrations, partitioned event tables, seeds, data import
  infra/                 Docker, nginx, GitHub Actions
```

### 2.3 Hostnames

| App | Hostname |
| --- | --- |
| Staff app | `admin.warehouserepublic.com` |
| Customer portal | `portal.warehouserepublic.com` |
| API | **Same-origin `/api` reverse-proxied on each hostname** (mandated for browser traffic so `__Host-` session cookies are strictly isolated per app without CORS); optional dedicated `ingest.warehouserepublic.com` or `/api/v1/integrations/*` for Bearer/HMAC machine callers |

Staging uses separate hostnames, database, Redis, object-storage bucket, Bill.com sandbox credentials, and Mailgun sandbox. Staging must never email real customers.

### 2.4 Environments

| Environment | Purpose |
| --- | --- |
| Local | Docker Compose: PostgreSQL, Redis, Mailpit, MinIO |
| Staging | Production-like deploy, sandbox integrations, migrated sample data |
| Production | Live operations |

---

## 3. System context

```text
Staff browser ────────► staff-web (/api) ────► API ──► PostgreSQL (transactional + partitioned event store)
Customer browser ─────► customer-portal (/api) ─► API ──► Redis (sessions, cache, rate limits, EventStream)
External WMS / webhooks ──► Ingestion API (202) ───────► EventStream (Redis Streams → Kafka/Redpanda-ready)
                                                        └──► Stream Worker (batch classify & billing-code) ──► PostgreSQL
API ──► S3-compatible storage | Bill.com | Extensiv | Mailgun | Google token verification
Worker ──► PostgreSQL ──► Dropbox (nightly CSV) | Mailgun (alerts)
```

Rules:

- Browsers never receive Bill.com, Extensiv, Mailgun, Dropbox, or storage credentials.
- All synchronous business writes go through the API; high-volume WMS event ingestion enters through the API (`202 Accepted` onto the durable event stream) and is persisted/classified asynchronously in batches by the stream worker.
- The worker runs scheduled jobs and event-stream consumers. It does not serve interactive user traffic.

---

## 4. Users, profiles, and page permissions

Access is not a single role string. Every user has a **profile**. The profile grants **permissions**. Each page and each action requires a permission. The API enforces the same permission the page requires.

### 4.1 Concepts

| Concept | Meaning |
| --- | --- |
| User | Login identity. Unique email. Active or inactive. |
| User type | `staff` or `customer`. Staff use the staff app. Customers use the portal. |
| Profile | Named set of permissions assigned to a user. |
| Permission | Atomic capability, for example `inbounds.close`. |
| Page | A screen. Opening it requires that page’s view permission. |
| Tenant | A customer company record. Every customer user belongs to exactly one tenant. |
| Warehouse scope | `all` or `restricted` (assigned to one or more dynamic `warehouses` records). Limits which warehouse rows a staff user can see and change. |

### 4.2 Access rules

1. Deny by default. No permission means no access.
2. The server decides access. Hiding a menu item is not sufficient.
3. A route without its view permission shows a 403 page and loads no business data.
4. Buttons and row actions appear only when the user has the action permission. The API still rejects the action if called directly.
5. A customer user sees only rows for their own tenant. A request for another tenant’s record returns 404.
6. Warehouse scope applies in addition to permission.
7. A user has one profile in the first release.
8. Customer profiles cannot contain staff permissions. Staff profiles cannot be assigned to customer users.
9. Permission changes apply on the next request.
10. The system refuses to deactivate, re-profile, or edit the profile of the last active user who can manage users and profiles (`users.manage` + `access.profiles.manage`). Both `PATCH /users/:id` and `PATCH /profiles/:id` enforce this invariant.
11. Unauthenticated requests return 401. Authenticated but unauthorized requests return 403.
12. Inactive users cannot log in, and all existing Redis sessions are immediately invalidated on deactivation and rejected on the next request.
13. **Permission dependencies** are enforced by both the Profile editor and the API:
    - `trucking.manage` requires `trucking.costs.view` (since cost and quoted price are required fields on create/edit).
    - `projects.manage`, `trucking.manage`, `invoices.manage`, and `invoices.push` require `bill.catalog.read` and `warehouses.lookup`.
    - Enabling portal access during customer creation requires both `customers.manage` and `customers.portal.manage`.

### 4.3 Permission catalog

#### Administration

| Permission | Allows |
| --- | --- |
| `users.view` | View users |
| `users.lookup` | Read active staff user id and name for pickers (e.g. project lead) |
| `users.manage` | Create, edit, deactivate, invite, send reset, revoke sessions |
| `access.profiles.view` | View profiles and permission catalog |
| `access.profiles.manage` | Create, clone, and edit profiles |
| `api_keys.manage` | Create, view metadata for, and revoke scoped machine API keys |
| `audit.view` | View audit log and nightly backup job status |
| `account.self` | View own account and change own password. Granted to every signed-in profile. |

#### Customers

| Permission | Allows |
| --- | --- |
| `customers.view` | View customer master records |
| `customers.manage` | Create, edit, activate, deactivate, delete when allowed |
| `customers.portal.manage` | Enable portal access and manage that customer’s portal users |
| `customers.lookup` | Read customer id, name, and status for pickers |

#### Warehouses

| Permission | Allows |
| --- | --- |
| `warehouses.view` | View warehouse master records |
| `warehouses.manage` | Create, rename, edit, activate, deactivate, delete when allowed |
| `warehouses.lookup` | Read warehouse id, name, and status for pickers and filters |

#### Inbounds

| Permission | Allows |
| --- | --- |
| `inbounds.view` | List and view |
| `inbounds.create` | Create |
| `inbounds.edit` | Edit |
| `inbounds.close` | Close an open inbound |
| `inbounds.cancel` | Cancel an open inbound |
| `inbounds.delete` | Delete |
| `inbounds.export` | Export CSV |

#### Outbounds

| Permission | Allows |
| --- | --- |
| `outbounds.view` | List and view |
| `outbounds.create` | Create |
| `outbounds.edit` | Edit |
| `outbounds.ship` | Mark a pending outbound shipped |
| `outbounds.delete` | Delete |
| `outbounds.files.manage` | Upload, replace, or remove proof of delivery |
| `outbounds.files.download` | Download proof of delivery |
| `outbounds.export` | Export CSV |

#### FBA removals

| Permission | Allows |
| --- | --- |
| `fba.view` | List and view removals, SKUs, and receipts |
| `fba.create` | Create a removal |
| `fba.edit` | Edit an open removal |
| `fba.complete` | Mark an open removal complete |
| `fba.cancel` | Cancel an open removal |
| `fba.delete` | Delete an open removal |
| `fba.receipts.manage` | Add, edit, or delete receipts on an open removal |
| `fba.report` | Run the SKU report |

#### Billing

| Permission | Allows |
| --- | --- |
| `projects.view` | List and view projects |
| `projects.manage` | Create, edit, delete unlocked projects; mark as billed |
| `projects.lead.assign` | Reassign a project’s lead to another active staff user |
| `trucking.view` | List and view trucking |
| `trucking.manage` | Create, edit, delete unlocked trucking; mark as billed (requires `trucking.costs.view`) |
| `trucking.costs.view` | See internal cost and quoted price |
| `invoices.view` | List and view invoices |
| `invoices.manage` | Create, edit, delete unlocked invoices |
| `invoices.push` | Push an invoice to Bill.com (requires `bill.catalog.read`) |
| `billing.lock.override` | Change or delete a billed record locally; unmark manually billed rows (audited) |
| `bill.catalog.read` | Read Bill.com customers, items, and drafts |
| `bill.catalog.manage` | Create a Bill.com catalog item |
| `extensiv.export` | Run the Extensiv charges export |

#### WMS event stream & billing classification (foundation in Phase 1; UI & rule engine in Phase 2)

| Permission | Allows |
| --- | --- |
| `integrations.wms.manage` | Configure WMS connections, webhook signing secrets, and ingestion keys |
| `billing.codes.view` | View billing categories, billing codes, and classification rules |
| `billing.codes.manage` | Create, edit, and prioritize billing categories, codes, and rules |
| `billing.events.view` | Inspect ingested WMS event streams, classified charges, and DLQ items |
| `billing.events.reprocess` | Re-run billing classification or replay dead-letter WMS events |

#### Other staff functions

| Permission | Allows |
| --- | --- |
| `reports.view` | Open Reports |
| `prospects.view` | List prospect submissions |
| `prospects.submit` | Submit a prospect evaluation |

#### Customer portal

| Permission | Allows |
| --- | --- |
| `portal.inbounds.view` | View own inbounds |
| `portal.outbounds.view` | View own outbounds |
| `portal.outbounds.download` | Download own proof of delivery |
| `portal.fba.view` | View own FBA removals |

### 4.4 Seed profiles

| Profile | User type | Warehouse scope | Summary |
| --- | --- | --- | --- |
| Operations Admin | staff | all | All staff permissions, including users, profiles, audit, reports, and billing-lock override |
| Warehouse Operator | staff | all, or assigned warehouse(s) | Inbounds, outbounds, and FBA operations. Customer and warehouse lookup only. No billing, no user admin |
| Billing Specialist | staff | all | Projects, trucking, invoices, Bill.com, Extensiv, cost fields. View-only on warehouse operations. No lock override |
| Read-only Staff | staff | all | View warehouse, billing, and customer records. No mutations |
| Customer Viewer | customer | not applicable | Portal read access to own inbounds, outbounds, proof of delivery, and FBA removals |

Warehouse Operator does **not** receive billing permissions. The old application allowed any logged-in user to call billing APIs. That behavior is not carried forward. People who do billing are assigned Billing Specialist or Operations Admin before launch.

Every seed profile also receives `account.self`.

| Profile | Additional grants that must be seeded |
| --- | --- |
| Operations Admin | Every staff permission |
| Warehouse Operator | Inbound, outbound, and FBA operate permissions, including list CSV export, proof-of-delivery upload and download, receipt management, complete, and cancel. No delete. No Reports page by default. `customers.lookup`, `warehouses.lookup`, `prospects.submit`. |
| Billing Specialist | View and manage permissions for projects, trucking, and invoices; `invoices.push`; Bill.com catalog read and create; Extensiv export; `trucking.costs.view`; warehouse view; proof-of-delivery download; `customers.lookup`, `warehouses.lookup`, `users.lookup`; `billing.codes.view`, `billing.events.view`. No lock override, no project lead reassignment. |
| Read-only Staff | View permissions for inbounds, outbounds, FBA, projects, trucking, invoices, customers, and warehouses (`warehouses.view`, `warehouses.lookup`). Proof-of-delivery download. No trucking cost view. No inbound or outbound CSV export. |
| Customer Viewer | Portal view permissions, own proof-of-delivery download, `account.self`. |

### 4.5 Page catalog

#### Staff app

| Page | Route | Permission to open |
| --- | --- | --- |
| Login | `/login` | Public |
| Password reset | `/reset-password`, `/reset-password/:uid/:token` | Public |
| Accept invite | `/accept-invite/:uid/:token` | Public |
| Account | `/account` | `account.self` |
| Forbidden | any page the profile cannot open | Signed in, 403 page |
| Not found | any unknown route | 404 page |
| Inbounds list | `/inbounds` | `inbounds.view` |
| Inbound create | `/inbounds/create` | `inbounds.create` |
| Inbound edit | `/inbounds/edit/:id` | `inbounds.edit` |
| Inbound view | `/inbounds/view/:id` | `inbounds.view` |
| Outbounds list | `/outbounds` | `outbounds.view` |
| Outbound create | `/outbounds/create` | `outbounds.create` |
| Outbound edit | `/outbounds/edit/:id` | `outbounds.edit` |
| Outbound view | `/outbounds/view/:id` | `outbounds.view` |
| Projects list | `/projects` | `projects.view` |
| Project create | `/projects/create` | `projects.manage` |
| Project edit | `/projects/edit/:id` | `projects.manage` |
| Project view | `/projects/view/:id` | `projects.view` |
| Trucking list | `/trucking` | `trucking.view` |
| Trucking create | `/trucking/create` | `trucking.manage` |
| Trucking edit | `/trucking/edit/:id` | `trucking.manage` |
| Trucking view | `/trucking/view/:id` | `trucking.view` |
| Invoices list | `/invoices` | `invoices.view` |
| Invoice create | `/invoices/create` | `invoices.manage` |
| Invoice edit | `/invoices/edit/:id` | `invoices.manage` |
| Invoice view | `/invoices/view/:id` | `invoices.view` |
| FBA list | `/fba-removals` | `fba.view` |
| FBA create | `/fba-removals/create` | `fba.create` |
| FBA edit | `/fba-removals/edit/:id` | `fba.edit` |
| FBA view | `/fba-removals/view/:id` | `fba.view` |
| Receipt create | `/fba-removals/receipts/create` | `fba.receipts.manage` |
| Receipt edit | `/fba-removals/edit/:removalId/receipts/:id` | `fba.receipts.manage` |
| Customers list | `/customers` | `customers.view` |
| Customer create | `/customers/create` | `customers.manage` |
| Customer edit | `/customers/edit/:id` | `customers.manage` |
| Customer view | `/customers/view/:id` | `customers.view` |
| Warehouses list | `/warehouses` | `warehouses.view` |
| Warehouse create | `/warehouses/create` | `warehouses.manage` |
| Warehouse edit | `/warehouses/edit/:id` | `warehouses.manage` |
| Users | `/users` | `users.view` |
| User create | `/users/create` | `users.manage` |
| User edit | `/users/edit/:id` | `users.manage` |
| Profiles | `/access/profiles` | `access.profiles.view` |
| Profile edit | `/access/profiles/:id` | `access.profiles.manage` |
| Audit log | `/access/audit` | `audit.view` |
| Reports | `/reports` | `reports.view` |
| Extensiv charges | `/extensiv/charges` | `extensiv.export` |
| Prospect form | `/prospect-form` | `prospects.submit` |
| Prospect list | `/prospects` | `prospects.view` |
| Prospect view | `/prospects/:id` | `prospects.view` |

Staff landing page after login: `/inbounds` if the user can view inbounds; otherwise the first page their profile allows.

#### Customer portal

| Page | Route | Permission to open |
| --- | --- | --- |
| Login | `/login` | Public |
| Password reset | `/reset-password`, `/reset-password/:uid/:token` | Public |
| Accept invite | `/accept-invite/:uid/:token` | Public |
| Account | `/account` | `account.self` |
| Forbidden | any page the profile cannot open | Signed in, 403 page |
| Not found | any unknown route | 404 page |
| Inbounds | `/inbounds`, `/inbounds/:id` | `portal.inbounds.view` |
| Outbounds | `/outbounds`, `/outbounds/:id` | `portal.outbounds.view` |
| FBA removals | `/fba-removals`, `/fba-removals/:id` | `portal.fba.view` |

Portal landing page: `/inbounds`.

A customer user cannot open the staff app. A staff user cannot open the portal.

### 4.6 Page access by seed profile

| Page group | Operations Admin | Warehouse Operator | Billing Specialist | Read-only Staff | Customer Viewer |
| --- | --- | --- | --- | --- | --- |
| Staff inbounds, outbounds, FBA | Full | Operate, no delete | View | View | No |
| Projects, trucking, invoices | Full, including lock override | No | Manage unlocked records and push | View | No |
| Customers | Full | Lookup only | Lookup only | View | No |
| Warehouses | Full | Lookup only | Lookup only | View | No |
| Users, profiles, audit | Full | No | No | No | No |
| Reports and FBA SKU report | Yes | No | No | No | No |
| Extensiv charges | Yes | No | Yes | No | No |
| Prospect form | Yes | Yes | No | No | No |
| Portal pages | No | No | No | No | Yes |

### 4.7 Authorization screens

**Users.** List name, email, user type, profile, warehouse scope, tenant, status, last login. Administrators can create a user, assign a profile, set warehouse scope, activate or deactivate, resend an invite, send a password reset, and revoke sessions. Creating a user sends an invite email. The administrator does not rely on an undelivered password. Users are deactivated rather than deleted, so audit history and project-lead links remain intact.

**Profiles.** List profiles, clone a profile, and edit permissions grouped by page. A profile that still has users cannot be deleted. Operations Admin must always retain user and profile management.

**Audit.** Read-only log filterable by date, actor, action, and record. Also displays a status card for the latest nightly Dropbox backup (`GET /api/v1/jobs/backup/latest`).

**Account.** Any logged-in user can change their own password. They cannot change their own profile.

### 4.8 Request authorization

On every API request the server:

1. Resolves the session. Missing session → 401.
2. Loads the user. Inactive or missing user → 401.
3. Loads profile permissions, user type, tenant, and warehouse scope.
4. Checks the permission required by the endpoint. Missing → 403.
5. If the user is a customer, requires a tenant and filters every query by that tenant.
6. If warehouse scope is `restricted`, filters every operational and billing query by the user's assigned `warehouse_id`s (`user_warehouses`). On create and edit, warehouse-scoped staff must specify an assigned `warehouse_id` (and when assigned a single warehouse, `warehouse_id` defaults and is locked to that warehouse). Legacy rows with `warehouse_id IS NULL` are visible only to staff with warehouse scope `all` until backfilled.
7. If the record is billing-locked, requires `billing.lock.override` for edit or delete.
8. If the record exists but is outside the caller’s tenant or assigned warehouse(s), returns 404.
9. Writes an audit event for security and billing mutations.

`GET /api/v1/auth/me` returns the user, profile, permission list, warehouse scope (including assigned warehouse ids/names when `restricted`), and tenant. Both web apps build navigation only from that permission list and the page catalog. The signed-in header includes Account and Logout. Staff navigation also includes Prospect form when the profile has `prospects.submit`.

---

## 5. Authentication workflows

### 5.1 Login

1. User opens the staff app or the portal login page.
2. User enters email and password. Google sign-in appears only on the staff login page. The portal login page is password only.
3. API checks that the user exists, is active, and is allowed on that app.
4. A customer user must have an active tenant. A missing tenant returns a clear error, not a server failure.
5. API creates a server session and sets the session cookie.
6. App loads `/auth/me` and routes the user to their landing page.

Session rules: idle timeout 60 minutes, sliding; absolute timeout 12 hours. Logout deletes the session and clears the cookie.

### 5.2 Google staff sign-in

1. Browser receives a Google ID token.
2. API verifies signature, audience, expiry, verified email, and `@warehouserepublic.com`.
3. API matches an existing active staff user. It does not create users automatically.
4. API issues the same session cookie as password login.

### 5.3 Invite and password reset

1. Administrator creates a user or sends a reset.
2. Mailgun sends a single-use link: **password reset links expire in 1 hour**; **new-user invite links expire in 72 hours**.
3. User sets a password that meets policy: at least 10 characters, not entirely numeric, not a common password. The form displays live policy feedback and enables submit only once requirements are met.
4. Link cannot be reused. Successful reset revokes all existing Redis sessions for that user.
5. The forgot-password response does not reveal whether the email exists.

### 5.4 Password change

Logged-in user opens Account, enters current password and new password, and the API updates the hash only after the current password is confirmed.

### 5.5 Machine-to-machine auth (external callers & WMS event producers)

Non-browser callers (such as external Extensiv export consumers and WMS event producers) do not use browser cookies or CSRF tokens:

1. **Scoped API keys (`Authorization: Bearer <key>`):** Created by staff with `api_keys.manage`, stored only as Argon2/SHA-256 hash + key prefix in `api_keys`, bound to an explicit set of permissions (e.g., `extensiv.export` or `wms.events.ingest`), optional expiry, and instant revocation.
2. **Webhook HMAC signatures (WMS streams):** Inbound WMS webhook/event-batch endpoints additionally support per-connection HMAC-SHA256 signature verification (`X-Webhook-Signature` + replay-window timestamp header) so high-volume external WMS event pushes are authenticated without session overhead.
3. All machine-key lifecycle events and failed auth spikes are audited and rate-limited in Redis.

---

## 6. Business constants

| Item | Values |
| --- | --- |
| Warehouses | Dynamic master data stored in the `warehouses` table (never hardcoded in enums, schemas, or UI; new locations can be added and existing names can change) |
| Business timezone | `America/Los_Angeles` default for “today”, month filters, and Extensiv date conversion |
| Currency | USD, 2 decimal places |
| Inbound status | `Open`, `Closed`, `Canceled` |
| Outbound status | `Pending`, `Shipped`, `Canceled` |
| FBA removal status | `Open`, `Complete`, `Canceled` |
| Customer status | `active`, `inactive` |
| Loading | `live_unload`, `drop_off` |
| Load type | `floor_loaded`, `palletized` |
| Container size | `20ft`, `40ft`, `53ft`, `LTL` |
| FBA box size | Standard options: `8x8x3`, `11x9x6`, `12x6x6`, `18x18x6`, `18x18x18`, `19x17x16` (stored as `varchar`, not a rigid PostgreSQL ENUM, so legacy values migrate cleanly and new sizes can be added without DDL locks) |
| Trucking delivery status | `IN TRANSIT`, `DELIVERED`, or empty |

---

## 7. Functions and workflows

### 7.1 Customers

**Function.** Maintain the companies Warehouse Republic serves. A customer is the tenant for portal users and the link for inbounds, outbounds, and FBA removals. Billing screens also use Bill.com customers, which are a separate list.

**Fields.** Name (required, unique), operations email (required), billing email, manager email, 3PL ID (optional; if entered, exactly 4 characters), Bill.com customer id (optional), status.

**Workflow — create customer**

1. Administrator opens Customers → New.
2. Enters company details and status.
3. Optionally enables portal access (available only when the caller also has `customers.portal.manage`; otherwise the toggle is hidden and rejected with 403 by the API).
4. If portal access is enabled, the system creates a Customer Viewer user for the operations email and sends a 72-hour invite.
5. Customer appears in operational pickers while active.

**Workflow — maintain customer**

1. Administrator edits details, activates, or deactivates.
2. Deactivated customers cannot be assigned to new operational records. History remains visible to staff.
3. Delete is allowed only when no inbound, outbound, or FBA removal references the customer by `customer_id`, and no project, trucking, or invoice references its `bill_customer_id`. Otherwise the API returns 409 with counts.
4. Customer view shows portal users, their status, and related record counts. Staff with `customers.portal.manage` can add, invite, resend invites (`POST /customers/:id/portal-users/:userId/invite`), activate, or deactivate that customer’s portal users from the customer view. Customer edit and view do not include a legacy `username` field; portal login uses email.

**List.** Defaults to Active. Filters: Active, Inactive, All. Search by name. Delete is shown only when the customer is removable.

**View.** Name, emails, 3PL ID, Bill.com customer id, status, portal users, and related record counts.

**Acceptance.** Renaming a customer does not break linked records. A customer user cannot open the customer master. Creating a customer does not invent an undelivered portal password.

### 7.1b Warehouses

**Function.** Maintain dynamic warehouse locations used across operational records, billing records, and staff warehouse scopes. Warehouse names are never hardcoded in code, validation schemas, or tests.

**Fields.** Name (required, unique), code (optional, unique when provided), address (optional), timezone (optional IANA timezone, defaulting to business timezone), Extensiv warehouse id (optional), status (`active` or `inactive`).

**Workflow — create and maintain warehouse**

1. Administrator opens Warehouses → New, enters warehouse details, and saves.
2. Active warehouses immediately appear in operational/billing pickers, list filters, and user warehouse-scope assignment.
3. Renaming a warehouse updates its display name across all historical and active records automatically because records store `warehouse_id`, not a warehouse name string.
4. Deactivated warehouses cannot be selected on new operational or billing records, while historical records remain visible and filterable.
5. Delete is allowed only when no inbound, outbound, FBA removal, project, trucking, invoice, or user warehouse-scope record references the warehouse. Otherwise the API returns 409 with counts.

**List.** Defaults to Active. Filters: Active, Inactive, All. Search by name or code.

### 7.2 Inbound appointments

**Function.** Schedule dock appointments for incoming freight.

**Fields.** Customer, date, start time, end time, door, container, carrier, load number, loading, load type, PO, notes, status, container size, pallets, charges, warehouse (`warehouse_id`, displayed as Warehouse / Location).

**Validation.** Date, start, end, customer, carrier, and container are required. End time is after start time. Time picker uses 15-minute steps. Notes maximum 1000 characters. Pallets and charges cannot be negative. New records start as `Open`. Default loading is live unload. Default load type is floor loaded.

**List workflow**

1. Staff open Inbounds.
2. Default view is **Today**: today’s date in the business timezone and status Open.
3. User can switch to Open, Closed, Canceled, or All.
4. User can filter by warehouse, date range, and keyword across customer, container, PO, and notes. Date range is disabled in Today mode.
5. Default sort is date, then start time. List displays Day of Week (`Mon`, `Tue`, ...), date as `MM/DD/YYYY`, and times as `h:mm A`.
6. Pallets column is shown when the view is not Open.
7. Filters remain in place after create, edit, or view.
8. List is paginated, 50 rows by default.

**Workflow — create**

1. User with `inbounds.create` opens New Inbound.
2. Selects an active customer and enters appointment details.
3. Saves. The record stores `customer_id` and `warehouse_id`, not free-text names.
4. Create collects schedule and freight fields (not status, pallets, or charges). New records start Open with pallets 0 and charges 0. Warehouse is optional for `all`-scope staff (required and constrained for restricted staff).

**Workflow — close**

1. From an Open row, user chooses Close (calling Close on a non-Open row returns 409).
2. Pallet count is required. Notes are optional and prefilled from the appointment.
3. Status becomes Closed.

**Workflow — cancel**

1. From an Open row, user chooses Cancel (calling Cancel on a non-Open row returns 409).
2. Charges are required.
3. Status becomes Canceled.

**Workflow — edit, delete, and view**

1. Edit and delete remain available for Closed and Canceled records when the user has those permissions.
2. To fix entry mistakes without reopening status: on a `Closed` inbound, a user with both `inbounds.edit` and `inbounds.close` may correct `pallets`; on a `Canceled` inbound, a user with both `inbounds.edit` and `inbounds.cancel` may correct `charges`. Both corrections are written to `audit_logs` with before/after diffs.
3. Staff view shows every inbound field, including status, warehouse, pallets, and charges.

**Workflow — export**

User with `inbounds.export` downloads CSV for the current filters. Columns: Date, Start Time, End Time, Customer, PO #, Carrier, Container Number, Container Size, Load #, Loading, Load Type, Door Number, Number of Pallets, Notes. Loading and load type use display labels.

**Portal.** Customer sees own inbounds and detail. Charges are hidden in the portal.

### 7.3 Outbound shipments

**Function.** Track outbound FBA shipments and proof of delivery.

**Fields.** Customer, FBA ID (unique), ARN, pick-done date, pick-up date, carrier, pallets, status, notes, warehouse (`warehouse_id`, displayed as Warehouse / Location), proof-of-delivery file.

**Validation.** FBA ID, pick done, pick up, customer, and pallets are required on create. Duplicate FBA ID returns 409. Create defaults status to `Pending` and may set Pending, Shipped, or Canceled. Warehouse is optional for `all`-scope staff (required and constrained for restricted staff).

**List workflow**

1. Staff open Outbounds. Default filter is Pending.
2. User filters by status, warehouse, and keyword across customer, FBA ID, and ARN.
3. Default sort is pick-up date, newest first.
4. Page shows total pending pallets for the full filtered set (`summary.pending_pallets`), not only the current page.
5. User can copy an FBA ID.
6. List shows whether a delivery file exists. It does not embed a storage URL.

**Workflow — ship**

1. User chooses Ship on a Pending row and confirms. Calling `POST /outbounds/:id/ship` on a `Shipped` or `Canceled` row returns 409.
2. Status becomes Shipped.
3. Any existing delivery file remains attached.

**Workflow — proof of delivery**

1. User with `outbounds.files.manage` uploads, replaces, or deletes a file on `Pending` or `Shipped` shipments (mutations on `Canceled` shipments return 409; download remains allowed for historical audit).
2. Allowed types: PDF, PNG, JPG, JPEG, WEBP, TIF, TIFF (verified via magic bytes, not just filename/MIME). Maximum 25 MB.
3. File is stored in object storage under the customer id, with SHA-256 recorded.
4. Authorized staff or the owning customer can download it. Responses always include `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
5. Download checks permission and tenant. Another customer’s file returns 404.

**Workflow — edit and cancel**

1. User with `outbounds.edit` opens Edit.
2. User can change shipment fields, replace the delivery file, and set status to Pending, Shipped, or Canceled.
3. Cancel is this status change. There is no separate cancel permission.

**Workflow — export**

User with `outbounds.export` downloads CSV for the current filters. Columns: FBA ID, ARN Number, Pick Done, Pick Up, Customer, Carrier, Number of Pallets, Status, Notes.

**Portal.** Customer sees own outbounds and can download own proof of delivery.

### 7.4 FBA removals

**Function.** Track Amazon removal orders from open receipt through completion.

**Removal fields.** Customer, warehouse, reference, status, created and updated timestamps.  
**SKU fields.** SKU (unique per removal — `(removal_id, sku)` unique constraint so receipt SKU selection is unambiguous), quantity, box size, box weight in pounds, quantity per box, boxes.  
**Receipt fields.** Received date, tracking, Amazon barcode, stated quantity, quantity received, quantity damaged, quantity missing. All receipt fields are required. Quantities are integers 0 or greater. SKU quantity, quantity per box, and boxes are integers 1 or greater. Box weight is 0 or greater.

**List workflow**

1. Staff open FBA Removals. Default filter is Open.
2. User can switch to Complete, Canceled, or All.
3. Keyword search matches reference, customer, and warehouse.
4. Open rows offer Mark complete, Edit, and Delete when the user has those permissions.
5. New Receipt is available from the list and from an open removal.

**Workflow — create removal**

1. User selects customer, warehouse, and reference.
2. Adds at least one SKU.
3. When quantity and quantity-per-box are entered, boxes default to the ceiling of quantity divided by quantity per box, until the user edits boxes.
4. Status starts Open.

**Workflow — receive**

1. User opens New Receipt, optionally from a removal.
2. Selects an Open removal and one of its SKUs.
3. Enters receipt quantities.
4. Missing quantity defaults to stated minus received minus damaged, and never below zero, until the user edits it.
5. UI warns if stated quantity does not equal received + damaged + missing.
6. Each receipt is saved on its own. Saving one receipt does not replace or delete other receipts.
7. Editing a receipt on an Open removal displays read-only customer, warehouse, and reference, allows changing SKU (within that removal’s SKUs), received date, tracking, barcode, and quantities, and shows the same quantity-mismatch warning.

**Workflow — complete or cancel**

1. User with `fba.complete` marks an Open removal Complete from the list or the view.
2. User with `fba.cancel` cancels an Open removal via the cancel action or by setting status to Canceled on the edit page while the removal is still Open.
3. Edit can change status among Open, Complete, and Canceled only while the current status is Open. Setting Complete requires `fba.complete`. Setting Canceled requires `fba.cancel`.
4. Removing a SKU on edit warns that receipts for that SKU will also be removed.
5. After status is Complete or Canceled, the removal, its SKUs, and its receipts cannot be edited or deleted.

**View rules**

- Show a warning when boxes do not match quantity divided by quantity per box.
- Received quantity for a SKU is the sum of received plus damaged across its receipts.
- Show a success state when received quantity equals SKU quantity; otherwise show a warning.

**Workflow — SKU report**

1. User with `fba.report` opens Reports → FBA Removals.
2. Chooses date range, status, and customer.
3. Downloads one CSV row per SKU.
4. Columns: customer, warehouse, reference, status, SKU, quantity, box size, box weight, quantity per box, boxes.
5. Date range is required by default and filters the removal creation date. Default range is the current month, with previous-month shortcut. Status filter is All, Open, Complete, or Canceled. Customer filter uses customer id.
6. Migrated removals without a trustworthy creation date are included only when the date filter is cleared. The report screen states this.

**Portal.** Customer sees own removals, SKUs, receipt progress, and the same received-quantity math. The portal cannot change removals.

### 7.5 Projects

**Function.** Record billable warehouse work as a project with catalog line items.

**Project fields.** Bill.com customer, warehouse, due date (optional), notes (maximum 70 characters), total, project lead, local invoice link, Bill invoice number, billed flag.  
**Item fields.** Bill.com item id, name, description (default `---`), quantity (1 or greater), unit price as decimal with 2 places and at least 10 digits, so prices above 999.99 save.

**Workflow — create or edit**

1. Billing user selects a Bill.com customer and warehouse.
2. Adds one or more items from the Bill.com catalog.
3. If the item does not exist, the user creates it in Bill.com from the same form and the new item is selected.
4. Choosing an item fills name and default price. User can adjust price and quantity.
5. Form shows the running total.
6. Save stores the project. Total equals the sum of quantity times unit price. Updating or deleting project items recalculates the project total and any linked local invoice total inside the same database transaction.
7. Project lead is the creating user. Users with `projects.lead.assign` (and `users.lookup`) may reassign it to any active staff user.

**Workflow — mark as billed**

1. User enters a Bill.com invoice number. If the project is already linked to a local invoice (`invoice_id IS NOT NULL`), the API returns 409 ("unlink from invoice first").
2. System stores that number and marks the project billed (`billed_manually = true`).
3. This does not send anything to Bill.com. The screen says so.

**Lock rule.** A project is locked when it belongs to an invoice already pushed to Bill.com, or when it has been marked billed. Locked projects cannot be edited, unmarked, or deleted unless the user has `billing.lock.override`. Lock-override mutations are strictly local (they do not modify Bill.com), display an explicit warning in the UI, and are audited with before/after JSON diffs.

**List.** Defaults to the current month on created date. Filters: warehouse, sent-to-Bill, keyword over notes, project lead, and client name. Shows local invoice and Bill invoice number. Project list filters remain in place after create, edit, or view.

**View.** Shows customer, warehouse, due date, notes, lead, total, invoice status, and each line’s name, description, unit price, quantity, and line total.

**Catalog refresh.** Item picker can force a refresh of Bill.com items after a new item is created.

### 7.6 Trucking

**Function.** Record freight charges tied to an Extensiv transaction.

**Fields.** Bill.com customer, warehouse, PRO number, description, Extensiv transaction id, carrier order number, ticket reference, cost to Warehouse Republic, price quoted, price billed, delivery status.

**Required.** Customer, warehouse, Extensiv transaction id, carrier order number, ticket reference, cost, quoted price, and billed price.

**Rules**

- List defaults to the current month. Filters: warehouse, sent-to-Bill, and keyword over client, PRO, carrier order, ticket, Extensiv id, and description. Warehouse filter is required on the new list so warehouse scope can be applied; the current trucking list has no warehouse control.
- Internal cost and quoted price are returned only to users with `trucking.costs.view`. Profiles with `trucking.manage` must also hold `trucking.costs.view` (enforced by API and Profile editor).
- Invoice totals use price billed.
- Mark-as-billed (including 409 when `invoice_id IS NOT NULL`) and lock-override rules match Projects.

### 7.7 Invoices and Bill.com push

**Function.** Group unbilled projects and trucking (and, in Phase 2, automated `billable_charges` generated from classified WMS event streams) into a local invoice, then add those lines to a Bill.com draft invoice.

**Local invoice fields.** Bill.com customer, warehouse, date range, description, total, `push_status` (`none`, `pending`, `pushed`, `failed`), Bill invoice id, Bill invoice number, `pushed_at`, `pushed_by`.

**List.** Defaults to the current month on created date. Filters: warehouse, date range, and keyword over client name and description. Shows total, description, push status, and Bill invoice number. Edit and delete are hidden after push unless the user has lock override.

**View.** Shows client, warehouse, created date, date range, total, description if present, linked projects with expandable line items, linked trucking rows, and Push to Bill when `push_status` is `none` (or Reconcile / Retry guidance when `failed`).

**Workflow — compose invoice**

1. User selects Bill.com customer, warehouse, and date range.
2. System loads projects and trucking that match those filters and are neither linked to any local invoice (`invoice_id IS NULL`) nor marked billed (`invoice_detail` empty and `billed_manually = false`). This prevents double-billing expenses already sitting on an unpushed local invoice.
3. All loaded rows start selected. User may deselect.
4. At least one row must remain selected.
5. User may enter an optional local description. User saves. Inside one database transaction, the local invoice is created, selected rows are locked (`SELECT ... FOR UPDATE`) and verified still uninvoiced/unbilled, and links plus invoice total are written. Nothing is sent to Bill.com yet.
6. Invoice total equals linked project totals plus linked trucking billed prices (plus any linked `billable_charges` in Phase 2).

**Workflow — edit invoice**

1. User opens an invoice that has not been pushed (`push_status = 'none'`). Client and warehouse are read-only on edit.
2. User can change the date range, selection, and description.
3. System reloads eligible expenses, drops rows outside the new range, and keeps valid selections.
4. User saves the new selection. At least one row is still required. Server rejects any expense already linked to another invoice or marked billed.

**Workflow — push to Bill.com (two-phase durable push)**

1. User with both `invoices.push` and `bill.catalog.read` opens the invoice and chooses Push to Bill.
2. System lists up to 10 Bill.com draft invoices for that customer.
3. User selects one draft.
4. Server acquires a distributed Redis lock on `invoice:{id}`, validates the idempotency key, and **commits a durable pre-push intent** (`push_status = 'pending'`, `push_target_bill_invoice_id`, `push_idempotency_key`, snapshot of line count/total) in PostgreSQL *before* calling Bill.com.
5. Server builds lines:
   - each project item: quantity, Bill item id, unit price, description from project notes or `---`
   - each trucking row: quantity 1, configured trucking Bill item id, price billed, description or `---`
   - (Phase 2) each linked `billable_charges` row: quantity, mapped `billing_codes.bill_item_id`, unit price, coded description
6. Server loads the draft, preserves its `invoiceNumber`, `invoiceDate`, and `dueDate`, keeps existing lines that have an id and non-zero quantity and price (mapping `classifications.itemId` → `itemId`), and appends the new lines.
7. Server updates the Bill.com draft.
8. On Bill.com success, server updates PostgreSQL in one transaction: `push_status = 'pushed'`, Bill invoice id, Bill invoice number, `pushed_at`, `pushed_by`, and copies the Bill invoice number onto linked projects, trucking, and charges.
9. If Bill.com fails cleanly (upstream 4xx/5xx/business error), server records `push_status = 'failed'` and `push_error`. If the outcome is uncertain (network timeout or process crash while `push_status = 'pending'`), blind retries are blocked (`409`) until an operator or reconciliation check inspects the target Bill.com draft to confirm whether the lines were applied—guaranteeing zero duplicate lines even across partial crashes.
10. After `push_status = 'pushed'`, the invoice and its linked rows are locked.

**Delete and unlink**

- Removing a row from an unpushed invoice clears both `invoice_id` and `invoice_detail` and recalculates the invoice total in the same transaction.
- Deleting a linked project or trucking row recalculates the affected invoice total in the same transaction; **if it is the last linked row on an unpushed invoice, delete returns `409 Conflict`** ("delete or edit the invoice first") so an invoice never violates the ≥1 row invariant.
- Deleting an unpushed invoice clears both `invoice_id` and `invoice_detail` on all linked rows in the same transaction.
- A pushed invoice cannot be edited or deleted without `billing.lock.override`. Lock-override changes are **local-only** (Bill.com is not modified), display an explicit warning, and are audited with before/after diffs.

### 7.8 Bill.com integration

The API owns all Bill.com communication.

| Function | Behavior |
| --- | --- |
| Session | Log in to Bill.com via v2 login, cache `sessionId` in Redis (~35 min sliding) with single-flight refresh lock, retry once after 401 |
| Customers | Paginate all non-archived Bill.com v3 customers (`max=100`, following `nextPage`). Cached ~10 minutes. Force refresh supported. |
| Items | Paginate all non-archived Bill.com v3 catalog items (`id`, `name`, `price`). Cached ~10 minutes. `force_refresh` supported after a new item is created. |
| Create item | Create a catalog item with name (max 50 chars), type, and optional price |
| Invoices | List and read Bill.com v3 invoices, including drafts for a customer |
| Create draft | Create a v2 draft invoice (`isActive: "5"`) when explicitly requested. Requires `invoices.push`. The first-release push screen merges into an existing draft; the create-draft API is still required. |
| Item types | Create-item type is one of: SERVICE, INVENTORY, UNKNOWN, OTHER_CHARGE, EXPENSE, INVENTORY_ASSEMBLY, NON_INVENTORY, GROUP, PAYMENT, SALES_TAX_GROUP, DISCOUNT, SALES_TAX, SUBTOTAL, FIXED_ASSET, CATEGORY |
| Update draft | Update a v2 draft invoice (omitting `isActive`); used server-side by the push workflow |

Every call has a timeout. Bill.com v2 can return HTTP 200 with `response_message: "Error"` on business failures; the API treats that as an upstream error and returns a readable failure to the staff user. Customer users cannot call Bill.com endpoints. The trucking Bill item id is server configuration, not a browser build variable.

### 7.9 Extensiv charges export

**Function.** Let billing staff export charges from Extensiv.

**Workflow**

1. User opens Extensiv Charges.
2. Enters filters: warehouses, transaction type, statuses, category, charge ids, created dates, confirmed dates, invoice number, event id, transaction id, customer name, customer id.
3. API converts dates to epoch milliseconds in the business timezone and requests the export. Created-from and confirmed-from are required when that date range is used; the matching “to” date is optional.
4. API streams the `text/csv` response directly with `Content-Disposition: attachment` (and formula neutralization).

**Endpoint & auth.** The staff app calls `POST /api/v1/extensiv/charges-csv` with a JSON filter body (avoiding query-string length/array issues). `GET /api/v1/extensiv/charges-csv` (repeated query params) is also retained for legacy external callers. Upstream auth posts to `{AUTH_URL}/auth/token?orgkey={ORG_KEY}` using Basic auth, caches the Bearer token in Redis (~30 minutes) with a single-flight refresh lock, retries once on 401, and sends `PUT /charges/chargeExporter`.

Only staff users with `extensiv.export` or machine callers holding a scoped API key (`Authorization: Bearer <key>`) with `extensiv.export` can run this.

### 7.10 Reports

Reports page requires `reports.view` and contains:

1. FBA Removals SKU report, which also requires `fba.report`.
2. Inbound CSV export with date range and warehouse, which also requires `inbounds.export`. This replaces the current placeholder that sends users to the Inbounds list.
3. Outbound CSV export with date range and warehouse, which also requires `outbounds.export`. This replaces the current placeholder that sends users to the Outbounds list.

List pages keep their own Export CSV buttons. A user who can open Reports but lacks one of those export permissions sees that panel disabled.

### 7.11 Prospect evaluation

Internal staff complete a four-step evaluation for a prospective customer. The page greets the signed-in user by name.

1. **General.** Business type (B2C, B2B, FBA), contract period, required start date, seasonality, annual inventory counts.
2. **Product.** Hazardous or compliance needs, other notes, pallets per month, stackable or rack required, total SKUs.
3. **Inventory flow.** Monthly inbound amount and units, special receiving requirements, outbound orders, SKUs per order, wholesale carton size when B2B, retail each size when B2C or FBA, monthly returns.
4. **Review.** Summary of answers and submit.

Submit validates conditional rules with Zod (requiring wholesale carton size when `business_type = B2B` and retail each size when `B2C` or `FBA`), persists indexed summary columns (`business_type`, `submitted_by`, `created_at`) plus the full structured `payload` JSONB in `prospect_submissions`, and emails the comma-separated operations recipients configured in `PROSPECT_NOTIFY_EMAILS`. Staff with `prospects.view` can list and inspect past submissions.

### 7.12 Files and nightly backup

**Proof of delivery.** Stored in S3-compatible object storage. Access is always through the API with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

**Nightly backup workflow**

1. Scheduler starts the backup job.
2. Worker reads inbound and outbound records from PostgreSQL.
3. Worker writes both CSV files as semicolon-separated, double-quoted fields, CRLF line endings, with `N/A` for empty optional values. Inbound columns: Date, Start Time, End Time, Customer, PO #, Carrier, Container Number, Container Size, Load #, Loading, Load Type, Door Number, Notes, Status. Outbound columns: FBA ID, ARN Number, Pick Done, Pick Up, Customer, Carrier, Pallets, Status, Notes, Delivery. Loading and load type stay as stored codes in this nightly file. `Delivery` writes the object `storage_key` (or `N/A` when no POD is attached).
4. Worker uploads both files to the configured Dropbox folder, replacing the previous files. Default paths match current operations: `/whrep-inbound/inbounds.csv` and `/whrep-inbound/outbounds.csv`.
5. Worker records success or failure in `job_runs`. Users with `audit.view` see the latest backup status card on `/access/audit` (`GET /api/v1/jobs/backup/latest`).
6. Failure alerts operations.

The job uses secret-managed credentials. It does not run inside a web request.

### 7.13 Email

Mailgun sends user invites, password resets, and prospect notifications. Staging uses a sandbox or allowlist.

### 7.14 Customer portal workflows

**Workflow — customer login**

1. Customer opens the portal and signs in.
2. Portal loads only portal pages granted by Customer Viewer.
3. Every list is limited to that customer’s records.

**Workflow — check an inbound**

1. Customer opens Inbounds.
2. Filters by date or status.
3. Opens one appointment and sees schedule, carrier, container, location, and status. Charges are not shown.

**Workflow — check an outbound**

1. Customer opens Outbounds, filters by status or keyword, and paginates results.
2. Opens a shipment and sees FBA ID, dates, carrier, pallets, and status.
3. If a proof-of-delivery file exists, customer downloads it.

**Workflow — check an FBA removal**

1. Customer opens FBA Removals, filters by status or keyword, and paginates results.
2. Opens a removal and sees SKUs, receipts, and received quantities.

The portal has no create, edit, billing, or administration functions in the first release.

### 7.15 High-throughput WMS event streaming & billing classification architecture

The platform will integrate with additional Warehouse Management Systems (beyond Extensiv) that emit high-volume operational event streams (e.g., receipts, putaways, picks, packs, shipments, storage snapshots, returns, value-added services) which must be categorized, coded, and converted into billable charges.

**Pipeline:** `WMS Producer / Webhook / Connector` → `Ingestion API (202 Accepted)` → `Durable EventStream` → `Batched Classifier & Coder Worker` → `Partitioned Event Store + Billable Charge Ledger` → `Local Invoices & Bill.com`.

**Architectural requirements built into the foundation:**

1. **Pluggable `EventStream` transport (`packages/events`):** Define clean `EventProducer` and `EventConsumer` interfaces with typed Zod envelopes (`event_id`, `wms_connection_id`, `event_type`, `warehouse_external_id`, `customer_external_id`, `occurred_at`, `schema_version`, `payload`). Start on **Redis Streams + BullMQ** in Phase 1/early Phase 2, and allow swapping the transport adapter to **Kafka / Redpanda / AWS SQS+SNS / NATS JetStream** at higher volume without rewriting ingestion routes, classifiers, or billing services.
2. **Non-blocking batch ingestion:** `POST /api/v1/integrations/wms/:connectionId/events` authenticates via scoped API key or HMAC-SHA256 webhook signature, accepts single or batched event envelopes (up to 500 events/request), validates envelopes, enqueues onto the durable stream with backpressure protection (`429`/`503` with `Retry-After` if stream lag exceeds threshold), and returns `202 Accepted` immediately.
3. **Immutable, partitioned, idempotent event store (`wms_events`):**
   - Monthly range-partitioned PostgreSQL table (`PARTITION BY RANGE (occurred_at)`) with automated partition pre-creation and retention/S3-Parquet archival policy so high event volume never degrades operational list queries.
   - Deduplication on `(wms_connection_id, external_event_id)` guarantees at-least-once stream delivery produces **exactly-once billing impact**.
4. **Batched classification & billing coding (`apps/worker`):**
   - Worker pulls configurable batches, resolves `warehouse_id` (via `warehouses` external mappings) and `customer_id`, bulk-inserts raw events (`ON CONFLICT DO NOTHING`), and evaluates prioritized declarative `billing_classification_rules` to assign a `billing_category_id` (e.g., Receiving, Storage, Pick & Pack, Returns, VAS, Accessorial) and `billing_code_id` (mapped to a Bill.com catalog `bill_item_id`, unit of measure, and rate).
   - Events that match a billable code generate rows in `billable_charges` (linked via `source_event_id` for end-to-end lineage). Events with no matching rule are flagged `unclassified` for billing-team review; malformed or failing events route to a dead-letter state (`dead_letter`) with alert notifications and one-click replay.
5. **Re-classification & auditability:** Raw event payloads are never mutated. Updating a classification rule or billing code allows authorized staff (`billing.events.reprocess`) to re-run classification on unbilled events cleanly.
6. **Unified invoicing:** `billable_charges` participate in the same `invoices` composition, lock, and two-phase Bill.com draft push workflow as `projects` and `trucking`—so finance has one billing pipeline across manual work and automated WMS streams.
7. **Phase boundary:** Phase 1 builds the structural hooks (`packages/events` interface, `api_keys`, `wms_connections`, external warehouse/customer ID mappings, extensible `invoices` line builder, and partitioned schema conventions) with zero breaking changes when Phase 2 activates live WMS connectors, the rule engine UI, and high-volume stream consumers.

---

## 8. API

Base path: `/api/v1`. JSON over HTTPS. Browser calls use the same-origin `/api` proxy with `__Host-` session cookies and CSRF tokens; machine callers use `Authorization: Bearer <api_key>` (or HMAC-SHA256 webhook signatures on WMS ingestion endpoints).

### 8.1 Errors

```json
{ "code": "forbidden", "message": "You do not have access to this action." }
```

| Status | Meaning |
| --- | --- |
| 400 | Validation failed |
| 401 | Not signed in |
| 403 | Signed in, not allowed |
| 404 | Not found, or outside the caller’s tenant or warehouse |
| 409 | Conflict, such as duplicate FBA ID, locked record, or customer still in use |
| 429 | Too many attempts |
| 502 / 504 | External system failed or timed out |

### 8.2 List response

```json
{
  "items": [],
  "pagination": { "page": 1, "page_size": 50, "total_items": 0, "total_pages": 0 },
  "summary": {}
}
```

Default page size 50. Maximum 200. Filtering, sorting (`sort_by`, `sort_dir`), and search (`q`) run on the server. `summary` is populated for lists with aggregate metrics (e.g., Outbounds returns `summary.pending_pallets`) and omitted or `{}` otherwise.

### 8.3 Endpoints

| Method | Path | Permission |
| --- | --- | --- |
| POST | `/auth/login` | Public |
| POST | `/auth/logout` | Signed in |
| GET | `/auth/me` | Signed in |
| GET | `/auth/csrf` | Public |
| POST | `/auth/password/forgot` | Public |
| POST | `/auth/password/reset` | Public |
| POST | `/auth/invite/accept` | Public |
| POST | `/auth/password/change` | `account.self` |
| POST | `/auth/google` | Public |
| GET | `/users/lookup` | `users.lookup` |
| GET, POST | `/users` | `users.view`, `users.manage` |
| GET, PATCH, DELETE | `/users/:id` | `users.view`, `users.manage` (delete requires `users.manage`) |
| POST | `/users/:id/invite` | `users.manage` |
| POST | `/users/:id/reset-password` | `users.manage` |
| POST | `/users/:id/revoke-sessions` | `users.manage` |
| GET, POST | `/api-keys` | `api_keys.manage` |
| DELETE | `/api-keys/:id` | `api_keys.manage` |
| GET, POST | `/profiles` | `access.profiles.view`, `access.profiles.manage` |
| GET, PATCH, DELETE | `/profiles/:id` | `access.profiles.view`, `access.profiles.manage` |
| POST | `/profiles/:id/clone` | `access.profiles.manage` |
| GET | `/permissions` | `access.profiles.view` |
| GET | `/audit-logs` | `audit.view` |
| GET, POST | `/customers` | view or lookup, manage (`customers.portal.manage` if enabling portal) |
| GET, PATCH, DELETE | `/customers/:id` | view, manage |
| GET, POST | `/customers/:id/portal-users` | `customers.view`, `customers.portal.manage` |
| PATCH | `/customers/:id/portal-users/:userId` | `customers.portal.manage` |
| POST | `/customers/:id/portal-users/:userId/invite` | `customers.portal.manage` |
| GET, POST | `/warehouses` | `warehouses.view` or `warehouses.lookup`, `warehouses.manage` |
| GET, PATCH, DELETE | `/warehouses/:id` | `warehouses.view`, `warehouses.manage` |
| GET, POST | `/inbounds` | view, create |
| GET, PATCH, DELETE | `/inbounds/:id` | view, edit, delete |
| POST | `/inbounds/:id/close` | `inbounds.close` |
| POST | `/inbounds/:id/cancel` | `inbounds.cancel` |
| GET | `/inbounds/export` | `inbounds.export` |
| GET, POST | `/outbounds` | view, create |
| GET, PATCH, DELETE | `/outbounds/:id` | view, edit, delete |
| POST | `/outbounds/:id/ship` | `outbounds.ship` |
| POST, DELETE | `/outbounds/:id/delivery` | `outbounds.files.manage` |
| GET | `/outbounds/:id/delivery` | `outbounds.files.download` |
| GET | `/outbounds/export` | `outbounds.export` |
| GET, POST | `/fba-removals` | view, create |
| GET, PATCH, DELETE | `/fba-removals/:id` | view, edit, delete |
| POST | `/fba-removals/:id/complete` | `fba.complete` |
| POST | `/fba-removals/:id/cancel` | `fba.cancel` |
| POST | `/fba-removals/:id/receipts` | `fba.receipts.manage` |
| PATCH, DELETE | `/fba-removals/:id/receipts/:receiptId` | `fba.receipts.manage` |
| GET | `/fba-removals/report-by-sku` | `fba.report` |
| GET, POST | `/projects` | view, manage |
| GET, PATCH, DELETE | `/projects/:id` | view, manage (`projects.lead.assign` to change lead) |
| POST | `/projects/:id/mark-billed` | `projects.manage` |
| GET, POST | `/trucking` | view, manage |
| GET, PATCH, DELETE | `/trucking/:id` | view, manage |
| POST | `/trucking/:id/mark-billed` | `trucking.manage` |
| GET, POST | `/invoices` | view, manage |
| GET, PATCH, DELETE | `/invoices/:id` | view, manage |
| POST | `/invoices/:id/push-to-bill` | `invoices.push` + `bill.catalog.read` |
| POST | `/invoices/:id/reconcile-push` | `invoices.push` + `bill.catalog.read` |
| GET | `/bill/customers` | `bill.catalog.read`. Accepts `force_refresh`. |
| GET, POST | `/bill/items` | read, manage. GET accepts `force_refresh`. |
| GET | `/bill/invoices` | `bill.catalog.read` |
| POST | `/bill/invoices` | `invoices.push` |
| GET | `/bill/invoices/:id` | `bill.catalog.read` |
| POST, GET | `/extensiv/charges-csv` | `extensiv.export` (session or scoped API key) |
| GET, POST | `/prospects` | `prospects.view`, `prospects.submit` |
| GET | `/prospects/:id` | `prospects.view` |
| GET | `/portal/inbounds`, `/portal/inbounds/:id` | `portal.inbounds.view` |
| GET | `/portal/outbounds`, `/portal/outbounds/:id` | `portal.outbounds.view` |
| GET | `/portal/outbounds/:id/delivery` | `portal.outbounds.download` |
| GET | `/portal/fba-removals`, `/portal/fba-removals/:id` | `portal.fba.view` |
| POST | `/integrations/wms/:connectionId/events` | Scoped API key or HMAC signature (`202 Accepted`, single or batch up to 500 events; Phase 2 live) |
| GET, POST, PATCH | `/wms-connections`, `/wms-connections/:id` | `integrations.wms.manage` (Phase 2) |
| GET, POST, PATCH | `/billing-categories`, `/billing-codes`, `/billing-rules` | `billing.codes.view`, `billing.codes.manage` (Phase 2) |
| GET, POST | `/wms-events`, `/wms-events/reprocess` | `billing.events.view`, `billing.events.reprocess` (Phase 2) |
| GET | `/jobs/backup/latest` | `audit.view` |
| GET | `/health/live`, `/health/ready` | Public health checks |

Portal endpoints always apply tenant scope. Staff endpoints apply permission and warehouse scope.

---

## 9. Data model

Primary keys are integers (`bigint` for high-volume event tables `wms_events` and `billable_charges`). Imported records keep their current ids, and PostgreSQL sequences are reset (`setval`) after import.

| Table | Stores |
| --- | --- |
| `users` | `first_name`, `last_name`, `email`, `password_hash`, `user_type`, `profile_id`, `customer_id` (nullable FK for customer users), `warehouse_scope` (`all` or `restricted`), `is_active`, `last_login_at` |
| `warehouses` | Dynamic warehouse master records (`name`, `code`, `address`, `timezone`, `extensiv_warehouse_id`, `external_mappings` JSONB, `status`) |
| `user_warehouses` | Join table linking restricted staff users to their assigned `warehouse_id`s |
| `profiles` | Profile name, user type, system flag |
| `permissions` | Permission catalog |
| `profile_permissions` | Permissions granted to a profile |
| `password_tokens` | Single-use invite (72h) and password reset (1h) tokens (hashed) |
| `api_keys` | Hashed scoped machine API keys (`prefix`, `key_hash`, `permissions`, `expires_at`, `revoked_at`, `last_used_at`) |
| `customers` | Customer companies (`external_mappings` JSONB for multi-WMS customer IDs, `3pl_id`, `bill_customer_id`, `status`) |
| `appointments` | Inbound appointments (`customer_id`, `warehouse_id`, `version`, ...) |
| `outbounds` | Outbound shipments (`customer_id`, `warehouse_id`, `version`) and file metadata (`storage_key`, `original_name`, `size_bytes`, `content_type`, `sha256`) |
| `fba_removals` | Removal orders (`customer_id`, `warehouse_id`, `version`) |
| `fba_removal_skus` | Removal SKU lines (`UNIQUE (removal_id, sku)`, `box_size` as `varchar`) |
| `fba_removal_receipts` | Removal receipts |
| `projects` | Billable projects (`warehouse_id`, `version`, `billed_manually`, `invoice_id`, `invoice_detail`) |
| `project_items` | Project line items |
| `trucking` | Trucking charges (`warehouse_id`, `version`, `billed_manually`, `invoice_id`, `invoice_detail`) |
| `invoices` | Local invoices (`warehouse_id`, `version`, `push_status`, `push_target_bill_invoice_id`, `push_error`, `invoice_in_bill`, `invoice_number_in_bill`, `pushed_at`, `pushed_by`) |
| `prospect_submissions` | Saved prospect evaluations (`business_type`, `submitted_by`, `payload` JSONB, `created_at`) |
| `audit_logs` | Audit events with actor, action, target, request id, and before/after JSON diffs |
| `idempotency_keys` | Safe retries and two-phase intent tracking for Bill.com push |
| `job_runs` | Backup, export, and stream-reprocess job history |
| `wms_connections` | Dynamic WMS connector configs (`provider_type`, `name`, `webhook_secret_ref`, `status`, `config` JSONB) |
| `wms_events` | Immutable, **monthly range-partitioned** (`PARTITION BY RANGE (occurred_at)`) raw WMS event store (`wms_connection_id`, `external_event_id`, `event_type`, `warehouse_id`, `customer_id`, `occurred_at`, `received_at`, `payload` JSONB, `processing_status`, `billing_category_id`, `billing_code_id`, `error_message`) |
| `billing_categories` | Top-level billing taxonomy (e.g., Receiving, Storage, Pick & Pack, VAS, Returns, Freight) |
| `billing_codes` | Charge codes mapped to `billing_category_id`, default Bill.com `bill_item_id`, unit of measure, default rate, `is_active` |
| `billing_classification_rules` | Prioritized declarative rules mapping `(wms_connection_id, event_type, payload predicates, customer/warehouse overrides)` → `(billing_category_id, billing_code_id, quantity/rate formula)` |
| `billable_charges` | Unified automated charge ledger generated from classified `wms_events` (`source_event_id`, `billing_code_id`, `warehouse_id`, `customer_id`, `bill_customer_id`, `quantity`, `unit_price`, `total`, `invoice_id`, `invoice_detail`, `billed_manually`, `version`) |

Note: Server-side browser sessions live exclusively in **Redis 7** (with a `user_sessions:{userId}` set for instant invalidation on logout, password reset, deactivation, or admin revoke); there is no duplicate PostgreSQL `sessions` table.

Integrity rules:

- Email is unique and required; `first_name` and `last_name` are stored on `users`.
- Active flag is required.
- Database `CHECK` constraint enforces exact tenant cardinality on `users`: `(user_type = 'customer' AND customer_id IS NOT NULL) OR (user_type = 'staff' AND customer_id IS NULL)`.
- Deleting/deactivating a user does not delete a customer.
- A customer with operational or billing history cannot be deleted.
- FBA ID is unique; `(removal_id, sku)` is unique per FBA removal.
- A Bill.com invoice id can be linked to only one local invoice.
- Money is stored as decimal with at least 10 digits and 2 decimal places. Project unit price is not limited to 999.99.
- Operational records store `customer_id`, not a customer name string.
- Operational and billing records (`appointments`, `outbounds`, `fba_removals`, `projects`, `trucking`, `invoices`, `billable_charges`) store `warehouse_id` referencing `warehouses(id)` (nullable only on legacy unmapped `appointments`/`outbounds` until backfilled), never a hardcoded warehouse name string or static enum.
- A warehouse referenced by operational records, billing records, or user scopes cannot be deleted (returns `409`); renaming a warehouse preserves all linked history.
- Mutable operational and billing tables include an integer `version` column for optimistic concurrency control.
- WMS event ingestion enforces idempotency on `(wms_connection_id, external_event_id)` (paired with `occurred_at` partition key or dedupe index) so duplicate deliveries never create duplicate `billable_charges`.

Required indexes cover customer plus date or status on operational tables, FBA ID, billing customer and created date, invoice Bill id, audit timestamp, WMS event processing status/customer/warehouse/occurred_at, and PostgreSQL trigram (`pg_trgm`) GIN indexes on high-cardinality keyword search columns (customer name, container, PO, FBA ID, ARN, FBA reference, PRO number, Extensiv transaction id).

---

## 10. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Performance | Default list page responds in under 400 ms at the 95th percentile, at ten times current data volume; WMS event ingestion handles bursty high-throughput batches (`202 Accepted` async buffering) without impacting interactive API latency |
| Event streaming | Pluggable `EventStream` transport (Redis Streams/BullMQ initially; Kafka/Redpanda/SQS-ready), batched consumers, monthly partitioned `wms_events`, consumer-lag monitoring, DLQ + replay |
| Pagination | Every list is paginated |
| Timeouts | Every external HTTP call has a timeout |
| Availability | Health checks for process, database, and Redis |
| Security | HTTPS, same-origin `__Host-` secure cookies, CSRF, security headers, deny-by-default permissions, Redis rate limits (default: login 10/15m per IP+email, forgot/reset 5/15m per IP, CSV exports 10/m per user, ingestion per-connection burst limits) |
| Secrets | Production process does not start if required secrets are missing |
| Files | Magic-byte type and size checks; authorized download only with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` |
| CSV | User downloads neutralize spreadsheet formulas |
| Audit | Logins, permission changes, billing pushes, lock overrides, and deletes |
| Logging | Structured logs with request id and user id. No passwords or tokens |
| Browsers | Current Chrome, Edge, Safari, and Firefox |
| Layout | Staff usable at 1280 px. Portal usable at 375 px |
| Accessibility | Labels, keyboard submit, visible focus, field-level errors |
| Backups | Database backups plus the nightly CSV job |
| Environments | Staging and production are fully separate |

---

## 11. Data migration

The new database starts empty and is loaded by a repeatable import.

1. Rehearse the import on a staging copy of the current database.
2. Seed/import dynamic `warehouses` from distinct normalized legacy warehouse/location values, then import users, customers, inbounds, outbounds, FBA removals, SKUs, receipts, projects, project items, trucking, and invoices (mapping legacy location/warehouse strings to `warehouse_id`).
3. Map current users to profiles:
   - Admin → Operations Admin
   - Employee → Warehouse Operator, except named billing users → Billing Specialist
   - Customer → Customer Viewer, linked to their customer
4. Match historical customer names on inbounds, outbounds, and removals to customer records. Operations resolves unmatched names before launch.
5. Keep existing password hashes. Rehash on next login.
6. Copy existing proof-of-delivery files into object storage.
7. Reset all PostgreSQL `IDENTITY` / serial sequences (`setval`) to `MAX(id)` for every table imported with preserved primary keys.
8. Compare record counts and money totals with the source database.
9. Launch in a maintenance window. Keep a tested rollback to the previous application and a database snapshot.

Ignore unrelated databases that are not part of this application.

---

## 12. Build sequence

1. Repository, local environment, database, CI.
2. Authentication, sessions, profiles, permissions, audit.
3. Users, profiles, warehouses, and customers.
4. Inbounds, outbounds, and file storage.
5. FBA removals, receipts, and SKU report.
6. Projects, trucking, invoices, Bill.com, and Extensiv.
7. Customer portal.
8. Reports, prospect evaluations, and nightly backup.
9. Migration rehearsal, user acceptance, launch.

Each step includes automated tests for allowed and denied access for every seed profile.

---

## 13. Launch acceptance

The application is ready to launch only when all of the following are true:

1. Every workflow in Section 7 passes user acceptance with operations and billing.
2. Each seed profile can open only its allowed pages.
3. Direct API calls without permission return 403.
4. A customer can see only that customer’s records and files.
5. Warehouse-scoped staff cannot see records from warehouses outside their assigned scope, and renaming or adding a warehouse works without breaking linked records or permissions.
6. A palletized inbound saves as palletized.
7. Two users can add receipts to the same open removal without losing data.
8. An invoice can be composed, pushed to a Bill.com sandbox draft, and retried without duplicate lines.
9. Proof of delivery can be uploaded and downloaded by staff and by the owning customer.
10. The nightly job uploads both CSV files.
11. Migrated counts and totals match the source data.
12. Rollback has been rehearsed.

---

## 14. Out of scope for the first release

- Customers creating appointments or removals
- Customer invoice or payment screens
- More than one profile per user
- Public prospect form
- Native mobile apps
- Replacing Bill.com or Extensiv
- Staff impersonating a customer

---

## 15. Decisions already made for this build

| Topic | Decision |
| --- | --- |
| Architecture | New TypeScript platform, not an extension of the current app |
| Database | PostgreSQL 16 |
| File storage | S3-compatible object storage |
| Nightly CSV destination | Dropbox, preserving the current operations drop |
| Access model | Profiles and page-level permissions |
| Employee billing access | Not granted by default |
| Portal charges | Hidden |
| Google staff login | Included |
| Customer portal hostname | `portal.warehouserepublic.com` |
| Warehouses | Dynamic `warehouses` master table (`warehouse_id` FK); no hardcoded warehouse names in code or enums |
| Sessions & API proxy | Redis 7 is the sole session store; both web apps use same-origin `/api` with isolated `__Host-` cookies |
| WMS event stream | High-throughput async ingestion (`EventStream` abstraction + partitioned `wms_events` + declarative billing categories/codes/rules → `billable_charges`) |

## 16. Decisions the product owner must confirm before build freeze

| # | Decision | Default |
| --- | --- | --- |
| 1 | Names of current employees who must receive Billing Specialist | None until named |
| 2 | Whether any warehouse operator is restricted to specific warehouse(s) | All warehouses |
| 3 | Whether operations still requires the nightly Dropbox CSV after launch | Yes |
| 4 | Who, if anyone, calls the Extensiv charges API outside the staff screen (to issue scoped API keys) | Keep the API with scoped API keys |
| 5 | Whether screens for warehouses in other timezones should display their configured `warehouses.timezone` instead of the default business timezone | Keep `America/Los_Angeles` for filters and “today”; display stored local appointment times as entered |
| 6 | Whether Read-only Staff may export inbound and outbound CSV | No |
| 7 | Whether local invoice `description` should also be pushed into Bill.com invoice notes (legacy UI placeholder claims it does, legacy push code does not send it) | Local-only until confirmed |
| 8 | Whether `warehouse_id` (location) should be required on all new inbound and outbound records going forward, and how to backfill legacy `NULL` locations | Require on new records for warehouse-scoped staff; backfill legacy `NULL`s during migration if known |
| 9 | Exact string format operations expects in nightly `outbounds.csv` `Delivery` column now that PODs live in private S3/R2 | Object `storage_key` (or `N/A`) |
| 10 | Target WMS provider(s), expected peak event rate, and initial billing categories/codes for Phase 2 stream integration | Design foundation for 1,000+ events/sec burst via `EventStream` + partitioned `wms_events`; finalize provider adapters in Phase 2 |

---

## 17. Recommended enhancements for robustness and efficiency

### 17.1 Built-in Phase 1 engineering hardening (include in initial build)

These are low-effort in a greenfield TypeScript build and directly prevent concurrency bugs, upstream outages, and slowdowns at 10× volume:

| Area | Enhancement | Why it matters |
| --- | --- | --- |
| Concurrency | Optimistic concurrency (`version` check → `409 Conflict`) on inbounds, outbounds, FBA removals, projects, trucking, and invoices | Stops silent last-write-wins overwrites when two operators edit the same record |
| Billing integrity | Transactional service-layer invariant updates with `SELECT ... FOR UPDATE` when linking expenses, recalculating totals, or pushing to Bill.com | Replaces fragile ORM signals; prevents stale invoice totals and double-billing |
| Bill.com & Extensiv auth | Redis single-flight token refresh lock | Prevents concurrent 401 storms from firing parallel logins that invalidate each other’s session |
| Bill.com catalog resilience | Stale-while-revalidate fallback cache for customers and items (with explicit `force_refresh`) | Keeps project/trucking/invoice forms usable during brief Bill.com hiccups |
| Background jobs | BullMQ retries with exponential backoff, dead-letter queue visibility, and alert webhook/email on failure | Ensures nightly Dropbox backups and emails never fail silently |
| Search performance | Server-side debounced search + PostgreSQL `pg_trgm` indexes on container, PO, FBA ID, ARN, reference, PRO, Extensiv ID, customer name | Keeps substring search under 400 ms at 10×+ volume without full table scans |
| Exports | Streaming CSV generation on the API (interactive exports + nightly backup) with formula neutralization | Constant memory on large date ranges; prevents OOM or proxy timeouts |
| List UX & efficiency | URL query-string state for filters, sort, and pagination across **all** list pages | Preserves view across refresh, back navigation, and shared links without fragile client context |
| File safety | Verify uploaded POD magic bytes (not just filename/MIME), store SHA-256 checksum, and run a periodic orphan-object cleanup worker | Prevents spoofed uploads and leaked object-storage files on replace/delete |
| Abuse protection | Redis rate limiting on login, forgot/reset password, and CSV export endpoints | Protects auth from brute force and the DB from repeated large exports |
| Contract safety | Generate frontend API client and types from the Fastify/Zod OpenAPI spec in CI | Eliminates frontend/backend field-name drift (such as legacy `loadType` vs `load_type`) |
| Auditability | Store before/after JSON diffs on audit log entries for billing mutations, lock overrides, and profile changes | Gives finance and admins a complete trail of what changed, not just that a change occurred |

### 17.2 High-ROI operational enhancements (optional Phase 1.5 / Phase 2)

| Enhancement | Benefit |
| --- | --- |
| Operational summary strip on landing page | Immediate visibility of Today’s open inbounds, pending outbound pallets, open FBA removals, and unbilled projects/trucking |
| Admin Jobs & Integration Health screen | View nightly backup history, trigger a manual backup run, inspect failed emails/jobs, and test Bill.com/Extensiv connectivity without SSH |
| Non-blocking dock-conflict warning on Inbound create/edit | Flags overlapping Open appointments on the same location and door number before saving |
| Async export queue fallback for large date ranges | Moves oversized exports or slow Extensiv pulls to BullMQ with download from job history so browser requests never time out |
| Bill.com customer picker on local Customer edit | Links local `customers.bill_customer_id` cleanly so future portal billing views and cross-system reports work without manual ID entry |
| WMS Event Stream & Automated Billing Rule Engine (Phase 2) | Activates live multi-WMS connectors on top of the Phase 1 `packages/events` & partitioned `wms_events` foundation: visual billing-category/code/rule management, unclassified-event review queue, DLQ replay, and S3 Parquet cold archival |

---

## 18. Final check

Checked against the current application routes, screens, models, and backup job, and against this document’s own access rules.

### Closed in this revision

- Seed profiles now list the permissions that were only implied, including export, file download, prospect submit, and `account.self`.
- Outbound cancel is specified as an edit status change, matching the current edit screen.
- FBA cancel and status changes are specified as edit actions that work only while the removal is Open.
- Inbound create and edit do not set status, pallets, or charges; close and cancel do.
- FBA list default filter, search, and receipt entry points are specified.
- Nightly backup CSV columns and format are specified. The nightly inbound file includes Status and does not include pallets. The interactive inbound export includes pallets and does not include Status. Those two files stay different, matching current operations files.
- Invite acceptance page and API are specified.
- Bill.com create-draft API, catalog item types, and force refresh are specified.
- Reports export panels require the matching export permission. List-page CSV exports remain.
- Portal login does not offer Google sign-in.
- 403 and 404 pages are specified for both apps.
- Invoice list and view, customer list and view, staff inbound view, and receipt required fields are specified.
- Close requires pallets. Cancel requires charges.
- Project unit price is wide enough for amounts above 999.99.
- Users are deactivated rather than deleted.
- Nightly backup Dropbox paths and job-status visibility are specified.
- Extensiv date conversion is specified as epoch milliseconds, along with its Basic → Bearer token auth lifecycle.
- API permission and route gaps closed: `POST /bill/invoices` requires `invoices.push` (not `bill.catalog.read`); added `/users/:id/reset-password`, `/profiles/:id` (`GET`/`PATCH`/`DELETE`), `/profiles/:id/clone`, `/customers/:id/portal-users`, and `/prospects/:id` (with staff route `/prospects/:id`).
- Warehouse scope rules for dynamic `warehouses` and nullable `warehouse_id` specified (`warehouses` master table + `user_warehouses` join table; no hardcoded warehouse names; required and constrained to assigned warehouse(s) for restricted staff; legacy `NULL` rows visible only to `all`-scope staff).
- Transactional service-layer rules replace legacy Django signals for project/invoice total recalculation and clearing both `invoice_id` and `invoice_detail` on unlink/delete; invoice edit locks client and warehouse; Bill.com v2 HTTP-200 error handling and draft line preservation are specified.
- Customer delete checks operational `customer_id` links and linked `bill_customer_id` billing rows; legacy `username` field removed from customer edit/view.
- Added Section 17 with Phase 1 engineering hardening and optional Phase 1.5/2 operational enhancements.
- Closed architecture, auth, RBAC, and billing edge-case gaps: Redis as sole session store (removed duplicate DB `sessions` table), mandatory same-origin `/api` proxy with `__Host-` cookies, split invite (72h) vs password reset (1h) expiries, scoped machine API keys & webhook HMAC signatures, permission dependencies (`trucking.manage` → `trucking.costs.view`, billing manage/push → `bill.catalog.read`, customer portal toggle → `customers.portal.manage`), `projects.lead.assign` + `users.lookup`, last-admin guard on `PATCH /profiles/:id`, `users.first_name`/`last_name` and `users.customer_id` CHECK constraint, two-phase durable Bill.com push (`push_status` + `/reconcile-push`), 409 guards on `mark-billed` for linked rows and deleting an invoice's last row, audited post-close/cancel inbound corrections, outbound `ship`/POD status rules, unique `(removal_id, sku)` and `varchar` `box_size`, POD download hardening headers, `POST /extensiv/charges-csv`, backup status card on `/access/audit`, and post-migration PK sequence reset (`setval`).
- Added high-throughput WMS event-streaming & billing classification architecture (Section 7.15, `packages/events`, partitioned `wms_events`, `wms_connections`, `billing_categories`, `billing_codes`, `billing_classification_rules`, `billable_charges`) so upcoming multi-WMS integrations plug directly into invoicing and Bill.com without schema rewrites.

### Intentional differences from the current application

These are required corrections, not omissions:

- Billing, Bill.com, Extensiv, customer master, users, and reports are permission-gated. A warehouse operator no longer receives billing access by being logged in.
- Customer portal is read-only and hides inbound charges. The current customer login can reach staff screens and APIs.
- Customer records use IDs. Renaming a customer does not break history.
- Proof-of-delivery files move to object storage.
- Lists are paginated on the server.
- Inbound and outbound CSV exports use the current filters. The current screens export the full loaded set.
- Reports inbound and outbound panels run real exports instead of placeholder links.
- Creating a customer no longer auto-creates a portal user with a random password.
- User delete is replaced by deactivate.
- Trucking list gains a warehouse filter.

### Remaining gaps that do not block the handover

- Current inbound and outbound records store customer names, including names that may not match a customer record. Migration must resolve those before launch.
- Current FBA removals have no creation timestamp. Imported rows need a migration timestamp rule before the SKU report date filter can include them.
- The current prospect form is not linked in navigation and does not save. The new form saves and is listed.
- The current Extensiv export has no screen. The new staff page is an addition, so the existing integration is usable.

No current staff route is missing from the page catalog. Signup is not part of the current routed application or this build. Django admin is not part of this build.

---

*End of handover specification.*

