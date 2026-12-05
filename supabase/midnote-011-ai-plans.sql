-- Brought to u by MidManStudio
-- MidNote 011: plan-aware AI allowance (Round G3). Run this ONCE in the Supabase SQL editor, AFTER midnote-009-plans.sql
-- (and 010). It is safe to run again: nothing is dropped, nothing is lost.
--
-- WHAT IT DOES. The AI keeps working exactly as it does today (same credits, same daily cap, same shared daily pool, same Worker),
-- except that two PER-PERSON numbers now depend on the plan in midnote_plans:
--
--     the daily cap       settings.user_daily_cap  x  the plan's multiplier
--     the monthly floor   settings.monthly_floor   x  the plan's multiplier
--
--     plan      multiplier
--     free      1   (a free account, or one with no plan row, gets exactly today's numbers)
--     premium   3
--     owner     3
--
-- NOT scaled, on purpose: the signup grant, the per-minute and in-flight limits, and above all the SHARED DAILY POOL
-- (midnote_ai_providers.daily_cap). Premium people can spend more each, but the whole app still cannot spend more than the pool
-- allows in a day, so the free Cloudflare/Groq budget is never exceeded. (One consequence: heavy premium use can use up the shared
-- pool earlier in the day for everybody. That is the price of a hard ceiling.)
--
-- UPGRADES. When an account moves to a bigger multiplier (free -> premium), its balance is raised to the new monthly floor on its
-- next AI request or refresh instead of waiting up to 30 days. That only ever RAISES a balance, and only once per 30-day cycle
-- (switching free -> premium -> free -> premium inside one cycle is not topped up again). Going back to free never removes credits:
-- the account keeps what it has and tops up to the free floor from its next monthly top-up.
--
-- WHAT IT CHANGES in the database:
--   * a new small table  midnote_ai_plan_limits  (plan, multiplier). Nobody signed in can read or change it (row level security,
--     no policies): only you, here in the SQL editor.
--   * a new column  midnote_ai_accounts.topup_mult  (which multiplier an account was last topped up with; starts at 1).
--   * a helper  midnote_ai_plan_of(user)  that only the other functions can call.
--   * midnote_ai_reserve and midnote_ai_status are replaced (same names, same arguments, same replies). midnote_ai_status now
--     also returns  plan.  The other ledger functions (cost, expire_holds, prune, release, settle) are not touched.
--
-- TO CHANGE THE NUMBERS later:   update public.midnote_ai_plan_limits set multiplier = 5 where plan = 'premium';
--   (then change LIMITS.premium.aiCredits in src/lib/utils/plan.ts to the same number: scripts/check-plan-limits.mjs checks it)
-- TO GO BACK TO TODAY'S BEHAVIOUR for everybody, without removing anything:
--                                  update public.midnote_ai_plan_limits set multiplier = 1;

create table if not exists public.midnote_ai_plan_limits (
  plan text primary key,
  multiplier integer not null default 1,
  updated_at timestamptz not null default now(),
  constraint midnote_ai_plan_limits_plan check (plan in ('free', 'premium', 'owner')),
  constraint midnote_ai_plan_limits_multiplier check (multiplier between 1 and 100)
);

alter table public.midnote_ai_plan_limits enable row level security;
-- no policies on purpose: nothing but the SQL editor / the service key / the functions below can read or write it
revoke all on table public.midnote_ai_plan_limits from anon, authenticated;

insert into public.midnote_ai_plan_limits (plan, multiplier) values ('free', 1), ('premium', 3), ('owner', 3)
on conflict (plan) do nothing;

alter table public.midnote_ai_accounts add column if not exists topup_mult integer not null default 1;

-- which plan an account is on: no row, or anything that is not exactly premium / owner, is free
create or replace function public.midnote_ai_plan_of(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.plan from public.midnote_plans p where p.user_id = p_user and p.plan in ('premium', 'owner')), 'free')
$$;

revoke all on function public.midnote_ai_plan_of(uuid) from public;
revoke all on function public.midnote_ai_plan_of(uuid) from anon;
revoke all on function public.midnote_ai_plan_of(uuid) from authenticated;

