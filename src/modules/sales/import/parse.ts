import { dec } from '@/lib/calculations';
import { calculateOrder, type MdrBase, type TaxTreatment } from '@/lib/calculations';

/** Pure import logic (unit-tested): file text -> table -> mapped, validated orders. */
export type Table = string[][];

export function parseCsv(text: string): Table {
  const rows: Table = []; let row: string[] = []; let cell = ''; let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

export async function parseXlsx(buf: ArrayBuffer): Promise<Table> {
  const { Workbook } = await import('exceljs');
  const wb = new Workbook(); await wb.xlsx.load(buf);
  const ws = wb.worksheets[0]; if (!ws) return [];
  const out: Table = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const vals: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      let v = r.getCell(c).value as unknown;
      if (v instanceof Date) v = v.toISOString().slice(0, 10);
      else if (v && typeof v === 'object') { const o = v as { result?: unknown; text?: unknown }; v = o.result ?? o.text ?? ''; if (v instanceof Date) v = v.toISOString().slice(0, 10); }
      vals.push(v === null || v === undefined ? '' : String(v));
    }
    out.push(vals);
  });
  return out.filter((r) => r.some((x) => x.trim() !== ''));
}

export const FIELDS = [
  { key: 'order_number', label: 'Order number', required: true, aliases: ['order no', 'order no.', 'order number', 'order #', 'order', 'order id'] },
  { key: 'order_date', label: 'Date', required: true, aliases: ['date', 'order date'] },
  { key: 'quantity', label: 'Quantity', required: true, aliases: ['qnty', 'qnty.', 'qty', 'quantity'] },
  { key: 'unit_price', label: 'Selling price / item', required: true, aliases: ['selling price / item', 'selling price', 'unit price', 'price'] },
  { key: 'supplier_unit_cost', label: 'Supplier (CJ) price / item', required: true, aliases: ['cj price / item', 'cj price', 'supplier cost', 'supplier price', 'cost'] },
  { key: 'supplier_shipping', label: 'Supplier shipping (per order)', required: false, aliases: ['shipping cost', 'supplier shipping', 'cj shipping'] },
  { key: 'product_name', label: 'Product name', required: false, aliases: ['product', 'product name', 'item', 'title'] },
  { key: 'sku', label: 'SKU', required: false, aliases: ['sku'] },
  { key: 'discount', label: 'Line discount', required: false, aliases: ['discount'] },
  { key: 'customer_shipping', label: 'Customer shipping', required: false, aliases: ['customer shipping', 'shipping charged', 'shipping paid'] },
  { key: 'customer_name', label: 'Customer name', required: false, aliases: ['customer', 'customer name'] },
] as const;
export type FieldKey = (typeof FIELDS)[number]['key'];
export type Mapping = Record<FieldKey, number>;

export function autoMap(headers: string[]): Mapping {
  const norm = headers.map((h) => h.trim().toLowerCase());
  const m = {} as Mapping;
  for (const f of FIELDS) { m[f.key] = norm.findIndex((h) => (f.aliases as readonly string[]).includes(h)); }
  return m;
}

