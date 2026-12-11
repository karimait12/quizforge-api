-- H-05: atomic OTP attempt claiming.
-- The route previously read `attempts`, compared it, then wrote attempts+1
-- in a separate statement, so parallel requests could all pass the check.
-- This function increments and checks in ONE conditional UPDATE (row-locked
-- by Postgres), so attempts can never exceed max_attempts under concurrency.
create or replace function public.claim_otp_attempt(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claimed boolean;
begin
  update public.email_otp_codes
    set attempts = attempts + 1,
        used = case when attempts + 1 >= max_attempts then true else used end
    where id = p_id
      and used = false
      and expires_at > now()
      and attempts < max_attempts
    returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

revoke all on function public.claim_otp_attempt(uuid) from public, anon, authenticated;
grant execute on function public.claim_otp_attempt(uuid) to service_role;
