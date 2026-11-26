import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { buildPdf, buildXlsx, downloadBlob, MIME, reportFileName, type ReportDefinition } from '@/lib/exports';
import { formatDate, formatMoney, formatPercent } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import { PayModal } from '@/modules/shareholders/ShareholderDetailPage';
import * as api from '@/modules/shareholders/api';
import { dec } from '@/lib/calculations';

const thisMonth = () => new Date().toISOString().slice(0, 7);
function toDef(r: api.MonthReview, month: string): ReportDefinition {
  const money = (k: string, v: api.N) => ({ label: k, value: v, type: 'money' as const });
  return { title: 'Monthly Financial Closing', entityLabel: 'All Businesses', periodLabel: month, filters: [{ label: 'Month', value: month }, { label: 'Status', value: r.closure?.status ?? 'open' }], currency: 'GBP', generatedAt: new Date(),
    sections: [{ sheetName: 'Closing', title: `Closing — ${month}`, summary: [{ label: 'Orders', value: r.orders, type: 'int' }, money('Gross sales', r.gross_sales), money('VAT collected', r.vat_collected), money('Net sales revenue', r.net_sales_revenue), money('Product costs', r.product_costs), money('Shipping costs', r.shipping_costs), money('MDR', r.mdr), money('Processing fees', r.processing_fees), money('Refunds', r.refunds),
      money('Order profit', r.order_profit), money('Operating expenses', r.operating_expenses), money('Adjustments', r.adjustments), money('Net distributable profit', r.net_distributable_profit)],
      tables: [{ title: 'Profit allocation', columns: [{ key: 'name', header: 'Party' }, { key: 'percentage', header: '%', type: 'percent' }, { key: 'calculated_amount', header: 'Calculated', type: 'money' }, { key: 'approved_amount', header: 'Approved', type: 'money' }, { key: 'paid', header: 'Paid', type: 'money' }, { key: 'status', header: 'Status' }], rows: r.allocations as unknown as Record<string, unknown>[] },
        { title: 'Adjustments', columns: [{ key: 'reason', header: 'Reason' }, { key: 'amount', header: 'Amount', type: 'money' }, { key: 'after_close', header: 'After close' }], rows: r.adjustment_list.map((a) => ({ ...a, after_close: a.after_close ? 'Yes' : 'No' })) }] }] };
}

