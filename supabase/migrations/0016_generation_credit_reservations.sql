-- H-01/H-02: per-request generation credit reservations.
--
-- Previously credit was consumed AFTER generation, keyed by quiz_id, so
-- (a) exhausted users still burned full AI cost before being rejected and
-- (b) every regeneration for the same quiz was free forever.
--
-- New flow: reserve_generation_credit() atomically increments the monthly
-- counter and inserts a reservation row keyed by a unique per-request
-- charge_key BEFORE any paid AI call. finalize_generation_credit() binds
-- the reservation to the created quiz (and mirrors a legacy row into
-- generation_credit_charges for backward compatibility). On any failure
-- the caller invokes refund_generation_credit(), which decrements the
-- counter and marks the reservation refunded.
--
-- Backward compatible: existing generation_credit_charges rows, the legacy
-- consume_generation_credit() function, and usage_credits data are untouched.

create table if not exists public.generation_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  quiz_id uuid references public.quizzes(id) on delete set null,
  charge_key text not null unique,
  status text not null default 'reserved'
    check (status in ('reserved', 'finalized', 'refunded')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.generation_credit_reservations enable row level security;

create index if not exists idx_generation_credit_reservations_user_created
  on public.generation_credit_reservations(user_id, created_at desc);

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
begin
  if p_charge_key is null or btrim(p_charge_key) = '' then
    raise exception using errcode = 'P0001', message = 'CHARGE_KEY_REQUIRED';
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

create or replace function public.finalize_generation_credit(p_charge_id uuid, p_quiz_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  finalized boolean := false;
  charge_user_id uuid;
begin
  update public.generation_credit_reservations
    set status = 'finalized',
        quiz_id = coalesce(p_quiz_id, quiz_id),
        updated_at = now()
    where id = p_charge_id and status = 'reserved'
    returning true, user_id into finalized, charge_user_id;

  if finalized and p_quiz_id is not null then
    -- Mirror into the legacy per-quiz charges table (backward compatibility
    -- with existing reporting/RPC consumers). No-op if already charged.
    insert into public.generation_credit_charges (quiz_id, user_id)
    values (p_quiz_id, charge_user_id)
    on conflict (quiz_id) do nothing;
  end if;

  return finalized;
end;
$$;

create or replace function public.refund_generation_credit(p_charge_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  charge_user_id uuid;
  charge_period_start timestamptz;
begin
  update public.generation_credit_reservations
    set status = 'refunded', updated_at = now()
    where id = p_charge_id and status = 'reserved'
    returning user_id, period_start into charge_user_id, charge_period_start;

  if charge_user_id is null then
    return false;
  end if;

  update public.usage_credits
    set used_count = greatest(used_count - 1, 0)
    where user_id = charge_user_id and period_start = charge_period_start;

  return true;
end;
$$;

revoke all on function public.reserve_generation_credit(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_generation_credit(uuid, text) to service_role;
revoke all on function public.finalize_generation_credit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.finalize_generation_credit(uuid, uuid) to service_role;
revoke all on function public.refund_generation_credit(uuid) from public, anon, authenticated;
grant execute on function public.refund_generation_credit(uuid) to service_role;
