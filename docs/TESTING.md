# Testing

`npm test` (Vitest, 59 tests):
- `tests/calculations.test.ts` – USD→GBP, MDR bases, fixed fee, multi-item orders, discounts, VAT, refunds, loss/zero profit, margins, rounding, distribution examples from the spec.
- `tests/dates.test.ts` – all 8 reporting periods, timezone boundaries, inclusive ranges.
- `tests/db.rls.test.ts` – applies the real migrations to an in-memory Postgres (PGlite) and checks that RLS/permissions/entity restriction/audit immutability hold for each role.

Not yet covered (arrive with their phases): Excel/PDF exports, Shopify/Woo sync, browser E2E. Manual smoke test after setup: log in → Business Entities → add entity → edit MDR (a new history row appears) → deactivate → User Management.
