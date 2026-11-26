-- ============================================================================
-- 018  CURRENCY HISTORY GUARD, NOTIFICATION GENERATORS, SETTINGS & ROLE INVARIANTS
-- ============================================================================

-- ---------------------------------------------------------------------------
-- A. Exchange rates are an append-only history.
-- ---------------------------------------------------------------------------
do $$ begin
  alter table public.exchange_rates add constraint exchange_rates_pair_chk check (from_currency <> to_currency);
exception when duplicate_object then null; end $$;

create or replace function public.exchange_rates_before_insert() returns trigger
language plpgsql as $$
begin
  new.created_by := coalesce(new.created_by, auth.uid());
  return new;
end $$;
drop trigger if exists exchange_rates_ins on public.exchange_rates;
create trigger exchange_rates_ins before insert on public.exchange_rates
  for each row execute function public.exchange_rates_before_insert();

-- Historical rates must never change: only a Super Admin (or a direct SQL/service session) may correct a row.
create or replace function public.exchange_rates_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_super_admin() then return coalesce(new, old); end if;
  raise exception 'Exchange rates are historical records and cannot be edited or deleted. Add a new rate instead.';
end $$;
drop trigger if exists exchange_rates_guard on public.exchange_rates;
create trigger exchange_rates_guard before update or delete on public.exchange_rates
  for each row execute function public.exchange_rates_guard();

-- Latest rate per currency pair (RLS of exchange_rates applies).
create or replace view public.latest_exchange_rates with (security_invoker = true) as
select distinct on (from_currency, to_currency) *
from public.exchange_rates
order by from_currency, to_currency, rate_date desc, fetched_at desc, created_at desc;
grant select on public.latest_exchange_rates to authenticated;

-- ---------------------------------------------------------------------------
-- B. Settings: typed defaults, tamper-proof updated_by, validated timezone
-- ---------------------------------------------------------------------------
insert into public.system_settings (key, value, description) values
  ('notification_settings',
   '{"expense_due_days":3,"subscription_lead_days":14,"domain_lead_days":30,"low_profit_margin_percent":10,"closing_pending_after_day":5,"recent_order_days":7}',
   'Reminder lead times and alert thresholds used by generate_notifications()')
on conflict (key) do nothing;

create or replace function public.system_settings_before_write() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  new.updated_at := now();
  if new.key = 'reporting_timezone' then
    begin
      perform now() at time zone (new.value #>> '{}');
    exception when others then
      raise exception 'Invalid reporting timezone: %', new.value #>> '{}';
    end;
  end if;
  return new;
end $$;
drop trigger if exists system_settings_write on public.system_settings;
create trigger system_settings_write before insert or update on public.system_settings
  for each row execute function public.system_settings_before_write();

-- Every signed-in user needs the reporting timezone for date filters, without needing the settings permission.
create or replace function public.get_reporting_timezone() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from public.system_settings where key = 'reporting_timezone'), 'Europe/London')
$$;
grant execute on function public.get_reporting_timezone() to authenticated;

-- ---------------------------------------------------------------------------
-- C. Role editor invariants (enforced in the database, not just the UI)
-- ---------------------------------------------------------------------------
create or replace function public.roles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- direct SQL / service role (migrations, seeds)
  if tg_op = 'INSERT' then
    new.is_system := false; new.is_super := false;               -- clients can only create custom roles
    return new;
  end if;
  if old.is_super then raise exception 'The Super Admin role cannot be modified or deleted'; end if;
  if tg_op = 'UPDATE' then
    if new.is_super is distinct from old.is_super or new.is_system is distinct from old.is_system then
      raise exception 'Role type cannot be changed';
    end if;
    if old.is_system and new.name is distinct from old.name then raise exception 'System roles cannot be renamed'; end if;
    return new;
  end if;
  if old.is_system then raise exception 'System roles cannot be deleted'; end if;
  if exists (select 1 from public.profiles p where p.role_id = old.id) then
    raise exception 'Cannot delete a role that is assigned to users. Reassign them first.';
  end if;
  return old;
