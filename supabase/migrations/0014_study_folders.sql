-- 0014_study_folders.sql
-- Folders for organizing study sets (quizzes) + quiz title/folder updates.

create extension if not exists pgcrypto;

create table if not exists public.study_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint study_folders_name_len check (char_length(trim(name)) between 1 and 80)
);

create index if not exists idx_study_folders_user on public.study_folders(user_id, created_at desc);
create unique index if not exists idx_study_folders_user_name_ci on public.study_folders(user_id, lower(trim(name)));

alter table public.quizzes add column if not exists folder_id uuid references public.study_folders(id) on delete set null;
create index if not exists idx_quizzes_folder on public.quizzes(folder_id);

alter table public.study_folders enable row level security;

do $$ begin
  create policy "study_folders_select_own" on public.study_folders
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_folders_insert_own" on public.study_folders
    for insert with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_folders_update_own" on public.study_folders
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "study_folders_delete_own" on public.study_folders
    for delete using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

create or replace function public.touch_study_folders_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_study_folders_updated_at on public.study_folders;
create trigger trg_study_folders_updated_at
before update on public.study_folders
for each row execute procedure public.touch_study_folders_updated_at();
