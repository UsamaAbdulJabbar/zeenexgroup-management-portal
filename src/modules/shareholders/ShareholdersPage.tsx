import * as React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { dec } from '@/lib/calculations';
import { formatDate, formatPercent } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';

export default function ShareholdersPage() {
  const { can } = useAuth(); const qc = useQueryClient();
  const sh = useQuery({ queryKey: ['shareholders'], queryFn: api.listShareholders });
  const rules = useQuery({ queryKey: ['alloc-rules'], queryFn: api.listRules });
  const [edit, setEdit] = React.useState<api.Shareholder | 'new' | null>(null); const [rulesOpen, setRulesOpen] = React.useState(false);
  const canEdit = can('shareholders', 'edit'); const canCreate = can('shareholders', 'create');
  const current = React.useMemo(() => { const today = new Date().toISOString().slice(0, 10); return (rules.data ?? []).filter((r) => r.is_active && r.effective_from <= today && (!r.effective_to || r.effective_to >= today)); }, [rules.data]);
  const nameOf = (id: string | null) => (id ? sh.data?.find((s) => s.id === id)?.full_name ?? 'Shareholder' : 'Business reserve');
  const total = current.reduce((a, r) => a.plus(r.percentage), dec(0));
  return <div className="space-y-5">
    <PageHeader title="Shareholders" description="People who receive a share of monthly distributable profit, and the allocation rules applied at month end."
      actions={<><Link to="/shareholders/closing"><Button variant="outline">Financial closing</Button></Link>{canCreate && <Button onClick={() => setEdit('new')}><Plus className="mr-1 h-4 w-4" />Add shareholder</Button>}</>} />
    {sh.error && <ErrorState message={errorMessage(sh.error)} />}
    <Card><CardContent className="p-0">{(sh.data ?? []).length === 0 && !sh.isLoading ? <EmptyState title="No shareholders yet" description="Add shareholders, then set the allocation rules." /> :
      <Table><THead><TR><TH>Name</TH><TH>Email</TH><TH>Phone</TH><TH>Joined</TH><TH>Status</TH></TR></THead><TBody>
        {(sh.data ?? []).map((s) => <TR key={s.id}><TD><Link className="font-medium text-primary hover:underline" to={`/shareholders/${s.id}`}>{s.full_name}</Link></TD><TD>{s.email ?? '—'}</TD><TD>{s.phone ?? '—'}</TD><TD>{formatDate(s.joining_date)}</TD><TD><Badge tone={s.status === 'active' ? 'success' : 'neutral'}>{s.status}</Badge></TD></TR>)}
      </TBody></Table>}</CardContent></Card>
    <Card><CardHeader className="flex-row items-center justify-between"><CardTitle>Current allocation rules</CardTitle>{canEdit && <Button variant="outline" size="sm" onClick={() => setRulesOpen(true)}>Edit rules</Button>}</CardHeader>
      <CardContent>{current.length === 0 ? <p className="text-sm text-muted-foreground">No rules set. Distribution cannot be calculated until rules total 100%.</p> :
        <ul className="space-y-1 text-sm">{current.map((r) => <li key={r.id} className="flex justify-between"><span>{nameOf(r.shareholder_id)}</span><span className="tabular font-medium">{formatPercent(r.percentage)}</span></li>)}
          <li className="flex justify-between border-t border-border pt-1 font-semibold"><span>Total</span><span className="tabular">{formatPercent(total.toString())}</span></li></ul>}
        <p className="mt-2 text-xs text-muted-foreground">Changing rules applies from the date you choose and never alters closed months.</p></CardContent></Card>
    {edit && <ShareholderModal value={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['shareholders'] }); }} />}
    {rulesOpen && <RulesModal shareholders={(sh.data ?? []).filter((s) => s.status === 'active')} initial={current} onClose={() => setRulesOpen(false)} onSaved={() => { setRulesOpen(false); void qc.invalidateQueries({ queryKey: ['alloc-rules'] }); }} />}
  </div>;
}

