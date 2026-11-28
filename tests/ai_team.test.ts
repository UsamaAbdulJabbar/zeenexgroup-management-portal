import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';

let T: Awaited<ReturnType<typeof createTestDb>>; let mart: string;
beforeAll(async () => {
  T = await createTestDb(); await T.addUsers({ admin: 'Super Admin', viewer: 'Viewer' });
  mart = (await T.q(`select id from business_entities where name='Zeenex Mart'`)).rows[0].id;
  const o = (id: string, n: string, profit: number) => T.q(`insert into sales_orders (id, entity_id, order_number, order_date, exchange_rate, order_status, order_profit) values ($1,$2,$3,current_date,1,'completed',$4)`, [id, mart, n, profit]);
  await o('00000000-0000-0000-0000-0000000000a1', 'A1', -10); await o('00000000-0000-0000-0000-0000000000a2', 'A2', 30);
  await T.q(`insert into order_items (order_id, product_name, quantity, unit_price, line_subtotal) values
    ('00000000-0000-0000-0000-0000000000a1','Dog Bed',1,20,20), ('00000000-0000-0000-0000-0000000000a2','Dog Bed',1,20,20), ('00000000-0000-0000-0000-0000000000a2','Lamp',1,60,60)`);
});
const save = (u: string, agent = 'finance') => T.as(u, async () => (await T.q(`select ai_save_report($1, current_date, 'T', 'S', 'B', '{}'::jsonb, $2::jsonb, $3::jsonb) id`, [agent, JSON.stringify([{ kind: 'remove_product', title: 'Drop X', detail: 'loses money' }]), JSON.stringify([{ platform: 'instagram', topic: 't', caption: 'c' }])])).rows[0].id);

describe('ai team', () => {
  it('only Settings editors can save reports', async () => { await expect(save(uid.viewer)).rejects.toThrow(/Not permitted/); expect(await save(uid.admin)).toBeTruthy(); });
  it('a re-run replaces pending items but keeps decided ones', async () => {
    const id = await save(uid.admin, 'operations');
    const p = (await T.q(`select id from ai_proposals where report_id = $1`, [id])).rows[0].id;
    await T.as(uid.admin, () => T.q(`select ai_decide_proposal($1,'approved')`, [p]));
    await save(uid.admin, 'operations');
    const r = (await T.q(`select status, count(*)::int c from ai_proposals where report_id = $1 group by status order by status`, [id])).rows;
    expect(r).toEqual([{ status: 'approved', c: 1 }, { status: 'pending', c: 1 }]);
    expect((await T.q(`select count(*)::int c from ai_content_items where report_id = $1`, [id])).rows[0].c).toBe(1);
  });
  it('viewer cannot decide proposals', async () => { const p = (await T.q(`select id from ai_proposals limit 1`)).rows[0].id; await expect(T.as(uid.viewer, () => T.q(`select ai_decide_proposal($1,'done')`, [p]))).rejects.toThrow(/Not permitted/); });
  it('shares order profit across lines by value (estimate)', async () => {
    const r = (await T.as(uid.admin, async () => (await T.q(`select product, orders, est_profit::float p, loss_orders from ai_product_performance(current_date - 1, current_date) order by product`)).rows));
    // A1: Dog Bed alone, -10. A2: 30 split 20/60 => Dog Bed 7.5, Lamp 22.5. Dog Bed = -2.5
    expect(r).toEqual([{ product: 'Dog Bed', orders: 2, p: -2.5, loss_orders: 1 }, { product: 'Lamp', orders: 1, p: 22.5, loss_orders: 0 }]);
  });
  it('ops snapshot returns counts', async () => { const s = (await T.as(uid.admin, async () => (await T.q(`select ai_ops_snapshot() s`)).rows[0].s)); expect(s.orders_last_30_days).toBe(2); expect(s.loss_making_orders_30d).toBe(1); });
});
