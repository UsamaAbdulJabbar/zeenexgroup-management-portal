-- ============================================================================
-- 007  ROW LEVEL SECURITY  (permission-driven; entity restrictions enforced here)
-- ============================================================================

-- ---- Roles / permissions / profiles ---------------------------------------
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.profiles enable row level security;
alter table public.user_entity_access enable row level security;

create policy roles_select on public.roles for select to authenticated using (true);
create policy roles_insert on public.roles for insert to authenticated
  with check (public.has_permission('users','edit') and (is_super = false or public.is_super_admin()));
create policy roles_update on public.roles for update to authenticated
  using (public.has_permission('users','edit') and (is_super = false or public.is_super_admin()))
  with check (public.has_permission('users','edit') and (is_super = false or public.is_super_admin()));
create policy roles_delete on public.roles for delete to authenticated
  using (public.has_permission('users','delete') and not is_system);

create policy permissions_select on public.permissions for select to authenticated using (true);

create policy role_permissions_select on public.role_permissions for select to authenticated using (true);
create policy role_permissions_write on public.role_permissions for all to authenticated
  using (public.has_permission('users','edit')
         and not exists (select 1 from public.roles r where r.id = role_id and r.is_super))
  with check (public.has_permission('users','edit')
         and not exists (select 1 from public.roles r where r.id = role_id and r.is_super));

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_permission('users','view'));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_update_admin on public.profiles for update to authenticated
  using (public.has_permission('users','edit')) with check (public.has_permission('users','edit'));

create policy uea_select on public.user_entity_access for select to authenticated
  using (user_id = auth.uid() or public.has_permission('users','view'));
create policy uea_write on public.user_entity_access for all to authenticated
  using (public.has_permission('users','edit')) with check (public.has_permission('users','edit'));

-- ---- Generic policies: tables NOT scoped to an entity ---------------------
do $$
declare r record;
begin
  for r in select * from (values
    ('currencies','currency'), ('exchange_rates','currency'), ('expense_categories','expenses'),
    ('shareholders','shareholders'), ('shareholder_allocation_rules','shareholders'),
    ('profit_allocations','shareholders'), ('shareholder_payments','shareholders'),
    ('monthly_financial_closures','financial_closing'), ('closure_adjustments','financial_closing'),
    ('departments','departments'), ('employees','employees'), ('employee_history','employees'),
    ('employee_performance','employees'), ('employee_sensitive','employee_sensitive'),
    ('system_settings','settings'), ('integrations','settings'),
    ('integration_sync_logs','settings'), ('webhook_events','settings')
  ) as t(tbl, module)
  loop
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_permission(%L,%L))', r.tbl||'_sel', r.tbl, r.module, 'view');
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_permission(%L,%L))', r.tbl||'_ins', r.tbl, r.module, 'create');
    execute format('create policy %I on public.%I for update to authenticated using (public.has_permission(%L,%L)) with check (public.has_permission(%L,%L))', r.tbl||'_upd', r.tbl, r.module, 'edit', r.module, 'edit');
    execute format('create policy %I on public.%I for delete to authenticated using (public.has_permission(%L,%L))', r.tbl||'_del', r.tbl, r.module, 'delete');
  end loop;
end $$;

-- Reference data that every signed-in user needs to render forms/dropdowns:
drop policy currencies_sel on public.currencies;
create policy currencies_sel on public.currencies for select to authenticated using (true);
drop policy expense_categories_sel on public.expense_categories;
create policy expense_categories_sel on public.expense_categories for select to authenticated using (true);
drop policy departments_sel on public.departments;
create policy departments_sel on public.departments for select to authenticated
  using (public.has_permission('departments','view') or public.has_permission('employees','view'));

