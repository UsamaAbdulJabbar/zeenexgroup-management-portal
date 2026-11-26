import * as React from 'react';
import { Link } from 'react-router-dom';
import { Download, Plus } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Pagination } from '@/components/ui/pagination';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useDebounce } from '@/hooks/useDebounce';
import { buildCsv, buildXlsx, downloadBlob, MIME, reportFileName, type ReportColumn } from '@/lib/exports';
import { formatDate } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { PAGE_SIZE, useDepartmentsLite, useEmployees } from './hooks';

export const statusTone = (s: string) => (s === 'active' ? 'success' : s === 'inactive' ? 'neutral' : 'warning') as 'success' | 'neutral' | 'warning';

export default function EmployeesPage() {
  const { can } = useAuth(); const depts = useDepartmentsLite();
  const [f, setF] = React.useState<api.EmployeeFilters>(api.emptyFilters); const [page, setPage] = React.useState(1); const [msg, setMsg] = React.useState<string | null>(null);
  const filters = { ...f, search: useDebounce(f.search) }; const q = useEmployees(filters, page);
  const set = (p: Partial<api.EmployeeFilters>) => { setF((x) => ({ ...x, ...p })); setPage(1); };
  const exportAs = async (kind: 'xlsx' | 'csv') => {
    try {
      const withCnic = can('employee_sensitive', 'view'); const { rows, truncated } = await api.listEmployeesForExport(filters, withCnic);
      const cols: ReportColumn[] = [{ key: 'employee_code', header: 'ID' }, { key: 'full_name', header: 'Name' }, { key: 'email', header: 'Email' }, { key: 'phone', header: 'Phone' }, { key: 'dept', header: 'Department' }, { key: 'designation', header: 'Designation' },
        { key: 'employment_type', header: 'Employment type' }, { key: 'job_type', header: 'Job type' }, { key: 'joining_date', header: 'Joined', type: 'date' }, { key: 'status', header: 'Status' }, ...(withCnic ? [{ key: 'cnic', header: 'CNIC' } as ReportColumn] : [])];
      const data = rows.map((r) => ({ ...r, dept: r.department?.name ?? '' }));
      if (kind === 'csv') downloadBlob(buildCsv(cols, data), reportFileName('Employees', 'Directory', 'csv'), MIME.csv);
      else downloadBlob(await buildXlsx({ title: 'Employee Directory', entityLabel: 'Zeenex Group', periodLabel: 'Current', currency: 'GBP', filters: [], generatedAt: new Date(), sections: [{ sheetName: 'Employees', title: 'Directory', tables: [{ columns: cols, rows: data }] }] }), reportFileName('Employees', 'Directory', 'xlsx'), MIME.xlsx);
      if (truncated) setMsg('Export limited to 5,000 employees.');
    } catch (e) { setMsg(errorMessage(e)); }
  };
  const L = (list: readonly { value: string; label: string }[], all: string) => <><option value="">{all}</option>{list.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</>;
  return <div className="space-y-5">
    <PageHeader title="Employees" description="Staff records. CNIC and other sensitive data are visible only to users with explicit permission." actions={<>{can('employees', 'export') && <><Button variant="outline" onClick={() => void exportAs('xlsx')}><Download className="h-4 w-4" />Excel</Button><Button variant="outline" onClick={() => void exportAs('csv')}><Download className="h-4 w-4" />CSV</Button></>}{can('employees', 'create') && <Link to="/employees/new"><Button><Plus className="h-4 w-4" />Add employee</Button></Link>}</>} />
    {msg && <ErrorState message={msg} />}
    <Card><div className="grid gap-2 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-5">
      <Input placeholder="Search name, email, ID…" aria-label="Search" value={f.search} onChange={(e) => set({ search: e.target.value })} />
      <Select aria-label="Department" value={f.department} onChange={(e) => set({ department: e.target.value })}><option value="">All departments</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
      <Select aria-label="Employment type" value={f.employmentType} onChange={(e) => set({ employmentType: e.target.value })}>{L(api.EMPLOYMENT_TYPES, 'Any employment type')}</Select>
      <Select aria-label="Job type" value={f.jobType} onChange={(e) => set({ jobType: e.target.value })}>{L(api.JOB_TYPES, 'Any job type')}</Select>
      <Select aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}>{L(api.EMPLOYEE_STATUSES, 'Any status')}</Select></div>
      {q.error ? <div className="p-4"><ErrorState message={errorMessage(q.error)} /></div> : !q.data?.rows.length ? <EmptyState title={q.isLoading ? 'Loading…' : 'No employees found'} /> :
        <Table><THead><tr><TH>ID</TH><TH>Name</TH><TH>Department</TH><TH>Designation</TH><TH>Type</TH><TH>Joined</TH><TH>Status</TH></tr></THead><TBody>{q.data.rows.map((e) => (
          <TR key={e.id}><TD className="tabular">{e.employee_code}</TD><TD><Link className="font-medium text-primary hover:underline" to={`/employees/${e.id}`}>{e.full_name}</Link><span className="block text-xs text-muted-foreground">{e.email}</span></TD>
            <TD>{e.department?.name ?? '—'}</TD><TD>{e.designation ?? '—'}</TD><TD>{api.labelOf(api.EMPLOYMENT_TYPES, e.employment_type)} · {api.labelOf(api.JOB_TYPES, e.job_type)}</TD><TD>{formatDate(e.joining_date)}</TD><TD><Badge tone={statusTone(e.status)}>{api.labelOf(api.EMPLOYEE_STATUSES, e.status)}</Badge></TD></TR>))}</TBody></Table>}
      <Pagination page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPage={setPage} loading={q.isFetching} /></Card></div>;
}
