// Pure mapping WooCommerce order -> save_sales_order payload. No Deno APIs so it is unit-tested with Vitest.
export interface EntitySettings { id: string; mdr_percentage: number | string | null; fixed_fee: number | string | null; calculation_base: string | null; vat_percentage: number | string | null; tax_treatment: string | null }
export interface MapContext { entity: EntitySettings; exchangeRate: number; exchangeRateSource: string }
export type Mapped = { ok: true; order: Record<string, unknown>; items: Record<string, unknown>[]; refunds: { id: string; amount: number; date: string; reason: string | null }[] } | { ok: false; error: string };
const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const STATUS: Record<string, string> = { pending: 'pending', 'on-hold': 'pending', processing: 'processing', completed: 'completed', cancelled: 'cancelled', refunded: 'refunded', failed: 'cancelled' };
// deno-lint-ignore no-explicit-any
export function mapWooOrder(w: any, c: MapContext): Mapped {
  if (w.currency && w.currency !== 'GBP') return { ok: false, error: `Order ${w.number}: currency ${w.currency} is not GBP` };
  if (w.status === 'trash' || w.status === 'auto-draft' || w.status === 'checkout-draft') return { ok: false, error: `Order ${w.number}: status ${w.status} skipped` };
  const incl = (c.entity.tax_treatment ?? 'inclusive') !== 'exclusive';
  // Woo line figures are ex-tax; the portal's "inclusive" mode expects VAT-inclusive prices.
  const items = (w.line_items ?? []).map((l: any) => {
    const qty = Math.max(1, Math.trunc(n(l.quantity)));
    const gross = n(l.subtotal) + (incl ? n(l.subtotal_tax) : 0);
    const afterDisc = n(l.total) + (incl ? n(l.total_tax) : 0);
    return { product_name: String(l.name ?? 'Item').slice(0, 250), sku: l.sku || null, quantity: qty, unit_price: r2(gross / qty), discount: r2(Math.max(0, gross - afterDisc)), supplier_unit_cost: 0, supplier_shipping_per_item: 0, external_line_id: String(l.id ?? '') };
  });
  if (items.length === 0) return { ok: false, error: `Order ${w.number}: has no line items` };
  const ship = n(w.shipping_total) + (incl ? n(w.shipping_tax) : 0);
  const refunds = (w.refunds ?? []).map((x: any) => ({ id: String(x.id), amount: Math.abs(n(x.total)), date: String(w.date_modified_gmt ?? w.date_created_gmt).slice(0, 10), reason: x.reason || null })).filter((x: { amount: number }) => x.amount > 0);
  const paid = !!w.date_paid_gmt;
  const order = {
    entity_id: c.entity.id, order_number: String(w.number), external_order_id: String(w.id), platform: 'woocommerce', order_source: 'woocommerce',
    order_date: String(w.date_created_gmt ?? w.date_created).slice(0, 10),
    customer_name: [w.billing?.first_name, w.billing?.last_name].filter(Boolean).join(' ') || null, customer_email: w.billing?.email || null,
    order_status: STATUS[w.status] ?? 'pending', payment_status: w.status === 'refunded' ? 'refunded' : paid ? 'paid' : 'pending',
    selling_currency: 'GBP', supplier_currency: 'USD', exchange_rate: c.exchangeRate, exchange_rate_source: c.exchangeRateSource,
    supplier_shipping_method: 'per_order', supplier_shipping_cost_src: 0, customer_shipping: r2(ship),
    mdr_percentage: n(c.entity.mdr_percentage), fixed_fee: n(c.entity.fixed_fee), mdr_base: c.entity.calculation_base ?? 'tax_inclusive_total',
    vat_rate: n(c.entity.vat_percentage), tax_treatment: c.entity.tax_treatment ?? 'inclusive',
    notes: 'NEEDS COST REVIEW: synced from WooCommerce; supplier cost not entered yet, so profit is overstated until you edit this order.',
  };
  return { ok: true, order, items, refunds };
}
