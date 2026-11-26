import { describe, it, expect } from 'vitest';
import {
  calculateOrder, OrderInput, OrderValidationError, distributeProfit, AllocationRuleError,
  allocateProportionally, sum, dec, safePercent,
} from '../src/lib/calculations';

const base = (over: Partial<OrderInput> = {}): OrderInput => ({
  items: [{ quantity: 1, unitPrice: '30', unitSupplierCost: '10' }],
  supplierShippingCost: '5',
  exchangeRate: '0.75',
  vatRate: '0',
  taxTreatment: 'inclusive',
  mdrPercentage: '3',
  mdrBase: 'tax_inclusive_total',
  fixedFee: '1',
  ...over,
});
const s = (v: { toString(): string }) => v.toString();

describe('decimal arithmetic', () => {
  it('avoids binary floating point errors', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(s(sum(['0.1', '0.2']))).toBe('0.3');
  });
  it('safePercent returns 0 for a zero denominator', () => {
    expect(s(safePercent(10, 0))).toBe('0');
  });
});

describe('spec example: USD -> GBP', () => {
  it('$10 product + $5 shipping at 0.75 = £11.25', () => {
    const r = calculateOrder(base());
    expect(s(r.supplierProductCostSrc)).toBe('10');
    expect(s(r.supplierShippingCostSrc)).toBe('5');
    expect(s(r.totalSupplierCost)).toBe('11.25');
  });
  it('Zeepets-style order: 3% MDR + £1 fixed fee', () => {
    const r = calculateOrder(base());
    expect(s(r.mdrAmount)).toBe('0.9');
    expect(s(r.totalPaymentFees)).toBe('1.9');
    expect(s(r.orderProfit)).toBe('16.85');            // 30 - 11.25 - 1.90
    expect(s(r.profitMargin)).toBe('56.1667');
    expect(s(r.lossAmount)).toBe('0');
  });
  it('manual exchange rate override changes only the conversion', () => {
    const r = calculateOrder(base({ exchangeRate: '0.80' }));
    expect(s(r.totalSupplierCost)).toBe('12');
  });
});

describe('VAT treatment', () => {
  it('inclusive 20%: VAT is split out and is not revenue', () => {
    const r = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '120', unitSupplierCost: '20' }], vatRate: '20', exchangeRate: '0.8', mdrPercentage: '2', mdrBase: 'tax_exclusive_total', fixedFee: '0.30', supplierShippingCost: '0' }));
    expect(s(r.grossSales)).toBe('120');
    expect(s(r.vatCollected)).toBe('20');
    expect(s(r.netSalesRevenue)).toBe('100');
    expect(s(r.mdrAmount)).toBe('2');
    expect(s(r.orderProfit)).toBe('81.7');             // 100 - 16 - 2 - 0.30
  });
  it('exclusive 20%: VAT is added on top', () => {
    const r = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '100', unitSupplierCost: '0' }], vatRate: '20', taxTreatment: 'exclusive', supplierShippingCost: '0' }));
    expect(s(r.grossSales)).toBe('120');
    expect(s(r.vatCollected)).toBe('20');
    expect(s(r.netSalesRevenue)).toBe('100');
  });
  it('customer shipping is included in the taxable amount', () => {
    const r = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '100', unitSupplierCost: '0' }], customerShipping: '20', vatRate: '20', supplierShippingCost: '0' }));
    expect(s(r.grossSales)).toBe('120');
    expect(s(r.netSalesRevenue)).toBe('100');
  });
});

describe('MDR calculation base is configurable', () => {
  const cfg = { items: [{ quantity: 2, unitPrice: '50', unitSupplierCost: '0' }], orderDiscount: '10', customerShipping: '10', vatRate: '20', mdrPercentage: '10', fixedFee: '0', supplierShippingCost: '0' };
  // subtotal 100, discount 10 -> 90, +10 shipping = 100 gross (inclusive), VAT = 16.6667, ex-VAT = 83.3333
  it.each([
    ['product_subtotal', '10'],
    ['discounted_subtotal', '9'],
    ['shipping_charges', '1'],
    ['tax_inclusive_total', '10'],
    ['tax_exclusive_total', '8.3333'],
  ] as const)('%s', (mdrBase, expected) => {
    expect(s(calculateOrder(base({ ...cfg, mdrBase })).mdrAmount)).toBe(expected);
  });
});

describe('multiple products, discounts, shipping methods', () => {
  it('aggregates item level cost and revenue and allocates the order discount', () => {
    const r = calculateOrder(base({
      items: [
        { quantity: 2, unitPrice: '10', unitSupplierCost: '3' },
        { quantity: 1, unitPrice: '20', unitSupplierCost: '8' },
      ],
      orderDiscount: '4', supplierShippingCost: '2', exchangeRate: '0.5', mdrPercentage: '0', fixedFee: '0',
    }));
    expect(s(r.productSubtotal)).toBe('40');
    expect(s(r.discountTotal)).toBe('4');
    expect(r.items.map((i) => s(i.lineNet))).toEqual(['18', '18']);
    expect(s(r.supplierProductCostSrc)).toBe('14');    // 2*3 + 8
    expect(s(r.totalSupplierCost)).toBe('8');          // (14 + 2) * 0.5
    expect(s(r.netSalesRevenue)).toBe('36');
    expect(s(r.orderProfit)).toBe('28');
    expect(r.items.reduce((a, i) => a.plus(i.lineDiscount), dec(0)).toString()).toBe('4');
  });
  it('per-item supplier shipping is multiplied by quantity', () => {
    const r = calculateOrder(base({
      items: [{ quantity: 3, unitPrice: '10', unitSupplierCost: '1', supplierShippingPerItem: '1.5' }],
      supplierShippingMethod: 'per_item', exchangeRate: '1',
    }));
    expect(s(r.supplierShippingCostSrc)).toBe('4.5');
  });
  it('allocation parts always add up exactly', () => {
    const parts = allocateProportionally('1', ['1', '1', '1'], 4);
    expect(parts.map(s)).toEqual(['0.3334', '0.3333', '0.3333']);
    expect(s(sum(parts))).toBe('1');
  });
});

