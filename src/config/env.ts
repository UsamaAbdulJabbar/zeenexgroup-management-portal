const url = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/** Only PUBLIC values live here. Service-role keys, Shopify/Woo/currency secrets must never be VITE_ variables. */
export const env = {
  supabaseUrl: url,
  supabaseAnonKey: anonKey,
  isConfigured: /^https?:\/\//.test(url) && !url.includes('YOUR-PROJECT') && anonKey.length > 20 && !anonKey.startsWith('YOUR_'),
};
