-- QuizForge learning platform extensions
-- Adds analytics support, SRS, gamification, sharing, leaderboard, notifications, language prefs.

-- User language preference already in profiles.preferred_language; ensure default.
-- XP / levels / streaks
create table if not exists public.user_stats (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  xp int not null default 0,
  level int not null default 1,
  streak int not null default 0,
  longest_streak int not null default 0,
  last_active_day date,
  total_quizzes int not null default 0,
  total_questions int not null default 0,
  total_correct int not null default 0,
  total_time_seconds int not null default 0,
  updated_at timestamptz not null default now()
);

-- Achievements
create table if not exists public.user_achievements (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id text not null,
  label text not null,
  earned_at timestamptz not null default now(),
  unique (user_id, badge_id)
);
create index if not exists idx_achievements_user on public.user_achievements(user_id);

-- XP transactions (anti-farming audit)
create table if not exists public.xp_transactions (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount int not null,
  reason text not null,
  ref_id text,
  created_at timestamptz not null default now()
);
create index if not exists idx_xp_user on public.xp_transactions(user_id);
create unique index if not exists idx_xp_ref on public.xp_transactions(user_id, reason, ref_id) where ref_id is not null;

-- Spaced repetition cards
create table if not exists public.srs_cards (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  interval_days int not null default 0,
  repetitions int not null default 0,
  ease_factor real not null default 2.5,
  due_at timestamptz not null default now(),
  last_reviewed timestamptz,
  last_correct boolean,
  unique (user_id, question_id)
);
create index if not exists idx_srs_user_due on public.srs_cards(user_id, due_at);

-- Adaptive difficulty per subject/topic
create table if not exists public.subject_difficulty (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null,
  difficulty text not null check (difficulty in ('easy','medium','hard')) default 'medium',
  correct_streak int not null default 0,
  incorrect_streak int not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, subject)
);

-- Quiz sharing
create table if not exists public.shared_quizzes (
  id uuid primary key default uuid_generate_v4(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  share_token text not null unique,
  is_public boolean not null default false,
  allow_duplicate boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_shared_token on public.shared_quizzes(share_token);
create index if not exists idx_shared_quiz on public.shared_quizzes(quiz_id);

-- Leaderboard opt-out
alter table public.profiles add column if not exists leaderboard_opt_out boolean not null default false;
alter table public.profiles add column if not exists avatar_url text;

-- Notification preferences
create table if not exists public.notification_prefs (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default true,
  reminder_hour int not null default 19,
  reminder_minute int not null default 0,
  timezone text,
  daily_goal boolean not null default true,
  srs_reminders boolean not null default true,
  streak_reminders boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Learning reminders (scheduled)
create table if not exists public.learning_reminders (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  scheduled_at timestamptz not null,
  sent boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_reminders_user on public.learning_reminders(user_id, scheduled_at);

-- Image-based quiz sources
alter table public.quizzes add column if not exists source_image_path text;

-- RLS
alter table public.user_stats enable row level security;
alter table public.user_achievements enable row level security;
alter table public.xp_transactions enable row level security;
alter table public.srs_cards enable row level security;
alter table public.subject_difficulty enable row level security;
alter table public.shared_quizzes enable row level security;
alter table public.notification_prefs enable row level security;
alter table public.learning_reminders enable row level security;

-- policies
do $$ begin
  create policy "user_stats_own" on public.user_stats for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "achievements_own" on public.user_achievements for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "xp_own" on public.xp_transactions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "srs_own" on public.srs_cards for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "subjdiff_own" on public.subject_difficulty for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "shared_select" on public.shared_quizzes for select using (is_public = true or auth.uid() = owner_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "shared_owner_write" on public.shared_quizzes for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "notifprefs_own" on public.notification_prefs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "reminders_own" on public.learning_reminders for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- Auto-create user_stats and notification_prefs on profile creation
create or replace function public.handle_new_profile_stats()
returns trigger language plpgsql security definer as $$
begin
  insert into public.user_stats (user_id) values (new.id) on conflict do nothing;
  insert into public.notification_prefs (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists on_profile_created_stats on public.profiles;
create trigger on_profile_created_stats
  after insert on public.profiles
  for each row execute procedure public.handle_new_profile_stats();

-- Backfill for existing users
insert into public.user_stats (user_id) select id from public.profiles on conflict do nothing;
insert into public.notification_prefs (user_id) select id from public.profiles on conflict do nothing;