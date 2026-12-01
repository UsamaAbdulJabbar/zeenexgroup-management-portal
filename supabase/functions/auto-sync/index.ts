// Supabase Edge Function: auto-sync (Deno). Called by pg_cron every 15 min AND by order-webhook the moment a store gets an order.
// Signs in as a dedicated "Sync Bot" user and runs the existing syncs AS THAT USER, so permissions, RLS, audit logs
// and all money maths behave exactly like a manual click:  woocommerce-sync -> shopify-sync -> cj-sync.
// Afterwards it emails the admins about NEW orders (once per order; Settings -> Email controls recipients and on/off).
// Body (optional): { only?: 'woocommerce' | 'shopify', days?: number, cj?: boolean }   default = everything, 3 days.
// Secrets:  CRON_SECRET, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD, SMTP_USER + SMTP_PASSWORD (Gmail)  OR  RESEND_API_KEY + EMAIL_FROM
// Deploy with:  npx supabase functions deploy auto-sync --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const gbp = (n: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);
// deno-lint-ignore no-explicit-any
type Sb = any;

async function sendMail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const su = Deno.env.get('SMTP_USER'); const sp = Deno.env.get('SMTP_PASSWORD'); const name = Deno.env.get('EMAIL_FROM_NAME') ?? 'Zeenex Group';
  try {
    if (su && sp) {
      const { SMTPClient } = await import('https://deno.land/x/denomailer@1.6.0/mod.ts');
      const c = new SMTPClient({ connection: { hostname: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: Number(Deno.env.get('SMTP_PORT') ?? 465), tls: true, auth: { username: su, password: sp.replace(/\s+/g, '') } } });
      await c.send({ from: `${name} <${su}>`, to, subject, content: 'Please open this email in an HTML-capable mail app.', html }); await c.close(); return { ok: true };
    }
    if (!Deno.env.get('RESEND_API_KEY') || !Deno.env.get('EMAIL_FROM')) return { ok: false, error: 'Email is not set up' };
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: Deno.env.get('EMAIL_FROM'), to: [to], subject, html }) });
    return r.ok ? { ok: true } : { ok: false, error: (await r.text()).slice(0, 300) };
  } catch (e) { return { ok: false, error: String((e as Error).message ?? e).slice(0, 300) }; }
}

