# Deployment

How to run Serenity in **staging** and **production**. Local development is documented in [`README.md`](../README.md). For recommended production sizing, startup-enforced variables, security headers, and alerting thresholds, see [`docs/PRODUCTION_CONFIGURATION.md`](./PRODUCTION_CONFIGURATION.md).

## Topology

| Component | Role |
| --- | --- |
| **staff-web** | Static SPA (Vite build) served at `admin.warehouserepublic.com` |
| **customer-portal** | Static SPA at `portal.warehouserepublic.com` |
| **api** | Single Fastify process (`apps/api`), port 3001 |
| **worker** | BullMQ consumers + schedulers (`apps/worker`) — **at least one replica** |
| **PostgreSQL 16** | Transactional data + partitioned `wms_events` |
| **Redis 7** | Sessions, CSRF, rate limits, queues, Redis Streams |
| **Object storage** | S3 or Cloudflare R2 for PODs and async export artifacts |
| **nginx** (or platform LB) | TLS termination, same-origin `/api` proxy |

Reference proxy config: [`infra/nginx.conf`](../infra/nginx.conf).

```
                    ┌─────────────┐     ┌─────────────┐
  Staff browsers ──►│ nginx       │     │ nginx       │◄── Portal browsers
                    │ admin host  │     │ portal host │
                    └──────┬──────┘     └──────┬──────┘
                           │ /api              │ /api  (X-App-Surface)
                           └────────┬──────────┘
                                    ▼
                              ┌──────────┐
                              │ API      │
                              └────┬─────┘
           ┌───────────────────────┼───────────────────────┐
           ▼                       ▼                       ▼
      PostgreSQL               Redis                  S3 / R2
           ▲
           │
      ┌────┴─────┐
      │ Worker   │──► Dropbox (backup) · Mailgun · Bill.com · Extensiv
      └──────────┘
```

## Docker images

Build from the repository root. Note that `Dockerfile.web` is parameterized by `APP_NAME` (`staff-web` or `customer-portal`) and builds a standalone nginx image serving `/usr/share/nginx/html`:

```bash
docker build -f infra/Dockerfile.api -t whrep-api:latest .
docker build -f infra/Dockerfile.worker -t whrep-worker:latest .
docker build -f infra/Dockerfile.web --build-arg APP_NAME=staff-web -t whrep-staff-web:latest .
docker build -f infra/Dockerfile.web --build-arg APP_NAME=customer-portal -t whrep-customer-portal:latest .
```

**Static asset layout note:** [`infra/nginx.conf`](../infra/nginx.conf) is a combined reverse-proxy template expecting static bundles mounted at `/usr/share/nginx/staff-web` and `/usr/share/nginx/customer-portal`. If you deploy the two `Dockerfile.web` containers separately behind an ingress/load balancer, proxy `/` to each web container and `/api/` to `api:3001` with `X-App-Surface: staff` or `portal`.

Typical flow: CI builds images → push to registry → deploy API + worker + web behind TLS terminator.

## Environment separation

| Resource | Staging | Production |
| --- | --- | --- |
| Hostnames | Staging admin / portal hosts | `admin.*` / `portal.*` |
| `DATABASE_URL` | Dedicated DB | Dedicated DB |
| `REDIS_URL` | Dedicated instance | Dedicated instance |
| `S3_BUCKET` | Staging bucket | Production bucket |
| Bill.com | Sandbox / stage URLs | Live org credentials |
| Extensiv | Test org if available | Production org |
| Email | Mailgun sandbox / test inboxes | Production domain |
| `SEED_*` | Test admins / optional `SEED_WAREHOUSES` | Caution: `pnpm db:seed` creates `SEED_ADMIN_EMAIL` (default `admin@warehouserepublic.com`) if not present; in prod set `SEED_ADMIN_EMAIL` to an existing admin or rotate/remove bootstrap credentials immediately |

**Staging must not email real customers** or push live Bill.com invoices unless explicitly approved.

## Required environment variables

