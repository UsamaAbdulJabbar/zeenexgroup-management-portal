-- Sends the daily profit report every evening. Run once in Supabase -> SQL Editor.
-- 1) Replace YOUR_PROJECT_REF and YOUR_CRON_SECRET (same CRON_SECRET you set for auto-sync).
-- 2) Time is UTC: 22:00 UTC = 22:00 UK winter / 23:00 UK summer (still "today" in London). Change '0 22 * * *' if you want another time.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'zeenex-daily-report';
select cron.schedule('zeenex-daily-report', '0 22 * * *', $$
  select net.http_post(
    url := 'https://yzqixueumqbgjjjnsygz.supabase.co/functions/v1/auto-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','YOUR_CRON_SECRET'),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
-- check:   select jobname, schedule, active from cron.job;
-- results: select status_code, content::text, created from net._http_response order by created desc limit 3;
-- stop:    select cron.unschedule('zeenex-daily-report');