/** Email the admins about orders that were imported in the last few hours and have not been announced yet. */
async function notifyNewOrders(sb: Sb): Promise<Record<string, unknown>> {
  const { data: st } = await sb.from('system_settings').select('value').eq('key', 'email_settings').maybeSingle();
  const cfg = (st?.value ?? {}) as { order_alerts_enabled?: boolean; order_alert_recipients?: string; daily_report_recipients?: string };
  if (cfg.order_alerts_enabled === false) return { skipped: 'Order alerts are switched off in Settings' };
  const list = (s?: string) => String(s ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  const to = list(cfg.order_alert_recipients).length ? list(cfg.order_alert_recipients) : list(cfg.daily_report_recipients);
  if (!to.length) return { skipped: 'No recipient email in Settings -> Email' };

  const since = new Date(Date.now() - 3 * 3600e3).toISOString(); const recent = new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10);
  const { data: orders, error } = await sb.from('sales_orders').select('id, order_number, entity_id, order_source, payment_status, gross_sales, created_at')
    .not('external_order_id', 'is', null).gte('created_at', since).gte('order_date', recent).is('deleted_at', null).order('created_at', { ascending: true }).limit(40);
  if (error) return { error: error.message };
  if (!orders?.length) return { new_orders: 0 };
  const ids = orders.map((o: { id: string }) => o.id);
  const [{ data: ents }, { data: items }, { data: logged }] = await Promise.all([
    sb.from('business_entities').select('id, name'),
    sb.from('order_items').select('order_id, product_name, quantity').in('order_id', ids),
    sb.from('email_log').select('related_id, to_email').eq('kind', 'order_alert').eq('status', 'sent').in('related_id', ids),
  ]);
  const entName = new Map((ents ?? []).map((e: { id: string; name: string }) => [e.id, e.name]));
  const done = new Set((logged ?? []).map((l: { related_id: string; to_email: string }) => `${l.related_id}|${l.to_email.toLowerCase()}`));
  const results: string[] = [];
  for (const addr of to) {
    const fresh = orders.filter((o: { id: string }) => !done.has(`${o.id}|${addr.toLowerCase()}`));
    if (!fresh.length) continue;
    const total = fresh.reduce((s: number, o: { gross_sales: number }) => s + Number(o.gross_sales ?? 0), 0);
    const card = (o: { id: string; order_number: string; entity_id: string; payment_status: string; gross_sales: number; order_source: string }) => {
      const its = (items ?? []).filter((i: { order_id: string }) => i.order_id === o.id);
      return `<div style="margin-bottom:10px;padding:14px;border-radius:14px;background:#f5f5f7"><div style="display:flex;justify-content:space-between"><b>#${esc(o.order_number)} · ${esc(entName.get(o.entity_id) ?? '')}</b><b>${gbp(Number(o.gross_sales ?? 0))}</b></div>
        <div style="font-size:13px;color:#6b7280;margin-top:4px">${its.map((i: { product_name: string; quantity: number }) => `${esc(i.quantity)} × ${esc(i.product_name)}`).join(', ') || 'No items listed'}</div>
        <div style="font-size:12px;margin-top:6px;color:${o.payment_status === 'paid' ? '#047857' : '#b45309'}">${o.payment_status === 'paid' ? 'Paid' : 'Payment not confirmed yet'} · via ${esc(o.order_source)}</div></div>`;
    };
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:auto;padding:24px;color:#111"><p style="margin:0;color:#6b7280;font-size:13px">Zeenex Group · New order${fresh.length > 1 ? 's' : ''}</p>
      <h2 style="margin:4px 0 14px">${fresh.length === 1 ? 'You have a new order' : `You have ${fresh.length} new orders`} 🎉</h2>${fresh.slice(0, 10).map(card).join('')}${fresh.length > 10 ? `<p style="color:#6b7280">…and ${fresh.length - 10} more in the portal.</p>` : ''}
      <p style="color:#9ca3af;font-size:12px;margin-top:16px">Profit shows in the portal once the supplier cost (CJ) is matched. Switch these alerts off in Settings, then Email.</p></div>`;
    const f = fresh[0]; const subject = fresh.length === 1 ? `New order #${f.order_number} · ${entName.get(f.entity_id) ?? ''} · ${gbp(Number(f.gross_sales ?? 0))}` : `${fresh.length} new orders · ${gbp(total)}`;
    const r = await sendMail(addr, subject, html);
    for (const o of fresh) await sb.rpc('log_email', { p_kind: 'order_alert', p_to: addr, p_subject: subject, p_status: r.ok ? 'sent' : 'failed', p_error: r.error ?? null, p_related: o.id });
    results.push(`${addr}: ${r.ok ? `sent (${fresh.length})` : `failed - ${r.error}`}`);
  }
  return { new_orders: orders.length, emails: results };
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ ok: false, error: 'Forbidden' }, 403);
  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const email = Deno.env.get('SYNC_BOT_EMAIL'); const password = Deno.env.get('SYNC_BOT_PASSWORD');
  if (!email || !password) return json({ ok: false, error: 'SYNC_BOT_EMAIL / SYNC_BOT_PASSWORD secrets are not set' });
  const opts = (await req.json().catch(() => ({}))) as { only?: string; days?: number; cj?: boolean };
  const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email, password });
  if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message ?? 'no session'}` });
  const jwt = data.session.access_token;
  const call = async (fn: string, body: Record<string, unknown>) => {
    try {
      const r = await fetch(`${url}/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${jwt}`, apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    } catch (e) { return { ok: false, error: String((e as Error).message ?? e) }; }
  };
  const days = Math.min(30, Math.max(1, Number(opts.days ?? 3))); // incremental window; the syncs skip orders they already have
  const only = opts.only === 'woocommerce' || opts.only === 'shopify' ? opts.only : null;
  const woocommerce = !only || only === 'woocommerce' ? await call('woocommerce-sync', { days }) : null;
  const shopify = !only || only === 'shopify' ? await call('shopify-sync', { days }) : null;
  const cj = opts.cj === false ? null : await call('cj-sync', {});
  // "No business entity uses the X platform" / "secret is not set" just means that store is not configured: not a failure.
  const sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  let alerts: Record<string, unknown>; try { alerts = await notifyNewOrders(sb); } catch (e) { alerts = { error: String((e as Error).message ?? e) }; }
  return json({ ok: true, at: new Date().toISOString(), woocommerce, shopify, cj, alerts });
});
