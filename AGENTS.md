# Agent guide (automation)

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

## Module map (read before exploring)

Use [`docs/MODULE_MAP.md`](./docs/MODULE_MAP.md) to find API routes, SPA pages, permissions, and worker jobs **by domain**. Prefer opening those paths directly instead of broad repo search.

## Commands

```bash
pnpm install
pnpm dev                    # API + worker + both SPAs (turbo run dev)
pnpm --filter @whrep/worker dev   # worker standalone
pnpm verify:quick           # typecheck + lint + openapi:check + unit tests (no e2e)
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:coverage          # pure-logic coverage thresholds
pnpm openapi:check          # required when API types change
pnpm e2e                    # needs Postgres/Redis; see playwright.config.ts
```

**Package-scoped checks** (lower token cost during iteration):

```bash
pnpm --filter @whrep/api typecheck && pnpm --filter @whrep/api test
pnpm --filter @whrep/staff-web typecheck
```

## Feature implementation checklist

Work in **one vertical slice** per PR/session. Anchor the task to `specification.md` sections and permission codes from `@whrep/contracts`.

1. **Contracts** — Add or extend Zod schemas / permissions in `packages/contracts` when shapes or RBAC change.
2. **Database** — Update `packages/db/src/schema.ts` and add the next numbered `migrations/*.sql`; run `pnpm db:migrate` locally.
3. **API** — Implement in the matching file under `apps/api/src/routes/` (use domain subfolders, e.g. `billing/`, `admin/`); enforce permissions server-side.
4. **OpenAPI** — Run `pnpm openapi:check` (or full `pnpm verify:quick`).
5. **Staff web** — Lazy-loaded page under `apps/staff-web/src/pages/`; wire route + `ProtectedRoute` in `App.tsx`.
6. **Customer portal** — Only if customer-facing; `apps/customer-portal/src/pages/` + portal APIs in `routes/portal.ts`.
7. **Worker** — Only for async jobs, cron, or stream consumers (`apps/worker/src/jobs/`).
8. **Tests** — Vitest: lib/route tests in API, contracts tests, worker pure logic; extend `e2e/` only for auth/shell or critical cross-app regressions.

**Deactivate vs delete:** Prefer `is_active: false` for audit-visible entities. Hard **delete** when unlinking relations (e.g. portal users before customer delete, `DELETE /users/:id` when safe).

## Conventions

- **Minimize diff scope**; match existing naming and patterns in each package.
- **RBAC**: use permission codes from `@whrep/contracts`; enforce server-side.
- **Browser auth**: sessions + CSRF — never store tokens in `localStorage`.
- **Secrets**: never commit `.env` or real credentials; update `.env.example` when adding env vars.
- **Commits**: only when the user explicitly asks; do not force-push `main`.

## Testing expectations

- Add or extend Vitest tests for pure logic and permission contracts.
- API behavior: `apps/api/src/routes/api.test.ts` or lib tests under `apps/api/src/lib/`.
- UI shell/auth: `packages/ui` tests; cross-app shell: `apps/staff-web` / `customer-portal` integration tests.
- Do not claim e2e passed without running `pnpm e2e` when UI/auth flows change.
- Do not run full `pnpm e2e` on every small edit; use `pnpm verify:quick` during implementation and e2e before merge when touching auth or navigation.

## Docs

When changing deploy, migration, or security behavior, update the matching file under `docs/` or `SECURITY.md`.

## Subagents

Use repository exploration only when the domain is **not** in `docs/MODULE_MAP.md`. Prefer fixing root causes over symptom patches.