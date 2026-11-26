import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';

let T: Awaited<ReturnType<typeof createTestDb>>;
let pets: string, mart: string, homes: string, catId: string;
const q = (s: string, p: unknown[] = []) => T.q(s, p);
const save = (user: string, p: object, alloc: object | null = null, id: string | null = null) =>
  T.as(user, () => q(`select public.save_expense($1, $2::jsonb, $3::jsonb) as id`, [id, JSON.stringify(p), alloc ? JSON.stringify(alloc) : null]));

beforeAll(async () => {
  T = await createTestDb();
  await T.addUsers({ finance: 'Finance Manager', hr: 'HR Manager', viewer: 'Viewer', sales: 'Sales Manager' });
  pets = (await q(`select id from business_entities where name='Zeepets'`)).rows[0].id;
  mart = (await q(`select id from business_entities where name='Zeenex Mart'`)).rows[0].id;
  homes = (await q(`select id from business_entities where name='Zeehomes'`)).rows[0].id;
  catId = (await q(`select id from expense_categories where name='Hosting'`)).rows[0].id;
});
const base = { name: 'Hosting', category_id: undefined as string | undefined, expense_date: '2026-11-05', due_date: '2026-11-10' };

describe('save_expense allocations', () => {
  it('entity scope allocates 100% to the entity; USD converts with the supplied rate', async () => {
    const r = await save(uid.finance, { ...base, category_id: catId, scope: 'entity', entity_id: pets, amount: '10', currency: 'USD', exchange_rate: '0.75' });
    const id = r.rows[0].id;
    const e = (await q(`select amount_gbp from business_expenses where id=$1`, [id])).rows[0];
    expect(Number(e.amount_gbp)).toBe(7.5);
    const a = (await q(`select entity_id, percentage, amount_gbp from expense_allocations where expense_id=$1`, [id])).rows;
    expect(a).toHaveLength(1); expect(a[0].entity_id).toBe(pets); expect(Number(a[0].amount_gbp)).toBe(7.5);
  });
  it('shared scope splits by largest remainder and sums exactly to the GBP amount', async () => {
    const r = await save(uid.finance, { ...base, scope: 'shared', amount: '100', currency: 'GBP' },
      [{ entity_id: pets, percentage: 33.3333 }, { entity_id: mart, percentage: 33.3333 }, { entity_id: homes, percentage: 33.3334 }]);
    const a = (await q(`select amount_gbp from expense_allocations where expense_id=$1`, [r.rows[0].id])).rows;
    expect(a).toHaveLength(3);
    expect(a.reduce((s: number, x: any) => s + Math.round(Number(x.amount_gbp) * 10000), 0)).toBe(1000000);
    expect(Number((await q(`select count(*)::int c from business_expenses where id=$1`, [r.rows[0].id])).rows[0].c)).toBe(1); // stored once
  });
  it('tiny amount split never loses a unit (0.0003 over 3)', async () => {
    const r = await q(`select public.split_amount_4dp(0.0003, array[1,1,1]::numeric[]) a, public.split_amount_4dp(100, array[33.3333,33.3333,33.3334]::numeric[]) b`);
    expect(r.rows[0].a.map(Number)).toEqual([0.0001, 0.0001, 0.0001]);
    expect(r.rows[0].b.reduce((s: number, x: string) => s + Math.round(Number(x) * 10000), 0)).toBe(1000000);
  });
  it('shared percentages must total 100', async () => {
    await expect(save(uid.finance, { ...base, scope: 'shared', amount: '50' }, [{ entity_id: pets, percentage: 60 }, { entity_id: mart, percentage: 30 }])).rejects.toThrow(/total 100/);
  });
  it('group scope creates one unallocated (NULL entity) allocation', async () => {
    const r = await save(uid.finance, { ...base, scope: 'group', amount: '20' });
    const a = (await q(`select entity_id, amount_gbp from expense_allocations where expense_id=$1`, [r.rows[0].id])).rows;
    expect(a).toHaveLength(1); expect(a[0].entity_id).toBeNull(); expect(Number(a[0].amount_gbp)).toBe(20);
  });
  it('editing rewrites allocations (no leftovers) even for a role without delete rights', async () => {
    const r = await save(uid.finance, { ...base, scope: 'shared', amount: '40' }, [{ entity_id: pets, percentage: 50 }, { entity_id: mart, percentage: 50 }]);
    const id = r.rows[0].id;
    await save(uid.finance, { ...base, scope: 'entity', entity_id: mart, amount: '60' }, null, id);
    const a = (await q(`select entity_id, amount_gbp from expense_allocations where expense_id=$1`, [id])).rows;
    expect(a).toHaveLength(1); expect(a[0].entity_id).toBe(mart); expect(Number(a[0].amount_gbp)).toBe(60);
  });
  it('USD needs a positive rate', async () => {
    await expect(save(uid.finance, { ...base, scope: 'group', amount: '5', currency: 'USD', exchange_rate: '0' })).rejects.toThrow(/Exchange rate/);
  });
});

