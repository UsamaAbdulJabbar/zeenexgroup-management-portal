# Architecture

- **Frontend:** React 19 + Vite + TypeScript, Tailwind CSS 3, TanStack Query for server state, React Router 7 (lazy-loaded routes), Zod for validation, Recharts (used from Phase 9/10).
- **Backend:** Supabase – PostgreSQL, Auth, Storage, Row Level Security. All business rules that must be trustworthy live in SQL (RLS, triggers, functions).
- **Security model:** the browser only holds the anon key. Every table has RLS. Permissions = `has_permission(module, action)` evaluated in Postgres; entity restriction = `can_access_entity(id)`. Hiding a menu item is cosmetic only (`RequirePermission` in `router.tsx` is a UX guard).
- **Secrets:** integration secrets live in `integration_secrets`, which has RLS enabled with no client policy (service role / Edge Functions only).
- **Audit:** triggers write `audit_logs` (SECURITY DEFINER); clients cannot insert/update/delete audit rows. Login/logout use `log_auth_event`.
- **Money:** `decimal.js` (40-digit precision, ROUND_HALF_UP) in `src/lib/calculations`; DB columns are `numeric`. Settings are snapshotted on each order so history never recalculates.

```
src/
  app/        providers (Auth, Theme), layouts (App, Auth), router
  components/ ui/ (primitives)  common/ (PageHeader, states)
  modules/    auth, dashboard, business-entities, users  (others added per phase)
  lib/        calculations/  dates/  validation/  permissions/  formatting/
  services/   supabase/client.ts
supabase/     migrations/  seed/  functions/ (Edge Functions arrive with Phase 5)
tests/        calculations, dates, db.rls (runs the real migrations in an in-memory Postgres)
```
