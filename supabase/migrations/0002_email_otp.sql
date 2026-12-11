-- Email OTP verification codes
create table if not exists public.email_otp_codes (
  id uuid primary key default uuid_generate_v4(),
  email text not null,
  code_hash text not null,
  purpose text not null default 'signup',
  expires_at timestamptz not null,
  attempts int not null default 0,
  max_attempts int not null default 5,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_email_otp_email on public.email_otp_codes(email);
create index if not exists idx_email_otp_created on public.email_otp_codes(created_at);

-- RLS: only service role accesses this table
alter table public.email_otp_codes enable row level security;