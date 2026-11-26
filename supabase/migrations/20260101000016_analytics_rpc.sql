-- ============================================================================
-- 016  ANALYTICS RPCs for Sales Performance + Dashboard (spec parts 6 & 15)
-- All SECURITY INVOKER => RLS (permissions + entity restrictions) applies to the caller.
-- DB-side aggregation only. Orders that are cancelled / archived / deleted are excluded everywhere,
-- exactly like get_period_kpis, so KPI cards, charts, tables and exports always agree.
-- ============================================================================
create or replace view public.analytics_orders with (security_invoker = true) as
select * from public.sales_orders
where deleted_at is null and not is_archived and order_status <> 'cancelled';

-- Trend by day / week / month (aggregated across the allowed entities, or one entity).
create or replace function public.get_trend_series(p_from date, p_to date, p_entity uuid default null, p_grain text default 'day')
returns table (period date, orders int, gross_sales numeric, net_revenue numeric, order_profit numeric,
               supplier_costs numeric, mdr numeric, other_fees numeric, total_fees numeric, refunds numeric)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_grain not in ('day','week','month') then raise exception 'Unsupported grain %', p_grain; end if;
  return query
  select date_trunc(p_grain, o.order_date)::date, count(*)::int,
         coalesce(sum(o.gross_sales),0), coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0),
         coalesce(sum(o.supplier_product_cost + o.supplier_shipping_cost),0),
         coalesce(sum(o.mdr_amount),0), coalesce(sum(o.total_payment_fees - o.mdr_amount),0),
         coalesce(sum(o.total_payment_fees),0), coalesce(sum(o.refund_amount),0)
  from public.analytics_orders o
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity)
  group by 1 order by 1;
end $$;

-- Same, split by business (series by entity).
create or replace function public.get_entity_trend_series(p_from date, p_to date, p_grain text default 'day', p_entity uuid default null)
returns table (period date, entity_id uuid, entity_name text, orders int, net_revenue numeric, order_profit numeric)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_grain not in ('day','week','month') then raise exception 'Unsupported grain %', p_grain; end if;
  return query
  select date_trunc(p_grain, o.order_date)::date, o.entity_id, e.name::text, count(*)::int,
         coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0)
  from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity)
  group by 1, 2, 3 order by 1, 3;
end $$;

-- Operating expenses by category (shared expenses are counted once through their allocations).
create or replace function public.get_expense_breakdown(p_from date, p_to date, p_entity uuid default null)
returns table (category text, amount numeric)
language sql stable security invoker set search_path = public as $$
  select coalesce(c.name, 'Uncategorised')::text, coalesce(sum(a.amount_gbp), 0)
  from public.expense_allocations a
  join public.business_expenses b on b.id = a.expense_id
  left join public.expense_categories c on c.id = b.category_id
  where b.expense_date between p_from and p_to and b.deleted_at is null and b.payment_status <> 'cancelled'
    and (p_entity is null or a.entity_id = p_entity)
  group by 1 order by 2 desc
$$;

-- Order profitability distribution (fixed GBP buckets on order_profit).
create or replace function public.get_profit_distribution(p_from date, p_to date, p_entity uuid default null)
returns table (bucket_order int, label text, orders int)
language sql stable security invoker set search_path = public as $$
  with o as (
    select case when order_profit < -10 then 1 when order_profit < 0 then 2 when order_profit = 0 then 3
                when order_profit < 10 then 4 when order_profit < 25 then 5 when order_profit < 50 then 6 else 7 end as b
    from public.analytics_orders
    where order_date between p_from and p_to and (p_entity is null or entity_id = p_entity))
  select d.ord, d.label, count(o.b)::int
  from (values (1,'Loss over £10'),(2,'Loss up to £10'),(3,'Break-even'),(4,'Profit £0–£10'),(5,'Profit £10–£25'),(6,'Profit £25–£50'),(7,'Profit £50+')) d(ord, label)
  left join o on o.b = d.ord group by d.ord, d.label order by d.ord
$$;

-- Last 12 calendar months ending in the month of p_to (zero-filled).
create or replace function public.get_monthly_revenue(p_to date, p_entity uuid default null)
returns table (month date, net_revenue numeric, order_profit numeric, orders int)
language sql stable security invoker set search_path = public as $$
  with m as (
    select generate_series((date_trunc('month', p_to) - interval '11 months')::date, date_trunc('month', p_to)::date, interval '1 month')::date as month)
  select m.month, coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0), count(o.id)::int
  from m left join public.analytics_orders o
    on o.order_date >= m.month and o.order_date < (m.month + interval '1 month')::date
   and (p_entity is null or o.entity_id = p_entity)
  group by m.month order by m.month
