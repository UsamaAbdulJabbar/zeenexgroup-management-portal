import { describe, expect, it } from 'vitest';
import { mapWooOrder } from '../supabase/functions/woocommerce-sync/map';
const entity = { id: 'e1', mdr_percentage: 2.5, fixed_fee: 0.2, calculation_base: 'tax_inclusive_total', vat_percentage: 20, tax_treatment: 'inclusive' };
const woo = { id: 28892, number: '28892', currency: 'GBP', status: 'processing', date_created_gmt: '2026-11-22T19:01:43', date_paid_gmt: '2026-11-22T19:06:39', billing: { first_name: 'A', last_name: 'B', email: 'a@b.c' },
  line_items: [{ id: 1, name: 'Coat', sku: 'X', quantity: 1, subtotal: '74.99', subtotal_tax: '15.00', total: '74.99', total_tax: '15.00' }], shipping_total: '0.00', shipping_tax: '0.00', refunds: [] };
describe('woo mapping', () => {
  it('uses VAT-inclusive prices for an inclusive entity', () => {
    const m = mapWooOrder(woo, { entity, exchangeRate: 0.79, exchangeRateSource: 'manual' }); if (!m.ok) throw new Error(m.error);
    expect(m.items[0].unit_price).toBe(89.99); expect(m.order.payment_status).toBe('paid'); expect(m.order.order_date).toBe('2026-11-22'); expect(m.order.external_order_id).toBe('28892');
  });
  it('rejects non-GBP and empty orders', () => {
    expect(mapWooOrder({ ...woo, currency: 'USD' }, { entity, exchangeRate: 1, exchangeRateSource: 'm' }).ok).toBe(false);
    expect(mapWooOrder({ ...woo, line_items: [] }, { entity, exchangeRate: 1, exchangeRateSource: 'm' }).ok).toBe(false);
  });
});
