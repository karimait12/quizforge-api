-- QuizForge professional notification system extensions
create extension if not exists "pgcrypto";

-- Extend campaigns with rich fields
alter table public.notification_campaigns
  add column if not exists priority text not null default 'normal'
    check (priority in ('low','normal','high','critical')),
  add column if not exists language text not null default 'en'
    check (language in ('ar','fr','en')),
  add column if not exists image_url text,
  add column if not exists action_buttons jsonb not null default '[]'::jsonb,
  add column if not exists expires_at timestamptz,
  add column if not exists category text not null default 'general',
  add column if not exists idempotency_key text,
  add column if not exists estimated_audience integer not null default 0,
  add column if not exists test_sent boolean not null default false,
  add column if not exists paused boolean not null default false;

create unique index if not exists idx_campaigns_idempotency on public.notification_campaigns(idempotency_key) where idempotency_key is not null;

-- Extend deliveries with channel + receipt tracking
alter table public.notification_deliveries
  add column if not exists channel text not null default 'push'
    check (channel in ('push','in_app','email','sms')),
  add column if not exists receipt_status text,
  add column if not exists read_at timestamptz,
  add column if not exists clicked_at timestamptz;

-- In-app notifications inbox
create table if not exists public.in_app_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  campaign_id uuid references public.notification_campaigns(id) on delete set null,
  title text not null,
  body text not null,
  image_url text,
  deep_link text,
  action_buttons jsonb not null default '[]'::jsonb,
  category text not null default 'general',
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  language text not null default 'en' check (language in ('ar','fr','en')),
  expires_at timestamptz,
  read_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_inapp_user on public.in_app_notifications(user_id, created_at desc);
create index if not exists idx_inapp_unread on public.in_app_notifications(user_id) where read_at is null;

-- User notification preferences
create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  push_enabled boolean not null default true,
  in_app_enabled boolean not null default true,
  email_enabled boolean not null default true,
  sms_enabled boolean not null default false,
  categories jsonb not null default '{"learning":true,"promotions":true,"achievements":true,"security":true,"system":true}'::jsonb,
  promotional_enabled boolean not null default true,
  learning_reminders boolean not null default true,
  reminder_frequency text not null default 'daily' check (reminder_frequency in ('off','daily','weekly')),
  quiet_hours_start time,
  quiet_hours_end time,
  language text not null default 'en' check (language in ('ar','fr','en')),
  updated_at timestamptz not null default now()
);

-- Automations
create table if not exists public.notification_automations (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  description text,
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references public.admin_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.notification_automations (key, name, description, enabled, config) values
  ('welcome', 'Welcome notification', 'Sent after registration.', false, '{"delayMinutes":5}'::jsonb),
  ('incomplete_profile', 'Incomplete profile reminder', 'Remind users to complete profile.', false, '{"inactiveDays":3}'::jsonb),
  ('streak_reminder', 'Learning streak reminder', 'Remind users to keep streak.', false, '{"hour":19}'::jsonb),
  ('daily_reminder', 'Daily learning reminder', 'Daily learning reminder.', false, '{"hour":19}'::jsonb),
  ('achievement_unlocked', 'Achievement unlocked', 'Notify on achievement.', false, '{}'::jsonb),
  ('level_up', 'Level-up notification', 'Notify on level up.', false, '{}'::jsonb),
  ('new_content', 'New content announcement', 'Announce new quizzes/content.', false, '{}'::jsonb),
  ('inactive_reengagement', 'Inactive user re-engagement', 'Re-engage inactive users.', false, '{"inactiveDays":14}'::jsonb),
  ('subscription_expiry', 'Subscription expiration reminder', 'Remind before expiry.', false, '{"daysBefore":3}'::jsonb),
  ('security_alert', 'Account security alert', 'Security alerts.', false, '{}'::jsonb)
on conflict (key) do nothing;

-- Platform controls (reuse platform_settings keys)
insert into public.platform_settings (key, value) values
  ('notifications_global_enabled', '{"enabled":true}'::jsonb),
  ('notifications_emergency_mode', '{"enabled":false,"title":"","body":""}'::jsonb),
  ('notifications_maintenance_mode', '{"enabled":false,"title":"","body":""}'::jsonb),
  ('notifications_pause_scheduled', '{"paused":false}'::jsonb),
  ('notifications_rate_limit', '{"perMinute":60}'::jsonb),
  ('notifications_retry_policy', '{"maxAttempts":3,"baseDelaySeconds":30}'::jsonb),
  ('notifications_defaults', '{"language":"en","priority":"normal","reminderHour":19,"reminderMinute":0}'::jsonb)
on conflict (key) do nothing;

-- RLS
alter table public.in_app_notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_automations enable row level security;

drop policy if exists "inapp_select_own" on public.in_app_notifications;
create policy "inapp_select_own" on public.in_app_notifications
  for select using (auth.uid() = user_id);
drop policy if exists "inapp_update_own" on public.in_app_notifications;
create policy "inapp_update_own" on public.in_app_notifications
  for update using (auth.uid() = user_id);

drop policy if exists "notifprefs_select_own" on public.notification_preferences;
create policy "notifprefs_select_own" on public.notification_preferences
  for select using (auth.uid() = user_id);
drop policy if exists "notifprefs_upsert_own" on public.notification_preferences;
create policy "notifprefs_upsert_own" on public.notification_preferences
  for insert with check (auth.uid() = user_id);
drop policy if exists "notifprefs_update_own" on public.notification_preferences;
create policy "notifprefs_update_own" on public.notification_preferences
  for update using (auth.uid() = user_id);

-- Auto-create preferences on new user
create or replace function public.handle_new_user_prefs()
returns trigger language plpgsql security definer as $$
begin
  insert into public.notification_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_prefs on auth.users;
create trigger on_auth_user_created_prefs
  after insert on auth.users
  for each row execute procedure public.handle_new_user_prefs();

-- Backfill prefs for existing users
insert into public.notification_preferences (user_id)
select id from public.profiles
on conflict (user_id) do nothing;