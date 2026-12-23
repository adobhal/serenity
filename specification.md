# Warehouse Republic Operations Platform
## Greenfield Application Specification — Handover Document

| | |
| --- | --- |
| **Document** | Complete build specification for a new application |
| **Status** | Ready for implementation handover, after final gap check |
| **Date** | 2026-12-23 (America/Chicago) |
| **Audience** | Product owner, engineering, QA, operations, billing |
| **Build type** | Clean greenfield rewrite. The new system is built from this document. The current `whrep-admin` application is a reference for business behavior and a source of data to migrate. It is not the codebase to extend. |

This is the single document to hand to a team that will design, build, test, and launch the replacement platform. It defines the product, the technology stack, access control, every function, and every workflow.

---

## 1. Purpose

Warehouse Republic operates two warehouses, **Ontario** and **Reidsville**. Extensiv is the warehouse management system. Bill.com is the accounts-receivable system. This platform is the operational system for the work those products do not cover:

1. Schedule and track inbound dock appointments.
2. Track outbound FBA shipments and store proof of delivery.
3. Manage Amazon FBA removal orders, SKU packing details, and receiving.
4. Record billable warehouse projects and trucking charges.
5. Compose local invoices and push them into Bill.com draft invoices.
6. Export Extensiv charges.
7. Maintain customer records and give each customer a private portal for their own shipments and removals.
8. Administer users through profiles and page-level permissions.

The new platform replaces the current internal admin panel. Day-one launch must support every workflow operations and billing use today, with corrected security, access control, and data integrity.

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
| Cache, sessions, queues | **Redis 7** | Sessions, rate limits, Bill.com/Extensiv tokens, job queue |
| Background jobs | **BullMQ** | Nightly backups, retries, future async exports |
| Staff web app | **React 19 + Vite + React Router + TanStack Query + Ant Design** | Internal operations and billing UI |
| Customer portal | **React 19 + Vite + React Router + TanStack Query + Ant Design** | External customer UI, separate app and hostname |
| Auth | Server-side sessions in Redis, **httpOnly Secure SameSite=Lax** cookie, CSRF token | Browser apps never store tokens in localStorage |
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
    api/                 Fastify API
    worker/              BullMQ workers and schedulers
    staff-web/           Internal React app
    customer-portal/     Customer React app
  packages/
    contracts/           Zod schemas, enums, permission codes, page catalog
    api-client/          Typed client generated from OpenAPI
    ui/                  Shared Ant Design components and formatters
    db/                  Drizzle schema, migrations, seeds, data import
  infra/                 Docker, nginx, GitHub Actions
```

### 2.3 Hostnames

| App | Hostname |
| --- | --- |
| Staff app | `admin.warehouserepublic.com` |
| Customer portal | `portal.warehouserepublic.com` |
| API | Same-origin `/api` on each hostname, or `api.warehouserepublic.com` |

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
Staff browser ──► staff-web ──► API ──► PostgreSQL
Customer browser ──► customer-portal ──► API ──► Redis
                                      ├──► S3-compatible storage
                                      ├──► Bill.com
                                      ├──► Extensiv
                                      ├──► Mailgun
                                      └──► Google token verification
Worker ──► PostgreSQL ──► Dropbox (nightly CSV)
```

Rules:

- Browsers never receive Bill.com, Extensiv, Mailgun, Dropbox, or storage credentials.
- The API is the only writer of business data.
- The worker runs scheduled jobs. It does not serve user traffic.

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
| Warehouse scope | `all`, `Ontario`, or `Reidsville`. Limits which warehouse’s rows a staff user can see and change. |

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
10. The system refuses to deactivate or re-profile the last active user who can manage users and profiles.
11. Unauthenticated requests return 401. Authenticated but unauthorized requests return 403.
12. Inactive users cannot log in, and an existing session is rejected on the next request.

### 4.3 Permission catalog

#### Administration

| Permission | Allows |
| --- | --- |
| `users.view` | View users |
| `users.manage` | Create, edit, deactivate, invite, send reset, revoke sessions |
| `access.profiles.view` | View profiles and permission catalog |
| `access.profiles.manage` | Create, clone, and edit profiles |
| `audit.view` | View audit log |
| `account.self` | View own account and change own password. Granted to every signed-in profile. |

#### Customers

