-- Email marketing: per-business mailbox (Hostinger SMTP), templates built from Figma PDFs, audience, campaigns, unsubscribe list.
-- SMTP passwords are stored ENCRYPTED by the mail-account Edge Function (AES-GCM with the MAIL_ENCRYPTION_KEY secret). The table has no
-- select policy: only the security-definer functions below can read it, and only for people who can edit Settings.
create table if not exists public.mail_accounts (
  entity_id uuid primary key references public.business_entities(id) on delete cascade,
  from_name text not null default '', from_email text not null, reply_to text,
  smtp_host text not null default 'smtp.hostinger.com', smtp_port int not null default 465, smtp_user text not null,
  smtp_pass_enc text not null, address_footer text not null default '',
  last_test_at timestamptz, last_test_ok boolean, last_test_error text,
  updated_by uuid references public.profiles(id), updated_at timestamptz not null default now()
);
create table if not exists public.marketing_contacts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  email text not null, full_name text not null default '',
  source text not null default 'manual' check (source in ('manual','import','orders')),
  subscribed boolean not null default true, unsubscribed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists marketing_contacts_email_uq on public.marketing_contacts (entity_id, lower(email));
create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  name text not null, subject text not null default '', preheader text not null default '',
  html text not null default '', design jsonb not null default '{}'::jsonb,   -- slices, links, source info (so a template can be re-opened)
  created_by uuid references public.profiles(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id) on delete cascade,
  template_id uuid references public.email_templates(id) on delete set null,
  name text not null, subject text not null, preheader text not null default '', html text not null,
  status text not null default 'draft' check (status in ('draft','sending','paused','done','cancelled')),
  total int not null default 0, sent int not null default 0, failed int not null default 0,
  created_by uuid references public.profiles(id), created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz
);
create table if not exists public.email_campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.email_campaigns(id) on delete cascade,
  contact_id uuid references public.marketing_contacts(id) on delete set null,
  email text not null, full_name text not null default '',
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  error text, claimed_at timestamptz, sent_at timestamptz
);
create index if not exists ecr_campaign_status on public.email_campaign_recipients (campaign_id, status);

alter table public.mail_accounts enable row level security;            -- no policies on purpose
alter table public.marketing_contacts enable row level security;
alter table public.email_templates enable row level security;
alter table public.email_campaigns enable row level security;
alter table public.email_campaign_recipients enable row level security;
revoke all on public.mail_accounts from anon, authenticated;
grant select on public.marketing_contacts, public.email_campaigns, public.email_campaign_recipients to authenticated;
grant select, insert, update, delete on public.email_templates to authenticated;
drop policy if exists mc_sel on public.marketing_contacts;      create policy mc_sel on public.marketing_contacts for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists ec_sel on public.email_campaigns;         create policy ec_sel on public.email_campaigns for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists ecr_sel on public.email_campaign_recipients; create policy ecr_sel on public.email_campaign_recipients for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists et_sel on public.email_templates;        create policy et_sel on public.email_templates for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists et_ins on public.email_templates;        create policy et_ins on public.email_templates for insert to authenticated with check (public.has_permission('settings','edit'));
drop policy if exists et_upd on public.email_templates;        create policy et_upd on public.email_templates for update to authenticated using (public.has_permission('settings','edit')) with check (public.has_permission('settings','edit'));
drop policy if exists et_del on public.email_templates;        create policy et_del on public.email_templates for delete to authenticated using (public.has_permission('settings','edit'));

create or replace function public._mk_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if; end $$;

