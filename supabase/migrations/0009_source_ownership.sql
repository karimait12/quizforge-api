-- Keep source references and private uploads scoped to their owning user.

update storage.buckets
set file_size_limit = 10485760
where id = 'lessons';

alter table public.study_set_sources
  drop constraint if exists study_set_sources_source_kind_check;

alter table public.study_set_sources
  add constraint study_set_sources_source_kind_check
  check (source_kind in ('file', 'image', 'text', 'url', 'video'));

drop policy if exists "quizzes_insert_own" on public.quizzes;
create policy "quizzes_insert_own" on public.quizzes
  for insert with check (
    auth.uid() = user_id
    and (
      source_id is null
      or exists (
        select 1
        from public.study_set_sources s
        where s.id = source_id and s.user_id = auth.uid()
      )
    )
  );

drop policy if exists "quizzes_update_own" on public.quizzes;
create policy "quizzes_update_own" on public.quizzes
  for update using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      source_id is null
      or exists (
        select 1
        from public.study_set_sources s
        where s.id = source_id and s.user_id = auth.uid()
      )
    )
  );

drop policy if exists "study_materials_select_own" on public.study_set_materials;
drop policy if exists "study_materials_insert_own" on public.study_set_materials;
drop policy if exists "study_materials_update_own" on public.study_set_materials;
drop policy if exists "study_materials_delete_own" on public.study_set_materials;

create policy "study_materials_select_own" on public.study_set_materials
  for select using (
    auth.uid() = user_id
    and exists (
      select 1 from public.quizzes q
      where q.id = quiz_id and q.user_id = auth.uid()
    )
  );

create policy "study_materials_insert_own" on public.study_set_materials
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.quizzes q
      where q.id = quiz_id and q.user_id = auth.uid()
    )
  );

create policy "study_materials_update_own" on public.study_set_materials
  for update using (
    auth.uid() = user_id
    and exists (
      select 1 from public.quizzes q
      where q.id = quiz_id and q.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.quizzes q
      where q.id = quiz_id and q.user_id = auth.uid()
    )
  );

create policy "study_materials_delete_own" on public.study_set_materials
  for delete using (
    auth.uid() = user_id
    and exists (
      select 1 from public.quizzes q
      where q.id = quiz_id and q.user_id = auth.uid()
    )
  );

drop policy if exists "lessons_upload_own" on storage.objects;
drop policy if exists "lessons_select_own" on storage.objects;
drop policy if exists "lessons_delete_own" on storage.objects;

create policy "lessons_upload_own" on storage.objects
  for insert with check (
    bucket_id = 'lessons' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "lessons_select_own" on storage.objects
  for select using (
    bucket_id = 'lessons' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "lessons_delete_own" on storage.objects
  for delete using (
    bucket_id = 'lessons' and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "podcasts_select_own" on storage.objects;
drop policy if exists "podcasts_insert_own" on storage.objects;
drop policy if exists "podcasts_delete_own" on storage.objects;

create policy "podcasts_select_own" on storage.objects
  for select using (
    bucket_id = 'podcasts' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "podcasts_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'podcasts' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "podcasts_delete_own" on storage.objects
  for delete using (
    bucket_id = 'podcasts' and (storage.foldername(name))[1] = auth.uid()::text
  );
