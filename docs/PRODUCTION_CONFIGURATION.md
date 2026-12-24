# Production Configuration Guide

Reference blueprint for sizing, configuring, securing, and operating **Serenity** (Warehouse Republic operations platform) in production.

> For step-by-step release rollouts and rollback procedures, see [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md). For architecture details, see [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## 1. Recommended Production Topology

```mermaid
flowchart TB
  subgraph Edge["Edge / TLS Termination (HTTPS)"]
    AdminHost["admin.warehouserepublic.com<br/>(X-App-Surface: staff)"]
    PortalHost["portal.warehouserepublic.com<br/>(X-App-Surface: portal)"]
  end

  subgraph Web["Static SPAs (CDN or nginx)"]
    StaffSPA["staff-web"]
    PortalSPA["customer-portal"]
  end

  subgraph Compute["Application Containers (Same Image Tag)"]
    API["apps/api (2+ stateless replicas)<br/>Fastify :3001"]
    Worker["apps/worker (1–2 replicas)<br/>BullMQ + WMS Stream Consumer"]
  end

  subgraph Data["Managed Stateful Services"]
    PGPrimary["PostgreSQL 16 (Multi-AZ Primary)"]
    PGRead["PostgreSQL 16 Read Replica (Optional)"]
    Redis["Redis 7 (TLS + Auth, AOF, noeviction)"]
    S3["Private S3 / Cloudflare R2 Bucket"]
  end

  subgraph External["External Integrations"]
    Integrations["Bill.com · Extensiv · Mailgun · Dropbox · Google SSO"]
  end

  AdminHost --> StaffSPA
  PortalHost --> PortalSPA
  AdminHost -->|/api/*| API
  PortalHost -->|/api/*| API

  API --> PGPrimary
  API -.->|read-mostly routes| PGRead
  API --> Redis
  API --> S3
  API --> Integrations

  Worker --> PGPrimary
  Worker --> Redis
  Worker --> S3
  Worker --> Integrations
```

---

## 2. Infrastructure Sizing & Service Requirements

| Component | Recommended Managed Service / Runtime | Baseline Sizing | Critical Requirements |
| --- | --- | --- | --- |
| **Edge / Reverse Proxy** | Cloud LB / Cloudflare + nginx (`infra/nginx.conf`) | Managed HA | Serve Staff Web and Customer Portal on **separate hostnames**; proxy `/api/` same-origin; **overwrite** `X-App-Surface` (`staff` vs `portal`) and `X-Forwarded-For` at the edge. |
| **Static SPAs** (`staff-web`, `customer-portal`) | CDN (CloudFront / Cloudflare Pages) or `infra/Dockerfile.web` | Static | `Cache-Control: public, max-age=31536000, immutable` on `/assets/*`; `Cache-Control: no-cache` on `index.html`. |
| **API (`apps/api`)** | 2+ containers (`infra/Dockerfile.api`, Node 22/24) | 1–2 vCPU, 1–2 GB RAM / replica | Stateless; liveness probe `GET /api/v1/health/live`, readiness probe `GET /api/v1/health/ready`. |
| **Worker (`apps/worker`)** | 1–2 containers (`infra/Dockerfile.worker`) | 1–2 vCPU, 1–2 GB RAM / replica | Deploy the **same commit/tag** as API. Scales horizontally across the WMS Redis Stream consumer group (`EVENT_STREAM_GROUP`). |
| **PostgreSQL 16** | Managed HA (AWS RDS Multi-AZ, Aurora, Cloud SQL, Neon) | 2–4 vCPU, 4–8 GB RAM, SSD | TLS (`sslmode=require`), daily automated snapshots + PITR. Optional `DATABASE_READ_URL` replica for read-heavy list/summary queries. |
| **Redis 7** | Managed Redis (ElastiCache, Upstash, Memorystore, Redis Cloud) | 1–2 GB RAM | **TLS (`rediss://`) and/or password auth required** by startup guards; enable AOF persistence; set eviction policy to **`noeviction`** (required for BullMQ & Redis Streams). |
| **Object Storage** | AWS S3 or Cloudflare R2 | Private bucket | Block all public access, enable bucket versioning, and configure lifecycle rules for temporary async export objects. |

### Database Connection Pool Budgeting

Keep total open connections safely below PostgreSQL's `max_connections` (or place PgBouncer in transaction mode in front of Postgres):

```text
total_primary_connections = (api_replicas × DATABASE_POOL_MAX) + (worker_replicas × worker_DATABASE_POOL_MAX)
```

Defaults: API `DATABASE_POOL_MAX=20` (and `DATABASE_READ_POOL_MAX=20` when `DATABASE_READ_URL` is set), Worker `DATABASE_POOL_MAX=10`.

---

## 3. Environment Configuration

Store all secrets in your platform secret manager (AWS Secrets Manager, GCP Secret Manager, Vault, Doppler, etc.) — never commit `.env` files to git. See [`.env.example`](../.env.example) for the complete key catalog.

### 3.1 Startup-Enforced Production Variables

When `NODE_ENV=production`, **`apps/api/src/config.ts`** and **`apps/worker/src/config.ts`** refuse to boot if any of these variables are missing, insecure, or left at development defaults:

| Variable | Applies To | Production Requirement |
| --- | --- | --- |
| `NODE_ENV` | API, Worker | `production` (activates strict secret & Redis TLS/auth checks) |
| `SESSION_SECRET` | API | ≥ 32 random characters; **must not** start with `dev-only` |
| `WMS_WEBHOOK_ENCRYPTION_KEY` | API | ≥ 16 chars (recommend 32+ random bytes); encrypts WMS webhook signing secrets at rest |
| `DATABASE_URL` | API, Worker | PostgreSQL 16 connection string with TLS (`?sslmode=require`) |
| `REDIS_URL` | API, Worker | Must use TLS (`rediss://`) and/or authentication credentials (`assertProductionRedisUrl`) |
| `S3_ACCESS_KEY_ID` | API, Worker | Production IAM / R2 key (**must not** be `minioadmin`) |
| `S3_SECRET_ACCESS_KEY` | API, Worker | Production IAM / R2 secret (**must not** be `minioadmin`) |

### 3.2 Core Runtime & Security Variables

```env
# Application & origins
NODE_ENV=production
APP_TIMEZONE=America/Los_Angeles
API_HOST=0.0.0.0
API_PORT=3001
STAFF_APP_URL=https://admin.warehouserepublic.com
PORTAL_APP_URL=https://portal.warehouserepublic.com

# HTTP / Cookie security
COOKIE_SECURE=true                 # Switches session cookie to __Host-whrep_sid (HTTPS only)
TRUST_PROXY=1                      # Exact reverse-proxy hop count for X-Forwarded-For

# Database pools
DATABASE_POOL_MAX=20               # API primary pool
DATABASE_READ_URL=                 # Optional read-replica URL (API only)
DATABASE_READ_POOL_MAX=20          # API read-replica pool

# Object storage (AWS S3 or Cloudflare R2)
S3_REGION=us-east-1                # Use "auto" for Cloudflare R2
S3_BUCKET=whrep-pod-prod
S3_ENDPOINT=                       # Omit for AWS S3; set https://<account>.r2.cloudflarestorage.com for R2
S3_FORCE_PATH_STYLE=false          # false for AWS S3; true for R2/MinIO path-style
```

### 3.3 Integrations, Worker Schedules & Alerting

```env
# Email (verify SPF / DKIM / DMARC on sending domain)
EMAIL_PROVIDER=mailgun
MAILGUN_API_KEY=<prod-mailgun-key>
MAILGUN_DOMAIN=mg.warehouserepublic.com
EMAIL_FROM=no-reply@warehouserepublic.com
PROSPECT_NOTIFY_EMAILS=ops@warehouserepublic.com

# Google Staff SSO (also pass VITE_GOOGLE_CLIENT_ID & VITE_GOOGLE_ALLOWED_DOMAIN at staff-web build time)
GOOGLE_CLIENT_ID=<oauth-client-id>.apps.googleusercontent.com
GOOGLE_ALLOWED_DOMAIN=warehouserepublic.com

# Bill.com (live production endpoints & org)
BILL_API_V2_URL=https://api.bill.com/api/v2
BILL_API_V3_URL=https://gateway.prod.bill.com/connect/v3
BILL_DEV_KEY=<prod-dev-key>
BILL_USERNAME=<prod-username>
BILL_PASSWORD=<prod-password>
BILL_ORG_ID=<prod-org-id>
BILL_TRUCKING_ITEM_ID=<prod-trucking-item-id>

# Extensiv WMS
EXTENSIV_AUTH_URL=https://secure-wms.com
EXTENSIV_API_URL=https://secure-wms.com
EXTENSIV_ORG_KEY=<prod-org-key>
EXTENSIV_CLIENT_ID=<prod-client-id>
EXTENSIV_CLIENT_SECRET=<prod-client-secret>

# Worker schedules & alerts
BACKUP_CRON=0 2 * * *
ORPHAN_POD_CRON=0 3 * * 0
DROPBOX_APP_KEY=<prod-dropbox-key>
DROPBOX_APP_SECRET=<prod-dropbox-secret>
DROPBOX_REFRESH_TOKEN=<prod-dropbox-refresh-token>
DROPBOX_INBOUND_PATH=/whrep-inbound/inbounds.csv
DROPBOX_OUTBOUND_PATH=/whrep-inbound/outbounds.csv
JOB_ALERT_WEBHOOK_URL=https://hooks.slack.com/services/...

# WMS Event Stream tuning
EVENT_STREAM_DRIVER=redis
EVENT_STREAM_KEY=whrep:wms:events
EVENT_STREAM_GROUP=whrep-billing-classifiers
EVENT_STREAM_MAX_LAG=50000
EVENT_STREAM_BATCH_SIZE=200
```

---

## 4. Security & Edge Hardening

- **Strict origin & session isolation:** Serve Staff Web and Customer Portal on separate hostnames. Configure the proxy to set `X-App-Surface: staff` on the staff host and `X-App-Surface: portal` on the portal host (the API gives `X-App-Surface` precedence over request body hints and rejects mismatches with `403`).
- **Response headers (see [`infra/nginx.conf`](../infra/nginx.conf)):**
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (at TLS terminator)
  - Host-tailored `Content-Security-Policy` (allow `https://accounts.google.com` on the staff host only; strict `'self'` on customer portal)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **Seed safety:** Never run `pnpm db:seed:sample` in production. When running `pnpm db:seed` to synchronize permissions/system profiles, set `SEED_ADMIN_EMAIL` to an existing production admin so no bootstrap account is created.
- **Container & supply-chain hygiene:** Production Dockerfiles (`infra/Dockerfile.{api,worker,web}`) enforce `pnpm install --frozen-lockfile` and run non-root where configured.

---

## 5. Observability, Health Checks & Alerting

Both `apps/api` and `apps/worker` emit structured JSON logs via **Pino**. Ship stdout/stderr logs to your centralized log platform (Datadog, CloudWatch, Grafana Loki, etc.) and configure alerts on:

| Signal | Threshold / Condition | Action |
| --- | --- | --- |
| `GET /api/v1/health/ready` | Non-`200` (`503`) for > 30s | Page on-call; check DB/Redis connectivity and pool health |
| DB pool saturation | `checks.db_pool_waiting > 0` sustained | Scale Postgres or tune `DATABASE_POOL_MAX` / PgBouncer |
| API `5xx` rate | > 1% over 5 minutes | Inspect Pino logs by `reqId` |
| WMS backpressure | `503` (`code: "backpressure"`) on `/api/v1/integrations/wms/:id/events` | Scale worker replicas or raise `EVENT_STREAM_BATCH_SIZE` |
| Redis memory / stream lag | Memory > 75% or stream lag approaching `EVENT_STREAM_MAX_LAG` | Verify worker consumer health; never enable key eviction |
| Worker job failures | Any alert on `JOB_ALERT_WEBHOOK_URL` | Inspect `/access/jobs` and worker logs |

---

## 6. Production Go-Live Checklist

- [ ] Separate DNS + TLS certificates provisioned for `admin.*` and `portal.*`
- [ ] Reverse proxy sets `X-App-Surface`, `X-Forwarded-For`, HSTS, CSP, and security headers
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY` verified
- [ ] Unique production `SESSION_SECRET` and `WMS_WEBHOOK_ENCRYPTION_KEY` stored in secret manager
- [ ] Managed Postgres 16 (Multi-AZ + PITR) and Redis 7 (`rediss://` + `noeviction` + AOF) provisioned
- [ ] Private S3/R2 bucket created with production IAM credentials (not `minioadmin`) and versioning enabled
- [ ] `pnpm db:migrate` applied cleanly and `pnpm db:seed` run with `SEED_ADMIN_EMAIL` set to a real admin
- [ ] Bill.com live credentials, Extensiv, Mailgun (SPF/DKIM/DMARC), Google SSO, and Dropbox verified
- [ ] `JOB_ALERT_WEBHOOK_URL` and health/log alerts tested end-to-end
- [ ] Post-deploy smoke test: `GET /api/v1/health/ready`, staff login, customer portal login, and `/access/jobs`
