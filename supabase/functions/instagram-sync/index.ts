// Supabase Edge Function: instagram-sync (Deno). Connect a business's Instagram Professional account and analyse its performance.
//   { action:'connect', token, entity_id? }  validates the token, stores it (never shown again), runs a first analysis
//   { action:'analyze' }                     refreshes every connected account (also run daily by cron)
//   { action:'disconnect', username }
// Uses "Instagram API with Instagram Login" (graph.instagram.com). READ-ONLY: it never posts or changes anything.
// Deploy:  npx supabase functions deploy instagram-sync --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { analyze, type Media } from './analyze.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const G = 'https://graph.instagram.com';
// deno-lint-ignore no-explicit-any
type Any = any;
async function ig(path: string, token: string): Promise<Any> {
  const r = await fetch(`${G}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`); const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(String(j.error?.message ?? `HTTP ${r.status}`).slice(0, 300));
  return j;
}
const metricMap = (j: Any) => Object.fromEntries((j.data ?? []).map((m: Any) => [m.name, Number(m.values?.[0]?.value ?? m.total_value?.value ?? 0)]));

async function analyseOne(sb: Any, c: Any): Promise<Any> {
  let token: string = c.access_token; let expires: string | null = c.token_expires_at;
  // refresh when it expires within 15 days (tokens last 60 days; refresh needs the token to be at least 24h old)
  if (expires && new Date(expires).getTime() - Date.now() < 15 * 864e5) {
    try { const r = await ig(`refresh_access_token?grant_type=ig_refresh_token`, token); if (r.access_token) { token = r.access_token; expires = new Date(Date.now() + Number(r.expires_in ?? 5184000) * 1000).toISOString(); } } catch { /* keep old token */ }
  }
  const profile = await ig(`me?fields=user_id,username,account_type,followers_count,follows_count,media_count`, token);
  const list = await ig(`me/media?fields=id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count&limit=40`, token);
  const media: Media[] = list.data ?? [];
  for (const m of media.slice(0, 25)) { // per-post insights (not available for every post type, so each call may fail on its own)
    for (const metrics of ['reach,saved,shares,views', 'reach,saved']) {
      try { const x = metricMap(await ig(`${m.id}/insights?metric=${metrics}`, token)); Object.assign(m, x); break; } catch { /* try fewer metrics */ }
    }
  }
  const account: Any = {};
  try {
    const now = Math.floor(Date.now() / 1000); const week = 7 * 86400;
    const a = metricMap(await ig(`me/insights?metric=reach,profile_views&metric_type=total_value&period=day&since=${now - week}&until=${now}`, token));
    const b = metricMap(await ig(`me/insights?metric=reach&metric_type=total_value&period=day&since=${now - 2 * week}&until=${now - week}`, token));
    account.reach_7d = a.reach; account.profile_views_7d = a.profile_views; account.reach_prev_7d = b.reach;
  } catch { /* account insights need enough followers; skip */ }
  const result = analyze({ username: profile.username, followers_count: profile.followers_count, media_count: profile.media_count, account_type: profile.account_type }, media, account);
  const { error } = await sb.rpc('social_save_snapshot', { p_platform: 'instagram', p_username: c.username, p_data: { ...result, followers: profile.followers_count ?? null, follows: profile.follows_count ?? null }, p_token: token, p_expires: expires, p_error: null });
  if (error) throw new Error(error.message);
  return { username: c.username, posts: result.posts, followers: profile.followers_count };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const body = (await req.json().catch(() => ({}))) as { action?: string; token?: string; entity_id?: string; username?: string };
    let sb: Any; const cron = req.headers.get('x-cron-secret');
    if (cron) {
      if (!Deno.env.get('CRON_SECRET') || cron !== Deno.env.get('CRON_SECRET')) return json({ ok: false, error: 'Forbidden' }, 403);
      const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email: Deno.env.get('SYNC_BOT_EMAIL') ?? '', password: Deno.env.get('SYNC_BOT_PASSWORD') ?? '' });
      if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message}` });
      sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
    } else {
      const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
      sb = createClient(url, anon, { global: { headers: { Authorization: auth } } });
      const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    }
    const action = body.action ?? 'analyze';
    if (action === 'disconnect') { const { error } = await sb.rpc('social_disconnect', { p_platform: 'instagram', p_username: body.username }); return json({ ok: !error, error: error?.message }); }
    if (action === 'connect') {
      const token = String(body.token ?? '').trim(); if (token.length < 30) return json({ ok: false, error: 'Paste the Instagram access token (a long text).' });
      let me: Any; try { me = await ig(`me?fields=user_id,username,account_type`, token); } catch (e) { return json({ ok: false, error: `Instagram did not accept this token: ${(e as Error).message}` }); }
      let expires = new Date(Date.now() + 60 * 864e5).toISOString(); let tk = token;
      try { const r = await ig(`refresh_access_token?grant_type=ig_refresh_token`, token); if (r.access_token) { tk = r.access_token; expires = new Date(Date.now() + Number(r.expires_in ?? 5184000) * 1000).toISOString(); } } catch { /* a brand-new token cannot be refreshed for 24h: that is fine */ }
      const { error } = await sb.rpc('social_save_connection', { p_platform: 'instagram', p_username: me.username, p_account_id: String(me.user_id ?? me.id), p_token: tk, p_expires: expires, p_entity: body.entity_id || null });
      if (error) return json({ ok: false, error: error.message });
      const { data: conns } = await sb.rpc('social_get_connections', { p_platform: 'instagram' }); const c = (conns ?? []).find((x: Any) => x.username === me.username);
      try { return json({ ok: true, connected: me.username, account_type: me.account_type, analysis: await analyseOne(sb, c) }); } catch (e) { return json({ ok: true, connected: me.username, warning: `Connected, but the first analysis failed: ${(e as Error).message}` }); }
    }
    const { data: conns, error } = await sb.rpc('social_get_connections', { p_platform: 'instagram' }); if (error) return json({ ok: false, error: error.message });
    if (!conns?.length) return json({ ok: true, note: 'No Instagram account is connected yet.', accounts: [] });
    const accounts: Any[] = [];
    for (const c of conns) {
      try { accounts.push(await analyseOne(sb, c)); }
      catch (e) { const msg = (e as Error).message; await sb.rpc('social_save_snapshot', { p_platform: 'instagram', p_username: c.username, p_data: null, p_error: msg }); accounts.push({ username: c.username, error: msg }); }
    }
    return json({ ok: true, accounts });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
