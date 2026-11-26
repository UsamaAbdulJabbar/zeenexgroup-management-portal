import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';

let t: Awaited<ReturnType<typeof createTestDb>>;
const base = { full_name: 'Ayesha Khan', email: 'a@x.pk', designation: 'Designer', salary: '120000', salary_currency: 'PKR', employment_type: 'permanent', job_type: 'full_time', status: 'active' };

beforeAll(async () => {
  t = await createTestDb();
  await t.addUsers({ finance: 'Finance Manager', hr: 'HR Manager', viewer: 'Viewer', sales: 'Sales Manager' });
});

const save = (user: string, p: object, id: string | null = null, cnic: string | null = null, set = false) =>
  t.as(user, () => t.q('select public.save_employee($1, $2::jsonb, $3, $4) as id', [id, JSON.stringify(p), cnic, set]));

describe('employees: HR Manager CRUD', () => {
  let id: string; let dept: string;
  it('creates an employee with an auto-generated code and a joined history row', async () => {
    dept = (await t.q(`select id from public.departments where name='Design'`)).rows[0].id;
    id = (await save(uid.hr, { ...base, department_id: dept })).rows[0].id;
    const e = (await t.as(uid.hr, () => t.q('select * from public.employees where id=$1', [id]))).rows[0];
    expect(e.employee_code).toMatch(/^EMP-\d{4}$/);
    const h = (await t.as(uid.hr, () => t.q('select change_type from public.employee_history where employee_id=$1', [id]))).rows;
    expect(h.map((r) => r.change_type)).toEqual(['joined']);
  });
  it('writes history on salary, department, designation and status changes', async () => {
    const other = (await t.q(`select id from public.departments where name='Sales'`)).rows[0].id;
    await save(uid.hr, { ...base, department_id: other, salary: '150000', designation: 'Senior Designer', status: 'resigned' }, id);
    const h = (await t.as(uid.hr, () => t.q('select change_type, details from public.employee_history where employee_id=$1', [id]))).rows;
    const types = h.map((r) => r.change_type);
    expect(types).toEqual(expect.arrayContaining(['salary_change', 'department_change', 'designation_change', 'status_change']));
    const sal = h.find((r) => r.change_type === 'salary_change').details;
    expect(Number(sal.from)).toBe(120000); expect(Number(sal.to)).toBe(150000);
    expect(h.find((r) => r.change_type === 'department_change').details.to_name).toBe('Sales');
  });
  it('unchanged saves add no history', async () => {
    const before = (await t.q('select count(*)::int c from public.employee_history where employee_id=$1', [id])).rows[0].c;
    await save(uid.hr, { ...base, department_id: (await t.q(`select id from public.departments where name='Sales'`)).rows[0].id, salary: '150000', designation: 'Senior Designer', status: 'resigned' }, id);
    expect((await t.q('select count(*)::int c from public.employee_history where employee_id=$1', [id])).rows[0].c).toBe(before);
  });
  it('records performance reviews with the reviewer stamped server-side', async () => {
    await t.as(uid.hr, () => t.q(`insert into public.employee_performance (employee_id, review_period, rating, notes, reviewed_by) values ($1,'2026-Q3',8.5,'good',$2)`, [id, uid.viewer]));
    const r = (await t.as(uid.hr, () => t.q('select reviewed_by from public.employee_performance where employee_id=$1', [id]))).rows[0];
    expect(r.reviewed_by).toBe(uid.hr);
  });
  it('archives (soft delete) and keeps the row', async () => {
    await t.as(uid.hr, () => t.q('select public.archive_employee($1)', [id]));
    expect((await t.q('select deleted_at from public.employees where id=$1', [id])).rows[0].deleted_at).not.toBeNull();
  });
  it('department overview counts employees', async () => {
    await save(uid.hr, { ...base, full_name: 'Bilal', department_id: dept });
    const r = (await t.as(uid.hr, () => t.q(`select * from public.get_department_overview() where name='Design'`))).rows[0];
    expect(r.active_employees).toBe(1);
  });
});

describe('employees: sensitive CNIC & permissions', () => {
  let id: string;
  it('Super Admin can write and read the CNIC; invalid format is rejected', async () => {
    await expect(save(uid.admin, { ...base, full_name: 'Zain' }, null, '1234-1234567-1', true)).rejects.toThrow(/CNIC must look like/);
    id = (await save(uid.admin, { ...base, full_name: 'Zain' }, null, '35202-1234567-1', true)).rows[0].id;
    const r = await t.as(uid.admin, () => t.q('select cnic from public.employee_sensitive where employee_id=$1', [id]));
    expect(r.rows[0].cnic).toBe('35202-1234567-1');
  });
  it('HR Manager (no employee_sensitive) cannot read or write the CNIC, and nothing is saved', async () => {
    expect((await t.as(uid.hr, () => t.q('select * from public.employee_sensitive'))).rows).toHaveLength(0);
    const before = (await t.q('select count(*)::int c from public.employees')).rows[0].c;
    await expect(save(uid.hr, { ...base, full_name: 'Sneaky' }, null, '35202-7654321-9', true)).rejects.toThrow(/Not permitted/);
    expect((await t.q('select count(*)::int c from public.employees')).rows[0].c).toBe(before);   // transactional: no orphan employee
    await expect(save(uid.hr, { ...base, full_name: 'Zain' }, id, '35202-0000000-0', true)).rejects.toThrow(/Not permitted/);
    expect((await t.q('select cnic from public.employee_sensitive where employee_id=$1', [id])).rows[0].cnic).toBe('35202-1234567-1');
  });
  it('HR can still edit non-sensitive fields without touching the CNIC', async () => {
    await save(uid.hr, { ...base, full_name: 'Zain Ahmed' }, id);   // p_cnic_set = false
    expect((await t.q('select cnic from public.employee_sensitive where employee_id=$1', [id])).rows[0].cnic).toBe('35202-1234567-1');
  });
  it('Finance Manager cannot read CNIC, create, or edit employees', async () => {
    expect((await t.as(uid.finance, () => t.q('select * from public.employee_sensitive'))).rows).toHaveLength(0);
    expect((await t.as(uid.finance, () => t.q('select * from public.employees'))).rows).toHaveLength(0);
    await expect(save(uid.finance, { ...base, full_name: 'Nope' })).rejects.toThrow();
    await expect(save(uid.finance, { ...base, full_name: 'Nope' }, id)).rejects.toThrow();
  });
  it('Viewer cannot see employees', async () => {
    expect((await t.as(uid.viewer, () => t.q('select * from public.employees'))).rows).toHaveLength(0);
  });
});

describe('employee codes', () => {
  it('are unique across many creations', async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => save(uid.hr, { ...base, full_name: `Bulk ${i}` })));
    expect(ids).toHaveLength(12);
    const codes = (await t.q('select employee_code from public.employees')).rows.map((r) => r.employee_code);
    expect(new Set(codes).size).toBe(codes.length);
  });
  it('rejects a duplicate manual code', async () => {
    const code = (await t.q('select employee_code from public.employees limit 1')).rows[0].employee_code;
    await expect(save(uid.hr, { ...base, full_name: 'Dup', employee_code: code })).rejects.toThrow(/duplicate|unique/i);
  });
});
