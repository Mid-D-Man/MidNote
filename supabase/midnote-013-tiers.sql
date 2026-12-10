-- Brought to u by MidManStudio
-- MidNote 013: Gold and Platinum replace Premium (Round G6, the tiers). Run this ONCE in the Supabase SQL editor, AFTER 009, 010, 011 and 012.
-- It is safe to run again: nothing is dropped that holds data, nothing is lost, and what you tuned by hand is not overwritten.
--
-- THE PLANS. They are permanent: one payment, yours to keep (no monthly plan, no credit packs, no add-ons yet).
--
--     plan       folders  tags   own pictures   cloud items / space    cloud pictures / space   AI credits   auto sync   exports
--     free       5        20     10             500 / 10 MB            10 / 4 MB                x1           no          plain text
--     gold       25       100    50             2000 / 50 MB           50 / 8 MB                x2           yes         plain text, Markdown
--     platinum   no limit no limit 150           5000 / 150 MB          150 / 24 MB              x4           yes         every format
--     owner      = platinum, without paying (the developer's own account; set by hand, never by the app)
--
--   The server enforces what is about the CLOUD: the cloud items and space (midnote_cloud_limits), the cloud pictures
--   (midnote_push_media) and the AI credits (midnote_ai_plan_limits). The rest (folders, tags, own pictures, auto sync, exports) is
--   on the phone and is read from the plan name. Keep every number equal to LIMITS in src/lib/utils/plan.ts:
--   scripts/check-plan-limits.mjs fails the build if they differ.
--
-- WHAT THIS DOES
--   1. midnote_plans: the plan names are now free / gold / platinum / owner. An account that was on 'premium' becomes 'gold'.
--   2. midnote_ai_plan_limits: the same rename, with gold x2 and platinum x4 (owner moves from x3 to x4, but only if you had not changed it).
--      An account that moves up gets its balance raised to the new monthly floor once, by the same rule as before; one that moves down
--      never loses credits.
--   3. midnote_ai_plan_of, midnote_cloud_limits, midnote_cloud_usage, midnote_push_media: the plan lists inside them now know gold and platinum.
--      Nothing already in the cloud is ever removed: an account over its limit keeps everything and just cannot add more.
--   4. midnote_test_set_plan: accepts 'free', 'gold' or 'platinum' (still off until you turn test purchases on, see 010).
--
-- An app build from before this update reads 'gold' and 'platinum' as the free plan (it does not know the names), so run this when the
-- new build goes out, not long before.

-- 1. the plans table ------------------------------------------------------------------------------------------------------------
alter table public.midnote_plans drop constraint if exists midnote_plans_plan;
update public.midnote_plans set plan = 'gold', updated_at = now() where plan = 'premium';
alter table public.midnote_plans add constraint midnote_plans_plan check (plan in ('free', 'gold', 'platinum', 'owner'));

-- 2. the AI allowance per plan ----------------------------------------------------------------------------------------------------
alter table public.midnote_ai_plan_limits drop constraint if exists midnote_ai_plan_limits_plan;
delete from public.midnote_ai_plan_limits where plan = 'premium';
insert into public.midnote_ai_plan_limits (plan, multiplier) values ('free', 1), ('gold', 2), ('platinum', 4), ('owner', 4)
on conflict (plan) do nothing;
update public.midnote_ai_plan_limits set multiplier = 4, updated_at = now() where plan = 'owner' and multiplier = 3;
alter table public.midnote_ai_plan_limits add constraint midnote_ai_plan_limits_plan check (plan in ('free', 'gold', 'platinum', 'owner'));

-- which plan an account is on: no row, or anything that is not exactly gold / platinum / owner, is free
create or replace function public.midnote_ai_plan_of(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.plan from public.midnote_plans p where p.user_id = p_user and p.plan in ('gold', 'platinum', 'owner')), 'free')
$$;

revoke all on function public.midnote_ai_plan_of(uuid) from public;
revoke all on function public.midnote_ai_plan_of(uuid) from anon;
revoke all on function public.midnote_ai_plan_of(uuid) from authenticated;

-- 3. the cloud: items and space kept for notes, todos and boards. (The most any plan keeps stays well under the 10000-row safety net that
--    midnote_entries_before_write from 012 puts on every account, deleted markers included.) ---------------------------------------------------------------
create or replace function public.midnote_cloud_limits(p_plan text)
returns table (entry_items integer, entry_bytes bigint)
language sql
immutable
set search_path = ''
as $$
  select case when p_plan in ('platinum', 'owner') then 5000 when p_plan = 'gold' then 2000 else 500 end,
         case when p_plan in ('platinum', 'owner') then 157286400::bigint when p_plan = 'gold' then 52428800::bigint else 10485760::bigint end