export default function ClosingPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const [month, setMonth] = React.useState(thisMonth()); const m1 = `${month}-01`;
  const q = useQuery({ queryKey: ['closing', m1], queryFn: () => api.review(m1) });
  const [adj, setAdj] = React.useState(false); const [closeOpen, setCloseOpen] = React.useState(false); const [payFor, setPayFor] = React.useState<api.MonthAlloc | null>(null); const [msg, setMsg] = React.useState<string | null>(null);
  const done = () => { void qc.invalidateQueries({ queryKey: ['closing', m1] }); void qc.invalidateQueries({ queryKey: ['sh-alloc'] }); };
  const act = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: () => { setMsg(null); done(); }, onError: (e) => setMsg(errorMessage(e)) });
  const r = q.data; const status = r?.closure?.status ?? 'open'; const closed = status === 'closed'; const edit = can('financial_closing', 'edit'); const approve = can('financial_closing', 'approve');
  const hasCalc = (r?.allocations ?? []).some((a) => a.status === 'calculated'); const hasAny = (r?.allocations ?? []).length > 0;
  const allocSum = (r?.allocations ?? []).reduce((a, x) => a.plus(x.calculated_amount), dec(0)); const stale = !!r && hasAny && !closed && !allocSum.minus(r.net_distributable_profit).abs().lte(0.01);
  const exp = async (kind: 'xlsx' | 'pdf') => { if (!r) return; const d = toDef(r, month); const blob = kind === 'xlsx' ? await buildXlsx(d) : await buildPdf(d); downloadBlob(blob, reportFileName('closing', month, kind), kind === 'xlsx' ? MIME.xlsx : MIME.pdf); };
  const row = (l: string, v: api.N | undefined, strong = false, neg = false) => <div className={`flex justify-between py-1.5 text-sm ${strong ? 'border-t border-border font-semibold' : ''}`}><span>{l}</span><span className="tabular">{v === undefined ? '—' : `${neg ? '− ' : ''}${formatMoney(v)}`}</span></div>;
  return <div className="space-y-5">
    <PageHeader title="Financial Closing" description="Review the month, calculate and approve the distribution, then close it. Closed months are locked." actions={<>
      <Input aria-label="Month" type="month" className="w-44" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      {can('financial_closing', 'export') && <><Button variant="outline" onClick={() => void exp('xlsx')}><Download className="mr-1 h-4 w-4" />Excel</Button><Button variant="outline" onClick={() => void exp('pdf')}><Download className="mr-1 h-4 w-4" />PDF</Button></>}</>} />
    {q.error && <ErrorState message={errorMessage(q.error)} />}{msg && <ErrorState message={msg} />}
    {r && <>
      {stale && <div role="alert" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"><b>Allocations are out of date.</b> They add up to {formatMoney(allocSum.toString())} but this month's net distributable profit is now {formatMoney(r!.net_distributable_profit)} (orders, costs or expenses changed after you calculated). Click <b>1. Calculate</b> again before approving.</div>}
      <div className="flex items-center gap-2"><Badge tone={closed ? 'success' : status === 'in_review' ? 'warning' : 'neutral'}>{status.replace('_', ' ')}</Badge>{closed && <span className="text-xs text-muted-foreground">Closed {formatDate(r.closure?.closed_at?.slice(0, 10))}</span>}</div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Month figures ({r.orders} orders)</CardTitle></CardHeader><CardContent>
          {row('Gross sales', r.gross_sales)}{row('VAT collected', r.vat_collected, false, true)}{row('Net sales revenue', r.net_sales_revenue)}{row('Product costs', r.product_costs, false, true)}{row('Shipping costs', r.shipping_costs, false, true)}{row('MDR', r.mdr, false, true)}{row('Processing fees', r.processing_fees, false, true)}{row('Refunds', r.refunds, false, true)}
          {row('Order profit', r.order_profit, true)}{row('Operating expenses', r.operating_expenses, false, true)}{row('Adjustments', r.adjustments, false, true)}{row('Net distributable profit', r.net_distributable_profit, true)}</CardContent></Card>
        <Card><CardHeader><CardTitle>Workflow</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">Net = Order profit − Operating expenses − Adjustments. The reserve is an allocation, not an expense.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={closed || !edit} loading={act.isPending} onClick={() => act.mutate(() => api.calculate(m1))}>1. Calculate</Button>
            <Button disabled={closed || !approve || !hasCalc} onClick={() => act.mutate(() => api.approve(m1))}>2. Approve allocations</Button>
            <Button variant="destructive" disabled={closed || !approve || !hasAny} onClick={() => setCloseOpen(true)}>3. Close month</Button></div>
          {!edit && <p className="text-xs text-muted-foreground">You can view this month but not change it.</p>}
          <div><div className="mb-1 flex items-center justify-between"><p className="font-medium">Adjustments</p>{approve && <Button size="sm" variant="outline" onClick={() => setAdj(true)}>Add adjustment</Button>}</div>
            {r.adjustment_list.length === 0 ? <p className="text-muted-foreground">None.</p> : <ul className="space-y-1">{r.adjustment_list.map((a) => <li key={a.id} className="flex justify-between"><span>{a.reason}{a.after_close && <Badge className="ml-2" tone="warning">{a.carried_to_month ? `carried to ${a.carried_to_month.slice(0, 7)}` : 'post-close → next month'}</Badge>}</span><span className="tabular">{formatMoney(a.amount)}</span></li>)}</ul>}</div></CardContent></Card></div>
      <Card><CardHeader><CardTitle>Profit allocation</CardTitle></CardHeader><CardContent className="p-0">
        <Table><THead><TR><TH>Party</TH><TH>%</TH><TH>Calculated</TH><TH>Approved</TH><TH>Paid</TH><TH>Status</TH><TH /></TR></THead><TBody>
          {r.allocations.map((a) => <TR key={a.id}><TD>{a.name}</TD><TD>{formatPercent(a.percentage)}</TD><TD className="tabular">{formatMoney(a.calculated_amount)}</TD><TD className="tabular">{a.approved_amount === null ? '—' : formatMoney(a.approved_amount)}</TD><TD className="tabular">{formatMoney(a.paid)}</TD><TD><Badge tone={a.status === 'paid' ? 'success' : a.status === 'calculated' ? 'neutral' : 'warning'}>{a.status.replace('_', ' ')}</Badge></TD>
            <TD className="space-x-1">{!closed && approve && ['calculated', 'approved'].includes(a.status) && Number(a.paid) === 0 && <Button size="sm" variant="ghost" onClick={() => act.mutate(() => api.voidAlloc(a.id))}>Void</Button>}
              {can('shareholders', 'create') && a.party_type === 'shareholder' && ['approved', 'partially_paid'].includes(a.status) && <Button size="sm" variant="outline" onClick={() => setPayFor(a)}>Pay</Button>}</TD></TR>)}
          {!hasAny && <TR><TD colSpan={7} className="text-center text-muted-foreground">{dec(r.net_distributable_profit).lte(0) ? 'No distributable profit this month, so no payouts are created.' : 'Not calculated yet.'}</TD></TR>}</TBody></Table></CardContent></Card></>}
    {adj && <AdjModal onClose={() => setAdj(false)} onSave={(amt, why) => act.mutateAsync(() => api.addAdjustment(m1, amt, why)).then(() => setAdj(false))} />}
    <Modal open={closeOpen} onClose={() => setCloseOpen(false)} title={`Close ${month}?`} description="Figures are frozen into a snapshot and edits to this month's orders, expenses and allocations are blocked. Later corrections must be entered as adjustments, which carry into next month."
      footer={<><Button variant="outline" onClick={() => setCloseOpen(false)}>Cancel</Button><Button variant="destructive" onClick={() => act.mutateAsync(() => api.closeMonth(m1, '')).then(() => setCloseOpen(false))}>Close month</Button></>}><span /></Modal>
    {payFor && <PayModal alloc={payFor} outstanding={dec(payFor.approved_amount ?? 0).minus(payFor.paid)} onClose={() => setPayFor(null)} onSaved={() => { setPayFor(null); done(); }} />}
  </div>;
}
function AdjModal({ onClose, onSave }: { onClose: () => void; onSave: (a: number, r: string) => Promise<unknown> }) {
  const [a, setA] = React.useState(''); const [why, setWhy] = React.useState(''); const [err, setErr] = React.useState<string | null>(null);
  return <Modal open onClose={onClose} title="Add adjustment" description="Positive amounts reduce distributable profit (cost); negative amounts increase it." footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => { if (!why.trim() || !Number(a)) return setErr('Amount and reason are required'); onSave(Number(a), why).catch((e) => setErr(errorMessage(e))); }}>Save</Button></>}>
    <div className="space-y-3"><Field label="Amount (GBP)" htmlFor="a-a"><Input id="a-a" inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} /></Field><Field label="Reason" htmlFor="a-r"><Input id="a-r" value={why} onChange={(e) => setWhy(e.target.value)} /></Field>{err && <p role="alert" className="text-sm text-destructive">{err}</p>}</div></Modal>;
}
