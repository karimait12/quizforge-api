-- Automation system v2: more time/event automations, durable send ledger,
-- global daily cap, per-type cooldowns, timezone-aware candidate selection.
-- All new automations are seeded enabled=false (owner enables per automation).

-- 1) Per-user timezone (default Africa/Casablanca). The mobile app sends the
--    device timezone on push-token registration (see push-tokens API).
alter table public.profiles
  add column if not exists timezone text not null default 'Africa/Casablanca';

-- 2) Per-(user, automation) send ledger: last_sent_at drives both the
--    per-type cooldown and the global 1-push-per-day cap (evaluated against
--    the window start of the user's local day, computed by the caller).
create table if not exists public.automation_send_log (
  user_id uuid not null references public.profiles(id) on delete cascade,
  automation_key text not null,
  last_sent_at timestamptz not null default now(),
  primary key (user_id, automation_key)
);

alter table public.automation_send_log enable row level security;

create index if not exists idx_automation_send_log_user_last
  on public.automation_send_log(user_id, last_sent_at desc);

-- Backfill welcome sends already claimed by the 0018 ledger so the new
-- cooldown (365d for welcome) respects prior sends.
insert into public.automation_send_log (user_id, automation_key, last_sent_at)
select user_id, 'welcome', claimed_at
from public.automation_push_claims
on conflict (user_id, automation_key) do nothing;

-- 3) Deliveries may now belong to automations (no campaign).
alter table public.notification_deliveries
  alter column campaign_id drop not null;

-- 4) Indexes for candidate selection at scale.
create index if not exists idx_profiles_status_last_active
  on public.profiles(status, last_active_at);
create index if not exists idx_srs_cards_user_due
  on public.srs_cards(user_id, due_at);
create index if not exists idx_quiz_attempts_user_completed
  on public.quiz_attempts(user_id, completed_at desc);
create index if not exists idx_subscriptions_user_status_period
  on public.subscriptions(user_id, status, current_period_end);
create index if not exists idx_push_tokens_user
  on public.push_tokens(user_id);

