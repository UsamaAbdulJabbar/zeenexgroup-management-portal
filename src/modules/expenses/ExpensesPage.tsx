import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Paperclip, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useDebounce } from '@/hooks/useDebounce';
import { dec } from '@/lib/calculations';
import { buildCsv, buildXlsx, downloadBlob, MIME, reportFileName, type ReportColumn } from '@/lib/exports';
import { formatDate, formatMoney } from '@/lib/formatting/money';
import { useCurrencies, useEntities } from '@/modules/business-entities/hooks';
import { latestRate } from '@/modules/sales/api';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';

const tone = (s: string) => (s === 'paid' ? 'success' : s === 'overdue' ? 'danger' : s === 'due' ? 'warning' : s === 'cancelled' ? 'neutral' : 'info') as 'success' | 'danger' | 'warning' | 'neutral' | 'info';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const today = () => new Date().toISOString().slice(0, 10);
const COLS: ReportColumn[] = [{ key: 'expense_date', header: 'Date', type: 'date' }, { key: 'name', header: 'Expense' }, { key: 'cat', header: 'Category' }, { key: 'ent', header: 'Business' }, { key: 'amount', header: 'Original amount', type: 'decimal' }, { key: 'currency', header: 'Currency' },
  { key: 'amount_gbp', header: 'Amount', type: 'money' }, { key: 'due_date', header: 'Due', type: 'date' }, { key: 'payment_status', header: 'Status' }, { key: 'is_recurring', header: 'Recurring' }];

export default function ExpensesPage() {
  const [tab, setTab] = React.useState<'overview' | 'list' | 'recurring' | 'categories'>('overview');
  const { can } = useAuth(); const qc = useQueryClient();
  React.useEffect(() => { void api.refreshStatuses().then(() => qc.invalidateQueries({ queryKey: ['expenses'] })).catch(() => undefined); }, [qc]);
  return (
    <div className="space-y-5">
      <PageHeader title="Business Expenses" description="Each expense is stored once; shared expenses are split into allocations so group totals never double count." />
      <div role="tablist" className="flex gap-1 border-b border-border">{([['overview', 'Overview'], ['list', 'All expenses'], ['recurring', 'Recurring'], ['categories', 'Categories']] as const).map(([k, l]) => (
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{l}</button>))}</div>
      {tab === 'overview' && <Overview />}{tab === 'list' && <List canCreate={can('expenses', 'create')} canEdit={can('expenses', 'edit')} canDelete={can('expenses', 'delete')} canExport={can('expenses', 'export')} />}
      {tab === 'recurring' && <RecurringTab canEdit={can('expenses', 'edit')} />}{tab === 'categories' && <Categories canEdit={can('expenses', 'edit')} />}
    </div>
  );
}

