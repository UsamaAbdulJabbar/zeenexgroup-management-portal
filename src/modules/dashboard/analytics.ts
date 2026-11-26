import { supabase } from '@/services/supabase/client';
export type N = string | number;
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return (data ?? []) as T; }
export interface Trend { period: string; orders: number; gross_sales: N; net_revenue: N; order_profit: N; supplier_costs: N; mdr: N; other_fees: N; total_fees: N; refunds: N }
export interface EntityTrend { period: string; entity_id: string; entity_name: string; orders: number; net_revenue: N; order_profit: N }
export interface PerfRow { id: string; order_date: string; order_number: string; entity_id: string; entity_name: string; platform: string; quantity: number; selling_price: N; supplier_product_cost: N; supplier_shipping_cost: N; mdr: N; processing_fee: N; total_costs: N; revenue: N; net_profit: N; profit_margin: N; order_status: string; total_count: number }
export interface Upcoming { id: string; name: string; category: string; entity_name: string; due_date: string; amount_gbp: N; payment_status: string; kind: string; days_until: number }
export const trend = (from: string, to: string, entity: string | null, grain: string) => rpc<Trend[]>('get_trend_series', { p_from: from, p_to: to, p_entity: entity, p_grain: grain });
export const entityTrend = (from: string, to: string, entity: string | null, grain: string) => rpc<EntityTrend[]>('get_entity_trend_series', { p_from: from, p_to: to, p_grain: grain, p_entity: entity });
export const expenseBreakdown = (from: string, to: string, entity: string | null) => rpc<{ category: string; amount: N }[]>('get_expense_breakdown', { p_from: from, p_to: to, p_entity: entity });
export const profitDistribution = (from: string, to: string, entity: string | null) => rpc<{ label: string; orders: number }[]>('get_profit_distribution', { p_from: from, p_to: to, p_entity: entity });
export const monthlyRevenue = (to: string, entity: string | null) => rpc<{ month: string; net_revenue: N; order_profit: N; orders: number }[]>('get_monthly_revenue', { p_to: to, p_entity: entity });
export const lossOrders = (from: string, to: string, entity: string | null) => rpc<{ id: string; order_date: string; order_number: string; entity_name: string; order_profit: N }[]>('get_loss_making_orders', { p_from: from, p_to: to, p_entity: entity, p_limit: 8 });
export const upcoming = (entity: string | null) => rpc<Upcoming[]>('get_upcoming_expenses', { p_days: 30, p_entity: entity });
export const pendingPayments = () => rpc<{ allocation_id: string; period_month: string; shareholder_name: string; outstanding: N }[]>('get_pending_shareholder_payments', { p_limit: 8 });
export const shareholderDistribution = (from: string, to: string) => rpc<{ party_label: string; calculated: N; approved: N; paid: N }[]>('get_shareholder_distribution', { p_from: from, p_to: to });
export const reserveOverview = (from: string, to: string) => rpc<{ month: string; reserve_amount: N; cumulative: N }[]>('get_reserve_overview', { p_from: from, p_to: to });
export const perfRows = (a: { from: string; to: string; entity: string | null; search: string; sort: string; dir: string; limit: number; offset: number; status: string; platform: string; result: string }) =>
  rpc<PerfRow[]>('get_sales_performance_rows', { p_from: a.from, p_to: a.to, p_entity: a.entity, p_search: a.search || null, p_sort: a.sort, p_dir: a.dir, p_limit: a.limit, p_offset: a.offset, p_status: a.status || null, p_platform: a.platform || null, p_result: a.result || null });
export const grainFor = (from: string, to: string) => { const d = (Date.parse(to) - Date.parse(from)) / 864e5; return d <= 31 ? 'day' : d <= 120 ? 'week' : 'month'; };