describe('refunds, losses and zero revenue', () => {
  it('partial refund reduces net revenue by the ex-VAT part only', () => {
    const r = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '120', unitSupplierCost: '0' }], vatRate: '20', refundAmount: '60', supplierShippingCost: '0', mdrPercentage: '0', fixedFee: '0' }));
    expect(s(r.refundedVat)).toBe('10');
    expect(s(r.netSalesRevenue)).toBe('50');           // 100 - (60 - 10)
    expect(s(r.orderProfit)).toBe('50');               // refund is NOT deducted a second time
  });
  it('full refund: zero revenue, loss recorded, margin is 0 not NaN', () => {
    const r = calculateOrder(base({ refundAmount: '30' }));
    expect(s(r.netSalesRevenue)).toBe('0');
    expect(s(r.profitMargin)).toBe('0');
    expect(s(r.orderProfit)).toBe('-13.15');
    expect(s(r.lossAmount)).toBe('13.15');
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it('negative profit and zero profit', () => {
    const loss = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '10', unitSupplierCost: '10' }] }));
    expect(loss.orderProfit.isNegative()).toBe(true);
    expect(loss.lossAmount.greaterThan(0)).toBe(true);
    const zero = calculateOrder(base({ items: [{ quantity: 1, unitPrice: '14', unitSupplierCost: '10' }], mdrPercentage: '0', fixedFee: '2.75' }));
    expect(s(zero.orderProfit)).toBe('0');
    expect(s(zero.lossAmount)).toBe('0');
  });
});

describe('validation', () => {
  it.each([
    ['zero exchange rate', base({ exchangeRate: '0' })],
    ['zero quantity', base({ items: [{ quantity: 0, unitPrice: '1', unitSupplierCost: '1' }] })],
    ['fractional quantity', base({ items: [{ quantity: 1.5, unitPrice: '1', unitSupplierCost: '1' }] })],
    ['refund > paid', base({ refundAmount: '31' })],
    ['negative cost', base({ items: [{ quantity: 1, unitPrice: '1', unitSupplierCost: '-1' }] })],
    ['MDR over 100', base({ mdrPercentage: '101' })],
    ['no items', base({ items: [] })],
    ['discount over subtotal', base({ orderDiscount: '31' })],
  ])('rejects %s', (_n, input) => {
    expect(() => calculateOrder(input)).toThrow(OrderValidationError);
  });
});

describe('profit distribution (spec 12.5)', () => {
  const rules = [
    { key: 'reserve', type: 'reserve' as const, label: 'Business Reserve', percentage: '50' },
    { key: 's1', type: 'shareholder' as const, label: 'Shareholder 1', percentage: '25' },
    { key: 's2', type: 'shareholder' as const, label: 'Shareholder 2', percentage: '25' },
  ];
  it('£2,000 profit - £400 expenses = £1,600 -> 800 / 400 / 400', () => {
    const r = distributeProfit({ totalOrderProfit: '2000', operatingExpenses: '400', rules });
    expect(s(r.netDistributableProfit)).toBe('1600');
    expect(r.lines.map((l) => s(l.amount))).toEqual(['800', '400', '400']);
  });
  it('payouts always sum exactly to distributable profit', () => {
    const r = distributeProfit({ totalOrderProfit: '100.01', operatingExpenses: '0', rules });
    expect(s(sum(r.lines.map((l) => l.amount)))).toBe('100.01');
  });
  it('adjustments reduce distributable profit', () => {
    const r = distributeProfit({ totalOrderProfit: '2000', operatingExpenses: '400', otherAdjustments: '100', rules });
    expect(s(r.netDistributableProfit)).toBe('1500');
  });
  it('zero or negative profit produces no payouts (never negative)', () => {
    for (const exp of ['2000', '2500']) {
      const r = distributeProfit({ totalOrderProfit: '2000', operatingExpenses: exp, rules });
      expect(r.distributable).toBe(false);
      expect(r.lines.every((l) => l.amount.isZero())).toBe(true);
    }
  });
  it('rejects rules that do not total 100%', () => {
    expect(() => distributeProfit({ totalOrderProfit: '1', operatingExpenses: '0', rules: [{ ...rules[0], percentage: '60' }, rules[1], rules[2]] })).toThrow(AllocationRuleError);
  });
  it('rules are configurable (e.g. 3 shareholders, 40% reserve)', () => {
    const r = distributeProfit({ totalOrderProfit: '1000', operatingExpenses: '0', rules: [
      { key: 'reserve', type: 'reserve', label: 'R', percentage: '40' },
      { key: 'a', type: 'shareholder', label: 'A', percentage: '30' },
      { key: 'b', type: 'shareholder', label: 'B', percentage: '20' },
      { key: 'c', type: 'shareholder', label: 'C', percentage: '10' }] });
    expect(r.lines.map((l) => s(l.amount))).toEqual(['400', '300', '200', '100']);
  });
});
