-- H-03/H-04: durable per-user rate limiting for paid AI endpoints.
--
-- Serverless instances do not share memory, so an in-process counter would
-- reset per cold start/instance. This table plus a single atomic upsert RPC
-- gives one shared, durable counter in Postgres (already the system of
-- record). RLS is enabled with no policies: only service_role (which
-- bypasses RLS) can read/write via the function below.

create table if not exists public.api_rate_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (user_id, bucket, window_start)
);

alter table public.api_rate_limits enable row level security;

create or replace function public.hit_rate_limit(
  p_user_id uuid,
  p_bucket text,
  p_limit int,
  p_window_seconds int default 3600
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  window_start_at timestamptz;
  new_hits int;
begin
  if p_limit <= 0 or p_window_seconds <= 0 then
    return false;
  end if;

  window_start_at := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.api_rate_limits (user_id, bucket, window_start, hits)
  values (p_user_id, p_bucket, window_start_at, 1)
  on conflict (user_id, bucket, window_start) do update
    set hits = public.api_rate_limits.hits + 1
    where public.api_rate_limits.hits < p_limit
  returning hits into new_hits;

  -- No row returned when the conflict update was skipped (limit reached).
  return new_hits is not null;
end;
$$;

revoke all on function public.hit_rate_limit(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(uuid, text, int, int) to service_role;
