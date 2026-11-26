-- ============================================================================
-- 014  PROFIT DISTRIBUTION & MONTHLY FINANCIAL CLOSING
-- Net Distributable = Order Profit - Operating Expenses - Adjustments (expenses deducted ONCE; the reserve is an allocation, not an expense).
-- Calculated -> Approved -> Paid are distinct states. Re-running calculation is idempotent and never touches approved/paid rows or closed months.
-- Adjustments: positive amount REDUCES distributable profit. An adjustment added AFTER a month is closed never rewrites that month; it stays
-- on the closed month (audited) and is CARRIED FORWARD into the next month that is calculated (closure_adjustments.carried_to_month).
-- ============================================================================
alter table public.closure_adjustments add column if not exists carried_to_month date;
alter table public.closure_adjustments add column if not exists after_close boolean not null default false;

-- Largest-remainder split (mirrors allocateProportionally in src/lib/calculations/money.ts).
create or replace function public.split_amount(p_total numeric, p_weights numeric[], p_dp int default 2) returns numeric[]
language plpgsql immutable as $$
declare n int := coalesce(array_length(p_weights, 1), 0); wsum numeric; unit numeric := power(10::numeric, -p_dp);
  raw numeric[]; fl numeric[]; rem numeric; i int; best int; bestfrac numeric; used boolean[]; t numeric := round(p_total, p_dp);
begin
  if n = 0 then return '{}'; end if;
  select sum(w) into wsum from unnest(p_weights) w;
  raw := array(select t * w / wsum from unnest(p_weights) w);
  fl := array(select trunc(r, p_dp) from unnest(raw) r);
  rem := t - (select sum(f) from unnest(fl) f);
  used := array_fill(false, array[n]);
  while rem >= unit loop
    best := null; bestfrac := -1;
    for i in 1..n loop
      if not used[i] and (raw[i] - fl[i]) > bestfrac then best := i; bestfrac := raw[i] - fl[i]; end if;
    end loop;
    if best is null then used := array_fill(false, array[n]); continue; end if;
    fl[best] := fl[best] + unit; used[best] := true; rem := rem - unit;
  end loop;
  return fl;
end $$;

create or replace function public._month_start(p date) returns date language sql immutable as $$ select date_trunc('month', p)::date $$;

-- All figures for a month (invoker: RLS applies when called directly).
create or replace function public._month_figures(p_month date) returns jsonb
language sql stable set search_path = public as $$
with m as (select public._month_start(p_month) s, (public._month_start(p_month) + interval '1 month - 1 day')::date e),
o as (select * from public.sales_orders, m where order_date between m.s and m.e and deleted_at is null and not is_archived and order_status <> 'cancelled'),
ord as (select count(*)::int orders, coalesce(sum(gross_sales),0) gross_sales, coalesce(sum(vat_collected),0) vat, coalesce(sum(net_sales_revenue),0) revenue,
  coalesce(sum(supplier_product_cost),0) product_costs, coalesce(sum(supplier_shipping_cost),0) shipping_costs, coalesce(sum(mdr_amount),0) mdr,
  coalesce(sum(total_payment_fees),0) fees, coalesce(sum(refund_amount),0) refunds, coalesce(sum(order_profit),0) order_profit from o),
ex as (select coalesce(sum(a.amount_gbp),0) expenses from public.expense_allocations a join public.business_expenses b on b.id = a.expense_id, m
  where b.expense_date between m.s and m.e and b.deleted_at is null and b.payment_status <> 'cancelled'),
adj as (select coalesce(sum(a.amount),0) adjustments from public.closure_adjustments a left join public.monthly_financial_closures c on c.id = a.closure_id, m
  where (c.period_month = m.s and not a.after_close) or a.carried_to_month = m.s or (a.after_close and a.carried_to_month is null and c.period_month < m.s))
select jsonb_build_object('month', (select s from m), 'orders', ord.orders, 'gross_sales', ord.gross_sales, 'vat_collected', ord.vat, 'net_sales_revenue', ord.revenue,
  'product_costs', ord.product_costs, 'shipping_costs', ord.shipping_costs, 'mdr', ord.mdr, 'processing_fees', ord.fees, 'refunds', ord.refunds, 'order_profit', ord.order_profit,
  'operating_expenses', ex.expenses, 'adjustments', adj.adjustments, 'net_distributable_profit', ord.order_profit - ex.expenses - adj.adjustments) from ord, ex, adj