export function parseNumber(v: string | undefined): number | null {
  if (v === undefined) return null; const s = v.replace(/[£$,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (s === '' ) return null; return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
export function parseDate(v: string | undefined): string | null {
  if (!v) return null; const s = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }   // day-first (UK)
  else if (/^\d{5}$/.test(s)) { const dt = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000); return dt.toISOString().slice(0, 10); }  // Excel serial
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export interface ImportDefaults {
  entity_id: string; exchangeRate: string; exchangeRateSource: string;
  mdrPercentage: string; mdrBase: MdrBase; fixedFee: string; vatRate: string; taxTreatment: TaxTreatment;
}
export interface PreparedOrder { line: number; order: Record<string, unknown>; items: Record<string, unknown>[]; profit: string; error?: string }
export interface PrepareResult { orders: PreparedOrder[]; errors: { line: number; message: string }[] }

/** Groups rows by order number (several rows = several items of ONE order), validates each order and previews its profit. */
export function prepareOrders(table: Table, headerRow: number, map: Mapping, d: ImportDefaults): PrepareResult {
  const get = (r: string[], k: FieldKey) => (map[k] >= 0 ? r[map[k]] : undefined);
  const groups = new Map<string, { line: number; rows: { r: string[]; line: number }[] }>();
  const errors: PrepareResult['errors'] = [];
  for (let i = headerRow + 1; i < table.length; i++) {
    const r = table[i]; const no = (get(r, 'order_number') ?? '').trim();
    if (!no) { errors.push({ line: i + 1, message: 'Missing order number' }); continue; }
    const g = groups.get(no) ?? { line: i + 1, rows: [] }; g.rows.push({ r, line: i + 1 }); groups.set(no, g);
  }
  const orders: PreparedOrder[] = [];
  for (const [no, g] of groups) {
    const fail = (message: string) => orders.push({ line: g.line, order: { order_number: no }, items: [], profit: '', error: message });
    const first = g.rows[0].r;
    const date = parseDate(get(first, 'order_date'));
    if (!date) { fail('Invalid or missing date (use YYYY-MM-DD or DD/MM/YYYY)'); continue; }
    const items: Record<string, unknown>[] = []; let bad = '';
    for (const { r, line } of g.rows) {
      const qty = parseNumber(get(r, 'quantity')); const price = parseNumber(get(r, 'unit_price')); const cost = parseNumber(get(r, 'supplier_unit_cost'));
      const disc = parseNumber(get(r, 'discount')) ?? 0;
      if (qty === null || Number.isNaN(qty) || !Number.isInteger(qty) || qty <= 0) { bad = `Line ${line}: quantity must be a positive whole number`; break; }
      if (price === null || Number.isNaN(price) || price < 0) { bad = `Line ${line}: invalid selling price`; break; }
      if (cost === null || Number.isNaN(cost) || cost < 0) { bad = `Line ${line}: invalid supplier price`; break; }
      if (Number.isNaN(disc) || disc < 0) { bad = `Line ${line}: invalid discount`; break; }
      items.push({ product_name: (get(r, 'product_name') ?? '').trim() || `Item ${items.length + 1}`, sku: (get(r, 'sku') ?? '').trim() || null, quantity: qty, unit_price: price, discount: disc, supplier_unit_cost: cost, supplier_shipping_per_item: 0 });
    }
    if (bad) { fail(bad); continue; }
    const ship = parseNumber(get(first, 'supplier_shipping')) ?? 0; const cship = parseNumber(get(first, 'customer_shipping')) ?? 0;
    if (Number.isNaN(ship) || ship < 0 || Number.isNaN(cship) || cship < 0) { fail('Invalid shipping amount'); continue; }
    const order = {
      entity_id: d.entity_id, order_number: no, order_date: date, customer_name: (get(first, 'customer_name') ?? '').trim() || null,
      order_status: 'completed', payment_status: 'paid', exchange_rate: d.exchangeRate, exchange_rate_source: d.exchangeRateSource,
      supplier_shipping_method: 'per_order', supplier_shipping_cost_src: ship, customer_shipping: cship,
    };
    try {
      const c = calculateOrder({
        items: items.map((i) => ({ quantity: i.quantity as number, unitPrice: i.unit_price as number, lineDiscount: i.discount as number, unitSupplierCost: i.supplier_unit_cost as number })),
        customerShipping: cship, supplierShippingCost: ship, exchangeRate: d.exchangeRate, vatRate: d.vatRate, taxTreatment: d.taxTreatment,
        mdrPercentage: d.mdrPercentage, mdrBase: d.mdrBase, fixedFee: d.fixedFee,
      });
      orders.push({ line: g.line, order, items, profit: c.orderProfit.toFixed(2) });
    } catch (e) { fail((e as Error).message); }
  }
  return { orders, errors };
}

export const TEMPLATE_HEADERS = ['Date', 'Order No', 'Product Name', 'SKU', 'Qnty.', 'CJ Price / Item', 'Shipping Cost', 'Selling Price / Item', 'Discount', 'Customer Shipping'];
export const TEMPLATE_CSV = '﻿' + TEMPLATE_HEADERS.join(',') + '\r\n2026-11-02,#1001,Pet bed,SKU-1,2,4.50,3.20,19.99,0,0\r\n2026-11-02,#1001,Collar,SKU-2,1,1.80,,7.99,0,0\r\n';
export { dec };
