// Supabase Edge Function: mail-account (Deno). Saves a business's sender mailbox (for example the Hostinger email you bought) and tests it.
// The mailbox password is encrypted here (AES-GCM, key = secret MAIL_ENCRYPTION_KEY) before it is stored; it is never sent back to the browser.
//   { action:'save', entity_id, from_name, from_email, smtp_host, smtp_port, smtp_user, smtp_pass?, reply_to?, address? }
//   { action:'test', entity_id, to }   sends a real test email through the saved mailbox
// Deploy:  npx supabase functions deploy mail-account --use-api
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
// deno-lint-ignore no-explicit-any
type Any = any;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)); const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(): Promise<CryptoKey> {
  const k = Deno.env.get('MAIL_ENCRYPTION_KEY'); if (!k || k.length < 16) throw new Error('The MAIL_ENCRYPTION_KEY secret is not set (use a random text of 24+ characters).');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function encrypt(plain: string): Promise<string> { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), new TextEncoder().encode(plain))); return b64(new Uint8Array([...iv, ...ct])); }
async function decrypt(enc: string): Promise<string> { const raw = unb64(enc); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aesKey(), raw.slice(12))); }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
    const sb: Any = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    const b = (await req.json().catch(() => ({}))) as Any;

    if (b.action === 'save') {
      const port = Number(b.smtp_port ?? 465);
      if (port !== 465) return json({ ok: false, error: 'Use port 465 (SSL). Port 587 is blocked on the server.' });
      const enc = b.smtp_pass ? await encrypt(String(b.smtp_pass)) : null;
      const { error } = await sb.rpc('mail_account_save', { p_entity: b.entity_id, p_from_name: b.from_name ?? '', p_from_email: b.from_email ?? '', p_host: b.smtp_host || 'smtp.hostinger.com', p_port: port, p_user: b.smtp_user || b.from_email, p_pass_enc: enc, p_reply_to: b.reply_to ?? '', p_address: b.address ?? '' });
      return json({ ok: !error, error: error?.message });
    }
    if (b.action === 'test') {
      const to = String(b.to ?? '').trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ ok: false, error: 'Enter an email address to send the test to.' });
      const { data: rows, error } = await sb.rpc('mail_account_get', { p_entity: b.entity_id }); if (error) return json({ ok: false, error: error.message });
      const a = rows?.[0]; if (!a) return json({ ok: false, error: 'Save the mailbox first.' });
      let result: { ok: boolean; error?: string };
      try {
        const { SMTPClient } = await import('https://deno.land/x/denomailer@1.6.0/mod.ts');
        const c = new SMTPClient({ connection: { hostname: a.smtp_host, port: a.smtp_port, tls: true, auth: { username: a.smtp_user, password: await decrypt(a.smtp_pass_enc) } } });
        await c.send({ from: a.from_name ? `${a.from_name} <${a.from_email}>` : a.from_email, to, subject: 'Test email from your Zeenex portal', content: 'Your business mailbox is connected.', html: '<p style="font-family:Arial,sans-serif">Your business mailbox is connected. Marketing emails will be sent from this address.</p>' });
        await c.close(); result = { ok: true };
      } catch (e) { result = { ok: false, error: friendly(String((e as Error).message ?? e)) }; }
      await sb.rpc('mail_account_test_result', { p_entity: b.entity_id, p_ok: result.ok, p_error: result.error ?? null });
      return json(result);
    }
    return json({ ok: false, error: 'Unknown action' });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});

function friendly(m: string): string {
  if (/535|auth/i.test(m)) return 'Hostinger rejected the login. Check the full email address and mailbox password (the password of that email, not your Hostinger account).';
  if (/resolve|dns|ENOTFOUND/i.test(m)) return 'The mail server name is wrong. Hostinger uses smtp.hostinger.com.';
  if (/timed? ?out|refused|connect/i.test(m)) return 'Could not reach the mail server on port 465. Check the host name.';
  return m.slice(0, 250);
}