-- ---- Entity-scoped tables --------------------------------------------------
do $$
declare r record; v_scope text;
begin
  for r in select * from (values
    ('entity_payment_settings','business_entities','entity_id', false),
    ('entity_tax_settings','business_entities','entity_id', false),
    ('entity_platform_integrations','settings','entity_id', false),
    ('sales_orders','sales','entity_id', false),
    ('business_expenses','expenses','entity_id', true),
    ('recurring_expenses','expenses','entity_id', true),
    ('expense_allocations','expenses','entity_id', true)
  ) as t(tbl, module, col, nullable)
  loop
    v_scope := case when r.nullable
      then format('(%I is null or public.can_access_entity(%I))', r.col, r.col)
      else format('public.can_access_entity(%I)', r.col) end;
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_permission(%L,%L) and %s)', r.tbl||'_sel', r.tbl, r.module, 'view', v_scope);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_permission(%L,%L) and %s)', r.tbl||'_ins', r.tbl, r.module, 'create', v_scope);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_permission(%L,%L) and %s) with check (public.has_permission(%L,%L) and %s)', r.tbl||'_upd', r.tbl, r.module, 'edit', v_scope, r.module, 'edit', v_scope);
    execute format('create policy %I on public.%I for delete to authenticated using (public.has_permission(%L,%L) and %s)', r.tbl||'_del', r.tbl, r.module, 'delete', v_scope);
  end loop;
end $$;

-- ---- business_entities ------------------------------------------------------
alter table public.business_entities enable row level security;
create policy be_sel on public.business_entities for select to authenticated
  using (public.can_access_entity(id) and (
    public.has_permission('business_entities','view') or public.has_permission('sales','view')
    or public.has_permission('expenses','view') or public.has_permission('dashboard','view')
    or public.has_permission('sales_performance','view') or public.has_permission('reports','view')));
create policy be_ins on public.business_entities for insert to authenticated
  with check (public.has_permission('business_entities','create'));
create policy be_upd on public.business_entities for update to authenticated
  using (public.has_permission('business_entities','edit') and public.can_access_entity(id))
  with check (public.has_permission('business_entities','edit') and public.can_access_entity(id));
create policy be_del on public.business_entities for delete to authenticated
  using (public.has_permission('business_entities','delete') and public.can_access_entity(id));

-- ---- Order children: inherit access from the parent order ------------------
do $$
declare t text;
begin
  foreach t in array array['order_items','order_costs','order_payment_fees','order_adjustments','refunds']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format($f$create policy %1$I on public.%2$I for select to authenticated using (
      public.has_permission('sales','view') and exists (select 1 from public.sales_orders o where o.id = order_id and public.can_access_entity(o.entity_id)))$f$, t||'_sel', t);
    execute format($f$create policy %1$I on public.%2$I for insert to authenticated with check (
      public.has_permission('sales','create') and exists (select 1 from public.sales_orders o where o.id = order_id and public.can_access_entity(o.entity_id)))$f$, t||'_ins', t);
    execute format($f$create policy %1$I on public.%2$I for update to authenticated using (
      public.has_permission('sales','edit') and exists (select 1 from public.sales_orders o where o.id = order_id and public.can_access_entity(o.entity_id)))
      with check (public.has_permission('sales','edit') and exists (select 1 from public.sales_orders o where o.id = order_id and public.can_access_entity(o.entity_id)))$f$, t||'_upd', t);
    execute format($f$create policy %1$I on public.%2$I for delete to authenticated using (
      public.has_permission('sales','delete') and exists (select 1 from public.sales_orders o where o.id = order_id and public.can_access_entity(o.entity_id)))$f$, t||'_del', t);
  end loop;
end $$;

-- ---- Notifications ------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
create policy notifications_sel on public.notifications for select to authenticated
  using (user_id = auth.uid()
         or (user_id is null and (required_module is null or public.has_permission(required_module,'view'))));
create policy notifications_ins on public.notifications for insert to authenticated
  with check (public.has_permission('notifications','create'));
create policy nreads_sel on public.notification_reads for select to authenticated using (user_id = auth.uid());
create policy nreads_ins on public.notification_reads for insert to authenticated with check (user_id = auth.uid());
create policy nreads_del on public.notification_reads for delete to authenticated using (user_id = auth.uid());

-- ---- Audit logs: read-only for authorised users, never editable ---------------
alter table public.audit_logs enable row level security;
create policy audit_sel on public.audit_logs for select to authenticated using (public.has_permission('audit_logs','view'));
revoke insert, update, delete, truncate on public.audit_logs from anon, authenticated;

-- Grants: tables are RLS-protected; authenticated may touch them subject to policies.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.integration_secrets from authenticated, anon;
revoke insert, update, delete, truncate on public.audit_logs from authenticated, anon;
grant execute on all functions in schema public to authenticated;
