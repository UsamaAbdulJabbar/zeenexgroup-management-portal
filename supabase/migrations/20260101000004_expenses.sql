-- ============================================================================
-- 004  EXPENSES (original stored once; allocations hold per-entity shares)
-- ============================================================================
create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.business_expenses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_id uuid references public.expense_categories(id),
  scope text not null default 'entity' check (scope in ('entity','shared','group')),
  entity_id uuid references public.business_entities(id),  -- only when scope = 'entity'
  description text,
  amount numeric(18,4) not null check (amount >= 0),
  currency text not null default 'GBP' references public.currencies(code),
  exchange_rate numeric(18,8) not null default 1 check (exchange_rate > 0),
  amount_gbp numeric(18,4) not null,
  expense_date date not null,
  due_date date,
  payment_date date,
  payment_method text,
  is_recurring boolean not null default false,
  recurring_id uuid,
  payment_status text not null default 'upcoming' check (payment_status in ('upcoming','due','paid','overdue','cancelled')),
  receipt_path text,
  notes text,
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'entity') = (entity_id is not null))
);
create index business_expenses_date_idx on public.business_expenses (expense_date desc);
create index business_expenses_entity_idx on public.business_expenses (entity_id);
create trigger business_expenses_updated before update on public.business_expenses for each row execute function public.set_updated_at();

create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_id uuid references public.expense_categories(id),
  scope text not null default 'entity' check (scope in ('entity','shared','group')),
  entity_id uuid references public.business_entities(id),
  amount numeric(18,4) not null check (amount >= 0),
  currency text not null default 'GBP' references public.currencies(code),
  frequency text not null check (frequency in ('weekly','monthly','quarterly','yearly','custom')),
  custom_interval_days int check (custom_interval_days is null or custom_interval_days > 0),
  start_date date not null,
  next_due_date date not null,
  end_date date,
  is_active boolean not null default true,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger recurring_expenses_updated before update on public.recurring_expenses for each row execute function public.set_updated_at();
alter table public.business_expenses add constraint business_expenses_recurring_fk
  foreign key (recurring_id) references public.recurring_expenses(id) on delete set null;
-- Idempotent generation: one generated expense per recurring template per due date.
create unique index business_expenses_recurring_due_uq on public.business_expenses (recurring_id, due_date) where recurring_id is not null;

create table public.expense_allocations (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.business_expenses(id) on delete cascade,
  entity_id uuid references public.business_entities(id),  -- NULL = unallocated group share
  percentage numeric(7,4) not null check (percentage > 0 and percentage <= 100),
  amount_gbp numeric(18,4) not null,
  created_at timestamptz not null default now()
);
create index expense_allocations_expense_idx on public.expense_allocations(expense_id);
create index expense_allocations_entity_idx on public.expense_allocations(entity_id);
