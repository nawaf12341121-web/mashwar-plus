-- Additive schema for captain subscription requests and admin operations.
-- This migration is prepared on feat/subscriptions-admin and is not applied to production yet.

create sequence if not exists public.captain_public_code_seq start with 1048;

alter table public.captains
  add column if not exists public_code text;

alter table public.captains
  alter column public_code set default (
    'MS-' || lpad(nextval('public.captain_public_code_seq')::text, 4, '0')
  );

update public.captains
set public_code = 'MS-' || lpad(nextval('public.captain_public_code_seq')::text, 4, '0')
where public_code is null;

create unique index if not exists captains_public_code_key
  on public.captains (public_code);

alter table public.subscriptions
  add column if not exists trial_expiry_notified_at timestamptz;

create table if not exists public.subscription_requests (
  id uuid primary key default gen_random_uuid(),
  captain_id uuid not null references public.captains(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'activated', 'cancelled')),
  requested_at timestamptz not null default now(),
  activated_at timestamptz,
  activated_by bigint,
  created_at timestamptz not null default now()
);

create unique index if not exists subscription_requests_one_pending_per_captain
  on public.subscription_requests (captain_id)
  where status = 'pending';

create index if not exists subscription_requests_status_requested_at_idx
  on public.subscription_requests (status, requested_at desc);

alter table public.subscription_requests enable row level security;
revoke all on public.subscription_requests from anon, authenticated;
grant all on public.subscription_requests to service_role;

grant usage, select on sequence public.captain_public_code_seq to service_role;
