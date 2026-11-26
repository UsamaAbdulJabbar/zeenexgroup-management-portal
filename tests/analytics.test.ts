import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';

let T: Awaited<ReturnType<typeof createTestDb>>;
let pets = '', mart = '';

async function order(entity: string, no: string, date: string, o: { net: number; profit: number; status?: string; archived?: boolean; mdr?: number; fees?: number; qty?: number; gross?: number }) {
  const r = await T.q(
    `insert into public.sales_orders (entity_id, order_number, order_date, exchange_rate, order_status, is_archived, gross_sales, net_sales_revenue,
       order_profit, loss_amount, mdr_amount, total_payment_fees, supplier_product_cost, supplier_shipping_cost, product_subtotal, platform)
     values ($1,$2,$3,0.75,$4,$5,$6,$7,$8,$9,$10,$11,5,2,$6,'shopify') returning id`,
    [entity, no, date, o.status ?? 'completed', o.archived ?? false, o.gross ?? o.net, o.net, o.profit, o.profit < 0 ? -o.profit : 0, o.mdr ?? 0, o.fees ?? 0]);
  await T.q(`insert into public.order_items (order_id, product_name, sku, quantity, unit_price) values ($1,'Dog Bed','SKU-1',$2,10)`, [r.rows[0].id, o.qty ?? 1]);
}

beforeAll(async () => {
  T = await createTestDb();
  await T.addUsers({ finance: 'Finance Manager', sales: 'Sales Manager', viewer: 'Viewer' });
  pets = (await T.q(`select id from public.business_entities where name='Zeepets'`)).rows[0].id;
  mart = (await T.q(`select id from public.business_entities where name='Zeenex Mart'`)).rows[0].id;
  await order(pets, 'P-1', '2026-11-01', { net: 100, profit: 20, mdr: 3, fees: 4, qty: 2 });   // first day (inclusive)
  await order(pets, 'P-2', '2026-11-30', { net: 50, profit: -5, mdr: 1.5, fees: 2.5 });          // last day (inclusive)
  await order(pets, 'P-3', '2026-12-01', { net: 999, profit: 999 });                              // outside
  await order(pets, 'P-4', '2026-11-10', { net: 500, profit: 500, status: 'cancelled' });         // cancelled -> excluded
  await order(pets, 'P-5', '2026-11-11', { net: 500, profit: 500, archived: true });              // archived -> excluded
  await order(mart, 'M-1', '2026-11-15', { net: 200, profit: 40, mdr: 4, fees: 4 });
  // expenses + allocations
  const cat = (await T.q(`select id from public.expense_categories where name='Domain'`)).rows[0].id;
  const hosting = (await T.q(`select id from public.expense_categories where name='Hosting'`)).rows[0].id;
  const ex = async (name: string, c: string, ent: string | null, amt: number, date: string, due: string | null, status: string, rec = false) => {
    const r = await T.q(`insert into public.business_expenses (name, category_id, scope, entity_id, amount, amount_gbp, expense_date, due_date, payment_status, is_recurring)
      values ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9) returning id`, [name, c, ent ? 'entity' : 'group', ent, amt, date, due, status, rec]);
    return r.rows[0].id as string;
  };
  const e1 = await ex('Domain renewal', cat, pets, 12, '2026-11-05', '2026-11-20', 'upcoming');
  await T.q(`insert into public.expense_allocations (expense_id, entity_id, percentage, amount_gbp) values ($1,$2,100,12)`, [e1, pets]);
  const e2 = await ex('Hostinger', hosting, null, 30, '2026-11-06', '2026-11-25', 'upcoming', true);
  await T.q(`insert into public.expense_allocations (expense_id, entity_id, percentage, amount_gbp) values ($1,$2,50,15),($1,$3,50,15)`, [e2, pets, mart]);
  // shareholders
  const s1 = (await T.q(`insert into public.shareholders (full_name) values ('Ali') returning id`)).rows[0].id;
  const a1 = (await T.q(`insert into public.profit_allocations (period_month, party_type, shareholder_id, percentage, net_distributable_profit, calculated_amount, approved_amount, status)
     values ('2026-11-01','shareholder',$1,25,400,100,100,'approved') returning id`, [s1])).rows[0].id;
  await T.q(`insert into public.shareholder_payments (shareholder_id, allocation_id, amount) values ($1,$2,30)`, [s1, a1]);
  await T.q(`insert into public.profit_allocations (period_month, party_type, percentage, net_distributable_profit, calculated_amount, status)
     values ('2026-10-01','reserve',50,200,100,'calculated'), ('2026-11-01','reserve',50,400,200,'calculated')`);
  // restricted user: Sales Manager who may only see Zeenex Mart
  await T.q(`update public.profiles set restrict_entities = true where id = $1`, [uid.sales]);
  await T.q(`insert into public.user_entity_access (user_id, entity_id) values ($1,$2)`, [uid.sales, mart]);
});

