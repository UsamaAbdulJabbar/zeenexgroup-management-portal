# Database schema (PostgreSQL / Supabase)

Standards: UUID PKs, FKs, `created_at/updated_at`, `numeric` money with currency codes, soft delete where relevant, RLS on every table.

| Migration | Contents |
|---|---|
| 0001 core | `roles`, `permissions`, `role_permissions`, `profiles`, `user_entity_access`; `has_permission`, `is_super_admin`, `can_access_entity`; first-user-becomes-Super-Admin trigger; last-Super-Admin protection |
| 0002 entities & currency | `currencies`, `business_entities`, `entity_payment_settings` (versioned: MDR, fixed fee, base, provider, effective date), `entity_tax_settings` (versioned), `entity_platform_integrations`, `exchange_rates` |
| 0003 sales | `sales_orders`, `order_items`, `order_costs`, `order_payment_fees`, `order_adjustments`, `refunds` (saved snapshots of rate/MDR/fee/tax) |
| 0004 expenses | `expense_categories`, `business_expenses`, `recurring_expenses`, `expense_allocations` (shared expenses stored once) |
| 0005 shareholders & employees | `shareholders`, `shareholder_allocation_rules`, `monthly_financial_closures`, `closure_adjustments`, `profit_allocations`, `shareholder_payments`, `departments`, `employees`, `employee_sensitive` (CNIC, separate permission), `employee_history`, `employee_performance` |
| 0006 integrations/system | `integrations`, `integration_secrets`, `integration_sync_logs`, `webhook_events`, `notifications`, `notification_reads`, `audit_logs`, `system_settings` |
| 0007 rls | Policies for every table |
| 0008 storage | Private buckets + policies (receipts, employee docs) |
| 0009 reference data | Currencies, 7 default roles + permission matrix, departments, expense categories, settings defaults |
| 0010 auth audit | `log_auth_event` |
| 0011 reporting functions | DB-side KPI aggregation (`get_period_kpis` etc.), SECURITY INVOKER so RLS applies |

`supabase/seed/initial_entities.sql` is optional business data (the three current businesses).
