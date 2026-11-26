import { supabase } from '@/services/supabase/client';

export const EMPLOYMENT_TYPES = [{ value: 'permanent', label: 'Permanent' }, { value: 'probation', label: 'Probation' }, { value: 'intern', label: 'Intern' }] as const;
export const JOB_TYPES = [{ value: 'full_time', label: 'Full Time' }, { value: 'part_time', label: 'Part Time' }, { value: 'remote', label: 'Remote' }] as const;
export const EMPLOYEE_STATUSES = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'resigned', label: 'Resigned' }, { value: 'terminated', label: 'Terminated' }] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number]['value'];
export type JobType = (typeof JOB_TYPES)[number]['value'];
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number]['value'];
export const labelOf = (list: readonly { value: string; label: string }[], v: string | null | undefined) => list.find((x) => x.value === v)?.label ?? v ?? '—';

export const BUCKET = 'employee-docs';
export const PHOTO_MAX = 2 * 1024 * 1024;
export const DOC_MAX = 10 * 1024 * 1024;
export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const DOC_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

export interface Employee {
  id: string; employee_code: string | null; full_name: string; email: string | null; phone: string | null; whatsapp: string | null;
  department_id: string | null; designation: string | null; employment_type: EmploymentType; job_type: JobType; joining_date: string | null;
  salary: string | number | null; salary_currency: string; status: EmployeeStatus; photo_path: string | null; address: string | null;
  emergency_contact: string | null; notes: string | null; created_at: string; updated_at: string;
  department: { name: string } | null;
}
export interface HistoryRow { id: string; change_type: string; details: Record<string, unknown> | null; effective_date: string; created_at: string }
export interface PerformanceRow { id: string; review_period: string; rating: string | number | null; notes: string | null; created_at: string }
export interface DepartmentLite { id: string; name: string; is_active: boolean }

export interface EmployeeFilters { search: string; department: string; employmentType: string; jobType: string; status: string }
export const emptyFilters: EmployeeFilters = { search: '', department: '', employmentType: '', jobType: '', status: '' };

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}
const COLS = '*, department:departments(name)';

function applyFilters<Q extends { or: (s: string) => Q; eq: (c: string, v: string) => Q; is: (c: string, v: null) => Q }>(q: Q, f: EmployeeFilters): Q {
  let r = q.is('deleted_at', null);
  const s = f.search.trim().replace(/[%,()*\\]/g, ' ').trim();
  if (s) r = r.or(`full_name.ilike.%${s}%,email.ilike.%${s}%,employee_code.ilike.%${s}%,designation.ilike.%${s}%`);
  if (f.department) r = r.eq('department_id', f.department);
  if (f.employmentType) r = r.eq('employment_type', f.employmentType);
  if (f.jobType) r = r.eq('job_type', f.jobType);
  if (f.status) r = r.eq('status', f.status);
  return r;
}

export async function listEmployees(f: EmployeeFilters, page: number, pageSize: number): Promise<{ rows: Employee[]; total: number }> {
  const q = applyFilters(supabase.from('employees').select(COLS, { count: 'exact' }) as never, f) as unknown as ReturnType<ReturnType<typeof supabase.from>['select']>;
  const res = await q.order('employee_code', { ascending: true }).range((page - 1) * pageSize, page * pageSize - 1);
  if (res.error) throw new Error(res.error.message);
  return { rows: (res.data ?? []) as unknown as Employee[], total: res.count ?? 0 };
}

/** All rows matching the filters (for export), capped at 5000. CNICs only when the caller may read them (RLS enforces it too). */
export async function listEmployeesForExport(f: EmployeeFilters, withCnic: boolean): Promise<{ rows: (Employee & { cnic?: string | null })[]; truncated: boolean }> {
  const q = applyFilters(supabase.from('employees').select(COLS) as never, f) as unknown as ReturnType<ReturnType<typeof supabase.from>['select']>;
  const res = await q.order('employee_code', { ascending: true }).limit(5001);
  const all = unwrap(res as never) as unknown as Employee[];
  const rows: (Employee & { cnic?: string | null })[] = all.slice(0, 5000);
  if (withCnic) {
    const s = unwrap(await supabase.from('employee_sensitive').select('employee_id,cnic').limit(10000)) as { employee_id: string; cnic: string | null }[];
    const map = new Map(s.map((x) => [x.employee_id, x.cnic]));
    for (const r of rows) r.cnic = map.get(r.id) ?? null;
  }
  return { rows, truncated: all.length > 5000 };
}

