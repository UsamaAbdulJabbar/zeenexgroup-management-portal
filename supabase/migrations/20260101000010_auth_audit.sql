-- ============================================================================
-- 010  AUTH AUDIT: login / logout events.
-- Clients cannot INSERT into audit_logs directly (revoked). This SECURITY DEFINER function is the
-- only client-callable write path and accepts a fixed whitelist of actions for the CALLER only.
-- ============================================================================
create or replace function public.log_auth_event(p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  if p_action not in ('login','logout') then raise exception 'Unsupported audit action'; end if;
  insert into public.audit_logs (user_id, action, module, table_name, record_id, ip_address)
  values (auth.uid(), p_action, 'auth', 'auth.users', auth.uid()::text, public.request_ip());
end $$;
revoke all on function public.log_auth_event(text) from public, anon;
grant execute on function public.log_auth_event(text) to authenticated;
