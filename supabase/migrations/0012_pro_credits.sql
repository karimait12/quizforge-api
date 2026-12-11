-- Premium accounts must actually receive the Pro monthly allowance. The
-- credit-consuming RPC previously hardcoded 10 for everyone, so a Pro user
-- still hit the Free limit even though their subscription row said premium.

-- Backfill current periods for active Pro subscriptions.
update public.usage_credits u
set monthly_limit = 100
from public.subscriptions s
where s.user_id = u.user_id
  and s.plan = 'premium'
  and s.status in ('active', 'trialing')
  and u.monthly_limit < 100;

create or replace function public.consume_generation_credit(p_user_id uuid, p_quiz_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  period_start_at timestamptz := date_trunc('month', now());
  period_end_at timestamptz := date_trunc('month', now()) + interval '1 month';
  consumed_id uuid;
  new_charge_id uuid;
  allowance int;
begin
  if not exists (
    select 1 from public.quizzes
    where id = p_quiz_id and user_id = p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'STUDY_SET_NOT_FOUND';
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

  insert into public.generation_credit_charges (quiz_id, user_id)
  values (p_quiz_id, p_user_id)
  on conflict (quiz_id) do nothing
  returning quiz_id into new_charge_id;

  if new_charge_id is null then
    return;
  end if;

  insert into public.usage_credits (
    user_id,
    monthly_limit,
    used_count,
    period_start,
    period_end
  )
  values (p_user_id, allowance, 0, period_start_at, period_end_at)
  on conflict (user_id, period_start) do nothing;

  -- Keep an existing row's allowance in sync with the current plan.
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
    raise exception using errcode = 'P0001', message = 'USAGE_LIMIT_REACHED';
  end if;
end;
$$;

revoke all on function public.consume_generation_credit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_generation_credit(uuid, uuid) to service_role;