export async function getEmployee(id: string): Promise<Employee | null> {
  return unwrap(await supabase.from('employees').select(COLS).eq('id', id).is('deleted_at', null).maybeSingle()) as Employee | null;
}
export async function getCnic(id: string): Promise<string | null> {
  const r = unwrap(await supabase.from('employee_sensitive').select('cnic').eq('employee_id', id).maybeSingle()) as { cnic: string | null } | null;
  return r?.cnic ?? null;
}
export async function listDepartments(): Promise<DepartmentLite[]> {
  return unwrap(await supabase.from('departments').select('id,name,is_active').order('name')) as DepartmentLite[];
}
export async function getHistory(id: string): Promise<HistoryRow[]> {
  return unwrap(await supabase.from('employee_history').select('*').eq('employee_id', id).order('created_at', { ascending: false })) as HistoryRow[];
}
export async function getPerformance(id: string): Promise<PerformanceRow[]> {
  return unwrap(await supabase.from('employee_performance').select('*').eq('employee_id', id).order('created_at', { ascending: false })) as PerformanceRow[];
}
export async function addPerformance(employeeId: string, v: { review_period: string; rating: number | null; notes: string }) {
  const { error } = await supabase.from('employee_performance').insert({ employee_id: employeeId, review_period: v.review_period, rating: v.rating, notes: v.notes || null });
  if (error) throw new Error(error.message);
}

/** Employee + optional CNIC in one DB transaction. cnicSet=false leaves the CNIC untouched. */
export async function saveEmployee(id: string | null, payload: Record<string, unknown>, cnic: string | null, cnicSet: boolean): Promise<string> {
  const { data, error } = await supabase.rpc('save_employee', { p_id: id, p: payload, p_cnic: cnic, p_cnic_set: cnicSet });
  if (error) throw new Error(error.message);
  return data as string;
}
export async function setEmployeeStatus(id: string, status: EmployeeStatus) {
  const { error } = await supabase.from('employees').update({ status }).eq('id', id);   // history row is written by a DB trigger
  if (error) throw new Error(error.message);
}
export async function archiveEmployee(id: string) {
  const { error } = await supabase.rpc('archive_employee', { p_id: id });
  if (error) throw new Error(error.message);
}

// ---- Files (private bucket; signed URLs only) ---------------------------------------------------
export function validateFile(file: File, types: string[], max: number): string | null {
  if (!types.includes(file.type)) return `Unsupported file type. Allowed: ${types.map((t) => t.split('/')[1]).join(', ')}.`;
  if (file.size > max) return `File is too large (max ${Math.round(max / 1024 / 1024)} MB).`;
  return null;
}
export async function uploadPhoto(employeeId: string, file: File): Promise<string> {
  const err = validateFile(file, PHOTO_TYPES, PHOTO_MAX); if (err) throw new Error(err);
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `photos/${employeeId}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw new Error(error.message);
  const u = await supabase.from('employees').update({ photo_path: path }).eq('id', employeeId);
  if (u.error) throw new Error(u.error.message);
  return path;
}
export async function signedUrl(path: string, download?: string | boolean): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600, download ? { download } : undefined);
  if (error || !data) throw new Error(error?.message ?? 'Could not create a link');
  return data.signedUrl;
}
export interface DocFile { name: string; path: string; size: number | null; created_at: string | null }
export async function listDocs(employeeId: string): Promise<DocFile[]> {
  const { data, error } = await supabase.storage.from(BUCKET).list(`docs/${employeeId}`, { limit: 200, sortBy: { column: 'created_at', order: 'desc' } });
  if (error) throw new Error(error.message);
  return (data ?? []).filter((f) => f.name && f.id).map((f) => ({ name: f.name, path: `docs/${employeeId}/${f.name}`, size: (f.metadata as { size?: number } | null)?.size ?? null, created_at: f.created_at ?? null }));
}
export async function uploadDoc(employeeId: string, file: File) {
  const err = validateFile(file, DOC_TYPES, DOC_MAX); if (err) throw new Error(err);
  const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80);
  const { error } = await supabase.storage.from(BUCKET).upload(`docs/${employeeId}/${Date.now()}-${safe}`, file, { contentType: file.type });
  if (error) throw new Error(error.message);
}
export async function deleteDoc(path: string) {
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) throw new Error(error.message);
}
