// Supabase Edge Function: email-send (Deno). Sends a marketing campaign through the BUSINESS's own mailbox (Hostinger SMTP), a few emails at a time.
//   { campaign_id, batch? }          send the next batch (the portal keeps calling until nothing is left; you can pause and resume)
//   { action:'test', entity_id, html, subject, to }   send one preview of a template to yourself
// Adds the unsubscribe link and List-Unsubscribe headers (needed by Gmail/Yahoo for bulk mail) to every email. Runs as the signed-in user (Settings edit),
// or from cron (x-cron-secret) to finish campaigns that are still in the "sending" state.
// Secrets: MAIL_ENCRYPTION_KEY (same as mail-account), CRON_SECRET + SYNC_BOT_EMAIL/PASSWORD (only for the optional cron).
// Deploy:  npx supabase functions deploy email-send --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
// deno-lint-ignore no-explicit-any
type Any = any;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)); const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function rawKey(): Promise<ArrayBuffer> { const k = Deno.env.get('MAIL_ENCRYPTION_KEY'); if (!k || k.length < 16) throw new Error('The MAIL_ENCRYPTION_KEY secret is not set.'); return crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)); }
async function decrypt(enc: string): Promise<string> { const key = await crypto.subtle.importKey('raw', await rawKey(), 'AES-GCM', false, ['decrypt']); const raw = unb64(enc); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12))); }
async function unsubToken(entity: string, email: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', await rawKey(), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${entity}|${email.toLowerCase()}`)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join('');
}
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stripTags = (h: string) => h.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);

function personalise(html: string, vars: Record<string, string>, address: string): string {
  let out = html.replace(/\{\{\s*(first_name|name|unsubscribe_url)\s*\}\}/g, (_m, k) => (k === 'unsubscribe_url' ? vars.unsubscribe_url : esc(vars[k] ?? '')));
  if (!/unsubscribe/i.test(html)) { // never send marketing mail without an unsubscribe link
    const foot = `<div style="font-family:Arial,sans-serif;font-size:12px;color:#6b7280;text-align:center;padding:16px">${address ? esc(address) + '<br>' : ''}<a href="${vars.unsubscribe_url}" style="color:#6b7280">Unsubscribe</a></div>`;
    out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, foot + '</body>') : out + foot;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const started = Date.now();
  try {
    const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const b = (await req.json().catch(() => ({}))) as Any;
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
    const open = async (entity: string) => {
      const { data: rows, error } = await sb.rpc('mail_account_get', { p_entity: entity }); if (error) throw new Error(error.message);
      const a = rows?.[0]; if (!a) throw new Error('This business has no sender mailbox yet (Email Marketing → Sender).');
      const { SMTPClient } = await import('https://deno.land/x/denomailer@1.6.0/mod.ts');
      const client = new SMTPClient({ connection: { hostname: a.smtp_host, port: a.smtp_port, tls: true, auth: { username: a.smtp_user, password: await decrypt(a.smtp_pass_enc) } } });
      return { a, client };
    };
    const send = async (c: Any, a: Any, entity: string, to: string, name: string, subject: string, html: string) => {
      const unsub = `${url}/functions/v1/email-unsubscribe?e=${entity}&m=${b64url(to)}&t=${await unsubToken(entity, to)}`;
      const body = personalise(html, { first_name: name.split(' ')[0] || 'there', name: name || 'there', unsubscribe_url: unsub }, a.address_footer ?? '');
      await c.send({ from: a.from_name ? `${a.from_name} <${a.from_email}>` : a.from_email, to, replyTo: a.reply_to || undefined, subject: subject.replace(/\{\{\s*first_name\s*\}\}/g, name.split(' ')[0] || 'there'), content: stripTags(body), html: body,
        headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    };

    if (b.action === 'test') {
      const to = String(b.to ?? '').trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ ok: false, error: 'Enter the email address to send the preview to.' });
      const { a, client } = await open(b.entity_id);
      try { await send(client, a, b.entity_id, to, 'Test', `[TEST] ${b.subject || 'Preview'}`, String(b.html ?? '')); await client.close(); return json({ ok: true }); }
      catch (e) { try { await client.close(); } catch { /* ignore */ } return json({ ok: false, error: String((e as Error).message ?? e).slice(0, 250) }); }
    }

    let campaignId: string | undefined = b.campaign_id;
    if (!campaignId && cron) { const { data } = await sb.from('email_campaigns').select('id').eq('status', 'sending').order('created_at').limit(1); campaignId = data?.[0]?.id; if (!campaignId) return json({ ok: true, note: 'Nothing to send' }); }
    if (!campaignId) return json({ ok: false, error: 'campaign_id is required' });
    const { data: camp } = await sb.from('email_campaigns').select('*').eq('id', campaignId).maybeSingle(); if (!camp) return json({ ok: false, error: 'Campaign not found' });
    const { data: batch, error: ce } = await sb.rpc('marketing_claim_batch', { p_campaign: campaignId, p_n: Math.min(30, Number(b.batch ?? 15)) }); if (ce) return json({ ok: false, error: ce.message });
    let sent = 0, failed = 0; let last: Any = null;
    if (batch?.length) {
      const { a, client } = await open(camp.entity_id);
      for (const r of batch) {
        if (Date.now() - started > 42_000) { await sb.rpc('marketing_mark_recipient', { p_id: r.id, p_status: 'queued' }); continue; } // out of time: hand back to the queue
        try { await send(client, a, camp.entity_id, r.email, r.full_name ?? '', camp.subject, camp.html); last = (await sb.rpc('marketing_mark_recipient', { p_id: r.id, p_status: 'sent' })).data; sent++; }
        catch (e) { last = (await sb.rpc('marketing_mark_recipient', { p_id: r.id, p_status: 'failed', p_error: String((e as Error).message ?? e).slice(0, 250) })).data; failed++; }
        await sleep(600); // gentle pace: shared mailboxes have hourly limits
      }
      try { await client.close(); } catch { /* ignore */ }
    }
    const { data: after } = await sb.from('email_campaigns').select('status,total,sent,failed').eq('id', campaignId).maybeSingle();
    return json({ ok: true, batch_sent: sent, batch_failed: failed, campaign: after, progress: last });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
