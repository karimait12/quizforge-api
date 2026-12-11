-- Scalability: missing hot-path indexes, SQL-side leaderboard aggregation,
-- and a per-user AI concurrency cap inside reserve_generation_credit.
-- Backward compatible: no data changes; functions replaced in place.

-- Indexes for hot paths (list ordering, per-question analytics joins).
create index if not exists idx_attempt_answers_question
  on public.attempt_answers(question_id);
create index if not exists idx_quizzes_user_created
  on public.quizzes(user_id, created_at desc);
create index if not exists idx_questions_quiz_position
  on public.questions(quiz_id, position);
create index if not exists idx_study_sources_user_created
  on public.study_set_sources(user_id, created_at desc);

-- Leaderboard aggregation in SQL (was: load every quiz_attempts row into
-- the route and aggregate in memory). Same ordering as the previous
-- implementation: xp desc, then average score desc.
create or replace function public.leaderboard_page(
  p_since timestamptz default null,
  p_offset int default 0,
  p_limit int default 20
)
returns table (
  user_id uuid,
  total_score bigint,
  attempts bigint,
  avg_score double precision,
  xp int,
  level int,
  total_count bigint
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    a.user_id,
    sum(a.score)::bigint,
    count(*)::bigint,
    avg(a.score)::double precision,
    coalesce(us.xp, 0),
    coalesce(us.level, 1),
    count(*) over()
  from public.quiz_attempts a
  join public.profiles p on p.id = a.user_id
  left join public.user_stats us on us.user_id = a.user_id
  where coalesce(p.leaderboard_opt_out, false) = false
    and (p_since is null or a.completed_at >= p_since)
  group by a.user_id, us.xp, us.level
  order by coalesce(us.xp, 0) desc, avg(a.score) desc, a.user_id
  offset greatest(coalesce(p_offset, 0), 0)
  limit greatest(coalesce(p_limit, 1), 1);
$$;

revoke all on function public.leaderboard_page(timestamptz, int, int) from public, anon, authenticated;
grant execute on function public.leaderboard_page(timestamptz, int, int) to service_role;

-- Per-user AI concurrency cap: at most 3 reservations still in 'reserved'
-- state from the last 90 seconds. Checked inside the same transaction as
-- the credit increment, so concurrent requests cannot overshoot it.
-- (Tutor/solve are rate-limited per hour but do not reserve credits; they
-- are not covered by this cap — see SCALABILITY_AUDIT.md roadmap.)
create or replace function public.reserve_generation_credit(p_user_id uuid, p_charge_key text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  period_start_at timestamptz := date_trunc('month', now());
  period_end_at timestamptz := date_trunc('month', now()) + interval '1 month';
  consumed_id uuid;
  charge_id uuid;
  allowance int;
  active_reservations int;
begin
  if p_charge_key is null or btrim(p_charge_key) = '' then
    raise exception using errcode = 'P0001', message = 'CHARGE_KEY_REQUIRED';
  end if;

  select count(*) into active_reservations
  from public.generation_credit_reservations
  where user_id = p_user_id
    and status = 'reserved'
    and created_at >= clock_timestamp() - interval '90 seconds';

  if active_reservations >= 3 then
    raise exception using errcode = 'P0001', message = 'CONCURRENCY_LIMIT_REACHED';
  end if;

  -- Idempotent retry with the same key returns the existing reservation.
  insert into public.generation_credit_reservations
    (user_id, charge_key, status, period_start, period_end)
  values (p_user_id, p_charge_key, 'reserved', period_start_at, period_end_at)
  on conflict (charge_key) do nothing
  returning id into charge_id;

  if charge_id is null then
    select id into charge_id
    from public.generation_credit_reservations
    where charge_key = p_charge_key;
    return charge_id;
  end if;

  select case
    when exists (
      select 1 from public.subscriptions
      where user_id = p_user_id
        and plan = 'premium'
        and status in ('active', 'trialing')
    ) then 100
    else 10
  end into allowance;

  insert into public.usage_credits (
    user_id, monthly_limit, used_count, period_start, period_end
  )
  values (p_user_id, allowance, 0, period_start_at, period_end_at)
  on conflict (user_id, period_start) do nothing;

  update public.usage_credits
  set monthly_limit = allowance
  where user_id = p_user_id and period_start = period_start_at;

  update public.usage_credits
  set used_count = used_count + 1
  where user_id = p_user_id
    and period_start = period_start_at
    and period_end > now()
    and used_count < monthly_limit
  returning id into consumed_id;

  if consumed_id is null then
    -- Rolls back the reservation insert above (same transaction).
    raise exception using errcode = 'P0001', message = 'USAGE_LIMIT_REACHED';
  end if;

  return charge_id;
end;
$$;

revoke all on function public.reserve_generation_credit(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_generation_credit(uuid, text) to service_role;
