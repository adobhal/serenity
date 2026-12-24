# Contributing

Thank you for working on the Serenity (Warehouse Republic operations) platform. This repo is a **pnpm + Turborepo** monorepo; most changes touch one app or package and shared contracts.

## Prerequisites

- **Node.js** ≥ 22 (CI uses 24)
- **pnpm** 10.15 (`corepack enable && corepack prepare pnpm@10.15.0 --activate`)
- **Docker** for local Postgres, Redis, Mailpit, and MinIO (or equivalent services)

## First-time setup

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev   # starts API, worker, staff-web, and customer-portal
```

To run just one service (e.g. worker alone):

```bash
pnpm --filter @whrep/worker dev
```

See [`README.md`](./README.md) for URLs, seed admin credentials, and integration env vars.

## Making changes

Find the right files by domain in [`docs/MODULE_MAP.md`](./docs/MODULE_MAP.md). After substantive edits, run **`pnpm verify:quick`** (typecheck, lint, OpenAPI check, unit tests). Agent-oriented workflow detail is in [`AGENTS.md`](./AGENTS.md).

### Where to put code

| Change | Location |
| --- | --- |
| API routes / middleware | `apps/api` |
| Background jobs | `apps/worker` |
| Staff UI | `apps/staff-web` |
| Customer portal | `apps/customer-portal` |
| Zod schemas, permissions, constants | `packages/contracts` |
| DB schema / migrations | `packages/db` (SQL migrations + Drizzle schema) |
| Shared React / CSS | `packages/ui` |
| HTTP client types | `packages/api-client` (generated — see below) |

Prefer extending **`@whrep/contracts`** for values shared between API and frontends (permission codes, list filter params, ops summary links).

### API contract

If you change request/response shapes or routes:

```bash
pnpm openapi:generate
pnpm openapi:check   # must pass in CI (fails on git diff in generated files)
```

`openapi:export` boots Fastify in `NODE_ENV=test` with in-memory adapters (no live Redis/DB queries needed). Do not hand-edit `packages/api-client/openapi.json` or `packages/api-client/src/generated/openapi.ts`.

### Database

- Update the Drizzle schema in `packages/db/src/schema.ts` **and** add a matching numbered SQL file under `packages/db/migrations/` (e.g. `0002_...sql`).
- `pnpm db:migrate` applies `.sql` files in lexical order inside transactions and records them in `_schema_migrations`.
- Run `pnpm db:migrate` locally and note migration steps in the PR.
- Avoid breaking changes to seeded permission codes without a data migration plan.

## Verification (run before opening a PR)

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test
pnpm test:coverage   # when touching covered pure logic (see vitest.coverage.config.ts)
```

Optional but recommended:

```bash
RUN_DB_SMOKE=1 DATABASE_URL=postgres://whrep:whrep@localhost:5432/whrep \
  SESSION_SECRET=dev-only-change-in-production-min-32-chars \
  pnpm --filter @whrep/api test src/routes/smoke.integration.test.ts

pnpm e2e:install
pnpm e2e
```

## Pull requests

Use the [PR template](.github/pull_request_template.md). In short:

- Keep PRs focused; link issue or spec section when relevant.
- Never commit `.env`, credentials, or customer data.
- Include screenshots for visible UI changes.
- Call out **migrations**, **env var** additions (update `.env.example`), and **Bill.com / Extensiv** behavior changes.

## Code style

- **TypeScript** strict mode; match existing patterns in the file you edit.
- **ESLint** + **Prettier** — `pnpm lint`, `pnpm format:check` (CI does not run format check today; run locally if you touch many files).
- Minimize scope: no drive-by refactors in the same PR unless necessary for the fix.

## Security

See [`SECURITY.md`](./SECURITY.md). Do not discuss vulnerabilities in public issues.

## Questions

- Product / workflow: [`specification.md`](./specification.md)
- Deploy / cutover: [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md), [`docs/MIGRATION.md`](./docs/MIGRATION.md)
- Architecture overview: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)