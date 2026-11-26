# Integrations

## WooCommerce (Zeenex Mart) — manual "Sync now"  (built)
Edge Function `supabase/functions/woocommerce-sync`. Runs as the signed-in user (RLS + permissions apply) and saves orders through `save_sales_order`, so profit is computed by the database exactly like manual entry.

Setup:
1. WooCommerce → Settings → Advanced → REST API → Add key (Read permission). Never paste keys into chat or a `VITE_` variable.
2. `supabase secrets set WOOCOMMERCE_API_CONFIGURATION='{"site_url":"https://zeenexmart.com","consumer_key":"ck_...","consumer_secret":"cs_..."}'`
3. `supabase functions deploy woocommerce-sync` and `supabase functions deploy fetch-exchange-rate`
4. Add a USD→GBP rate on the Currency page, and make sure the Zeenex Mart entity has platform = WooCommerce with its MDR/VAT settings.
5. Business Entities → Zeenex Mart → Integration tab → Sync now.

Behaviour: pulls orders from the last N days; skips orders already imported (matched on WooCommerce order ID); never overwrites. GBP orders only. Prices are mapped VAT-inclusive for inclusive entities. Supplier cost is NOT in WooCommerce, so synced orders get a "NEEDS COST REVIEW" note and show overstated profit until costs are added. Refunds present at first import are recorded. Later status changes in WooCommerce are not pulled in yet.

## Not built
Shopify (Zeepets) sync, webhooks and scheduled automatic sync.
