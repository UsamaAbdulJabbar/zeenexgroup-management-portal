-- ============================================================================
-- 008  STORAGE BUCKETS (private except entity logos). Run on Supabase only.
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('receipts','receipts', false, 10485760, array['application/pdf','image/png','image/jpeg','image/webp']),
  ('employee-docs','employee-docs', false, 10485760, array['application/pdf','image/png','image/jpeg','image/webp']),
  ('entity-logos','entity-logos', true, 2097152, array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do nothing;

create policy "receipts read" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.has_permission('expenses','view'));
create policy "receipts write" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.has_permission('expenses','create'));
create policy "receipts delete" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.has_permission('expenses','delete'));

create policy "employee docs read" on storage.objects for select to authenticated
  using (bucket_id = 'employee-docs' and public.has_permission('employee_sensitive','view'));
create policy "employee docs write" on storage.objects for insert to authenticated
  with check (bucket_id = 'employee-docs' and public.has_permission('employee_sensitive','create'));
create policy "employee docs delete" on storage.objects for delete to authenticated
  using (bucket_id = 'employee-docs' and public.has_permission('employee_sensitive','delete'));

create policy "logos write" on storage.objects for insert to authenticated
  with check (bucket_id = 'entity-logos' and public.has_permission('business_entities','edit'));
create policy "logos update" on storage.objects for update to authenticated
  using (bucket_id = 'entity-logos' and public.has_permission('business_entities','edit'));
create policy "logos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'entity-logos' and public.has_permission('business_entities','delete'));
