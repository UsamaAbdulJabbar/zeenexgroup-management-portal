-- ============================================================================
-- 002  BUSINESS ENTITIES, PAYMENT / TAX SETTINGS (versioned), CURRENCY
-- ============================================================================

create table public.currencies (
  code text primary key check (code = upper(code) and length(code) = 3),
  name text not null,
  symbol text not null,
  decimals int not null default 2,
  is_active boolean not null default true
);

create table public.business_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  logo_url text,
  domain text,
  country text,
  description text,
  platform text not null default 'other' check (platform in ('shopify','woocommerce','custom_website','other')),
  supplier_name text,
  supplier_country text,
  selling_currency text references public.currencies(code),
  supplier_currency text references public.currencies(code),
  reporting_currency text not null default 'GBP' references public.currencies(code),
  status text not null default 'pending_setup' check (status in ('active','inactive','pending_setup')),
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index business_entities_name_uq on public.business_entities (lower(name)) where deleted_at is null;
create trigger business_entities_updated before update on public.business_entities for each row execute function public.set_updated_at();

alter table public.user_entity_access
  add constraint user_entity_access_entity_fk foreign key (entity_id) references public.business_entities(id) on delete cascade;

-- Payment-fee configuration is VERSIONED: a change inserts a new row; old rows are kept.
create table public.entity_payment_settings (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  payment_provider text,
  mdr_percentage numeric(7,4) not null default 0 check (mdr_percentage >= 0 and mdr_percentage <= 100),
  fixed_fee numeric(18,4) not null default 0 check (fixed_fee >= 0),
  fee_currency text not null default 'GBP' references public.currencies(code),
  calculation_base text not null default 'tax_inclusive_total'
    check (calculation_base in ('product_subtotal','discounted_subtotal','shipping_charges','tax_inclusive_total','tax_exclusive_total')),
  effective_from date not null default current_date,
  effective_to date,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index entity_payment_settings_lookup on public.entity_payment_settings (entity_id, is_active, effective_from desc);
create trigger eps_updated before update on public.entity_payment_settings for each row execute function public.set_updated_at();

create table public.entity_tax_settings (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  vat_percentage numeric(7,4) not null default 0 check (vat_percentage >= 0 and vat_percentage <= 100),
  tax_treatment text not null default 'inclusive' check (tax_treatment in ('inclusive','exclusive')),
  effective_from date not null default current_date,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index entity_tax_settings_lookup on public.entity_tax_settings (entity_id, effective_from desc);

-- Per-entity ecommerce connection (non-secret metadata only; secrets live in integration_secrets).
create table public.entity_platform_integrations (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  platform text not null check (platform in ('shopify','woocommerce')),
  store_url text,
  status text not null default 'not_connected' check (status in ('not_connected','connected','error')),
  last_sync_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, platform)
);
create trigger epi_updated before update on public.entity_platform_integrations for each row execute function public.set_updated_at();

create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  from_currency text not null references public.currencies(code),
  to_currency text not null references public.currencies(code),
  rate numeric(18,8) not null check (rate > 0),
  rate_date date not null default current_date,
  source text not null default 'manual',
  is_manual boolean not null default true,
  fetched_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index exchange_rates_lookup on public.exchange_rates (from_currency, to_currency, rate_date desc, fetched_at desc);

-- Convenience view: entity + its CURRENT payment & tax settings. RLS of the base tables applies.
create or replace view public.business_entities_current with (security_invoker = true) as
select e.*,
       ps.mdr_percentage, ps.fixed_fee, ps.fee_currency, ps.calculation_base, ps.payment_provider,
       ts.vat_percentage, ts.tax_treatment
from public.business_entities e
left join lateral (
  select * from public.entity_payment_settings x
  where x.entity_id = e.id and x.is_active
  order by x.effective_from desc, x.created_at desc limit 1) ps on true
left join lateral (
  select * from public.entity_tax_settings x
  where x.entity_id = e.id
  order by x.effective_from desc, x.created_at desc limit 1) ts on true
where e.deleted_at is null;

-- ---------------------------------------------------------------------------
-- Transactional save of an entity + versioned settings.
-- ---------------------------------------------------------------------------
create or replace function public.save_business_entity(
  p_id uuid, p_entity jsonb, p_payment jsonb, p_tax jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_cur public.entity_payment_settings%rowtype;
  v_tax public.entity_tax_settings%rowtype;
begin
  if v_id is null then
    if not public.has_permission('business_entities','create') then raise exception 'Not permitted'; end if;
    insert into public.business_entities (name, logo_url, domain, country, description, platform, supplier_name,
        supplier_country, selling_currency, supplier_currency, reporting_currency, status, created_by)
    values (trim(p_entity->>'name'), nullif(p_entity->>'logo_url',''), nullif(p_entity->>'domain',''),
        nullif(p_entity->>'country',''), nullif(p_entity->>'description',''),
        coalesce(nullif(p_entity->>'platform',''),'other'), nullif(p_entity->>'supplier_name',''),
        nullif(p_entity->>'supplier_country',''), nullif(p_entity->>'selling_currency',''),
        nullif(p_entity->>'supplier_currency',''), coalesce(nullif(p_entity->>'reporting_currency',''),'GBP'),
        coalesce(nullif(p_entity->>'status',''),'pending_setup'), auth.uid())
    returning id into v_id;
  else
    if not (public.has_permission('business_entities','edit') and public.can_access_entity(v_id)) then
      raise exception 'Not permitted';
    end if;
    update public.business_entities set
      name = trim(p_entity->>'name'), logo_url = nullif(p_entity->>'logo_url',''),
      domain = nullif(p_entity->>'domain',''), country = nullif(p_entity->>'country',''),
      description = nullif(p_entity->>'description',''),
      platform = coalesce(nullif(p_entity->>'platform',''),'other'),
      supplier_name = nullif(p_entity->>'supplier_name',''), supplier_country = nullif(p_entity->>'supplier_country',''),
      selling_currency = nullif(p_entity->>'selling_currency',''), supplier_currency = nullif(p_entity->>'supplier_currency',''),
      reporting_currency = coalesce(nullif(p_entity->>'reporting_currency',''),'GBP'),
      status = coalesce(nullif(p_entity->>'status',''), status)
    where id = v_id and deleted_at is null;
    if not found then raise exception 'Entity not found'; end if;
  end if;

  if p_payment is not null then
    select * into v_cur from public.entity_payment_settings
      where entity_id = v_id and is_active order by effective_from desc, created_at desc limit 1;
    if not found
       or v_cur.mdr_percentage is distinct from (p_payment->>'mdr_percentage')::numeric
       or v_cur.fixed_fee is distinct from (p_payment->>'fixed_fee')::numeric
       or v_cur.fee_currency is distinct from p_payment->>'fee_currency'
       or v_cur.calculation_base is distinct from p_payment->>'calculation_base'
       or v_cur.payment_provider is distinct from nullif(p_payment->>'payment_provider','') then
      update public.entity_payment_settings set is_active = false, effective_to = current_date
        where entity_id = v_id and is_active;
      insert into public.entity_payment_settings (entity_id, payment_provider, mdr_percentage, fixed_fee,
          fee_currency, calculation_base, effective_from, created_by)
      values (v_id, nullif(p_payment->>'payment_provider',''), (p_payment->>'mdr_percentage')::numeric,
          (p_payment->>'fixed_fee')::numeric, p_payment->>'fee_currency', p_payment->>'calculation_base',
          coalesce(nullif(p_payment->>'effective_from','')::date, current_date), auth.uid());
    end if;
  end if;

  if p_tax is not null then
    select * into v_tax from public.entity_tax_settings
      where entity_id = v_id order by effective_from desc, created_at desc limit 1;
    if not found
       or v_tax.vat_percentage is distinct from (p_tax->>'vat_percentage')::numeric
       or v_tax.tax_treatment is distinct from p_tax->>'tax_treatment' then
      insert into public.entity_tax_settings (entity_id, vat_percentage, tax_treatment, effective_from, created_by)
      values (v_id, (p_tax->>'vat_percentage')::numeric, p_tax->>'tax_treatment',
          coalesce(nullif(p_tax->>'effective_from','')::date, current_date), auth.uid());
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.set_entity_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_permission('business_entities','edit') and public.can_access_entity(p_id)) then
    raise exception 'Not permitted';
  end if;
  update public.business_entities set status = p_status where id = p_id and deleted_at is null;
end $$;