end $$;
drop trigger if exists roles_guard on public.roles;
create trigger roles_guard before insert or update or delete on public.roles
  for each row execute function public.roles_guard();

-- System roles are read-only (duplicate them as a custom role); nobody can grant a permission they do not hold.
create or replace function public.role_permissions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role uuid; v_perm uuid; v_mod text; v_act text; v_system boolean; v_super boolean;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  v_role := coalesce(new.role_id, old.role_id); v_perm := coalesce(new.permission_id, old.permission_id);
  select is_system, is_super into v_system, v_super from public.roles where id = v_role;
  if v_super or v_system then raise exception 'System roles are read-only. Duplicate the role to customise it.'; end if;
  if tg_op = 'INSERT' and not public.is_super_admin() then
    select module, action into v_mod, v_act from public.permissions where id = v_perm;
    if not public.has_permission(v_mod, v_act) then
      raise exception 'You cannot grant a permission you do not have (%:%)', v_mod, v_act;
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists role_permissions_guard on public.role_permissions;
create trigger role_permissions_guard before insert or update or delete on public.role_permissions
  for each row execute function public.role_permissions_guard();

-- ---------------------------------------------------------------------------
-- D. Notification generation (idempotent)
-- ---------------------------------------------------------------------------
alter table public.notifications add column if not exists dedupe_key text;
create unique index if not exists notifications_dedupe_uq on public.notifications (dedupe_key) where dedupe_key is not null;

-- Internal rate-limit state (RLS on, no policies: only the definer function touches it)
create table if not exists public.notification_run_state (
  id int primary key default 1 check (id = 1), last_run timestamptz not null default 'epoch'
);
alter table public.notification_run_state enable row level security;
revoke all on public.notification_run_state from anon, authenticated;
insert into public.notification_run_state (id) values (1) on conflict do nothing;

