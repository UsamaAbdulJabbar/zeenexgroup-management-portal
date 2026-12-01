-- Run ONCE in the Supabase SQL Editor after deploying daily-tasks and instagram-sync.
-- Replace YOUR_PROJECT_REF and YOUR_CRON_SECRET (same value as the CRON_SECRET secret).
-- Times are UTC. Pakistan = UTC+5, so 04:30 UTC = 09:30 morning, 13:00 UTC = 18:00 evening reminder.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname in ('zeenex-tasks-morning','zeenex-tasks-evening','zeenex-instagram');

select cron.schedule('zeenex-instagram', '15 4 * * *', $job$
  select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/instagram-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'),
    body := '{"action":"analyze"}'::jsonb, timeout_milliseconds := 120000); $job$);

select cron.schedule('zeenex-tasks-morning', '30 4 * * *', $job$
  select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily-tasks',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'),
    body := '{"mode":"morning"}'::jsonb, timeout_milliseconds := 150000); $job$);

select cron.schedule('zeenex-tasks-evening', '0 13 * * *', $job$
  select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily-tasks',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'),
    body := '{"mode":"evening"}'::jsonb, timeout_milliseconds := 60000); $job$);

-- Check:  select jobname, schedule, active from cron.job;
-- Replies: select id, status_code, content::text, created from net._http_response order by created desc limit 5;
