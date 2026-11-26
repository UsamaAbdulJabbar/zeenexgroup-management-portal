// Supabase Edge Function: shopify-sync (Deno). Manual "Sync now" for the Zeepets Shopify store.
// Runs AS THE CALLING USER (RLS + permissions); orders are saved through save_sales_order (DB does the maths).
// Secret: supabase secrets set SHOPIFY_CONFIGURATION='{"shop_domain":"xxxx.myshopify.com","client_id":"…","client_secret":"…"}'
// Request: { entity_id?: string, days?: number (default 30, max 365), action?: 'status' }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { mapShopifyOrder } from './map.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const VERSION = '2025-10';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    const body = await req.json().catch(() => ({})); const raw = Deno.env.get('SHOPIFY_CONFIGURATION');
    if (body.action === 'status') return json({ ok: true, configured: !!raw });
    if (!raw) return json({ ok: false, error: 'SHOPIFY_CONFIGURATION secret is not set on the Edge Function.' });
    let cfg: { shop_domain: string; client_id: string; client_secret: string }; try { cfg = JSON.parse(raw); } catch { return json({ ok: false, error: 'SHOPIFY_CONFIGURATION is not valid JSON.' }); }
    const shop = cfg.shop_domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');

    let q = sb.from('business_entities_current').select('*').eq('platform', 'shopify'); if (body.entity_id) q = q.eq('id', body.entity_id);
    const { data: ents, error: ee } = await q.limit(1); if (ee) return json({ ok: false, error: ee.message });
    const entity = ents?.[0]; if (!entity) return json({ ok: false, error: 'No business entity uses the Shopify platform.' });
    const { data: rate } = await sb.from('latest_exchange_rates').select('rate,source,is_manual').eq('from_currency', 'USD').eq('to_currency', 'GBP').maybeSingle();
    if (!rate) return json({ ok: false, error: 'Add a USD → GBP exchange rate on the Currency page first (orders store the rate used).' });

    const tokRes = await fetch(`https://${shop}/admin/oauth/access_token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: cfg.client_id, client_secret: cfg.client_secret, grant_type: 'client_credentials' }) });
    const tok = await tokRes.json().catch(() => null); const token = tok?.access_token;
    if (!token) { await sb.from('entity_platform_integrations').upsert({ entity_id: entity.id, platform: 'shopify', store_url: shop, status: 'error', last_sync_at: new Date().toISOString(), last_error: 'Token request failed' }, { onConflict: 'entity_id,platform' }); return json({ ok: false, error: 'Shopify login failed. Check the app is installed on the store and the client id/secret are correct.' }); }

    const days = Math.min(365, Math.max(1, Number(body.days ?? 30))); const since = new Date(Date.now() - days * 864e5).toISOString();
    const shopify: any[] = []; let url: string | null = `https://${shop}/admin/api/${VERSION}/orders.json?limit=250&status=any&created_at_min=${encodeURIComponent(since)}&order=created_at%20asc`;
    for (let i = 0; i < 40 && url; i++) {
      const res = await fetch(url, { headers: { 'X-Shopify-Access-Token': token } });
      if (!res.ok) { const t = await res.text(); await sb.from('entity_platform_integrations').upsert({ entity_id: entity.id, platform: 'shopify', store_url: shop, status: 'error', last_sync_at: new Date().toISOString(), last_error: `HTTP ${res.status}` }, { onConflict: 'entity_id,platform' }); return json({ ok: false, error: `Shopify answered HTTP ${res.status}: ${t.slice(0, 200)}` }); }
      shopify.push(...((await res.json()).orders ?? []));
      const next = (res.headers.get('link') ?? '').match(/<([^>]+)>;\s*rel="next"/); url = next ? next[1] : null;
    }
    const ids = shopify.map((o) => String(o.id));
    const { data: have } = ids.length ? await sb.from('sales_orders').select('external_order_id').eq('entity_id', entity.id).in('external_order_id', ids) : { data: [] };
    const seen = new Set((have ?? []).map((x: { external_order_id: string }) => x.external_order_id));
    let imported = 0, existing = 0; const failed: { order: string; error: string }[] = [];
    for (const s of shopify) {
      if (seen.has(String(s.id))) { existing++; continue; }
      const m = mapShopifyOrder(s, { entity, exchangeRate: Number(rate.rate), exchangeRateSource: rate.is_manual ? 'manual' : 'api' });
      if (!m.ok) { failed.push({ order: String(s.order_number ?? s.name), error: m.error }); continue; }
      const { data: id, error } = await sb.rpc('save_sales_order', { p_id: null, p_order: m.order, p_items: m.items });
      if (error) { failed.push({ order: String(s.order_number ?? s.name), error: error.message }); continue; }
      for (const r of m.refunds) await sb.rpc('record_refund', { p_order_id: id, p_amount: r.amount, p_type: 'refund', p_date: r.date, p_reason: r.reason });
      imported++;
    }
    await sb.from('entity_platform_integrations').upsert({ entity_id: entity.id, platform: 'shopify', store_url: shop, status: 'connected', last_sync_at: new Date().toISOString(), last_success_at: new Date().toISOString(), last_error: null }, { onConflict: 'entity_id,platform' });
    return json({ ok: true, fetched: shopify.length, imported, skipped_existing: existing, failed, days });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
