-- ============================================================================
-- 013  EXPENSES: transactional save with allocations, recurring generation,
--      status refresh, payment, soft delete, dashboard aggregation.
-- Contract: the ORIGINAL expense is stored once in business_expenses; every consolidated figure
-- comes from SUM(expense_allocations.amount_gbp) so shared expenses are never double counted.
-- ============================================================================

-- Shared recurring templates need their split stored.
alter table public.recurring_expenses add column if not exists allocations jsonb;

-- Largest-remainder split of p_total across p_weights at 4 dp; parts sum EXACTLY to p_total.
create or replace function public.split_amount_4dp(p_total numeric, p_weights numeric[]) returns numeric[]
language plpgsql immutable as $$
declare
  n int := coalesce(array_length(p_weights, 1), 0);
  wsum numeric; t numeric := round(p_total, 4);
  raw numeric[]; fl numeric[]; frac numeric[]; i int; rem_units int; idx int; best numeric; k int;
begin
  if n = 0 then return '{}'; end if;
  select sum(w) into wsum from unnest(p_weights) w;
  if wsum is null or wsum <= 0 then raise exception 'Weights must total more than zero'; end if;
  raw := array[]::numeric[]; fl := array[]::numeric[]; frac := array[]::numeric[];
  for i in 1..n loop
    raw[i] := t * p_weights[i] / wsum;
    fl[i] := trunc(raw[i], 4);
    frac[i] := raw[i] - fl[i];
  end loop;
  rem_units := round((t - (select sum(x) from unnest(fl) x)) * 10000)::int;
  for k in 1..greatest(rem_units, 0) loop
    best := -1; idx := 1;
    for i in 1..n loop if frac[i] > best then best := frac[i]; idx := i; end if; end loop;
    fl[idx] := fl[idx] + 0.0001; frac[idx] := -1;
  end loop;
  return fl;
end $$;