| Permission | Allows |
| --- | --- |
| `customers.view` | View customer master records |
| `customers.manage` | Create, edit, activate, deactivate, delete when allowed |
| `customers.portal.manage` | Enable portal access and manage that customer’s portal users |
| `customers.lookup` | Read customer id, name, and status for pickers |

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
| `trucking.view` | List and view trucking |
| `trucking.manage` | Create, edit, delete unlocked trucking; mark as billed |
| `trucking.costs.view` | See internal cost and quoted price |
| `invoices.view` | List and view invoices |
| `invoices.manage` | Create, edit, delete unlocked invoices |
| `invoices.push` | Push an invoice to Bill.com |
| `billing.lock.override` | Change or delete a billed record |
| `bill.catalog.read` | Read Bill.com customers, items, and drafts |
| `bill.catalog.manage` | Create a Bill.com catalog item |
| `extensiv.export` | Run the Extensiv charges export |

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
| Warehouse Operator | staff | all, or one warehouse | Inbounds, outbounds, and FBA operations. Customer lookup only. No billing, no user admin |
| Billing Specialist | staff | all | Projects, trucking, invoices, Bill.com, Extensiv, cost fields. View-only on warehouse operations. No lock override |
| Read-only Staff | staff | all | View warehouse, billing, and customer records. No mutations |
| Customer Viewer | customer | not applicable | Portal read access to own inbounds, outbounds, proof of delivery, and FBA removals |

Warehouse Operator does **not** receive billing permissions. The old application allowed any logged-in user to call billing APIs. That behavior is not carried forward. People who do billing are assigned Billing Specialist or Operations Admin before launch.

Every seed profile also receives `account.self`.

| Profile | Additional grants that must be seeded |
| --- | --- |
| Operations Admin | Every staff permission |
| Warehouse Operator | Inbound, outbound, and FBA operate permissions, including list CSV export, proof-of-delivery upload and download, receipt management, complete, and cancel. No delete. No Reports page by default. `customers.lookup`. `prospects.submit`. |
| Billing Specialist | View and manage permissions for projects, trucking, and invoices; `invoices.push`; Bill.com catalog read and create; Extensiv export; `trucking.costs.view`; warehouse view; proof-of-delivery download; `customers.lookup`. No lock override. |
| Read-only Staff | View permissions for inbounds, outbounds, FBA, projects, trucking, invoices, and customers. Proof-of-delivery download. No trucking cost view. No inbound or outbound CSV export. |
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
| Users, profiles, audit | Full | No | No | No | No |
| Reports and FBA SKU report | Yes | No | No | No | No |
| Extensiv charges | Yes | No | Yes | No | No |
| Prospect form | Yes | Yes | No | No | No |
| Portal pages | No | No | No | No | Yes |

### 4.7 Authorization screens

**Users.** List name, email, user type, profile, warehouse scope, tenant, status, last login. Administrators can create a user, assign a profile, set warehouse scope, activate or deactivate, resend an invite, send a password reset, and revoke sessions. Creating a user sends an invite email. The administrator does not rely on an undelivered password. Users are deactivated rather than deleted, so audit history and project-lead links remain intact.

**Profiles.** List profiles, clone a profile, and edit permissions grouped by page. A profile that still has users cannot be deleted. Operations Admin must always retain user and profile management.

**Audit.** Read-only log filterable by date, actor, action, and record.

**Account.** Any logged-in user can change their own password. They cannot change their own profile.

### 4.8 Request authorization

On every API request the server:

1. Resolves the session. Missing session → 401.
2. Loads the user. Inactive or missing user → 401.
3. Loads profile permissions, user type, tenant, and warehouse scope.
4. Checks the permission required by the endpoint. Missing → 403.
5. If the user is a customer, requires a tenant and filters every query by that tenant.
6. If warehouse scope is not `all`, filters by warehouse or location. On create and edit, warehouse-scoped staff have `location` / `warehouse` required and locked to their assigned warehouse. Legacy rows with `location IS NULL` are visible only to staff with warehouse scope `all` until backfilled.
7. If the record is billing-locked, requires `billing.lock.override` for edit or delete.
8. If the record exists but is outside the caller’s tenant or warehouse, returns 404.
9. Writes an audit event for security and billing mutations.

