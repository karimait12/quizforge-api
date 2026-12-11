-- 0013_user_analytics.sql
-- User acquisition + onboarding/product analytics.
-- Safe to run multiple times (IF NOT EXISTS / guarded policies).

create extension if not exists pgcrypto;

-- Canonical per-user acquisition/profile analytics record (first-touch).
create table if not exists public.user_analytics (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  acquisition_source text not null default 'unknown',
  acquisition_details jsonb not null default '{}'::jsonb,
  platform text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  onboarding_started_at timestamptz,
  onboarding_completed_at timestamptz,
  onboarding_last_step text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_analytics_acquisition_source_check check (
    acquisition_source in (
      'instagram','tiktok','facebook','youtube','google_search',
      'friend_family','teacher_school','x_twitter','website','referral',
      'app_store','other','unknown'
    )
  )
);

create index if not exists idx_user_analytics_source on public.user_analytics(acquisition_source);
create index if not exists idx_user_analytics_first_seen on public.user_analytics(first_seen_at desc);
create index if not exists idx_user_analytics_last_seen on public.user_analytics(last_seen_at desc);
create index if not exists idx_user_analytics_onboarding_completed on public.user_analytics(onboarding_completed_at);

-- Onboarding step/event log (append-only).
create table if not exists public.onboarding_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_name text not null,
  step_name text,
  event_properties jsonb not null default '{}'::jsonb,
  session_id text,
  platform text,
  created_at timestamptz not null default now()
);

create index if not exists idx_onboarding_events_user_created on public.onboarding_events(user_id, created_at desc);
create index if not exists idx_onboarding_events_name_created on public.onboarding_events(event_name, created_at desc);
create index if not exists idx_onboarding_events_step on public.onboarding_events(step_name);

-- General product events (append-only).
create table if not exists public.user_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_name text not null,
  event_properties jsonb not null default '{}'::jsonb,
  session_id text,
  platform text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_events_user_created on public.user_events(user_id, created_at desc);
create index if not exists idx_user_events_name_created on public.user_events(event_name, created_at desc);
create index if not exists idx_user_events_session on public.user_events(session_id);

-- Dedup guard for idempotent client retries (optional client_event_id).
alter table public.onboarding_events add column if not exists client_event_id text;
alter table public.user_events add column if not exists client_event_id text;
create unique index if not exists idx_onboarding_events_client_event
  on public.onboarding_events(user_id, client_event_id) where client_event_id is not null;
create unique index if not exists idx_user_events_client_event
  on public.user_events(user_id, client_event_id) where client_event_id is not null;

-- Keep updated_at fresh.
create or replace function public.touch_user_analytics_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_analytics_updated_at on public.user_analytics;
create trigger trg_user_analytics_updated_at
before update on public.user_analytics
for each row execute procedure public.touch_user_analytics_updated_at();

-- RLS: users can insert/select their own rows; no client updates/deletes needed.
alter table public.user_analytics enable row level security;
alter table public.onboarding_events enable row level security;
alter table public.user_events enable row level security;

do $$ begin
  create policy "user_analytics_select_own" on public.user_analytics
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_analytics_insert_own" on public.user_analytics
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_analytics_update_own" on public.user_analytics
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "onboarding_events_select_own" on public.onboarding_events
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "onboarding_events_insert_own" on public.onboarding_events
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_events_select_own" on public.user_events
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "user_events_insert_own" on public.user_events
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- Admin read access via service role only (backend uses supabaseAdmin). No anon/admin client policies.

-- Auto-create analytics row on profile creation.
create or replace function public.handle_new_profile_analytics()
returns trigger language plpgsql security definer as $$
begin
  insert into public.user_analytics (user_id, acquisition_source)
  values (new.id, 'unknown')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_profile_created_analytics on public.profiles;
create trigger on_profile_created_analytics
after insert on public.profiles
for each row execute procedure public.handle_new_profile_analytics();

-- Backfill existing users.
insert into public.user_analytics (user_id, acquisition_source)
select id, 'unknown' from public.profiles
on conflict (user_id) do nothing;

-- First-touch acquisition capture. Never overwrites an existing non-unknown source.
create or replace function public.capture_user_acquisition(
  p_user_id uuid,
  p_source text,
  p_details jsonb default '{}'::jsonb,
  p_platform text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text;
begin
  if auth.uid() is distinct from p_user_id then
    raise exception 'not authorized';
  end if;

  v_source := lower(coalesce(nullif(trim(p_source), ''), 'unknown'));
  if v_source not in (
    'instagram','tiktok','facebook','youtube','google_search',
    'friend_family','teacher_school','x_twitter','website','referral',
    'app_store','other','unknown'
  ) then
    v_source := 'unknown';
  end if;

  insert into public.user_analytics (
    user_id, acquisition_source, acquisition_details, platform, first_seen_at, last_seen_at
  ) values (
    p_user_id, v_source, coalesce(p_details, '{}'::jsonb), p_platform, now(), now()
  )
  on conflict (user_id) do update
  set
    acquisition_source = case
      when public.user_analytics.acquisition_source is null
        or public.user_analytics.acquisition_source = 'unknown'
      then excluded.acquisition_source
      else public.user_analytics.acquisition_source
    end,
    acquisition_details = case
      when public.user_analytics.acquisition_source is null
        or public.user_analytics.acquisition_source = 'unknown'
      then coalesce(public.user_analytics.acquisition_details, '{}'::jsonb) || coalesce(excluded.acquisition_details, '{}'::jsonb)
      else public.user_analytics.acquisition_details
    end,
    platform = coalesce(public.user_analytics.platform, excluded.platform),
    last_seen_at = now(),
    updated_at = now();
end;
$$;

grant execute on function public.capture_user_acquisition(uuid, text, jsonb, text) to authenticated;
