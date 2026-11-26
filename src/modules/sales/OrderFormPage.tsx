import * as React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { calculateOrder, dec, type MdrBase, type OrderResult, type TaxTreatment } from '@/lib/calculations';
import { formatMoney, formatPercent } from '@/lib/formatting/money';
import { useEntities } from '@/modules/business-entities/hooks';
import * as api from './api';
import { Profit } from './components';

interface Line { product_name: string; sku: string; quantity: string; unit_price: string; discount: string; supplier_unit_cost: string; supplier_shipping_per_item: string }
const blank = (): Line => ({ product_name: '', sku: '', quantity: '1', unit_price: '', discount: '0', supplier_unit_cost: '', supplier_shipping_per_item: '0' });
const isNum = (v: string) => /^\d*\.?\d+$|^\d+\.?$/.test(v.trim());
const num = (v: string) => (isNum(v) ? v.trim() : '0');
const today = () => new Date().toISOString().slice(0, 10);

export default function OrderFormPage() {
  const { id } = useParams(); const editing = !!id; const nav = useNavigate(); const qc = useQueryClient();
  const entities = useEntities();
  const existing = useQuery({ queryKey: ['order', id], queryFn: () => api.getOrder(id!), enabled: editing });
  const [s, setS] = React.useState({ entity_id: '', order_number: '', order_date: today(), customer_name: '', customer_email: '', notes: '', order_status: 'pending', payment_status: 'pending', fulfilment_status: 'unfulfilled',
    supplier_payment_status: 'unpaid', supplier_order_ref: '', supplier_shipping_method: 'per_order' as 'per_order' | 'per_item', supplier_shipping_cost_src: '0', customer_shipping: '0', order_discount: '0',
    other_payment_fees: '0', other_order_costs: '0', rate: '', rate_source: 'manual', rate_date: '' });
  const [items, setItems] = React.useState<Line[]>([blank()]);
  const [override, setOverride] = React.useState(false);
  const [ov, setOv] = React.useState({ mdr_percentage: '', fixed_fee: '' });
  const [snap, setSnap] = React.useState<{ mdr: string; fee: string; base: MdrBase; vat: string; treatment: TaxTreatment; refund: string; supplierCur: string; sellCur: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [rateNote, setRateNote] = React.useState<{ tone: 'info' | 'warn'; text: string } | null>(null);
  const set = (p: Partial<typeof s>) => setS((x) => ({ ...x, ...p }));
  const entity = entities.data?.find((e) => e.id === s.entity_id);

  // Load existing order (edit): saved snapshot is shown and kept unless the user overrides.
  React.useEffect(() => {
    const o = existing.data; if (!o) return;
    setS({ entity_id: o.entity_id, order_number: o.order_number, order_date: o.order_date, customer_name: o.customer_name ?? '', customer_email: o.customer_email ?? '', notes: o.notes ?? '', order_status: o.order_status,
      payment_status: o.payment_status, fulfilment_status: o.fulfilment_status, supplier_payment_status: o.supplier_payment_status, supplier_order_ref: o.supplier_order_ref ?? '', supplier_shipping_method: o.supplier_shipping_method,
      supplier_shipping_cost_src: String(o.supplier_shipping_cost_src), customer_shipping: String(o.customer_shipping), order_discount: String(o.order_discount), other_payment_fees: String(o.other_payment_fees),
      other_order_costs: String(o.other_order_costs), rate: String(o.exchange_rate), rate_source: o.exchange_rate_source, rate_date: o.conversion_date ?? '' });
    setItems(o.items.map((i) => ({ product_name: i.product_name, sku: i.sku ?? '', quantity: String(i.quantity), unit_price: String(i.unit_price), discount: String(i.discount), supplier_unit_cost: String(i.supplier_unit_cost), supplier_shipping_per_item: String(i.supplier_shipping_per_item) })));
    setSnap({ mdr: String(o.mdr_percentage), fee: String(o.fixed_fee), base: o.mdr_base as MdrBase, vat: String(o.vat_rate), treatment: o.tax_treatment, refund: o.refunds.reduce((a, r) => a.plus(dec(r.amount)), dec(0)).toString(), supplierCur: o.supplier_currency, sellCur: o.selling_currency });
    setRateNote({ tone: 'info', text: `Saved rate for this order (${o.exchange_rate_source}). Changing it marks the rate as manual.` });
  }, [existing.data]);

  // New order: take the business' CURRENT settings and the latest stored exchange rate.
  React.useEffect(() => {
    if (editing || !entity) return;
    const supplierCur = entity.supplier_currency ?? 'USD'; const sellCur = entity.selling_currency ?? 'GBP';
    setSnap({ mdr: String(entity.mdr_percentage ?? 0), fee: String(entity.fixed_fee ?? 0), base: (entity.calculation_base ?? 'tax_inclusive_total') as MdrBase, vat: String(entity.vat_percentage ?? 0), treatment: entity.tax_treatment ?? 'inclusive', refund: '0', supplierCur, sellCur });
    void api.latestRate(supplierCur, sellCur).then((r) => {
      if (r) { setS((x) => ({ ...x, rate: r.rate, rate_source: r.source, rate_date: r.rate_date ?? '' })); setRateNote({ tone: r.is_manual ? 'warn' : 'info', text: `${supplierCur} → ${sellCur}: ${r.rate} (${r.source}${r.rate_date ? `, ${r.rate_date}` : ''}). You can override it for this order.` }); }
      else { setS((x) => ({ ...x, rate: '', rate_source: 'manual' })); setRateNote({ tone: 'warn', text: `No ${supplierCur} → ${sellCur} rate is stored yet. Enter the rate manually (or add one in Currency Management).` }); }
    }).catch(() => setRateNote({ tone: 'warn', text: 'Could not load exchange rates. Enter the rate manually.' }));
  }, [entity, editing]);

  const preview = React.useMemo<{ r?: OrderResult; err?: string }>(() => {
    if (!snap) return {};
    if (!isNum(s.rate) || dec(s.rate).lte(0)) return { err: 'Enter an exchange rate greater than zero.' };
    if (items.some((i) => !isNum(i.unit_price) || !isNum(i.supplier_unit_cost) || !/^[1-9]\d*$/.test(i.quantity))) return { err: 'Complete every item: quantity (whole number), selling price and supplier cost.' };
    try {
      return { r: calculateOrder({
        items: items.map((i) => ({ quantity: Number(i.quantity), unitPrice: num(i.unit_price), lineDiscount: num(i.discount), unitSupplierCost: num(i.supplier_unit_cost), supplierShippingPerItem: num(i.supplier_shipping_per_item) })),
        orderDiscount: num(s.order_discount), customerShipping: num(s.customer_shipping), supplierShippingMethod: s.supplier_shipping_method, supplierShippingCost: num(s.supplier_shipping_cost_src),
        exchangeRate: s.rate, vatRate: snap.vat, taxTreatment: snap.treatment, mdrPercentage: override && isNum(ov.mdr_percentage) ? ov.mdr_percentage : snap.mdr, mdrBase: snap.base,
        fixedFee: override && isNum(ov.fixed_fee) ? ov.fixed_fee : snap.fee, otherPaymentFees: num(s.other_payment_fees), otherOrderCosts: num(s.other_order_costs), refundAmount: snap.refund }) };
    } catch (e) { return { err: (e as Error).message }; }
  }, [s, items, snap, override, ov]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    if (!s.entity_id) return setError('Select a business.'); if (!s.order_number.trim()) return setError('Order number is required.');
    if (!preview.r) return setError(preview.err ?? 'Check the order details.');
    const order: Record<string, unknown> = { ...(editing ? {} : { entity_id: s.entity_id }), order_number: s.order_number.trim(), order_date: s.order_date, customer_name: s.customer_name || undefined, customer_email: s.customer_email || undefined,
      notes: s.notes || undefined, order_status: s.order_status, payment_status: s.payment_status, fulfilment_status: s.fulfilment_status, supplier_payment_status: s.supplier_payment_status, supplier_order_ref: s.supplier_order_ref || undefined,
      exchange_rate: s.rate, exchange_rate_source: s.rate_source, conversion_date: s.rate_date || undefined, supplier_shipping_method: s.supplier_shipping_method, supplier_shipping_cost_src: num(s.supplier_shipping_cost_src),
      customer_shipping: num(s.customer_shipping), order_discount: num(s.order_discount), other_payment_fees: num(s.other_payment_fees), other_order_costs: num(s.other_order_costs) };
    if (override) { order.mdr_percentage = ov.mdr_percentage || snap?.mdr; order.fixed_fee = ov.fixed_fee || snap?.fee; }
    setSaving(true);
    try {
      const oid = await api.saveOrder(id ?? null, order, items.map((i) => ({ product_name: i.product_name.trim() || 'Item', sku: i.sku || undefined, quantity: Number(i.quantity), unit_price: num(i.unit_price), discount: num(i.discount), supplier_unit_cost: num(i.supplier_unit_cost), supplier_shipping_per_item: num(i.supplier_shipping_per_item) })));
      await qc.invalidateQueries({ queryKey: ['orders'] }); await qc.invalidateQueries({ queryKey: ['order', id] });
      nav(`/sales/${oid}`);
    } catch (err) { setError(api.friendlyOrderError(err)); } finally { setSaving(false); }
  };

  if (editing && existing.isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading order…</p>;
  if (editing && !existing.data) return <ErrorState message="Order not found or you do not have access." />;
  const r = preview.r; const sell = snap?.sellCur ?? 'GBP'; const sup = snap?.supplierCur ?? 'USD';
  const row = (l: string, v: React.ReactNode, strong = false) => <div className={`flex justify-between gap-4 py-1 ${strong ? 'border-t border-border pt-2 font-semibold' : ''}`}><span className="text-muted-foreground">{l}</span><span className="tabular">{v}</span></div>;
  const setItem = (i: number, p: Partial<Line>) => setItems((a) => a.map((x, k) => (k === i ? { ...x, ...p } : x)));

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5">
      <PageHeader title={editing ? `Edit order ${existing.data?.order_number}` : 'Add order'} description="Totals are recalculated and saved by the database when you save. The panel on the right is a live preview." />
      {error && <ErrorState message={error} />}
      <div className="grid gap-5 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-5">
          <Card><CardHeader><CardTitle>Order</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Business" htmlFor="o-ent" required><Select id="o-ent" disabled={editing} value={s.entity_id} onChange={(e) => set({ entity_id: e.target.value })}><option value="">Select…</option>{(entities.data ?? []).filter((e) => e.status === 'active' || e.id === s.entity_id).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
            <Field label="Order number" htmlFor="o-no" required><Input id="o-no" value={s.order_number} onChange={(e) => set({ order_number: e.target.value })} /></Field>
            <Field label="Order date" htmlFor="o-date" required><Input id="o-date" type="date" value={s.order_date} onChange={(e) => set({ order_date: e.target.value })} /></Field>
            <Field label="Customer name" htmlFor="o-cn"><Input id="o-cn" value={s.customer_name} onChange={(e) => set({ customer_name: e.target.value })} /></Field>
            <Field label="Customer email" htmlFor="o-ce"><Input id="o-ce" type="email" value={s.customer_email} onChange={(e) => set({ customer_email: e.target.value })} /></Field>
            <Field label="Platform" htmlFor="o-pl"><Input id="o-pl" readOnly value={entity?.platform ?? existing.data?.platform ?? ''} /></Field>
            <Field label="Order status" htmlFor="o-st"><Select id="o-st" value={s.order_status} onChange={(e) => set({ order_status: e.target.value })}>{api.ORDER_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select></Field>
            <Field label="Payment status" htmlFor="o-ps"><Select id="o-ps" value={s.payment_status} onChange={(e) => set({ payment_status: e.target.value })}>{api.PAYMENT_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select></Field>
            <Field label="Fulfilment status" htmlFor="o-fs"><Select id="o-fs" value={s.fulfilment_status} onChange={(e) => set({ fulfilment_status: e.target.value })}>{api.FULFILMENT_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select></Field>
          </CardContent></Card>

          <Card><CardHeader className="flex-row items-center justify-between"><CardTitle>Items</CardTitle><Button type="button" size="sm" variant="outline" onClick={() => setItems((a) => [...a, blank()])}><Plus className="h-4 w-4" />Add item</Button></CardHeader>
            <CardContent className="space-y-4">{items.map((it, i) => (
              <div key={i} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-6">
                <Field label="Product" htmlFor={`i${i}n`} className="sm:col-span-3"><Input id={`i${i}n`} value={it.product_name} onChange={(e) => setItem(i, { product_name: e.target.value })} /></Field>
                <Field label="SKU" htmlFor={`i${i}s`} className="sm:col-span-2"><Input id={`i${i}s`} value={it.sku} onChange={(e) => setItem(i, { sku: e.target.value })} /></Field>
                <div className="flex items-end justify-end">{items.length > 1 && <Button type="button" variant="ghost" size="icon" aria-label="Remove item" onClick={() => setItems((a) => a.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>}</div>
                <Field label="Quantity" htmlFor={`i${i}q`} required><Input id={`i${i}q`} inputMode="numeric" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} /></Field>
                <Field label={`Selling price / item (${sell})`} htmlFor={`i${i}p`} required className="sm:col-span-2"><Input id={`i${i}p`} inputMode="decimal" value={it.unit_price} onChange={(e) => setItem(i, { unit_price: e.target.value })} /></Field>
                <Field label={`Line discount (${sell})`} htmlFor={`i${i}d`}><Input id={`i${i}d`} inputMode="decimal" value={it.discount} onChange={(e) => setItem(i, { discount: e.target.value })} /></Field>
                <Field label={`Supplier cost / item (${sup})`} htmlFor={`i${i}c`} required className="sm:col-span-2"><Input id={`i${i}c`} inputMode="decimal" value={it.supplier_unit_cost} onChange={(e) => setItem(i, { supplier_unit_cost: e.target.value })} /></Field>
                {s.supplier_shipping_method === 'per_item' && <Field label={`Supplier shipping / item (${sup})`} htmlFor={`i${i}h`}><Input id={`i${i}h`} inputMode="decimal" value={it.supplier_shipping_per_item} onChange={(e) => setItem(i, { supplier_shipping_per_item: e.target.value })} /></Field>}
              </div>))}</CardContent></Card>

          <Card><CardHeader><CardTitle>Shipping, discount, supplier & currency</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={`Customer shipping charge (${sell})`} htmlFor="o-cs"><Input id="o-cs" inputMode="decimal" value={s.customer_shipping} onChange={(e) => set({ customer_shipping: e.target.value })} /></Field>
            <Field label={`Order-level discount (${sell})`} htmlFor="o-od" hint="Shared across items in proportion to their value."><Input id="o-od" inputMode="decimal" value={s.order_discount} onChange={(e) => set({ order_discount: e.target.value })} /></Field>
            <Field label="Supplier shipping method" htmlFor="o-sm"><Select id="o-sm" value={s.supplier_shipping_method} onChange={(e) => set({ supplier_shipping_method: e.target.value as 'per_order' | 'per_item' })}><option value="per_order">One charge for the whole order</option><option value="per_item">Charged per item</option></Select></Field>
            {s.supplier_shipping_method === 'per_order' && <Field label={`Supplier shipping (${sup})`} htmlFor="o-ss"><Input id="o-ss" inputMode="decimal" value={s.supplier_shipping_cost_src} onChange={(e) => set({ supplier_shipping_cost_src: e.target.value })} /></Field>}
            <Field label="Supplier order reference" htmlFor="o-sr"><Input id="o-sr" value={s.supplier_order_ref} onChange={(e) => set({ supplier_order_ref: e.target.value })} /></Field>
            <Field label="Supplier payment" htmlFor="o-sp"><Select id="o-sp" value={s.supplier_payment_status} onChange={(e) => set({ supplier_payment_status: e.target.value })}>{api.SUPPLIER_PAYMENT_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select></Field>
            <Field label={`Exchange rate (${sup} → ${sell})`} htmlFor="o-rate" required><Input id="o-rate" inputMode="decimal" value={s.rate} onChange={(e) => set({ rate: e.target.value, rate_source: 'manual', rate_date: today() })} /></Field>
            <Field label={`Other payment fees (${sell})`} htmlFor="o-opf"><Input id="o-opf" inputMode="decimal" value={s.other_payment_fees} onChange={(e) => set({ other_payment_fees: e.target.value })} /></Field>
            <Field label={`Other order costs (${sell})`} htmlFor="o-ooc"><Input id="o-ooc" inputMode="decimal" value={s.other_order_costs} onChange={(e) => set({ other_order_costs: e.target.value })} /></Field>
            {rateNote && <p className={`flex items-start gap-2 text-xs sm:col-span-2 lg:col-span-3 ${rateNote.tone === 'warn' ? 'text-warning' : 'text-muted-foreground'}`}>{rateNote.tone === 'warn' && <AlertTriangle className="h-4 w-4 shrink-0" />}{rateNote.text}{s.rate_source === 'manual' && s.rate && ' This order will use a MANUAL rate.'}</p>}
            <div className="space-y-2 sm:col-span-2 lg:col-span-3">
              <p className="text-xs text-muted-foreground">Payment settings used: MDR {formatPercent(snap?.mdr)} on {snap?.base.replace(/_/g, ' ')}, fixed fee {formatMoney(snap?.fee, sell)}, VAT {formatPercent(snap?.vat)} ({snap?.treatment}). {editing ? 'These were saved with the order and are not changed by later settings updates.' : 'Taken from the business settings and saved with the order.'}</p>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={override} onChange={(e) => { setOverride(e.target.checked); setOv({ mdr_percentage: snap?.mdr ?? '', fixed_fee: snap?.fee ?? '' }); }} />Override MDR / fixed fee for this order only</label>
              {override && <div className="grid gap-3 sm:grid-cols-2"><Field label="MDR %" htmlFor="o-mdr"><Input id="o-mdr" inputMode="decimal" value={ov.mdr_percentage} onChange={(e) => setOv({ ...ov, mdr_percentage: e.target.value })} /></Field><Field label={`Fixed fee (${sell})`} htmlFor="o-ff"><Input id="o-ff" inputMode="decimal" value={ov.fixed_fee} onChange={(e) => setOv({ ...ov, fixed_fee: e.target.value })} /></Field></div>}
            </div>
            <Field label="Notes" htmlFor="o-notes" className="sm:col-span-2 lg:col-span-3"><Textarea id="o-notes" value={s.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          </CardContent></Card>
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start"><Card><CardHeader><CardTitle>Live profit preview</CardTitle></CardHeader><CardContent className="text-sm">
          {!snap ? <p className="text-muted-foreground">Select a business to start.</p> : preview.err ? <p className="text-warning">{preview.err}</p> : r && <>
            {row('Product subtotal', formatMoney(r.productSubtotal.toString(), sell))}{row('Discounts', `− ${formatMoney(r.discountTotal.toString(), sell)}`)}{row('Customer shipping', formatMoney(r.customerShipping.toString(), sell))}
            {row('Gross sales (incl. VAT)', formatMoney(r.grossSales.toString(), sell))}{row('VAT collected (not revenue)', `− ${formatMoney(r.vatCollected.toString(), sell)}`)}
            {r.refundAmount.gt(0) && row('Refunds (ex-VAT)', `− ${formatMoney(r.refundAmount.minus(r.refundedVat).toString(), sell)}`)}
            {row('Net sales revenue', formatMoney(r.netSalesRevenue.toString(), sell), true)}
            {row(`Supplier product cost (${sup} ${r.supplierProductCostSrc.toFixed(2)})`, `− ${formatMoney(r.supplierProductCost.toString(), sell)}`)}{row(`Supplier shipping (${sup} ${r.supplierShippingCostSrc.toFixed(2)})`, `− ${formatMoney(r.supplierShippingCost.toString(), sell)}`)}
            {row('MDR', `− ${formatMoney(r.mdrAmount.toString(), sell)}`)}{row('Fixed + other fees', `− ${formatMoney(r.fixedFee.plus(r.otherPaymentFees).toString(), sell)}`)}{row('Other order costs', `− ${formatMoney(r.otherOrderCosts.toString(), sell)}`)}
            {row('Order profit', <Profit value={r.orderProfit.toString()} currency={sell} />, true)}{row('Margin', formatPercent(r.profitMargin.toString()))}
            {r.warnings.map((w) => <p key={w} className="mt-2 text-xs text-warning">{w}</p>)}</>}
          <Button type="submit" className="mt-4 w-full" loading={saving} disabled={!r}>{editing ? 'Save changes' : 'Save order'}</Button>
          <Button type="button" variant="ghost" className="mt-1 w-full" onClick={() => nav(-1)}>Cancel</Button>
        </CardContent></Card></aside>
      </div>
    </form>
  );
}
