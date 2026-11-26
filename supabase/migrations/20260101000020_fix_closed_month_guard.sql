-- 020  FIX: the shared closed-month trigger referenced OLD.order_date even for business_expenses (record has no such field).
-- Rewritten with jsonb so it works for both tables, checking the original date (and the new date on UPDATE).
create or replace function public.block_closed_month_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text := case tg_table_name when 'sales_orders' then 'order_date' else 'expense_date' end;
        v_old date; v_new date; v_closed boolean;
begin
  if auth.uid() is null or public.is_super_admin() then return coalesce(new, old); end if;
  v_old := (to_jsonb(old) ->> v_key)::date;
  if tg_op = 'UPDATE' then v_new := (to_jsonb(new) ->> v_key)::date; end if;
  select exists (select 1 from public.monthly_financial_closures c
                 where c.status = 'closed' and c.period_month in (date_trunc('month', v_old)::date, date_trunc('month', coalesce(v_new, v_old))::date)) into v_closed;
  if v_closed then raise exception 'This financial month is closed. Use an adjustment entry instead.'; end if;
  return coalesce(new, old);
end $$;
