// Supabase Edge Function: woocommerce-sync (Deno). Manual "Sync now" from the Business Entity > Integration tab.
// Runs AS THE CALLING USER (their JWT), so permissions and RLS apply; orders are saved through save_sales_order,
// so all money maths is done by the database, exactly like manual entry.
// Secret:  supabase secrets set WOOCOMMERCE_API_CONFIGURATION='{"site_url":"https://…","consumer_key":"ck_…","consumer_secret":"cs_…"}'
// Request: { entity_id?: string, days?: number (default 30, max 365) }   Response: { ok, imported, skipped_existing, failed:[{order,error}], ... }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { mapWooOrder } from './map.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    const body = await req.json().catch(() => ({}));
    const raw = Deno.env.get('WOOCOMMERCE_API_CONFIGURATION');
    if (body.action === 'status') return json({ ok: true, configured: !!raw });
    if (!raw) return json({ ok: false, error: 'WOOCOMMERCE_API_CONFIGURATION secret is not set on the Edge Function.' });
    let cfg: { site_url: string; consumer_key: string; consumer_secret: string };
    try { cfg = JSON.parse(raw); } catch { return json({ ok: false, error: 'WOOCOMMERCE_API_CONFIGURATION is not valid JSON.' }); }
    const base = cfg.site_url.replace(/\/+$/, '');

    let q = sb.from('business_entities_current').select('*').eq('platform', 'woocommerce'); if (body.entity_id) q = q.eq('id', body.entity_id);
    const { data: ents, error: ee } = await q.limit(1); if (ee) return json({ ok: false, error: ee.message });
    const entity = ents?.[0]; if (!entity) return json({ ok: false, error: 'No business entity uses the WooCommerce platform.' });
    const { data: rate } = await sb.from('latest_exchange_rates').select('rate,source,is_manual').eq('from_currency', 'USD').eq('to_currency', 'GBP').maybeSingle();
    if (!rate) return json({ ok: false, error: 'Add a USD → GBP exchange rate on the Currency page first (orders store the rate used).' });

    const days = Math.min(365, Math.max(1, Number(body.days ?? 30))); const after = new Date(Date.now() - days * 864e5).toISOString().slice(0, 19);
    const basic = 'Basic ' + btoa(`${cfg.consumer_key}:${cfg.consumer_secret}`); const woo: any[] = [];
    for (let page = 1; page <= 20; page++) {
      const res = await fetch(`${base}/wp-json/wc/v3/orders?per_page=100&page=${page}&after=${after}&orderby=date&order=asc&dates_are_gmt=true`, { headers: { Authorization: basic } });
      if (!res.ok) { const t = await res.text(); await sb.from('entity_platform_integrations').upsert({ entity_id: entity.id, platform: 'woocommerce', store_url: base, status: 'error', last_sync_at: new Date().toISOString(), last_error: `HTTP ${res.status}` }, { onConflict: 'entity_id,platform' }); return json({ ok: false, error: `WooCommerce answered HTTP ${res.status}: ${t.slice(0, 200)}` }); }
      const part = await res.json(); woo.push(...part); if (part.length < 100) break;
    }
    const ids = woo.map((o) => String(o.id));
    const { data: have } = ids.length ? await sb.from('sales_orders').select('external_order_id').eq('entity_id', entity.id).in('external_order_id', ids) : { data: [] };
    const seen = new Set((have ?? []).map((x: { external_order_id: string }) => x.external_order_id));
    let imported = 0, existing = 0; const failed: { order: string; error: string }[] = [];
    for (const w of woo) {
      if (seen.has(String(w.id))) { existing++; continue; }
      const m = mapWooOrder(w, { entity, exchangeRate: Number(rate.rate), exchangeRateSource: rate.is_manual ? 'manual' : 'api' });
      if (!m.ok) { failed.push({ order: String(w.number), error: m.error }); continue; }
      const { data: id, error } = await sb.rpc('save_sales_order', { p_id: null, p_order: m.order, p_items: m.items });
      if (error) { failed.push({ order: String(w.number), error: error.message }); continue; }
      for (const r of m.refunds) { await sb.rpc('record_refund', { p_order_id: id, p_amount: r.amount, p_type: 'refund', p_date: r.date, p_reason: r.reason }); }
      imported++;
    }
    await sb.from('entity_platform_integrations').upsert({ entity_id: entity.id, platform: 'woocommerce', store_url: base, status: 'connected', last_sync_at: new Date().toISOString(), last_success_at: new Date().toISOString(), last_error: null }, { onConflict: 'entity_id,platform' });
    return json({ ok: true, fetched: woo.length, imported, skipped_existing: existing, failed, days });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});