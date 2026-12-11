-- AI Study Material Generation Flow
-- Adds processed source documents, per-method generated materials, podcast audio,
-- and relaxes the language constraint so study sets can be generated in any
-- supported language (not only Arabic/French/English).

-- ---------------------------------------------------------------------------
-- Processed sources
-- ---------------------------------------------------------------------------
create table if not exists public.study_set_sources (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text,
  source_kind text not null check (source_kind in ('file', 'image', 'text', 'url')),
  source_url text,
  file_names jsonb not null default '[]'::jsonb,
  storage_paths jsonb not null default '[]'::jsonb,
  detected_language text not null default 'en',
  word_count int not null default 0,
  analysis jsonb not null default '{}'::jsonb,
  extracted_text text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_study_sources_user
  on public.study_set_sources(user_id, created_at desc);

alter table public.study_set_sources enable row level security;

do $$ begin
  create policy "study_sources_select_own" on public.study_set_sources
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_sources_insert_own" on public.study_set_sources
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_sources_delete_own" on public.study_set_sources
    for delete using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Generated materials (one row per method per study set)
-- ---------------------------------------------------------------------------
create table if not exists public.study_set_materials (
  id uuid primary key default uuid_generate_v4(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  method text not null check (method in (
    'quiz',
    'flashcards',
    'notes',
    'podcast',
    'written_questions',
    'fill_in_the_blanks',
    'tutor',
    'live_tutor'
  )),
  language text not null default 'en',
  config jsonb not null default '{}'::jsonb,
  content jsonb not null default '{}'::jsonb,
  audio_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (quiz_id, method)
);

create index if not exists idx_study_materials_quiz
  on public.study_set_materials(quiz_id);

alter table public.study_set_materials enable row level security;

do $$ begin
  create policy "study_materials_select_own" on public.study_set_materials
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_materials_insert_own" on public.study_set_materials
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_materials_update_own" on public.study_set_materials
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_materials_delete_own" on public.study_set_materials
    for delete using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Link a study set back to its processed source and remember its language
-- ---------------------------------------------------------------------------
alter table public.quizzes add column if not exists source_id uuid
  references public.study_set_sources(id) on delete set null;
alter table public.quizzes add column if not exists study_language text;
alter table public.quizzes add column if not exists material_kinds jsonb not null default '[]'::jsonb;
alter table public.quizzes add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_quizzes_source on public.quizzes(source_id);

-- Relax the hard-coded ar/fr/en language constraint so multilingual study sets
-- (Spanish, German, Chinese, Japanese, Korean, ...) can be persisted.
do $$ begin
  alter table public.quizzes drop constraint if exists quizzes_source_language_check;
exception when undefined_object then null; end $$;

do $$ begin
  alter table public.quizzes
    add constraint quizzes_source_language_check
    check (source_language ~ '^[a-z]{2,8}$');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Podcast audio bucket
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('podcasts', 'podcasts', false)
on conflict (id) do nothing;

drop policy if exists "podcasts_select_own" on storage.objects;
drop policy if exists "podcasts_insert_own" on storage.objects;
drop policy if exists "podcasts_delete_own" on storage.objects;

create policy "podcasts_select_own" on storage.objects
  for select using (bucket_id = 'podcasts' and auth.role() = 'authenticated');

create policy "podcasts_insert_own" on storage.objects
  for insert with check (bucket_id = 'podcasts' and auth.role() = 'authenticated');

create policy "podcasts_delete_own" on storage.objects
  for delete using (bucket_id = 'podcasts' and auth.role() = 'authenticated');