const NOV = ['2026-11-01', '2026-11-30'];

describe('trend series', () => {
  it('aggregates totals with inclusive boundaries, excluding cancelled/archived/outside', async () => {
    const r = await T.q(`select * from public.get_trend_series($1,$2,null,'day')`, NOV);
    expect(r.rows.map((x) => String(x.period).slice(0, 10))).toEqual(['2026-11-01', '2026-11-15', '2026-11-30']);
    expect(r.rows.reduce((s, x) => s + Number(x.net_revenue), 0)).toBe(350);
    expect(r.rows.reduce((s, x) => s + Number(x.order_profit), 0)).toBe(55);
  });
  it('monthly grain + entity filter', async () => {
    const r = await T.q(`select * from public.get_trend_series($1,$2,$3,'month')`, [...NOV, pets]);
    expect(r.rows).toHaveLength(1);
    expect(Number(r.rows[0].net_revenue)).toBe(150); expect(Number(r.rows[0].mdr)).toBe(4.5); expect(Number(r.rows[0].other_fees)).toBe(2);
    expect(Number(r.rows[0].total_fees)).toBe(6.5); expect(r.rows[0].orders).toBe(2);
  });
  it('rejects an unsupported grain', async () => { await expect(T.q(`select * from public.get_trend_series($1,$2,null,'year')`, NOV)).rejects.toThrow(/Unsupported grain/); });
  it('matches get_period_kpis (dashboard = performance page)', async () => {
    const k = (await T.q(`select public.get_period_kpis($1,$2,null) as k`, NOV)).rows[0].k;
    expect(Number(k.net_sales_revenue)).toBe(350); expect(Number(k.order_profit)).toBe(55); expect(k.total_orders).toBe(3);
  });
  it('splits by entity', async () => {
    const r = await T.q(`select entity_name, sum(net_revenue) rev from public.get_entity_trend_series($1,$2,'month') group by 1 order by 1`, NOV);
    expect(r.rows.map((x) => [x.entity_name, Number(x.rev)])).toEqual([['Zeenex Mart', 200], ['Zeepets', 150]]);
  });
});

describe('table rows', () => {
  it('returns spec columns, total_count, pagination and sorting', async () => {
    const all = await T.q(`select * from public.get_sales_performance_rows($1,$2,null,null,'net_profit','desc',2,0)`, NOV);
    expect(all.rows).toHaveLength(2); expect(Number(all.rows[0].total_count)).toBe(3);
    expect(all.rows.map((x) => x.order_number)).toEqual(['M-1', 'P-1']);
    const p2 = await T.q(`select * from public.get_sales_performance_rows($1,$2,null,null,'net_profit','desc',2,2)`, NOV);
    expect(p2.rows.map((x) => x.order_number)).toEqual(['P-2']);
    const r = all.rows.find((x) => x.order_number === 'P-1')!;
    expect(Number(r.quantity)).toBe(2); expect(Number(r.mdr)).toBe(3); expect(Number(r.processing_fee)).toBe(1);
    expect(Number(r.total_costs)).toBe(5 + 2 + 4);
  });
  it('searches by order number / product, escapes wildcards, and filters by result/status/entity', async () => {
    const s = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,'p-2')`, NOV); expect(s.rows).toHaveLength(1);
    const prod = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,'dog bed')`, NOV); expect(prod.rows).toHaveLength(3);
    const wild = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,'%')`, NOV); expect(wild.rows).toHaveLength(0);
    const loss = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,null,'order_date','asc',25,0,null,null,'loss')`, NOV); expect(loss.rows.map((x) => x.order_number)).toEqual(['P-2']);
    const ent = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,$3)`, [...NOV, mart]); expect(ent.rows.map((x) => x.order_number)).toEqual(['M-1']);
    const st = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,null,'order_date','desc',25,0,'cancelled')`, NOV); expect(st.rows).toHaveLength(0);
  });
  it('ignores an unknown sort column instead of injecting it', async () => {
    const r = await T.q(`select order_number from public.get_sales_performance_rows($1,$2,null,null,'order_date; drop table sales_orders','desc')`, NOV);
    expect(r.rows).toHaveLength(3);
  });
});

