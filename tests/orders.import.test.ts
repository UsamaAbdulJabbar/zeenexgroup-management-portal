import { describe, it, expect } from 'vitest';
import { parseCsv, autoMap, parseDate, parseNumber, prepareOrders, TEMPLATE_CSV, type ImportDefaults } from '../src/modules/sales/import/parse';

const d: ImportDefaults = { entity_id: 'e1', exchangeRate: '0.75', exchangeRateSource: 'manual', mdrPercentage: '3', mdrBase: 'tax_inclusive_total', fixedFee: '1', vatRate: '0', taxTreatment: 'inclusive' };

describe('import parsing', () => {
  it('parses quoted CSV, BOM and CRLF', () => {
    expect(parseCsv('﻿a,b\r\n"x,1","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x,1', 'he said "hi"']]);
  });
  it('maps the existing Excel headers', () => {
    const m = autoMap(['S.No', 'Date', 'Order No', 'Qnty.', 'CJ Price / Item', 'Shipping Cost', 'Selling Price / Item', 'Tax']);
    expect([m.order_date, m.order_number, m.quantity, m.supplier_unit_cost, m.supplier_shipping, m.unit_price]).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('parses dates (UK day-first, ISO, Excel serial) and rejects impossible ones', () => {
    expect(parseDate('05/11/2026')).toBe('2026-11-05'); expect(parseDate('2026-11-05')).toBe('2026-11-05');
    expect(parseDate('46331')).toBe('2026-11-05'); expect(parseDate('31/02/2026')).toBeNull(); expect(parseDate('x')).toBeNull();
  });
  it('parses money text', () => { expect(parseNumber('£1,234.50')).toBe(1234.5); expect(parseNumber('(3.00)')).toBe(-3); expect(parseNumber('abc')).toBeNaN(); expect(parseNumber('')).toBeNull(); });
  it('groups rows of one order, takes shipping once, previews profit and reports bad rows', () => {
    const t = parseCsv(TEMPLATE_CSV); const r = prepareOrders(t, 0, autoMap(t[0]), d);
    expect(r.orders).toHaveLength(1); expect(r.orders[0].items).toHaveLength(2); expect(r.orders[0].order.supplier_shipping_cost_src).toBe(3.2);
    // revenue 47.97; supplier (9+1.8+3.2)*0.75=10.50; fees 3%*47.97+1=2.4391 => 35.0309
    expect(r.orders[0].profit).toBe('35.03');
    const bad = parseCsv('Date,Order No,Qnty.,CJ Price / Item,Selling Price / Item\n2026-01-01,#1,0,1,2\nnope,#2,1,1,2\n2026-01-01,,1,1,2');
    const rb = prepareOrders(bad, 0, autoMap(bad[0]), d);
    expect(rb.orders.map((o) => !!o.error)).toEqual([true, true]); expect(rb.errors).toHaveLength(1);
  });
});
