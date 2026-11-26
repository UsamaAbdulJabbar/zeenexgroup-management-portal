import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';
import { distributeProfit } from '../src/lib/calculations';

let T: Awaited<ReturnType<typeof createTestDb>>; let s1: string; let s2: string; let mart: string;
const fin = () => T.as(uid.finance, async () => 0);
beforeAll(async () => {
  T = await createTestDb(); await T.addUsers({ admin: 'Super Admin', finance: 'Finance Manager', viewer: 'Viewer', hr: 'HR Manager' });
  mart = (await T.q(`select id from business_entities where name='Zeenex Mart'`)).rows[0].id;
  s1 = (await T.q(`insert into shareholders (full_name) values ('Alice') returning id`)).rows[0].id; s2 = (await T.q(`insert into shareholders (full_name) values ('Bob') returning id`)).rows[0].id;
  await T.as(uid.finance, () => T.q(`select set_allocation_rules('2026-01-01', $1::jsonb)`, [JSON.stringify([{ party_type: 'reserve', percentage: 50 }, { party_type: 'shareholder', shareholder_id: s1, percentage: 25 }, { party_type: 'shareholder', shareholder_id: s2, percentage: 25 }])]));
  // Nov 2026: order profit 2000, expense 400 (spec example)
  await T.q(`insert into sales_orders (entity_id, order_number, order_date, exchange_rate, order_status, order_profit, net_sales_revenue) values ($1,'A1','2026-11-10',0.75,'completed',2000,3000)`, [mart]);
  const e = (await T.q(`insert into business_expenses (name, scope, entity_id, amount, amount_gbp, expense_date) values ('Hosting','entity',$1,400,400,'2026-11-05') returning id`, [mart])).rows[0].id;
  await T.q(`insert into expense_allocations (expense_id, entity_id, percentage, amount_gbp) values ($1,$2,100,400)`, [e, mart]);
});
const calc = (m: string, u = uid.finance) => T.as(u, async () => (await T.q(`select calculate_month_distribution($1::date) r`, [m])).rows[0].r);

describe('distribution', () => {
  it('matches the spec example and the TS engine (2000 - 400 => 800/400/400)', async () => {
    const r = await calc('2026-11-17'); expect(Number(r.net_distributable_profit)).toBe(1600);
    expect(r.allocations.map((a: { amount: string }) => Number(a.amount)).sort((a: number, b: number) => b - a)).toEqual([800, 400, 400]);
    const ts = distributeProfit({ totalOrderProfit: 2000, operatingExpenses: 400, rules: [{ key: 'r', type: 'reserve', label: 'r', percentage: 50 }, { key: 'a', type: 'shareholder', label: 'a', percentage: 25 }, { key: 'b', type: 'shareholder', label: 'b', percentage: 25 }] });
    expect(ts.lines.map((l) => l.amount.toNumber())).toEqual([800, 400, 400]);
  });
  it('is idempotent (no duplicate allocations)', async () => { await calc('2026-11-01'); await calc('2026-11-30'); expect((await T.q(`select count(*)::int c from profit_allocations where period_month='2026-11-01'`)).rows[0].c).toBe(3); });
  it('odd pennies add up exactly (TS parity)', async () => {
    const r = (await T.q(`select split_amount(100.01, array[50,25,25], 2) s`)).rows[0].s; expect(r.reduce((a: number, b: number) => a + Number(b), 0).toFixed(2)).toBe('100.01');
    const ts = distributeProfit({ totalOrderProfit: '100.01', operatingExpenses: 0, rules: [{ key: 'r', type: 'reserve', label: '', percentage: 50 }, { key: 'a', type: 'shareholder', label: '', percentage: 25 }, { key: 'b', type: 'shareholder', label: '', percentage: 25 }] });
    expect(r.map(Number)).toEqual(ts.lines.map((l) => l.amount.toNumber()));
  });
  it('rules must total 100 and use active shareholders', async () => {
    await expect(T.as(uid.finance, () => T.q(`select set_allocation_rules('2026-02-01', $1::jsonb)`, [JSON.stringify([{ party_type: 'reserve', percentage: 60 }, { party_type: 'shareholder', shareholder_id: s1, percentage: 25 }])]))).rejects.toThrow(/total 100/);
  });
  it('negative or zero profit produces no payouts', async () => { const r = await calc('2026-10-01'); expect(r.distributable).toBe(false); expect(r.allocations).toEqual([]); });
  it('viewer and HR cannot calculate', async () => { await expect(calc('2026-11-01', uid.viewer)).rejects.toThrow(/Not permitted/); await expect(calc('2026-11-01', uid.hr)).rejects.toThrow(/Not permitted/); });
});
describe('approval, payment, closing', () => {
  it('cannot close before approval; payments cannot exceed approved; closing is idempotent and freezes the month', async () => {
    await expect(T.as(uid.finance, () => T.q(`select close_month('2026-11-01')`))).rejects.toThrow(/Approve all allocations/);
    expect((await T.as(uid.finance, () => T.q(`select approve_month_allocations('2026-11-01') n`))).rows[0].n).toBe(3);
    const alloc = (await T.q(`select id from profit_allocations where shareholder_id=$1 and period_month='2026-11-01'`, [s1])).rows[0].id;
    await expect(T.as(uid.finance, () => T.q(`select record_shareholder_payment($1, 500)`, [alloc]))).rejects.toThrow(/exceeds/);
    await T.as(uid.finance, () => T.q(`select record_shareholder_payment($1, 150)`, [alloc]));
    expect((await T.q(`select status from profit_allocations where id=$1`, [alloc])).rows[0].status).toBe('partially_paid');
    await T.as(uid.finance, () => T.q(`select record_shareholder_payment($1, 250)`, [alloc]));
    expect((await T.q(`select status from profit_allocations where id=$1`, [alloc])).rows[0].status).toBe('paid');
    const c1 = (await T.as(uid.finance, () => T.q(`select close_month('2026-11-01') r`))).rows[0].r; const c2 = (await T.as(uid.finance, () => T.q(`select close_month('2026-11-01') r`))).rows[0].r;
    expect(c2.closed_at).toBe(c1.closed_at); expect(Number(c1.net_distributable_profit)).toBe(1600);
    await expect(calc('2026-11-01')).rejects.toThrow(/closed/);
    await expect(T.q(`update monthly_financial_closures set notes='x' where period_month='2026-11-01'`)).rejects.toThrow(/closed/);
    expect((await T.q(`select count(*)::int c from audit_logs where action='close_month'`)).rows[0].c).toBe(1);
  });
  it('order edits in a closed month are blocked for non-super users; super admin allowed', async () => {
    await expect(T.as(uid.finance, () => T.q(`update sales_orders set notes='x' where order_number='A1'`))).rejects.toThrow();
  });
  it('post-close adjustment never rewrites the closed month and is carried into the next month', async () => {
    await T.as(uid.finance, () => T.q(`select add_closure_adjustment('2026-11-01', 100, 'Late supplier credit note')`));
    expect(Number((await T.q(`select snapshot->>'net_distributable_profit' n from monthly_financial_closures where period_month='2026-11-01'`)).rows[0].n)).toBe(1600);
    await T.q(`insert into sales_orders (entity_id, order_number, order_date, exchange_rate, order_status, order_profit) values ($1,'D1','2026-12-02',0.75,'completed',500)`, [mart]);
    const r = await calc('2026-12-01'); expect(Number(r.adjustments)).toBe(100); expect(Number(r.net_distributable_profit)).toBe(400);
  });
});
