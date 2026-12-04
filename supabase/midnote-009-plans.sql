-- Brought to u by MidManStudio
-- MidNote plans (Round G1: the freemium gating pass). Run this ONCE in the Supabase SQL editor (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- It is safe to run again: nothing is dropped, nothing is lost.
--
-- What it adds: one small table that says which plan an account is on. An account with NO row is on the free plan, so nobody
-- has to be added for the free plan to work, and the app treats anything it cannot read as free.
--
--   plan = 'free'     the default (a row is not needed)
--   plan = 'premium'  a paying account (no payment is set up yet: nothing creates these rows but you, by hand)
--   plan = 'owner'    the developer's own account: every premium feature, without paying
--
-- Row level security: a signed-in person can READ their own row, and nobody can write one from the app: there is no insert, update
-- or delete policy, so a phone can never give itself a plan. Rows are written here in the SQL editor (or by a server that holds the
-- service key), which is how an account becomes premium or owner.

create table if not exists public.midnote_plans (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free',
  note text,
  updated_at timestamptz not null default now(),
  constraint midnote_plans_plan check (plan in ('free', 'premium', 'owner')),
  constraint midnote_plans_note_size check (note is null or char_length(note) <= 200)
);

alter table public.midnote_plans enable row level security;

drop policy if exists midnote_plans_select on public.midnote_plans;
create policy midnote_plans_select on public.midnote_plans for select to authenticated using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------------------------------------------------------------
-- MAKE YOUR OWN ACCOUNT THE OWNER (no payment, every premium feature). Replace the email with the one you sign in to MidNote with,
-- remove the two leading dashes from the lines below, and run them (once the table above exists):
--
-- insert into public.midnote_plans (user_id, plan, note)
-- select id, 'owner', 'the developer' from auth.users where email = 'YOUR-EMAIL-HERE'
-- on conflict (user_id) do update set plan = 'owner', updated_at = now();
--
-- To see who is on which plan:   select u.email, p.plan, p.note from public.midnote_plans p join auth.users u on u.id = p.user_id;
-- To put an account back on free: delete from public.midnote_plans where user_id = (select id from auth.users where email = 'SOMEONE');
-- ------------------------------------------------------------------------------------------------------------------------
