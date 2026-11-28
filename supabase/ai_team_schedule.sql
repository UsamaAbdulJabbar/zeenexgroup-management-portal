-- Runs the AI Team every morning. Run once in Supabase -> SQL Editor.
-- 1) Replace YOUR_PROJECT_REF and YOUR_CRON_SECRET (same CRON_SECRET as auto-sync / daily-report).
-- 2) Times are UTC: 04:00 UTC = 09:00 in Pakistan. They are staggered on purpose: Marketing runs before the Designer,
--    and the Gemini free tier has a small per-minute limit.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ declare j record; begin for j in select jobid from cron.job where jobname like 'zeenex-ai-%' loop perform cron.unschedule(j.jobid); end loop; end $$;

select cron.schedule('zeenex-ai-finance',    '0 4 * * *',  $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"finance"}'::jsonb, timeout_milliseconds := 120000); $$);
select cron.schedule('zeenex-ai-operations', '3 4 * * *',  $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"operations"}'::jsonb, timeout_milliseconds := 120000); $$);
select cron.schedule('zeenex-ai-hunter',     '6 4 * * *',  $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"product_hunter"}'::jsonb, timeout_milliseconds := 120000); $$);
select cron.schedule('zeenex-ai-marketing',  '9 4 * * *',  $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"marketing"}'::jsonb, timeout_milliseconds := 120000); $$);
select cron.schedule('zeenex-ai-designer',   '13 4 * * *', $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"designer"}'::jsonb, timeout_milliseconds := 120000); $$);
select cron.schedule('zeenex-ai-digest',     '20 4 * * *', $$ select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/ai-team', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'), body := '{"agent":"digest"}'::jsonb, timeout_milliseconds := 60000); $$);

-- check:   select jobname, schedule, active from cron.job where jobname like 'zeenex-ai-%';
-- results: select status_code, content::text, created from net._http_response order by created desc limit 6;
-- stop:    select cron.unschedule(jobid) from cron.job where jobname like 'zeenex-ai-%';
