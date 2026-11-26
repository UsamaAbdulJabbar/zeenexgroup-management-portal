// Pure mapping Shopify order (REST Admin) -> save_sales_order payload. No Deno APIs, unit-tested with Vitest.
export interface EntitySettings { id: string; mdr_percentage: number | string | null; fixed_fee: number | string | null; calculation_base: string | null; vat_percentage: number | string | null; tax_treatment: string | null }
export interface MapContext { entity: EntitySettings; exchangeRate: number; exchangeRateSource: string }
export type Mapped = { ok: true; order: Record<string, unknown>; items: Record<string, unknown>[]; refunds: { id: string; amount: number; date: string; reason: string | null }[] } | { ok: false; error: string };
const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const taxOf = (lines: any[] | undefined) => (lines ?? []).reduce((a, t) => a + n(t.price), 0);
// deno-lint-ignore no-explicit-any
export function mapShopifyOrder(s: any, c: MapContext): Mapped {
  const label = String(s.order_number ?? s.name ?? s.id);
  const cur = s.currency ?? s.presentment_currency; if (cur && cur !== 'GBP') return { ok: false, error: `Order ${label}: currency ${cur} is not GBP` };
  if (s.test) return { ok: false, error: `Order ${label}: test order skipped` };
  const wantGross = (c.entity.tax_treatment ?? 'inclusive') !== 'exclusive'; const priced = s.taxes_included === true;
  // gross = VAT-inclusive, net = VAT-exclusive; convert whatever Shopify gave us to what the entity expects.
  const conv = (amount: number, tax: number) => { const net = priced ? amount - tax : amount; const gross = priced ? amount : amount + tax; return wantGross ? gross : net; };
  const items = (s.line_items ?? []).map((l: any) => {
    const qty = Math.max(1, Math.trunc(n(l.quantity))); const tax = taxOf(l.tax_lines); const total = n(l.price) * qty; const disc = n(l.total_discount);
    const factor = (priced ? total : total + tax) > 0 ? conv(total, tax) / total : 1;
    return { product_name: String(l.title ?? l.name ?? 'Item').slice(0, 250), sku: l.sku || null, quantity: qty, unit_price: r2(conv(total, tax) / qty), discount: r2(Math.min(conv(total, tax), disc * factor)), supplier_unit_cost: 0, supplier_shipping_per_item: 0, external_line_id: String(l.id ?? '') };
  });
  if (items.length === 0) return { ok: false, error: `Order ${label}: has no line items` };
  const shipLines = s.shipping_lines ?? []; const shipAmt = shipLines.reduce((a: number, x: any) => a + n(x.discounted_price ?? x.price), 0); const shipTax = shipLines.reduce((a: number, x: any) => a + taxOf(x.tax_lines), 0);
  const refunds = (s.refunds ?? []).map((r: any) => ({ id: String(r.id), amount: (r.transactions ?? []).filter((t: any) => t.kind === 'refund' && t.status !== 'failure').reduce((a: number, t: any) => a + n(t.amount), 0), date: String(r.created_at ?? s.updated_at).slice(0, 10), reason: r.note || null })).filter((x: { amount: number }) => x.amount > 0);
  const fin = String(s.financial_status ?? 'pending');
  const order = {
    entity_id: c.entity.id, order_number: String(s.order_number ?? String(s.name).replace('#', '')), external_order_id: String(s.id), platform: 'shopify', order_source: 'shopify',
    order_date: String(s.created_at).slice(0, 10),
    customer_name: [s.customer?.first_name ?? s.billing_address?.first_name, s.customer?.last_name ?? s.billing_address?.last_name].filter(Boolean).join(' ') || null, customer_email: s.email || s.customer?.email || null,
    order_status: s.cancelled_at ? 'cancelled' : fin === 'refunded' ? 'refunded' : s.fulfillment_status === 'fulfilled' ? 'completed' : 'processing',
    payment_status: fin === 'refunded' ? 'refunded' : ['paid', 'partially_paid', 'partially_refunded'].includes(fin) ? 'paid' : 'pending',
    selling_currency: 'GBP', supplier_currency: 'USD', exchange_rate: c.exchangeRate, exchange_rate_source: c.exchangeRateSource,
    supplier_shipping_method: 'per_order', supplier_shipping_cost_src: 0, customer_shipping: r2(conv(shipAmt, shipTax)),
    mdr_percentage: n(c.entity.mdr_percentage), fixed_fee: n(c.entity.fixed_fee), mdr_base: c.entity.calculation_base ?? 'tax_inclusive_total',
    vat_rate: n(c.entity.vat_percentage), tax_treatment: c.entity.tax_treatment ?? 'inclusive',
    notes: 'NEEDS COST REVIEW: synced from Shopify; supplier cost not entered yet, so profit is overstated until costs are synced from CJ or edited.',
  };
  return { ok: true, order, items, refunds };
}
