import { supabase } from '@/services/supabase/client';

export interface Template { id: string; entity_id: string; name: string; subject: string; preheader: string; html: string; design: { pdf_path?: string; pdf_name?: string; width?: number; cuts?: number[]; links?: import('./layout').Link[]; mode?: 'pdf' | 'html'; address?: string }; updated_at: string }
export interface Contact { id: string; entity_id: string; email: string; full_name: string; source: string; subscribed: boolean; unsubscribed_at: string | null; created_at: string }
export interface Campaign { id: string; entity_id: string; template_id: string | null; name: string; subject: string; status: 'draft' | 'sending' | 'paused' | 'done' | 'cancelled'; total: number; sent: number; failed: number; created_at: string }
export interface MailStatus { entity_id: string; from_name: string; from_email: string; reply_to: string | null; smtp_host: string; smtp_port: number; smtp_user: string; address_footer: string; last_test_at: string | null; last_test_ok: boolean | null; last_test_error: string | null }

export const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
/** supabase-js hides the body of non-2xx answers: read the real message out of it. */
export async function fnError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.text === 'function') { try { const t = await ctx.text(); try { const j = JSON.parse(t) as { error?: string }; return String(j.error ?? t).slice(0, 400); } catch { return `${ctx.status}: ${t}`.slice(0, 400); } } catch { /* fall through */ } }
  return (error as Error).message;
}
export async function callFn<T = Record<string, unknown>>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw new Error(await fnError(error));
  if (data && (data as { ok?: boolean }).ok === false) throw new Error(String((data as { error?: string }).error ?? 'Failed'));
  return data as T;
}
export const publicUrl = (path: string) => supabase.storage.from('email-assets').getPublicUrl(path).data.publicUrl;