`GET /api/v1/auth/me` returns the user, profile, permission list, warehouse scope, and tenant. Both web apps build navigation only from that permission list and the page catalog. The signed-in header includes Account and Logout. Staff navigation also includes Prospect form when the profile has `prospects.submit`.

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
2. Mailgun sends a single-use link that expires in 1 hour.
3. User sets a password that meets policy: at least 10 characters, not entirely numeric, not a common password. The form displays live policy feedback and enables submit only once requirements are met.
4. Link cannot be reused. Successful reset revokes existing sessions.
5. The forgot-password response does not reveal whether the email exists.

### 5.4 Password change

Logged-in user opens Account, enters current password and new password, and the API updates the hash only after the current password is confirmed.

---

## 6. Business constants

| Item | Values |
| --- | --- |
| Warehouses | `Ontario`, `Reidsville` |
| Business timezone | `America/Los_Angeles` for “today”, month filters, and Extensiv date conversion |
| Currency | USD, 2 decimal places |
| Inbound status | `Open`, `Closed`, `Canceled` |
| Outbound status | `Pending`, `Shipped`, `Canceled` |
| FBA removal status | `Open`, `Complete`, `Canceled` |
| Customer status | `active`, `inactive` |
| Loading | `live_unload`, `drop_off` |
| Load type | `floor_loaded`, `palletized` |
| Container size | `20ft`, `40ft`, `53ft`, `LTL` |
| FBA box size | `8x8x3`, `11x9x6`, `12x6x6`, `18x18x6`, `18x18x18`, `19x17x16` |
| Trucking delivery status | `IN TRANSIT`, `DELIVERED`, or empty |

---

## 7. Functions and workflows

### 7.1 Customers

**Function.** Maintain the companies Warehouse Republic serves. A customer is the tenant for portal users and the link for inbounds, outbounds, and FBA removals. Billing screens also use Bill.com customers, which are a separate list.

**Fields.** Name (required, unique), operations email (required), billing email, manager email, 3PL ID (optional; if entered, exactly 4 characters), Bill.com customer id (optional), status.

**Workflow — create customer**

1. Administrator opens Customers → New.
2. Enters company details and status.
3. Optionally enables portal access.
4. If portal access is enabled, the system creates a Customer Viewer user for the operations email and sends an invite.
5. Customer appears in operational pickers while active.

**Workflow — maintain customer**

1. Administrator edits details, activates, or deactivates.
2. Deactivated customers cannot be assigned to new operational records. History remains visible to staff.
3. Delete is allowed only when no inbound, outbound, or FBA removal references the customer by `customer_id`, and no project, trucking, or invoice references its `bill_customer_id`. Otherwise the API returns 409 with counts.
4. Customer view shows portal users, their status, and related record counts. Staff with `customers.portal.manage` can add, invite, activate, or deactivate that customer’s portal users from the customer view. Customer edit and view do not include a legacy `username` field; portal login uses email.

**List.** Defaults to Active. Filters: Active, Inactive, All. Search by name. Delete is shown only when the customer is removable.

**View.** Name, emails, 3PL ID, Bill.com customer id, status, portal users, and related record counts.

**Acceptance.** Renaming a customer does not break linked records. A customer user cannot open the customer master. Creating a customer does not invent an undelivered portal password.

### 7.2 Inbound appointments

**Function.** Schedule dock appointments for incoming freight.

**Fields.** Customer, date, start time, end time, door, container, carrier, load number, loading, load type, PO, notes, status, container size, pallets, charges, location.

**Validation.** Date, start, end, customer, carrier, and container are required. End time is after start time. Time picker uses 15-minute steps. Notes maximum 1000 characters. Pallets and charges cannot be negative. New records start as `Open`. Default loading is live unload. Default load type is floor loaded.

**List workflow**

1. Staff open Inbounds.
2. Default view is **Today**: today’s date in the business timezone and status Open.
3. User can switch to Open, Closed, Canceled, or All.
4. User can filter by location, date range, and keyword across customer, container, PO, and notes. Date range is disabled in Today mode.
5. Default sort is date, then start time. List displays Day of Week (`Mon`, `Tue`, ...), date as `MM/DD/YYYY`, and times as `h:mm A`.
6. Pallets column is shown when the view is not Open.
7. Filters remain in place after create, edit, or view.
8. List is paginated, 50 rows by default.

**Workflow — create**

