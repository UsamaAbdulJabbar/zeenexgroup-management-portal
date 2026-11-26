import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';

const MIG = path.resolve(__dirname, '../../supabase/migrations');
const SEED = path.resolve(__dirname, '../../supabase/seed/initial_entities.sql');

export const uid = {
  admin: '00000000-0000-0000-0000-000000000001', // first user created => active Super Admin
  finance: '00000000-0000-0000-0000-000000000002',
  hr: '00000000-0000-0000-0000-000000000003',
  viewer: '00000000-0000-0000-0000-000000000004',
  sales: '00000000-0000-0000-0000-000000000005',
};

/** In-memory Postgres with a stub of Supabase's auth schema, ALL migrations applied (storage skipped) and the starter seed. */
export async function createTestDb(opts: { seed?: boolean } = {}) {
  const db = new PGlite({ parsers: { 1082: (v: string) => v } });  // DATE columns as 'YYYY-MM-DD' strings
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  for (const f of fs.readdirSync(MIG).filter((f) => f.endsWith('.sql') && !f.includes('storage')).sort()) {
    try { await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8')); }
    catch (e) { throw new Error(`Migration ${f} failed: ${(e as Error).message}`); }
  }
  if (opts.seed !== false) await db.exec(fs.readFileSync(SEED, 'utf8'));

  /** Create auth users in order (the first becomes Super Admin) and assign roles by name to the rest. */
  async function addUsers(roles: Partial<Record<keyof typeof uid, string>>) {
    for (const [k, id] of Object.entries(uid)) {
      await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@test.local`]);
    }
    for (const [k, roleName] of Object.entries(roles)) {
      await db.query(`update public.profiles set is_active = true, role_id = (select id from public.roles where name = $2) where id = $1`, [uid[k as keyof typeof uid], roleName]);
    }
  }
  /** Run fn as an authenticated user (RLS applies). */
  async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role authenticated;`);
    try { return await fn(); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
  }
  return { db, addUsers, as, q: async (sql: string, params: unknown[] = []) => (params.length === 0 && sql.trim().replace(/;\s*$/, '').includes(';') ? (await db.exec(sql), { rows: [] as any[] }) : db.query<any>(sql, params)) };
}