$$;

revoke all on function public.midnote_cloud_limits(text) from public;
revoke all on function public.midnote_cloud_limits(text) from anon;
grant execute on function public.midnote_cloud_limits(text) to authenticated;

-- What the account holds and what its plan allows, for the Plans screen (the same function as in 012, with the new plan names).
create or replace function public.midnote_cloud_usage()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_plan text;
  v_max_items int;
  v_max_bytes bigint;
  v_items int;
  v_bytes bigint;
  v_pics int;
  v_pic_bytes bigint;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  select p.plan into v_plan from public.midnote_plans p where p.user_id = uid;
  v_plan := case when v_plan in ('gold', 'platinum', 'owner') then v_plan else 'free' end;
  select l.entry_items, l.entry_bytes into v_max_items, v_max_bytes from public.midnote_cloud_limits(v_plan) l;

  select count(*) filter (where not e.purged), coalesce(sum(pg_column_size(e.payload)), 0)
    into v_items, v_bytes
    from public.midnote_entries e where e.user_id = uid;
  select count(*) filter (where not m.purged), coalesce(sum(m.size) filter (where not m.purged), 0)
    into v_pics, v_pic_bytes
    from public.midnote_media m where m.user_id = uid;

  return jsonb_build_object(
    'plan', v_plan,
    'items', jsonb_build_object('used', v_items, 'max', v_max_items),
    'bytes', jsonb_build_object('used', v_bytes, 'max', v_max_bytes),
    'pictures', jsonb_build_object('used', v_pics, 'bytes', v_pic_bytes));
end
$$;

revoke all on function public.midnote_cloud_usage() from public;
revoke all on function public.midnote_cloud_usage() from anon;
grant execute on function public.midnote_cloud_usage() to authenticated;

-- 4. the cloud: pictures (the same function as in 010, with the plan-aware limits for three plans) ----------------------------------
create or replace function public.midnote_push_media(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  -- the per-person limits depend on the plan (below): free 10 pictures / 4 MiB, gold 50 / 8 MiB, platinum and owner 150 / 24 MiB.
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
  if v_plan in ('platinum', 'owner') then
    max_items := 150;
    max_bytes := 25165824;
  elsif v_plan = 'gold' then
    max_items := 50;
    max_bytes := 8388608;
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

-- 5. test purchases (no payment): free / gold / platinum. Still refuses unless midnote_config.test_purchases is 'on' (see 010) ------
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
  if p_plan is null or p_plan not in ('free', 'gold', 'platinum') then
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

  if p_plan in ('gold', 'platinum') then
    insert into public.midnote_plans (user_id, plan, note, updated_at) values (uid, p_plan, 'test purchase (no payment)', now())
      on conflict (user_id) do update set plan = p_plan, note = 'test purchase (no payment)', updated_at = now();
  else
    delete from public.midnote_plans where user_id = uid;
  end if;
  return jsonb_build_object('ok', true, 'plan', p_plan);
end;
$$;

revoke all on function public.midnote_test_set_plan(text) from public;
revoke all on function public.midnote_test_set_plan(text) from anon;
grant execute on function public.midnote_test_set_plan(text) to authenticated;

-- ------------------------------------------------------------------------------------------------------------------------
-- MAKE AN ACCOUNT GOLD OR PLATINUM BY HAND (a person who paid before the app takes payment, a gift, a tester). Replace the email,
-- remove the two leading dashes and run:
--
-- insert into public.midnote_plans (user_id, plan, note)
-- select id, 'gold', 'by hand' from auth.users where email = 'SOMEONE-HERE'          -- or 'platinum'
-- on conflict (user_id) do update set plan = excluded.plan, note = excluded.note, updated_at = now();
--
-- To see who is on which plan:   select u.email, p.plan, p.note from public.midnote_plans p join auth.users u on u.id = p.user_id;
-- ------------------------------------------------------------------------------------------------------------------------

-- What each plan gets from the server now (cloud items and space, then the AI multiplier):
select p.plan, l.entry_items, l.entry_bytes, m.multiplier
from (values ('free'), ('gold'), ('platinum'), ('owner')) as p(plan)
cross join lateral public.midnote_cloud_limits(p.plan) l
left join public.midnote_ai_plan_limits m on m.plan = p.plan
order by case p.plan when 'free' then 1 when 'gold' then 2 when 'platinum' then 3 else 4 end;
