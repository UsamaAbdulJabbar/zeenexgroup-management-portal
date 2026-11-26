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
