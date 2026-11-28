// Supabase Edge Function: daily-report (Deno). Emails admins "how much profit each business made today".
// Two ways to call it:
//   1) pg_cron every evening, header x-cron-secret  -> signs in as the Sync Bot (same as auto-sync)
//   2) the "Send test report" button in Settings -> Email, with the signed-in user's JWT (needs settings:edit)
// Body (optional): { date: 'YYYY-MM-DD', to: 'a@b.com' }   Recipients default to Settings -> Email.
// Secrets: SMTP_USER + SMTP_PASSWORD (Gmail App Password)  OR  RESEND_API_KEY + EMAIL_FROM;  plus CRON_SECRET, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD
// Deploy: npx supabase functions deploy daily-report --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const gbp = (n: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);

// Mail sender: Gmail SMTP (SMTP_USER + SMTP_PASSWORD = Gmail App Password) if set, otherwise Resend (RESEND_API_KEY + EMAIL_FROM).
const mailConfigured = () => !!((Deno.env.get('SMTP_USER') && Deno.env.get('SMTP_PASSWORD')) || (Deno.env.get('RESEND_API_KEY') && Deno.env.get('EMAIL_FROM')));
async function sendMail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const su = Deno.env.get('SMTP_USER'); const sp = Deno.env.get('SMTP_PASSWORD'); const name = Deno.env.get('EMAIL_FROM_NAME') ?? 'Zeenex Group';
  try {
    if (su && sp) {
      const c = new SMTPClient({ connection: { hostname: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: Number(Deno.env.get('SMTP_PORT') ?? 465), tls: true, auth: { username: su, password: sp.replace(/\s+/g, '') } } });
      await c.send({ from: `${name} <${su}>`, to, subject, content: 'Please open this email in an HTML-capable mail app.', html });
      await c.close(); return { ok: true };
    }
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: Deno.env.get('EMAIL_FROM'), to: [to], subject, html }) });
    return r.ok ? { ok: true } : { ok: false, error: (await r.text()).slice(0, 300) };
  } catch (e) { return { ok: false, error: String((e as Error).message ?? e).slice(0, 300) }; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const body = await req.json().catch(() => ({})) as { date?: string; to?: string };
    let sb; let manual = false;
    const cron = Deno.env.get('CRON_SECRET');
    if (cron && req.headers.get('x-cron-secret') === cron) {
      const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email: Deno.env.get('SYNC_BOT_EMAIL') ?? '', password: Deno.env.get('SYNC_BOT_PASSWORD') ?? '' });
      if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message ?? 'no session'}` });
      sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
    } else {
      sb = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
      const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Forbidden' }, 403);
      const { data: can } = await sb.rpc('has_permission', { p_module: 'settings', p_action: 'edit' });
      if (!can) return json({ ok: false, error: 'You need Settings edit permission to send a test report' }, 403);
      manual = true;
    }

    const { data: st } = await sb.from('system_settings').select('key,value').in('key', ['email_settings', 'reporting_timezone']);
    const cfg = (st?.find((r) => r.key === 'email_settings')?.value ?? {}) as { daily_report_enabled?: boolean; daily_report_recipients?: string };
    const tz = String(st?.find((r) => r.key === 'reporting_timezone')?.value ?? 'Europe/London');
    if (!manual && cfg.daily_report_enabled === false) return json({ ok: true, skipped: 'Daily report is switched off in Settings' });
    const recipients = (body.to ? [body.to] : String(cfg.daily_report_recipients ?? '').split(/[,;\s]+/)).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
    if (!recipients.length) return json({ ok: false, error: 'No recipient email. Add one in Settings -> Email.' });

    const day = body.date ?? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); // YYYY-MM-DD in business timezone
    const monthStart = `${day.slice(0, 8)}01`;
    const [d, m] = await Promise.all([
      sb.rpc('get_entity_trend_series', { p_from: day, p_to: day, p_grain: 'day', p_entity: null }),
      sb.rpc('get_entity_trend_series', { p_from: monthStart, p_to: day, p_grain: 'month', p_entity: null }),
    ]);
    if (d.error) return json({ ok: false, error: d.error.message }); if (m.error) return json({ ok: false, error: m.error.message });
    const { count: pending } = await sb.from('sales_orders').select('id', { count: 'exact', head: true }).eq('order_date', day).like('notes', 'NEEDS COST REVIEW%');

    type R = { entity_id: string; entity_name: string; orders: number; net_revenue: number; order_profit: number };
    const today = new Map<string, R>(); for (const r of (d.data ?? []) as R[]) today.set(r.entity_id, r);
    const mtd = new Map<string, R>(); for (const r of (m.data ?? []) as R[]) { const x = mtd.get(r.entity_id); mtd.set(r.entity_id, x ? { ...x, orders: x.orders + r.orders, net_revenue: Number(x.net_revenue) + Number(r.net_revenue), order_profit: Number(x.order_profit) + Number(r.order_profit) } : { ...r }); }
    const ids = [...new Set([...today.keys(), ...mtd.keys()])];
    const rows = ids.map((id) => { const t = today.get(id); const mm = mtd.get(id); return { name: (t ?? mm)!.entity_name, orders: Number(t?.orders ?? 0), revenue: Number(t?.net_revenue ?? 0), profit: Number(t?.order_profit ?? 0), mtd: Number(mm?.order_profit ?? 0) }; }).sort((a, b) => b.profit - a.profit);
    const tot = rows.reduce((s, r) => ({ orders: s.orders + r.orders, revenue: s.revenue + r.revenue, profit: s.profit + r.profit, mtd: s.mtd + r.mtd }), { orders: 0, revenue: 0, profit: 0, mtd: 0 });
    const prettyDay = new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const winner = rows[0] && rows[0].profit > 0 ? rows[0] : null;
    const col = (n: number) => (n < 0 ? '#dc2626' : '#111');
    const td = (s: string, right = true, bold = false) => `<td style="padding:10px 8px;border-bottom:1px solid #eee;${right ? 'text-align:right;' : ''}${bold ? 'font-weight:700;' : ''}">${s}</td>`;
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:auto;padding:24px;color:#111">
      <p style="margin:0;color:#6b7280;font-size:13px">Zeenex Group · Daily report</p><h2 style="margin:4px 0 2px">${esc(prettyDay)}</h2>
      <div style="margin:16px 0;padding:16px;border-radius:14px;background:#f5f5f7"><div style="color:#6b7280;font-size:12px">Total order profit today</div>
        <div style="font-size:32px;font-weight:700;color:${col(tot.profit)}">${gbp(tot.profit)}</div><div style="color:#6b7280;font-size:13px">${tot.orders} orders · net sales ${gbp(tot.revenue)}${winner ? ` · 🏆 ${esc(winner.name)} is leading` : ''}</div></div>
      <table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="color:#6b7280;font-size:12px;text-align:right"><th style="text-align:left;padding:6px 8px">Business</th><th style="padding:6px 8px">Orders</th><th style="padding:6px 8px">Net sales</th><th style="padding:6px 8px">Profit today</th><th style="padding:6px 8px">Profit this month</th></tr></thead><tbody>
      ${rows.length ? rows.map((r) => `<tr>${td(esc(r.name), false, true)}${td(String(r.orders))}${td(gbp(r.revenue))}<td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:700;color:${col(r.profit)}">${gbp(r.profit)}</td>${td(gbp(r.mtd))}</tr>`).join('') : `<tr><td colspan="5" style="padding:20px;text-align:center;color:#6b7280">No orders today.</td></tr>`}
      <tr>${td('Total', false, true)}${td(String(tot.orders), true, true)}${td(gbp(tot.revenue), true, true)}${td(gbp(tot.profit), true, true)}${td(gbp(tot.mtd), true, true)}</tr></tbody></table>
      ${pending ? `<p style="margin-top:16px;padding:10px 12px;border-radius:10px;background:#fff7e6;color:#92400e;font-size:13px">${pending} of today's orders are still waiting for supplier costs from CJ, so today's profit may be overstated until they update.</p>` : ''}
      <p style="color:#9ca3af;font-size:12px;margin-top:20px">Order profit = sales minus supplier costs and payment fees. Expenses and shareholder payouts are not deducted here. Open the portal for the full picture.</p></div>`;

    if (!mailConfigured()) return json({ ok: false, error: 'Email is not set up: add SMTP_USER + SMTP_PASSWORD (Gmail) or RESEND_API_KEY + EMAIL_FROM as Supabase secrets' });
    const subject = `Daily report ${day}: ${gbp(tot.profit)} profit${winner ? ` (${winner.name} leads)` : ''}`;
    const related = manual ? null : day;
    const sent: string[] = []; const failed: string[] = [];
    for (const to of recipients) {
      const r = await sendMail(to, subject, html);
      if (r.ok) { sent.push(to); await sb.rpc('log_email', { p_kind: 'daily_report', p_to: to, p_subject: subject, p_status: 'sent', p_error: null, p_related: related }); }
      else { failed.push(`${to}: ${r.error}`); await sb.rpc('log_email', { p_kind: 'daily_report', p_to: to, p_subject: subject, p_status: 'failed', p_error: r.error ?? null, p_related: related }); }
    }
    return json({ ok: failed.length === 0, date: day, sent, failed, total_profit: tot.profit });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
