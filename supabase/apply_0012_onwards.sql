-- ===== 20260101000012_sales_rpc.sql =====
-- ============================================================================
-- 012  SALES & ORDERS RPCs
-- All order money is computed HERE, in one transaction, with numeric arithmetic, so a client can never
-- submit tampered totals. The TypeScript engine (src/lib/calculations/order.ts) is only used for the live
-- preview; tests/orders.parity.test.ts asserts both produce identical results.
-- ============================================================================

alter table public.sales_orders
  add column if not exists order_discount numeric(18,4) not null default 0;        -- order-level discount (input)
alter table public.order_items
  add column if not exists supplier_shipping_per_item numeric(18,4) not null default 0,  -- supplier ccy (per_item method)
  add column if not exists allocated_discount numeric(18,4) not null default 0,    -- share of the order-level discount
  add column if not exists line_net numeric(18,4) not null default 0,
  add column if not exists supplier_cost numeric(18,4) not null default 0;         -- converted to selling currency

-- ---------------------------------------------------------------------------
-- Closed-month helpers
-- ---------------------------------------------------------------------------
create or replace function public.assert_month_open(p_date date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_super_admin() then return; end if;
  if exists (select 1 from public.monthly_financial_closures c
             where c.period_month = date_trunc('month', p_date)::date and c.status = 'closed') then
    raise exception 'This financial month is closed. Use an adjustment entry instead.';
  end if;
end $$;

create or replace function public.block_closed_month_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_month_open(new.order_date);
  return new;
end $$;
create trigger sales_orders_closed_insert_guard before insert on public.sales_orders
  for each row execute function public.block_closed_month_insert();

-- ---------------------------------------------------------------------------
-- compute_order_totals: pure function, mirrors calculateOrder() step by step.
--   p_order keys : exchange_rate, vat_rate, tax_treatment, mdr_percentage, mdr_base, fixed_fee,
--                  other_payment_fees, other_order_costs, order_discount, customer_shipping,
--                  supplier_shipping_method, supplier_shipping_cost_src (per_order amount, supplier ccy)
--   p_items      : [{quantity, unit_price, discount, supplier_unit_cost, supplier_shipping_per_item}]
--   p_refund     : gross amount already refunded (selling currency)
-- ---------------------------------------------------------------------------
create or replace function public.compute_order_totals(p_order jsonb, p_items jsonb, p_refund numeric default 0)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  n int := coalesce(jsonb_array_length(p_items), 0);
  rate numeric := (p_order->>'exchange_rate')::numeric;
  vr numeric := coalesce((p_order->>'vat_rate')::numeric, 0);
  mp numeric := coalesce((p_order->>'mdr_percentage')::numeric, 0);
  treat text := coalesce(p_order->>'tax_treatment', 'inclusive');
  base text := coalesce(p_order->>'mdr_base', 'tax_inclusive_total');
  method text := coalesce(p_order->>'supplier_shipping_method', 'per_order');
  od numeric := coalesce((p_order->>'order_discount')::numeric, 0);
  cship numeric := coalesce((p_order->>'customer_shipping')::numeric, 0);
  it jsonb; i int; j int; k int;
  qty int; up numeric; ld numeric; uc numeric; spi numeric;
  sub numeric[] := '{}'; dsc numeric[] := '{}'; aft numeric[] := '{}';
  fl numeric[] := '{}'; fr numeric[] := '{}'; src numeric[] := '{}'; qtys int[] := '{}'; spis numeric[] := '{}';
  ord int[]; t numeric; wsum numeric; w numeric; raw numeric; units int; even boolean := false;
  p_sub numeric := 0; d_sub numeric := 0; a_sum numeric := 0; prod_src numeric := 0; ship_src numeric := 0;
  disc_total numeric; discounted numeric; taxable numeric; gross numeric; vat numeric; refund numeric;
  ref_vat numeric; net numeric; sup_prod numeric; sup_ship numeric; sup_total numeric;
  mdr_base numeric; mdr numeric; fixed numeric; other_fees numeric; fees numeric; other_costs numeric;
  profit numeric; margin numeric; items_out jsonb := '[]'::jsonb;
begin
  if n = 0 then raise exception 'An order needs at least one item'; end if;
  if rate is null or rate <= 0 then raise exception 'Exchange rate must be greater than zero'; end if;
  if vr < 0 or vr > 100 then raise exception 'VAT must be between 0 and 100'; end if;
  if mp < 0 or mp > 100 then raise exception 'MDR must be between 0 and 100'; end if;
  if treat not in ('inclusive','exclusive') then raise exception 'Invalid tax treatment'; end if;
  if base not in ('product_subtotal','discounted_subtotal','shipping_charges','tax_inclusive_total','tax_exclusive_total') then
    raise exception 'Invalid MDR calculation base'; end if;
  if method not in ('per_order','per_item') then raise exception 'Invalid supplier shipping method'; end if;

  for i in 0..n-1 loop
    it := p_items -> i;
    qty := (it->>'quantity')::int; up := coalesce((it->>'unit_price')::numeric, 0);
    ld := coalesce((it->>'discount')::numeric, 0); uc := coalesce((it->>'supplier_unit_cost')::numeric, 0);
    spi := coalesce((it->>'supplier_shipping_per_item')::numeric, 0);
    if qty is null or qty <= 0 then raise exception 'Quantity must be a positive whole number'; end if;
    if up < 0 or uc < 0 or spi < 0 then raise exception 'Prices and costs cannot be negative'; end if;
    if ld < 0 or ld > up * qty then raise exception 'Line discount must be between 0 and the line subtotal'; end if;
    sub := array_append(sub, up * qty); dsc := array_append(dsc, ld); aft := array_append(aft, up * qty - ld);
    src := array_append(src, uc * qty); qtys := array_append(qtys, qty); spis := array_append(spis, spi);
  end loop;

  if od < 0 then raise exception 'Discount cannot be negative'; end if;
  for i in 1..n loop a_sum := a_sum + aft[i]; end loop;
  if od > a_sum then raise exception 'Order discount exceeds the order subtotal'; end if;

  -- Order discount allocation: largest-remainder at 4 dp (identical to allocateProportionally).
  t := round(od, 4); wsum := a_sum;
  if wsum = 0 then even := true; wsum := n; end if;
  for i in 1..n loop
    w := case when even then 1 else aft[i] end;
    raw := t * w / wsum;
    fl := array_append(fl, trunc(raw, 4)); fr := array_append(fr, raw - trunc(raw, 4));
  end loop;
  select array_agg(x.i::int order by x.f desc, x.i) into ord from unnest(fr) with ordinality as x(f, i);
  units := round((t - (select coalesce(sum(v), 0) from unnest(fl) v)) / 0.0001)::int;
  for j in 0..units-1 loop
    k := ord[(j % n) + 1];
    fl[k] := fl[k] + 0.0001;
  end loop;

  for i in 1..n loop
    p_sub := p_sub + sub[i]; d_sub := d_sub + dsc[i];
    prod_src := prod_src + round(src[i], 4);
    ship_src := ship_src + spis[i] * qtys[i];
    items_out := items_out || jsonb_build_array(jsonb_build_object(
      'line_subtotal', round(sub[i], 4),
      'allocated_discount', round(fl[i], 4),
      'line_discount', round(dsc[i] + fl[i], 4),
      'line_net', round(aft[i] - fl[i], 4),
      'supplier_cost_src', round(src[i], 4),
      'supplier_cost', round(src[i] * rate, 4)));
  end loop;

  disc_total := d_sub + od;
  discounted := p_sub - disc_total;
  if cship < 0 then raise exception 'Customer shipping cannot be negative'; end if;

  -- VAT: applies to discounted subtotal + customer shipping; never revenue.
  taxable := discounted + cship;
  if treat = 'inclusive' then
    gross := taxable; vat := gross * vr / (100 + vr);
  else
    vat := taxable * vr / 100; gross := taxable + vat;
  end if;
  vat := round(vat, 4); gross := round(gross, 4);

  -- Refund (gross amount; VAT part refunded proportionally; supplier cost untouched)
  refund := coalesce(p_refund, 0);
  if refund < 0 then raise exception 'Refund cannot be negative'; end if;
  if refund > gross then raise exception 'Refund exceeds the amount paid by the customer'; end if;
  ref_vat := case when gross = 0 then 0 else round(vat * refund / gross, 4) end;
  net := round(gross - vat - (refund - ref_vat), 4);

  -- Supplier costs
  if method = 'per_order' then ship_src := coalesce((p_order->>'supplier_shipping_cost_src')::numeric, 0); end if;
  if ship_src < 0 then raise exception 'Supplier shipping cannot be negative'; end if;
  sup_prod := round(prod_src * rate, 4);
  sup_ship := round(ship_src * rate, 4);
  sup_total := round(sup_prod + sup_ship, 4);

  -- Payment fees
  mdr_base := round(case base
      when 'product_subtotal' then p_sub
      when 'discounted_subtotal' then discounted
      when 'shipping_charges' then cship
      when 'tax_inclusive_total' then gross
      else gross - vat end, 4);
  mdr := round(mdr_base * mp / 100, 4);
  fixed := round(coalesce((p_order->>'fixed_fee')::numeric, 0), 4);
  other_fees := round(coalesce((p_order->>'other_payment_fees')::numeric, 0), 4);
  fees := round(mdr + fixed + other_fees, 4);
  other_costs := round(coalesce((p_order->>'other_order_costs')::numeric, 0), 4);

  profit := round(net - sup_total - fees - other_costs, 4);
  margin := case when net > 0 then round(profit * 100 / net, 4) else 0 end;

  return jsonb_build_object(
    'items', items_out,
    'product_subtotal', round(p_sub, 4), 'discount_total', round(disc_total, 4),
    'discounted_subtotal', round(discounted, 4), 'customer_shipping', round(cship, 4),
    'gross_sales', gross, 'vat_collected', vat, 'refund_amount', round(refund, 4), 'refunded_vat', ref_vat,
    'net_sales_revenue', net,
    'supplier_product_cost_src', round(prod_src, 4), 'supplier_shipping_cost_src', round(ship_src, 4),
    'supplier_product_cost', sup_prod, 'supplier_shipping_cost', sup_ship, 'total_supplier_cost', sup_total,
    'mdr_base_amount', mdr_base, 'mdr_amount', mdr, 'fixed_fee', fixed, 'other_payment_fees', other_fees,
    'total_payment_fees', fees, 'other_order_costs', other_costs,
    'order_profit', profit, 'profit_margin', margin,
    'loss_amount', case when profit < 0 then abs(profit) else 0 end);
end $$;

-- ---------------------------------------------------------------------------
-- save_sales_order: create (p_id null) or edit an order + its items in one transaction.
-- Settings snapshot rule: on CREATE any missing snapshot field is taken from the business's CURRENT
-- settings; on EDIT the saved snapshot is kept unless the caller explicitly sends a new value.
-- ---------------------------------------------------------------------------
create or replace function public.save_sales_order(p_id uuid, p_order jsonb, p_items jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_old public.sales_orders%rowtype;
  v_ent record;
  v_o jsonb; v_id uuid; v_entity uuid; v_tot jsonb; v_refund numeric := 0; v_date date;
  v_item jsonb; v_ti jsonb; i int;
begin
  if auth.uid() is null then raise exception 'Not permitted'; end if;
  p_order := jsonb_strip_nulls(coalesce(p_order, '{}'::jsonb));
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An order needs at least one item';
  end if;

  if p_id is null then
    v_entity := (p_order->>'entity_id')::uuid;
    if v_entity is null then raise exception 'Business is required'; end if;
    if not (public.has_permission('sales','create') and public.can_access_entity(v_entity)) then raise exception 'Not permitted'; end if;
    select * into v_ent from public.business_entities_current where id = v_entity;
    if not found then raise exception 'Business not found'; end if;
    if v_ent.status <> 'active' then raise exception 'Orders can only be added to an Active business'; end if;
    v_o := jsonb_strip_nulls(jsonb_build_object(
        'platform', v_ent.platform, 'supplier_name', v_ent.supplier_name,
        'selling_currency', coalesce(v_ent.selling_currency, 'GBP'), 'supplier_currency', coalesce(v_ent.supplier_currency, 'USD'),
        'mdr_percentage', coalesce(v_ent.mdr_percentage, 0), 'fixed_fee', coalesce(v_ent.fixed_fee, 0),
        'mdr_base', coalesce(v_ent.calculation_base, 'tax_inclusive_total'),
        'tax_treatment', coalesce(v_ent.tax_treatment, 'inclusive'), 'vat_rate', coalesce(v_ent.vat_percentage, 0)
      )) || p_order;
  else
    select * into v_old from public.sales_orders where id = p_id and deleted_at is null;
    if not found then raise exception 'Order not found'; end if;
    v_entity := v_old.entity_id;
    if not (public.has_permission('sales','edit') and public.can_access_entity(v_entity)) then raise exception 'Not permitted'; end if;
    if p_order ? 'entity_id' and (p_order->>'entity_id')::uuid <> v_entity then
      raise exception 'The business of an existing order cannot be changed';
    end if;
    perform public.assert_month_open(v_old.order_date);
    v_o := jsonb_strip_nulls(to_jsonb(v_old)) || p_order;
    select coalesce(sum(amount), 0) into v_refund from public.refunds where order_id = p_id;
  end if;

  if nullif(trim(v_o->>'order_number'), '') is null then raise exception 'Order number is required'; end if;
  if (v_o->>'order_date') is null then raise exception 'Order date is required'; end if;
  v_date := (v_o->>'order_date')::date;
  perform public.assert_month_open(v_date);
  v_tot := public.compute_order_totals(v_o, p_items, v_refund);

  begin
    if p_id is null then
      insert into public.sales_orders (entity_id, order_number, order_date, exchange_rate, created_by)
      values (v_entity, trim(v_o->>'order_number'), v_date, (v_o->>'exchange_rate')::numeric, auth.uid())
      returning id into v_id;
    else
      v_id := p_id;
    end if;

    update public.sales_orders set
      order_number = trim(v_o->>'order_number'), order_date = v_date,
      external_order_id = nullif(v_o->>'external_order_id', ''),
      platform = nullif(v_o->>'platform', ''),
      customer_name = nullif(v_o->>'customer_name', ''), customer_email = nullif(v_o->>'customer_email', ''),
      order_source = coalesce(v_o->>'order_source', 'manual'), notes = nullif(v_o->>'notes', ''),
      order_status = coalesce(v_o->>'order_status', 'pending'),
      payment_status = coalesce(v_o->>'payment_status', 'pending'),
      fulfilment_status = coalesce(v_o->>'fulfilment_status', 'unfulfilled'),
      supplier_name = nullif(v_o->>'supplier_name', ''), supplier_order_ref = nullif(v_o->>'supplier_order_ref', ''),
      supplier_payment_status = coalesce(v_o->>'supplier_payment_status', 'unpaid'),
      supplier_fulfilment_status = nullif(v_o->>'supplier_fulfilment_status', ''),
      supplier_shipping_method = coalesce(v_o->>'supplier_shipping_method', 'per_order'),
      selling_currency = coalesce(v_o->>'selling_currency', 'GBP'), supplier_currency = coalesce(v_o->>'supplier_currency', 'USD'),
      exchange_rate = (v_o->>'exchange_rate')::numeric,
      exchange_rate_source = coalesce(v_o->>'exchange_rate_source', 'manual'),
      conversion_date = coalesce(nullif(v_o->>'conversion_date', '')::date, v_date),
      mdr_percentage = coalesce((v_o->>'mdr_percentage')::numeric, 0), fixed_fee = coalesce((v_o->>'fixed_fee')::numeric, 0),
      other_payment_fees = coalesce((v_o->>'other_payment_fees')::numeric, 0),
      other_order_costs = coalesce((v_o->>'other_order_costs')::numeric, 0),
      mdr_base = coalesce(v_o->>'mdr_base', 'tax_inclusive_total'),
      tax_treatment = coalesce(v_o->>'tax_treatment', 'inclusive'), vat_rate = coalesce((v_o->>'vat_rate')::numeric, 0),
      order_discount = coalesce((v_o->>'order_discount')::numeric, 0),
      product_subtotal = (v_tot->>'product_subtotal')::numeric, discount_total = (v_tot->>'discount_total')::numeric,
      customer_shipping = (v_tot->>'customer_shipping')::numeric, gross_sales = (v_tot->>'gross_sales')::numeric,
      vat_collected = (v_tot->>'vat_collected')::numeric, refund_amount = (v_tot->>'refund_amount')::numeric,
      net_sales_revenue = (v_tot->>'net_sales_revenue')::numeric,
      supplier_product_cost_src = (v_tot->>'supplier_product_cost_src')::numeric,
      supplier_shipping_cost_src = (v_tot->>'supplier_shipping_cost_src')::numeric,
      supplier_product_cost = (v_tot->>'supplier_product_cost')::numeric,
      supplier_shipping_cost = (v_tot->>'supplier_shipping_cost')::numeric,
      mdr_amount = (v_tot->>'mdr_amount')::numeric, total_payment_fees = (v_tot->>'total_payment_fees')::numeric,
      order_profit = (v_tot->>'order_profit')::numeric, profit_margin = (v_tot->>'profit_margin')::numeric,
      loss_amount = (v_tot->>'loss_amount')::numeric
    where id = v_id;
  exception when unique_violation then
    raise exception 'ORDER_NUMBER_EXISTS: an order with number % already exists for this business', trim(v_o->>'order_number');
  end;

  delete from public.order_items where order_id = v_id;
  for i in 0..jsonb_array_length(p_items) - 1 loop
    v_item := p_items -> i; v_ti := v_tot->'items'->i;
    if nullif(trim(v_item->>'product_name'), '') is null then raise exception 'Product name is required'; end if;
    insert into public.order_items (order_id, product_name, sku, quantity, unit_price, discount, line_subtotal,
        supplier_unit_cost, supplier_shipping_per_item, allocated_discount, line_net, supplier_cost)
    values (v_id, trim(v_item->>'product_name'), nullif(v_item->>'sku', ''), (v_item->>'quantity')::int,
        (v_item->>'unit_price')::numeric, coalesce((v_item->>'discount')::numeric, 0), (v_ti->>'line_subtotal')::numeric,
        coalesce((v_item->>'supplier_unit_cost')::numeric, 0), coalesce((v_item->>'supplier_shipping_per_item')::numeric, 0),
        (v_ti->>'allocated_discount')::numeric, (v_ti->>'line_net')::numeric, (v_ti->>'supplier_cost')::numeric);
  end loop;

  delete from public.order_payment_fees where order_id = v_id;
  insert into public.order_payment_fees (order_id, fee_type, percentage, amount, currency)
    values (v_id, 'mdr', coalesce((v_o->>'mdr_percentage')::numeric, 0), (v_tot->>'mdr_amount')::numeric, coalesce(v_o->>'selling_currency', 'GBP'));
  if (v_tot->>'fixed_fee')::numeric <> 0 then
    insert into public.order_payment_fees (order_id, fee_type, amount, currency)
      values (v_id, 'fixed', (v_tot->>'fixed_fee')::numeric, coalesce(v_o->>'selling_currency', 'GBP'));
  end if;
  if (v_tot->>'other_payment_fees')::numeric <> 0 then
    insert into public.order_payment_fees (order_id, fee_type, amount, currency)
      values (v_id, 'other', (v_tot->>'other_payment_fees')::numeric, coalesce(v_o->>'selling_currency', 'GBP'));
  end if;
  delete from public.order_costs where order_id = v_id;
  if (v_tot->>'other_order_costs')::numeric <> 0 then
    insert into public.order_costs (order_id, cost_type, amount, currency)
      values (v_id, 'other', (v_tot->>'other_order_costs')::numeric, coalesce(v_o->>'selling_currency', 'GBP'));
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Internal: rebuild an order's totals from its stored snapshot + items + refunds, and keep statuses in sync.
-- ---------------------------------------------------------------------------
create or replace function public.recalc_sales_order(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.sales_orders%rowtype; v_items jsonb; v_refund numeric; v_tot jsonb; v_status text; v_pay text;
begin
  select * into v_o from public.sales_orders where id = p_id;
  if not found then raise exception 'Order not found'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('quantity', quantity, 'unit_price', unit_price, 'discount', discount,
           'supplier_unit_cost', supplier_unit_cost, 'supplier_shipping_per_item', supplier_shipping_per_item)
           order by created_at, id), '[]'::jsonb)
    into v_items from public.order_items where order_id = p_id;
  select coalesce(sum(amount), 0) into v_refund from public.refunds where order_id = p_id;
  v_tot := public.compute_order_totals(
    to_jsonb(v_o) || jsonb_build_object('supplier_shipping_cost_src', v_o.supplier_shipping_cost_src), v_items, v_refund);

  v_status := v_o.order_status; v_pay := v_o.payment_status;
  if v_o.order_status <> 'cancelled' then
    if v_refund > 0 and (v_tot->>'gross_sales')::numeric > 0 and v_refund >= (v_tot->>'gross_sales')::numeric then
      v_status := 'refunded'; v_pay := 'refunded';
    elsif v_refund > 0 then
      v_status := 'partially_refunded'; v_pay := 'partially_refunded';
    elsif v_o.order_status in ('refunded', 'partially_refunded') then
      v_status := 'completed'; v_pay := 'paid';
    end if;
  end if;

  update public.sales_orders set
    refund_amount = (v_tot->>'refund_amount')::numeric, net_sales_revenue = (v_tot->>'net_sales_revenue')::numeric,
    order_profit = (v_tot->>'order_profit')::numeric, profit_margin = (v_tot->>'profit_margin')::numeric,
    loss_amount = (v_tot->>'loss_amount')::numeric, order_status = v_status, payment_status = v_pay
  where id = p_id;
end $$;
revoke all on function public.recalc_sales_order(uuid) from public, anon, authenticated;

create or replace function public.record_refund(p_order_id uuid, p_amount numeric, p_type text default 'refund',
  p_date date default current_date, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_o public.sales_orders%rowtype; v_id uuid;
begin
  select * into v_o from public.sales_orders where id = p_order_id and deleted_at is null;
  if not found then raise exception 'Order not found'; end if;
  if not (public.has_permission('sales','edit') and public.can_access_entity(v_o.entity_id)) then raise exception 'Not permitted'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Refund amount must be greater than zero'; end if;
  if p_type not in ('refund','chargeback') then raise exception 'Invalid refund type'; end if;
  insert into public.refunds (order_id, refund_type, amount, currency, refund_date, reason, created_by)
    values (p_order_id, p_type, p_amount, v_o.selling_currency, coalesce(p_date, current_date), nullif(p_reason, ''), auth.uid())
    returning id into v_id;
  perform public.recalc_sales_order(p_order_id);   -- raises if the refund exceeds the amount paid
  return v_id;
end $$;

create or replace function public.delete_refund(p_refund_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_r public.refunds%rowtype; v_o public.sales_orders%rowtype;
begin
  select * into v_r from public.refunds where id = p_refund_id;
  if not found then raise exception 'Refund not found'; end if;
  select * into v_o from public.sales_orders where id = v_r.order_id;
  if not (public.has_permission('sales','edit') and public.can_access_entity(v_o.entity_id)) then raise exception 'Not permitted'; end if;
  delete from public.refunds where id = p_refund_id;
  perform public.recalc_sales_order(v_r.order_id);
end $$;

create or replace function public.set_order_archived(p_id uuid, p_archived boolean) returns void
language plpgsql security invoker set search_path = public as $$
begin
  update public.sales_orders set is_archived = p_archived, archived_at = case when p_archived then now() else null end
  where id = p_id and deleted_at is null;
  if not found then raise exception 'Not permitted'; end if;
end $$;

create or replace function public.delete_sales_order(p_id uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.has_permission('sales','delete') then raise exception 'Not permitted'; end if;
  update public.sales_orders set deleted_at = now() where id = p_id and deleted_at is null;
  if not found then raise exception 'Not permitted'; end if;
end $$;

-- Bulk import. p_rows = [{order:{...}, items:[...]}]. Each row is isolated (savepoint): one bad row never blocks the rest.
create or replace function public.import_sales_orders(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e jsonb; res jsonb := '[]'::jsonb; v_id uuid; i int := 0;
begin
  if auth.uid() is null then raise exception 'Not permitted'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    begin
      v_id := public.save_sales_order(null, (e->'order') || jsonb_build_object('order_source', 'import'), e->'items');
      res := res || jsonb_build_array(jsonb_build_object('index', i, 'ok', true, 'id', v_id));
    exception when others then
      res := res || jsonb_build_array(jsonb_build_object('index', i, 'ok', false,
        'duplicate', sqlerrm like 'ORDER_NUMBER_EXISTS%', 'error', sqlerrm));
    end;
    i := i + 1;
  end loop;
  return res;
end $$;

-- ---------------------------------------------------------------------------
-- Listing: one view + one filter function shared by the table, the summary strip and the export.
-- ---------------------------------------------------------------------------
create or replace view public.sales_orders_list with (security_invoker = true) as
select o.*, e.name as entity_name,
  coalesce((select sum(i.quantity) from public.order_items i where i.order_id = o.id), 0)::int as total_quantity,
  (o.supplier_product_cost + o.supplier_shipping_cost) as total_supplier_cost
from public.sales_orders o join public.business_entities e on e.id = o.entity_id;
grant select on public.sales_orders_list to authenticated;

-- Filters (all optional): entity_id, from, to, search, order_status, payment_status, result (profit|loss|zero),
-- platform, archived ('true' = archived only, 'all' = both, otherwise hidden).
create or replace function public.search_sales_orders(p_filters jsonb default '{}'::jsonb)
returns setof public.sales_orders_list language sql stable security invoker set search_path = public as $$
  select l.* from public.sales_orders_list l
  where l.deleted_at is null
    and case coalesce(p_filters->>'archived', 'false') when 'all' then true when 'true' then l.is_archived else not l.is_archived end
    and (nullif(p_filters->>'entity_id', '') is null or l.entity_id = (p_filters->>'entity_id')::uuid)
    and (nullif(p_filters->>'from', '') is null or l.order_date >= (p_filters->>'from')::date)
    and (nullif(p_filters->>'to', '') is null or l.order_date <= (p_filters->>'to')::date)
    and (nullif(p_filters->>'search', '') is null
         or l.order_number ilike '%' || replace(replace(replace(p_filters->>'search', '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (nullif(p_filters->>'order_status', '') is null or l.order_status = p_filters->>'order_status')
    and (nullif(p_filters->>'payment_status', '') is null or l.payment_status = p_filters->>'payment_status')
    and (nullif(p_filters->>'platform', '') is null or l.platform = p_filters->>'platform')
    and case nullif(p_filters->>'result', '')
          when 'profit' then l.order_profit > 0 when 'loss' then l.order_profit < 0 when 'zero' then l.order_profit = 0 else true end
$$;

-- Summary strip. Cancelled orders are excluded from the averages/totals (same rule as the KPI functions).
create or replace function public.get_order_stats(p_filters jsonb default '{}'::jsonb) returns jsonb
language sql stable security invoker set search_path = public as $$
  with f as (select * from public.search_sales_orders(p_filters)),
       s as (select * from f where order_status <> 'cancelled')
  select jsonb_build_object(
    'listed', (select count(*) from f), 'counted', (select count(*) from s),
    'profitable', (select count(*) from s where order_profit > 0), 'loss', (select count(*) from s where order_profit < 0),
    'zero', (select count(*) from s where order_profit = 0),
    'avg_order_value', (select coalesce(avg(gross_sales), 0) from s),
    'avg_profit', (select coalesce(avg(order_profit), 0) from s),
    'avg_margin', (select coalesce(avg(profit_margin), 0) from s),
    'total_losses', (select coalesce(sum(loss_amount), 0) from s),
    'total_revenue', (select coalesce(sum(net_sales_revenue), 0) from s),
    'total_profit', (select coalesce(sum(order_profit), 0) from s),
    'highest', (select jsonb_build_object('id', id, 'order_number', order_number, 'profit', order_profit)
                from s order by order_profit desc, order_date desc limit 1),
    'lowest', (select jsonb_build_object('id', id, 'order_number', order_number, 'profit', order_profit)
               from s order by order_profit asc, order_date desc limit 1))
$$;

revoke all on function public.save_sales_order(uuid, jsonb, jsonb), public.record_refund(uuid, numeric, text, date, text),
  public.delete_refund(uuid), public.import_sales_orders(jsonb), public.assert_month_open(date) from public, anon;
grant execute on function public.save_sales_order(uuid, jsonb, jsonb), public.record_refund(uuid, numeric, text, date, text),
  public.delete_refund(uuid), public.import_sales_orders(jsonb), public.assert_month_open(date),
  public.compute_order_totals(jsonb, jsonb, numeric), public.set_order_archived(uuid, boolean), public.delete_sales_order(uuid),
  public.search_sales_orders(jsonb), public.get_order_stats(jsonb) to authenticated;

-- ===== 20260101000013_expenses_rpc.sql =====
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

-- ===== 20260101000014_distribution_closing.sql =====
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

-- ===== 20260101000015_employees_rpc.sql =====
-- ============================================================================
-- 015  EMPLOYEES: code generation, automatic history, transactional save (employee + CNIC), department overview
-- ============================================================================

-- ---- Employee codes: EMP-0001, EMP-0002 ... (sequence => unique even under concurrency) ----
create sequence if not exists public.employee_code_seq;
create or replace function public.next_employee_code() returns text
language sql volatile as $$ select 'EMP-' || lpad(nextval('public.employee_code_seq')::text, 4, '0') $$;
alter table public.employees alter column employee_code set default public.next_employee_code();
grant usage, select on sequence public.employee_code_seq to authenticated;

-- ---- Automatic employment history (cannot be skipped by any client) -------------------------
-- SECURITY DEFINER so users with only employees:edit can still produce history rows; the rows are
-- written by the trigger, never accepted from the client for these change types.
create or replace function public.employees_history_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    insert into public.employee_history (employee_id, change_type, details, effective_date, created_by)
    values (new.id, 'joined', jsonb_build_object('department_id', new.department_id, 'designation', new.designation,
            'salary', new.salary, 'salary_currency', new.salary_currency, 'status', new.status,
            'employment_type', new.employment_type, 'job_type', new.job_type), coalesce(new.joining_date, current_date), v_uid);
    return new;
  end if;
  if new.salary is distinct from old.salary or new.salary_currency is distinct from old.salary_currency then
    insert into public.employee_history (employee_id, change_type, details, created_by)
    values (new.id, 'salary_change', jsonb_build_object('from', old.salary, 'to', new.salary,
            'from_currency', old.salary_currency, 'to_currency', new.salary_currency), v_uid);
  end if;
  if new.department_id is distinct from old.department_id then
    insert into public.employee_history (employee_id, change_type, details, created_by)
    values (new.id, 'department_change', jsonb_build_object('from', old.department_id, 'to', new.department_id,
            'from_name', (select name from public.departments where id = old.department_id),
            'to_name', (select name from public.departments where id = new.department_id)), v_uid);
  end if;
  if new.designation is distinct from old.designation then
    insert into public.employee_history (employee_id, change_type, details, created_by)
    values (new.id, 'designation_change', jsonb_build_object('from', old.designation, 'to', new.designation), v_uid);
  end if;
  if new.status is distinct from old.status then
    insert into public.employee_history (employee_id, change_type, details, created_by)
    values (new.id, 'status_change', jsonb_build_object('from', old.status, 'to', new.status), v_uid);
  end if;
  if new.employment_type is distinct from old.employment_type or new.job_type is distinct from old.job_type then
    insert into public.employee_history (employee_id, change_type, details, created_by)
    values (new.id, 'employment_terms_change', jsonb_build_object(
            'employment_type', jsonb_build_object('from', old.employment_type, 'to', new.employment_type),
            'job_type', jsonb_build_object('from', old.job_type, 'to', new.job_type)), v_uid);
  end if;
  return new;
end $$;
create trigger employees_history_ins after insert on public.employees for each row execute function public.employees_history_trigger();
create trigger employees_history_upd after update on public.employees for each row execute function public.employees_history_trigger();

-- Performance reviews: stamp the reviewer server-side.
create or replace function public.employee_performance_stamp() returns trigger
language plpgsql as $$ begin new.reviewed_by := auth.uid(); return new; end $$;
create trigger employee_performance_stamp before insert on public.employee_performance
for each row execute function public.employee_performance_stamp();

-- ---- Transactional save: employee + (optional) CNIC in ONE transaction ----------------------
-- SECURITY INVOKER: every statement is still checked by RLS. The explicit permission test on the CNIC
-- gives a clear error and guarantees nothing is saved when the caller may not touch sensitive data.
create or replace function public.save_employee(p_id uuid, p jsonb, p_cnic text default null, p_cnic_set boolean default false)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid := p_id; v_cnic text := nullif(btrim(coalesce(p_cnic, '')), '');
  n text[] := array[]::text[];
begin
  if nullif(btrim(p->>'full_name'), '') is null then raise exception 'Full name is required'; end if;
  if p_cnic_set then
    if not public.has_permission('employee_sensitive', 'edit') then raise exception 'Not permitted: sensitive employee data'; end if;
    if v_cnic is not null and v_cnic !~ '^\d{5}-\d{7}-\d$' then raise exception 'CNIC must look like 12345-1234567-1'; end if;
  end if;

  if v_id is null then
    insert into public.employees (employee_code, full_name, email, phone, whatsapp, department_id, designation, employment_type, job_type,
      joining_date, salary, salary_currency, status, address, emergency_contact, notes, photo_path)
    values (
      coalesce(nullif(btrim(p->>'employee_code'), ''), public.next_employee_code()),
      btrim(p->>'full_name'), nullif(p->>'email',''), nullif(p->>'phone',''), nullif(p->>'whatsapp',''),
      nullif(p->>'department_id','')::uuid, nullif(p->>'designation',''),
      coalesce(nullif(p->>'employment_type',''), 'permanent'), coalesce(nullif(p->>'job_type',''), 'full_time'),
      nullif(p->>'joining_date','')::date, nullif(p->>'salary','')::numeric, coalesce(nullif(p->>'salary_currency',''), 'PKR'),
      coalesce(nullif(p->>'status',''), 'active'), nullif(p->>'address',''), nullif(p->>'emergency_contact',''), nullif(p->>'notes',''),
      nullif(p->>'photo_path',''))
    returning id into v_id;
  else
    update public.employees set
      full_name = btrim(p->>'full_name'), email = nullif(p->>'email',''), phone = nullif(p->>'phone',''), whatsapp = nullif(p->>'whatsapp',''),
      department_id = nullif(p->>'department_id','')::uuid, designation = nullif(p->>'designation',''),
      employment_type = coalesce(nullif(p->>'employment_type',''), employment_type), job_type = coalesce(nullif(p->>'job_type',''), job_type),
      joining_date = nullif(p->>'joining_date','')::date, salary = nullif(p->>'salary','')::numeric,
      salary_currency = coalesce(nullif(p->>'salary_currency',''), salary_currency),
      status = coalesce(nullif(p->>'status',''), status), address = nullif(p->>'address',''),
      emergency_contact = nullif(p->>'emergency_contact',''), notes = nullif(p->>'notes',''),
      employee_code = coalesce(nullif(btrim(p->>'employee_code'), ''), employee_code),
      photo_path = case when p ? 'photo_path' then nullif(p->>'photo_path','') else photo_path end
    where id = v_id and deleted_at is null;
    if not found then raise exception 'Employee not found or not permitted'; end if;
  end if;

  if p_cnic_set then
    if exists (select 1 from public.employee_sensitive where employee_id = v_id) then
      update public.employee_sensitive set cnic = v_cnic, updated_at = now() where employee_id = v_id;
    elsif v_cnic is not null then
      insert into public.employee_sensitive (employee_id, cnic) values (v_id, v_cnic);
    end if;
  end if;
  return v_id;
end $$;

-- Soft delete (never a hard delete from the UI).
create or replace function public.archive_employee(p_id uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  update public.employees set deleted_at = now(), status = case when status = 'active' then 'inactive' else status end
  where id = p_id and deleted_at is null;
  if not found then raise exception 'Employee not found or not permitted'; end if;
end $$;

-- ---- Department overview with employee counts (RLS applies) ----------------------------------
create or replace function public.get_department_overview()
returns table (id uuid, name text, description text, is_active boolean, active_employees int, total_employees int)
language sql stable security invoker set search_path = public as $$
  select d.id, d.name, d.description, d.is_active,
    (count(e.id) filter (where e.status = 'active'))::int, count(e.id)::int
  from public.departments d
  left join public.employees e on e.department_id = d.id and e.deleted_at is null
  group by d.id order by d.name
$$;

-- ===== 20260101000016_analytics_rpc.sql =====
-- ============================================================================
-- 016  ANALYTICS RPCs for Sales Performance + Dashboard (spec parts 6 & 15)
-- All SECURITY INVOKER => RLS (permissions + entity restrictions) applies to the caller.
-- DB-side aggregation only. Orders that are cancelled / archived / deleted are excluded everywhere,
-- exactly like get_period_kpis, so KPI cards, charts, tables and exports always agree.
-- ============================================================================
create or replace view public.analytics_orders with (security_invoker = true) as
select * from public.sales_orders
where deleted_at is null and not is_archived and order_status <> 'cancelled';

-- Trend by day / week / month (aggregated across the allowed entities, or one entity).
create or replace function public.get_trend_series(p_from date, p_to date, p_entity uuid default null, p_grain text default 'day')
returns table (period date, orders int, gross_sales numeric, net_revenue numeric, order_profit numeric,
               supplier_costs numeric, mdr numeric, other_fees numeric, total_fees numeric, refunds numeric)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_grain not in ('day','week','month') then raise exception 'Unsupported grain %', p_grain; end if;
  return query
  select date_trunc(p_grain, o.order_date)::date, count(*)::int,
         coalesce(sum(o.gross_sales),0), coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0),
         coalesce(sum(o.supplier_product_cost + o.supplier_shipping_cost),0),
         coalesce(sum(o.mdr_amount),0), coalesce(sum(o.total_payment_fees - o.mdr_amount),0),
         coalesce(sum(o.total_payment_fees),0), coalesce(sum(o.refund_amount),0)
  from public.analytics_orders o
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity)
  group by 1 order by 1;
end $$;

-- Same, split by business (series by entity).
create or replace function public.get_entity_trend_series(p_from date, p_to date, p_grain text default 'day', p_entity uuid default null)
returns table (period date, entity_id uuid, entity_name text, orders int, net_revenue numeric, order_profit numeric)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_grain not in ('day','week','month') then raise exception 'Unsupported grain %', p_grain; end if;
  return query
  select date_trunc(p_grain, o.order_date)::date, o.entity_id, e.name::text, count(*)::int,
         coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0)
  from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity)
  group by 1, 2, 3 order by 1, 3;
end $$;

-- Operating expenses by category (shared expenses are counted once through their allocations).
create or replace function public.get_expense_breakdown(p_from date, p_to date, p_entity uuid default null)
returns table (category text, amount numeric)
language sql stable security invoker set search_path = public as $$
  select coalesce(c.name, 'Uncategorised')::text, coalesce(sum(a.amount_gbp), 0)
  from public.expense_allocations a
  join public.business_expenses b on b.id = a.expense_id
  left join public.expense_categories c on c.id = b.category_id
  where b.expense_date between p_from and p_to and b.deleted_at is null and b.payment_status <> 'cancelled'
    and (p_entity is null or a.entity_id = p_entity)
  group by 1 order by 2 desc
$$;

-- Order profitability distribution (fixed GBP buckets on order_profit).
create or replace function public.get_profit_distribution(p_from date, p_to date, p_entity uuid default null)
returns table (bucket_order int, label text, orders int)
language sql stable security invoker set search_path = public as $$
  with o as (
    select case when order_profit < -10 then 1 when order_profit < 0 then 2 when order_profit = 0 then 3
                when order_profit < 10 then 4 when order_profit < 25 then 5 when order_profit < 50 then 6 else 7 end as b
    from public.analytics_orders
    where order_date between p_from and p_to and (p_entity is null or entity_id = p_entity))
  select d.ord, d.label, count(o.b)::int
  from (values (1,'Loss over £10'),(2,'Loss up to £10'),(3,'Break-even'),(4,'Profit £0–£10'),(5,'Profit £10–£25'),(6,'Profit £25–£50'),(7,'Profit £50+')) d(ord, label)
  left join o on o.b = d.ord group by d.ord, d.label order by d.ord
$$;

-- Last 12 calendar months ending in the month of p_to (zero-filled).
create or replace function public.get_monthly_revenue(p_to date, p_entity uuid default null)
returns table (month date, net_revenue numeric, order_profit numeric, orders int)
language sql stable security invoker set search_path = public as $$
  with m as (
    select generate_series((date_trunc('month', p_to) - interval '11 months')::date, date_trunc('month', p_to)::date, interval '1 month')::date as month)
  select m.month, coalesce(sum(o.net_sales_revenue),0), coalesce(sum(o.order_profit),0), count(o.id)::int
  from m left join public.analytics_orders o
    on o.order_date >= m.month and o.order_date < (m.month + interval '1 month')::date
   and (p_entity is null or o.entity_id = p_entity)
  group by m.month order by m.month
$$;

-- Paginated / sortable / searchable order table (the 15 spec columns + total_count).
create or replace function public.get_sales_performance_rows(
  p_from date, p_to date, p_entity uuid default null, p_search text default null,
  p_sort text default 'order_date', p_dir text default 'desc', p_limit int default 25, p_offset int default 0,
  p_status text default null, p_platform text default null, p_result text default null)
returns table (id uuid, order_date date, order_number text, entity_id uuid, entity_name text, platform text, quantity bigint,
               selling_price numeric, supplier_product_cost numeric, supplier_shipping_cost numeric, mdr numeric,
               processing_fee numeric, total_costs numeric, revenue numeric, net_profit numeric, profit_margin numeric,
               order_status text, total_count bigint)
language plpgsql stable security invoker set search_path = public as $$
declare v_col text; v_dir text; v_pat text;
begin
  v_col := case p_sort
    when 'order_date' then 'order_date' when 'order_number' then 'order_number' when 'entity_name' then 'entity_name'
    when 'platform' then 'platform' when 'quantity' then 'quantity' when 'selling_price' then 'selling_price'
    when 'supplier_product_cost' then 'supplier_product_cost' when 'supplier_shipping_cost' then 'supplier_shipping_cost'
    when 'mdr' then 'mdr' when 'processing_fee' then 'processing_fee' when 'total_costs' then 'total_costs'
    when 'revenue' then 'revenue' when 'net_profit' then 'net_profit' when 'profit_margin' then 'profit_margin'
    when 'order_status' then 'order_status' else 'order_date' end;
  v_dir := case when lower(coalesce(p_dir,'desc')) = 'asc' then 'asc' else 'desc' end;
  v_pat := case when p_search is null or btrim(p_search) = '' then null
                else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  return query execute format($q$
    with base as (
      select o.id, o.order_date, o.order_number::text as order_number, o.entity_id, e.name::text as entity_name, o.platform::text as platform,
             coalesce((select sum(i.quantity) from public.order_items i where i.order_id = o.id), 0)::bigint as quantity,
             (o.product_subtotal - o.discount_total)::numeric as selling_price,
             o.supplier_product_cost::numeric as supplier_product_cost, o.supplier_shipping_cost::numeric as supplier_shipping_cost,
             o.mdr_amount::numeric as mdr, (o.total_payment_fees - o.mdr_amount)::numeric as processing_fee,
             (o.supplier_product_cost + o.supplier_shipping_cost + o.total_payment_fees + o.other_order_costs)::numeric as total_costs,
             o.net_sales_revenue::numeric as revenue, o.order_profit::numeric as net_profit, o.profit_margin::numeric as profit_margin,
             o.order_status::text as order_status
      from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
      where o.order_date between $1 and $2 and ($3 is null or o.entity_id = $3)
        and ($4 is null or o.order_number ilike $4 or e.name ilike $4 or o.customer_name ilike $4
             or exists (select 1 from public.order_items i where i.order_id = o.id and (i.product_name ilike $4 or i.sku ilike $4)))
        and ($5 is null or o.order_status = $5) and ($6 is null or o.platform = $6)
        and ($7 is null or ($7 = 'profit' and o.order_profit > 0) or ($7 = 'loss' and o.order_profit < 0) or ($7 = 'zero' and o.order_profit = 0))
    )
    select b.*, count(*) over()::bigint as total_count from base b
    order by b.%I %s nulls last, b.id limit $8 offset $9
  $q$, v_col, v_dir) using p_from, p_to, p_entity, v_pat, nullif(p_status,''), nullif(p_platform,''), nullif(p_result,''),
                           least(greatest(coalesce(p_limit,25),1),5000), greatest(coalesce(p_offset,0),0);
end $$;

create or replace function public.get_loss_making_orders(p_from date, p_to date, p_entity uuid default null, p_limit int default 10)
returns table (id uuid, order_date date, order_number text, entity_name text, net_revenue numeric, order_profit numeric, loss_amount numeric)
language sql stable security invoker set search_path = public as $$
  select o.id, o.order_date, o.order_number::text, e.name::text, o.net_sales_revenue, o.order_profit, o.loss_amount
  from public.analytics_orders o join public.business_entities e on e.id = o.entity_id
  where o.order_date between p_from and p_to and (p_entity is null or o.entity_id = p_entity) and o.order_profit < 0
  order by o.order_profit asc, o.order_date desc limit least(greatest(p_limit,1),200)
$$;

-- Unpaid expenses due within p_days (overdue ones included). kind: domain | subscription | other (matched on category/recurring flag).
create or replace function public.get_upcoming_expenses(p_days int default 30, p_entity uuid default null)
returns table (id uuid, name text, category text, entity_name text, due_date date, amount_gbp numeric, payment_status text, kind text, days_until int)
language sql stable security invoker set search_path = public as $$
  select b.id, b.name::text, coalesce(c.name, 'Uncategorised')::text, coalesce(e.name, 'Shared / Group')::text, b.due_date, b.amount_gbp, b.payment_status::text,
         case when c.name ilike '%domain%' then 'domain'
              when b.is_recurring or c.name ilike any (array['%hosting%','%platform%','%software%','%ai tool%','%subscription%']) then 'subscription'
              else 'other' end,
         (b.due_date - current_date)::int
  from public.business_expenses b
  left join public.expense_categories c on c.id = b.category_id
  left join public.business_entities e on e.id = b.entity_id
  where b.deleted_at is null and b.payment_status in ('upcoming','due','overdue') and b.due_date is not null
    and b.due_date <= current_date + greatest(p_days, 0)
    and (p_entity is null or b.entity_id = p_entity
         or exists (select 1 from public.expense_allocations a where a.expense_id = b.id and a.entity_id = p_entity))
  order by b.due_date, b.name
$$;

-- Approved shareholder allocations not yet fully paid.
create or replace function public.get_pending_shareholder_payments(p_limit int default 20)
returns table (allocation_id uuid, period_month date, shareholder_id uuid, shareholder_name text, approved_amount numeric, paid_amount numeric, outstanding numeric)
language sql stable security invoker set search_path = public as $$
  select a.id, a.period_month, a.shareholder_id, s.full_name::text, coalesce(a.approved_amount,0), coalesce(p.paid,0),
         coalesce(a.approved_amount,0) - coalesce(p.paid,0)
  from public.profit_allocations a
  join public.shareholders s on s.id = a.shareholder_id
  left join (select allocation_id, sum(amount) as paid from public.shareholder_payments group by allocation_id) p on p.allocation_id = a.id
  where a.party_type = 'shareholder' and a.status in ('approved','partially_paid')
    and coalesce(a.approved_amount,0) - coalesce(p.paid,0) > 0
  order by a.period_month, s.full_name limit least(greatest(p_limit,1),200)
$$;

-- Who receives what for the months in the period (reserve + each shareholder). Voided allocations excluded.
create or replace function public.get_shareholder_distribution(p_from date, p_to date)
returns table (party_type text, party_label text, calculated numeric, approved numeric, paid numeric)
language sql stable security invoker set search_path = public as $$
  select a.party_type::text, case when a.party_type = 'reserve' then 'Business reserve' else s.full_name end::text,
         coalesce(sum(a.calculated_amount),0), coalesce(sum(a.approved_amount),0),
         coalesce(sum((select sum(p.amount) from public.shareholder_payments p where p.allocation_id = a.id)),0)
  from public.profit_allocations a left join public.shareholders s on s.id = a.shareholder_id
  where a.period_month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date and a.status <> 'void'
  group by a.party_type, 2 order by (a.party_type = 'reserve') desc, 2
$$;

-- Monthly reserve allocation with a running total (cumulative over all months up to each month).
create or replace function public.get_reserve_overview(p_from date, p_to date)
returns table (month date, reserve_amount numeric, cumulative numeric)
language sql stable security invoker set search_path = public as $$
  with m as (select period_month, sum(calculated_amount) as amt from public.profit_allocations
             where party_type = 'reserve' and status <> 'void' group by period_month),
  c as (select period_month, amt, sum(amt) over (order by period_month) as cum from m)
  select period_month, amt, cum from c
  where period_month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date order by 1
$$;

grant select on public.analytics_orders to authenticated;
grant execute on function
  public.get_trend_series(date,date,uuid,text), public.get_entity_trend_series(date,date,text,uuid),
  public.get_expense_breakdown(date,date,uuid), public.get_profit_distribution(date,date,uuid),
  public.get_monthly_revenue(date,uuid),
  public.get_sales_performance_rows(date,date,uuid,text,text,text,int,int,text,text,text),
  public.get_loss_making_orders(date,date,uuid,int), public.get_upcoming_expenses(int,uuid),
  public.get_pending_shareholder_payments(int), public.get_shareholder_distribution(date,date),
  public.get_reserve_overview(date,date)
to authenticated;

-- ===== 20260101000017_report_queries.sql =====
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

-- ===== 20260101000018_currency_notifications_settings.sql =====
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

-- ===== 20260101000020_fix_closed_month_guard.sql =====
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

-- ===== 20260101000025_employees_storage.sql =====
-- ============================================================================
-- 025  EMPLOYEE STORAGE: photos readable/writable by HR (employees permissions) under `photos/`;
--      everything else in 'employee-docs' (e.g. docs/<employeeId>/...) stays restricted to employee_sensitive
--      by the policies in 008_storage.sql. Supabase only (needs the storage schema).
-- ============================================================================
create policy "employee photos read" on storage.objects for select to authenticated
  using (bucket_id = 'employee-docs' and name like 'photos/%' and public.has_permission('employees','view'));
create policy "employee photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'employee-docs' and name like 'photos/%' and public.has_permission('employees','edit'));
create policy "employee photos update" on storage.objects for update to authenticated
  using (bucket_id = 'employee-docs' and name like 'photos/%' and public.has_permission('employees','edit'))
  with check (bucket_id = 'employee-docs' and name like 'photos/%' and public.has_permission('employees','edit'));
create policy "employee photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'employee-docs' and name like 'photos/%' and public.has_permission('employees','edit'));
-- Documents: update (replace) is needed for upsert; same permission as write.
create policy "employee docs update" on storage.objects for update to authenticated
  using (bucket_id = 'employee-docs' and name like 'docs/%' and public.has_permission('employee_sensitive','edit'))
  with check (bucket_id = 'employee-docs' and name like 'docs/%' and public.has_permission('employee_sensitive','edit'));

notify pgrst, 'reload schema';
