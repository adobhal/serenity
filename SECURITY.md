# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| `main` (active development) | Yes |
| Older tags | Support only if explicitly maintained for production |

Security fixes are applied on `main` and backported to release branches when production runs tagged releases.

## Reporting a vulnerability

**Do not** open a public GitHub issue for security bugs.

Report privately to your Warehouse Republic engineering / security contact (e.g. **ops@warehouserepublic.com** or your internal security channel). Include:

- Description and impact
- Steps to reproduce
- Affected component (`api`, `worker`, `staff-web`, `customer-portal`, infrastructure)
- Whether production or staging is affected

We aim to acknowledge reports within **2 business days** and provide a remediation timeline when confirmed.

## Sensitive data

This platform processes **operational and customer business data**. Contributors must:

- Never commit secrets (`.env`, API keys, Bill.com credentials, Dropbox tokens, production dumps).
- Never attach production database exports, POD files, or customer PII to issues or PRs.
- Use local Docker Compose, Mailpit, MinIO, and Bill.com **sandbox** credentials for development.

`.env` is gitignored; use [`.env.example`](./.env.example) as the template for required keys.

## Design assumptions (for reviewers)

- **Sessions** live in Redis; browsers use `httpOnly` cookies and **CSRF** on state-changing API calls.
- **Staff** and **portal** apps use **separate hostnames** and same-origin `/api` proxies setting `X-App-Surface` (which takes precedence over request-body surface hints on login) so cookies and sessions do not cross apps.
- **Passwords**: Argon2id for new hashes; legacy Django `pbkdf2_sha256` verified on login then rehashed; password verification runs before surface/tenant checks to avoid user-type enumeration.
- **RBAC**: Fine-grained permission codes enforced server-side; warehouse scope applied on data routes and intersected on async worker exports.
- **Files**: Proof-of-delivery objects in private S3-compatible storage; downloads require authorization.
- **Integrations**: Bill.com, Extensiv, Mailgun, Google token verification, and machine **API keys** are server-side only.

## Dependency hygiene

- CI and production Dockerfiles (`infra/Dockerfile.*`) strictly enforce `pnpm install --frozen-lockfile`.
- [Dependabot](.github/dependabot.yml) proposes dependency updates; review release notes for supply-chain risk.
- Run `pnpm test` and targeted e2e after major dependency bumps.

## Production hardening checklist

Before exposing a new environment to the internet:

- Strong unique `SESSION_SECRET` (≥ 32 characters). Per-session CSRF tokens are stored in Redis with the session (no separate `CSRF_SECRET`).
- `COOKIE_SECURE=true` behind HTTPS.
- Separate staging vs production databases, Redis, and object-storage buckets.
- Bill.com and Extensiv **production** credentials only on production; staging uses sandboxes.
- Worker and API images built from `infra/Dockerfile.*` with non-root users where configured.
- nginx (or platform TLS) sets security headers — see [`infra/nginx.conf`](./infra/nginx.conf).

Details: [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).