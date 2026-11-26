import * as React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';

interface Dept { id: string; name: string; description: string | null; is_active: boolean; active_employees: number; total_employees: number }
interface Emp { id: string; full_name: string; employee_code: string | null; designation: string | null; department_id: string | null }

export default function DepartmentsPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const [edit, setEdit] = React.useState<Partial<Dept> | null>(null); const [view, setView] = React.useState<Dept | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ['department-overview'], queryFn: async () => { const r = await supabase.rpc('get_department_overview'); if (r.error) throw new Error(r.error.message); return r.data as Dept[]; } });
  const save = useMutation({ mutationFn: async (d: Partial<Dept>) => { if (!d.name?.trim()) throw new Error('Department name is required.'); const v = { name: d.name.trim(), description: d.description || null, is_active: d.is_active ?? true }; const r = d.id ? await supabase.from('departments').update(v).eq('id', d.id) : await supabase.from('departments').insert(v); if (r.error) throw new Error(r.error.message); },
    onSuccess: () => { setErr(null); setEdit(null); void qc.invalidateQueries({ queryKey: ['department-overview'] }); void qc.invalidateQueries({ queryKey: ['departments'] }); }, onError: (e) => setErr(errorMessage(e)) });
  const emps = useQuery({ queryKey: ['department-emps'], enabled: !!view, queryFn: async () => { const r = await supabase.from('employees').select('id,full_name,employee_code,designation,department_id').is('deleted_at', null).eq('status', 'active').order('full_name'); if (r.error) throw new Error(r.error.message); return r.data as Emp[]; } });
  const assign = useMutation({ mutationFn: async (p: { id: string; dept: string | null }) => { const r = await supabase.from('employees').update({ department_id: p.dept }).eq('id', p.id); if (r.error) throw new Error(r.error.message); }, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['department-emps'] }); void qc.invalidateQueries({ queryKey: ['department-overview'] }); }, onError: (e) => setErr(errorMessage(e)) });
  const [pick, setPick] = React.useState('');
  return <div className="space-y-5"><PageHeader title="Departments" description="Departments are data, not code: add, rename or deactivate them freely." actions={can('departments', 'create') && <Button onClick={() => setEdit({ is_active: true })}><Plus className="h-4 w-4" />Add department</Button>} />
    {err && <ErrorState message={err} />}
    <Card>{q.error ? <div className="p-4"><ErrorState message={errorMessage(q.error)} /></div> : !q.data?.length ? <EmptyState title={q.isLoading ? 'Loading…' : 'No departments'} /> : <Table><THead><tr><TH>Department</TH><TH className="text-right">Active employees</TH><TH>Status</TH><TH /></tr></THead><TBody>{q.data.map((d) => (
      <TR key={d.id}><TD><button className="font-medium text-primary hover:underline" onClick={() => setView(d)}>{d.name}</button><span className="block text-xs text-muted-foreground">{d.description}</span></TD><TD className="tabular text-right">{d.active_employees}</TD><TD><Badge tone={d.is_active ? 'success' : 'neutral'}>{d.is_active ? 'Active' : 'Inactive'}</Badge></TD>
        <TD className="text-right">{can('departments', 'edit') && <><Button size="sm" variant="ghost" onClick={() => setEdit(d)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => save.mutate({ ...d, is_active: !d.is_active })}>{d.is_active ? 'Deactivate' : 'Activate'}</Button></>}</TD></TR>))}</TBody></Table>}</Card>
    <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit department' : 'Add department'} footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => edit && save.mutate(edit)}>Save</Button></>}>
      <div className="space-y-3"><Field label="Name" htmlFor="d-n" required><Input id="d-n" value={edit?.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="Description" htmlFor="d-d"><Textarea id="d-d" value={edit?.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field></div></Modal>
    <Modal open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} description="Active employees in this department">
      <ul className="mb-4 divide-y divide-border text-sm">{(emps.data ?? []).filter((e) => e.department_id === view?.id).map((e) => <li key={e.id} className="flex items-center justify-between py-2"><Link className="text-primary hover:underline" to={`/employees/${e.id}`}>{e.full_name} <span className="text-xs text-muted-foreground">{e.employee_code} · {e.designation}</span></Link>{can('employees', 'edit') && <Button size="sm" variant="ghost" onClick={() => assign.mutate({ id: e.id, dept: null })}>Remove</Button>}</li>)}{!(emps.data ?? []).some((e) => e.department_id === view?.id) && <li className="py-2 text-muted-foreground">No active employees.</li>}</ul>
      {can('employees', 'edit') && <div className="flex gap-2"><Select aria-label="Assign employee" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Assign an employee…</option>{(emps.data ?? []).filter((e) => e.department_id !== view?.id).map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</Select><Button disabled={!pick} onClick={() => { assign.mutate({ id: pick, dept: view!.id }); setPick(''); }}>Assign</Button></div>}</Modal></div>;
}
