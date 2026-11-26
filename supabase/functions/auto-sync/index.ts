// Supabase Edge Function: auto-sync (Deno). Called every 15 min by pg_cron (see supabase/auto_sync_schedule.sql).
// Signs in as a dedicated "Sync Bot" user and runs the existing syncs AS THAT USER, so permissions, RLS, audit logs
// and all money maths behave exactly like a manual click:  woocommerce-sync -> shopify-sync -> cj-sync.
// Secrets:  CRON_SECRET, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD   (plus the keys the three sync functions already use)
// Deploy with:  npx supabase functions deploy auto-sync --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ ok: false, error: 'Forbidden' }, 403);
  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const email = Deno.env.get('SYNC_BOT_EMAIL'); const password = Deno.env.get('SYNC_BOT_PASSWORD');
  if (!email || !password) return json({ ok: false, error: 'SYNC_BOT_EMAIL / SYNC_BOT_PASSWORD secrets are not set' });
  const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email, password });
  if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message ?? 'no session'}` });
  const jwt = data.session.access_token;
  const call = async (fn: string, body: Record<string, unknown>) => {
    try {
      const r = await fetch(`${url}/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${jwt}`, apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
      return j;
    } catch (e) { return { ok: false, error: String((e as Error).message ?? e) }; }
  };
  const days = 3; // incremental window; the syncs skip orders they already have
  const woocommerce = await call('woocommerce-sync', { days });
  const shopify = await call('shopify-sync', { days });
  const cj = await call('cj-sync', {});
  // "No business entity uses the X platform" / "secret is not set" just means that store is not configured: not a failure.
  return json({ ok: true, at: new Date().toISOString(), woocommerce, shopify, cj });
});
