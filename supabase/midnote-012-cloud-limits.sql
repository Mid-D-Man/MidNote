-- Brought to u by MidManStudio
-- MidNote 012: cloud limits for synced notes, todos and boards (Round G4). Run this ONCE in the Supabase SQL editor, AFTER
-- midnote-009-plans.sql (and 010, 011). It is safe to run again: nothing is dropped, no data is touched.
--
-- WHAT IT DOES. Until now every account had the same two limits on what it keeps in the cloud: 5000 rows and 20 MB. Now the limits
-- follow the plan:
--
--     plan      items kept in the cloud     space they may take
--     free      500                         10 MB
--     premium   5000                        100 MB
--     owner     5000                        100 MB
--
--   "items" = notes, todos, boards and the like that are not deleted. "Space" = what their content takes in the database.
--   Notes, todos and boards on the phone stay unlimited and are never touched by this: the limits are only about the cloud copy.
--
-- THE RULE (the same as every other limit in the app): a limit only stops the cloud copy from GROWING. An account that is already
-- over (a free account with 800 items, or one that came down from Premium) keeps all of them, can still edit them, delete them and
-- sync them to a new phone; it just cannot send NEW items (or make the total bigger) until it is under the limit again. A refused
-- sync changes nothing on the server (the whole call is undone) and the phone keeps everything.
--
-- WHAT IT CHANGES in the database:
--   * midnote_cloud_limits(plan)   the numbers above, in one place (keep them equal to LIMITS in src/lib/utils/plan.ts:
--                                  scripts/check-plan-limits.mjs fails the build if they differ)
--   * midnote_push_entries         replaced (same name, arguments and reply): plan-aware limits, growth-only rule, and two phones
--                                  syncing at once can no longer both slip under a limit
--   * midnote_entries_before_write the old 5000-row limit stays as the last safety net but is now 10000 rows, so that an account
--                                  with 5000 live items and some deleted markers is never stopped by it
--   * midnote_cloud_usage()        NEW: what the Premium screen shows ("147 of 500 items", "1.4 MB of 10 MB"): live items, space
--                                  used (measured the same way the limit is), the plan's limits, and the pictures kept in the cloud
--
-- TO CHANGE THE NUMBERS later: edit midnote_cloud_limits below (and LIMITS.*.cloudEntries in plan.ts to the same numbers), run again.

create or replace function public.midnote_cloud_limits(p_plan text)
returns table (entry_items integer, entry_bytes bigint)
language sql
immutable
set search_path = ''
as $$
  select case when p_plan in ('premium', 'owner') then 5000 else 500 end,
         case when p_plan in ('premium', 'owner') then 104857600::bigint else 10485760::bigint end
$$;

revoke all on function public.midnote_cloud_limits(text) from public;
revoke all on function public.midnote_cloud_limits(text) from anon;
grant execute on function public.midnote_cloud_limits(text) to authenticated;

CREATE OR REPLACE FUNCTION public.midnote_entries_before_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'INSERT' then
    new.created_at := now();
    -- An upsert that EDITS an existing row also fires this INSERT trigger first,
    -- so only a genuinely new id counts towards the limit.
    -- Round G4: this is only the last safety net now (rows of every kind, deleted markers included). The limits a person meets are
    -- the plan's, in midnote_push_entries below (live items and stored size), and they are far lower.
    if not exists (select 1 from public.midnote_entries e where e.user_id = new.user_id and e.id = new.id)
       and (select count(*) from public.midnote_entries e where e.user_id = new.user_id) >= 10000 then
      raise exception 'entry limit reached (10000 rows per account, deleted ones included)' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.midnote_push_entries(p_entries jsonb)
 RETURNS TABLE(entry_id text, applied boolean)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  uid          uuid := (select auth.uid());
  r            jsonb;
  v_purged     boolean;
  v_changed    int;
  v_plan       text;
  v_max_items  int;
  v_max_bytes  bigint;
  v_items0     int;
  v_bytes0     bigint;
  v_items1     int;
  v_bytes1     bigint;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'p_entries must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_entries) > 200 then
    raise exception 'too many entries in one push (max 200)' using errcode = '54000';
  end if;

  -- Round G4: the limits come from the plan (midnote_cloud_limits), which is read from midnote_plans like the other plan checks:
  -- no row, or anything that is not premium / owner, is the free plan
  select p.plan into v_plan from public.midnote_plans p where p.user_id = uid;
  select l.entry_items, l.entry_bytes into v_max_items, v_max_bytes from public.midnote_cloud_limits(coalesce(v_plan, 'free')) l;

  -- two phones sending at once must not both slip under the limit
  perform pg_advisory_xact_lock(hashtext('midnote_entries:' || uid::text));

  -- what the account holds BEFORE this call: a limit only ever stops a call that makes the account bigger
  select count(*) filter (where not e.purged), coalesce(sum(pg_column_size(e.payload)), 0)
    into v_items0, v_bytes0
    from public.midnote_entries e where e.user_id = uid;

  for r in select value from jsonb_array_elements(p_entries) loop
    v_purged := coalesce((r ->> 'purged')::boolean, false);

    insert into public.midnote_entries as e (user_id, id, type, payload, last_modified, purged)
    values (
      uid,
      r ->> 'id',
      r ->> 'type',
      case when v_purged then '{}'::jsonb else coalesce(r -> 'payload', '{}'::jsonb) end,
      (r ->> 'last_modified')::timestamptz,
      v_purged
    )
    on conflict (user_id, id) do update
      set type          = excluded.type,
          payload       = excluded.payload,
          last_modified = excluded.last_modified,
          purged        = excluded.purged
      where e.last_modified < excluded.last_modified;

    get diagnostics v_changed = row_count;
    entry_id := r ->> 'id';
    applied  := v_changed > 0;
    return next;
  end loop;

  select count(*) filter (where not e.purged), coalesce(sum(pg_column_size(e.payload)), 0)
    into v_items1, v_bytes1
    from public.midnote_entries e where e.user_id = uid;

  -- Over the limit AND bigger than before = refused (the whole call is undone, as before). An account that is already over (the
  -- plan's limit was lowered, or it came down from Premium) can still edit what it has, delete, and sync everything it already
  -- holds: nothing is hidden, locked or removed, it just cannot grow until it is under again. Both messages contain words the app
  -- recognises as "the cloud is full" (syncRemote.classifyHttp).
  if v_items1 > v_max_items and v_items1 > v_items0 then
    raise exception 'entry limit reached for this plan (% items)', v_max_items using errcode = '54000';
  end if;
  if v_bytes1 > v_max_bytes and v_bytes1 > v_bytes0 then
    raise exception 'storage limit reached for this plan' using errcode = '54000';
  end if;
end;
$function$;

-- What the account holds and what its plan allows, for the Premium screen. Reads only the caller's own rows (the same row level
-- security as the app's own reads). Space is measured with pg_column_size, exactly as midnote_push_entries does.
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
  v_plan := case when v_plan in ('premium', 'owner') then v_plan else 'free' end;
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

-- What is there now (the numbers each plan gets):
select 'free' as plan, l.* from public.midnote_cloud_limits('free') l
union all select 'premium', l.* from public.midnote_cloud_limits('premium') l
union all select 'owner', l.* from public.midnote_cloud_limits('owner') l;
