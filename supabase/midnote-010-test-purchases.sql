-- Brought to u by MidManStudio
-- MidNote 010: test purchases + plan-aware picture limits (Round G2). Run this ONCE in the Supabase SQL editor, AFTER midnote-009-plans.sql.
-- It is safe to run again: nothing is dropped, nothing is lost.
--
-- It does two things:
--
-- 1. PLAN-AWARE CLOUD PICTURE LIMITS. midnote_push_media (from 008) used to allow 40 pictures / 4 MiB for everybody. It now looks up the
--    account's plan (midnote_plans, from 009):
--        free              10 pictures   4 MiB
--        premium / owner  100 pictures  16 MiB
--    Nothing already in the cloud is ever removed: an account that already holds more than its limit keeps everything and just can't
--    add more until it is under the limit again.
--
-- 2. TEST PURCHASES (no payment). midnote_test_set_plan('premium' | 'free') lets a signed-in person switch their OWN account between
--    free and premium so the Premium screen can be tried end to end before any payment exists. It is switched OFF until you turn it on:
--    the function checks the row  midnote_config.test_purchases  and refuses unless it says 'on'. It can never touch an owner account.
--    Before real users arrive: turn it off (line below) or drop the function (last lines of this file).
--
-- Neither the app nor anyone signed in can read or change midnote_config: it has row level security and no policies, so only you can
-- (here, in the SQL editor).

create table if not exists public.midnote_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.midnote_config enable row level security;
-- no policies on purpose: nothing but the SQL editor / the service key can read or write it

insert into public.midnote_config (key, value) values ('test_purchases', 'off') on conflict (key) do nothing;