$$;

-- Paginated / sortable / searchable order table (the 15 spec columns + total_count).
create or replace function public.get_sales_performance_rows(
  p_from date, p_to date, p_entity uuid default null, p_search text default null,
  p_sort text default 'order_date', p_dir text default 'desc', p_limit int default 25, p_offset int default 0,
  p_status text default null, p_platform text default null, p_result text default null)
returns table (id uuid, order_date date, order_number text, entity_id uuid, entity_name text, platform text, quantity bigint,
               selling_price numeric, supplier_product_cost numeric, supplier_shipping_cost numeric, mdr numeric,
               processing_fee numeric, total_costs numeric, revenue numeric, net_profit numeric, profit_margin numeric,
               order_status text, total_count bigint)
language plpgsql stable security invoker set search_path = public as $$
declare v_col text; v_dir text; v_pat text;
begin
  v_col := case p_sort
    when 'order_date' then 'order_date' when 'order_number' then 'order_number' when 'entity_name' then 'entity_name'
    when 'platform' then 'platform' when 'quantity' then 'quantity' when 'selling_price' then 'selling_price'
    when 'supplier_product_cost' then 'supplier_product_cost' when 'supplier_shipping_cost' then 'supplier_shipping_cost'
    when 'mdr' then 'mdr' when 'processing_fee' then 'processing_fee' when 'total_costs' then 'total_costs'
    when 'revenue' then 'revenue' when 'net_profit' then 'net_profit' when 'profit_margin' then 'profit_margin'
    when 'order_status' then 'order_status' else 'order_date' end;
  v_dir := case when lower(coalesce(p_dir,'desc')) = 'asc' then 'asc' else 'desc' end;
  v_pat := case when p_search is null or btrim(p_search) = '' then null
                else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  return query execute format($q$
    with base as (
      select o.id, o.order_date, o.order_number::text as order_number, o.entity_id, e.name::text as entity_name, o.platform::text as platform,
             coalesce((select sum(i.quantity) from public.order_items i where i.order_id = o.id), 0)::bigint as quantity,
             (o.product_subtotal - o.discount_total)::numeric as selling_price,
             o.supplier_product_cost::numeric as supplier_product_cost, o.supplier_shipping_cost::numeric as supplier_shipping_cost,
             o.mdr_amount::numeric as mdr, (o.total_payment_fees - o.mdr_amount)::numeric as processing_fee,
             (o.supplier_product_cost + o.supplier_shipping_cost + o.total_payment_fees + o.other_order_costs)::numeric as total_costs,
             o.net_sales_revenue::numeric as revenue, o.order_profit::numeric as net_profit, o.profit_margin::numeric as profit_margin,
             o.order_status::text as order_status
      from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
      where o.order_date between $1 and $2 and ($3 is null or o.entity_id = $3)
        and ($4 is null or o.order_number ilike $4 or e.name ilike $4 or o.customer_name ilike $4
             or exists (select 1 from public.order_items i where i.order_id = o.id and (i.product_name ilike $4 or i.sku ilike $4)))
        and ($5 is null or o.order_status = $5) and ($6 is null or o.platform = $6)
        and ($7 is null or ($7 = 'profit' and o.order_profit > 0) or ($7 = 'loss' and o.order_profit < 0) or ($7 = 'zero' and o.order_profit = 0))
    )
    select b.*, count(*) over()::bigint as total_count from base b
    order by b.%I %s nulls last, b.id limit $8 offset $9
  $q$, v_col, v_dir) using p_from, p_to, p_entity, v_pat, nullif(p_status,''), nullif(p_platform,''), nullif(p_result,''),
                           least(greatest(coalesce(p_limit,25),1),5000), greatest(coalesce(p_offset,0),0);
end $$;

create or replace function public.get_loss_making_orders(p_from date, p_to date, p_entity uuid default null, p_limit int default 10)
returns table (id uuid, order_date date, order_number text, entity_name text, net_revenue numeric, order_profit numeric, loss_amount numeric)
language sql stable security invoker set search_path = public as $$
  select o.id, o.order_date, o.order_number::text, e.name::text, o.net_sales_revenue, o.order_profit, o.loss_amount
  from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity) and o.order_profit < 0
  order by o.order_profit asc, o.order_date desc limit least(greatest(p_limit,1),200)