1. User with `inbounds.create` opens New Inbound.
2. Selects an active customer and enters appointment details.
3. Saves. The record stores the customer id, not a free-text name.
4. Create and edit collect schedule and freight fields. They do not set status, pallets, or charges. New records start Open with pallets 0 and charges 0. Location is optional.

**Workflow — close**

1. From an Open row, user chooses Close.
2. Pallet count is required. Notes are optional and prefilled from the appointment.
3. Status becomes Closed.

**Workflow — cancel**

1. From an Open row, user chooses Cancel.
2. Charges are required.
3. Status becomes Canceled.

**Workflow — edit, delete, and view**

1. Edit and delete remain available for Closed and Canceled records when the user has those permissions.
2. Staff view shows every inbound field, including status, location, pallets, and charges.

**Workflow — export**

User with `inbounds.export` downloads CSV for the current filters. Columns: Date, Start Time, End Time, Customer, PO #, Carrier, Container Number, Container Size, Load #, Loading, Load Type, Door Number, Number of Pallets, Notes. Loading and load type use display labels.

**Portal.** Customer sees own inbounds and detail. Charges are hidden in the portal.

### 7.3 Outbound shipments

**Function.** Track outbound FBA shipments and proof of delivery.

**Fields.** Customer, FBA ID (unique), ARN, pick-done date, pick-up date, carrier, pallets, status, notes, location, proof-of-delivery file.

**Validation.** FBA ID, pick done, pick up, customer, and pallets are required on create. Duplicate FBA ID returns 409. Create defaults status to `Pending` and may set Pending, Shipped, or Canceled. Location is optional.

**List workflow**

1. Staff open Outbounds. Default filter is Pending.
2. User filters by status, location, and keyword across customer, FBA ID, and ARN.
3. Default sort is pick-up date, newest first.
4. Page shows total pending pallets for the full filtered set, not only the current page.
5. User can copy an FBA ID.
6. List shows whether a delivery file exists. It does not embed a storage URL.

**Workflow — ship**

1. User chooses Ship on a Pending row and confirms.
2. Status becomes Shipped.
3. Any existing delivery file remains attached.

**Workflow — proof of delivery**

1. User with file permission uploads a file on create, edit, or view.
2. Allowed types: PDF, PNG, JPG, JPEG, WEBP, TIF, TIFF. Maximum 25 MB.
3. File is stored in object storage under the customer id.
4. Authorized staff or the owning customer can download it.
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
**SKU fields.** SKU, quantity, box size, box weight in pounds, quantity per box, boxes.  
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
7. Project lead is the creating user. Operations Admin may reassign it.

**Workflow — mark as billed**

1. User enters a Bill.com invoice number.
2. System stores that number and marks the project billed.
3. This does not send anything to Bill.com. The screen says so.

**Lock rule.** A project is locked when it belongs to an invoice already pushed to Bill.com, or when it has been marked billed. Locked projects cannot be edited or deleted unless the user has `billing.lock.override`. Every override is audited.

**List.** Defaults to the current month on created date. Filters: warehouse, sent-to-Bill, keyword over notes, project lead, and client name. Shows local invoice and Bill invoice number. Project list filters remain in place after create, edit, or view.

**View.** Shows customer, warehouse, due date, notes, lead, total, invoice status, and each line’s name, description, unit price, quantity, and line total.

**Catalog refresh.** Item picker can force a refresh of Bill.com items after a new item is created.

### 7.6 Trucking

**Function.** Record freight charges tied to an Extensiv transaction.

**Fields.** Bill.com customer, warehouse, PRO number, description, Extensiv transaction id, carrier order number, ticket reference, cost to Warehouse Republic, price quoted, price billed, delivery status.

**Required.** Customer, warehouse, Extensiv transaction id, carrier order number, ticket reference, cost, quoted price, and billed price.

**Rules**

- List defaults to the current month. Filters: warehouse, sent-to-Bill, and keyword over client, PRO, carrier order, ticket, Extensiv id, and description. Warehouse filter is required on the new list so warehouse scope can be applied; the current trucking list has no warehouse control.
- Internal cost and quoted price are returned only to users with `trucking.costs.view`.
- Invoice totals use price billed.
- Mark-as-billed and lock rules match Projects.

### 7.7 Invoices and Bill.com push

**Function.** Group unbilled projects and trucking into a local invoice, then add those lines to a Bill.com draft invoice.