create or replace function public.midnote_test_set_plan(p_plan text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_on text;
  v_cur text;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_plan is null or p_plan not in ('free', 'premium') then
    return jsonb_build_object('ok', false, 'error', 'bad-plan');
  end if;

  select c.value into v_on from public.midnote_config c where c.key = 'test_purchases';
  if coalesce(v_on, 'off') <> 'on' then
    return jsonb_build_object('ok', false, 'error', 'test-mode-off');
  end if;

  select p.plan into v_cur from public.midnote_plans p where p.user_id = uid;
  if v_cur = 'owner' then
    -- the developer's account is never changed from the app
    return jsonb_build_object('ok', false, 'error', 'owner', 'plan', 'owner');
  end if;

  if p_plan = 'premium' then
    insert into public.midnote_plans (user_id, plan, note, updated_at) values (uid, 'premium', 'test purchase (no payment)', now())
      on conflict (user_id) do update set plan = 'premium', note = 'test purchase (no payment)', updated_at = now();
  else
    delete from public.midnote_plans where user_id = uid;
  end if;
  return jsonb_build_object('ok', true, 'plan', p_plan);
end;
$$;

revoke all on function public.midnote_test_set_plan(text) from public;
revoke all on function public.midnote_test_set_plan(text) from anon;
grant execute on function public.midnote_test_set_plan(text) to authenticated;

create or replace function public.midnote_push_media(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  -- the per-person limits depend on the plan (below): free 10 pictures / 4 MiB, premium and owner 100 pictures / 16 MiB.
  -- Keep these numbers equal to LIMITS in src/lib/utils/plan.ts (scripts/check-plan-limits.mjs fails the build if they differ).
  max_items integer;
  max_bytes bigint;
  max_item constant integer := 600000;
  v_plan text;
  max_tombs constant integer := 500;
  it jsonb;
  v_id text;
  v_kind text;
  v_data text;
  v_size integer;
  v_color text;
  v_w integer;
  v_h integer;
  v_created timestamptz;
  v_purged boolean;
  cur public.midnote_media%rowtype;
  live_count integer;
  live_bytes bigint;
  res jsonb := '[]'::jsonb;
  st text;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 10 then
    raise exception 'too many pictures in one call (max 10)' using errcode = '54000';
  end if;

  -- which plan this account is on: no row (or anything unexpected) is the free plan
  select p.plan into v_plan from public.midnote_plans p where p.user_id = uid;
  if v_plan in ('premium', 'owner') then
    max_items := 100;
    max_bytes := 16777216;
  else
    max_items := 10;
    max_bytes := 4194304;
  end if;

  -- two phones sending at once must not both slip under the limit
  perform pg_advisory_xact_lock(hashtext('midnote_media:' || uid::text));

  select count(*), coalesce(sum(m.size), 0) into live_count, live_bytes
    from public.midnote_media m where m.user_id = uid and not m.purged;

  for it in select value from jsonb_array_elements(p_items) loop
    st := 'invalid';
    v_id := null;
    begin
      if jsonb_typeof(it) <> 'object' then
        raise exception 'skip';
      end if;
      v_id := it ->> 'id';
      v_kind := it ->> 'kind';
      if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' or coalesce(v_kind, '') not in ('theme', 'icon') then
        raise exception 'skip';
      end if;
      v_purged := coalesce(jsonb_typeof(it -> 'purged') = 'boolean' and (it ->> 'purged')::boolean, false);

      select * into cur from public.midnote_media m where m.user_id = uid and m.id = v_id;

      if v_purged then
        -- "I deleted this picture": remove the picture, keep a small marker
        if found and not cur.purged then
          update public.midnote_media
             set data = null, size = 0, purged = true, updated_at = now()
           where user_id = uid and id = v_id;
          live_count := live_count - 1;
          live_bytes := live_bytes - cur.size;
        elsif not found then
          insert into public.midnote_media (user_id, id, kind, data, size, purged) values (uid, v_id, v_kind, null, 0, true);
        end if;
        st := 'deleted';
      elsif found then
        -- already in the cloud (or deleted there): nothing to add
        st := case when cur.purged then 'deleted' else 'exists' end;
      else
        v_data := it ->> 'data';
        if jsonb_typeof(it -> 'data') <> 'string' or v_data !~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$' then
          raise exception 'skip';
        end if;
        v_size := octet_length(v_data);
        if v_size > max_item then
          raise exception 'skip';
        end if;
        if live_count + 1 > max_items or live_bytes + v_size > max_bytes then
          st := 'full';
        else
          v_color := it ->> 'text_color';
          if v_color is not null and v_color !~ '^#[0-9a-fA-F]{6}$' then
            v_color := null;
          end if;
          v_w := case when jsonb_typeof(it -> 'width') = 'number' then least(greatest(round((it ->> 'width')::numeric), 0), 20000)::integer end;
          v_h := case when jsonb_typeof(it -> 'height') = 'number' then least(greatest(round((it ->> 'height')::numeric), 0), 20000)::integer end;
          v_created := case when (it ->> 'created_at') ~ '^\d{4}-\d\d-\d\dT' then (it ->> 'created_at')::timestamptz else now() end;
          insert into public.midnote_media (user_id, id, kind, data, size, width, height, text_color, created_at)
            values (uid, v_id, v_kind, v_data, v_size, v_w, v_h, v_color, v_created);
          live_count := live_count + 1;
          live_bytes := live_bytes + v_size;
          st := 'added';
        end if;
      end if;
    exception when others then
      -- one bad picture is reported as 'invalid'; the others in the same call still go through
      st := 'invalid';
    end;
    res := res || jsonb_build_array(jsonb_build_object('id', v_id, 'status', st));
  end loop;

  -- keep only the newest 500 deleted markers
  delete from public.midnote_media d
   where d.user_id = uid and d.purged
     and d.id in (select t.id from public.midnote_media t where t.user_id = uid and t.purged order by t.updated_at desc, t.id offset max_tombs);

  return jsonb_build_object('results', res, 'count', live_count, 'bytes', live_bytes);
end;
$$;

revoke all on function public.midnote_push_media(jsonb) from public;
revoke all on function public.midnote_push_media(jsonb) from anon;
grant execute on function public.midnote_push_media(jsonb) to authenticated;

-- ------------------------------------------------------------------------------------------------------------------------
-- TURN TEST PURCHASES ON (to try the Premium screen) / OFF (before real users). Remove the two leading dashes and run one line:
--
-- update public.midnote_config set value = 'on',  updated_at = now() where key = 'test_purchases';
-- update public.midnote_config set value = 'off', updated_at = now() where key = 'test_purchases';
--
-- TAKE THE TEST FUNCTION AWAY FOR GOOD (when real payment is in):
--
-- drop function if exists public.midnote_test_set_plan(text);
-- ------------------------------------------------------------------------------------------------------------------------