export function ShareholderModal({ value, onClose, onSaved }: { value: api.Shareholder | null; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = React.useState({ full_name: value?.full_name ?? '', email: value?.email ?? '', phone: value?.phone ?? '', whatsapp: value?.whatsapp ?? '', joining_date: value?.joining_date ?? '', status: value?.status ?? 'active', notes: value?.notes ?? '' });
  const m = useMutation({ mutationFn: () => { if (!v.full_name.trim()) throw new Error('Full name is required'); if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) throw new Error('Enter a valid email');
    return api.saveShareholder(value?.id ?? null, { ...v, email: v.email || null, phone: v.phone || null, whatsapp: v.whatsapp || null, joining_date: v.joining_date || null, notes: v.notes || null, status: v.status as 'active' | 'inactive' }); }, onSuccess: onSaved });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return <Modal open onClose={onClose} title={value ? 'Edit shareholder' : 'Add shareholder'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Full name" htmlFor="sh-n" required className="sm:col-span-2"><Input id="sh-n" value={v.full_name} onChange={set('full_name')} /></Field>
      <Field label="Email" htmlFor="sh-e"><Input id="sh-e" type="email" value={v.email} onChange={set('email')} /></Field>
      <Field label="Phone" htmlFor="sh-p"><Input id="sh-p" value={v.phone} onChange={set('phone')} /></Field>
      <Field label="WhatsApp" htmlFor="sh-w"><Input id="sh-w" value={v.whatsapp} onChange={set('whatsapp')} /></Field>
      <Field label="Joining date" htmlFor="sh-j"><Input id="sh-j" type="date" value={v.joining_date} onChange={set('joining_date')} /></Field>
      <Field label="Status" htmlFor="sh-s" hint="Inactive shareholders cannot be added to new rules; history is kept."><Select id="sh-s" value={v.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>
      <Field label="Notes" htmlFor="sh-no" className="sm:col-span-2"><Textarea id="sh-no" value={v.notes} onChange={set('notes')} /></Field>
    </div>{m.error && <p role="alert" className="mt-3 text-sm text-destructive">{errorMessage(m.error)}</p>}</Modal>;
}

function RulesModal({ shareholders, initial, onClose, onSaved }: { shareholders: api.Shareholder[]; initial: api.Rule[]; onClose: () => void; onSaved: () => void }) {
  const [from, setFrom] = React.useState(new Date().toISOString().slice(0, 10).slice(0, 8) + '01');
  const [lines, setLines] = React.useState<{ party: string; pct: string }[]>(initial.length ? initial.map((r) => ({ party: r.shareholder_id ?? 'reserve', pct: String(Number(r.percentage)) })) : [{ party: 'reserve', pct: '' }]);
  const total = lines.reduce((a, l) => a.plus(l.pct || 0), dec(0)); const valid = total.eq(100);
  const m = useMutation({ mutationFn: () => api.setRules(from, lines.map((l) => ({ party_type: l.party === 'reserve' ? 'reserve' : 'shareholder', shareholder_id: l.party === 'reserve' ? null : l.party, percentage: Number(l.pct) }))), onSuccess: onSaved });
  return <Modal open onClose={onClose} title="Allocation rules" description="Percentages must total exactly 100%. The reserve line is an allocation, not an expense."
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!valid || !from} loading={m.isPending} onClick={() => m.mutate()}>Save rules</Button></>}>
    <Field label="Effective from (first of a month)" htmlFor="r-f"><Input id="r-f" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
    <div className="mt-4 space-y-2">{lines.map((l, i) => <div key={i} className="flex gap-2">
      <Select aria-label="Party" value={l.party} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, party: e.target.value } : x)))}><option value="reserve">Business reserve</option>{shareholders.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</Select>
      <Input aria-label="Percentage" className="w-28" inputMode="decimal" placeholder="%" value={l.pct} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))} />
      <Button variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">✕</Button></div>)}
      <Button variant="outline" size="sm" onClick={() => setLines([...lines, { party: shareholders[0]?.id ?? 'reserve', pct: '' }])}>Add line</Button></div>
    <p className={`mt-3 text-sm font-medium ${valid ? 'text-emerald-600' : 'text-destructive'}`}>Total: {total.toString()}% {valid ? '✓' : '— must equal 100%'}</p>
    {m.error && <p role="alert" className="mt-2 text-sm text-destructive">{errorMessage(m.error)}</p>}</Modal>;
}
