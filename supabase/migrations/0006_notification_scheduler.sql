-- Hobby-compatible scheduler for notification campaigns.
-- Vercel Cron on Hobby can only run once per day, so the frequent jobs live
-- here in Supabase (pg_cron + pg_net) and call the backend with CRON_SECRET.
--
-- After applying this migration, replace the placeholder secret in Vault:
--   select vault.update_secret(
--     (select id from vault.secrets where name = 'quizforge_cron_secret'),
--     'the-same-value-as-backend-CRON_SECRET'
--   );

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'supabase_vault') then
    create extension supabase_vault with schema vault;
  end if;

  if not exists (select 1 from vault.secrets where name = 'quizforge_backend_url') then
    perform vault.create_secret(
      'https://backend-zeta-plum-71.vercel.app',
      'quizforge_backend_url',
      'QuizForge backend base URL used by the notification scheduler'
    );
  end if;

  if not exists (select 1 from vault.secrets where name = 'quizforge_cron_secret') then
    perform vault.create_secret(
      'REPLACE_WITH_CRON_SECRET',
      'quizforge_cron_secret',
      'Must match the backend CRON_SECRET environment variable'
    );
  end if;
end $$;

-- Re-running the migration should replace the jobs, not duplicate them.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'quizforge-process-due') then
    perform cron.unschedule('quizforge-process-due');
  end if;
  if exists (select 1 from cron.job where jobname = 'quizforge-check-receipts') then
    perform cron.unschedule('quizforge-check-receipts');
  end if;
  if exists (select 1 from cron.job where jobname = 'quizforge-cron-history-cleanup') then
    perform cron.unschedule('quizforge-cron-history-cleanup');
  end if;
end $$;

select cron.schedule(
  'quizforge-process-due',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'quizforge_backend_url')
      || '/api/admin/notifications/process-due',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'quizforge_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) as request_id;
  $$
);

select cron.schedule(
  'quizforge-check-receipts',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'quizforge_backend_url')
      || '/api/admin/notifications/check-receipts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'quizforge_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) as request_id;
  $$
);

-- pg_cron does not prune its own history.
select cron.schedule(
  'quizforge-cron-history-cleanup',
  '0 4 * * *',
  $$ delete from cron.job_run_details where start_time < now() - interval '7 days' $$
);
