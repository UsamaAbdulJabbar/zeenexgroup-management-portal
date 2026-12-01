-- Store Care: daily tasks for the content/listing person, store product-quality findings, Instagram connections + analysis.
-- Tasks are visible to their assignee (and Settings viewers). Findings/analysis are readable by any active user.
-- Tokens never leave the database except through social_get_connection (Settings editors only, called by Edge Functions).
create table if not exists public.staff_tasks (
  id uuid primary key default gen_random_uuid(),
  task_date date not null,
  assignee_id uuid not null references public.profiles(id) on delete cascade,
  entity_id uuid references public.business_entities(id),
  category text not null default 'other',
  title text not null, details text not null default '', link text,
  status text not null default 'todo' check (status in ('todo','done','skipped')),
  source text not null default 'auto' check (source in ('auto','manual')),
  dedupe_key text,
  done_at timestamptz, created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists staff_tasks_dedupe on public.staff_tasks (assignee_id, task_date, dedupe_key) where dedupe_key is not null;
create index if not exists staff_tasks_open_idx on public.staff_tasks (assignee_id, status, task_date);

create table if not exists public.store_findings (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.business_entities(id),
  platform text not null, product_ref text not null, product_name text not null default '', product_url text,
  field text not null check (field in ('title','description','meta_title','meta_description','tags','images','price','category','store')),
  issue text not null, severity text not null default 'medium' check (severity in ('high','medium','low')),
  status text not null default 'open' check (status in ('open','fixed')),
  first_seen date not null default current_date, last_seen date not null default current_date, fixed_at timestamptz,
  unique (entity_id, product_ref, field, issue)
);
create index if not exists store_findings_open_idx on public.store_findings (entity_id, status, severity);

create table if not exists public.social_connections (
  platform text not null default 'instagram', username text not null, account_id text not null,
  entity_id uuid references public.business_entities(id),
  access_token text not null, token_expires_at timestamptz,
  connected_by uuid references public.profiles(id), updated_at timestamptz not null default now(),
  last_sync_at timestamptz, last_error text,
  primary key (platform, username)
);
create table if not exists public.social_snapshots (
  platform text not null, username text not null, taken_on date not null default current_date,
  data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  primary key (platform, username, taken_on)
);

grant select on public.staff_tasks, public.store_findings, public.social_snapshots to authenticated;
revoke all on public.social_connections from anon, authenticated;   -- tokens: only the security-definer functions below can touch them
alter table public.staff_tasks enable row level security;
alter table public.store_findings enable row level security;
alter table public.social_connections enable row level security;   -- no policies: nobody reads tokens directly
alter table public.social_snapshots enable row level security;
create or replace function public.is_active_user() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_active from public.profiles where id = auth.uid()), false) $$;
drop policy if exists staff_tasks_sel on public.staff_tasks;
create policy staff_tasks_sel on public.staff_tasks for select to authenticated using (assignee_id = auth.uid() or public.has_permission('settings','view'));
drop policy if exists store_findings_sel on public.store_findings;
create policy store_findings_sel on public.store_findings for select to authenticated using (public.is_active_user());
drop policy if exists social_snapshots_sel on public.social_snapshots;
create policy social_snapshots_sel on public.social_snapshots for select to authenticated using (public.is_active_user());

-- Tick / untick a task: the assignee or a Settings editor.
create or replace function public.staff_task_set(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.staff_tasks;
begin
  if p_status not in ('todo','done','skipped') then raise exception 'Invalid status'; end if;
  select * into t from public.staff_tasks where id = p_id;
  if t.id is null then raise exception 'Task not found'; end if;
  if auth.uid() is null or not (t.assignee_id = auth.uid() or public.has_permission('settings','edit')) then raise exception 'Not permitted'; end if;
  update public.staff_tasks set status = p_status, done_at = case when p_status = 'done' then now() else null end where id = p_id;
end $$;

-- Create today's tasks (idempotent via dedupe_key). A still-open task gets its title/details refreshed; done tasks are left alone.
create or replace function public.staff_tasks_upsert(p_assignee uuid, p_date date, p_tasks jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_tasks,'[]'::jsonb)) loop
    insert into public.staff_tasks (task_date, assignee_id, entity_id, category, title, details, link, source, dedupe_key, created_by)
    values (p_date, p_assignee, nullif(x->>'entity_id','')::uuid, coalesce(nullif(x->>'category',''),'other'), left(x->>'title',200), left(coalesce(x->>'details',''),4000), nullif(x->>'link',''),
            case when coalesce(x->>'source','auto') = 'manual' then 'manual' else 'auto' end, nullif(x->>'dedupe_key',''), auth.uid())
    on conflict (assignee_id, task_date, dedupe_key) where dedupe_key is not null
    do update set title = excluded.title, details = excluded.details where public.staff_tasks.status = 'todo';
    n := n + 1;
  end loop;
  return n;
