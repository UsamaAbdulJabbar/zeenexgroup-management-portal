# Deployment (Vercel + Supabase)

1. Create a Supabase project, run migrations + seed (see README), create the first user (becomes Super Admin).
2. Push the project to GitHub, import it in Vercel (Framework: Vite, build `npm run build`, output `dist`). `vercel.json` already rewrites all routes to `index.html`.
3. Vercel → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public values only).
4. Supabase → Authentication → URL Configuration: Site URL = your Vercel URL; add `<url>/reset-password` to Redirect URLs.
5. Supabase → Authentication → SMTP: configure an email provider for production password-reset mail.
6. Never put `SUPABASE_SERVICE_ROLE_KEY`, Shopify, WooCommerce or currency-API secrets in `VITE_` variables or Vercel frontend env. They go in Supabase Edge Function secrets (`supabase secrets set …`) from Phase 3/5.
7. Backups: enable Supabase daily backups (Pro plan) or schedule `pg_dump`.
