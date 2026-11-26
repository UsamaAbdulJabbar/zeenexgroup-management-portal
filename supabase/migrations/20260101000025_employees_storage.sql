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
