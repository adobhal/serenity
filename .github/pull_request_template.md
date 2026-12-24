## Summary

<!-- What changed and why (1–3 sentences). Link spec section or issue if applicable. -->

## Type of change

- [ ] Bug fix
- [ ] Feature
- [ ] Refactor / chore
- [ ] Database migration
- [ ] API contract (OpenAPI)
- [ ] Documentation only

## Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] `pnpm build` passes
- [ ] `pnpm test` passes
- [ ] If API shapes changed: `pnpm openapi:generate` and `pnpm openapi:check`
- [ ] If schema changed: migration added and `pnpm db:migrate` verified locally
- [ ] If new env vars: `.env.example` updated
- [ ] If shared logic in coverage set: `pnpm test:coverage` passes
- [ ] UI change: screenshot attached (staff and/or portal as relevant)
- [ ] No secrets, `.env`, or production/customer data in the diff

## Test plan

<!-- Concrete steps a reviewer can follow, or "automated tests only". -->

## Deployment / migration notes

<!-- Leave "None" if not applicable. Call out worker restarts, one-off scripts, feature flags, Bill.com behavior. -->