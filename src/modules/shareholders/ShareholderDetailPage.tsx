import * as React from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { Breadcrumbs, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { dec } from '@/lib/calculations';
import { formatDate, formatMoney, formatPercent } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import { ShareholderModal } from './ShareholdersPage';
import * as api from './api';

const month = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export default function ShareholderDetailPage() {
  const { id = '' } = useParams(); const { can } = useAuth(); const qc = useQueryClient();
  const sh = useQuery({ queryKey: ['shareholder', id], queryFn: () => api.getShareholder(id) });
  const al = useQuery({ queryKey: ['sh-alloc', id], queryFn: () => api.shareholderAllocations(id) });
  const pays = useQuery({ queryKey: ['sh-pay', id], queryFn: () => api.shareholderPayments(id) });
  const [edit, setEdit] = React.useState(false); const [payFor, setPayFor] = React.useState<api.Allocation | null>(null);
  if (sh.error) return <ErrorState message={errorMessage(sh.error)} />;
  const paidBy = (aid: string) => (pays.data ?? []).filter((p) => p.allocation_id === aid).reduce((a, p) => a.plus(p.amount), dec(0));
  const approved = (al.data ?? []).filter((a) => a.approved_amount !== null);
  const totalApproved = approved.reduce((a, x) => a.plus(x.approved_amount ?? 0), dec(0)); const totalPaid = (pays.data ?? []).reduce((a, p) => a.plus(p.amount), dec(0));
  const refresh = () => { for (const k of ['sh-alloc', 'sh-pay']) void qc.invalidateQueries({ queryKey: [k, id] }); };
  return <div className="space-y-5"><Breadcrumbs labels={{ [id]: sh.data?.full_name ?? '…' }} />
    <PageHeader title={sh.data?.full_name ?? '…'} description={[sh.data?.email, sh.data?.phone].filter(Boolean).join(' · ')} actions={<>{sh.data && <Badge tone={sh.data.status === 'active' ? 'success' : 'neutral'}>{sh.data.status}</Badge>}{can('shareholders', 'edit') && <Button variant="outline" onClick={() => setEdit(true)}>Edit</Button>}</>} />
    <div className="grid grid-cols-3 gap-3">{[['Approved to date', totalApproved], ['Paid to date', totalPaid], ['Outstanding', totalApproved.minus(totalPaid)]].map(([l, v]) => <Card key={String(l)} className="p-4"><p className="text-xs text-muted-foreground">{String(l)}</p><p className="tabular mt-1 text-xl font-semibold">{formatMoney(String(v))}</p></Card>)}</div>
    <Card><CardHeader><CardTitle>Allocation history</CardTitle></CardHeader><CardContent className="p-0"><Table><THead><TR><TH>Month</TH><TH>%</TH><TH>Calculated</TH><TH>Approved</TH><TH>Paid</TH><TH>Outstanding</TH><TH>Status</TH><TH /></TR></THead><TBody>
      {(al.data ?? []).map((a) => { const p = paidBy(a.id); const out = dec(a.approved_amount ?? 0).minus(p); return <TR key={a.id}><TD>{month(a.period_month)}</TD><TD>{formatPercent(a.percentage)}</TD><TD className="tabular">{formatMoney(a.calculated_amount)}</TD><TD className="tabular">{a.approved_amount === null ? '—' : formatMoney(a.approved_amount)}</TD><TD className="tabular">{formatMoney(p.toString())}</TD><TD className="tabular">{formatMoney(out.toString())}</TD><TD><Badge tone={a.status === 'paid' ? 'success' : a.status === 'calculated' ? 'neutral' : 'warning'}>{a.status.replace('_', ' ')}</Badge></TD>
        <TD>{can('shareholders', 'create') && ['approved', 'partially_paid'].includes(a.status) && <Button size="sm" variant="outline" onClick={() => setPayFor(a)}>Record payment</Button>}</TD></TR>; })}
      {(al.data ?? []).length === 0 && <TR><TD colSpan={8} className="text-center text-muted-foreground">No allocations yet.</TD></TR>}</TBody></Table></CardContent></Card>
    <Card><CardHeader><CardTitle>Payment history</CardTitle></CardHeader><CardContent className="p-0"><Table><THead><TR><TH>Date</TH><TH>Amount</TH><TH>Method</TH><TH>Reference</TH><TH>Notes</TH></TR></THead><TBody>
      {(pays.data ?? []).map((p) => <TR key={p.id}><TD>{formatDate(p.paid_at)}</TD><TD className="tabular">{formatMoney(p.amount)}</TD><TD>{p.method ?? '—'}</TD><TD>{p.reference ?? '—'}</TD><TD>{p.notes ?? '—'}</TD></TR>)}
      {(pays.data ?? []).length === 0 && <TR><TD colSpan={5} className="text-center text-muted-foreground">No payments recorded.</TD></TR>}</TBody></Table></CardContent></Card>
    {edit && sh.data && <ShareholderModal value={sh.data} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); void qc.invalidateQueries({ queryKey: ['shareholder', id] }); }} />}
    {payFor && <PayModal alloc={payFor} outstanding={dec(payFor.approved_amount ?? 0).minus(paidBy(payFor.id))} onClose={() => setPayFor(null)} onSaved={() => { setPayFor(null); refresh(); }} />}
  </div>;
}

export function PayModal({ alloc, outstanding, onClose, onSaved }: { alloc: { id: string }; outstanding: ReturnType<typeof dec>; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = React.useState(outstanding.toFixed(2)); const [date, setDate] = React.useState(new Date().toISOString().slice(0, 10)); const [method, setMethod] = React.useState(''); const [ref, setRef] = React.useState(''); const [notes, setNotes] = React.useState('');
  const m = useMutation({ mutationFn: () => { const a = dec(amount || 0); if (a.lte(0)) throw new Error('Enter an amount greater than zero'); if (a.gt(outstanding)) throw new Error(`Cannot exceed outstanding ${formatMoney(outstanding.toString())}`); return api.pay(alloc.id, a.toNumber(), date, method, ref, notes); }, onSuccess: onSaved });
  return <Modal open onClose={onClose} title="Record payment" description={`Outstanding: ${formatMoney(outstanding.toString())}`} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Record payment</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Amount (GBP)" htmlFor="p-a"><Input id="p-a" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field><Field label="Date" htmlFor="p-d"><Input id="p-d" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Method" htmlFor="p-m"><Input id="p-m" placeholder="Bank transfer" value={method} onChange={(e) => setMethod(e.target.value)} /></Field><Field label="Reference" htmlFor="p-r"><Input id="p-r" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <Field label="Notes" htmlFor="p-n" className="sm:col-span-2"><Input id="p-n" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>{m.error && <p role="alert" className="mt-3 text-sm text-destructive">{errorMessage(m.error)}</p>}</Modal>;
}
