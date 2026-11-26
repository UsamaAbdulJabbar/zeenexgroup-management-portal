// Supabase Edge Function: cj-sync (Deno). Fills in REAL supplier costs for synced orders by matching the store order
// number to CJ's orderNum. Runs as the calling user (RLS + permissions); saves via save_sales_order.
// Each store can have its OWN CJ account:
//   supabase secrets set CJ_API_KEY='…'            -> used for WooCommerce orders (Zeenex Mart)
//   supabase secrets set CJ_API_KEY_SHOPIFY='…'    -> used for Shopify orders (Zeepets); falls back to CJ_API_KEY if unset
// Request: { entity_id?: string, action?: 'status' }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { applyCjCosts, type CjOrder } from './map.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const API = 'https://developers.cjdropshipping.com/api2.0/v1';
// CJ may store a store prefix before the number (e.g. 'ZPT#1100'); keep only what follows the last '#'.
const norm = (x: unknown) => String(x).replace(/^.*#/, '').trim();
const keyFor = (platform: string) => (platform === 'shopify' ? Deno.env.get('CJ_API_KEY_SHOPIFY') ?? Deno.env.get('CJ_API_KEY') : Deno.env.get('CJ_API_KEY'));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    const body = await req.json().catch(() => ({}));
    if (body.action === 'status') return json({ ok: true, configured: !!Deno.env.get('CJ_API_KEY'), shopify_configured: !!(Deno.env.get('CJ_API_KEY_SHOPIFY') ?? Deno.env.get('CJ_API_KEY')) });

    let q = sb.from('sales_orders').select('*').in('platform', ['woocommerce', 'shopify']).is('deleted_at', null).eq('is_archived', false).like('notes', 'NEEDS COST REVIEW%'); if (body.entity_id) q = q.eq('entity_id', body.entity_id);
    const { data: pending, error: pe } = await q.limit(500); if (pe) return json({ ok: false, error: pe.message });
    if (!pending?.length) return json({ ok: true, pending: 0, updated: 0, not_found: [], failed: [] });

    const diag: { platform: string; key_used: string; cj_orders_fetched: number; sample: string[] }[] = [];
    let updated = 0; const notFound: string[] = []; const failed: { order: string; error: string }[] = []; const today = new Date().toISOString().slice(0, 10);
    for (const platform of ['woocommerce', 'shopify']) {
      const group = pending.filter((o: { platform: string }) => o.platform === platform); if (!group.length) continue;
      const key = keyFor(platform); if (!key) { return json({ ok: false, error: `CJ API key for ${platform === 'shopify' ? 'Shopify (set CJ_API_KEY_SHOPIFY)' : 'WooCommerce (set CJ_API_KEY)'} is not set on the Edge Function.` }); }
      const tr = await (await fetch(`${API}/authentication/getAccessToken`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: key }) })).json();
      const token = tr?.data?.accessToken; if (!token) return json({ ok: false, error: `CJ login failed for ${platform}: ${tr?.message ?? 'no token'}` });
      const wanted = new Set(group.map((o: { order_number: string }) => norm(o.order_number)));
      const cj = new Map<string, CjOrder[]>();
      for (let page = 1; page <= 30; page++) {
        const r = await (await fetch(`${API}/shopping/order/list?pageNum=${page}&pageSize=100`, { headers: { 'CJ-Access-Token': token } })).json();
        if (!r?.result) return json({ ok: false, error: `CJ order list failed: ${r?.message ?? 'unknown'}` });
        const list: CjOrder[] = r.data?.list ?? []; for (const c of list) if (c.orderNum) cj.set(norm(c.orderNum), [...(cj.get(norm(c.orderNum)) ?? []), c]);
        if (list.length < 100 || [...wanted].every((w) => cj.has(w))) break;
        await new Promise((res) => setTimeout(res, 1100)); // CJ rate limit: 1 request/second
      }
      diag.push({ platform, key_used: platform === 'shopify' ? (Deno.env.get('CJ_API_KEY_SHOPIFY') ? 'CJ_API_KEY_SHOPIFY' : 'CJ_API_KEY (fallback — CJ_API_KEY_SHOPIFY not set!)') : 'CJ_API_KEY', cj_orders_fetched: [...cj.values()].reduce((a, v) => a + v.length, 0), sample: [...cj.keys()].slice(0, 5) });
      for (const o of group) {
        const cands = cj.get(norm(o.order_number)) ?? []; if (!cands.length) { notFound.push(o.order_number); continue; }
        // The same number can exist twice in one CJ account: keep only the CJ order created within 2 days of this order's date.
        const near = cands.filter((x) => { const d = String((x as unknown as { storeCreateDate?: string }).storeCreateDate ?? '').slice(0, 10); return !d || Math.abs(Date.parse(d) - Date.parse(o.order_date)) <= 2 * 864e5; });
        if (near.length !== 1) { failed.push({ order: o.order_number, error: near.length === 0 ? 'CJ order with this number is from a different date' : 'More than one CJ order matches this number' }); continue; }
        const { data: items } = await sb.from('order_items').select('*').eq('order_id', o.id);
        const m = applyCjCosts(o, items ?? [], near[0], today); if (!m.ok) { failed.push({ order: o.order_number, error: m.error }); continue; }
        const { error } = await sb.rpc('save_sales_order', { p_id: o.id, p_order: m.order, p_items: m.items });
        if (error) failed.push({ order: o.order_number, error: error.message }); else updated++;
      }
    }
    return json({ ok: true, pending: pending.length, updated, not_found: notFound, failed, diag, version: 'norm-hash-v2' });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
