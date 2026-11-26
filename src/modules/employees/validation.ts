import { z } from 'zod';
import type { Employee } from './api';

export const CNIC_RE = /^\d{5}-\d{7}-\d$/;
export const maskCnic = (c: string | null | undefined) => (c && CNIC_RE.test(c) ? `${c.slice(0, 5)}-*******-${c.slice(-1)}` : c ? '*****-*******-*' : '');

const optional = (re: RegExp, msg: string) => z.string().trim().refine((v) => v === '' || re.test(v), msg);

export const employeeFormSchema = z.object({
  employee_code: z.string().trim().max(30),
  full_name: z.string().trim().min(2, 'Full name is required').max(120),
  email: optional(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email'),
  phone: optional(/^[+\d][\d\s()-]{6,24}$/, 'Enter a valid phone number'),
  whatsapp: optional(/^[+\d][\d\s()-]{6,24}$/, 'Enter a valid WhatsApp number'),
  department_id: z.string(),
  designation: z.string().trim().max(120),
  employment_type: z.enum(['permanent', 'probation', 'intern']),
  job_type: z.enum(['full_time', 'part_time', 'remote']),
  joining_date: optional(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date'),
  salary: optional(/^\d+(\.\d{1,2})?$/, 'Salary must be a positive number (up to 2 decimals)'),
  salary_currency: z.string().trim().regex(/^[A-Z]{3}$/, 'Choose a currency'),
  status: z.enum(['active', 'inactive', 'resigned', 'terminated']),
  address: z.string().trim().max(500),
  emergency_contact: z.string().trim().max(300),
  notes: z.string().trim().max(2000),
  cnic: optional(CNIC_RE, 'CNIC must look like 12345-1234567-1'),
});
export type EmployeeFormValues = z.infer<typeof employeeFormSchema>;
export type EmployeeFormErrors = Partial<Record<keyof EmployeeFormValues, string>>;

export const emptyEmployeeForm: EmployeeFormValues = {
  employee_code: '', full_name: '', email: '', phone: '', whatsapp: '', department_id: '', designation: '',
  employment_type: 'permanent', job_type: 'full_time', joining_date: '', salary: '', salary_currency: 'PKR', status: 'active',
  address: '', emergency_contact: '', notes: '', cnic: '',
};

export function validateEmployeeForm(v: EmployeeFormValues): { ok: true; data: EmployeeFormValues } | { ok: false; errors: EmployeeFormErrors } {
  const r = employeeFormSchema.safeParse(v);
  if (r.success) return { ok: true, data: r.data };
  const errors: EmployeeFormErrors = {};
  for (const i of r.error.issues) { const k = i.path[0] as keyof EmployeeFormValues; if (!errors[k]) errors[k] = i.message; }
  return { ok: false, errors };
}

export const employeeToForm = (e: Employee, cnic: string | null): EmployeeFormValues => ({
  employee_code: e.employee_code ?? '', full_name: e.full_name, email: e.email ?? '', phone: e.phone ?? '', whatsapp: e.whatsapp ?? '',
  department_id: e.department_id ?? '', designation: e.designation ?? '', employment_type: e.employment_type, job_type: e.job_type,
  joining_date: e.joining_date ?? '', salary: e.salary === null || e.salary === undefined ? '' : String(e.salary).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1'),
  salary_currency: e.salary_currency, status: e.status, address: e.address ?? '', emergency_contact: e.emergency_contact ?? '', notes: e.notes ?? '', cnic: cnic ?? '',
});

/** Payload for save_employee (CNIC travels separately so it can never be saved by accident). */
export const toPayload = (v: EmployeeFormValues) => ({
  employee_code: v.employee_code, full_name: v.full_name, email: v.email, phone: v.phone, whatsapp: v.whatsapp, department_id: v.department_id,
  designation: v.designation, employment_type: v.employment_type, job_type: v.job_type, joining_date: v.joining_date, salary: v.salary,
  salary_currency: v.salary_currency, status: v.status, address: v.address, emergency_contact: v.emergency_contact, notes: v.notes,
});
