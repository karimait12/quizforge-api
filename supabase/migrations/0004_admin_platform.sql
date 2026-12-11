-- QuizForge admin platform extensions
-- Run with: supabase db push (or paste into Supabase SQL editor)

create extension if not exists "pgcrypto";

alter table public.profiles
  add column if not exists status text not null default 'active'
    check (status in ('active', 'suspended', 'deleted')),
  add column if not exists suspended_at timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists last_active_at timestamptz,
  add column if not exists email_verified boolean not null default false;

alter table public.quizzes
  add column if not exists featured boolean not null default false,
  add column if not exists hidden boolean not null default false,
  add column if not exists moderation_status text not null default 'approved'
    check (moderation_status in ('approved', 'pending', 'rejected')),
  add column if not exists moderated_by uuid,
  add column if not exists moderated_at timestamptz;

create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  full_name text,
  role text not null default 'admin'
    check (role in ('super_admin', 'admin', 'support', 'content_manager', 'analyst')),
  permissions jsonb not null default '[]'::jsonb,
  status text not null default 'active'
    check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid references public.admin_users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  admin_user_id uuid references public.admin_users(id) on delete set null,
  note text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  notification_type text not null default 'push'
    check (notification_type in ('push', 'in_app', 'email')),
  icon_url text,
  deep_link text,
  audience jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  recurrence text,
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  stats jsonb not null default '{}'::jsonb
);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.notification_campaigns(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'opened', 'clicked')),
  provider_message_id text,
  error text,
  sent_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null unique,
  platform text not null default 'unknown',
  provider text not null default 'expo',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.feature_flags (
  key text primary key,
  name text not null,
  description text,
  enabled boolean not null default false,
  rollout_percentage integer not null default 100 check (rollout_percentage between 0 and 100),
  user_overrides jsonb not null default '{}'::jsonb,
  environment text not null default 'production',
  updated_by uuid references public.admin_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references public.admin_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  subject text not null,
  message text not null,
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'resolved', 'closed')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  assigned_admin_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender_type text not null check (sender_type in ('user', 'admin', 'system')),
  sender_id text,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.user_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  feedback_type text not null default 'feedback',
  message text not null,
  status text not null default 'new'
    check (status in ('new', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);

create table if not exists public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  provider text not null,
  model text not null,
  request_type text not null,
  tokens_input integer not null default 0,
  tokens_output integer not null default 0,
  estimated_cost_usd numeric(12, 6) not null default 0,
  latency_ms integer not null default 0,
  status text not null default 'success',
  error text,
  created_at timestamptz not null default now()
);

create table if not exists public.gamification_config (
  id uuid primary key default gen_random_uuid(),
  xp_rules jsonb not null default '{}'::jsonb,
  levels jsonb not null default '[]'::jsonb,
  achievements jsonb not null default '[]'::jsonb,
  updated_by uuid references public.admin_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_created on public.admin_audit_logs(created_at desc);
create index if not exists idx_admin_audit_admin on public.admin_audit_logs(admin_user_id);
create index if not exists idx_campaigns_status on public.notification_campaigns(status, scheduled_at);
create index if not exists idx_deliveries_campaign on public.notification_deliveries(campaign_id);
create index if not exists idx_deliveries_user on public.notification_deliveries(user_id);
create index if not exists idx_push_tokens_user on public.push_tokens(user_id);
create index if not exists idx_support_status on public.support_tickets(status, priority);
create index if not exists idx_ai_usage_created on public.ai_usage_logs(created_at desc);
create index if not exists idx_ai_usage_user on public.ai_usage_logs(user_id);
create index if not exists idx_profiles_status on public.profiles(status);

alter table public.admin_users enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.admin_notes enable row level security;
alter table public.notification_campaigns enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.push_tokens enable row level security;
alter table public.feature_flags enable row level security;
alter table public.platform_settings enable row level security;
alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
alter table public.user_feedback enable row level security;
alter table public.ai_usage_logs enable row level security;
alter table public.gamification_config enable row level security;

insert into public.feature_flags (key, name, description, enabled, rollout_percentage)
values
  ('ai_quiz_generation', 'AI Quiz Generation', 'Generate quizzes from text or PDFs.', true, 100),
  ('voice_answers', 'Voice Answers', 'Answer quiz questions by voice.', true, 100),
  ('image_questions', 'Image Questions', 'Generate quizzes from images.', true, 100),
  ('pdf_exports', 'PDF Exports', 'Export quizzes and results as PDF.', true, 100),
  ('leaderboards', 'Leaderboards', 'Public ranking and XP leaderboards.', true, 100),
  ('gamification', 'Gamification', 'XP, levels, badges, and streaks.', true, 100),
  ('premium_features', 'Premium Features', 'Premium-only capabilities.', true, 100)
on conflict (key) do nothing;

insert into public.platform_settings (key, value)
values
  ('app_name', '{"value":"QuizForge"}'::jsonb),
  ('default_language', '{"value":"en"}'::jsonb),
  ('maintenance_mode', '{"enabled":false}'::jsonb),
  ('notification_defaults', '{"reminderHour":19,"reminderMinute":0}'::jsonb)
on conflict (key) do nothing;

insert into public.gamification_config (xp_rules, levels, achievements)
select
  '{"quizCompletion":10,"perfectScore":25,"dailyStreak":5}'::jsonb,
  '[{"level":1,"xp":0},{"level":2,"xp":100},{"level":3,"xp":200}]'::jsonb,
  '[{"id":"first_quiz","label":"First Quiz"},{"id":"perfect_score","label":"Perfect Score"}]'::jsonb
where not exists (select 1 from public.gamification_config);