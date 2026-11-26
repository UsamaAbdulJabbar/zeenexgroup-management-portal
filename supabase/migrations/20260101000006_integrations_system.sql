-- ============================================================================
-- 006  INTEGRATIONS, NOTIFICATIONS, AUDIT, SETTINGS
-- ============================================================================
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  kind text not null unique check (kind in ('currency_api','email')),
  provider text, status text not null default 'not_configured', config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Credentials: readable ONLY by the service role (Edge Functions). No RLS policies are defined,
-- and privileges are revoked from anon/authenticated.
create table public.integration_secrets (
  id uuid primary key default gen_random_uuid(),
  entity_integration_id uuid references public.entity_platform_integrations(id) on delete cascade,
  integration_id uuid references public.integrations(id) on delete cascade,
  secret_name text not null, secret_value text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.integration_secrets enable row level security;
revoke all on public.integration_secrets from anon, authenticated;

create table public.integration_sync_logs (
  id uuid primary key default gen_random_uuid(),
  entity_integration_id uuid not null references public.entity_platform_integrations(id) on delete cascade,
  trigger text not null check (trigger in ('manual','scheduled','webhook')),
  status text not null check (status in ('running','success','failed')),
  records_processed int not null default 0, error_message text,
  started_at timestamptz not null default now(), finished_at timestamptz
);
create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  entity_integration_id uuid not null references public.entity_platform_integrations(id) on delete cascade,
  external_event_id text not null, topic text, payload jsonb,
  status text not null default 'received' check (status in ('received','processed','failed')),
  error_message text, received_at timestamptz not null default now(), processed_at timestamptz,
  unique (entity_integration_id, external_event_id)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade, -- NULL = visible to anyone holding the module permission
  required_module text,
  title text not null, body text, priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  link text, created_at timestamptz not null default now()
);
create index notifications_created_idx on public.notifications (created_at desc);
create table public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid, action text not null, module text, table_name text, record_id text,
  previous_values jsonb, new_values jsonb, ip_address text,
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_module_idx on public.audit_logs (module, created_at desc);

create table public.system_settings (
  key text primary key, value jsonb not null, description text,
  updated_by uuid references public.profiles(id), updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Audit trigger (append-only log; writes happen via SECURITY DEFINER trigger)
-- ---------------------------------------------------------------------------
create or replace function public.request_ip() returns text
language plpgsql stable as $$
declare v text;
begin
  v := current_setting('request.headers', true);
  if v is null or v = '' then return null; end if;
  return split_part((v::jsonb ->> 'x-forwarded-for'), ',', 1);
exception when others then return null;
end $$;

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;
  insert into public.audit_logs (user_id, action, module, table_name, record_id, previous_values, new_values, ip_address)
  values (auth.uid(), lower(tg_op), tg_argv[0], tg_table_name, coalesce(v_new->>'id', v_old->>'id'), v_old, v_new, public.request_ip());
  return coalesce(new, old);
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('profiles','users'), ('roles','users'), ('role_permissions','users'), ('user_entity_access','users'),
    ('business_entities','business_entities'), ('entity_payment_settings','business_entities'),
    ('entity_tax_settings','business_entities'), ('sales_orders','sales'), ('refunds','sales'),
    ('order_adjustments','sales'), ('business_expenses','expenses'), ('recurring_expenses','expenses'),
    ('shareholders','shareholders'), ('shareholder_allocation_rules','shareholders'),
    ('profit_allocations','shareholders'), ('shareholder_payments','shareholders'),
    ('employees','employees'),
    ('exchange_rates','currency'), ('monthly_financial_closures','financial_closing'),
    ('closure_adjustments','financial_closing'), ('system_settings','settings')
  ) as t(tbl, module)
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function public.audit_row_change(%2$L)', r.tbl, r.module);
  end loop;
end $$;

-- Closed-month protection: only a Super Admin (or a direct SQL/service session) may modify
-- orders or expenses dated inside a CLOSED month. Corrections otherwise go through adjustments.
create or replace function public.block_closed_month_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_date date; v_closed boolean;
begin
  if auth.uid() is null or public.is_super_admin() then return coalesce(new, old); end if;
  v_date := case tg_table_name when 'sales_orders' then coalesce(old.order_date, new.order_date)
                               else coalesce(old.expense_date, new.expense_date) end;
  select exists (select 1 from public.monthly_financial_closures c
                 where c.period_month = date_trunc('month', v_date)::date and c.status = 'closed') into v_closed;
  if v_closed then raise exception 'This financial month is closed. Use an adjustment entry instead.'; end if;
  return coalesce(new, old);
end $$;
create trigger sales_orders_closed_guard before update or delete on public.sales_orders
  for each row execute function public.block_closed_month_changes();
create trigger business_expenses_closed_guard before update or delete on public.business_expenses
  for each row execute function public.block_closed_month_changes();

create or replace function public.protect_closed_closure() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'closed' then raise exception 'A closed financial month cannot be modified or deleted'; end if;
  return coalesce(new, old);
end $$;
create trigger mfc_closed_guard before update or delete on public.monthly_financial_closures
  for each row execute function public.protect_closed_closure();
