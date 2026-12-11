-- 0023_app_config_maintenance.sql
-- Single-row backend configuration for remote "Maintenance Mode" and forced
-- app updates. The Expo app never reads this table directly: it calls the
-- public /api/app-status endpoint, which reads with the service role.
--
-- RLS is enabled with NO policies: anon/authenticated users cannot read or
-- write a single row. Only the service role (used by the backend) can access
-- it. This migration is idempotent and seeds the required id = 1 row.

create table if not exists public.app_config (
  id integer primary key check (id = 1),
  maintenance_enabled boolean not null default false,
  maintenance_title_ar text,
  maintenance_title_en text,
  maintenance_title_fr text,
  maintenance_message_ar text,
  maintenance_message_en text,
  maintenance_message_fr text,
  maintenance_eta timestamptz,
  min_app_version text,
  update_url_ios text,
  update_url_android text,
  updated_at timestamptz not null default now()
);

-- No public policy on purpose: the service role bypasses RLS.
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
grant all on public.app_config to service_role;

-- Keep updated_at accurate even when a row is changed from the SQL editor.
create or replace function public.set_app_config_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists app_config_touch_updated_at on public.app_config;
create trigger app_config_touch_updated_at
  before update on public.app_config
  for each row execute function public.set_app_config_updated_at();

-- Seed row. Safe to re-run.
insert into public.app_config (
  id,
  maintenance_enabled,
  maintenance_title_en,
  maintenance_message_en,
  maintenance_title_fr,
  maintenance_message_fr,
  maintenance_title_ar,
  maintenance_message_ar,
  maintenance_eta,
  min_app_version,
  update_url_ios,
  update_url_android
)
values (
  1,
  false,
  'We''ll be right back',
  'QuizForge is getting a quick tune-up. Please try again shortly.',
  'Nous revenons très vite',
  'QuizForge fait l''objet d''une courte maintenance. Veuillez réessayer bientôt.',
  'سنعود قريباً',
  'تجري صيانة سريعة على كويزفورج. يُرجى المحاولة بعد قليل.',
  null,
  null,
  null,
  null
)
on conflict (id) do nothing;
