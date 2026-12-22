// Supabase Edge Function: email-unsubscribe (Deno). The page behind the "Unsubscribe" link in every marketing email (also the one-click header).
// GET shows a confirm button (so mail scanners cannot unsubscribe people by accident); POST does it. The link is signed, so it cannot be guessed.
// Secrets: MAIL_ENCRYPTION_KEY, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD.   Deploy:  npx supabase functions deploy email-unsubscribe --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#f5f5f7;font-family:Arial,sans-serif"><div style="max-width:440px;margin:12vh auto;background:#fff;border-radius:16px;padding:32px;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.08)"><h2 style="margin:0 0 12px">${title}</h2>${body}</div></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const unb64url = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
async function token(entity: string, email: string): Promise<string> {
  const k = Deno.env.get('MAIL_ENCRYPTION_KEY') ?? ''; const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${entity}|${email.toLowerCase()}`)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join('');
}
Deno.serve(async (req) => {
  const u = new URL(req.url); const e = u.searchParams.get('e') ?? ''; const m = u.searchParams.get('m') ?? ''; const t = u.searchParams.get('t') ?? '';
  let email = ''; try { email = unb64url(m); } catch { return page('Invalid link', '<p>This unsubscribe link is not valid.</p>', 400); }
  if (!/^[0-9a-f-]{36}$/.test(e) || !Deno.env.get('MAIL_ENCRYPTION_KEY') || (await token(e, email)) !== t) return page('Invalid link', '<p>This unsubscribe link is not valid.</p>', 400);
  if (req.method === 'GET') return page('Unsubscribe', `<p style="color:#555">Stop receiving marketing emails at<br><b>${email.replace(/[<>&"]/g, '')}</b>?</p><form method="post"><button style="background:#111;color:#fff;border:0;border-radius:999px;padding:12px 28px;font-size:15px;cursor:pointer">Yes, unsubscribe me</button></form>`);
  if (req.method !== 'POST') return page('Not allowed', '', 405);
  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email: Deno.env.get('SYNC_BOT_EMAIL') ?? '', password: Deno.env.get('SYNC_BOT_PASSWORD') ?? '' });
  if (error || !data.session) return page('Sorry', '<p>Something went wrong. Please try again later.</p>', 500);
  const sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
  const { error: re } = await sb.rpc('marketing_set_subscription', { p_entity: e, p_email: email, p_subscribed: false });
  return re ? page('Sorry', '<p>Something went wrong. Please try again later.</p>', 500) : page('You are unsubscribed', '<p style="color:#555">You will not receive any more marketing emails from us.</p>');
});
