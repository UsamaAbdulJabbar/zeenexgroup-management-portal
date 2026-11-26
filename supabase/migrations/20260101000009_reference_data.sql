-- ============================================================================
-- 009  REFERENCE DATA (required for the app to function; not business data)
-- ============================================================================
insert into public.currencies (code, name, symbol, decimals) values
  ('GBP','British Pound','£',2), ('USD','US Dollar','$',2), ('EUR','Euro','€',2),
  ('PKR','Pakistani Rupee','₨',2), ('CNY','Chinese Yuan','¥',2), ('AED','UAE Dirham','د.إ',2)
on conflict do nothing;

insert into public.roles (name, description, is_system, is_super) values
  ('Super Admin','Full access to everything', true, true),
  ('Admin','Administrative access to all business modules', true, false),
  ('Finance Manager','Sales, expenses, financial reports and shareholder allocations', true, false),
  ('Sales Manager','Sales, orders and sales performance', true, false),
  ('HR Manager','Employees and departments', true, false),
  ('Employee','Basic dashboard and notifications', true, false),
  ('Viewer','Read-only access to permitted information', true, false)
on conflict (name) do nothing;

-- Modules x actions
insert into public.permissions (module, action)
select m, a from unnest(array[
  'dashboard','sales','business_entities','sales_performance','reports','expenses','shareholders',
  'employees','employee_sensitive','departments','users','currency','notifications','audit_logs',
  'settings','financial_closing']) m
cross join unnest(array['view','create','edit','delete','export','approve']) a
on conflict do nothing;

-- Grant helper: (role, module list, action list)
create temporary table _grants (role_name text, modules text[], actions text[]) on commit drop;
insert into _grants values
  -- Admin: everything except employee_sensitive and audit-log writes (audit is read-only anyway)
  ('Admin', array['dashboard','sales','business_entities','sales_performance','reports','expenses','shareholders','employees','departments','users','currency','notifications','settings','financial_closing'], array['view','create','edit','delete','export','approve']),
  ('Admin', array['audit_logs'], array['view','export']),
  -- Finance Manager: NO employee_sensitive (CNIC), no users
  ('Finance Manager', array['dashboard','sales','sales_performance','reports','expenses','shareholders','currency','financial_closing'], array['view','create','edit','export','approve']),
  ('Finance Manager', array['business_entities','notifications'], array['view']),
  ('Sales Manager', array['sales','sales_performance'], array['view','create','edit','export']),
  ('Sales Manager', array['dashboard','business_entities','notifications','currency'], array['view']),
  -- HR Manager: employees + departments only (no financial admin). CNIC needs an explicit grant.
  ('HR Manager', array['employees','departments'], array['view','create','edit','delete','export']),
  ('HR Manager', array['dashboard','notifications'], array['view']),
  ('Employee', array['dashboard','notifications'], array['view']),
  ('Viewer', array['dashboard','sales','business_entities','sales_performance','reports','expenses','notifications'], array['view']);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from _grants g
join public.roles r on r.name = g.role_name
join public.permissions p on p.module = any(g.modules) and p.action = any(g.actions)
on conflict do nothing;

insert into public.departments (name) values
  ('Management'),('Marketing'),('Sales'),('Design'),('Development'),
  ('Operations'),('Customer Support'),('Finance'),('Human Resources')
on conflict do nothing;

insert into public.expense_categories (name, is_system) values
  ('Hosting',true),('Ecommerce Platform',true),('Domain',true),('AI Tools',true),('Software',true),
  ('Marketing',true),('Advertising',true),('Employee Salaries',true),('Operations',true),('Other',true)
on conflict do nothing;

insert into public.system_settings (key, value, description) values
  ('company', '{"name":"Zeenex Group"}', 'Company information'),
  ('reporting_timezone', '"Europe/London"', 'IANA timezone used for date filters (Today, This Month...)'),
  ('date_format', '"DD/MM/YYYY"', 'Display date format'),
  ('default_currency', '"GBP"', 'Default currency'),
  ('reporting_currency', '"GBP"', 'Reporting currency'),
  ('default_supplier_exchange_rate', '{"from":"USD","to":"GBP","rate":null}', 'Optional fallback USD->GBP rate (null = require live/manual rate)')
on conflict do nothing;