**Local invoice fields.** Bill.com customer, warehouse, date range, description, total, Bill invoice id, Bill invoice number.

**List.** Defaults to the current month on created date. Filters: warehouse, date range, and keyword over client name and description. Shows total, description, and Bill invoice number. Edit and delete are hidden after push unless the user has lock override.

**View.** Shows client, warehouse, created date, date range, total, description if present, linked projects with expandable line items, linked trucking rows, and Push to Bill when the invoice is not yet pushed.

**Workflow — compose invoice**

1. User selects Bill.com customer, warehouse, and date range.
2. System loads projects and trucking that match those filters and are neither linked to any local invoice (`invoice_id IS NULL`) nor marked billed (`invoice_detail` empty and `billed_manually = false`). This prevents double-billing expenses already sitting on an unpushed local invoice.
3. All loaded rows start selected. User may deselect.
4. At least one row must remain selected.
5. User may enter an optional local description. User saves. Inside one database transaction, the local invoice is created, selected rows are locked and verified still uninvoiced/unbilled, and links plus invoice total are written. Nothing is sent to Bill.com yet.
6. Invoice total equals linked project totals plus linked trucking billed prices.

**Workflow — edit invoice**

1. User opens an invoice that has not been pushed. Client and warehouse are read-only on edit.
2. User can change the date range, selection, and description.
3. System reloads eligible expenses, drops rows outside the new range, and keeps valid selections.
4. User saves the new selection. At least one row is still required. Server rejects any expense already linked to another invoice or marked billed.

**Workflow — push to Bill.com**

1. User with both `invoices.push` and `bill.catalog.read` opens the invoice and chooses Push to Bill.
2. System lists up to 10 Bill.com draft invoices for that customer.
3. User selects one draft.
4. Server builds lines:
   - each project item: quantity, Bill item id, unit price, description from project notes or `---`
   - each trucking row: quantity 1, configured trucking Bill item id, price billed, description or `---`
5. Server loads the draft, preserves its `invoiceNumber`, `invoiceDate`, and `dueDate`, keeps existing lines that have an id and non-zero quantity and price (mapping `classifications.itemId` → `itemId`), and appends the new lines.
6. Server updates the Bill.com draft.
7. Server stores the Bill invoice id, Bill invoice number, `pushed_at`, and `pushed_by` on the local invoice and copies the number onto the linked projects and trucking rows inside one transaction.
8. The push uses an idempotency key and a distributed lock on the invoice id so concurrent clicks or retries never append lines a second time.
9. After push, the invoice is locked.

**Delete and unlink**

- Removing a row from an unpushed invoice clears both `invoice_id` and `invoice_detail` and recalculates the invoice total in the same transaction.
- Moving or deleting a linked project or trucking row recalculates the affected invoice total(s) in the same transaction.
- Deleting an unpushed invoice clears both `invoice_id` and `invoice_detail` on all linked rows in the same transaction.
- A pushed invoice cannot be edited or deleted without lock override.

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
4. User receives the CSV result or download link.

**Auth and upstream call.** API authenticates to `{AUTH_URL}/auth/token?orgkey={ORG_KEY}` using Basic auth, caches the Bearer token in Redis (~30 minutes) with a single-flight refresh lock, retries once on 401, and sends `PUT /charges/chargeExporter` with the filter payload.

Only users with `extensiv.export` can run this. The same capability remains available as an API for any existing external caller.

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

Submit saves the evaluation and emails operations. Staff with view permission can list past submissions.

### 7.12 Files and nightly backup

**Proof of delivery.** Stored in S3-compatible object storage. Access is always through the API.

**Nightly backup workflow**

1. Scheduler starts the backup job.
2. Worker reads inbound and outbound records from PostgreSQL.
3. Worker writes both CSV files as semicolon-separated, double-quoted fields, CRLF line endings, with `N/A` for empty optional values. Inbound columns: Date, Start Time, End Time, Customer, PO #, Carrier, Container Number, Container Size, Load #, Loading, Load Type, Door Number, Notes, Status. Outbound columns: FBA ID, ARN Number, Pick Done, Pick Up, Customer, Carrier, Pallets, Status, Notes, Delivery. Loading and load type stay as stored codes in this nightly file. Delivery is the stored file reference or `N/A`.
4. Worker uploads both files to the configured Dropbox folder, replacing the previous files. Default paths match current operations: `/whrep-inbound/inbounds.csv` and `/whrep-inbound/outbounds.csv`.
5. Worker records success or failure in job history. Users with `audit.view` can see the latest backup status.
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

