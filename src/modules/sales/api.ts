import { supabase } from '@/services/supabase/client';

export const ORDER_STATUSES = ['pending', 'processing', 'fulfilled', 'completed', 'cancelled', 'refunded', 'partially_refunded'] as const;
export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'] as const;
export const FULFILMENT_STATUSES = ['unfulfilled', 'partial', 'fulfilled', 'shipped', 'delivered'] as const;
export const SUPPLIER_PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'] as const;
export const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

type N = string | number;
export interface OrderRow {
  id: string; entity_id: string; entity_name: string; order_number: string; platform: string | null; order_date: string;
  order_status: string; payment_status: string; fulfilment_status: string; order_source: string; is_archived: boolean;
  total_quantity: number; product_subtotal: N; discount_total: N; customer_shipping: N; gross_sales: N; vat_collected: N; refund_amount: N;
  net_sales_revenue: N; supplier_product_cost: N; supplier_shipping_cost: N; total_supplier_cost: N; mdr_amount: N; total_payment_fees: N;
  other_order_costs: N; order_profit: N; profit_margin: N; loss_amount: N; selling_currency: string;
}
export interface OrderFull extends Omit<OrderRow, 'entity_name' | 'total_quantity' | 'total_supplier_cost'> {
  customer_name: string | null; customer_email: string | null; notes: string | null; supplier_name: string | null; supplier_order_ref: string | null;
  supplier_payment_status: string; supplier_shipping_method: 'per_order' | 'per_item'; supplier_currency: string; exchange_rate: N; exchange_rate_source: string;
  conversion_date: string | null; mdr_percentage: N; fixed_fee: N; other_payment_fees: N; mdr_base: string; tax_treatment: 'inclusive' | 'exclusive'; vat_rate: N;
  order_discount: N; supplier_product_cost_src: N; supplier_shipping_cost_src: N; created_at: string;
  entity: { name: string } | null;
  items: ItemRow[]; refunds: RefundRow[];
}
export interface ItemRow { id: string; product_name: string; sku: string | null; quantity: number; unit_price: N; discount: N; line_subtotal: N; line_net: N; supplier_unit_cost: N; supplier_shipping_per_item: N; supplier_cost: N }
export interface RefundRow { id: string; refund_type: string; amount: N; refund_date: string; reason: string | null }

export interface OrderFilters { entity_id: string; from: string; to: string; search: string; order_status: string; payment_status: string; result: string; platform: string; archived: string }
export const emptyFilters: OrderFilters = { entity_id: '', from: '', to: '', search: '', order_status: '', payment_status: '', result: '', platform: '', archived: 'false' };
export const toRpcFilters = (f: OrderFilters) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));

export interface OrderStats { listed: number; counted: number; profitable: number; loss: number; zero: number; avg_order_value: N; avg_profit: N; avg_margin: N; total_losses: N; total_revenue: N; total_profit: N;
  highest: { id: string; order_number: string; profit: N } | null; lowest: { id: string; order_number: string; profit: N } | null }

export async function listOrders(f: OrderFilters, page: number, pageSize: number, sort: string, asc: boolean) {
  const { data, error, count } = await supabase.rpc('search_sales_orders', { p_filters: toRpcFilters(f) }, { count: 'exact' })
    .order(sort, { ascending: asc }).order('id').range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as OrderRow[], total: count ?? 0 };
}
export async function orderStats(f: OrderFilters): Promise<OrderStats> {
  const { data, error } = await supabase.rpc('get_order_stats', { p_filters: toRpcFilters(f) });
  if (error) throw new Error(error.message);
  return data as OrderStats;
}
export async function listForExport(f: OrderFilters, cap = 10000): Promise<{ rows: OrderRow[]; truncated: boolean }> {
  const out: OrderRow[] = []; const size = 1000;
  for (let from = 0; from < cap; from += size) {
    const { data, error } = await supabase.rpc('search_sales_orders', { p_filters: toRpcFilters(f) }).order('order_date', { ascending: false }).order('id').range(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as OrderRow[]));
    if ((data ?? []).length < size) return { rows: out, truncated: false };
  }
  return { rows: out, truncated: true };
}
export async function getOrder(id: string): Promise<OrderFull | null> {
  const { data, error } = await supabase.from('sales_orders').select('*, entity:business_entities(name), items:order_items(*), refunds(*)').eq('id', id).is('deleted_at', null).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as OrderFull | null;
}
export async function latestRate(from: string, to: string) {
  if (from === to) return { rate: '1', source: 'same currency', rate_date: null as string | null, is_manual: false };
  const { data, error } = await supabase.from('exchange_rates').select('rate,source,rate_date,is_manual').eq('from_currency', from).eq('to_currency', to)
    .order('rate_date', { ascending: false }).order('fetched_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { rate: String(data.rate), source: data.source as string, rate_date: data.rate_date as string, is_manual: data.is_manual as boolean } : null;
}
const rpc = async <T>(fn: string, args: Record<string, unknown>) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data as T; };
export const saveOrder = (id: string | null, order: Record<string, unknown>, items: Record<string, unknown>[]) => rpc<string>('save_sales_order', { p_id: id, p_order: order, p_items: items });
export const recordRefund = (orderId: string, amount: string, type: string, date: string, reason: string) => rpc<string>('record_refund', { p_order_id: orderId, p_amount: amount, p_type: type, p_date: date, p_reason: reason });
export const deleteRefund = (id: string) => rpc<void>('delete_refund', { p_refund_id: id });
export const setArchived = (id: string, archived: boolean) => rpc<void>('set_order_archived', { p_id: id, p_archived: archived });
export const deleteOrder = (id: string) => rpc<void>('delete_sales_order', { p_id: id });
export const importOrders = (rows: unknown[]) => rpc<{ index: number; ok: boolean; duplicate?: boolean; error?: string }[]>('import_sales_orders', { p_rows: rows });

export function friendlyOrderError(e: unknown): string {
  const m = (e as Error)?.message ?? 'Something went wrong';
  if (m.startsWith('ORDER_NUMBER_EXISTS')) return 'An order with this number already exists for this business.';
  return m;
}
