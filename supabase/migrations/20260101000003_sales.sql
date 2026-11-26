-- ============================================================================
-- 003  SALES & ORDERS  (monetary snapshot columns are stored at save time and
--      are NEVER recalculated when entity settings change)
-- ============================================================================
create table public.sales_orders (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id),
  external_order_id text,
  order_number text not null,
  platform text,
  order_date date not null,
  customer_name text,
  customer_email text,
  order_source text not null default 'manual' check (order_source in ('manual','shopify','woocommerce','import')),
  notes text,
  order_status text not null default 'pending'
    check (order_status in ('pending','processing','fulfilled','completed','cancelled','refunded','partially_refunded')),
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','failed','refunded','partially_refunded')),
  fulfilment_status text not null default 'unfulfilled' check (fulfilment_status in ('unfulfilled','partial','fulfilled','shipped','delivered')),
  -- supplier
  supplier_name text,
  supplier_order_ref text,
  supplier_payment_status text not null default 'unpaid' check (supplier_payment_status in ('unpaid','paid','refunded')),
  supplier_fulfilment_status text,
  supplier_shipping_method text not null default 'per_order' check (supplier_shipping_method in ('per_order','per_item')),
  -- currency snapshot
  selling_currency text not null default 'GBP',
  supplier_currency text not null default 'USD',
  exchange_rate numeric(18,8) not null check (exchange_rate > 0),
  exchange_rate_source text not null default 'manual',
  conversion_date date,
  -- settings snapshot
  mdr_percentage numeric(7,4) not null default 0,
  fixed_fee numeric(18,4) not null default 0,
  other_payment_fees numeric(18,4) not null default 0,
  other_order_costs numeric(18,4) not null default 0,
  mdr_base text not null default 'tax_inclusive_total',
  tax_treatment text not null default 'inclusive',
  vat_rate numeric(7,4) not null default 0,
  -- calculated totals (selling/reporting currency)
  product_subtotal numeric(18,4) not null default 0,
  discount_total numeric(18,4) not null default 0,
  customer_shipping numeric(18,4) not null default 0,
  gross_sales numeric(18,4) not null default 0,       -- total paid by customer incl. VAT
  vat_collected numeric(18,4) not null default 0,
  refund_amount numeric(18,4) not null default 0,
  net_sales_revenue numeric(18,4) not null default 0, -- ex-VAT, after refunds
  supplier_product_cost_src numeric(18,4) not null default 0,   -- supplier currency
  supplier_shipping_cost_src numeric(18,4) not null default 0,  -- supplier currency
  supplier_product_cost numeric(18,4) not null default 0,       -- converted
  supplier_shipping_cost numeric(18,4) not null default 0,      -- converted
  mdr_amount numeric(18,4) not null default 0,
  total_payment_fees numeric(18,4) not null default 0,
  order_profit numeric(18,4) not null default 0,
  profit_margin numeric(10,4) not null default 0,
  loss_amount numeric(18,4) not null default 0,
  is_archived boolean not null default false,
  archived_at timestamptz,
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index sales_orders_entity_number_uq on public.sales_orders (entity_id, order_number) where deleted_at is null;
create unique index sales_orders_entity_external_uq on public.sales_orders (entity_id, external_order_id) where external_order_id is not null;
create index sales_orders_date_idx on public.sales_orders (order_date desc);
create index sales_orders_entity_date_idx on public.sales_orders (entity_id, order_date desc);
create index sales_orders_status_idx on public.sales_orders (order_status);
create trigger sales_orders_updated before update on public.sales_orders for each row execute function public.set_updated_at();

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id) on delete cascade,
  external_line_id text,
  product_name text not null,
  sku text,
  quantity int not null check (quantity > 0),
  unit_price numeric(18,4) not null check (unit_price >= 0),
  discount numeric(18,4) not null default 0 check (discount >= 0),
  line_subtotal numeric(18,4) not null default 0,
  supplier_unit_cost numeric(18,4) not null default 0 check (supplier_unit_cost >= 0),
  created_at timestamptz not null default now()
);
create index order_items_order_idx on public.order_items(order_id);

create table public.order_costs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id) on delete cascade,
  cost_type text not null, description text,
  amount numeric(18,4) not null, currency text not null default 'GBP',
  created_at timestamptz not null default now()
);
create index order_costs_order_idx on public.order_costs(order_id);

create table public.order_payment_fees (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id) on delete cascade,
  fee_type text not null check (fee_type in ('mdr','fixed','other')),
  percentage numeric(7,4),
  amount numeric(18,4) not null, currency text not null default 'GBP',
  created_at timestamptz not null default now()
);
create index order_payment_fees_order_idx on public.order_payment_fees(order_id);

create table public.order_adjustments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id) on delete cascade,
  adjustment_type text not null, amount numeric(18,4) not null, currency text not null default 'GBP',
  reason text, created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index order_adjustments_order_idx on public.order_adjustments(order_id);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id) on delete cascade,
  external_refund_id text,
  refund_type text not null default 'refund' check (refund_type in ('refund','chargeback')),
  amount numeric(18,4) not null check (amount > 0), currency text not null default 'GBP',
  refund_date date not null default current_date, reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index refunds_order_idx on public.refunds(order_id);
create unique index refunds_external_uq on public.refunds(order_id, external_refund_id) where external_refund_id is not null;