---

## 8. API

Base path: `/api/v1`. JSON over HTTPS. Browser calls use the session cookie and CSRF token.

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

Default page size 50. Maximum 200. Filtering, sorting, and search run on the server.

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
| GET, POST | `/users` | `users.view`, `users.manage` |
| GET, PATCH | `/users/:id` | `users.view`, `users.manage` |
| POST | `/users/:id/invite` | `users.manage` |
| POST | `/users/:id/reset-password` | `users.manage` |
| POST | `/users/:id/revoke-sessions` | `users.manage` |
| GET, POST | `/profiles` | `access.profiles.view`, `access.profiles.manage` |
| GET, PATCH, DELETE | `/profiles/:id` | `access.profiles.view`, `access.profiles.manage` |
| POST | `/profiles/:id/clone` | `access.profiles.manage` |
| GET | `/permissions` | `access.profiles.view` |
| GET | `/audit-logs` | `audit.view` |
| GET, POST | `/customers` | view or lookup, manage |
| GET, PATCH, DELETE | `/customers/:id` | view, manage |
| GET, POST | `/customers/:id/portal-users` | `customers.view`, `customers.portal.manage` |
| PATCH | `/customers/:id/portal-users/:userId` | `customers.portal.manage` |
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
| GET, PATCH, DELETE | `/projects/:id` | view, manage |
| POST | `/projects/:id/mark-billed` | `projects.manage` |
| GET, POST | `/trucking` | view, manage |
| GET, PATCH, DELETE | `/trucking/:id` | view, manage |
| POST | `/trucking/:id/mark-billed` | `trucking.manage` |
| GET, POST | `/invoices` | view, manage |
| GET, PATCH, DELETE | `/invoices/:id` | view, manage |
| POST | `/invoices/:id/push-to-bill` | `invoices.push` |
| GET | `/bill/customers` | `bill.catalog.read`. Accepts `force_refresh`. |
| GET, POST | `/bill/items` | read, manage. GET accepts `force_refresh`. |
| GET | `/bill/invoices` | `bill.catalog.read` |
| POST | `/bill/invoices` | `invoices.push` |
| GET | `/bill/invoices/:id` | `bill.catalog.read` |
| GET | `/extensiv/charges-csv` | `extensiv.export` |
| GET, POST | `/prospects` | `prospects.view`, `prospects.submit` |
| GET | `/prospects/:id` | `prospects.view` |
| GET | `/portal/inbounds`, `/portal/inbounds/:id` | `portal.inbounds.view` |
| GET | `/portal/outbounds`, `/portal/outbounds/:id` | `portal.outbounds.view` |
| GET | `/portal/outbounds/:id/delivery` | `portal.outbounds.download` |
| GET | `/portal/fba-removals`, `/portal/fba-removals/:id` | `portal.fba.view` |
| GET | `/jobs/backup/latest` | `audit.view` |
| GET | `/health/live`, `/health/ready` | Public health checks |

Portal endpoints always apply tenant scope. Staff endpoints apply permission and warehouse scope.

---

## 9. Data model

Primary keys are integers. Imported records keep their current ids.

| Table | Stores |
| --- | --- |
| `users` | Email, password hash, user type, profile, warehouse scope, active flag, last login |
| `profiles` | Profile name, user type, system flag |
| `permissions` | Permission catalog |
| `profile_permissions` | Permissions granted to a profile |
| `sessions` | Server sessions |
| `password_tokens` | Invite and reset tokens |
| `customers` | Customer companies |
| `customer_users` | Link from a customer user to a customer |
| `appointments` | Inbound appointments |
| `outbounds` | Outbound shipments and file metadata (storage key, original name, size, content type, SHA-256) |
| `fba_removals` | Removal orders |
| `fba_removal_skus` | Removal SKU lines |
| `fba_removal_receipts` | Removal receipts |
| `projects` | Billable projects (`version`, `billed_manually`, `invoice_id`, `invoice_detail`) |
| `project_items` | Project line items |
| `trucking` | Trucking charges (`version`, `billed_manually`, `invoice_id`, `invoice_detail`) |
| `invoices` | Local invoices (`version`, `invoice_in_bill`, `invoice_number_in_bill`, `pushed_at`, `pushed_by`) |
| `prospect_submissions` | Saved prospect evaluations |
| `audit_logs` | Audit events with actor, action, target, request id, and before/after JSON diffs |
| `idempotency_keys` | Safe retries for Bill.com push |
| `job_runs` | Backup and export job history |

