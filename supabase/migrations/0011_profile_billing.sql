-- Profile fields, transparent billing configuration and purchase audit trail.
-- Run with: supabase db push (or paste into the Supabase SQL editor).

-- Profile changes -----------------------------------------------------------
alter table public.profiles
  add column if not exists role text not null default 'student'
    check (role in ('student', 'parent', 'teacher', 'other'));

-- Billing terms are server configuration: the app never invents a price,
-- renewal rule or cancellation policy. Admins can edit this value from the
-- admin settings screen and every client reads the same source of truth.
insert into public.platform_settings (key, value)
values
  (
    'billing_terms',
    '{
      "productId": "quizforge_pro_monthly",
      "price": "4.99",
      "priceValue": 4.99,
      "currency": "USD",
      "period": "month",
      "periodLabel": "per month",
      "trialDays": 0,
      "freeCredits": 10,
      "proCredits": 100,
      "freeMaxQuestions": 5,
      "premiumMaxQuestions": 20,
      "freeFeatures": [
        "10 AI credits each month",
        "Quizzes up to 5 questions",
        "Flashcards, notes and podcast basics",
        "All existing Study Sets stay available"
      ],
      "proFeatures": [
        "100 AI credits each month",
        "Quizzes up to 20 questions",
        "Every study material format",
        "Priority AI generation",
        "All existing Study Sets stay available"
      ],
      "renewal": "Pro renews automatically each month until you cancel. You can cancel at any time in your device app store settings.",
      "cancellation": "Cancel in App Store or Google Play subscription settings. Access continues until the end of the current billing period.",
      "refund": "Refunds are handled by Apple or Google under their store policies. Contact support@quizforge.app for help.",
      "termsUrl": "https://quizforge.app/terms",
      "privacyUrl": "https://quizforge.app/privacy",
      "supportEmail": "support@quizforge.app"
    }'::jsonb
  )
on conflict (key) do nothing;

-- Public avatar storage. Files live under <user-id>/ so each user can only
-- manage their own image, while every device can display the chosen URL.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_select_public" on storage.objects;
create policy "avatars_select_public" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update using (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Purchase verification audit -----------------------------------------------
-- Only the server (service role) may write here. Clients can read their own
-- records but cannot insert, edit or delete a verification.
create table if not exists public.purchase_verifications (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'revenuecat',
  product_id text,
  transaction_id text,
  entitlement text,
  verified boolean not null default false,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_purchase_verifications_user
  on public.purchase_verifications(user_id, created_at desc);

alter table public.purchase_verifications enable row level security;

do $$ begin
  create policy "purchase_verifications_select_own" on public.purchase_verifications
    for select using (auth.uid() = user_id);
exception when duplicate_object then null; end $$;

-- One subscription row per user lets the server safely upsert after a
-- verified purchase without duplicating entitlement rows. Keep the newest
-- row if a legacy database already contains duplicates.
delete from public.subscriptions a
using public.subscriptions b
where a.user_id = b.user_id
  and (
    a.created_at < b.created_at
    or (a.created_at = b.created_at and a.id::text < b.id::text)
  );

create unique index if not exists idx_subscriptions_user_unique
  on public.subscriptions(user_id);

-- Note: public.subscriptions intentionally has only a SELECT policy. Plan
-- changes are written exclusively by the backend after verifying a purchase.