CREATE OR REPLACE FUNCTION public.midnote_ai_reserve(p_user uuid, p_feature text, p_in_tokens integer, p_max_out integer DEFAULT NULL::integer, p_model text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s          public.midnote_ai_settings%rowtype;
  m          public.midnote_ai_models%rowtype;
  pr         public.midnote_ai_providers%rowtype;
  a          public.midnote_ai_accounts%rowtype;
  pl         public.midnote_ai_pool%rowtype;
  v_today    date := (now() at time zone 'utc')::date;
  v_out      int;
  v_hold     int;
  v_grant    int;
  v_balance  int;
  v_used     int;
  v_topup    timestamptz;
  v_recent   int;
  v_inflight int;
  v_id       uuid;
  v_plan     text;
  v_mult     int;
  v_dcap     int;
  v_floor    int;
  v_tm       int;
begin
  if p_user is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  if p_feature is null or char_length(p_feature) not between 1 and 40 then
    raise exception 'bad feature' using errcode = '22023';
  end if;
  if p_in_tokens is null or p_in_tokens < 1 then
    raise exception 'bad token estimate' using errcode = '22023';
  end if;

  select * into s from public.midnote_ai_settings;
  if not s.enabled then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;

  -- Round G3: the person's plan scales the two per-person numbers (the daily cap and the monthly floor). No plan row, an unknown plan
  -- or a missing limits row is x1, which is exactly the numbers this function used before. The shared pool below is NOT scaled.
  v_plan  := public.midnote_ai_plan_of(p_user);
  select l.multiplier into v_mult from public.midnote_ai_plan_limits l where l.plan = v_plan;
  v_mult  := coalesce(v_mult, 1);
  v_dcap  := least(s.user_daily_cap::bigint * v_mult, 2000000000)::int;
  v_floor := least(s.monthly_floor::bigint * v_mult, 2000000000)::int;

  select * into m from public.midnote_ai_models
   where enabled and ((p_model is not null and model = p_model) or (p_model is null and is_default))
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no-model');
  end if;
  select * into pr from public.midnote_ai_providers where provider = m.provider and enabled;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'provider-off');
  end if;
  if p_in_tokens > m.max_input_tokens then
    return jsonb_build_object('ok', false, 'reason', 'too-long');
  end if;

  v_out  := least(greatest(coalesce(p_max_out, m.max_output), 1), m.max_output);
  v_hold := public.midnote_ai_cost(p_in_tokens, v_out, m.in_rate, m.out_rate);

  -- account (created on first use, with the signup grant unless today's grant budget is spent)
  if not exists (select 1 from public.midnote_ai_accounts where user_id = p_user) then
    select case when count(*) < s.new_grants_per_day then s.signup_grant else 0 end
      into v_grant
      from public.midnote_ai_accounts
     where created_at >= (v_today::timestamp at time zone 'utc');
    insert into public.midnote_ai_accounts (user_id, balance, granted_total, used_day, used_today, next_topup_at)
    values (p_user, v_grant, v_grant, v_today, 0, now() + interval '30 days')
    on conflict (user_id) do nothing;
  end if;

  select * into a from public.midnote_ai_accounts where user_id = p_user for update;
  perform public.midnote_ai_expire_holds(p_user);
  select * into a from public.midnote_ai_accounts where user_id = p_user;

  v_balance := a.balance;
  v_used    := case when a.used_day = v_today then a.used_today else 0 end;
  v_topup   := a.next_topup_at;
  v_tm      := greatest(a.topup_mult, v_mult);
  if v_topup <= now() then
    if v_floor > v_balance then
      update public.midnote_ai_accounts
         set granted_total = granted_total + (v_floor - v_balance)
       where user_id = p_user;
      v_balance := v_floor;
    end if;
    v_topup := now() + interval '30 days';
    v_tm    := v_mult;
  elsif v_mult > a.topup_mult and v_floor > v_balance then
    -- upgraded since the last top-up: bring the balance up to the new plan's floor now instead of in up to 30 days.
    -- It only ever raises a balance, and only once per 30-day cycle: a.topup_mult keeps the highest multiplier of the cycle,
    -- so free -> premium -> free -> premium inside one cycle is not topped up again. Going back to free never takes credits away.
    update public.midnote_ai_accounts
       set granted_total = granted_total + (v_floor - v_balance)
     where user_id = p_user;
    v_balance := v_floor;
  end if;
  update public.midnote_ai_accounts
     set balance = v_balance, used_day = v_today, used_today = v_used, next_topup_at = v_topup, topup_mult = v_tm
   where user_id = p_user;

  select count(*) into v_inflight
    from public.midnote_ai_requests where user_id = p_user and status = 'held';
  if v_inflight >= s.user_max_inflight then
    return jsonb_build_object('ok', false, 'reason', 'busy', 'balance', v_balance);
  end if;

  select count(*) into v_recent
    from public.midnote_ai_requests where user_id = p_user and created_at > now() - interval '1 minute';
  if v_recent >= s.user_per_minute then
    return jsonb_build_object('ok', false, 'reason', 'rate-limited', 'balance', v_balance);
  end if;

  if v_balance < v_hold then
    return jsonb_build_object('ok', false, 'reason', 'no-credits', 'balance', v_balance);
  end if;
  if v_used + v_hold > v_dcap then
    return jsonb_build_object('ok', false, 'reason', 'daily-cap', 'balance', v_balance,
                              'daily_left', greatest(0, v_dcap - v_used));
  end if;

  -- the shared pool: this single locked row is what keeps the WHOLE APP inside the free budget
  insert into public.midnote_ai_pool (day, provider) values (v_today, m.provider) on conflict do nothing;
  select * into pl from public.midnote_ai_pool where day = v_today and provider = m.provider for update;
  if pl.exhausted or pl.reserved + pl.spent + v_hold > pr.daily_cap then
    return jsonb_build_object('ok', false, 'reason', 'pool-exhausted', 'balance', v_balance);
  end if;

  v_id := gen_random_uuid();
  insert into public.midnote_ai_requests (id, user_id, day, provider, model, feature, reserved, status)
  values (v_id, p_user, v_today, m.provider, m.model, p_feature, v_hold, 'held');
  update public.midnote_ai_accounts
     set balance = balance - v_hold, used_today = used_today + v_hold
   where user_id = p_user;
  update public.midnote_ai_pool
     set reserved = reserved + v_hold
   where day = v_today and provider = m.provider;

  if random() < 0.02 then
    perform public.midnote_ai_prune();
  end if;

  return jsonb_build_object(
    'ok', true, 'request_id', v_id, 'reserved', v_hold, 'max_out', v_out,
    'model', m.model, 'provider', m.provider,
    'balance', v_balance - v_hold,
    'daily_left', greatest(0, v_dcap - (v_used + v_hold)));
end
$function$;

CREATE OR REPLACE FUNCTION public.midnote_ai_status(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s        public.midnote_ai_settings%rowtype;
  a        public.midnote_ai_accounts%rowtype;
  m        public.midnote_ai_models%rowtype;
  pr       public.midnote_ai_providers%rowtype;
  pl       public.midnote_ai_pool%rowtype;
  v_today  date := (now() at time zone 'utc')::date;
  v_has    boolean;
  v_grant  int;
  v_open   boolean := false;
  v_plan   text;
  v_mult   int;
  v_dcap   int;
  v_floor  int;
  v_prev   int;
  v_bal    int;
begin
  select * into s from public.midnote_ai_settings;
  select * into a from public.midnote_ai_accounts where user_id = p_user;
  v_has := found;

  -- Round G3: the daily cap shown is this person's own (their plan's), the same number midnote_ai_reserve enforces
  v_plan  := public.midnote_ai_plan_of(p_user);
  select l.multiplier into v_mult from public.midnote_ai_plan_limits l where l.plan = v_plan;
  v_mult  := coalesce(v_mult, 1);
  v_dcap  := least(s.user_daily_cap::bigint * v_mult, 2000000000)::int;
  v_floor := least(s.monthly_floor::bigint * v_mult, 2000000000)::int;

  if not v_has then
    select case when count(*) < s.new_grants_per_day then s.signup_grant else 0 end
      into v_grant
      from public.midnote_ai_accounts
     where created_at >= (v_today::timestamp at time zone 'utc');
  end if;

  select * into m from public.midnote_ai_models where enabled and is_default limit 1;
  if found then
    select * into pr from public.midnote_ai_providers where provider = m.provider and enabled;
    if found then
      select * into pl from public.midnote_ai_pool where day = v_today and provider = m.provider;
      v_open := s.enabled and (not found or (not pl.exhausted and pl.reserved + pl.spent < pr.daily_cap));
    end if;
  end if;

  -- an upgrade that the next request has not applied yet: show the balance that request will find
  v_bal  := case when v_has then a.balance else v_grant end;
  v_prev := case when v_has then a.topup_mult else 1 end;
  if v_mult > v_prev and v_floor > v_bal then
    v_bal := v_floor;
  end if;

  return jsonb_build_object(
    'enabled', s.enabled,
    'has_account', v_has,
    'balance', v_bal,
    'daily_cap', v_dcap,
    'daily_left', greatest(0, v_dcap - case when v_has and a.used_day = v_today then a.used_today else 0 end),
    'next_topup_at', case when v_has then a.next_topup_at end,
    'pool_open', v_open,
    'plan', v_plan);
end
$function$;

-- What is there now:
select plan, multiplier from public.midnote_ai_plan_limits order by plan;