$$;

-- Unpaid expenses due within p_days (overdue ones included). kind: domain | subscription | other (matched on category/recurring flag).
create or replace function public.get_upcoming_expenses(p_days int default 30, p_entity uuid default null)
returns table (id uuid, name text, category text, entity_name text, due_date date, amount_gbp numeric, payment_status text, kind text, days_until int)
language sql stable security invoker set search_path = public as $$
  select b.id, b.name::text, coalesce(c.name, 'Uncategorised')::text, coalesce(e.name, 'Shared / Group')::text, b.due_date, b.amount_gbp, b.payment_status::text,
         case when c.name ilike '%domain%' then 'domain'
              when b.is_recurring or c.name ilike any (array['%hosting%','%platform%','%software%','%ai tool%','%subscription%']) then 'subscription'
              else 'other' end,
         (b.due_date - current_date)::int
  from public.business_expenses b
  left join public.expense_categories c on c.id = b.category_id
  left join public.business_entities e on e.id = b.entity_id
  where b.deleted_at is null and b.payment_status in ('upcoming','due','overdue') and b.due_date is not null
    and b.due_date <= current_date + greatest(p_days, 0)
    and (p_entity is null or b.entity_id = p_entity
         or exists (select 1 from public.expense_allocations a where a.expense_id = b.id and a.entity_id = p_entity))
  order by b.due_date, b.name
$$;

-- Approved shareholder allocations not yet fully paid.
create or replace function public.get_pending_shareholder_payments(p_limit int default 20)
returns table (allocation_id uuid, period_month date, shareholder_id uuid, shareholder_name text, approved_amount numeric, paid_amount numeric, outstanding numeric)
language sql stable security invoker set search_path = public as $$
  select a.id, a.period_month, a.shareholder_id, s.full_name::text, coalesce(a.approved_amount,0), coalesce(p.paid,0),
         coalesce(a.approved_amount,0) - coalesce(p.paid,0)
  from public.profit_allocations a
  join public.shareholders s on s.id = a.shareholder_id
  left join (select allocation_id, sum(amount) as paid from public.shareholder_payments group by allocation_id) p on p.allocation_id = a.id
  where a.party_type = 'shareholder' and a.status in ('approved','partially_paid')
    and coalesce(a.approved_amount,0) - coalesce(p.paid,0) > 0
  order by a.period_month, s.full_name limit least(greatest(p_limit,1),200)
$$;

-- Who receives what for the months in the period (reserve + each shareholder). Voided allocations excluded.
create or replace function public.get_shareholder_distribution(p_from date, p_to date)
returns table (party_type text, party_label text, calculated numeric, approved numeric, paid numeric)
language sql stable security invoker set search_path = public as $$
  select a.party_type::text, case when a.party_type = 'reserve' then 'Business reserve' else s.full_name end::text,
         coalesce(sum(a.calculated_amount),0), coalesce(sum(a.approved_amount),0),
         coalesce(sum((select sum(p.amount) from public.shareholder_payments p where p.allocation_id = a.id)),0)
  from public.profit_allocations a left join public.shareholders s on s.id = a.shareholder_id
  where a.period_month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date and a.status <> 'void'
  group by a.party_type, 2 order by (a.party_type = 'reserve') desc, 2
$$;

-- Monthly reserve allocation with a running total (cumulative over all months up to each month).
create or replace function public.get_reserve_overview(p_from date, p_to date)
returns table (month date, reserve_amount numeric, cumulative numeric)
language sql stable security invoker set search_path = public as $$
  with m as (select period_month, sum(calculated_amount) as amt from public.profit_allocations
             where party_type = 'reserve' and status <> 'void' group by period_month),
  c as (select period_month, amt, sum(amt) over (order by period_month) as cum from m)
  select period_month, amt, cum from c
  where period_month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date order by 1
$$;

grant select on public.analytics_orders to authenticated;
grant execute on function
  public.get_trend_series(date,date,uuid,text), public.get_entity_trend_series(date,date,text,uuid),
  public.get_expense_breakdown(date,date,uuid), public.get_profit_distribution(date,date,uuid),
  public.get_monthly_revenue(date,uuid),
  public.get_sales_performance_rows(date,date,uuid,text,text,text,int,int,text,text,text),
  public.get_loss_making_orders(date,date,uuid,int), public.get_upcoming_expenses(int,uuid),
  public.get_pending_shareholder_payments(int), public.get_shareholder_distribution(date,date),
  public.get_reserve_overview(date,date)
to authenticated;