-- ---- mailbox ----
create or replace function public.mail_account_save(p_entity uuid, p_from_name text, p_from_email text, p_host text, p_port int, p_user text, p_pass_enc text, p_reply_to text, p_address text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._mk_guard();
  if p_from_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid sender email address'; end if;
  if not exists (select 1 from public.mail_accounts where entity_id = p_entity) and coalesce(p_pass_enc,'') = '' then raise exception 'Enter the mailbox password'; end if;
  insert into public.mail_accounts (entity_id, from_name, from_email, reply_to, smtp_host, smtp_port, smtp_user, smtp_pass_enc, address_footer, updated_by)
  values (p_entity, coalesce(p_from_name,''), lower(trim(p_from_email)), nullif(trim(coalesce(p_reply_to,'')),''), trim(p_host), p_port, trim(p_user), p_pass_enc, coalesce(p_address,''), auth.uid())
  on conflict (entity_id) do update set from_name = excluded.from_name, from_email = excluded.from_email, reply_to = excluded.reply_to, smtp_host = excluded.smtp_host, smtp_port = excluded.smtp_port,
    smtp_user = excluded.smtp_user, smtp_pass_enc = case when coalesce(p_pass_enc,'') = '' then public.mail_accounts.smtp_pass_enc else p_pass_enc end,
    address_footer = excluded.address_footer, updated_by = auth.uid(), updated_at = now(), last_test_ok = null, last_test_error = null;
end $$;
create or replace function public.mail_account_get(p_entity uuid) returns setof public.mail_accounts
language plpgsql security definer set search_path = public as $$
begin perform public._mk_guard(); return query select * from public.mail_accounts where entity_id = p_entity; end $$;
create or replace function public.mail_accounts_status() returns table (entity_id uuid, from_name text, from_email text, reply_to text, smtp_host text, smtp_port int, smtp_user text, address_footer text, last_test_at timestamptz, last_test_ok boolean, last_test_error text)
language sql stable security definer set search_path = public as $$
  select entity_id, from_name, from_email, reply_to, smtp_host, smtp_port, smtp_user, address_footer, last_test_at, last_test_ok, last_test_error from public.mail_accounts where public.has_permission('settings','view') $$;
create or replace function public.mail_account_test_result(p_entity uuid, p_ok boolean, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin perform public._mk_guard(); update public.mail_accounts set last_test_at = now(), last_test_ok = p_ok, last_test_error = left(p_error, 300) where entity_id = p_entity; end $$;

-- ---- audience ----
create or replace function public.marketing_contacts_upsert(p_entity uuid, p_rows jsonb, p_source text default 'import') returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; e text; added int := 0; dup int := 0; bad int := 0; n int;
begin
  perform public._mk_guard();
  for x in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    e := lower(trim(coalesce(x->>'email','')));
    if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then bad := bad + 1; continue; end if;
    insert into public.marketing_contacts (entity_id, email, full_name, source) values (p_entity, e, left(trim(coalesce(x->>'name','')),120), case when p_source in ('manual','import','orders') then p_source else 'import' end)
    on conflict (entity_id, lower(email)) do nothing;
    get diagnostics n = row_count; if n = 1 then added := added + 1; else dup := dup + 1; end if;
  end loop;
  return jsonb_build_object('added', added, 'already_there', dup, 'invalid', bad);
end $$;
create or replace function public.marketing_set_subscription(p_entity uuid, p_email text, p_subscribed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._mk_guard();
  update public.marketing_contacts set subscribed = p_subscribed, unsubscribed_at = case when p_subscribed then null else now() end where entity_id = p_entity and lower(email) = lower(p_email);
  if not p_subscribed then update public.email_campaign_recipients r set status = 'skipped', error = 'Unsubscribed' from public.email_campaigns c where r.campaign_id = c.id and c.entity_id = p_entity and lower(r.email) = lower(p_email) and r.status = 'queued'; end if;
end $$;
create or replace function public.marketing_delete_contact(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin perform public._mk_guard(); delete from public.marketing_contacts where id = p_id; end $$;
-- Pull customers from synced orders IF the orders table stores customer emails (it is checked at run time, so this never breaks).
create or replace function public.marketing_import_from_orders(p_entity uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare has_email boolean; has_name boolean; n int;
begin
  perform public._mk_guard();
  select exists (select 1 from information_schema.columns where table_schema='public' and table_name='sales_orders' and column_name='customer_email') into has_email;
  select exists (select 1 from information_schema.columns where table_schema='public' and table_name='sales_orders' and column_name='customer_name') into has_name;
  if not has_email then return jsonb_build_object('added', 0, 'note', 'Your orders do not store customer emails yet. Import a customer CSV instead.'); end if;
  execute format($q$ insert into public.marketing_contacts (entity_id, email, full_name, source)
      select distinct on (lower(o.customer_email)) o.entity_id, lower(trim(o.customer_email)), %s, 'orders' from public.sales_orders o
       where o.entity_id = $1 and o.deleted_at is null and coalesce(o.customer_email,'') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
       order by lower(o.customer_email), o.order_date desc
      on conflict (entity_id, lower(email)) do nothing $q$, case when has_name then 'left(coalesce(o.customer_name,''''),120)' else '''''' end) using p_entity;
  get diagnostics n = row_count;
  return jsonb_build_object('added', n);
end $$;

-- ---- campaigns ----
create or replace function public.marketing_campaign_create(p_entity uuid, p_template uuid, p_name text, p_subject text, p_preheader text, p_html text, p_contact_ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; n int;
begin
  perform public._mk_guard();
  if coalesce(trim(p_subject),'') = '' then raise exception 'Enter a subject line'; end if;
  if not exists (select 1 from public.mail_accounts where entity_id = p_entity) then raise exception 'Set up this business''s sender mailbox first'; end if;
  insert into public.email_campaigns (entity_id, template_id, name, subject, preheader, html, created_by) values (p_entity, p_template, left(p_name,120), left(p_subject,200), left(coalesce(p_preheader,''),200), p_html, auth.uid()) returning id into cid;
  insert into public.email_campaign_recipients (campaign_id, contact_id, email, full_name)
    select cid, c.id, c.email, c.full_name from public.marketing_contacts c where c.entity_id = p_entity and c.subscribed and (p_contact_ids is null or c.id = any(p_contact_ids));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No subscribed contacts selected'; end if;
  update public.email_campaigns set total = n where id = cid;
  return cid;
end $$;
-- Hand out the next few recipients to send. Stuck ones (claimed >5 min ago) are retried. Sets the campaign to sending / done.
create or replace function public.marketing_claim_batch(p_campaign uuid, p_n int default 20) returns setof public.email_campaign_recipients
language plpgsql security definer set search_path = public as $$
declare c public.email_campaigns; q int;
begin
  perform public._mk_guard();
  select * into c from public.email_campaigns where id = p_campaign for update;
  if c.id is null then raise exception 'Campaign not found'; end if;
  if c.status in ('paused','cancelled','done') then return; end if;
  select count(*) into q from public.email_campaign_recipients where campaign_id = p_campaign and status in ('queued','sending');
  if q = 0 then update public.email_campaigns set status = 'done', finished_at = coalesce(finished_at, now()) where id = p_campaign; return; end if;
  update public.email_campaigns set status = 'sending', started_at = coalesce(started_at, now()) where id = p_campaign;
  return query
    with pick as (select id from public.email_campaign_recipients where campaign_id = p_campaign and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '5 minutes')) order by email limit greatest(1, least(p_n, 50)) for update skip locked)
    update public.email_campaign_recipients r set status = 'sending', claimed_at = now() from pick where r.id = pick.id returning r.*;
end $$;
create or replace function public.marketing_mark_recipient(p_id uuid, p_status text, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; s int; f int; q int;
begin
  perform public._mk_guard();
  if p_status not in ('sent','failed','skipped','queued') then raise exception 'Invalid status'; end if;
  update public.email_campaign_recipients set status = p_status, error = left(p_error,300), sent_at = case when p_status = 'sent' then now() else null end where id = p_id returning campaign_id into cid;
  select count(*) filter (where status='sent'), count(*) filter (where status='failed'), count(*) filter (where status in ('queued','sending')) into s, f, q from public.email_campaign_recipients where campaign_id = cid;
  update public.email_campaigns set sent = s, failed = f, status = case when q = 0 and status = 'sending' then 'done' else status end, finished_at = case when q = 0 and status = 'sending' then now() else finished_at end where id = cid;
  return jsonb_build_object('sent', s, 'failed', f, 'remaining', q);
end $$;
create or replace function public.marketing_campaign_set_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._mk_guard();
  if p_status not in ('paused','sending','cancelled') then raise exception 'Invalid status'; end if;
  update public.email_campaigns set status = p_status where id = p_id and status not in ('done','cancelled');
end $$;
grant execute on function public.mail_account_save(uuid,text,text,text,int,text,text,text,text), public.mail_account_get(uuid), public.mail_accounts_status(), public.mail_account_test_result(uuid,boolean,text),
  public.marketing_contacts_upsert(uuid,jsonb,text), public.marketing_set_subscription(uuid,text,boolean), public.marketing_delete_contact(uuid), public.marketing_import_from_orders(uuid),
  public.marketing_campaign_create(uuid,uuid,text,text,text,text,uuid[]), public.marketing_claim_batch(uuid,int), public.marketing_mark_recipient(uuid,text,text), public.marketing_campaign_set_status(uuid,text) to authenticated;

-- ---- public image storage for template pictures (emails need public https image links) ----
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('email-assets', 'email-assets', true) on conflict (id) do update set public = true;
    drop policy if exists email_assets_write on storage.objects;
    create policy email_assets_write on storage.objects for insert to authenticated with check (bucket_id = 'email-assets' and public.has_permission('settings','edit'));
    drop policy if exists email_assets_update on storage.objects;
    create policy email_assets_update on storage.objects for update to authenticated using (bucket_id = 'email-assets' and public.has_permission('settings','edit'));
    drop policy if exists email_assets_delete on storage.objects;
    create policy email_assets_delete on storage.objects for delete to authenticated using (bucket_id = 'email-assets' and public.has_permission('settings','edit'));
  end if;
end $$;
notify pgrst, 'reload schema';