end $$;

-- Replace the open findings of one store with the latest audit: new ones are added, ones no longer found are marked fixed.
create or replace function public.store_findings_apply(p_entity uuid, p_platform text, p_findings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; added int := 0; fixed int := 0; keep text[] := '{}';
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_findings,'[]'::jsonb)) loop
    insert into public.store_findings (entity_id, platform, product_ref, product_name, product_url, field, issue, severity)
    values (p_entity, p_platform, left(x->>'product_ref',120), left(coalesce(x->>'product_name',''),300), nullif(x->>'product_url',''), x->>'field', left(x->>'issue',300), coalesce(nullif(x->>'severity',''),'medium'))
    on conflict (entity_id, product_ref, field, issue) do update
      set last_seen = current_date, product_name = excluded.product_name, product_url = excluded.product_url, severity = excluded.severity,
          status = 'open', fixed_at = null, first_seen = case when public.store_findings.status = 'fixed' then current_date else public.store_findings.first_seen end;
    keep := keep || (x->>'product_ref' || '|' || (x->>'field') || '|' || left(x->>'issue',300));
    added := added + 1;
  end loop;
  update public.store_findings set status = 'fixed', fixed_at = now()
   where entity_id = p_entity and platform = p_platform and status = 'open' and not ((product_ref || '|' || field || '|' || issue) = any(keep));
  get diagnostics fixed = row_count;
  return jsonb_build_object('seen', added, 'fixed', fixed);
end $$;

-- Instagram connection helpers.
create or replace function public.social_save_connection(p_platform text, p_username text, p_account_id text, p_token text, p_expires timestamptz, p_entity uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  insert into public.social_connections (platform, username, account_id, entity_id, access_token, token_expires_at, connected_by, last_error)
  values (p_platform, p_username, p_account_id, p_entity, p_token, p_expires, auth.uid(), null)
  on conflict (platform, username) do update set account_id = excluded.account_id, entity_id = coalesce(excluded.entity_id, public.social_connections.entity_id), access_token = excluded.access_token,
    token_expires_at = excluded.token_expires_at, connected_by = auth.uid(), updated_at = now(), last_error = null;
end $$;
create or replace function public.social_get_connections(p_platform text default 'instagram') returns setof public.social_connections
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  return query select * from public.social_connections where platform = p_platform order by username;
end $$;
create or replace function public.social_status() returns table (platform text, username text, entity_id uuid, token_expires_at timestamptz, last_sync_at timestamptz, last_error text)
language sql stable security definer set search_path = public as $$
  select platform, username, entity_id, token_expires_at, last_sync_at, last_error from public.social_connections where public.is_active_user() order by username $$;
create or replace function public.social_save_snapshot(p_platform text, p_username text, p_data jsonb, p_token text default null, p_expires timestamptz default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  if p_data is not null then
    insert into public.social_snapshots (platform, username, data) values (p_platform, p_username, p_data)
    on conflict (platform, username, taken_on) do update set data = excluded.data, created_at = now();
  end if;
  update public.social_connections set last_sync_at = case when p_data is not null then now() else last_sync_at end, last_error = p_error,
    access_token = coalesce(p_token, access_token), token_expires_at = coalesce(p_expires, token_expires_at)
   where platform = p_platform and username = p_username;
end $$;
create or replace function public.social_disconnect(p_platform text, p_username text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  delete from public.social_connections where platform = p_platform and username = p_username;
end $$;
grant execute on function public.staff_task_set(uuid,text), public.staff_tasks_upsert(uuid,date,jsonb), public.store_findings_apply(uuid,text,jsonb),
  public.social_save_connection(text,text,text,text,timestamptz,uuid), public.social_get_connections(text), public.social_status(),
  public.social_save_snapshot(text,text,jsonb,text,timestamptz,text), public.social_disconnect(text,text), public.is_active_user() to authenticated;

insert into public.system_settings (key, value, description) values
  ('task_settings', '{"enabled":true,"assignee_id":null,"email":"","morning_email":true,"evening_reminder":true}', 'Daily tasks: who receives them, and morning / evening email reminders')
on conflict (key) do nothing;
notify pgrst, 'reload schema';
