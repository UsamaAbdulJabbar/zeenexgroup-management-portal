import type { PermissionModule } from '@/lib/permissions';
import type { ReportDefinition } from '@/lib/exports';

export type ReportCategory = 'sales' | 'financial' | 'shareholder' | 'performance' | 'employee';
export type FilterKey = 'entity' | 'period' | 'orderStatus' | 'paymentStatus' | 'currency';
export type N = string | number;

export const CATEGORY_LABELS: Record<ReportCategory, string> = {
  sales: 'Sales Reports', financial: 'Financial Reports', shareholder: 'Shareholder Reports',
  performance: 'Business Performance', employee: 'Employee Reports',
};
export const ORDER_STATUSES = ['pending', 'processing', 'fulfilled', 'completed', 'cancelled', 'refunded', 'partially_refunded'] as const;
export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'] as const;

export interface ReportFilters {
  from: string; to: string;                 // inclusive YYYY-MM-DD in the reporting timezone
  periodLabel: string;
  entityId: string | null;                  // null = All Businesses
  entityLabel: string;
  entities: { id: string; name: string }[];
  orderStatus: string;                      // 'all' or a status
  paymentStatus: string;                    // 'all' or a status
  currency: string;                         // reporting currency unless converted
  reportingCurrency: string;
  generatedBy?: string;
}

/** Thrown for user-correctable problems (e.g. "select a business"); shown as a friendly message, not a crash. */
export class ReportInputError extends Error {}

export interface ReportEntry {
  id: string;
  category: ReportCategory;
  name: string;
  description: string;
  filters: FilterKey[];
  /** Data modules the user must be able to VIEW (in addition to reports:view). RLS enforces this server-side. */
  modules: PermissionModule[];
  build: (f: ReportFilters) => Promise<ReportDefinition>;
}

export interface OrderRow {
  id: string; order_number: string; order_date: string; entity_id: string; entity_name: string; platform: string | null;
  order_status: string; payment_status: string; quantity: number;
  product_subtotal: N; discount_total: N; customer_shipping: N; gross_sales: N; vat_collected: N; refund_amount: N; net_sales_revenue: N;
  supplier_currency: string; supplier_product_cost_src: N; supplier_shipping_cost_src: N; supplier_product_cost: N; supplier_shipping_cost: N;
  exchange_rate: N; exchange_rate_source: string; conversion_date: string | null;
  mdr_percentage: N; mdr_amount: N; fixed_fee: N; other_payment_fees: N; total_payment_fees: N; other_order_costs: N;
  order_profit: N; profit_margin: N; loss_amount: N;
}
export interface ExpenseRow {
  entity_id: string | null; entity_name: string; amount_gbp: N; percentage: N; name: string; category: string;
  expense_date: string; payment_date: string | null; payment_status: string; original_amount: N; original_currency: string;
}
export interface ItemRow {
  product_name: string; sku: string | null; quantity: number; unit_price: N; discount: N; line_subtotal: N;
  supplier_unit_cost: N; exchange_rate: N; order_status: string; entity_id: string;
}
export interface RefundRow { refund_date: string; order_number: string; entity_name: string; refund_type: string; amount: N; currency: string; reason: string | null }
export interface SeriesRow { bucket: string; orders: number; gross_sales: N; net_revenue: N; supplier_costs: N; fees: N; refunds: N; order_profit: N }
export interface AllocationRow { period_month: string; party_type: string; shareholder_id: string | null; party: string; percentage: N; net_distributable_profit: N; calculated_amount: N; approved_amount: N | null; status: string; id: string }
export interface PaymentRow { paid_at: string; shareholder_id: string; shareholder: string; amount: N; method: string | null; reference: string | null; allocation_id: string | null; allocation_month: string | null }
export interface RuleRow { party: string; party_type: string; percentage: N; effective_from: string; effective_to: string | null; is_active: boolean }
export interface EmployeeRow { employee_code: string | null; full_name: string; email: string | null; phone: string | null; department: string; designation: string | null; employment_type: string; job_type: string; joining_date: string | null; status: string; salary: N | null; salary_currency: string }
