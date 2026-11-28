import { supabase } from '@/services/supabase/client';
export type N = string | number;
export interface Shareholder { id: string; full_name: string; email: string | null; phone: string | null; whatsapp: string | null; joining_date: string | null; status: 'active' | 'inactive'; notes: string | null }
export interface Rule { id: string; party_type: 'reserve' | 'shareholder'; shareholder_id: string | null; percentage: N; effective_from: string; effective_to: string | null; is_active: boolean }
export interface Allocation { id: string; period_month: string; party_type: string; shareholder_id: string | null; percentage: N; calculated_amount: N; approved_amount: N | null; status: string }
export interface Payment { id: string; shareholder_id: string; allocation_id: string | null; amount: N; paid_at: string; method: string | null; reference: string | null; notes: string | null }
export interface MonthAlloc { id: string; party_type: string; shareholder_id: string | null; name: string; percentage: N; calculated_amount: N; approved_amount: N | null; status: string; paid: N }
export interface Adjustment { id: string; amount: N; reason: string; after_close: boolean; carried_to_month: string | null; created_at: string }
export interface MonthReview { month: string; orders: number; gross_sales: N; vat_collected: N; net_sales_revenue: N; product_costs: N; shipping_costs: N; mdr: N; processing_fees: N; refunds: N; order_profit: N; operating_expenses: N; adjustments: N; net_distributable_profit: N;
  closure: { status: string; closed_at: string | null; notes: string | null } | null; snapshot: Record<string, unknown> | null; allocations: MonthAlloc[]; adjustment_list: Adjustment[] }
const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
export const listShareholders = async () => ok(await supabase.from('shareholders').select('*').is('deleted_at', null).order('full_name')) as Shareholder[];
export const getShareholder = async (id: string) => ok(await supabase.from('shareholders').select('*').eq('id', id).single()) as Shareholder;
export const saveShareholder = async (id: string | null, v: Partial<Shareholder>) => ok(id ? await supabase.from('shareholders').update(v).eq('id', id) : await supabase.from('shareholders').insert(v));
export const listRules = async () => ok(await supabase.from('shareholder_allocation_rules').select('*').order('effective_from', { ascending: false }).order('created_at')) as Rule[];
export const setRules = async (from: string, rules: { party_type: string; shareholder_id: string | null; percentage: number }[]) => ok(await supabase.rpc('set_allocation_rules', { p_effective_from: from, p_rules: rules }));
export const shareholderAllocations = async (id: string) => ok(await supabase.from('profit_allocations').select('*').eq('shareholder_id', id).neq('status', 'void').order('period_month', { ascending: false })) as Allocation[];
export const shareholderPayments = async (id: string) => ok(await supabase.from('shareholder_payments').select('*').eq('shareholder_id', id).order('paid_at', { ascending: false })) as Payment[];
export const pay = async (allocation: string, amount: number, date: string, method: string, reference: string, notes: string) => {
  const paymentId = ok(await supabase.rpc('record_shareholder_payment', { p_allocation_id: allocation, p_amount: amount, p_date: date, p_method: method || null, p_reference: reference || null, p_notes: notes || null }));
  // Payout receipt email to the shareholder. Best effort: a mail problem must never undo or block a recorded payment.
  if (paymentId) void supabase.functions.invoke('send-payout-email', { body: { payment_id: paymentId } }).catch(() => undefined);
  return paymentId;
};
export const review = async (m: string) => ok(await supabase.rpc('get_month_review', { p_month: m })) as MonthReview;
export const calculate = async (m: string) => ok(await supabase.rpc('calculate_month_distribution', { p_month: m }));
export const approve = async (m: string) => ok(await supabase.rpc('approve_month_allocations', { p_month: m })) as number;
export const voidAlloc = async (id: string) => ok(await supabase.rpc('void_allocation', { p_id: id }));
export const addAdjustment = async (m: string, amount: number, reason: string) => ok(await supabase.rpc('add_closure_adjustment', { p_month: m, p_amount: amount, p_reason: reason }));
export const closeMonth = async (m: string, notes: string) => ok(await supabase.rpc('close_month', { p_month: m, p_notes: notes || null }));
