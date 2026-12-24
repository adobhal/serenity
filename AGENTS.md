# Agent guide (Cursor / automation)

Instructions for AI coding agents working in this repository.

## Project

**Serenity** — Warehouse Republic operations platform (TypeScript monorepo). Product reference: [`specification.md`](./specification.md). Human onboarding: [`README.md`](./README.md), [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Layout

- `apps/api` — Fastify API; do not import from staff-web/portal into api.
- `apps/worker` — BullMQ; keep long-running and cron logic here, not in API handlers.
- `apps/staff-web`, `apps/customer-portal` — Vite React SPAs; use `@whrep/ui` and `@whrep/api-client`.
- `packages/contracts` — Shared Zod + permissions; prefer adding shared constants here.
- `packages/db` — Schema (`src/schema.ts`) and numbered SQL migrations (`migrations/*.sql`, tracked in `_schema_migrations`); run `pnpm db:migrate` after schema changes.
- `packages/api-client` — **Generated** OpenAPI types; run `pnpm openapi:generate` after API contract changes.

## Commands

```bash
pnpm install
pnpm dev                    # API + worker + both SPAs (turbo run dev)
pnpm --filter @whrep/worker dev   # worker standalone
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:coverage          # pure-logic coverage thresholds
pnpm openapi:check          # required when API types change
pnpm e2e                    # needs Postgres/Redis; see playwright.config.ts
```

## Conventions

- **Minimize diff scope**; match existing naming and patterns in each package.
- **RBAC**: use permission codes from `@whrep/contracts`; enforce server-side.
- **Browser auth**: sessions + CSRF — never store tokens in `localStorage`.
- **Secrets**: never commit `.env` or real credentials; update `.env.example` when adding env vars.
- **Commits**: only when the user explicitly asks; do not force-push `main`.

## Testing expectations

- Add or extend Vitest tests for pure logic and permission contracts.
- API behavior: `apps/api/src/routes/api.test.ts` or lib tests under `apps/api/src/lib/`.
- UI shell/auth: `packages/ui` tests; cross-app shell: `apps/staff-web` integration tests.
- Do not claim e2e passed without running `pnpm e2e` when UI/auth flows change.

## Docs

When changing deploy, migration, or security behavior, update the matching file under `docs/` or `SECURITY.md`.

## Subagents

Use repository exploration for unfamiliar areas before large edits. Prefer fixing root causes over symptom patches.