create table if not exists public.generation_credit_charges (
  quiz_id uuid primary key references public.quizzes(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.generation_credit_charges enable row level security;

insert into public.generation_credit_charges (quiz_id, user_id)
select id, user_id
from public.quizzes
where status = 'ready' and source_id is not null
on conflict (quiz_id) do nothing;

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
begin
  if not exists (
    select 1 from public.quizzes
    where id = p_quiz_id and user_id = p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'STUDY_SET_NOT_FOUND';
  end if;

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
  values (p_user_id, 10, 0, period_start_at, period_end_at)
  on conflict (user_id, period_start) do nothing;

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
