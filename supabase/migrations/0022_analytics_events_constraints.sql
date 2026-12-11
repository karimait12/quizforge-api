-- 0022_analytics_events_constraints.sql
-- Heal the analytics tables so the client's idempotent upsert
--   upsert(..., { onConflict: 'user_id,client_event_id' })
-- resolves on every PostgREST/Postgres version.
--
-- Why: migration 0013 created PARTIAL unique indexes
--   (user_id, client_event_id) WHERE client_event_id IS NOT NULL
-- Some PostgREST/Postgres combinations do not infer a partial index for
-- ON CONFLICT, which surfaces to the app as:
--   HTTP 400  {"code":"42P10","message":"there is no unique or exclusion
--              constraint matching the ON CONFLICT specification"}
--
-- This migration is additive and idempotent. The only row deletions are
-- exact duplicate analytics events (same user_id + client_event_id), which
-- are re-insertable by the client anyway.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Heal columns that older installs may be missing.
-- ---------------------------------------------------------------------------
alter table if exists public.onboarding_events add column if not exists event_name text;
alter table if exists public.onboarding_events add column if not exists step_name text;
alter table if exists public.onboarding_events add column if not exists event_properties jsonb not null default '{}'::jsonb;
alter table if exists public.onboarding_events add column if not exists session_id text;
alter table if exists public.onboarding_events add column if not exists platform text;
alter table if exists public.onboarding_events add column if not exists client_event_id text;

alter table if exists public.user_events add column if not exists event_name text;
alter table if exists public.user_events add column if not exists event_properties jsonb not null default '{}'::jsonb;
alter table if exists public.user_events add column if not exists session_id text;
alter table if exists public.user_events add column if not exists platform text;
alter table if exists public.user_events add column if not exists client_event_id text;

-- ---------------------------------------------------------------------------
-- 2. Remove exact duplicate events (keep the newest per user_id + event id).
-- ---------------------------------------------------------------------------
delete from public.onboarding_events a
using public.onboarding_events b
where a.user_id = b.user_id
  and a.client_event_id = b.client_event_id
  and a.client_event_id is not null
  and (a.created_at, a.id) < (b.created_at, b.id);

delete from public.user_events a
using public.user_events b
where a.user_id = b.user_id
  and a.client_event_id = b.client_event_id
  and a.client_event_id is not null
  and (a.created_at, a.id) < (b.created_at, b.id);

-- ---------------------------------------------------------------------------
-- 3. Replace the partial unique indexes with plain unique constraints.
--    NULL client_event_id values remain allowed (Postgres treats NULLs as
--    distinct), so legacy events without an id keep working.
-- ---------------------------------------------------------------------------
drop index if exists public.idx_onboarding_events_client_event;
drop index if exists public.idx_user_events_client_event;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'onboarding_events_user_client_event_key'
      and conrelid = 'public.onboarding_events'::regclass
  ) then
    alter table public.onboarding_events
      add constraint onboarding_events_user_client_event_key
      unique (user_id, client_event_id);
  end if;
end $$;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'user_events_user_client_event_key'
      and conrelid = 'public.user_events'::regclass
  ) then
    alter table public.user_events
      add constraint user_events_user_client_event_key
      unique (user_id, client_event_id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. RLS: authenticated users may insert/select/update only their own rows.
--    (Guarded so this migration can be re-run safely.)
-- ---------------------------------------------------------------------------
alter table public.onboarding_events enable row level security;
alter table public.user_events enable row level security;

do $$ begin
  create policy "onboarding_events_select_own" on public.onboarding_events
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "onboarding_events_insert_own" on public.onboarding_events
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "onboarding_events_update_own" on public.onboarding_events
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_events_select_own" on public.user_events
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_events_insert_own" on public.user_events
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_events_update_own" on public.user_events
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 5. Table grants (Supabase usually has these already; explicit is safer).
-- ---------------------------------------------------------------------------
grant select, insert, update on public.onboarding_events to authenticated;
grant select, insert, update on public.user_events to authenticated;
