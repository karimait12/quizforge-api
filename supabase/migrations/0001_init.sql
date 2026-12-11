-- QuizForge database schema
-- Run via Supabase CLI: supabase db push
-- or paste into Supabase SQL editor.

-- Extensions
create extension if not exists "uuid-ossp";

-- profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  preferred_language text check (preferred_language in ('ar','fr','en')) default 'en',
  avatar_url text,
  created_at timestamptz not null default now()
);

-- quizzes
create table if not exists public.quizzes (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  subject text,
  source_type text not null check (source_type in ('pdf','text')),
  source_file_path text,
  source_language text not null check (source_language in ('ar','fr','en')),
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  question_count int not null check (question_count between 1 and 50),
  status text not null check (status in ('draft','ready','failed')) default 'draft',
  created_at timestamptz not null default now()
);

-- questions
create table if not exists public.questions (
  id uuid primary key default uuid_generate_v4(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  question_text text not null,
  question_type text not null check (question_type in ('multiple_choice','true_false','short_answer')),
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null,
  explanation text not null,
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  source_reference text,
  position int not null,
  unique (quiz_id, position)
);

-- quiz_attempts
create table if not exists public.quiz_attempts (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  score int not null check (score between 0 and 100),
  total_questions int not null,
  correct_answers int not null,
  incorrect_answers int not null,
  duration_seconds int not null default 0,
  completed_at timestamptz not null default now()
);

-- attempt_answers
create table if not exists public.attempt_answers (
  id uuid primary key default uuid_generate_v4(),
  attempt_id uuid not null references public.quiz_attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  selected_answer text,
  is_correct boolean not null default false,
  unique (attempt_id, question_id)
);

-- subscriptions
create table if not exists public.subscriptions (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan text not null check (plan in ('free','premium')) default 'free',
  status text not null check (status in ('active','canceled','past_due','trialing')) default 'active',
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now()
);

-- usage_credits
create table if not exists public.usage_credits (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  monthly_limit int not null default 10,
  used_count int not null default 0,
  period_start timestamptz not null,
  period_end timestamptz not null,
  unique (user_id, period_start)
);

-- Indexes
create index if not exists idx_quizzes_user on public.quizzes(user_id);
create index if not exists idx_questions_quiz on public.questions(quiz_id);
create index if not exists idx_attempts_user on public.quiz_attempts(user_id);
create index if not exists idx_attempts_quiz on public.quiz_attempts(quiz_id);
create index if not exists idx_attempt_answers_attempt on public.attempt_answers(attempt_id);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name');
  insert into public.subscriptions (user_id, plan, status)
  values (new.id, 'free', 'active');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Row Level Security
alter table public.profiles enable row level security;
alter table public.quizzes enable row level security;
alter table public.questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.attempt_answers enable row level security;
alter table public.subscriptions enable row level security;
alter table public.usage_credits enable row level security;

-- profiles policies
drop policy if exists "profiles_select_own" on public.profiles;

drop policy if exists "profiles_select_own" on public.profiles;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;

drop policy if exists "profiles_update_own" on public.profiles;

create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);

-- quizzes policies
drop policy if exists "quizzes_select_own" on public.quizzes;

drop policy if exists "quizzes_select_own" on public.quizzes;

create policy "quizzes_select_own" on public.quizzes
  for select using (auth.uid() = user_id);
drop policy if exists "quizzes_insert_own" on public.quizzes;

drop policy if exists "quizzes_insert_own" on public.quizzes;

create policy "quizzes_insert_own" on public.quizzes
  for insert with check (auth.uid() = user_id);
drop policy if exists "quizzes_update_own" on public.quizzes;

drop policy if exists "quizzes_update_own" on public.quizzes;

create policy "quizzes_update_own" on public.quizzes
  for update using (auth.uid() = user_id);
drop policy if exists "quizzes_delete_own" on public.quizzes;

drop policy if exists "quizzes_delete_own" on public.quizzes;

create policy "quizzes_delete_own" on public.quizzes
  for delete using (auth.uid() = user_id);

-- questions policies (via quiz ownership)
drop policy if exists "questions_select_own" on public.questions;

drop policy if exists "questions_select_own" on public.questions;

create policy "questions_select_own" on public.questions
  for select using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.user_id = auth.uid()));
drop policy if exists "questions_insert_own" on public.questions;

drop policy if exists "questions_insert_own" on public.questions;

create policy "questions_insert_own" on public.questions
  for insert with check (exists (select 1 from public.quizzes q where q.id = quiz_id and q.user_id = auth.uid()));
drop policy if exists "questions_update_own" on public.questions;

drop policy if exists "questions_update_own" on public.questions;

create policy "questions_update_own" on public.questions
  for update using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.user_id = auth.uid()));
drop policy if exists "questions_delete_own" on public.questions;

drop policy if exists "questions_delete_own" on public.questions;

create policy "questions_delete_own" on public.questions
  for delete using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.user_id = auth.uid()));

-- attempts policies
drop policy if exists "attempts_select_own" on public.quiz_attempts;

drop policy if exists "attempts_select_own" on public.quiz_attempts;

create policy "attempts_select_own" on public.quiz_attempts
  for select using (auth.uid() = user_id);
drop policy if exists "attempts_insert_own" on public.quiz_attempts;

drop policy if exists "attempts_insert_own" on public.quiz_attempts;

create policy "attempts_insert_own" on public.quiz_attempts
  for insert with check (auth.uid() = user_id);

-- attempt_answers policies (via attempt ownership)
drop policy if exists "attempt_answers_select_own" on public.attempt_answers;

drop policy if exists "attempt_answers_select_own" on public.attempt_answers;

create policy "attempt_answers_select_own" on public.attempt_answers
  for select using (exists (select 1 from public.quiz_attempts a where a.id = attempt_id and a.user_id = auth.uid()));
drop policy if exists "attempt_answers_insert_own" on public.attempt_answers;

drop policy if exists "attempt_answers_insert_own" on public.attempt_answers;

create policy "attempt_answers_insert_own" on public.attempt_answers
  for insert with check (exists (select 1 from public.quiz_attempts a where a.id = attempt_id and a.user_id = auth.uid()));

-- subscriptions policies
drop policy if exists "subscriptions_select_own" on public.subscriptions;

drop policy if exists "subscriptions_select_own" on public.subscriptions;

create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id);

-- usage_credits policies
drop policy if exists "usage_select_own" on public.usage_credits;

drop policy if exists "usage_select_own" on public.usage_credits;

create policy "usage_select_own" on public.usage_credits
  for select using (auth.uid() = user_id);

-- Storage bucket for uploaded lessons
insert into storage.buckets (id, name, public)
values ('lessons', 'lessons', false)
on conflict (id) do nothing;

-- Storage policies: any authenticated user can upload/read/delete in the lessons bucket
drop policy if exists "lessons_upload_own" on storage.objects;
drop policy if exists "lessons_select_own" on storage.objects;
drop policy if exists "lessons_delete_own" on storage.objects;

create policy "lessons_upload_own" on storage.objects
  for insert with check (
    bucket_id = 'lessons' and auth.role() = 'authenticated'
  );

create policy "lessons_select_own" on storage.objects
  for select using (
    bucket_id = 'lessons' and auth.role() = 'authenticated'
  );

create policy "lessons_delete_own" on storage.objects
  for delete using (
    bucket_id = 'lessons' and auth.role() = 'authenticated'
  );