/*
 generate_notifications(p_force)
   Creates alerts for: overdue / due expenses, subscription & domain renewals, loss-making and low-profit recent orders,
   month closing pending, allocations awaiting approval and failed integration syncs.
   Idempotent: each alert has a dedupe_key, so running it repeatedly never duplicates. Visibility is permission-aware through
   notifications.required_module (see the notifications SELECT policy). Self rate-limited to once per 5 minutes unless p_force.
   Returns the number of NEW notifications.

   Optional schedule on Supabase (pg_cron extension enabled):
     select cron.schedule('zeenex-notifications', '0,30 * * * *', $$select public.generate_notifications(true)$$);
*/
create or replace function public.generate_notifications(p_force boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare
  s jsonb; v_total int := 0; v_n int;
  v_due int; v_sub int; v_dom int; v_margin numeric; v_close_day int; v_recent int;
  v_prev date := date_trunc('month', current_date - interval '1 month')::date;
  v_last timestamptz;
begin
  if auth.uid() is null and current_user not in ('postgres','service_role','supabase_admin') then return 0; end if;
  select last_run into v_last from public.notification_run_state where id = 1 for update;
  if not p_force and v_last > now() - interval '5 minutes' then return 0; end if;

  select coalesce((select value from public.system_settings where key = 'notification_settings'), '{}'::jsonb) into s;
  v_due := coalesce((s->>'expense_due_days')::int, 3);
  v_sub := coalesce((s->>'subscription_lead_days')::int, 14);
  v_dom := coalesce((s->>'domain_lead_days')::int, 30);
  v_margin := coalesce((s->>'low_profit_margin_percent')::numeric, 10);
  v_close_day := coalesce((s->>'closing_pending_after_day')::int, 5);
  v_recent := coalesce((s->>'recent_order_days')::int, 7);

  -- Overdue expenses
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'expenses', 'Expense overdue: ' || b.name,
         b.amount::text || ' ' || b.currency || ' was due on ' || b.due_date, 'high', '/expenses', 'expense_overdue:' || b.id
  from public.business_expenses b
  where b.deleted_at is null and b.payment_status not in ('paid','cancelled') and b.due_date < current_date
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Expenses due soon
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'expenses', 'Expense due: ' || b.name,
         b.amount::text || ' ' || b.currency || ' is due on ' || b.due_date, 'normal', '/expenses', 'expense_due:' || b.id
  from public.business_expenses b
  where b.deleted_at is null and b.payment_status not in ('paid','cancelled')
    and b.due_date between current_date and current_date + v_due
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Subscription / domain renewals approaching (recurring templates)
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'expenses',
         case when c.name = 'Domain' then 'Domain renewal approaching: ' else 'Subscription renewal approaching: ' end || r.name,
         r.amount::text || ' ' || r.currency || ' renews on ' || r.next_due_date, 'normal', '/expenses',
         'renewal:' || r.id || ':' || r.next_due_date
  from public.recurring_expenses r left join public.expense_categories c on c.id = r.category_id
  where r.is_active and coalesce(c.name, '') not in ('Employee Salaries','Marketing','Advertising','Operations','Other')
    and r.next_due_date between current_date
        and current_date + case when c.name = 'Domain' then v_dom else v_sub end
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Loss-making recent orders
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'sales', 'Loss-making order ' || o.order_number,
         'Order profit is ' || round(o.order_profit, 2) || ' ' || o.selling_currency, 'high', '/sales/' || o.id, 'loss_order:' || o.id
  from public.sales_orders o
  where o.deleted_at is null and not o.is_archived and o.order_status <> 'cancelled'
    and o.order_date >= current_date - v_recent and o.order_profit < 0
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Low-profit recent orders (profitable or zero, margin below threshold)
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'sales', 'Low-profit order ' || o.order_number,
         'Margin is ' || round(o.profit_margin, 2) || '% (threshold ' || v_margin || '%)', 'normal', '/sales/' || o.id, 'low_profit:' || o.id
  from public.sales_orders o
  where o.deleted_at is null and not o.is_archived and o.order_status <> 'cancelled'
    and o.order_date >= current_date - v_recent and o.order_profit >= 0
    and o.net_sales_revenue > 0 and o.profit_margin < v_margin
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Monthly closing pending
  if extract(day from current_date)::int >= v_close_day
     and not exists (select 1 from public.monthly_financial_closures c where c.period_month = v_prev and c.status = 'closed') then
    insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
    values ('financial_closing', 'Monthly financial closing pending',
            'The month starting ' || v_prev || ' has not been closed yet.', 'high', '/shareholders/closing', 'closing_pending:' || v_prev)
    on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  -- Shareholder allocations awaiting approval (one alert per month)
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'shareholders', 'Shareholder allocation awaiting approval',
         count(*) || ' allocation(s) for ' || to_char(a.period_month, 'Mon YYYY') || ' are calculated but not approved.', 'high',
         '/shareholders', 'allocation_approval:' || a.period_month
  from public.profit_allocations a where a.status = 'calculated'
  group by a.period_month
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Failed integration synchronisations (last 7 days)
  insert into public.notifications (required_module, title, body, priority, link, dedupe_key)
  select 'settings', 'Synchronisation failed', coalesce(l.error_message, 'A store synchronisation failed.'), 'high',
         '/entities/' || i.entity_id, 'sync_failed:' || l.id
  from public.integration_sync_logs l join public.entity_platform_integrations i on i.id = l.entity_integration_id
  where l.status = 'failed' and l.started_at > now() - interval '7 days'
  on conflict do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  update public.notification_run_state set last_run = now() where id = 1;
  return v_total;
end $$;
revoke all on function public.generate_notifications(boolean) from public, anon;
grant execute on function public.generate_notifications(boolean) to authenticated;
