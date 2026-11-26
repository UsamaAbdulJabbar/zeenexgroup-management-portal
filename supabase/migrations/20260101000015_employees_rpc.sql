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
