-- AI Team (phase 1): reports, proposals (approval queue), content ideas, and read-only data helpers for the agents.
-- Access = the Settings permission (Admin): view to read, edit to run agents / decide proposals. Agents never change the store.
create table if not exists public.ai_reports (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('finance','operations','product_hunter','marketing','designer')),
  report_date date not null,
  title text not null, summary text not null default '', body_md text not null default '',
  data jsonb not null default '{}'::jsonb,
  model text, created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (agent, report_date)
);
create table if not exists public.ai_proposals (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.ai_reports(id) on delete cascade,
  agent text not null, kind text not null default 'other',
  title text not null, detail text not null default '', payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected','done')),
  decided_by uuid references public.profiles(id), decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ai_proposals_status_idx on public.ai_proposals (status, created_at desc);
create table if not exists public.ai_content_items (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.ai_reports(id) on delete cascade,
  business text, platform text not null default 'instagram', topic text not null default '',
  caption text not null default '', hashtags text not null default '',
  image_prompt text not null default '', video_prompt text not null default '', script text not null default '',
  status text not null default 'todo' check (status in ('todo','done')),
  created_at timestamptz not null default now()
);
create index if not exists ai_content_status_idx on public.ai_content_items (status, created_at desc);

alter table public.ai_reports enable row level security;
alter table public.ai_proposals enable row level security;
alter table public.ai_content_items enable row level security;
drop policy if exists ai_reports_sel on public.ai_reports; create policy ai_reports_sel on public.ai_reports for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists ai_proposals_sel on public.ai_proposals; create policy ai_proposals_sel on public.ai_proposals for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists ai_content_sel on public.ai_content_items; create policy ai_content_sel on public.ai_content_items for select to authenticated using (public.has_permission('settings','view'));
drop policy if exists ai_content_upd on public.ai_content_items;
create policy ai_content_upd on public.ai_content_items for update to authenticated using (public.has_permission('settings','edit')) with check (public.has_permission('settings','edit'));

-- Save (or replace, same agent + same day) a report with its proposals and content ideas.
create or replace function public.ai_save_report(p_agent text, p_date date, p_title text, p_summary text, p_body text, p_data jsonb, p_proposals jsonb, p_content jsonb, p_model text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; x jsonb;
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  insert into public.ai_reports (agent, report_date, title, summary, body_md, data, model, created_by)
  values (p_agent, p_date, left(p_title, 200), left(coalesce(p_summary,''), 2000), coalesce(p_body,''), coalesce(p_data,'{}'::jsonb), p_model, auth.uid())
  on conflict (agent, report_date) do update set title = excluded.title, summary = excluded.summary, body_md = excluded.body_md, data = excluded.data, model = excluded.model, updated_at = now()
  returning id into v_id;
  -- a re-run replaces what you have not acted on yet, but never touches decided proposals or finished content
  delete from public.ai_proposals where report_id = v_id and status = 'pending';
  delete from public.ai_content_items where report_id = v_id and status = 'todo';
  for x in select * from jsonb_array_elements(coalesce(p_proposals,'[]'::jsonb)) loop
    insert into public.ai_proposals (report_id, agent, kind, title, detail, payload)
    values (v_id, p_agent, left(coalesce(x->>'kind','other'), 40), left(coalesce(nullif(x->>'title',''),'Untitled'), 200), left(coalesce(x->>'detail',''), 2000), coalesce(x->'payload','{}'::jsonb));
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p_content,'[]'::jsonb)) loop
    insert into public.ai_content_items (report_id, business, platform, topic, caption, hashtags, image_prompt, video_prompt, script)
    values (v_id, left(x->>'business', 80), left(coalesce(nullif(x->>'platform',''),'instagram'), 40), left(coalesce(x->>'topic',''), 200), left(coalesce(x->>'caption',''), 3000), left(coalesce(x->>'hashtags',''), 1000),
            left(coalesce(x->>'image_prompt',''), 3000), left(coalesce(x->>'video_prompt',''), 4000), left(coalesce(x->>'script',''), 4000));
  end loop;
  return v_id;
end $$;

create or replace function public.ai_decide_proposal(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_permission('settings','edit') then raise exception 'Not permitted'; end if;
  if p_status not in ('approved','rejected','done') then raise exception 'Invalid status'; end if;
  update public.ai_proposals set status = p_status, decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

-- Per-product performance. Order profit is shared across an order's lines in proportion to line value (an estimate, flagged as such).
create or replace function public.ai_product_performance(p_from date, p_to date)
returns table (business text, product text, orders int, units int, revenue numeric, est_profit numeric, loss_orders int)
language sql stable security invoker set search_path = public as $$
  with lines as (
    select o.id order_id, e.name business, i.product_name product, i.quantity, i.line_subtotal, o.order_profit,
           sum(i.line_subtotal) over (partition by o.id) order_lines_total, count(*) over (partition by o.id) order_line_count
    from public.analytics_orders o join public.order_items i on i.order_id = o.id join public.business_entities e on e.id = o.entity_id
    where o.order_date between p_from and p_to)
  select business, product, count(distinct order_id)::int, sum(quantity)::int, round(sum(line_subtotal),2),
         round(sum(case when order_lines_total > 0 then order_profit * line_subtotal / order_lines_total else order_profit / order_line_count end),2),
         count(distinct order_id) filter (where order_profit < 0)::int
  from lines group by business, product order by sum(line_subtotal) desc limit 60
$$;

-- Operations health snapshot: counts only, no customer details.
create or replace function public.ai_ops_snapshot() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'orders_last_7_days', (select count(*) from public.analytics_orders where order_date >= current_date - 7),
    'orders_last_30_days', (select count(*) from public.analytics_orders where order_date >= current_date - 30),
    'awaiting_supplier_cost', (select count(*) from public.analytics_orders where notes like 'NEEDS COST REVIEW%'),
    'unfulfilled_older_than_3_days', (select count(*) from public.analytics_orders where order_date < current_date - 3 and fulfilment_status = 'unfulfilled' and order_status in ('pending','processing')),
    'loss_making_orders_30d', (select count(*) from public.analytics_orders where order_date >= current_date - 30 and order_profit < 0),
    'loss_amount_30d', (select coalesce(sum(-order_profit),0) from public.analytics_orders where order_date >= current_date - 30 and order_profit < 0),
    'refunded_orders_30d', (select count(*) from public.analytics_orders where order_date >= current_date - 30 and refund_amount > 0),
    'refund_amount_30d', (select coalesce(sum(refund_amount),0) from public.analytics_orders where order_date >= current_date - 30),
    'integrations', (select coalesce(jsonb_agg(jsonb_build_object('business', e.name, 'platform', p.platform, 'status', p.status, 'last_success_at', p.last_success_at, 'last_error', left(p.last_error, 160))), '[]'::jsonb)
                     from public.entity_platform_integrations p join public.business_entities e on e.id = p.entity_id))
$$;

grant execute on function public.ai_save_report(text,date,text,text,text,jsonb,jsonb,jsonb,text), public.ai_decide_proposal(uuid,text), public.ai_product_performance(date,date), public.ai_ops_snapshot() to authenticated;
notify pgrst, 'reload schema';
