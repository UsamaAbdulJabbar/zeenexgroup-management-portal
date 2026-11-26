import * as React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { useCnic, useDepartmentsLite, useEmployee, useInvalidateEmployees } from './hooks';
import { employeeFormSchema, type EmployeeFormErrors, type EmployeeFormValues } from './validation';
import { useCurrencies } from '@/modules/business-entities/hooks';

const blank: EmployeeFormValues = { employee_code: '', full_name: '', email: '', phone: '', whatsapp: '', department_id: '', designation: '', employment_type: 'permanent', job_type: 'full_time', joining_date: '', salary: '', salary_currency: 'PKR', status: 'active', address: '', emergency_contact: '', notes: '', cnic: '' };

export default function EmployeeFormPage() {
  const { id } = useParams(); const editing = !!id; const nav = useNavigate(); const { can } = useAuth(); const inv = useInvalidateEmployees();
  const emp = useEmployee(id); const depts = useDepartmentsLite(); const cur = useCurrencies();
  const canCnic = can('employee_sensitive', 'edit'); const cnicQ = useCnic(id, can('employee_sensitive', 'view'));
  const [v, setV] = React.useState<EmployeeFormValues>(blank); const [errs, setErrs] = React.useState<EmployeeFormErrors>({}); const [err, setErr] = React.useState<string | null>(null); const [busy, setBusy] = React.useState(false); const [cnicTouched, setCnicTouched] = React.useState(false);
  React.useEffect(() => { const e = emp.data; if (!e) return; setV({ ...blank, employee_code: e.employee_code ?? '', full_name: e.full_name, email: e.email ?? '', phone: e.phone ?? '', whatsapp: e.whatsapp ?? '', department_id: e.department_id ?? '', designation: e.designation ?? '', employment_type: e.employment_type, job_type: e.job_type, joining_date: e.joining_date ?? '', salary: e.salary === null ? '' : String(e.salary), salary_currency: e.salary_currency, status: e.status, address: e.address ?? '', emergency_contact: e.emergency_contact ?? '', notes: e.notes ?? '' }); }, [emp.data]);
  React.useEffect(() => { if (cnicQ.data) setV((x) => ({ ...x, cnic: cnicQ.data ?? '' })); }, [cnicQ.data]);
  const set = (p: Partial<EmployeeFormValues>) => setV((x) => ({ ...x, ...p }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); const r = employeeFormSchema.safeParse(v);
    if (!r.success) { const m: EmployeeFormErrors = {}; for (const i of r.error.issues) m[i.path[0] as keyof EmployeeFormValues] ??= i.message; setErrs(m); return; } setErrs({});
    const { cnic, ...rest } = r.data; setBusy(true);
    try { const out = await api.saveEmployee(id ?? null, { ...rest, department_id: rest.department_id || null, salary: rest.salary || null, joining_date: rest.joining_date || null, employee_code: rest.employee_code || null }, cnic || null, canCnic && (cnicTouched || !editing && !!cnic)); inv(); nav(`/employees/${out}`); }
    catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
  };
  if (editing && emp.isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  const F = (label: string, k: keyof EmployeeFormValues, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <Field label={label} htmlFor={`e-${k}`} error={errs[k]} hint={hint}><Input id={`e-${k}`} aria-invalid={!!errs[k]} value={v[k]} onChange={(e) => set({ [k]: e.target.value })} {...props} /></Field>;
  return <form onSubmit={(e) => void submit(e)} className="space-y-5"><PageHeader title={editing ? 'Edit employee' : 'Add employee'} />{err && <ErrorState message={err} />}
    <Card><CardHeader><CardTitle>Personal & contact</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {F('Full name *', 'full_name')}{F('Employee ID', 'employee_code', {}, 'Leave blank to auto-generate (EMP-0001…)')}{F('Email', 'email', { type: 'email' })}{F('Phone', 'phone')}{F('WhatsApp', 'whatsapp')}
      {canCnic ? F('CNIC', 'cnic', { placeholder: '12345-1234567-1', onChange: (e) => { setCnicTouched(true); set({ cnic: e.target.value }); } }, 'Encrypted-at-rest by Supabase; visible only to authorised users') : <p className="self-end text-xs text-muted-foreground">CNIC is restricted to users with sensitive-data permission.</p>}
      <Field label="Address" htmlFor="e-addr" className="sm:col-span-2"><Textarea id="e-addr" value={v.address} onChange={(e) => set({ address: e.target.value })} /></Field>{F('Emergency contact', 'emergency_contact')}</CardContent></Card>
    <Card><CardHeader><CardTitle>Employment</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Department" htmlFor="e-d"><Select id="e-d" value={v.department_id} onChange={(e) => set({ department_id: e.target.value })}><option value="">—</option>{(depts.data ?? []).filter((d) => d.is_active || d.id === v.department_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      {F('Designation', 'designation')}
      <Field label="Employment type" htmlFor="e-et"><Select id="e-et" value={v.employment_type} onChange={(e) => set({ employment_type: e.target.value as EmployeeFormValues['employment_type'] })}>{api.EMPLOYMENT_TYPES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select></Field>
      <Field label="Job type" htmlFor="e-jt"><Select id="e-jt" value={v.job_type} onChange={(e) => set({ job_type: e.target.value as EmployeeFormValues['job_type'] })}>{api.JOB_TYPES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select></Field>
      {F('Joining date', 'joining_date', { type: 'date' })}
      <Field label="Status" htmlFor="e-st"><Select id="e-st" value={v.status} onChange={(e) => set({ status: e.target.value as EmployeeFormValues['status'] })}>{api.EMPLOYEE_STATUSES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select></Field>
      {F('Salary', 'salary', { inputMode: 'decimal' }, editing ? 'Salary changes are recorded in employment history.' : undefined)}
      <Field label="Salary currency" htmlFor="e-sc" error={errs.salary_currency}><Select id="e-sc" value={v.salary_currency} onChange={(e) => set({ salary_currency: e.target.value })}>{(cur.data ?? [{ code: 'PKR' }]).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</Select></Field>
      <Field label="Notes" htmlFor="e-n" className="sm:col-span-2 lg:col-span-3"><Textarea id="e-n" value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></Field></CardContent></Card>
    <div className="flex gap-2"><Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Create employee'}</Button><Button type="button" variant="outline" onClick={() => nav(-1)}>Cancel</Button></div></form>;
}
