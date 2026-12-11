-- Welcome push: exactly-once delivery after first push-token registration.
--
-- 1) Enable the 'welcome' automation (seeded disabled in 0007) and drop the
--    never-implemented delayMinutes config (the delay was removed rather
--    than scheduled: welcome now fires synchronously on first token
--    registration, so no scheduled/cron item is needed).
update public.notification_automations
  set enabled = true,
      config = config - 'delayMinutes',
      updated_at = now()
  where key = 'welcome';

-- 2) Atomic claim ledger: one row per (user, automation) push send.
--    claim_automation_push() inserts on first use and returns false on
--    conflict, giving runAutomation('welcome') an at-most-once push guard
--    that is safe under concurrent token registrations.
create table if not exists public.automation_push_claims (
  user_id uuid not null references public.profiles(id) on delete cascade,
  automation_key text not null,
  claimed_at timestamptz not null default now(),
  primary key (user_id, automation_key)
);

alter table public.automation_push_claims enable row level security;

create or replace function public.claim_automation_push(p_user_id uuid, p_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claimed boolean;
begin
  insert into public.automation_push_claims (user_id, automation_key)
  values (p_user_id, p_key)
  on conflict (user_id, automation_key) do nothing
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_automation_push(p_user_id uuid, p_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  released boolean;
begin
  delete from public.automation_push_claims
  where user_id = p_user_id and automation_key = p_key
  returning true into released;
  return coalesce(released, false);
end;
$$;

revoke all on function public.claim_automation_push(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_automation_push(uuid, text) to service_role;
revoke all on function public.release_automation_push(uuid, text) from public, anon, authenticated;
grant execute on function public.release_automation_push(uuid, text) to service_role;
