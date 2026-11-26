import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from './helpers/db';
import { calculateOrder, type MdrBase, type OrderInput } from '../src/lib/calculations';

/** The SQL function (source of truth when saving) and the TS engine (live preview) must agree to 4 dp. */
let T: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { T = await createTestDb({ seed: false }); });

const bases: MdrBase[] = ['product_subtotal', 'discounted_subtotal', 'shipping_charges', 'tax_inclusive_total', 'tax_exclusive_total'];
function scenario(n: number): OrderInput {
  return {
    items: [
      { quantity: 1 + (n % 3), unitPrice: (19.99 + n).toFixed(2), lineDiscount: n % 2 ? '1.50' : '0', unitSupplierCost: (4.37 + n / 10).toFixed(2), supplierShippingPerItem: '0.83' },
      { quantity: 2, unitPrice: '12.49', lineDiscount: '0', unitSupplierCost: '3.11', supplierShippingPerItem: '0.40' },
      { quantity: 1, unitPrice: '7.77', unitSupplierCost: '2.05', supplierShippingPerItem: '0.10' },
    ],
    orderDiscount: n % 3 === 0 ? '3.33' : '0', customerShipping: n % 2 ? '3.99' : '0',
    supplierShippingMethod: n % 2 ? 'per_item' : 'per_order', supplierShippingCost: '5.17',
    exchangeRate: '0.7431', vatRate: n % 4 === 0 ? '0' : '20', taxTreatment: n % 2 ? 'inclusive' : 'exclusive',
    mdrPercentage: '3', mdrBase: bases[n % 5], fixedFee: '1', otherPaymentFees: n % 5 === 0 ? '0.35' : '0', otherOrderCosts: n % 7 === 0 ? '2.25' : '0',
    refundAmount: n % 6 === 0 ? '10.00' : '0',
  };
}
const toSql = (i: OrderInput) => ({
  order: { exchange_rate: i.exchangeRate, vat_rate: i.vatRate, tax_treatment: i.taxTreatment, mdr_percentage: i.mdrPercentage, mdr_base: i.mdrBase, fixed_fee: i.fixedFee,
    other_payment_fees: i.otherPaymentFees, other_order_costs: i.otherOrderCosts, order_discount: i.orderDiscount, customer_shipping: i.customerShipping,
    supplier_shipping_method: i.supplierShippingMethod, supplier_shipping_cost_src: i.supplierShippingCost },
  items: i.items.map((x) => ({ quantity: x.quantity, unit_price: x.unitPrice, discount: x.lineDiscount ?? 0, supplier_unit_cost: x.unitSupplierCost, supplier_shipping_per_item: x.supplierShippingPerItem ?? 0 })),
});
const map: [string, keyof ReturnType<typeof calculateOrder>][] = [
  ['product_subtotal', 'productSubtotal'], ['discount_total', 'discountTotal'], ['gross_sales', 'grossSales'], ['vat_collected', 'vatCollected'],
  ['net_sales_revenue', 'netSalesRevenue'], ['supplier_product_cost', 'supplierProductCost'], ['supplier_shipping_cost', 'supplierShippingCost'],
  ['total_supplier_cost', 'totalSupplierCost'], ['mdr_amount', 'mdrAmount'], ['total_payment_fees', 'totalPaymentFees'],
  ['order_profit', 'orderProfit'], ['profit_margin', 'profitMargin'], ['loss_amount', 'lossAmount'],
];

describe('compute_order_totals (SQL) == calculateOrder (TS)', () => {
  for (let n = 1; n <= 24; n++) {
    it(`scenario ${n}`, async () => {
      const input = scenario(n); const ts = calculateOrder(input); const s = toSql(input);
      const r = await T.q(`select public.compute_order_totals($1::jsonb, $2::jsonb, $3::numeric) as t`, [JSON.stringify(s.order), JSON.stringify(s.items), String(input.refundAmount ?? 0)]);
      const sql = r.rows[0].t;
      for (const [k, v] of map) expect(Number(sql[k]).toFixed(4), `${k} (scenario ${n})`).toBe(Number((ts[v] as { toString(): string }).toString()).toFixed(4));
    });
  }
});
