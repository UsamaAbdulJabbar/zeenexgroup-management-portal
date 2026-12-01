// Supabase Edge Function: order-webhook (Deno). WooCommerce / Shopify call this the moment an order is created or updated,
// so the order lands in the portal within seconds (no waiting for the 15-minute sync) and the admins get the new-order email.
// URL to give the store:  https://<project-ref>.supabase.co/functions/v1/order-webhook?platform=woocommerce   (or =shopify)
// It checks the store's signature first (so nobody else can trigger it), answers immediately, then runs auto-sync in the background.
// Secrets: WOO_WEBHOOK_SECRET (the "Secret" you type into the WooCommerce webhook), SHOPIFY_WEBHOOK_SECRET (the signing key Shopify shows),
//          plus the CRON_SECRET already used by auto-sync.
// Deploy:  npx supabase functions deploy order-webhook --use-api --no-verify-jwt
const text = (b: string, s = 200) => new Response(b, { status: s });

async function hmacB64(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  let s = ''; for (const b of sig) s += String.fromCharCode(b); return btoa(s);
}
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return text('ok');
  const platform = new URL(req.url).searchParams.get('platform');
  if (platform !== 'woocommerce' && platform !== 'shopify') return text('Unknown platform', 400);
  const raw = await req.text();
  const secret = Deno.env.get(platform === 'woocommerce' ? 'WOO_WEBHOOK_SECRET' : 'SHOPIFY_WEBHOOK_SECRET');
  if (!secret) return text('Webhook secret is not set on the server', 500);
  const given = req.headers.get(platform === 'woocommerce' ? 'x-wc-webhook-signature' : 'x-shopify-hmac-sha256') ?? '';
  if (!given || !same(await hmacB64(secret, raw), given)) return text('Invalid signature', 401);

  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!; const cron = Deno.env.get('CRON_SECRET') ?? '';
  const work = fetch(`${url}/functions/v1/auto-sync`, { method: 'POST', headers: { 'x-cron-secret': cron, apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ only: platform, days: 2, cj: false }) })
    .then((r) => r.text()).catch(() => '');
  // Stores want a fast answer: reply now, finish the sync in the background.
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime; if (rt?.waitUntil) rt.waitUntil(work); else await work;
  return text('ok');
});