$$;

create or replace function public.set_allocation_rules(p_effective_from date, p_rules jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r jsonb; total numeric := 0; n int := 0; v_reserve int := 0;
begin
  if not public.has_permission('shareholders','edit') then raise exception 'Not permitted'; end if;
  if jsonb_typeof(p_rules) is distinct from 'array' or jsonb_array_length(p_rules) = 0 then raise exception 'At least one allocation line is required'; end if;
  for r in select * from jsonb_array_elements(p_rules) loop
    total := total + (r->>'percentage')::numeric; n := n + 1;
    if (r->>'percentage')::numeric < 0 then raise exception 'Percentages cannot be negative'; end if;
    if r->>'party_type' = 'reserve' then v_reserve := v_reserve + 1;
    elsif r->>'party_type' = 'shareholder' then
      if not exists (select 1 from public.shareholders where id = (r->>'shareholder_id')::uuid and status = 'active' and deleted_at is null) then raise exception 'Allocation lines must use active shareholders'; end if;
    else raise exception 'Invalid party type'; end if;
  end loop;
  if v_reserve > 1 then raise exception 'Only one reserve line is allowed'; end if;
  if total <> 100 then raise exception 'Allocation percentages must total 100 percent (currently %)', total; end if;
  update public.shareholder_allocation_rules set is_active = false, effective_to = p_effective_from - 1 where is_active and effective_to is null;
  insert into public.shareholder_allocation_rules (party_type, shareholder_id, percentage, effective_from, created_by)
    select x->>'party_type', nullif(x->>'shareholder_id','')::uuid, (x->>'percentage')::numeric, p_effective_from, auth.uid() from jsonb_array_elements(p_rules) x;
end $$;

create or replace function public.calculate_month_distribution(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_m date := public._month_start(p_month); v_last date := (public._month_start(p_month) + interval '1 month - 1 day')::date;
  f jsonb; net numeric; rules public.shareholder_allocation_rules[]; amts numeric[]; i int; v_c public.monthly_financial_closures; r public.shareholder_allocation_rules;
begin
  if not public.has_permission('financial_closing','edit') then raise exception 'Not permitted'; end if;
  select * into v_c from public.monthly_financial_closures where period_month = v_m;
  if found and v_c.status = 'closed' then raise exception 'This financial month is closed'; end if;
  if exists (select 1 from public.profit_allocations where period_month = v_m and status in ('approved','partially_paid','paid')) then raise exception 'Allocations for this month are already approved'; end if;
  rules := array(select x from public.shareholder_allocation_rules x where x.effective_from <= v_last and (x.effective_to is null or x.effective_to >= v_last) order by x.party_type desc, x.created_at, x.id);
  if coalesce(array_length(rules,1),0) = 0 then raise exception 'No allocation rules are set for this month'; end if;
  insert into public.monthly_financial_closures (period_month, status) values (v_m, 'in_review') on conflict (period_month) do nothing;
  select * into v_c from public.monthly_financial_closures where period_month = v_m;
  -- carry forward post-close adjustments of earlier months
  update public.closure_adjustments a set carried_to_month = v_m from public.monthly_financial_closures c
    where c.id = a.closure_id and a.after_close and a.carried_to_month is null and c.period_month < v_m;
  f := public._month_figures(v_m); net := (f->>'net_distributable_profit')::numeric;
  delete from public.profit_allocations where period_month = v_m and status = 'calculated';
  if net > 0 then
    amts := public.split_amount(net, array(select (x).percentage from unnest(rules) x), 2);
    for i in 1..array_length(rules,1) loop
      r := rules[i];
      insert into public.profit_allocations (period_month, party_type, shareholder_id, percentage, net_distributable_profit, calculated_amount, status, closure_id)
        values (v_m, r.party_type, r.shareholder_id, r.percentage, net, amts[i], 'calculated', v_c.id)
        on conflict (period_month, party_type, coalesce(shareholder_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update
          set percentage = excluded.percentage, net_distributable_profit = excluded.net_distributable_profit, calculated_amount = excluded.calculated_amount, closure_id = excluded.closure_id, status = 'calculated'
          where public.profit_allocations.status in ('calculated','void');
    end loop;
  end if;
  update public.monthly_financial_closures set total_order_profit = (f->>'order_profit')::numeric, operating_expenses = (f->>'operating_expenses')::numeric, net_distributable_profit = net where id = v_c.id;
  return f || jsonb_build_object('distributable', net > 0, 'allocations', coalesce((select jsonb_agg(jsonb_build_object('party_type', party_type, 'shareholder_id', shareholder_id, 'percentage', percentage, 'amount', calculated_amount) order by party_type desc, id) from public.profit_allocations where period_month = v_m and status <> 'void'), '[]'::jsonb));
end $$;

create or replace function public.approve_month_allocations(p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_m date := public._month_start(p_month);
begin
  if not public.has_permission('financial_closing','approve') then raise exception 'Not permitted'; end if;
  if exists (select 1 from public.monthly_financial_closures where period_month = v_m and status = 'closed') then raise exception 'This financial month is closed'; end if;
  update public.profit_allocations set status = 'approved', approved_amount = calculated_amount, approved_by = auth.uid(), approved_at = now() where period_month = v_m and status = 'calculated';
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.void_allocation(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('financial_closing','approve') then raise exception 'Not permitted'; end if;
  if exists (select 1 from public.shareholder_payments where allocation_id = p_id) then raise exception 'Cannot void an allocation that has payments'; end if;
  if exists (select 1 from public.profit_allocations a join public.monthly_financial_closures c on c.period_month = a.period_month where a.id = p_id and c.status = 'closed') then raise exception 'This financial month is closed'; end if;
  update public.profit_allocations set status = 'void' where id = p_id and status in ('calculated','approved');
  if not found then raise exception 'Allocation cannot be voided'; end if;
end $$;

create or replace function public.record_shareholder_payment(p_allocation_id uuid, p_amount numeric, p_date date default current_date, p_method text default null, p_reference text default null, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.profit_allocations; paid numeric; v_id uuid;
begin
  if not public.has_permission('shareholders','create') then raise exception 'Not permitted'; end if;
  select * into a from public.profit_allocations where id = p_allocation_id for update;
  if not found then raise exception 'Allocation not found'; end if;
  if a.party_type <> 'shareholder' then raise exception 'The business reserve is not paid out to a person'; end if;
  if a.status not in ('approved','partially_paid') then raise exception 'Only approved allocations can be paid'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Payment must be greater than zero'; end if;
  select coalesce(sum(amount),0) into paid from public.shareholder_payments where allocation_id = a.id;
  if paid + p_amount > a.approved_amount then raise exception 'Payment exceeds the outstanding approved amount (%)', a.approved_amount - paid; end if;
  insert into public.shareholder_payments (shareholder_id, allocation_id, amount, paid_at, method, reference, notes, created_by) values (a.shareholder_id, a.id, p_amount, coalesce(p_date, current_date), p_method, p_reference, p_notes, auth.uid()) returning id into v_id;
  update public.profit_allocations set status = case when paid + p_amount = approved_amount then 'paid' else 'partially_paid' end where id = a.id;
  return v_id;
end $$;

create or replace function public.add_closure_adjustment(p_month date, p_amount numeric, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_m date := public._month_start(p_month); c public.monthly_financial_closures; v_id uuid;
begin
  if not public.has_permission('financial_closing','approve') then raise exception 'Not permitted'; end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'A reason is required'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'Adjustment amount cannot be zero'; end if;
  insert into public.monthly_financial_closures (period_month, status) values (v_m, 'open') on conflict (period_month) do nothing;
  select * into c from public.monthly_financial_closures where period_month = v_m;
  insert into public.closure_adjustments (closure_id, amount, reason, created_by, after_close) values (c.id, p_amount, btrim(p_reason), auth.uid(), c.status = 'closed') returning id into v_id;
  return v_id;
end $$;

create or replace function public.close_month(p_month date, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_m date := public._month_start(p_month); c public.monthly_financial_closures; f jsonb;
begin
  if not public.has_permission('financial_closing','approve') then raise exception 'Not permitted'; end if;
  select * into c from public.monthly_financial_closures where period_month = v_m;
  if found and c.status = 'closed' then return c.snapshot; end if;           -- idempotent
  if not found then raise exception 'Calculate the month before closing it'; end if;
  f := public._month_figures(v_m);
  if exists (select 1 from public.profit_allocations where period_month = v_m and status = 'calculated') then raise exception 'Approve all allocations before closing the month'; end if;
  if (f->>'net_distributable_profit')::numeric > 0 and not exists (select 1 from public.profit_allocations where period_month = v_m and status <> 'void') then raise exception 'Calculate the month before closing it'; end if;
  f := f || jsonb_build_object('rules', (select coalesce(jsonb_agg(jsonb_build_object('party_type', party_type, 'shareholder_id', shareholder_id, 'percentage', percentage)), '[]'::jsonb) from public.shareholder_allocation_rules where effective_from <= (v_m + interval '1 month - 1 day')::date and (effective_to is null or effective_to >= (v_m + interval '1 month - 1 day')::date)),
    'allocations', (select coalesce(jsonb_agg(jsonb_build_object('party_type', party_type, 'shareholder_id', shareholder_id, 'percentage', percentage, 'approved_amount', approved_amount)), '[]'::jsonb) from public.profit_allocations where period_month = v_m and status <> 'void'),
    'closed_at', now());
  update public.monthly_financial_closures set status = 'closed', closed_by = auth.uid(), closed_at = now(), notes = p_notes, snapshot = f,
    total_order_profit = (f->>'order_profit')::numeric, operating_expenses = (f->>'operating_expenses')::numeric, net_distributable_profit = (f->>'net_distributable_profit')::numeric where id = c.id;
  insert into public.audit_logs (user_id, action, module, table_name, record_id, new_values) values (auth.uid(), 'close_month', 'financial_closing', 'monthly_financial_closures', c.id::text, f);
  return f;
end $$;

create or replace function public.get_month_review(p_month date) returns jsonb
language sql stable security invoker set search_path = public as $$
  select public._month_figures(p_month) || jsonb_build_object(
    'closure', (select to_jsonb(c) - 'snapshot' from public.monthly_financial_closures c where c.period_month = public._month_start(p_month)),
    'snapshot', (select c.snapshot from public.monthly_financial_closures c where c.period_month = public._month_start(p_month)),
    'allocations', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'party_type', a.party_type, 'shareholder_id', a.shareholder_id, 'name', coalesce(s.full_name, 'Business reserve'), 'percentage', a.percentage,
        'calculated_amount', a.calculated_amount, 'approved_amount', a.approved_amount, 'status', a.status,
        'paid', coalesce((select sum(p.amount) from public.shareholder_payments p where p.allocation_id = a.id), 0)) order by a.party_type desc, s.full_name)
      from public.profit_allocations a left join public.shareholders s on s.id = a.shareholder_id where a.period_month = public._month_start(p_month) and a.status <> 'void'), '[]'::jsonb),
    'adjustment_list', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'reason', a.reason, 'after_close', a.after_close, 'carried_to_month', a.carried_to_month, 'created_at', a.created_at) order by a.created_at)
      from public.closure_adjustments a join public.monthly_financial_closures c on c.id = a.closure_id where c.period_month = public._month_start(p_month)), '[]'::jsonb))
$$;

revoke all on function public.set_allocation_rules(date, jsonb), public.calculate_month_distribution(date), public.approve_month_allocations(date), public.void_allocation(uuid),
  public.record_shareholder_payment(uuid, numeric, date, text, text, text), public.add_closure_adjustment(date, numeric, text), public.close_month(date, text) from public, anon;
grant execute on function public.set_allocation_rules(date, jsonb), public.calculate_month_distribution(date), public.approve_month_allocations(date), public.void_allocation(uuid),
  public.record_shareholder_payment(uuid, numeric, date, text, text, text), public.add_closure_adjustment(date, numeric, text), public.close_month(date, text),
  public.get_month_review(date), public.split_amount(numeric, numeric[], int), public._month_figures(date) to authenticated;
