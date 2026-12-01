import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb, uid } from './helpers/db';
import { auditProduct, buildTasks, seasonalFocus, type Product } from '../supabase/functions/daily-tasks/audit';
import { analyze } from '../supabase/functions/instagram-sync/analyze';

let T: Awaited<ReturnType<typeof createTestDb>>; let ent: string;
beforeAll(async () => {
  T = await createTestDb(); await T.addUsers({ admin: 'Super Admin', viewer: 'Viewer', sales: 'Viewer' });
  ent = (await T.q(`select id from business_entities where name='Zeenex Mart'`)).rows[0].id;
});
const good: Product = { ref: '1', name: 'Cosy Orthopaedic Dog Bed Large Grey', descriptionHtml: '<p>' + 'soft warm comfortable bed for dogs '.repeat(12) + '</p>', metaTitle: 'Cosy Orthopaedic Dog Bed | Zeepets UK', metaDescription: 'A cosy orthopaedic dog bed in grey. Washable cover, non slip base, fast UK delivery and easy returns on every order.', seoReadable: true, tags: ['dog bed'], imageCount: 3, imagesMissingAlt: 0, price: 29.99, category: 'Dog Beds' };

describe('product audit', () => {
  it('a clean product has no findings', () => { expect(auditProduct(good)).toEqual([]); });
  it('flags every small mistake', () => {
    const f = auditProduct({ ...good, name: 'BED  BED', descriptionHtml: '<p>Very comfortble bed 你好</p>', metaTitle: '', metaDescription: null, tags: [], imageCount: 0, price: 0, category: 'Uncategorized' });
    const fields = new Set(f.map((x) => x.field));
    for (const k of ['title', 'description', 'meta_title', 'meta_description', 'tags', 'images', 'price', 'category']) expect(fields.has(k as never)).toBe(true);
    expect(f.some((x) => /comfortble/.test(x.issue))).toBe(true); expect(f.some((x) => /Chinese/.test(x.issue) && x.severity === 'high')).toBe(true);
  });
  it('does not guess meta fields when the store hides them', () => { expect(auditProduct({ ...good, seoReadable: false, metaTitle: null, metaDescription: null })).toEqual([]); });
  it('builds a checklist with fixes per store and seasonal wording', () => {
    const d = new Date('2026-12-01T12:00:00Z'); expect(seasonalFocus(d).event).toMatch(/Christmas/);
    const t = buildTasks({ date: d, entities: [{ id: 'e1', name: 'Zeepets', platform: 'shopify' }], findings: [{ entity_id: 'e1', product_name: 'Bed', field: 'meta_title', issue: 'Meta title is missing', severity: 'medium' }], instagram: true, igUsernames: [] });
    expect(t.some((x) => x.category === 'seo' && /Zeepets/.test(x.title))).toBe(true); expect(t.filter((x) => x.category === 'social').length).toBeGreaterThanOrEqual(3);
    expect(new Set(t.map((x) => x.dedupe_key)).size).toBe(t.length);
  });
});

describe('tasks and findings in the database', () => {
  it('tasks are created once per day and only the assignee can tick them', async () => {
    const mk = () => T.as(uid.admin, async () => (await T.q(`select staff_tasks_upsert($1, current_date, $2::jsonb) n`, [uid.sales, JSON.stringify([{ category: 'seo', title: 'Fix SEO', dedupe_key: 'k1' }])])).rows[0].n);
    await mk(); await mk();
    expect((await T.q(`select count(*)::int c from staff_tasks`)).rows[0].c).toBe(1);
    const id = (await T.q(`select id from staff_tasks`)).rows[0].id;
    await expect(T.as(uid.viewer, () => T.q(`select staff_task_set($1,'done')`, [id]))).rejects.toThrow(/Not permitted/);
    await T.as(uid.sales, () => T.q(`select staff_task_set($1,'done')`, [id]));
    expect((await T.q(`select status from staff_tasks`)).rows[0].status).toBe('done');
    await expect(T.as(uid.viewer, () => T.q(`select staff_tasks_upsert($1, current_date, '[]'::jsonb)`, [uid.sales]))).rejects.toThrow(/Not permitted/);
  });
  it('a viewer only sees their own tasks', async () => {
    expect((await T.as(uid.viewer, async () => (await T.q(`select count(*)::int c from staff_tasks`)).rows[0].c))).toBe(0);
    expect((await T.as(uid.sales, async () => (await T.q(`select count(*)::int c from staff_tasks`)).rows[0].c))).toBe(1);
  });
  it('a re-check marks vanished issues as fixed and reopens returning ones', async () => {
    const f = (issue: string) => ({ product_ref: '9', product_name: 'Lamp', field: 'tags', issue, severity: 'medium' });
    const apply = (list: unknown[]) => T.as(uid.admin, async () => (await T.q(`select store_findings_apply($1,'woocommerce',$2::jsonb) r`, [ent, JSON.stringify(list)])).rows[0].r);
    await apply([f('No product tags')]); const r2 = await apply([]);
    expect(r2.fixed).toBe(1); expect((await T.q(`select status from store_findings`)).rows[0].status).toBe('fixed');
    await apply([f('No product tags')]); expect((await T.q(`select status from store_findings`)).rows[0].status).toBe('open');
  });
  it('instagram tokens are never readable directly', async () => {
    await T.as(uid.admin, () => T.q(`select social_save_connection('instagram','zeepets','123','secret-token', now() + interval '60 days', null)`));
    await expect(T.as(uid.admin, () => T.q(`select count(*)::int c from social_connections`))).rejects.toThrow(/permission denied/);
    await expect(T.as(uid.viewer, () => T.q(`select * from social_get_connections('instagram')`))).rejects.toThrow(/Not permitted/);
    expect((await T.as(uid.viewer, async () => (await T.q(`select * from social_status()`)).rows)).map((x: { username: string }) => x.username)).toEqual(['zeepets']);
    expect((await T.as(uid.admin, async () => (await T.q(`select access_token from social_get_connections('instagram')`)).rows[0].access_token))).toBe('secret-token');
  });
});

describe('instagram analysis', () => {
  it('finds the best format and gives plain advice', () => {
    const now = new Date('2026-12-01T12:00:00Z'); const mk = (i: number, reel: boolean, likes: number) => ({ id: String(i), media_type: reel ? 'VIDEO' : 'IMAGE', media_product_type: reel ? 'REELS' : 'FEED', timestamp: new Date(now.getTime() - i * 3 * 864e5).toISOString(), like_count: likes, comments_count: 0, reach: 500, saved: 0, caption: 'nice' });
    const r = analyze({ username: 'x', followers_count: 1000 }, [mk(1, true, 80), mk(2, true, 70), mk(3, false, 10), mk(4, false, 12), mk(5, false, 8)], {}, now) as { recommendations: string[]; by_type: { type: string }[] };
    expect(r.by_type[0].type).toBe('Reel'); expect(r.recommendations.join(' ')).toMatch(/Reels perform best/); expect(r.recommendations.join(' ')).toMatch(/comments/i);
  });
  it('handles an account with no posts', () => { expect((analyze({ username: 'x' }, []) as { posts: number }).posts).toBe(0); });
});
