-- ============================================================================
-- 001  CORE: helpers, roles, permissions, profiles, permission functions
-- ============================================================================

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  is_system boolean not null default false,
  is_super boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  module text not null,
  action text not null check (action in ('view','create','edit','delete','export','approve')),
  description text,
  unique (module, action)
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  phone text,
  avatar_url text,
  role_id uuid references public.roles(id),
  is_active boolean not null default false,
  restrict_entities boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_role_idx on public.profiles(role_id);

create table public.user_entity_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  entity_id uuid not null,   -- FK added once business_entities exists
  created_at timestamptz not null default now(),
  primary key (user_id, entity_id)
);

create trigger roles_updated before update on public.roles for each row execute function public.set_updated_at();
create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Permission helper functions (SECURITY DEFINER so RLS policies can call them
-- without recursive policy evaluation). They always key off auth.uid().
-- ---------------------------------------------------------------------------
create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select (p.is_active and r.is_super)
    from public.profiles p join public.roles r on r.id = p.role_id
    where p.id = auth.uid()), false)
$$;

create or replace function public.has_permission(p_module text, p_action text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_active and (
      r.is_super or exists (
        select 1 from public.role_permissions rp
        join public.permissions pm on pm.id = rp.permission_id
        where rp.role_id = r.id and pm.module = p_module and pm.action = p_action))
    from public.profiles p join public.roles r on r.id = p.role_id
    where p.id = auth.uid()), false)
$$;

create or replace function public.can_access_entity(p_entity uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_active and (
      not p.restrict_entities
      or public.is_super_admin()
      or exists (select 1 from public.user_entity_access a where a.user_id = p.id and a.entity_id = p_entity))
    from public.profiles p where p.id = auth.uid()), false)
$$;

-- Returns the signed-in user's effective permissions as 'module:action' strings.
create or replace function public.my_permissions() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(
    case when (select is_super_admin()) then
      (select array_agg(module || ':' || action) from public.permissions)
    else
      (select array_agg(pm.module || ':' || pm.action)
       from public.profiles p
       join public.role_permissions rp on rp.role_id = p.role_id
       join public.permissions pm on pm.id = rp.permission_id
       where p.id = auth.uid() and p.is_active)
    end, '{}'::text[])
$$;

-- ---------------------------------------------------------------------------
-- New auth user -> profile. The FIRST user ever becomes an active Super Admin.
-- Everyone else is created INACTIVE with the Viewer role until an administrator
-- activates them (prevents open sign-up from granting access).
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean; v_role uuid;
begin
  select not exists (select 1 from public.profiles) into v_first;
  if v_first then
    select id into v_role from public.roles where name = 'Super Admin';
  else
    select id into v_role from public.roles where name = 'Viewer';
  end if;
  insert into public.profiles (id, email, full_name, role_id, is_active)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)), v_role, v_first);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Block privilege escalation: ordinary users may edit their own name/phone/avatar
-- but never role, active flag or entity restrictions.
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_permission('users','edit') then
    if new.role_id is distinct from old.role_id
       or new.is_active is distinct from old.is_active
       or new.restrict_entities is distinct from old.restrict_entities
       or new.email is distinct from old.email then
      raise exception 'Not permitted to change role, status or access restrictions';
    end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
for each row execute function public.guard_profile_update();

-- Never let the last active Super Admin be demoted/deactivated.
create or replace function public.protect_last_super_admin() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_remaining int;
begin
  if exists (select 1 from public.roles r where r.id = old.role_id and r.is_super) and old.is_active then
    select count(*) into v_remaining from public.profiles p join public.roles r on r.id = p.role_id
      where r.is_super and p.is_active and p.id <> old.id;
    if v_remaining = 0 and (tg_op = 'DELETE' or new.is_active = false
        or not exists (select 1 from public.roles r where r.id = new.role_id and r.is_super)) then
      raise exception 'Cannot remove or deactivate the last active Super Admin';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger profiles_last_super before update or delete on public.profiles
for each row execute function public.protect_last_super_admin();