-- Writes allocation rows for one expense from its scope. Caller has already validated permissions.
create or replace function public._write_expense_allocations(p_expense uuid, p_scope text, p_entity uuid, p_amount_gbp numeric, p_alloc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare ents uuid[]; pcts numeric[]; amts numeric[]; i int; total numeric;
begin
  delete from public.expense_allocations where expense_id = p_expense;
  if p_scope = 'entity' then
    insert into public.expense_allocations (expense_id, entity_id, percentage, amount_gbp) values (p_expense, p_entity, 100, p_amount_gbp);
  elsif p_scope = 'group' then
    insert into public.expense_allocations (expense_id, entity_id, percentage, amount_gbp) values (p_expense, null, 100, p_amount_gbp);
  else
    select array_agg((a->>'entity_id')::uuid), array_agg((a->>'percentage')::numeric)
      into ents, pcts from jsonb_array_elements(coalesce(p_alloc, '[]'::jsonb)) a;
    if ents is null or array_length(ents,1) < 1 then raise exception 'Shared expenses need at least one business allocation'; end if;
    select sum(x) into total from unnest(pcts) x;
    if total <> 100 then raise exception 'Shared allocation percentages must total 100 (currently %)', total; end if;
    if exists (select 1 from unnest(pcts) x where x <= 0) then raise exception 'Each allocation percentage must be greater than zero'; end if;
    if (select count(distinct e) from unnest(ents) e) <> array_length(ents,1) then raise exception 'A business can only appear once in an allocation'; end if;
    amts := public.split_amount_4dp(p_amount_gbp, pcts);
    for i in 1..array_length(ents,1) loop
      insert into public.expense_allocations (expense_id, entity_id, percentage, amount_gbp) values (p_expense, ents[i], pcts[i], amts[i]);
    end loop;
  end if;
end $$;
revoke all on function public._write_expense_allocations(uuid, text, uuid, numeric, jsonb) from public, anon, authenticated;

-- Creates (p_id null) or updates an expense and its allocations in ONE transaction.
-- SECURITY DEFINER because rewriting allocations needs delete rights that an editor may lack;
-- permissions and entity access are therefore checked explicitly below.
create or replace function public.save_expense(p_id uuid, p jsonb, p_allocations jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id; v_scope text := coalesce(p->>'scope','entity'); v_entity uuid := nullif(p->>'entity_id','')::uuid;
  v_cur text := coalesce(nullif(p->>'currency',''),'GBP'); v_rate numeric; v_amount numeric := (p->>'amount')::numeric;
  v_gbp numeric; v_old public.business_expenses; a jsonb; v_status text;
begin
  if not public.has_permission('expenses', case when p_id is null then 'create' else 'edit' end) then raise exception 'Not permitted'; end if;
  if v_scope not in ('entity','shared','group') then raise exception 'Invalid scope'; end if;
  if v_amount is null or v_amount < 0 then raise exception 'Amount must be zero or more'; end if;
  v_rate := case when v_cur = 'GBP' then 1 else coalesce(nullif(p->>'exchange_rate','')::numeric, 0) end;
  if v_rate <= 0 then raise exception 'Exchange rate must be greater than zero'; end if;
  v_gbp := round(v_amount * v_rate, 4);

  if v_scope = 'entity' then
    if v_entity is null then raise exception 'Select a business'; end if;
    if not public.can_access_entity(v_entity) then raise exception 'Not permitted'; end if;
  else
    v_entity := null;
    if v_scope = 'shared' then
      for a in select * from jsonb_array_elements(coalesce(p_allocations,'[]'::jsonb)) loop
        if not public.can_access_entity((a->>'entity_id')::uuid) then raise exception 'Not permitted'; end if;
      end loop;
    end if;
  end if;

  v_status := coalesce(nullif(p->>'payment_status',''),'upcoming');
  if v_status not in ('upcoming','due','paid','overdue','cancelled') then raise exception 'Invalid payment status'; end if;

  if v_id is null then
    insert into public.business_expenses (name, category_id, scope, entity_id, description, amount, currency, exchange_rate, amount_gbp,
      expense_date, due_date, payment_date, payment_method, is_recurring, recurring_id, payment_status, receipt_path, notes, created_by)
    values (p->>'name', nullif(p->>'category_id','')::uuid, v_scope, v_entity, nullif(p->>'description',''), v_amount, v_cur, v_rate, v_gbp,
      (p->>'expense_date')::date, nullif(p->>'due_date','')::date, nullif(p->>'payment_date','')::date, nullif(p->>'payment_method',''),
      coalesce((p->>'is_recurring')::boolean,false), nullif(p->>'recurring_id','')::uuid, v_status, nullif(p->>'receipt_path',''), nullif(p->>'notes',''), auth.uid())
    returning id into v_id;
  else
    select * into v_old from public.business_expenses where id = v_id and deleted_at is null;
    if not found then raise exception 'Expense not found'; end if;
    if v_old.entity_id is not null and not public.can_access_entity(v_old.entity_id) then raise exception 'Not permitted'; end if;
    update public.business_expenses set name = p->>'name', category_id = nullif(p->>'category_id','')::uuid, scope = v_scope, entity_id = v_entity,
      description = nullif(p->>'description',''), amount = v_amount, currency = v_cur, exchange_rate = v_rate, amount_gbp = v_gbp,
      expense_date = (p->>'expense_date')::date, due_date = nullif(p->>'due_date','')::date, payment_date = nullif(p->>'payment_date','')::date,
      payment_method = nullif(p->>'payment_method',''), is_recurring = coalesce((p->>'is_recurring')::boolean, is_recurring),
      payment_status = v_status, receipt_path = coalesce(nullif(p->>'receipt_path',''), receipt_path), notes = nullif(p->>'notes','')
    where id = v_id;
  end if;
  perform public._write_expense_allocations(v_id, v_scope, v_entity, v_gbp, p_allocations);
  return v_id;
end $$;

-- Soft delete (needs the 'delete' permission, unlike a plain update).
create or replace function public.delete_expense(p_id uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.has_permission('expenses','delete') then raise exception 'Not permitted'; end if;
  update public.business_expenses set deleted_at = now() where id = p_id and deleted_at is null;
  if not found then raise exception 'Expense not found or not permitted'; end if;
end $$;

create or replace function public.mark_expense_paid(p_id uuid, p_date date default current_date, p_method text default null) returns void
language plpgsql security invoker set search_path = public as $$
declare v_status text;
begin
  select payment_status into v_status from public.business_expenses where id = p_id and deleted_at is null;
  if not found then raise exception 'Expense not found or not permitted'; end if;
  if v_status = 'cancelled' then raise exception 'A cancelled expense cannot be marked as paid'; end if;
  update public.business_expenses set payment_status = 'paid', payment_date = p_date, payment_method = coalesce(nullif(p_method,''), payment_method) where id = p_id;
  if not found then raise exception 'Not permitted'; end if;
end $$;

-- Next occurrence after p_cur. Monthly/quarterly/yearly keep the START DATE's day-of-month, clamped to month end (31 Jan -> 28 Feb -> 31 Mar).
create or replace function public.next_recurrence(p_cur date, p_freq text, p_interval int, p_start date) returns date
language plpgsql immutable as $$
declare m int; first date; last_day int;
begin
  if p_freq = 'weekly' then return p_cur + 7; end if;
  if p_freq = 'custom' then return p_cur + greatest(coalesce(p_interval, 1), 1); end if;
  m := case p_freq when 'monthly' then 1 when 'quarterly' then 3 when 'yearly' then 12 else null end;
  if m is null then raise exception 'Unknown frequency %', p_freq; end if;
  first := (date_trunc('month', p_cur) + make_interval(months => m))::date;
  last_day := extract(day from (first + interval '1 month - 1 day'))::int;
  return first + (least(extract(day from p_start)::int, last_day) - 1);
end $$;

-- Idempotent: creates 'upcoming' expenses for every active template up to p_until and advances next_due_date.
-- NEVER marks anything paid. Templates in a non-GBP currency with no stored rate are skipped (reported).
create or replace function public.generate_due_recurring_expenses(p_until date default current_date + 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.recurring_expenses; v_rate numeric; v_gbp numeric; v_id uuid; v_created int := 0; v_skipped int := 0; guard int; v_alloc jsonb;
begin
  if not public.has_permission('expenses','create') then raise exception 'Not permitted'; end if;
  for t in select * from public.recurring_expenses where is_active and next_due_date <= p_until
           and (entity_id is null or public.can_access_entity(entity_id)) order by next_due_date for update loop
    if t.currency = 'GBP' then v_rate := 1;
    else
      select rate into v_rate from public.exchange_rates where from_currency = t.currency and to_currency = 'GBP' order by rate_date desc, fetched_at desc limit 1;
      if v_rate is null then v_skipped := v_skipped + 1; continue; end if;
    end if;
    v_gbp := round(t.amount * v_rate, 4);
    guard := 0;
    while t.next_due_date <= p_until and guard < 500 loop
      guard := guard + 1;
      if t.end_date is not null and t.next_due_date > t.end_date then exit; end if;
      v_id := null;
      insert into public.business_expenses (name, category_id, scope, entity_id, amount, currency, exchange_rate, amount_gbp, expense_date, due_date,
        is_recurring, recurring_id, payment_status, created_by)
      values (t.name, t.category_id, t.scope, t.entity_id, t.amount, t.currency, v_rate, v_gbp, t.next_due_date, t.next_due_date, true, t.id, 'upcoming', auth.uid())
      on conflict (recurring_id, due_date) where recurring_id is not null do nothing
      returning id into v_id;
      if v_id is not null then
        v_alloc := case when t.scope = 'shared' then t.allocations else null end;
        perform public._write_expense_allocations(v_id, t.scope, t.entity_id, v_gbp, v_alloc);
        v_created := v_created + 1;
      end if;
      t.next_due_date := public.next_recurrence(t.next_due_date, t.frequency, t.custom_interval_days, t.start_date);
    end loop;
    if t.end_date is not null and t.next_due_date > t.end_date then t.is_active := false; end if;
    update public.recurring_expenses set next_due_date = t.next_due_date, is_active = t.is_active where id = t.id;
  end loop;
  return jsonb_build_object('created', v_created, 'skipped_missing_rate', v_skipped);
end $$;

-- Housekeeping: upcoming -> due (within 7 days) and unpaid past-due -> overdue. Never touches paid / cancelled
-- and skips CLOSED months (their figures are frozen). DEFINER so it works for any signed-in user and for scheduled jobs.
create or replace function public.refresh_expense_statuses() returns int
language plpgsql security definer set search_path = public as $$
declare n1 int; n2 int;
begin
  update public.business_expenses e set payment_status = 'overdue'
  where e.deleted_at is null and e.payment_status in ('upcoming','due') and e.due_date is not null and e.due_date < current_date
    and not exists (select 1 from public.monthly_financial_closures c where c.status = 'closed' and c.period_month = date_trunc('month', e.expense_date)::date);
  get diagnostics n1 = row_count;
  update public.business_expenses e set payment_status = 'due'
  where e.deleted_at is null and e.payment_status = 'upcoming' and e.due_date is not null and e.due_date <= current_date + 7
    and not exists (select 1 from public.monthly_financial_closures c where c.status = 'closed' and c.period_month = date_trunc('month', e.expense_date)::date);
  get diagnostics n2 = row_count;
  return n1 + n2;
end $$;
revoke all on function public.refresh_expense_statuses() from public, anon;
grant execute on function public.refresh_expense_statuses() to authenticated;

-- A restricted user must not see another business's expense, including SHARED ones where none of their businesses is allocated.
drop policy if exists business_expenses_sel on public.business_expenses;
create policy business_expenses_sel on public.business_expenses for select to authenticated
using (public.has_permission('expenses','view') and (
  scope = 'group'
  or (scope = 'entity' and public.can_access_entity(entity_id))
  or (scope = 'shared' and exists (select 1 from public.expense_allocations a
        where a.expense_id = business_expenses.id and a.entity_id is not null and public.can_access_entity(a.entity_id)))));

-- Dashboard aggregation (SECURITY INVOKER: RLS applies). Amounts are ALLOCATION amounts, so an entity filter
-- returns that entity's share and the all-business total counts each expense once.
--   monthly/yearly = by expense_date (current month / year); paid = paid expenses dated this year;
--   unpaid/overdue = all-time outstanding (not cancelled); category/entity splits = current year, excluding cancelled.
create or replace function public.get_expense_summary(p_entity uuid default null) returns jsonb
language sql stable security invoker set search_path = public as $$
with x as (
  select b.id, b.expense_date, b.due_date, b.payment_status, a.amount_gbp, a.entity_id, c.name as category
  from public.business_expenses b
  join public.expense_allocations a on a.expense_id = b.id
  left join public.expense_categories c on c.id = b.category_id
  where b.deleted_at is null and b.payment_status <> 'cancelled' and (p_entity is null or a.entity_id = p_entity)
)
select jsonb_build_object(
  'monthly_total', coalesce((select sum(amount_gbp) from x where date_trunc('month', expense_date) = date_trunc('month', current_date)), 0),
  'yearly_total',  coalesce((select sum(amount_gbp) from x where date_trunc('year', expense_date) = date_trunc('year', current_date)), 0),
  'paid',    coalesce((select sum(amount_gbp) from x where payment_status = 'paid' and date_trunc('year', expense_date) = date_trunc('year', current_date)), 0),
  'unpaid',  coalesce((select sum(amount_gbp) from x where payment_status in ('upcoming','due','overdue')), 0),
  'overdue', coalesce((select sum(amount_gbp) from x where payment_status = 'overdue'), 0),
  'upcoming_30', coalesce((select sum(amount_gbp) from x where payment_status in ('upcoming','due') and due_date between current_date and current_date + 30), 0),
  'by_category', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(category,'Uncategorised'), 'amount', s) order by s desc)
     from (select category, sum(amount_gbp) s from x where date_trunc('year', expense_date) = date_trunc('year', current_date) group by category) q), '[]'::jsonb),
  'by_entity', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(e.name,'Whole group (unallocated)'), 'amount', s) order by s desc)
     from (select entity_id, sum(amount_gbp) s from x where date_trunc('year', expense_date) = date_trunc('year', current_date) group by entity_id) q
     left join public.business_entities e on e.id = q.entity_id), '[]'::jsonb),
  'trend', (select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'amount', coalesce((select sum(amount_gbp) from x where date_trunc('month', expense_date) = m), 0)) order by m)
     from generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') m)
)
$$;
grant execute on function public.get_expense_summary(uuid), public.save_expense(uuid, jsonb, jsonb), public.delete_expense(uuid),
  public.mark_expense_paid(uuid, date, text), public.generate_due_recurring_expenses(date), public.next_recurrence(date, text, int, date),
  public.split_amount_4dp(numeric, numeric[]) to authenticated;
