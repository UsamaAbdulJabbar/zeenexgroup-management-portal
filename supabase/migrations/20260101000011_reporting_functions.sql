-- ============================================================================
-- 011  REPORTING FUNCTIONS (need sales, expenses and shareholder tables)
-- ============================================================================
-- ---------------------------------------------------------------------------
-- Dashboard / performance KPIs. DB-side aggregation, SECURITY INVOKER so RLS
-- (permissions + entity restrictions) applies to the caller.
-- Cancelled / archived / deleted orders are excluded from revenue & costs.
-- ---------------------------------------------------------------------------
create or replace function public.get_period_kpis(p_from date, p_to date, p_entity uuid default null)
returns jsonb language sql stable security invoker set search_path = public as $$
with o as (
  select * from public.sales_orders
  where order_date between p_from and p_to
    and (p_entity is null or entity_id = p_entity)
    and deleted_at is null and not is_archived and order_status <> 'cancelled'
), ord as (
  select count(*)::int as total_orders,
    coalesce(sum(gross_sales),0) as gross_sales,
    coalesce(sum(vat_collected),0) as vat_collected,
    coalesce(sum(net_sales_revenue),0) as net_sales_revenue,
    coalesce(sum(supplier_product_cost),0) as product_costs,
    coalesce(sum(supplier_shipping_cost),0) as shipping_costs,
    coalesce(sum(mdr_amount),0) as mdr,
    coalesce(sum(total_payment_fees - mdr_amount),0) as other_fees,
    coalesce(sum(total_payment_fees),0) as processing_fees,
    coalesce(sum(refund_amount),0) as refunds,
    coalesce(sum(order_profit),0) as order_profit,
    count(*) filter (where order_profit > 0)::int as profitable_orders,
    count(*) filter (where order_profit < 0)::int as loss_orders,
    coalesce(sum(loss_amount),0) as total_losses
  from o
), ex as (
  select coalesce(sum(a.amount_gbp),0) as operating_expenses
  from public.expense_allocations a join public.business_expenses b on b.id = a.expense_id
  where b.expense_date between p_from and p_to and b.deleted_at is null and b.payment_status <> 'cancelled'
    and (p_entity is null or a.entity_id = p_entity)
), al as (
  select
    coalesce(sum(calculated_amount) filter (where party_type = 'reserve'),0) as business_reserve,
    coalesce(sum(calculated_amount) filter (where party_type = 'shareholder'),0) as shareholder_allocations
  from public.profit_allocations
  where period_month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date and status <> 'void'
)
select jsonb_build_object(
  'total_orders', ord.total_orders, 'gross_sales', ord.gross_sales, 'vat_collected', ord.vat_collected,
  'net_sales_revenue', ord.net_sales_revenue, 'product_costs', ord.product_costs, 'shipping_costs', ord.shipping_costs,
  'mdr', ord.mdr, 'processing_fees', ord.processing_fees, 'refunds', ord.refunds, 'order_profit', ord.order_profit,
  'operating_expenses', ex.operating_expenses, 'net_business_profit', ord.order_profit - ex.operating_expenses,
  'profitable_orders', ord.profitable_orders, 'loss_orders', ord.loss_orders, 'total_losses', ord.total_losses,
  'business_reserve', al.business_reserve, 'shareholder_allocations', al.shareholder_allocations)
from ord, ex, al
$$;

create or replace function public.get_daily_series(p_from date, p_to date, p_entity uuid default null)
returns table (day date, orders int, revenue numeric, order_profit numeric, supplier_costs numeric, fees numeric)
language sql stable security invoker set search_path = public as $$
  select order_date, count(*)::int, sum(net_sales_revenue), sum(order_profit),
         sum(supplier_product_cost + supplier_shipping_cost), sum(total_payment_fees)
  from public.sales_orders
  where order_date between p_from and p_to and (p_entity is null or entity_id = p_entity)
    and deleted_at is null and not is_archived and order_status <> 'cancelled'
  group by order_date order by order_date
$$;

create or replace function public.get_entity_performance(p_from date, p_to date)
returns table (entity_id uuid, entity_name text, orders int, revenue numeric, supplier_costs numeric,
               expenses numeric, order_profit numeric, net_profit numeric)
language sql stable security invoker set search_path = public as $$
  select e.id, e.name,
    coalesce(o.orders,0), coalesce(o.revenue,0), coalesce(o.supplier_costs,0),
    coalesce(x.expenses,0), coalesce(o.profit,0), coalesce(o.profit,0) - coalesce(x.expenses,0)
  from public.business_entities e
  left join (
    select entity_id, count(*)::int orders, sum(net_sales_revenue) revenue,
           sum(supplier_product_cost + supplier_shipping_cost) supplier_costs, sum(order_profit) profit
    from public.sales_orders
    where order_date between p_from and p_to and deleted_at is null and not is_archived and order_status <> 'cancelled'
    group by entity_id) o on o.entity_id = e.id
  left join (
    select a.entity_id, sum(a.amount_gbp) expenses
    from public.expense_allocations a join public.business_expenses b on b.id = a.expense_id
    where b.expense_date between p_from and p_to and b.deleted_at is null and b.payment_status <> 'cancelled'
    group by a.entity_id) x on x.entity_id = e.id
  where e.deleted_at is null
  order by e.name
$$;
