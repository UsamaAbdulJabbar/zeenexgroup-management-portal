import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useAuth } from '@/app/providers/AuthProvider';
import { buildCsv, buildXlsx, downloadBlob, MIME, reportFileName, type ReportDefinition } from '@/lib/exports';
import { supabase, errorMessage } from '@/services/supabase/client';

interface Log { id: string; user_id: string | null; action: string; module: string | null; table_name: string | null; record_id: string | null; previous_values: unknown; new_values: unknown; created_at: string }
const SIZE = 25;
export default function AuditLogsPage() {
  const { can } = useAuth(); const [f, setF] = React.useState({ module: '', action: '', user: '', from: '', to: '' }); const [page, setPage] = React.useState(1); const [sel, setSel] = React.useState<Log | null>(null);
  const build = (q: ReturnType<typeof base>) => { let x = q; if (f.module) x = x.eq('module', f.module); if (f.action) x = x.eq('action', f.action); if (f.user) x = x.eq('user_id', f.user.trim()); if (f.from) x = x.gte('created_at', f.from); if (f.to) x = x.lt('created_at', new Date(Date.parse(f.to) + 864e5).toISOString().slice(0, 10)); return x; };
  const base = () => supabase.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false });
  const q = useQuery({ queryKey: ['audit', f, page], queryFn: async () => { const { data, error, count } = await build(base()).range((page - 1) * SIZE, page * SIZE - 1); if (error) throw new Error(error.message); return { rows: data as Log[], total: count ?? 0 }; } });
  const names = useQuery({ queryKey: ['audit-users'], queryFn: async () => { const { data } = await supabase.from('profiles').select('id,full_name,email'); return new Map((data ?? []).map((p: { id: string; full_name: string | null; email: string | null }) => [p.id, p.full_name || p.email || p.id])); } });
  const mods = useQuery({ queryKey: ['audit-mods'], queryFn: async () => { const { data } = await supabase.from('audit_logs').select('module').not('module', 'is', null).limit(1000); return [...new Set((data ?? []).map((x: { module: string }) => x.module))].sort(); } });
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  const exp = async (kind: 'csv' | 'xlsx') => { const { data, error } = await build(supabase.from('audit_logs').select('*').order('created_at', { ascending: false })).limit(5000); if (error) return; const rows = (data as Log[]).map((l) => ({ when: l.created_at, user: names.data?.get(l.user_id ?? '') ?? l.user_id ?? 'system', action: l.action, module: l.module, table: l.table_name, record: l.record_id }));
    const cols = [{ key: 'when', header: 'When' }, { key: 'user', header: 'User' }, { key: 'action', header: 'Action' }, { key: 'module', header: 'Module' }, { key: 'table', header: 'Table' }, { key: 'record', header: 'Record' }];
    const def: ReportDefinition = { title: 'Audit Log', entityLabel: 'All Businesses', periodLabel: `${f.from || 'start'} – ${f.to || 'now'}`, filters: Object.entries(f).map(([label, value]) => ({ label, value: value || 'All' })), currency: 'GBP', generatedAt: new Date(), sections: [{ sheetName: 'Audit', title: 'Audit Log', tables: [{ columns: cols, rows }] }] };
    if (kind === 'xlsx') downloadBlob(await buildXlsx(def), reportFileName('audit-log', 'all', 'xlsx'), MIME.xlsx); else downloadBlob(new Blob([buildCsv(cols, rows)], { type: MIME.csv }), reportFileName('audit-log', 'all', 'csv'), MIME.csv); };
  return <div className="space-y-5">
    <PageHeader title="Audit Logs" description="Append-only record of who changed what. Entries cannot be edited or deleted." actions={can('audit_logs', 'export') ? <><Button variant="outline" onClick={() => void exp('csv')}>CSV</Button><Button variant="outline" onClick={() => void exp('xlsx')}>Excel</Button></> : undefined} />
    <div className="flex flex-wrap gap-2">
      <Select aria-label="Module" className="w-44" value={f.module} onChange={(e) => set('module', e.target.value)}><option value="">All modules</option>{(mods.data ?? []).map((m) => <option key={m}>{m}</option>)}</Select>
      <Input aria-label="Action" className="w-36" placeholder="Action (e.g. update)" value={f.action} onChange={(e) => set('action', e.target.value)} />
      <Select aria-label="User" className="w-48" value={f.user} onChange={(e) => set('user', e.target.value)}><option value="">All users</option>{[...(names.data ?? [])].map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select>
      <Input aria-label="From" type="date" className="w-40" value={f.from} onChange={(e) => set('from', e.target.value)} /><Input aria-label="To" type="date" className="w-40" value={f.to} onChange={(e) => set('to', e.target.value)} /></div>
    {q.error && <ErrorState message={errorMessage(q.error)} />}
    <Card><div className="overflow-x-auto"><Table><THead><TR><TH>When</TH><TH>User</TH><TH>Action</TH><TH>Module</TH><TH>Record</TH><TH /></TR></THead><TBody>
      {(q.data?.rows ?? []).map((l) => <TR key={l.id}><TD className="whitespace-nowrap">{new Date(l.created_at).toLocaleString('en-GB')}</TD><TD>{names.data?.get(l.user_id ?? '') ?? (l.user_id ? l.user_id.slice(0, 8) : 'system')}</TD><TD><Badge>{l.action}</Badge></TD><TD>{l.module ?? l.table_name ?? '—'}</TD><TD className="font-mono text-xs">{l.record_id?.slice(0, 8) ?? '—'}</TD><TD><Button size="sm" variant="ghost" onClick={() => setSel(l)}>Details</Button></TD></TR>)}
      {(q.data?.rows ?? []).length === 0 && !q.isLoading && <TR><TD colSpan={6} className="text-center text-muted-foreground">No entries.</TD></TR>}</TBody></Table></div>
      <Pagination page={page} pageSize={SIZE} total={q.data?.total ?? 0} onPage={setPage} /></Card>
    <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.action} · ${sel.table_name ?? sel.module ?? ''}` : ''} className="w-[min(94vw,56rem)]">{sel && <div className="grid gap-3 md:grid-cols-2"><div><p className="mb-1 text-xs font-semibold">Before</p><pre className="max-h-96 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(sel.previous_values, null, 2) ?? '—'}</pre></div><div><p className="mb-1 text-xs font-semibold">After</p><pre className="max-h-96 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(sel.new_values, null, 2) ?? '—'}</pre></div></div>}</Modal>
  </div>;
}
