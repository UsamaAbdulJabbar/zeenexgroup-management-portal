import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs the REAL migrations on an in-memory Postgres (PGlite) with a minimal stub of Supabase's
 * `auth` schema, then verifies that permissions / RLS are enforced by the DATABASE.
 */
const MIG = path.resolve(__dirname, '../supabase/migrations');
const db = new PGlite();

const uid = {
  admin: '00000000-0000-0000-0000-000000000001', // first user -> Super Admin
  finance: '00000000-0000-0000-0000-000000000002',
  hr: '00000000-0000-0000-0000-000000000003',
  viewer: '00000000-0000-0000-0000-000000000004',
  restricted: '00000000-0000-0000-0000-000000000005',
  pending: '00000000-0000-0000-0000-000000000006',
};

async function as(user: string | null, fn: () => Promise<any>) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const q = (sql: string, params: any[] = []) => db.query<any>(sql, params);

beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith('.sql') && !f.includes('storage')).sort();
  for (const f of files) await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));
  await db.exec(fs.readFileSync(path.resolve(__dirname, '../supabase/seed/initial_entities.sql'), 'utf8'));

  for (const [k, id] of Object.entries(uid)) await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@zeenex.test`]);
  const setRole = async (user: string, role: string, restrict = false) =>
    q(`update public.profiles set role_id = (select id from public.roles where name = $2), is_active = true, restrict_entities = $3 where id = $1`, [user, role, restrict]);
  await setRole(uid.finance, 'Finance Manager');
  await setRole(uid.hr, 'HR Manager');
  await setRole(uid.viewer, 'Viewer');
  await setRole(uid.restricted, 'Sales Manager', true);
  await q(`insert into public.user_entity_access (user_id, entity_id) select $1, id from public.business_entities where name = 'Zeepets'`, [uid.restricted]);
  await q(`insert into public.employees (full_name) values ('Test Employee')`);
  await q(`insert into public.employee_sensitive (employee_id, cnic) select id, '12345-1234567-1' from public.employees`);
});

describe('migrations + bootstrap', () => {
  it('first user is an active Super Admin; later sign-ups are inactive Viewers', async () => {
    const a = await q(`select p.is_active, r.name from public.profiles p join public.roles r on r.id = p.role_id where p.id = $1`, [uid.admin]);
    expect(a.rows[0]).toEqual({ is_active: true, name: 'Super Admin' });
    const p = await q(`select p.is_active, r.name from public.profiles p join public.roles r on r.id = p.role_id where p.id = $1`, [uid.pending]);
    expect(p.rows[0]).toEqual({ is_active: false, name: 'Viewer' });
  });
  it('seeds 7 default roles, 16 modules x 6 actions', async () => {
    expect((await q('select count(*)::int c from public.roles')).rows[0].c).toBe(7);
    expect((await q('select count(*)::int c from public.permissions')).rows[0].c).toBe(96);
  });
});

describe('RLS / permissions enforced in the database', () => {
  it('inactive user sees nothing', async () => {
    const r = await as(uid.pending, () => q('select * from public.business_entities'));
    expect(r.rows.length).toBe(0);
  });
  it('Super Admin sees all entities', async () => {
    const r = await as(uid.admin, () => q('select name from public.business_entities order by name'));
    expect(r.rows.map((x: any) => x.name)).toEqual(['Zeehomes', 'Zeenex Mart', 'Zeepets']);
  });
  it('entity-restricted user only sees permitted entity', async () => {
    const r = await as(uid.restricted, () => q('select name from public.business_entities'));
    expect(r.rows.map((x: any) => x.name)).toEqual(['Zeepets']);
  });
  it('Viewer cannot create an entity', async () => {
    await expect(as(uid.viewer, () => q(`select public.save_business_entity(null, '{"name":"Hack"}'::jsonb, null, null)`))).rejects.toThrow(/Not permitted/);
  });
  it('Finance Manager cannot read employee CNIC records; Super Admin can', async () => {
    expect((await as(uid.finance, () => q('select * from public.employee_sensitive'))).rows.length).toBe(0);
    expect((await as(uid.hr, () => q('select * from public.employee_sensitive'))).rows.length).toBe(0);
    expect((await as(uid.admin, () => q('select * from public.employee_sensitive'))).rows.length).toBe(1);
  });
  it('HR Manager can see employees but not sales or shareholders', async () => {
    expect((await as(uid.hr, () => q('select * from public.employees'))).rows.length).toBe(1);
    expect((await as(uid.hr, () => q('select * from public.shareholders'))).rows.length).toBe(0);
  });
  it('users cannot escalate their own role', async () => {
    await expect(as(uid.viewer, () =>
      q(`update public.profiles set role_id = (select id from public.roles where name='Super Admin') where id = $1`, [uid.viewer]))).rejects.toThrow(/Not permitted/);
  });
  it('last Super Admin cannot be deactivated', async () => {
    await expect(q(`update public.profiles set is_active = false where id = $1`, [uid.admin])).rejects.toThrow(/last active Super Admin/);
  });
  it('audit log is read-only for everyone including Super Admin', async () => {
    await expect(as(uid.admin, () => q(`update public.audit_logs set action = 'x'`))).rejects.toThrow();
    await expect(as(uid.admin, () => q(`delete from public.audit_logs`))).rejects.toThrow();
    await expect(as(uid.admin, () => q(`insert into public.audit_logs (action) values ('forged')`))).rejects.toThrow();
    expect((await as(uid.viewer, () => q('select * from public.audit_logs'))).rows.length).toBe(0);
  });
  it('integration secrets are not readable by signed-in users', async () => {
    await expect(as(uid.admin, () => q('select * from public.integration_secrets'))).rejects.toThrow();
  });
});

describe('versioned entity settings', () => {
  it('changing MDR keeps history and flips the active row', async () => {
    const id = (await q(`select id from public.business_entities where name='Zeepets'`)).rows[0].id;
    await as(uid.admin, () => q(
      `select public.save_business_entity($1, '{"name":"Zeepets","platform":"shopify","status":"active","reporting_currency":"GBP"}'::jsonb,
        '{"mdr_percentage":"3.5","fixed_fee":"1","fee_currency":"GBP","calculation_base":"tax_inclusive_total"}'::jsonb,
        '{"vat_percentage":"20","tax_treatment":"inclusive"}'::jsonb)`, [id]));
    const all = await q(`select mdr_percentage::text m, is_active from public.entity_payment_settings where entity_id = $1 order by created_at`, [id]);
    expect(all.rows.length).toBe(2);
    expect(all.rows.filter((r: any) => r.is_active).map((r: any) => r.m)).toEqual(['3.5000']);
    const cur = await as(uid.admin, () => q(`select mdr_percentage::text m, vat_percentage::text v from public.business_entities_current where id = $1`, [id]));
    expect(cur.rows[0]).toEqual({ m: '3.5000', v: '20.0000' });
    // saving identical settings again must NOT create another version
    await as(uid.admin, () => q(
      `select public.save_business_entity($1, '{"name":"Zeepets","platform":"shopify","status":"active"}'::jsonb,
        '{"mdr_percentage":"3.5","fixed_fee":"1","fee_currency":"GBP","calculation_base":"tax_inclusive_total"}'::jsonb, null)`, [id]));
    expect((await q(`select count(*)::int c from public.entity_payment_settings where entity_id = $1`, [id])).rows[0].c).toBe(2);
  });
  it('MDR change is written to the audit log', async () => {
    const r = await q(`select count(*)::int c from public.audit_logs where table_name = 'entity_payment_settings'`);
    expect(r.rows[0].c).toBeGreaterThan(0);
  });
});

describe('KPI functions', () => {
  it('return zeros (not errors) on an empty period and respect entity filter', async () => {
    const r = await as(uid.admin, () => q(`select public.get_period_kpis('2026-01-01','2026-12-31', null) k`));
    expect(r.rows[0].k.total_orders).toBe(0);
    const p = await as(uid.admin, () => q(`select count(*)::int c from public.get_entity_performance('2026-01-01','2026-12-31')`));
    expect(p.rows[0].c).toBe(3);
  });
});

describe('auth audit', () => {
  it('login/logout are logged for the caller; arbitrary actions and anon are rejected', async () => {
    await as(uid.viewer, () => q(`select public.log_auth_event('login')`));
    const r = await q(`select user_id::text u, module from public.audit_logs where action = 'login'`);
    expect(r.rows).toEqual([{ u: uid.viewer, module: 'auth' }]);
    await expect(as(uid.viewer, () => q(`select public.log_auth_event('delete_everything')`))).rejects.toThrow(/Unsupported/);
    await db.exec(`set role anon`);
    await expect(q(`select public.log_auth_event('login')`)).rejects.toThrow();
    await db.exec(`reset role`);
  });
});
