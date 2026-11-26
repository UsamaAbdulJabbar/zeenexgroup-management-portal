-- Run ONCE in the Supabase SQL Editor after deploying the auto-sync function.
-- Replace YOUR_PROJECT_REF and YOUR_CRON_SECRET (the same value you stored with `supabase secrets set CRON_SECRET=...`).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- remove an older schedule with the same name (safe if none exists)
select cron.unschedule(jobid) from cron.job where jobname = 'zeenex-auto-sync';

select cron.schedule(
  'zeenex-auto-sync',
  '*/15 * * * *',   -- every 15 minutes
  $job$
  select net.http_post(
    url := 'https://yzqixueumqbgjjjnsygz.supabase.co/functions/v1/auto-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR_CRON_SECRET'),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- Check it is scheduled:      select jobname, schedule, active from cron.job;
-- See recent calls/responses: select id, status_code, content::text, created from net._http_response order by created desc limit 5;
-- Stop it any time:           select cron.unschedule('zeenex-auto-sync');