function Overview() {
  const entities = useEntities(); const [entity, setEntity] = React.useState('');
  const q = useQuery({ queryKey: ['expenses', 'summary', entity], queryFn: () => api.summary(entity || null) });
  if (q.error) return <ErrorState message={errorMessage(q.error)} />; const s = q.data;
  const kpi = (l: string, v?: api.N) => <Card className="p-4"><p className="text-xs text-muted-foreground">{l}</p><p className="tabular mt-1 text-xl font-semibold">{v === undefined ? '—' : formatMoney(v)}</p></Card>;
  const bars = (title: string, data: { name: string; amount: api.N }[] = []) => <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent>{data.length === 0 ? <p className="text-sm text-muted-foreground">No expenses this year.</p> : <ul className="space-y-2 text-sm">{data.map((d) => <li key={d.name} className="flex justify-between"><span>{d.name}</span><span className="tabular font-medium">{formatMoney(d.amount)}</span></li>)}</ul>}</CardContent></Card>;
  return <div className="space-y-4">
    <Select aria-label="Business" className="w-56" value={entity} onChange={(e) => setEntity(e.target.value)}><option value="">All businesses</option>{(entities.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">{kpi('This month', s?.monthly_total)}{kpi('This year', s?.yearly_total)}{kpi('Paid (YTD)', s?.paid)}{kpi('Unpaid', s?.unpaid)}{kpi('Overdue', s?.overdue)}{kpi('Due in 30 days', s?.upcoming_30)}</div>
    <Card><CardHeader><CardTitle>Expense trend (last 12 months, GBP)</CardTitle></CardHeader><CardContent className="h-64">
      <ResponsiveContainer width="100%" height="100%"><BarChart data={(s?.trend ?? []).map((t) => ({ month: t.month, amount: Number(t.amount) }))}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="month" fontSize={11} /><YAxis fontSize={11} /><Tooltip formatter={(v) => formatMoney(Number(v))} /><Bar dataKey="amount" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></CardContent></Card>
    <div className="grid gap-4 md:grid-cols-2">{bars('By category (this year)', s?.by_category)}{bars('By business (this year)', s?.by_entity)}</div></div>;
}

function List({ canCreate, canEdit, canDelete, canExport }: { canCreate: boolean; canEdit: boolean; canDelete: boolean; canExport: boolean }) {
  const entities = useEntities(); const cats = useQuery({ queryKey: ['expense-cats'], queryFn: api.listCategories }); const qc = useQueryClient();
  const [f, setF] = React.useState<api.ExpFilters>(api.emptyFilters); const [page, setPage] = React.useState(1); const [edit, setEdit] = React.useState<api.Expense | 'new' | null>(null); const [msg, setMsg] = React.useState<string | null>(null);
  const debounced = useDebounce(f.search); const filters = { ...f, search: debounced };
  const set = (p: Partial<api.ExpFilters>) => { setF((x) => ({ ...x, ...p })); setPage(1); };
  const q = useQuery({ queryKey: ['expenses', 'list', filters, page], queryFn: () => api.listExpenses(filters, page, 25), placeholderData: (p) => p });
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: () => { setMsg(null); void qc.invalidateQueries({ queryKey: ['expenses'] }); }, onError: (e) => setMsg(errorMessage(e)) });
  const exportAs = async (kind: 'csv' | 'xlsx') => { const rows = (await api.listAllForExport(filters)).map((e) => ({ ...e, cat: e.category?.name ?? '', ent: e.scope === 'entity' ? e.entity?.name ?? '' : e.scope === 'group' ? 'Whole group' : 'Shared', is_recurring: e.is_recurring ? 'Yes' : 'No' }));
    if (kind === 'csv') downloadBlob(buildCsv(COLS, rows), reportFileName('Expenses', 'All', 'csv'), MIME.csv);
    else downloadBlob(await buildXlsx({ title: 'Business Expenses', entityLabel: 'All Businesses', periodLabel: f.from || f.to ? `${f.from || '…'} – ${f.to || '…'}` : 'All dates', currency: 'GBP', filters: [], generatedAt: new Date(), sections: [{ sheetName: 'Expenses', title: 'Expense details', tables: [{ columns: COLS, rows, totals: { name: 'Total', amount_gbp: rows.reduce((a, r) => a.plus(dec(r.amount_gbp)), dec(0)).toString() } }] }] }), reportFileName('Expenses', 'All', 'xlsx'), MIME.xlsx); };
  return <div className="space-y-4">
    <div className="flex flex-wrap justify-end gap-2">{canExport && <><Button variant="outline" onClick={() => void exportAs('xlsx')}><Download className="h-4 w-4" />Excel</Button><Button variant="outline" onClick={() => void exportAs('csv')}><Download className="h-4 w-4" />CSV</Button></>}{canCreate && <Button onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Add expense</Button>}</div>
    {msg && <ErrorState message={msg} />}
    <Card><div className="grid gap-2 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-7">
      <Input placeholder="Search name…" aria-label="Search" value={f.search} onChange={(e) => set({ search: e.target.value })} />
      <Select aria-label="Business" value={f.entity} onChange={(e) => set({ entity: e.target.value })}><option value="">All businesses</option>{(entities.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
      <Select aria-label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">All categories</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      <Select aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="">Any status</option>{api.STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</Select>
      <Select aria-label="Type" value={f.kind} onChange={(e) => set({ kind: e.target.value })}><option value="">One-time + recurring</option><option value="one">One-time</option><option value="recurring">Recurring</option></Select>
      <Input type="date" aria-label="From" value={f.from} onChange={(e) => set({ from: e.target.value })} /><Input type="date" aria-label="To" value={f.to} onChange={(e) => set({ to: e.target.value })} /></div>
      {q.error ? <div className="p-4"><ErrorState message={errorMessage(q.error)} /></div> : !q.data?.rows.length ? <EmptyState title={q.isLoading ? 'Loading…' : 'No expenses'} description="Add an expense or adjust the filters." /> :
        <Table><THead><tr><TH>Date</TH><TH>Expense</TH><TH>Category</TH><TH>Business</TH><TH className="text-right">Amount</TH><TH>Due</TH><TH>Status</TH><TH /></tr></THead><TBody>{q.data.rows.map((e) => (
          <TR key={e.id}><TD className="whitespace-nowrap">{formatDate(e.expense_date)}</TD><TD><button className="font-medium text-primary hover:underline" onClick={() => setEdit(e)}>{e.name}</button>{e.is_recurring && <span className="ml-1 text-xs text-muted-foreground">↻</span>}{e.receipt_path && <Paperclip className="ml-1 inline h-3 w-3 text-muted-foreground" />}</TD>
            <TD>{e.category?.name ?? '—'}</TD><TD>{e.scope === 'entity' ? e.entity?.name : e.scope === 'group' ? 'Whole group' : 'Shared'}</TD>
            <TD className="tabular text-right">{formatMoney(e.amount_gbp)}{e.currency !== 'GBP' && <span className="block text-xs text-muted-foreground">{e.currency} {Number(e.amount).toFixed(2)}</span>}</TD>
            <TD>{formatDate(e.due_date)}</TD><TD><Badge tone={tone(e.payment_status)}>{cap(e.payment_status)}</Badge></TD>
            <TD className="whitespace-nowrap text-right">{canEdit && !['paid', 'cancelled'].includes(e.payment_status) && <Button size="sm" variant="outline" onClick={() => act.mutate(() => api.markPaid(e.id, today(), ''))}>Mark paid</Button>}{canDelete && <Button size="sm" variant="ghost" onClick={() => { if (confirm('Delete this expense?')) act.mutate(() => api.deleteExpense(e.id)); }}>Delete</Button>}</TD></TR>))}</TBody></Table>}
      <Pagination page={page} pageSize={25} total={q.data?.total ?? 0} onPage={setPage} loading={q.isFetching} /></Card>
    <ExpenseModal value={edit} onClose={() => setEdit(null)} canEdit={edit === 'new' ? canCreate : canEdit} />
  </div>;
}

interface Alloc { entity_id: string; percentage: string }
function ExpenseModal({ value, onClose, canEdit }: { value: api.Expense | 'new' | null; onClose: () => void; canEdit: boolean }) {
  const qc = useQueryClient(); const entities = useEntities(); const cats = useQuery({ queryKey: ['expense-cats'], queryFn: api.listCategories }); const cur = useCurrencies();
  const blank = { name: '', category_id: '', scope: 'entity' as 'entity' | 'shared' | 'group', entity_id: '', amount: '', currency: 'GBP', rate: '1', expense_date: today(), due_date: '', payment_method: '', description: '', notes: '', recurring: false, frequency: 'monthly', interval: '30' };
  const [s, setS] = React.useState(blank); const [alloc, setAlloc] = React.useState<Alloc[]>([{ entity_id: '', percentage: '50' }, { entity_id: '', percentage: '50' }]);
  const [err, setErr] = React.useState<string | null>(null); const [busy, setBusy] = React.useState(false); const [note, setNote] = React.useState(''); const file = React.useRef<HTMLInputElement>(null);
  const e = value && value !== 'new' ? value : null;
  React.useEffect(() => { setErr(null); setNote(''); if (!value) return; if (value === 'new') { setS(blank); return; }
    setS({ ...blank, name: value.name, category_id: value.category_id ?? '', scope: value.scope, entity_id: value.entity_id ?? '', amount: String(value.amount), currency: value.currency, rate: String(value.exchange_rate), expense_date: value.expense_date, due_date: value.due_date ?? '', payment_method: value.payment_method ?? '', description: value.description ?? '', notes: value.notes ?? '' });
    if (value.scope === 'shared') void import('@/services/supabase/client').then(async ({ supabase }) => { const r = await supabase.from('expense_allocations').select('entity_id,percentage').eq('expense_id', value.id); if (r.data) setAlloc(r.data.map((x) => ({ entity_id: x.entity_id as string, percentage: String(x.percentage) }))); }); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const onCur = async (c: string) => { setS((x) => ({ ...x, currency: c, rate: c === 'GBP' ? '1' : x.rate })); if (c === 'GBP') return setNote(''); const r = await latestRate(c, 'GBP').catch(() => null); if (r) { setS((x) => ({ ...x, rate: r.rate })); setNote(`Latest stored rate ${r.rate} (${r.source}${r.rate_date ? `, ${r.rate_date}` : ''}). Edit to override manually.`); } else setNote('No stored rate for this currency. Enter the rate manually.'); };
  const total = alloc.reduce((a, x) => a.plus(dec(x.percentage || 0)), dec(0));
  const gbp = /^\d*\.?\d+$/.test(s.amount) && /^\d*\.?\d+$/.test(s.rate) ? dec(s.amount).times(s.rate) : null;
  const save = async () => {
    setErr(null); if (!s.name.trim()) return setErr('Name is required.'); if (!gbp) return setErr('Enter a valid amount and exchange rate.');
    if (s.scope === 'entity' && !s.entity_id) return setErr('Select a business.'); if (s.scope === 'shared' && (!total.equals(100) || alloc.some((a) => !a.entity_id))) return setErr(`Shared allocations must name a business each and total 100% (now ${total.toString()}%).`);
    setBusy(true);
    try {
      const id = await api.saveExpense(e?.id ?? null, { name: s.name.trim(), category_id: s.category_id || null, scope: s.scope, entity_id: s.scope === 'entity' ? s.entity_id : null, amount: s.amount, currency: s.currency, exchange_rate: s.rate, expense_date: s.expense_date, due_date: s.due_date || null, payment_method: s.payment_method || null, description: s.description || null, notes: s.notes || null, is_recurring: s.recurring || (e?.is_recurring ?? false) }, s.scope === 'shared' ? alloc : null);
      if (s.recurring && !e) { const start = s.due_date || s.expense_date; const next = await api.nextRecurrence(start, s.frequency, s.frequency === 'custom' ? Number(s.interval) : null, start);
        await api.saveRecurring(null, { name: s.name.trim(), category_id: s.category_id || null, scope: s.scope, entity_id: s.scope === 'entity' ? s.entity_id : null, amount: s.amount, currency: s.currency, frequency: s.frequency, custom_interval_days: s.frequency === 'custom' ? Number(s.interval) : null, start_date: start, next_due_date: next, allocations: s.scope === 'shared' ? alloc : null }); }
      const f = file.current?.files?.[0]; if (f) await api.uploadReceipt(id, f);
      void qc.invalidateQueries({ queryKey: ['expenses'] }); onClose();
    } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
  };
  const openReceipt = async () => { try { window.open(await api.receiptUrl(e!.receipt_path!), '_blank', 'noopener'); } catch (x) { setErr(errorMessage(x)); } };
  return <Modal open={!!value} onClose={onClose} title={e ? 'Edit expense' : 'Add expense'} className="w-[min(94vw,46rem)]" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>{canEdit && <Button loading={busy} onClick={() => void save()}>Save</Button>}</>}>
    <div className="grid gap-3 sm:grid-cols-2">
      {err && <div className="sm:col-span-2"><ErrorState message={err} /></div>}
      <Field label="Expense name" htmlFor="x-n" required><Input id="x-n" value={s.name} onChange={(ev) => setS({ ...s, name: ev.target.value })} /></Field>
      <Field label="Category" htmlFor="x-c"><Select id="x-c" value={s.category_id} onChange={(ev) => setS({ ...s, category_id: ev.target.value })}><option value="">—</option>{(cats.data ?? []).filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <Field label="Applies to" htmlFor="x-s"><Select id="x-s" value={s.scope} onChange={(ev) => setS({ ...s, scope: ev.target.value as 'entity' | 'shared' | 'group' })}>{api.SCOPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      {s.scope === 'entity' && <Field label="Business" htmlFor="x-e" required><Select id="x-e" value={s.entity_id} onChange={(ev) => setS({ ...s, entity_id: ev.target.value })}><option value="">Select…</option>{(entities.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>}
      {s.scope === 'shared' && <div className="space-y-2 sm:col-span-2"><p className="text-sm font-medium">Split between businesses (must total 100%)</p>{alloc.map((a, i) => <div key={i} className="flex gap-2"><Select aria-label="Business" value={a.entity_id} onChange={(ev) => setAlloc(alloc.map((x, k) => k === i ? { ...x, entity_id: ev.target.value } : x))}><option value="">Select…</option>{(entities.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select><Input aria-label="Percentage" className="w-24" value={a.percentage} onChange={(ev) => setAlloc(alloc.map((x, k) => k === i ? { ...x, percentage: ev.target.value } : x))} /><Button variant="ghost" size="sm" onClick={() => setAlloc(alloc.filter((_, k) => k !== i))}>✕</Button></div>)}
        <div className="flex items-center justify-between text-xs"><Button size="sm" variant="outline" onClick={() => setAlloc([...alloc, { entity_id: '', percentage: '0' }])}>Add business</Button><span className={total.equals(100) ? 'text-success' : 'text-destructive'}>Total {total.toString()}%</span></div></div>}
      <Field label="Amount" htmlFor="x-a" required><Input id="x-a" inputMode="decimal" value={s.amount} onChange={(ev) => setS({ ...s, amount: ev.target.value })} /></Field>
      <Field label="Currency" htmlFor="x-cur"><Select id="x-cur" value={s.currency} onChange={(ev) => void onCur(ev.target.value)}>{(cur.data ?? [{ code: 'GBP' }]).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</Select></Field>
      {s.currency !== 'GBP' && <Field label={`Exchange rate (${s.currency} → GBP)`} htmlFor="x-r" hint={note}><Input id="x-r" inputMode="decimal" value={s.rate} onChange={(ev) => setS({ ...s, rate: ev.target.value })} /></Field>}
      <Field label="Amount in GBP" htmlFor="x-g"><Input id="x-g" readOnly value={gbp ? gbp.toDecimalPlaces(2).toString() : ''} /></Field>
      <Field label="Expense date" htmlFor="x-d" required><Input id="x-d" type="date" value={s.expense_date} onChange={(ev) => setS({ ...s, expense_date: ev.target.value })} /></Field>
      <Field label="Due date" htmlFor="x-dd"><Input id="x-dd" type="date" value={s.due_date} onChange={(ev) => setS({ ...s, due_date: ev.target.value })} /></Field>
      <Field label="Payment method" htmlFor="x-pm"><Input id="x-pm" value={s.payment_method} onChange={(ev) => setS({ ...s, payment_method: ev.target.value })} /></Field>
      {!e && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={s.recurring} onChange={(ev) => setS({ ...s, recurring: ev.target.checked })} />Repeats</label>}
      {s.recurring && !e && <><Field label="Frequency" htmlFor="x-f"><Select id="x-f" value={s.frequency} onChange={(ev) => setS({ ...s, frequency: ev.target.value })}>{api.FREQS.map((f) => <option key={f} value={f}>{cap(f)}</option>)}</Select></Field>{s.frequency === 'custom' && <Field label="Every N days" htmlFor="x-i"><Input id="x-i" value={s.interval} onChange={(ev) => setS({ ...s, interval: ev.target.value })} /></Field>}</>}
      <Field label="Description" htmlFor="x-desc" className="sm:col-span-2"><Textarea id="x-desc" value={s.description} onChange={(ev) => setS({ ...s, description: ev.target.value })} /></Field>
      <Field label="Receipt (PDF / image, max 10 MB)" htmlFor="x-rc" className="sm:col-span-2"><div className="flex items-center gap-3"><input id="x-rc" ref={file} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="text-sm" />{e?.receipt_path && <><Button size="sm" variant="outline" onClick={() => void openReceipt()}>View current</Button><Button size="sm" variant="ghost" onClick={() => void api.removeReceipt(e.id, e.receipt_path!).then(() => { void qc.invalidateQueries({ queryKey: ['expenses'] }); onClose(); })}>Remove</Button></>}</div></Field>
    </div></Modal>;
}

function RecurringTab({ canEdit }: { canEdit: boolean }) {
  const q = useQuery({ queryKey: ['expenses', 'recurring'], queryFn: api.listRecurring }); const qc = useQueryClient(); const [msg, setMsg] = React.useState<string | null>(null);
  const run = useMutation({ mutationFn: api.generateRecurring, onSuccess: (r) => { setMsg(`${r.created} upcoming expense(s) created${r.skipped_missing_rate ? `, ${r.skipped_missing_rate} template(s) skipped (no exchange rate stored)` : ''}. Nothing is marked paid automatically.`); void qc.invalidateQueries({ queryKey: ['expenses'] }); }, onError: (e) => setMsg(errorMessage(e)) });
  const toggle = useMutation({ mutationFn: (r: api.Recurring) => api.saveRecurring(r.id, { is_active: !r.is_active }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['expenses', 'recurring'] }) });
  return <div className="space-y-3"><div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">Recurring templates are created by ticking “Repeats” when adding an expense.</p>{canEdit && <Button variant="outline" loading={run.isPending} onClick={() => run.mutate()}><RefreshCw className="h-4 w-4" />Generate upcoming (30 days)</Button>}</div>
    {msg && <p className="rounded border border-border bg-muted/40 p-3 text-sm">{msg}</p>}
    <Card>{!q.data?.length ? <EmptyState title="No recurring expenses" /> : <Table><THead><tr><TH>Name</TH><TH>Category</TH><TH className="text-right">Amount</TH><TH>Frequency</TH><TH>Next due</TH><TH>Active</TH></tr></THead><TBody>{q.data.map((r) => <TR key={r.id}><TD className="font-medium">{r.name}</TD><TD>{r.category?.name ?? '—'}</TD><TD className="tabular text-right">{r.currency} {Number(r.amount).toFixed(2)}</TD><TD>{cap(r.frequency)}{r.frequency === 'custom' ? ` (${r.custom_interval_days}d)` : ''}</TD><TD>{formatDate(r.next_due_date)}</TD><TD><input type="checkbox" aria-label="Active" disabled={!canEdit} checked={r.is_active} onChange={() => toggle.mutate(r)} /></TD></TR>)}</TBody></Table>}</Card></div>;
}

function Categories({ canEdit }: { canEdit: boolean }) {
  const q = useQuery({ queryKey: ['expense-cats'], queryFn: api.listCategories }); const qc = useQueryClient(); const [name, setName] = React.useState(''); const [err, setErr] = React.useState<string | null>(null);
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: () => { setErr(null); setName(''); void qc.invalidateQueries({ queryKey: ['expense-cats'] }); }, onError: (e) => setErr(errorMessage(e)) });
  return <div className="max-w-xl space-y-3">{err && <ErrorState message={err} />}{canEdit && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) m.mutate(() => api.saveCategory(null, name.trim())); }}><Input aria-label="New category" placeholder="New category name" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit">Add</Button></form>}
    <Card><Table><TBody>{(q.data ?? []).map((c) => <TR key={c.id}><TD>{c.name}{c.is_system && <Badge className="ml-2">Default</Badge>}</TD><TD className="text-right">{canEdit && <Button size="sm" variant="ghost" onClick={() => m.mutate(() => api.saveCategory(c.id, c.name, !c.is_active))}>{c.is_active ? 'Deactivate' : 'Activate'}</Button>}</TD></TR>)}</TBody></Table></Card></div>;
}
