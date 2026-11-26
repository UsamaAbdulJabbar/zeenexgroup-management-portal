-- ============================================================================
-- 017  REPORT QUERIES: server-side period bucketing for comparison reports.
-- SECURITY INVOKER => RLS (permissions + entity restrictions) applies to the caller.
-- Same inclusion rules as get_period_kpis: deleted / archived / cancelled orders are excluded.
-- ============================================================================
create or replace function public.get_period_series(p_from date, p_to date, p_entity uuid default null, p_grain text default 'month')
returns table (bucket date, orders int, gross_sales numeric, net_revenue numeric, supplier_costs numeric,
               fees numeric, refunds numeric, order_profit numeric)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if p_grain not in ('day','week','month','year') then raise exception 'Unsupported grain: %', p_grain; end if;
  return query
    select date_trunc(p_grain, o.order_date::timestamp)::date,
           count(*)::int,
           coalesce(sum(o.gross_sales),0),
           coalesce(sum(o.net_sales_revenue),0),
           coalesce(sum(o.supplier_product_cost + o.supplier_shipping_cost),0),
           coalesce(sum(o.total_payment_fees),0),
           coalesce(sum(o.refund_amount),0),
           coalesce(sum(o.order_profit),0)
    from public.sales_orders o
    where o.order_date between p_from and p_to
      and (p_entity is null or o.entity_id = p_entity)
      and o.deleted_at is null and not o.is_archived and o.order_status <> 'cancelled'
    group by 1 order by 1;
end $$;
grant execute on function public.get_period_series(date, date, uuid, text) to authenticated;