describe('distribution, monthly, losses', () => {
  it('profit distribution buckets count every non-excluded order once', async () => {
    const r = await T.q(`select * from public.get_profit_distribution($1,$2)`, NOV);
    expect(r.rows).toHaveLength(7); expect(r.rows.reduce((s, x) => s + x.orders, 0)).toBe(3);
    expect(r.rows.find((x) => x.bucket_order === 2)!.orders).toBe(1);   // -5
    expect(r.rows.find((x) => x.bucket_order === 6)!.orders).toBe(1);   // 40
  });
  it('monthly revenue returns 12 zero-filled months ending at p_to', async () => {
    const r = await T.q(`select * from public.get_monthly_revenue('2026-11-18')`);
    expect(r.rows).toHaveLength(12); expect(String(r.rows[0].month).slice(0, 10)).toBe('2025-12-01');
    expect(Number(r.rows[11].net_revenue)).toBe(350); expect(Number(r.rows[0].net_revenue)).toBe(0);
  });
  it('loss-making orders', async () => {
    const r = await T.q(`select * from public.get_loss_making_orders($1,$2)`, NOV);
    expect(r.rows.map((x) => x.order_number)).toEqual(['P-2']); expect(Number(r.rows[0].loss_amount)).toBe(5);
  });
});

describe('expenses & shareholders', () => {
  it('expense breakdown counts shared expenses once via allocations', async () => {
    const r = await T.q(`select * from public.get_expense_breakdown($1,$2)`, NOV);
    expect(r.rows.map((x) => [x.category, Number(x.amount)])).toEqual([['Hosting', 30], ['Domain', 12]]);
    const one = await T.q(`select * from public.get_expense_breakdown($1,$2,$3)`, [...NOV, mart]);
    expect(one.rows.map((x) => [x.category, Number(x.amount)])).toEqual([['Hosting', 15]]);
  });
  it('upcoming expenses classify domain vs subscription and honour the window', async () => {
    const r = await T.q(`select name, kind from public.get_upcoming_expenses(100000)`);
    expect(r.rows).toEqual([{ name: 'Domain renewal', kind: 'domain' }, { name: 'Hostinger', kind: 'subscription' }]);
    expect((await T.q(`select * from public.get_upcoming_expenses(0) where due_date > current_date`)).rows).toHaveLength(0);
  });
  it('pending payments = approved minus paid', async () => {
    const r = await T.q(`select * from public.get_pending_shareholder_payments()`);
    expect(r.rows).toHaveLength(1); expect(Number(r.rows[0].outstanding)).toBe(70);
  });
  it('distribution and reserve overview', async () => {
    const d = await T.q(`select * from public.get_shareholder_distribution('2026-10-01','2026-11-30')`);
    expect(d.rows.map((x) => [x.party_label, Number(x.calculated)])).toEqual([['Business reserve', 300], ['Ali', 100]]);
    expect(Number(d.rows[1].paid)).toBe(30);
    const r = await T.q(`select * from public.get_reserve_overview('2026-11-01','2026-11-30')`);
    expect(r.rows.map((x) => [Number(x.reserve_amount), Number(x.cumulative)])).toEqual([[200, 300]]);
  });
});

describe('RLS applies to every RPC', () => {
  it('an entity-restricted user only sees their business', async () => {
    await T.as(uid.sales, async () => {
      const t = await T.q(`select * from public.get_trend_series($1,$2)`, NOV);
      expect(t.rows.reduce((s, x) => s + Number(x.net_revenue), 0)).toBe(200);
      const rows = await T.q(`select order_number from public.get_sales_performance_rows($1,$2)`, NOV);
      expect(rows.rows.map((x) => x.order_number)).toEqual(['M-1']);
      const k = (await T.q(`select public.get_period_kpis($1,$2,null) as k`, NOV)).rows[0].k;
      expect(k.total_orders).toBe(1);
    });
  });
  it('a user without permissions on shareholders/expenses gets empty results, not errors', async () => {
    await T.as(uid.sales, async () => {
      expect((await T.q(`select * from public.get_pending_shareholder_payments()`)).rows).toHaveLength(0);
      expect((await T.q(`select * from public.get_expense_breakdown($1,$2)`, NOV)).rows).toHaveLength(0);
    });
  });
  it('an inactive/unknown caller sees nothing', async () => {
    await T.as(null, async () => { expect((await T.q(`select * from public.get_trend_series($1,$2)`, NOV)).rows).toHaveLength(0); });
  });
});
