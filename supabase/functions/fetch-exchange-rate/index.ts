// Supabase Edge Function: fetch-exchange-rate  (Deno)
// Fetches a LIVE rate from a provider and stores it in public.exchange_rates using the CALLER's JWT,
// so Row Level Security (currency:create) decides whether they may write.
//
// Secrets (supabase secrets set ...):
//   CURRENCY_API_KEY       provider key (never exposed to the browser)
//   CURRENCY_API_PROVIDER  'exchangerate-api' (default) | 'open-exchange-rates'
// SUPABASE_URL and SUPABASE_ANON_KEY are injected automatically.
//
// Request  : { "action": "status" } | { "from": "USD", "to": "GBP" }
// Response : { ok:true, rate, source, fetched_at } | { ok:false, error }   (HTTP 200 so the UI can show the reason)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const key = Deno.env.get('CURRENCY_API_KEY') ?? '';
    const provider = Deno.env.get('CURRENCY_API_PROVIDER') ?? 'exchangerate-api';
    const body = await req.json().catch(() => ({}));
    if (body.action === 'status') return json({ ok: true, configured: key.length > 0, provider });

    const auth = req.headers.get('Authorization');
    if (!auth) return json({ ok: false, error: 'Not signed in.' }, 401);
    if (!key) return json({ ok: false, error: 'CURRENCY_API_KEY is not configured on the server. Enter the rate manually.' });

    const from = String(body.from ?? '').toUpperCase(); const to = String(body.to ?? '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) return json({ ok: false, error: 'Invalid currency pair.' });

    let rate: number | null = null;
    if (provider === 'exchangerate-api') {
      const r = await fetch(`https://v6.exchangerate-api.com/v6/${encodeURIComponent(key)}/pair/${from}/${to}`);
      const j = await r.json();
      if (!r.ok || j.result !== 'success') return json({ ok: false, error: `Provider error: ${j['error-type'] ?? r.status}. Enter the rate manually.` });
      rate = Number(j.conversion_rate);
    } else if (provider === 'open-exchange-rates') {
      const r = await fetch(`https://openexchangerates.org/api/latest.json?app_id=${encodeURIComponent(key)}`);
      const j = await r.json();
      if (!r.ok || !j.rates) return json({ ok: false, error: `Provider error: ${j.description ?? r.status}. Enter the rate manually.` });
      const f = from === 'USD' ? 1 : j.rates[from]; const t = to === 'USD' ? 1 : j.rates[to];
      if (!f || !t) return json({ ok: false, error: 'Provider has no rate for that pair.' });
      rate = Number(t) / Number(f);
    } else {
      return json({ ok: false, error: `Unknown CURRENCY_API_PROVIDER "${provider}".` });
    }
    if (!rate || !Number.isFinite(rate) || rate <= 0) return json({ ok: false, error: 'Provider returned an invalid rate.' });

    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const fetched_at = new Date().toISOString();
    const { error } = await supabase.from('exchange_rates').insert({
      from_currency: from, to_currency: to, rate: rate.toFixed(8), rate_date: fetched_at.slice(0, 10),
      source: provider, is_manual: false, fetched_at,
    });
    if (error) return json({ ok: false, error: `Could not save the rate: ${error.message}` });
    return json({ ok: true, rate, source: provider, fetched_at });
  } catch (e) {
    return json({ ok: false, error: `Live rate unavailable: ${(e as Error).message}. Enter the rate manually.` });
  }
});
