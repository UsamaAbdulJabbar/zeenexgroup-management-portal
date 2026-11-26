import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { formatDate, formatMoney, formatPercent } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { Profit, StatusBadge } from './components';

export default function OrderDetailPage() {
  const { id } = useParams(); const nav = useNavigate(); const qc = useQueryClient(); const { can } = useAuth();
  const q = useQuery({ queryKey: ['order', id], queryFn: () => api.getOrder(id!) });
  const [refundOpen, setRefundOpen] = React.useState(false); const [delOpen, setDelOpen] = React.useState(false);
  const [rf, setRf] = React.useState({ amount: '', type: 'refund', date: new Date().toISOString().slice(0, 10), reason: '' });
  const [err, setErr] = React.useState<string | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['order', id] }); void qc.invalidateQueries({ queryKey: ['orders'] }); };
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: () => { setErr(null); refresh(); }, onError: (e) => setErr(errorMessage(e)) });

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} />;
  const o = q.data; if (!o) return <ErrorState message="Order not found or you do not have access." />;
  const c = o.selling_currency; const sc = o.supplier_currency;
  const row = (l: string, v: React.ReactNode, strong = false) => <div className={`flex justify-between gap-4 py-1.5 text-sm ${strong ? 'border-t border-border pt-2 font-semibold' : ''}`}><span className="text-muted-foreground">{l}</span><span className="tabular text-right">{v}</span></div>;
  return (
    <div className="space-y-5">
      <PageHeader title={`Order ${o.order_number}`} description={`${o.entity?.name ?? ''} · ${formatDate(o.order_date)} · ${o.platform ?? ''} · source: ${o.order_source}${o.is_archived ? ' · ARCHIVED' : ''}`}
        actions={<>
          {can('sales', 'edit') && <><Link to={`/sales/${o.id}/edit`}><Button variant="outline"><Pencil className="h-4 w-4" />Edit</Button></Link>
            <Button variant="outline" onClick={() => setRefundOpen(true)}><RotateCcw className="h-4 w-4" />Record refund</Button>
            <Button variant="outline" onClick={() => act.mutate(() => api.setArchived(o.id, !o.is_archived))}><Archive className="h-4 w-4" />{o.is_archived ? 'Unarchive' : 'Archive'}</Button></>}
          {can('sales', 'delete') && <Button variant="destructive" onClick={() => setDelOpen(true)}><Trash2 className="h-4 w-4" />Delete</Button>}</>} />
      {err && <ErrorState message={err} />}
      <div className="flex flex-wrap gap-2"><StatusBadge value={o.order_status} /><StatusBadge value={o.payment_status} /><StatusBadge value={o.fulfilment_status} /><span className="text-xs text-muted-foreground">Supplier payment: {o.supplier_payment_status}</span></div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Financial breakdown</CardTitle></CardHeader><CardContent>
          {row('Product subtotal', formatMoney(o.product_subtotal, c))}{row('Discounts', `− ${formatMoney(o.discount_total, c)}`)}{row('Customer shipping', formatMoney(o.customer_shipping, c))}
          {row('Gross sales (incl. VAT)', formatMoney(o.gross_sales, c))}{row('VAT collected (not revenue)', `− ${formatMoney(o.vat_collected, c)}`)}{row('Refunds', formatMoney(o.refund_amount, c))}
          {row('Net sales revenue', formatMoney(o.net_sales_revenue, c), true)}
          {row(`Supplier product cost (${sc} ${Number(o.supplier_product_cost_src).toFixed(2)})`, `− ${formatMoney(o.supplier_product_cost, c)}`)}{row(`Supplier shipping (${sc} ${Number(o.supplier_shipping_cost_src).toFixed(2)})`, `− ${formatMoney(o.supplier_shipping_cost, c)}`)}
          {row(`MDR (${formatPercent(o.mdr_percentage)})`, `− ${formatMoney(o.mdr_amount, c)}`)}{row('Fixed fee', `− ${formatMoney(o.fixed_fee, c)}`)}{row('Other payment fees', `− ${formatMoney(o.other_payment_fees, c)}`)}{row('Other order costs', `− ${formatMoney(o.other_order_costs, c)}`)}
          {row('Order profit', <Profit value={o.order_profit} currency={c} />, true)}{row('Profit margin', formatPercent(o.profit_margin))}{Number(o.loss_amount) > 0 && row('Loss amount', formatMoney(o.loss_amount, c))}
        </CardContent></Card>
        <div className="space-y-5">
          <Card><CardHeader><CardTitle>Saved with this order</CardTitle></CardHeader><CardContent className="text-sm">
            {row('Exchange rate', `${o.exchange_rate} (${sc} → ${c})`)}{row('Rate source', `${o.exchange_rate_source}${o.conversion_date ? ` · ${formatDate(o.conversion_date)}` : ''}`)}
            {row('MDR / base', `${formatPercent(o.mdr_percentage)} · ${o.mdr_base.replace(/_/g, ' ')}`)}{row('VAT', `${formatPercent(o.vat_rate)} · ${o.tax_treatment}`)}{row('Supplier shipping method', o.supplier_shipping_method.replace('_', ' '))}
            {row('Supplier', o.supplier_name ?? '—')}{row('Supplier order ref', o.supplier_order_ref ?? '—')}{row('Customer', o.customer_name ?? '—')}{o.notes && row('Notes', o.notes)}
            <p className="mt-2 text-xs text-muted-foreground">These values are a snapshot. Changing business settings later does not change this order.</p></CardContent></Card>
          <Card><CardHeader><CardTitle>Refunds & chargebacks</CardTitle></CardHeader><CardContent>
            {!o.refunds.length ? <p className="text-sm text-muted-foreground">None recorded.</p> : <Table><THead><tr><TH>Date</TH><TH>Type</TH><TH className="text-right">Amount</TH><TH>Reason</TH><TH /></tr></THead><TBody>{o.refunds.map((r) => (
              <TR key={r.id}><TD>{formatDate(r.refund_date)}</TD><TD>{r.refund_type}</TD><TD className="tabular text-right">{formatMoney(r.amount, c)}</TD><TD>{r.reason ?? ''}</TD><TD>{can('sales', 'edit') && <Button size="sm" variant="ghost" aria-label="Remove refund" onClick={() => act.mutate(() => api.deleteRefund(r.id))}><Trash2 className="h-4 w-4" /></Button>}</TD></TR>))}</TBody></Table>}</CardContent></Card>
        </div>
      </div>
      <Card><CardHeader><CardTitle>Items</CardTitle></CardHeader><Table><THead><tr><TH>Product</TH><TH>SKU</TH><TH className="text-right">Qty</TH><TH className="text-right">Price</TH><TH className="text-right">Discount</TH><TH className="text-right">Line net</TH><TH className="text-right">Supplier cost ({sc})</TH><TH className="text-right">Supplier cost ({c})</TH></tr></THead>
        <TBody>{o.items.map((i) => <TR key={i.id}><TD>{i.product_name}</TD><TD>{i.sku ?? ''}</TD><TD className="tabular text-right">{i.quantity}</TD><TD className="tabular text-right">{formatMoney(i.unit_price, c)}</TD><TD className="tabular text-right">{formatMoney(i.discount, c)}</TD><TD className="tabular text-right">{formatMoney(i.line_net, c)}</TD><TD className="tabular text-right">{formatMoney(Number(i.supplier_unit_cost) * i.quantity, sc)}</TD><TD className="tabular text-right">{formatMoney(i.supplier_cost, c)}</TD></TR>)}</TBody></Table></Card>
      <Modal open={refundOpen} onClose={() => setRefundOpen(false)} title="Record refund" description="The amount is the gross amount returned to the customer. Totals are recalculated automatically."
        footer={<><Button variant="outline" onClick={() => setRefundOpen(false)}>Cancel</Button><Button loading={act.isPending} onClick={() => act.mutate(async () => { await api.recordRefund(o.id, rf.amount, rf.type, rf.date, rf.reason); setRefundOpen(false); setRf({ ...rf, amount: '', reason: '' }); })}>Save refund</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Amount (${c})`} htmlFor="rf-a" required><Input id="rf-a" inputMode="decimal" value={rf.amount} onChange={(e) => setRf({ ...rf, amount: e.target.value })} /></Field>
          <Field label="Type" htmlFor="rf-t"><Select id="rf-t" value={rf.type} onChange={(e) => setRf({ ...rf, type: e.target.value })}><option value="refund">Refund</option><option value="chargeback">Chargeback</option></Select></Field>
          <Field label="Date" htmlFor="rf-d"><Input id="rf-d" type="date" value={rf.date} onChange={(e) => setRf({ ...rf, date: e.target.value })} /></Field>
          <Field label="Reason" htmlFor="rf-r"><Input id="rf-r" value={rf.reason} onChange={(e) => setRf({ ...rf, reason: e.target.value })} /></Field></div>
      </Modal>
      <ConfirmDialog open={delOpen} title="Delete this order?" description="The order is removed from all lists and reports (kept in the database for audit). This cannot be undone from the app." confirmLabel="Delete" destructive loading={act.isPending}
        onCancel={() => setDelOpen(false)} onConfirm={() => act.mutate(async () => { await api.deleteOrder(o.id); nav('/sales'); })} />
    </div>
  );
}
