export type EntityStatus = 'active' | 'inactive' | 'pending_setup';
export type Platform = 'shopify' | 'woocommerce' | 'custom_website' | 'other';

/** Row of the `business_entities_current` view (entity + its CURRENT payment & tax settings). */
export interface BusinessEntity {
  id: string;
  name: string;
  logo_url: string | null;
  domain: string | null;
  country: string | null;
  description: string | null;
  platform: Platform;
  supplier_name: string | null;
  supplier_country: string | null;
  selling_currency: string | null;
  supplier_currency: string | null;
  reporting_currency: string;
  status: EntityStatus;
  created_at: string;
  updated_at: string;
  // numerics arrive as strings or numbers depending on the PostgREST version; always pass through decimal.js
  mdr_percentage: string | number | null;
  fixed_fee: string | number | null;
  fee_currency: string | null;
  calculation_base: string | null;
  payment_provider: string | null;
  vat_percentage: string | number | null;
  tax_treatment: 'inclusive' | 'exclusive' | null;
}

export interface PaymentSettingsRow {
  id: string; payment_provider: string | null; mdr_percentage: string | number; fixed_fee: string | number;
  fee_currency: string; calculation_base: string; effective_from: string; effective_to: string | null; is_active: boolean; created_at: string;
}
export interface TaxSettingsRow {
  id: string; vat_percentage: string | number; tax_treatment: 'inclusive' | 'exclusive'; effective_from: string; created_at: string;
}
export interface IntegrationRow {
  id: string; platform: 'shopify' | 'woocommerce'; store_url: string | null; status: 'not_connected' | 'connected' | 'error';
  last_sync_at: string | null; last_success_at: string | null; last_error: string | null;
}
export interface Currency { code: string; name: string; symbol: string; decimals: number; is_active: boolean }

export interface Profile {
  id: string; email: string | null; full_name: string | null; is_active: boolean; restrict_entities: boolean;
  role: { name: string; is_super: boolean } | null;
}

export interface PeriodKpis {
  total_orders: number; gross_sales: string | number; vat_collected: string | number; net_sales_revenue: string | number;
  product_costs: string | number; shipping_costs: string | number; mdr: string | number; processing_fees: string | number;
  refunds: string | number; order_profit: string | number; operating_expenses: string | number; net_business_profit: string | number;
  profitable_orders: number; loss_orders: number; total_losses: string | number; business_reserve: string | number;
  shareholder_allocations: string | number;
}
export interface EntityPerformance {
  entity_id: string; entity_name: string; orders: number; revenue: string | number; supplier_costs: string | number;
  expenses: string | number; order_profit: string | number; net_profit: string | number;
}