Integrity rules:

- Email is unique and required.
- Active flag is required.
- A customer user must be linked to a customer.
- Deleting a user does not delete a customer.
- A customer with operational or billing history cannot be deleted.
- FBA ID is unique.
- A Bill.com invoice id can be linked to only one local invoice.
- Money is stored as decimal with at least 10 digits and 2 decimal places. Project unit price is not limited to 999.99.
- Operational records store `customer_id`, not a customer name string.
- Mutable operational and billing tables include an integer `version` column for optimistic concurrency control.

Required indexes cover customer plus date or status on operational tables, FBA ID, billing customer and created date, invoice Bill id, audit timestamp, and PostgreSQL trigram (`pg_trgm`) GIN indexes on high-cardinality keyword search columns (customer name, container, PO, FBA ID, ARN, FBA reference, PRO number, Extensiv transaction id).

---

## 10. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Performance | Default list page responds in under 400 ms at the 95th percentile, at ten times current data volume |
| Pagination | Every list is paginated |
| Timeouts | Every external HTTP call has a timeout |
| Availability | Health checks for process, database, and Redis |
| Security | HTTPS, secure cookies, CSRF, security headers, deny-by-default permissions |
| Secrets | Production process does not start if required secrets are missing |
| Files | Type and size checks; authorized download only |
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
2. Import users, customers, inbounds, outbounds, FBA removals, SKUs, receipts, projects, project items, trucking, and invoices.
3. Map current users to profiles:
   - Admin → Operations Admin
   - Employee → Warehouse Operator, except named billing users → Billing Specialist
   - Customer → Customer Viewer, linked to their customer
4. Match historical customer names on inbounds, outbounds, and removals to customer records. Operations resolves unmatched names before launch.
5. Keep existing password hashes. Rehash on next login.
6. Copy existing proof-of-delivery files into object storage.
7. Compare record counts and money totals with the source database.
8. Launch in a maintenance window. Keep a tested rollback to the previous application and a database snapshot.

Ignore unrelated databases that are not part of this application.

---

## 12. Build sequence

1. Repository, local environment, database, CI.
2. Authentication, sessions, profiles, permissions, audit.
3. Users, profiles, and customers.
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
5. Warehouse-scoped staff cannot see the other warehouse.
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

## 16. Decisions the product owner must confirm before build freeze

| # | Decision | Default |
| --- | --- | --- |
| 1 | Names of current employees who must receive Billing Specialist | None until named |
| 2 | Whether any warehouse operator is limited to Ontario or Reidsville | All warehouses |
| 3 | Whether operations still requires the nightly Dropbox CSV after launch | Yes |
| 4 | Who, if anyone, calls the Extensiv charges API outside the staff screen | Keep the API |
| 5 | Whether Reidsville screens should display Eastern time instead of Pacific business time | Keep `America/Los_Angeles` for filters and “today”; display stored local appointment times as entered |
| 6 | Whether Read-only Staff may export inbound and outbound CSV | No |
| 7 | Whether local invoice `description` should also be pushed into Bill.com invoice notes (legacy UI placeholder claims it does, legacy push code does not send it) | Local-only until confirmed |
| 8 | Whether `location` should be required on all new inbound and outbound records going forward, and how to backfill legacy `NULL` locations | Require on new records for warehouse-scoped staff; backfill legacy `NULL`s during migration if known |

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
- Warehouse scope rules for nullable `location` specified (required and locked to scope for warehouse-scoped staff; legacy `NULL` rows visible only to `all`-scope staff).
- Transactional service-layer rules replace legacy Django signals for project/invoice total recalculation and clearing both `invoice_id` and `invoice_detail` on unlink/delete; invoice edit locks client and warehouse; Bill.com v2 HTTP-200 error handling and draft line preservation are specified.
- Customer delete checks operational `customer_id` links and linked `bill_customer_id` billing rows; legacy `username` field removed from customer edit/view.
- Added Section 17 with Phase 1 engineering hardening and optional Phase 1.5/2 operational enhancements.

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

