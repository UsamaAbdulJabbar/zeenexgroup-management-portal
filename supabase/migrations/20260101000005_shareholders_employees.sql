-- ============================================================================
-- 005  SHAREHOLDERS / PROFIT ALLOCATION / EMPLOYEES / DEPARTMENTS
-- ============================================================================
create table public.shareholders (
  id uuid primary key default gen_random_uuid(),
  full_name text not null, email text, phone text, whatsapp text,
  joining_date date, status text not null default 'active' check (status in ('active','inactive')),
  notes text, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger shareholders_updated before update on public.shareholders for each row execute function public.set_updated_at();

-- Rule LINES grouped by effective_from. A "set" = all active lines sharing an effective_from; must total 100.
create table public.shareholder_allocation_rules (
  id uuid primary key default gen_random_uuid(),
  party_type text not null check (party_type in ('reserve','shareholder')),
  shareholder_id uuid references public.shareholders(id),
  percentage numeric(7,4) not null check (percentage >= 0 and percentage <= 100),
  effective_from date not null,
  effective_to date,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check ((party_type = 'shareholder') = (shareholder_id is not null))
);Or 

create table public.monthly_financial_closures (
  id uuid primary key default gen_random_uuid(),
  period_month date not null unique check (period_month = date_trunc('month', period_month)::date),
  status text not null default 'open' check (status in ('open','in_review','closed')),
  total_order_profit numeric(18,4), operating_expenses numeric(18,4), net_distributable_profit numeric(18,4),
  snapshot jsonb,
  closed_by uuid references public.profiles(id), closed_at timestamptz, notes text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger mfc_updated before update on public.monthly_financial_closures for each row execute function public.set_updated_at();

create table public.closure_adjustments (
  id uuid primary key default gen_random_uuid(),
  closure_id uuid not null references public.monthly_financial_closures(id),
  amount numeric(18,4) not null, currency text not null default 'GBP', reason text not null,
  created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);

create table public.profit_allocations (
  id uuid primary key default gen_random_uuid(),
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  party_type text not null check (party_type in ('reserve','shareholder')),
  shareholder_id uuid references public.shareholders(id),
  percentage numeric(7,4) not null,
  net_distributable_profit numeric(18,4) not null,
  calculated_amount numeric(18,4) not null check (calculated_amount >= 0),
  approved_amount numeric(18,4) check (approved_amount is null or approved_amount >= 0),
  status text not null default 'calculated' check (status in ('calculated','approved','partially_paid','paid','void')),
  closure_id uuid references public.monthly_financial_closures(id),
  approved_by uuid references public.profiles(id), approved_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((party_type = 'shareholder') = (shareholder_id is not null))
);
-- Idempotency: one allocation per party per month.
create unique index profit_allocations_uq on public.profit_allocations
  (period_month, party_type, coalesce(shareholder_id, '00000000-0000-0000-0000-000000000000'::uuid));
create trigger profit_allocations_updated before update on public.profit_allocations for each row execute function public.set_updated_at();

create table public.shareholder_payments (
  id uuid primary key default gen_random_uuid(),
  shareholder_id uuid not null references public.shareholders(id),
  allocation_id uuid references public.profit_allocations(id),
  amount numeric(18,4) not null check (amount > 0), currency text not null default 'GBP',
  paid_at date not null default current_date, method text, reference text, notes text,
  created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique, description text, is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger departments_updated before update on public.departments for each row execute function public.set_updated_at();

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  employee_code text unique,
  full_name text not null, email text, phone text, whatsapp text,
  department_id uuid references public.departments(id),
  designation text,
  employment_type text not null default 'permanent' check (employment_type in ('permanent','probation','intern')),
  job_type text not null default 'full_time' check (job_type in ('full_time','part_time','remote')),
  joining_date date,
  salary numeric(18,4), salary_currency text not null default 'PKR',
  status text not null default 'active' check (status in ('active','inactive','resigned','terminated')),
  photo_path text, address text, emergency_contact text, notes text,
  deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger employees_updated before update on public.employees for each row execute function public.set_updated_at();

-- Sensitive identifiers live in a separate table behind a separate permission module.
create table public.employee_sensitive (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  cnic text, updated_at timestamptz not null default now()
);
create table public.employee_history (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  change_type text not null, details jsonb, effective_date date not null default current_date,
  created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.employee_performance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  review_period text not null, rating numeric(3,1) check (rating between 0 and 10), notes text,
  reviewed_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