Use [`.env.example`](../.env.example) as the master list. When `NODE_ENV=production`, `apps/api/src/config.ts` refuses to start if `SESSION_SECRET` (missing or prefixed with `dev-only`), `DATABASE_URL`, `REDIS_URL`, or default MinIO-style `S3_*` credentials are set, and `apps/worker/src/config.ts` refuses to start if `DATABASE_URL`, `REDIS_URL`, or non-default `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (`minioadmin`) are missing. Production-critical keys:

| Variable | Notes |
| --- | --- |
| `NODE_ENV` | `staging` or `production` (strict secret check runs on `production`) |
| `SESSION_SECRET` | ≥ 32 chars (schema min 16), unique per environment, no `dev-only` prefix |
| `WMS_WEBHOOK_ENCRYPTION_KEY` | Required in production; dedicated AES key for WMS webhook signing secrets at rest (falls back to `SESSION_SECRET` in dev only) |
| `COOKIE_SECURE` | `true` when served over HTTPS (switches cookie name to `__Host-whrep_sid`) |
| `TRUST_PROXY` | Number of reverse-proxy hops for `X-Forwarded-For` (typically `1` behind nginx) |
| `DATABASE_URL` | PostgreSQL connection string |
| `DATABASE_POOL_MAX` | API primary pool size (default 20) |
| `DATABASE_READ_URL` | Optional read replica; when set, lookup list + operations summary use `readDb` |
| `DATABASE_READ_POOL_MAX` | Read pool size when `DATABASE_READ_URL` is set (default 20) |
| `REDIS_URL` | Required for sessions, rate limits, BullMQ, and Redis Streams; production must use authenticated remote Redis (not default localhost) |
| `STAFF_APP_URL` / `PORTAL_APP_URL` | Canonical browser origins (invite/reset links) |
| `S3_*` | Bucket, region, credentials, `S3_FORCE_PATH_STYLE` (`true` for MinIO/R2 path-style) |
| `EMAIL_PROVIDER` + Mailgun or SMTP | `mailgun`, `smtp`, or `noop` |
| `BACKUP_CRON` / `ORPHAN_POD_CRON` | Worker cron schedules (`APP_TIMEZONE`, defaults `0 2 * * *` and `0 3 * * 0`) |
| `JOB_ALERT_WEBHOOK_URL` | Optional Slack-compatible webhook for failed worker jobs |
| Bill.com / Extensiv / Dropbox / Google | As needed for enabled integrations |

Store secrets in the platform secret manager — never in git.

## Deploy procedure (checklist)

1. **Migrate database** — run `pnpm db:migrate` (applies numbered `.sql` files in `packages/db/migrations/` tracked in `_schema_migrations`) against the target `DATABASE_URL`.
2. **Sync permissions / profiles** — if permissions or system profiles changed, run `pnpm db:seed` with `SEED_ADMIN_EMAIL` set to an existing production admin email so no extra bootstrap account is created.
3. **Deploy API** — roll out new API revision; verify `GET /api/v1/health/live` (`200`) and `GET /api/v1/health/ready` (`200` when DB + Redis OK, `503` if degraded).
4. **Deploy worker** — roll out worker with the **same** image tag / commit as API (shared contracts & schema).
5. **Deploy static apps** — staff-web and customer-portal builds to CDN/nginx roots or web containers.
6. **Reload nginx** — confirm `/api` proxy sets `X-App-Surface` (`staff` vs `portal`) per hostname.
7. **Smoke test** — staff login, one read-only API call, portal login shell, and check `/access/jobs` (**Jobs & Integrations**) for queue/job status.

## Operations

| Concern | Guidance |
| --- | --- |
| **Horizontal scaling** | API stateless; scale on CPU/latency. Redis and Postgres are single-writer bottlenecks — plan read replicas only if needed later. |
| **Worker** | Required for async CSV exports, nightly Dropbox backup, WMS event consumer, scheduled maintenance. Alert on failed jobs (`JOB_ALERT_WEBHOOK_URL`). |
| **Logs** | JSON via Pino from API/worker; aggregate in your log stack. |
| **Backups** | Postgres automated backups + nightly operational CSV to Dropbox (when configured). |
| **File storage** | Versioning/lifecycle on POD bucket; worker orphan POD cleanup job. |

## Rollback

1. Revert to previous API/worker/web image tags.
2. If a migration is **backward compatible**, no DB rollback. If not, restore Postgres from pre-deploy snapshot (maintenance window).
3. Document rollback in change ticket; see [`MIGRATION.md`](./MIGRATION.md) for cutover-specific rollback.

## CI parity

GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, lint, `openapi:check`, build, unit tests, migrate+seed, and Playwright e2e against Postgres + Redis service containers. A green `main` branch is the minimum bar before promoting artifacts to staging.