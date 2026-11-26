import { createClient } from '@supabase/supabase-js';
import { env } from '@/config/env';

// When env vars are missing we still create a (never-used) client so imports don't crash;
// the app shows a "configuration missing" screen instead of pretending to work.
export const supabase = createClient(
  env.isConfigured ? env.supabaseUrl : 'http://localhost:54321',
  env.isConfigured ? env.supabaseAnonKey : 'not-configured-anon-key-placeholder',
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
);

/** Turns a Supabase/Postgres error into a message that is safe and readable for users. */
export function errorMessage(e: unknown): string {
  const m = (e as { message?: string })?.message ?? 'Something went wrong';
  if (/Not permitted/i.test(m)) return 'You do not have permission to do that.';
  if (/business_entities_name_uq|duplicate key/i.test(m)) return 'A record with that name already exists.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Cannot reach the server. Check your connection and Supabase URL.';
  return m;
}
