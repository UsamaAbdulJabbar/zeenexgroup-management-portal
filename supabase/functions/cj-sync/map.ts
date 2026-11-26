// Pure: apply a CJ order's real USD costs to an existing portal order payload. Unit-tested with Vitest.
export interface CjOrder { orderNum: string; cjOrderId: string; productAmount: number | string; postageAmount: number | string; iossTaxes?: number | string; iossTaxHandlingFee?: number | string; tariff?: number | string; logisticsClearanceOperationFee?: number | string; currency: string; paymentDate?: string | null; orderStatus?: string; products?: { sku?: string; originalPrice?: number | string }[] }
const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
// deno-lint-ignore no-explicit-any
export function applyCjCosts(row: any, items: any[], cj: CjOrder, today: string): { ok: true; order: Record<string, unknown>; items: Record<string, unknown>[] } | { ok: false; error: string } {
  if (cj.currency !== 'USD') return { ok: false, error: `CJ order ${cj.orderNum}: currency ${cj.currency} (expected USD)` };
  if (!items.length) return { ok: false, error: 'Order has no items' };
  const product = n(cj.productAmount); const ship = n(cj.postageAmount);
  const extraUsd = n(cj.iossTaxes) + n(cj.iossTaxHandlingFee) + n(cj.tariff) + n(cj.logisticsClearanceOperationFee);
  const rate = n(row.exchange_rate);
  const weights = items.map((i) => Math.max(0, n(i.quantity) * n(i.unit_price) - n(i.discount)) || 1);
  const totalW = weights.reduce((a, b) => a + b, 0);
  const listed = (cj.products ?? []).reduce((a, p) => a + n(p.originalPrice), 0);
  const mismatch = (cj.products?.length ?? 0) > 1 && Math.abs(listed - product) > 0.01;
  const out = items.map((i, k) => ({ product_name: i.product_name, sku: i.sku, quantity: i.quantity, unit_price: i.unit_price, discount: i.discount, supplier_unit_cost: Number((product * (weights[k] / totalW) / n(i.quantity)).toFixed(6)), supplier_shipping_per_item: 0 }));
  const order = { ...row, supplier_name: 'CJ Dropshipping', supplier_order_ref: cj.cjOrderId, supplier_payment_status: cj.paymentDate ? 'paid' : 'unpaid', supplier_currency: 'USD',
    supplier_shipping_method: 'per_order', supplier_shipping_cost_src: ship, other_order_costs: Number((extraUsd * rate).toFixed(2)),
    notes: `Supplier costs synced from CJ order ${cj.cjOrderId} on ${today} (product $${product.toFixed(2)}, shipping $${ship.toFixed(2)}${extraUsd ? `, other $${extraUsd.toFixed(2)}` : ''}).${mismatch ? ` CHECK: CJ lists ${cj.products!.length} items worth $${listed.toFixed(2)} but charged product $${product.toFixed(2)}; verify in CJ.` : ''}` };
  return { ok: true, order, items: out };
}
