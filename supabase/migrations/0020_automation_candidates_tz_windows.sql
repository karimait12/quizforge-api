-- automation_candidates fixes (supersedes the function from 0019):
-- 1) streak_protection: require last activity YESTERDAY in the user's
--    timezone — [start of yesterday, start of today) local — so users with
--    a stale stored streak but no recent activity are not reminded.
-- 2) daily_study_reminder: exclude users already active today in their
--    timezone (last activity >= start of today local).
-- Hour windows and the daily-cap base filter are unchanged.
-- TS mirrors of these windows: lib/automations/timezone.ts
-- (isYesterdayInTimezone / wasActiveTodayInTimezone, unit-tested around
-- local midnight in Africa/Casablanca).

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
      -- Exclude users already active today (local): last activity at or
      -- after local midnight today disqualifies; no activity ever qualifies.
      and (
        coalesce(
          b.last_active_at,
          (select u.updated_at from public.user_stats u where u.user_id = b.id)
        ) is null
        or coalesce(
          b.last_active_at,
          (select u.updated_at from public.user_stats u where u.user_id = b.id)
        ) < ((now() at time zone b.timezone)::date)::timestamp at time zone b.timezone
      )
    when 'streak_protection' then
      exists (
        select 1 from public.user_stats u
        where u.user_id = b.id and u.streak >= 1
          -- Last activity was yesterday in the user's timezone:
          -- [start of yesterday, start of today) local.
          and coalesce(b.last_active_at, u.updated_at)
              >= (((now() at time zone b.timezone)::date - 1)::timestamp
                  at time zone b.timezone)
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
