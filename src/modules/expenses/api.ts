import { supabase } from '@/services/supabase/client';
export type N = string | number;
export const STATUSES = ['upcoming', 'due', 'paid', 'overdue', 'cancelled'] as const;
export const FREQS = ['weekly', 'monthly', 'quarterly', 'yearly', 'custom'] as const;
export const SCOPES = [['entity', 'One business'], ['shared', 'Shared between businesses'], ['group', 'Whole Zeenex Group']] as const;
export interface Category { id: string; name: string; is_system: boolean; is_active: boolean }
export interface Expense { id: string; name: string; category_id: string | null; scope: 'entity' | 'shared' | 'group'; entity_id: string | null; description: string | null; amount: N; currency: string; exchange_rate: N; amount_gbp: N;
  expense_date: string; due_date: string | null; payment_date: string | null; payment_method: string | null; is_recurring: boolean; payment_status: string; receipt_path: string | null; notes: string | null;
  category: { name: string } | null; entity: { name: string } | null }
export interface Recurring { id: string; name: string; category_id: string | null; scope: 'entity' | 'shared' | 'group'; entity_id: string | null; amount: N; currency: string; frequency: string; custom_interval_days: number | null; start_date: string; next_due_date: string; end_date: string | null; is_active: boolean; allocations: unknown; category: { name: string } | null }
export interface Summary { monthly_total: N; yearly_total: N; paid: N; unpaid: N; overdue: N; upcoming_30: N; by_category: { name: string; amount: N }[]; by_entity: { name: string; amount: N }[]; trend: { month: string; amount: N }[] }
export interface ExpFilters { search: string; entity: string; category: string; status: string; kind: string; from: string; to: string }
export const emptyFilters: ExpFilters = { search: '', entity: '', category: '', status: '', kind: '', from: '', to: '' };

const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
export const listCategories = async () => ok(await supabase.from('expense_categories').select('*').order('name')) as Category[];
export const summary = async (entity: string | null) => ok(await supabase.rpc('get_expense_summary', { p_entity: entity })) as Summary;
export async function listExpenses(f: ExpFilters, page: number, size: number) {
  let q = supabase.from('business_expenses').select('*, category:expense_categories(name), entity:business_entities(name)', { count: 'exact' }).is('deleted_at', null);
  if (f.search) q = q.ilike('name', `%${f.search.replace(/[%_]/g, '')}%`);
  if (f.entity) q = q.eq('entity_id', f.entity); if (f.category) q = q.eq('category_id', f.category); if (f.status) q = q.eq('payment_status', f.status);
  if (f.kind) q = q.eq('is_recurring', f.kind === 'recurring'); if (f.from) q = q.gte('expense_date', f.from); if (f.to) q = q.lte('expense_date', f.to);
  const { data, error, count } = await q.order('expense_date', { ascending: false }).range((page - 1) * size, page * size - 1);
  if (error) throw new Error(error.message); return { rows: (data ?? []) as unknown as Expense[], total: count ?? 0 };
}
export async function listAllForExport(f: ExpFilters) { const out: Expense[] = []; for (let p = 1; p <= 20; p++) { const r = await listExpenses(f, p, 500); out.push(...r.rows); if (r.rows.length < 500) break; } return out; }
export const saveExpense = async (id: string | null, p: Record<string, unknown>, alloc: unknown[] | null) => ok(await supabase.rpc('save_expense', { p_id: id, p, p_allocations: alloc })) as string;
export const markPaid = async (id: string, date: string, method: string) => ok(await supabase.rpc('mark_expense_paid', { p_id: id, p_date: date, p_method: method || null }));
export const deleteExpense = async (id: string) => ok(await supabase.rpc('delete_expense', { p_id: id }));
export const cancelExpense = async (id: string) => ok(await supabase.from('business_expenses').update({ payment_status: 'cancelled' }).eq('id', id));
export const refreshStatuses = async () => ok(await supabase.rpc('refresh_expense_statuses'));
export const generateRecurring = async () => ok(await supabase.rpc('generate_due_recurring_expenses')) as { created: number; skipped_missing_rate: number };
export const listRecurring = async () => ok(await supabase.from('recurring_expenses').select('*, category:expense_categories(name)').order('next_due_date')) as unknown as Recurring[];
export const saveRecurring = async (id: string | null, v: Record<string, unknown>) => ok(id ? await supabase.from('recurring_expenses').update(v).eq('id', id) : await supabase.from('recurring_expenses').insert(v));
export const nextRecurrence = async (cur: string, freq: string, interval: number | null, start: string) => ok(await supabase.rpc('next_recurrence', { p_cur: cur, p_freq: freq, p_interval: interval, p_start: start })) as string;
export const saveCategory = async (id: string | null, name: string, active = true) => ok(id ? await supabase.from('expense_categories').update({ name, is_active: active }).eq('id', id) : await supabase.from('expense_categories').insert({ name }));
export async function uploadReceipt(expenseId: string, file: File) {
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Receipts must be PDF, PNG, JPG or WebP.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Receipt is larger than 10 MB.');
  const path = `expenses/${expenseId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
  const up = await supabase.storage.from('receipts').upload(path, file, { contentType: file.type }); if (up.error) throw new Error(up.error.message);
  ok(await supabase.from('business_expenses').update({ receipt_path: path }).eq('id', expenseId)); return path;
}
export async function receiptUrl(path: string) { const r = await supabase.storage.from('receipts').createSignedUrl(path, 120); if (r.error) throw new Error(r.error.message); return r.data.signedUrl; }
export async function removeReceipt(id: string, path: string) { await supabase.storage.from('receipts').remove([path]); ok(await supabase.from('business_expenses').update({ receipt_path: null }).eq('id', id)); }