describe('summary never double counts shared expenses', () => {
  it('group total = sum of expenses; entity filter = that entity share', async () => {
    await q(`delete from expense_allocations; delete from business_expenses;`);
    await save(uid.admin, { ...base, expense_date: new Date().toISOString().slice(0, 10), scope: 'shared', amount: '100' }, [{ entity_id: pets, percentage: 70 }, { entity_id: mart, percentage: 30 }]);
    await save(uid.admin, { ...base, expense_date: new Date().toISOString().slice(0, 10), scope: 'group', amount: '50' });
    const all = (await T.as(uid.admin, () => q(`select public.get_expense_summary(null) s`))).rows[0].s;
    expect(Number(all.monthly_total)).toBe(150);
    const p = (await T.as(uid.admin, () => q(`select public.get_expense_summary($1) s`, [pets]))).rows[0].s;
    expect(Number(p.monthly_total)).toBe(70);
    expect(all.trend).toHaveLength(12);
  });
});

describe('recurring generation', () => {
  const mk = async (name: string, freq: string, start: string, extra: Record<string, unknown> = {}) =>
    (await q(`insert into recurring_expenses (name, scope, entity_id, amount, currency, frequency, custom_interval_days, start_date, next_due_date, end_date)
      values ($1,'entity',$2,10,'GBP',$3,$4,$5,$5,$6) returning id`, [name, pets, freq, extra.interval ?? null, start, extra.end ?? null])).rows[0].id;

  it('is idempotent and never marks anything paid', async () => {
    await q(`delete from expense_allocations; delete from business_expenses; delete from recurring_expenses;`);
    const id = await mk('Hostinger', 'monthly', '2026-01-15');
    const r1 = (await T.as(uid.finance, () => q(`select public.generate_due_recurring_expenses('2026-04-20') r`))).rows[0].r;
    expect(r1.created).toBe(4);
    const r2 = (await T.as(uid.finance, () => q(`select public.generate_due_recurring_expenses('2026-04-20') r`))).rows[0].r;
    expect(r2.created).toBe(0);
    const rows = (await q(`select due_date::text d, payment_status s from business_expenses where recurring_id=$1 order by due_date`, [id])).rows;
    expect(rows.map((x: any) => x.d)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
    expect(rows.every((x: any) => x.s === 'upcoming')).toBe(true);
    expect((await q(`select count(*)::int c from expense_allocations`)).rows[0].c).toBe(4);
    expect((await q(`select next_due_date::text d from recurring_expenses where id=$1`, [id])).rows[0].d).toBe('2026-05-15');
  });
  it('month-end safe (31 Jan -> 28 Feb -> 31 Mar), quarterly, yearly, weekly, custom', async () => {
    await q(`delete from expense_allocations; delete from business_expenses; delete from recurring_expenses;`);
    const m = await mk('M', 'monthly', '2026-01-31');
    const y = await mk('Y', 'yearly', '2024-02-29');
    const qt = await mk('Q', 'quarterly', '2026-01-31');
    const w = await mk('W', 'weekly', '2026-11-01');
    const c = await mk('C', 'custom', '2026-11-01', { interval: 10 });
    await T.as(uid.finance, () => q(`select public.generate_due_recurring_expenses('2027-03-31')`));
    const dates = async (id: string) => (await q(`select due_date::text d from business_expenses where recurring_id=$1 order by due_date`, [id])).rows.map((r: any) => r.d);
    expect((await dates(m)).slice(0, 3)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    expect(await dates(y)).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28']);
    expect(await dates(qt)).toEqual(['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31', '2027-01-31']);
    expect((await dates(w))[1]).toBe('2026-11-08');
    expect((await dates(c)).slice(0, 3)).toEqual(['2026-11-01', '2026-11-11', '2026-11-21']);
  });
  it('stops at end_date and deactivates; skips non-GBP templates without a rate', async () => {
    await q(`delete from expense_allocations; delete from business_expenses; delete from recurring_expenses;`);
    const id = await mk('Ends', 'monthly', '2026-01-01', { end: '2026-02-15' });
    await q(`insert into recurring_expenses (name, scope, amount, currency, frequency, start_date, next_due_date) values ('USD tool','group',5,'USD','monthly','2026-01-01','2026-01-01')`);
    const r = (await T.as(uid.finance, () => q(`select public.generate_due_recurring_expenses('2026-12-31') r`))).rows[0].r;
    expect(r.created).toBe(2); expect(r.skipped_missing_rate).toBe(1);
    expect((await q(`select is_active from recurring_expenses where id=$1`, [id])).rows[0].is_active).toBe(false);
  });
  it('shared templates keep their split', async () => {
    await q(`delete from expense_allocations; delete from business_expenses; delete from recurring_expenses;`);
    await q(`insert into recurring_expenses (name, scope, amount, currency, frequency, start_date, next_due_date, allocations) values ('Shared','shared',90,'GBP','monthly','2026-11-01','2026-11-01', $1::jsonb)`,
      [JSON.stringify([{ entity_id: pets, percentage: 50 }, { entity_id: mart, percentage: 50 }])]);
    await T.as(uid.finance, () => q(`select public.generate_due_recurring_expenses('2026-11-30')`));
    expect((await q(`select count(*)::int c from expense_allocations`)).rows[0].c).toBe(2);
  });
});

describe('statuses, payment, delete', () => {
  it('refresh sets due/overdue, leaves paid and cancelled alone', async () => {
    await q(`delete from expense_allocations; delete from business_expenses;`);
    const mkE = async (status: string, offset: number) => (await q(`insert into business_expenses (name, scope, amount, amount_gbp, expense_date, due_date, payment_status)
      values ('x','group',1,1,current_date, current_date + $1::int, $2) returning id`, [offset, status])).rows[0].id;
    const up = await mkE('upcoming', 3), far = await mkE('upcoming', 20), late = await mkE('upcoming', -2), paid = await mkE('paid', -5), canc = await mkE('cancelled', -5), due = await mkE('due', -1);
    await T.as(uid.finance, () => q(`select public.refresh_expense_statuses()`));
    const st = async (id: string) => (await q(`select payment_status s from business_expenses where id=$1`, [id])).rows[0].s;
    expect([await st(up), await st(far), await st(late), await st(paid), await st(canc), await st(due)]).toEqual(['due', 'upcoming', 'overdue', 'paid', 'cancelled', 'overdue']);
  });
  it('mark paid works; cancelled cannot be paid; viewer cannot', async () => {
    const r = await save(uid.finance, { ...base, scope: 'group', amount: '5' });
    const id = r.rows[0].id;
    await expect(T.as(uid.viewer, () => q(`select public.mark_expense_paid($1)`, [id]))).rejects.toThrow();
    await T.as(uid.finance, () => q(`select public.mark_expense_paid($1, '2026-11-09', 'Card')`, [id]));
    expect((await q(`select payment_status s, payment_method m from business_expenses where id=$1`, [id])).rows[0]).toEqual({ s: 'paid', m: 'Card' });
    const c = await save(uid.finance, { ...base, scope: 'group', amount: '5', payment_status: 'cancelled' });
    await expect(T.as(uid.finance, () => q(`select public.mark_expense_paid($1)`, [c.rows[0].id]))).rejects.toThrow(/cancelled/);
  });
  it('delete needs the delete permission (Finance Manager lacks it, Admin has it)', async () => {
    const r = await save(uid.finance, { ...base, scope: 'group', amount: '5' });
    await expect(T.as(uid.finance, () => q(`select public.delete_expense($1)`, [r.rows[0].id]))).rejects.toThrow(/Not permitted/);
    await T.as(uid.admin, () => q(`select public.delete_expense($1)`, [r.rows[0].id]));
    expect((await q(`select deleted_at is not null d from business_expenses where id=$1`, [r.rows[0].id])).rows[0].d).toBe(true);
  });
});

describe('RLS', () => {
  it('Viewer and HR cannot create; Viewer can read', async () => {
    await expect(save(uid.viewer, { ...base, scope: 'group', amount: '5' })).rejects.toThrow(/Not permitted/);
    await expect(save(uid.hr, { ...base, scope: 'group', amount: '5' })).rejects.toThrow(/Not permitted/);
    await expect(T.as(uid.viewer, () => q(`insert into business_expenses (name, scope, amount, amount_gbp, expense_date) values ('x','group',1,1,current_date)`))).rejects.toThrow();
    const rows = await T.as(uid.viewer, () => q(`select count(*)::int c from business_expenses`));
    expect(rows.rows[0].c).toBeGreaterThan(0);
  });
  it('entity-restricted user only sees their business, group, and shared expenses that include them', async () => {
    await q(`delete from expense_allocations; delete from business_expenses;`);
    await q(`update profiles set restrict_entities = true where id = $1`, [uid.sales]);
    await q(`insert into user_entity_access (user_id, entity_id) values ($1, $2)`, [uid.sales, pets]);
    await q(`update role_permissions set role_id = role_id where false`);
    await q(`insert into role_permissions (role_id, permission_id) select r.id, p.id from roles r, permissions p where r.name='Sales Manager' and p.module='expenses' and p.action in ('view','create') on conflict do nothing`);
    await save(uid.admin, { ...base, name: 'pets', scope: 'entity', entity_id: pets, amount: '1' });
    await save(uid.admin, { ...base, name: 'mart', scope: 'entity', entity_id: mart, amount: '1' });
    await save(uid.admin, { ...base, name: 'group', scope: 'group', amount: '1' });
    await save(uid.admin, { ...base, name: 'shared-with-pets', scope: 'shared', amount: '2' }, [{ entity_id: pets, percentage: 50 }, { entity_id: mart, percentage: 50 }]);
    await save(uid.admin, { ...base, name: 'shared-no-pets', scope: 'shared', amount: '2' }, [{ entity_id: mart, percentage: 50 }, { entity_id: homes, percentage: 50 }]);
    const names = (await T.as(uid.sales, () => q(`select name from business_expenses order by name`))).rows.map((r: any) => r.name);
    expect(names).toEqual(['group', 'pets', 'shared-with-pets']);
    await expect(save(uid.sales, { ...base, scope: 'entity', entity_id: mart, amount: '1' })).rejects.toThrow(/Not permitted/);
    const s = (await T.as(uid.sales, () => q(`select public.get_expense_summary(null) s`))).rows[0].s;
    expect(Number(s.yearly_total)).toBeLessThan(1000);
  });
});
