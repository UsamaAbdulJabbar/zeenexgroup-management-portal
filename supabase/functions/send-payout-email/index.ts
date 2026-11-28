// Supabase Edge Function: send-payout-email (Deno). Runs AS THE CALLING USER (RLS applies).
// Body: { payment_id }. Emails the shareholder a receipt for that payment. Sent once per payment (email_log dedupe).
// Secrets: SMTP_USER + SMTP_PASSWORD (Gmail App Password)  OR  RESEND_API_KEY + EMAIL_FROM
// Deploy: npx supabase functions deploy send-payout-email --use-api
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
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
    const auth = req.headers.get('Authorization') ?? '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    const { payment_id } = await req.json().catch(() => ({}));
    if (!payment_id) return json({ ok: false, error: 'payment_id is required' }, 400);

    const { data: st } = await sb.from('system_settings').select('value').eq('key', 'email_settings').maybeSingle();
    if ((st?.value as { payout_emails_enabled?: boolean } | null)?.payout_emails_enabled === false) return json({ ok: true, skipped: 'Payout emails are switched off in Settings' });

    const { data: p, error } = await sb.from('shareholder_payments').select('id, amount, paid_at, method, reference, shareholder_id, allocation_id').eq('id', payment_id).single();
    if (error || !p) return json({ ok: false, error: error?.message ?? 'Payment not found' }, 404);
    const { data: sh } = await sb.from('shareholders').select('full_name, email').eq('id', p.shareholder_id).single();
    const { data: al } = await sb.from('profit_allocations').select('period_month, approved_amount').eq('id', p.allocation_id).maybeSingle();
    const { data: paidRows } = await sb.from('shareholder_payments').select('amount').eq('allocation_id', p.allocation_id);
    const paid = (paidRows ?? []).reduce((s, r) => s + Number(r.amount), 0);
    const outstanding = al ? Number(al.approved_amount) - paid : 0;

    const log = (status: string, err: string | null, to: string, subject: string) => sb.rpc('log_email', { p_kind: 'shareholder_payout', p_to: to, p_subject: subject, p_status: status, p_error: err, p_related: String(p.id) });
    const subject = `Payout of ${gbp(Number(p.amount))} from Zeenex Group`;
    if (!sh?.email) { await log('skipped', 'Shareholder has no email address', sh?.full_name ?? 'unknown', subject); return json({ ok: true, skipped: 'This shareholder has no email address saved' }); }

    if (!mailConfigured()) return json({ ok: false, error: 'Email is not set up: add SMTP_USER + SMTP_PASSWORD (Gmail) or RESEND_API_KEY + EMAIL_FROM as Supabase secrets' });
    const month = al ? new Date(al.period_month).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    const row = (k: string, v: string) => `<tr><td style="padding:8px 0;color:#6b7280">${k}</td><td style="padding:8px 0;text-align:right;font-weight:600">${v}</td></tr>`;
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:520px;margin:auto;padding:24px;color:#111">
      <h2 style="margin:0 0 4px">Payout released</h2><p style="color:#6b7280;margin:0 0 20px">Hi ${esc(sh.full_name)}, a payout has been recorded for you.</p>
      <div style="font-size:34px;font-weight:700;margin-bottom:16px">${gbp(Number(p.amount))}</div>
      <table style="width:100%;border-top:1px solid #eee;border-collapse:collapse">
        ${month ? row('For month', esc(month)) : ''}${row('Payment date', esc(new Date(p.paid_at).toLocaleDateString('en-GB', { timeZone: 'UTC' })))}
        ${p.method ? row('Method', esc(p.method)) : ''}${p.reference ? row('Reference', esc(p.reference)) : ''}${al ? row('Still to be paid for this month', gbp(Math.max(outstanding, 0))) : ''}
      </table><p style="color:#9ca3af;font-size:12px;margin-top:24px">Zeenex Group. This is an automatic receipt. Please contact the administrator if anything looks wrong.</p></div>`;
    const r = await sendMail(sh.email, subject, html);
    if (!r.ok) { await log('failed', r.error ?? null, sh.email, subject); return json({ ok: false, error: `Email error: ${r.error}` }); }
    await log('sent', null, sh.email, subject);
    return json({ ok: true, sent_to: sh.email });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
