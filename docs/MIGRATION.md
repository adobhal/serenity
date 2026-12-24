# Data migration (whrep-admin → Serenity)

Executable checklist for moving from the legacy Django **`whrep-admin`** database to this platform. Full product context: **§11** in [`specification.md`](../specification.md).

> **Current importer implementation status (`packages/db/src/import-legacy.ts`)**
>
> | Scope | Implemented in `import-legacy.ts`? |
> | --- | --- |
> | Dynamic `warehouses` discovery from legacy location/warehouse columns | **Yes** |
> | `customers` (preserving integer IDs, 4-char `three_pl_id`) | **Yes** |
> | PostgreSQL sequence reset (`reset_all_sequences()`) | **Yes** |
> | Transactional `--dry-run` rollback mode | **Yes** |
> | Users + password hashes, inbounds, outbounds, FBA removals/SKUs/receipts, projects/items, trucking, invoices, unmatched-customer report | **Not yet** — extend `import-legacy.ts` before full staging rehearsal |

## Principles

- New Postgres starts **empty**; load via **migrate → seed (permissions/profiles) → legacy import**.
- **Primary keys are preserved** for imported rows; sequences are reset after import.
- **Password hashes** are copied (Django `pbkdf2_sha256`); users rehash to Argon2id on first successful login.
- **Warehouses** are created dynamically from distinct legacy location/warehouse strings — not hardcoded enums.
- **POD files** must be copied into S3-compatible storage separately (paths recorded in DB).

## Preconditions

- [ ] Staging environment matches production topology ([`DEPLOYMENT.md`](./DEPLOYMENT.md)).
- [ ] Read-only copy or dump of legacy Postgres available (`LEGACY_DATABASE_URL`).
- [ ] Target database created and empty (`DATABASE_URL`).
- [ ] Object storage bucket ready for POD migration.
- [ ] Operations roster for unmatched customer name resolution.

## Rehearsal (staging)

1. **Prepare target**

   ```bash
   pnpm db:migrate
   pnpm db:seed
   ```

   Seeding loads permissions, profiles, and a break-glass admin (`SEED_ADMIN_*`) — not legacy users.

2. **Run legacy import** (dry run first, then real run)

   ```bash
   # Dry run (rolls back transaction, prints verification report)
   LEGACY_DATABASE_URL=postgres://...legacy... \
   DATABASE_URL=postgres://...staging... \
   pnpm --filter @whrep/db import:legacy -- --dry-run

   # Apply
   LEGACY_DATABASE_URL=postgres://...legacy... \
   DATABASE_URL=postgres://...staging... \
   pnpm db:import
   ```

   Implementation: `packages/db/src/import-legacy.ts` (`pnpm --filter @whrep/db import:legacy`).

   Note: `runLegacyImport` accepts `billingSpecialistEmails` in its TypeScript options for when user import is completed; the CLI entrypoint currently reads `LEGACY_DATABASE_URL`, `DATABASE_URL`, and `--dry-run`.

3. **Profile mapping** (per spec §11)

   | Legacy role | Serenity profile |
   | --- | --- |
   | Admin | Operations Admin |
   | Employee | Warehouse Operator |
   | Named billing users | Billing Specialist |
   | Customer | Customer Viewer (linked to `customer_id`) |

   Verify assignments in admin UI after import.

4. **Customer name matching**

   - Review importer report field `unmatchedCustomerNames`.
   - Resolve unmatched inbound/outbound/removal customer strings before launch.

5. **Files**

   - Copy legacy POD binaries into the configured `S3_BUCKET` using the same keys/paths the API expects.
   - Spot-check download auth on staff and portal.

6. **Verification**

   - [ ] Record counts vs legacy (customers, inbounds, outbounds, FBA, projects, trucking, invoices).
   - [ ] Money totals on projects, trucking, invoices (sample + totals report).
   - [ ] Sequences reset (`sequencesReset: true` in import report).
   - [ ] Staff login with migrated password (rehash occurs).
   - [ ] Warehouse-scoped operator sees only assigned warehouses.

7. **UAT**

   - Walk critical workflows from specification §12 build sequence with operations and billing.

## Production cutover

Schedule a **maintenance window**.

1. Freeze writes on legacy app (read-only mode).
2. Final legacy DB snapshot.
3. Restore snapshot to a one-off import source or stream final delta if you have one (not automated in repo — plan explicitly).
4. Run `migrate` → `seed` → `import:legacy` on production target (or promote rehearsed staging DB if that is your strategy).
5. Migrate POD files if any changed since rehearsal.
6. Deploy Serenity API, worker, and web apps ([`DEPLOYMENT.md`](./DEPLOYMENT.md)).
7. Smoke test with Operations Admin and one migrated warehouse user.
8. Switch DNS / traffic to new hostnames.
9. Monitor API errors, worker failures, Bill.com sandbox vs prod behavior.

## Rollback

Keep until stable:

- Legacy app image + config able to run against **pre-cutover** database snapshot.
- Documented DNS rollback to legacy hostnames.
- Communication plan for staff and customers.

Rolling forward is preferred for schema drift; rollback means **restoring the legacy DB snapshot** and reverting traffic — not reversing migrations in place.

## Post-launch

- [ ] Decommission legacy write path.
- [ ] Rotate any credentials used during import.
- [ ] Archive import verification report and count spreadsheets.
- [ ] Track open spec §13 product decisions that affect billing or warehouse backfill.

## Local dry run

Developers can point `LEGACY_DATABASE_URL` at a sanitized staging dump and `DATABASE_URL` at local Docker Postgres. Never use production credentials on laptops.