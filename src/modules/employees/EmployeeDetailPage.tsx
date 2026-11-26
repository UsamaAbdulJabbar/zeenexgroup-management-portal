import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Eye, EyeOff, Pencil, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { formatDate, formatMoney } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { statusTone } from './EmployeesPage';
import { useArchive, useCnic, useDocs, useEmployee, useHistory, useInvalidateEmployees, usePerformance, useSetStatus, useSignedUrl } from './hooks';
import { maskCnic } from './validation';

export default function EmployeeDetailPage() {
  const { id } = useParams(); const { can } = useAuth(); const qc = useQueryClient(); const inv = useInvalidateEmployees();
  const emp = useEmployee(id); const hist = useHistory(id); const perf = usePerformance(id); const canSens = can('employee_sensitive', 'view'); const cnic = useCnic(id, canSens); const docs = useDocs(id, canSens);
  const photo = useSignedUrl(emp.data?.photo_path); const setStatus = useSetStatus(); const archive = useArchive();
  const [reveal, setReveal] = React.useState(false); const [err, setErr] = React.useState<string | null>(null);
  const [rv, setRv] = React.useState({ period: '', rating: '', notes: '' });
  const guard = async (fn: () => Promise<unknown>) => { try { setErr(null); await fn(); } catch (e) { setErr(errorMessage(e)); } };
  if (emp.isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  const e = emp.data; if (!e) return <ErrorState message="Employee not found or you do not have access." />;
  const row = (l: string, v: React.ReactNode) => <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-muted-foreground">{l}</span><span className="text-right">{v || '—'}</span></div>;
  return <div className="space-y-5">
    <PageHeader title={e.full_name} description={`${e.employee_code ?? ''} · ${e.designation ?? 'No designation'} · ${e.department?.name ?? 'No department'}`} actions={<>
      {can('employees', 'edit') && <><Link to={`/employees/${e.id}/edit`}><Button variant="outline"><Pencil className="h-4 w-4" />Edit</Button></Link>
        <Select aria-label="Change status" className="w-36" value={e.status} onChange={(ev) => void guard(() => setStatus.mutateAsync({ id: e.id, status: ev.target.value as api.EmployeeStatus }))}>{api.EMPLOYEE_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select></>}
      {can('employees', 'delete') && <Button variant="destructive" onClick={() => { if (confirm('Archive this employee? They will be removed from lists (history is kept).')) void guard(async () => { await archive.mutateAsync(e.id); history.back(); }); }}><Trash2 className="h-4 w-4" />Archive</Button>}</>} />
    {err && <ErrorState message={err} />}
    <div className="grid gap-5 lg:grid-cols-3">
      <Card><CardContent className="space-y-3 pt-5 text-center">{photo.data ? <img src={photo.data} alt="" className="mx-auto h-28 w-28 rounded-full object-cover" /> : <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-full bg-muted text-3xl font-semibold text-muted-foreground">{e.full_name[0]}</div>}
        <Badge tone={statusTone(e.status)}>{api.labelOf(api.EMPLOYEE_STATUSES, e.status)}</Badge>
        {can('employees', 'edit') && <Input type="file" aria-label="Upload profile photo" accept="image/png,image/jpeg,image/webp" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void guard(async () => { await api.uploadPhoto(e.id, f); inv(); void qc.invalidateQueries({ queryKey: ['employee-file'] }); }); }} />}</CardContent></Card>
      <Card><CardHeader><CardTitle>Personal & contact</CardTitle></CardHeader><CardContent>{row('Email', e.email)}{row('Phone', e.phone)}{row('WhatsApp', e.whatsapp)}{row('Address', e.address)}{row('Emergency contact', e.emergency_contact)}
        {canSens && <div className="flex items-center justify-between py-1.5 text-sm"><span className="text-muted-foreground">CNIC</span><span className="flex items-center gap-2 tabular">{cnic.data ? (reveal ? cnic.data : maskCnic(cnic.data)) : '—'}{cnic.data && <button aria-label={reveal ? 'Hide CNIC' : 'Reveal CNIC'} onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>}</span></div>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Employment & salary</CardTitle></CardHeader><CardContent>{row('Employment type', api.labelOf(api.EMPLOYMENT_TYPES, e.employment_type))}{row('Job type', api.labelOf(api.JOB_TYPES, e.job_type))}{row('Joined', formatDate(e.joining_date))}{row('Salary', e.salary === null ? '—' : formatMoney(e.salary, e.salary_currency))}{row('Notes', e.notes)}</CardContent></Card></div>
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><CardHeader><CardTitle>Employment history</CardTitle></CardHeader><CardContent>{!hist.data?.length ? <p className="text-sm text-muted-foreground">No changes recorded yet.</p> : <ol className="space-y-3 border-l border-border pl-4">{hist.data.map((h) => <li key={h.id} className="text-sm"><p className="font-medium">{h.change_type.replace(/_/g, ' ')} <span className="font-normal text-muted-foreground">· {formatDate(h.effective_date)}</span></p>{h.details && <p className="text-xs text-muted-foreground">{Object.entries(h.details).map(([k, val]) => `${k}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`).join(' · ')}</p>}</li>)}</ol>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Performance records</CardTitle></CardHeader><CardContent className="space-y-3">
        {(perf.data ?? []).map((p) => <div key={p.id} className="rounded border border-border p-2 text-sm"><p className="font-medium">{p.review_period} <span className="font-normal text-muted-foreground">· rating {p.rating ?? '—'}/10</span></p>{p.notes && <p className="text-xs text-muted-foreground">{p.notes}</p>}</div>)}{!perf.data?.length && <p className="text-sm text-muted-foreground">No reviews yet.</p>}
        {can('employees', 'edit') && <form className="grid gap-2 border-t border-border pt-3 sm:grid-cols-3" onSubmit={(ev) => { ev.preventDefault(); const r = rv.rating === '' ? null : Number(rv.rating); if (!rv.period.trim() || (r !== null && (Number.isNaN(r) || r < 0 || r > 10))) return setErr('Enter a period and a rating between 0 and 10.'); void guard(async () => { await api.addPerformance(e.id, { review_period: rv.period.trim(), rating: r, notes: rv.notes }); setRv({ period: '', rating: '', notes: '' }); void qc.invalidateQueries({ queryKey: ['employees', e.id, 'performance'] }); }); }}>
          <Field label="Period" htmlFor="pf-p"><Input id="pf-p" placeholder="Q4 2026" value={rv.period} onChange={(x) => setRv({ ...rv, period: x.target.value })} /></Field><Field label="Rating (0-10)" htmlFor="pf-r"><Input id="pf-r" inputMode="decimal" value={rv.rating} onChange={(x) => setRv({ ...rv, rating: x.target.value })} /></Field>
          <Field label="Notes" htmlFor="pf-n" className="sm:col-span-3"><Textarea id="pf-n" value={rv.notes} onChange={(x) => setRv({ ...rv, notes: x.target.value })} /></Field><Button type="submit" size="sm" className="sm:col-span-3 sm:w-fit">Add review</Button></form>}</CardContent></Card></div>
    {canSens && <Card><CardHeader><CardTitle>Documents (private)</CardTitle></CardHeader><CardContent className="space-y-2">
      {(docs.data ?? []).map((d) => <div key={d.path} className="flex items-center justify-between text-sm"><button className="text-primary hover:underline" onClick={() => void guard(async () => window.open(await api.signedUrl(d.path), '_blank', 'noopener'))}>{d.name.replace(/^\d+-/, '')}</button>{can('employee_sensitive', 'delete') && <Button size="sm" variant="ghost" onClick={() => void guard(async () => { await api.deleteDoc(d.path); void qc.invalidateQueries({ queryKey: ['employees', e.id, 'docs'] }); })}>Delete</Button>}</div>)}{!docs.data?.length && <p className="text-sm text-muted-foreground">No documents.</p>}
      {can('employee_sensitive', 'create') && <Input type="file" aria-label="Upload document" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void guard(async () => { await api.uploadDoc(e.id, f); void qc.invalidateQueries({ queryKey: ['employees', e.id, 'docs'] }); }); }} />}</CardContent></Card>}
  </div>;
}