-- 5) Atomic claim: advisory-locked per user, so concurrent process-due runs
--    (or simultaneous event triggers) can never double-send. Returns
--    'claimed' | 'cooldown' | 'daily_cap'.
create or replace function public.claim_automation_send(
  p_user_id uuid,
  p_key text,
  p_cooldown_seconds int,
  p_window_start timestamptz
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  key_last_sent timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select last_sent_at into key_last_sent
  from public.automation_send_log
  where user_id = p_user_id and automation_key = p_key
  for update;

  if key_last_sent is not null
     and key_last_sent >= clock_timestamp() - make_interval(secs => p_cooldown_seconds) then
    return 'cooldown';
  end if;

  if exists (
    select 1 from public.automation_send_log
    where user_id = p_user_id and last_sent_at >= p_window_start
  ) then
    return 'daily_cap';
  end if;

  insert into public.automation_send_log (user_id, automation_key, last_sent_at)
  values (p_user_id, p_key, clock_timestamp())
  on conflict (user_id, automation_key)
  do update set last_sent_at = excluded.last_sent_at;

  return 'claimed';
end;
$$;

create or replace function public.release_automation_send(p_user_id uuid, p_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  deleted boolean;
begin
  delete from public.automation_send_log
  where user_id = p_user_id and automation_key = p_key
  returning true into deleted;
  return coalesce(deleted, false);
end;
$$;

revoke all on function public.claim_automation_send(uuid, text, int, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_automation_send(uuid, text, int, timestamptz) to service_role;
revoke all on function public.release_automation_send(uuid, text) from public, anon, authenticated;
grant execute on function public.release_automation_send(uuid, text) to service_role;

-- 6) Candidate selection in SQL (no loading all users into memory).
--    Common guards: active profile, has a push token, and no automation
--    send yet today (user-local day). Per-key conditions follow.
create or replace function public.automation_candidates(p_key text, p_limit int default 100)
returns setof uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit int := greatest(coalesce(p_limit, 100), 1);
begin
  return query
  with base as (
    select p.id, p.timezone, p.last_active_at, p.created_at
    from public.profiles p
    where (p.status is null or p.status = 'active')
      and exists (select 1 from public.push_tokens t where t.user_id = p.id)
      and not exists (
        select 1 from public.automation_send_log l
        where l.user_id = p.id
          and l.last_sent_at >= (((now() at time zone coalesce(nullif(p.timezone, ''), 'Africa/Casablanca'))::date)::timestamp
                                 at time zone coalesce(nullif(p.timezone, ''), 'Africa/Casablanca'))
      )
  )
  select b.id from base b
  where case p_key
    when 'daily_study_reminder' then
      extract(hour from (now() at time zone b.timezone)) = 19
    when 'streak_protection' then
      exists (
        select 1 from public.user_stats u
        where u.user_id = b.id and u.streak >= 1
          and coalesce(b.last_active_at, u.updated_at)
              < ((now() at time zone b.timezone)::date)::timestamp at time zone b.timezone
      )
      and extract(hour from (now() at time zone b.timezone)) >= 18
    when 'inactivity_3d' then
      coalesce(b.last_active_at, (select u.updated_at from public.user_stats u where u.user_id = b.id))
        between now() - interval '4 days' and now() - interval '3 days'
      and extract(hour from (now() at time zone b.timezone)) = 19
    when 'inactivity_7d' then
      coalesce(b.last_active_at, (select u.updated_at from public.user_stats u where u.user_id = b.id))
        between now() - interval '8 days' and now() - interval '7 days'
      and extract(hour from (now() at time zone b.timezone)) = 19
    when 'srs_due_cards' then
      exists (
        select 1 from public.srs_cards c
        where c.user_id = b.id and c.due_at <= now()
      )
      and extract(hour from (now() at time zone b.timezone)) = 19
    when 'weekly_summary' then
      extract(dow from (now() at time zone b.timezone)) = 5
      and extract(hour from (now() at time zone b.timezone)) = 18
      and exists (
        select 1 from public.quiz_attempts a
        where a.user_id = b.id and a.completed_at >= now() - interval '7 days'
      )
    when 'trial_ending' then
      exists (
        select 1 from public.subscriptions s
        where s.user_id = b.id
          and s.plan = 'premium'
          and s.status = 'trialing'
          and s.current_period_end between now() + interval '1 day' and now() + interval '2 days'
      )
    else false
  end
  limit v_limit;
end;
$$;

revoke all on function public.automation_candidates(text, int) from public, anon, authenticated;
grant execute on function public.automation_candidates(text, int) to service_role;

-- 7) Seed the new automations (disabled by default; enable per automation).
insert into public.notification_automations (key, name, description, enabled, config) values
  ('daily_study_reminder', 'Daily study reminder', 'Evening reminder at 19:00 local time.', false, '{}'::jsonb),
  ('streak_protection', 'Streak protection', 'Evening reminder when a streak exists but no activity today.', false, '{}'::jsonb),
  ('inactivity_3d', 'Inactive 3 days', 'Re-engagement after 3 days without activity.', false, '{}'::jsonb),
  ('inactivity_7d', 'Inactive 7 days', 'Re-engagement after 7 days without activity.', false, '{}'::jsonb),
  ('srs_due_cards', 'SRS cards due', 'Reminder when spaced-repetition cards are due.', false, '{}'::jsonb),
  ('weekly_summary', 'Weekly summary', 'Friday evening: quizzes taken and average score this week.', false, '{}'::jsonb),
  ('trial_ending', 'Trial ending soon', 'Sent 1-2 days before a premium trial ends.', false, '{}'::jsonb),
  ('credits_low', 'Credits almost out', 'Sent when generation credits are nearly exhausted.', false, '{}'::jsonb),
  ('credits_renewed', 'Credits renewed', 'Sent on the first generation of a new monthly period.', false, '{}'::jsonb),
  ('generation_ready', 'Generation ready', 'Sent after a generation completes.', false, '{}'::jsonb)
on conflict (key) do nothing;
