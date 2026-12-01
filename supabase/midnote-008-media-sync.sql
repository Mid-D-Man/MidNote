-- Brought to u by MidManStudio
-- MidNote picture sync (Round AN). Run this ONCE in the Supabase SQL editor (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- It is safe to run again: nothing is dropped, nothing is lost.
--
-- What it adds: a cloud copy of the pictures a person uploads in MidNote (theme backgrounds and icon badges), so a note that
-- uses one still shows it on their other phones. One table, one function to send pictures, and nothing else:
--   * the app READS the table (row level security: a person sees only their own rows)
--   * the app WRITES only through midnote_push_media, which enforces the limits below
--
-- THE LIMITS (change the three numbers in the function if you want other ones, then run this file again):
--   max_items   40 pictures per person
--   max_bytes   4 MiB of pictures per person (4194304 bytes of picture text)
--   max_item    600000 bytes for one picture (the app shrinks pictures to about 300 KB first)
-- A picture that does not fit is simply not copied to the cloud: it stays on the phone, nothing is deleted.
--
-- A picture never changes once it is added, so there is nothing to merge: the cloud holds each picture once, by its id.
-- Deleting a picture on one phone turns its row into a small "deleted" marker (the picture itself is removed, which gives
-- the space back). The marker stops another phone from sending the picture up again.

create table if not exists public.midnote_media (
  user_id    uuid not null references auth.users (id) on delete cascade,
  id         text not null,
  kind       text not null,
  data       text,
  size       integer not null default 0,
  width      integer,
  height     integer,
  text_color text,
  created_at timestamptz not null default now(),
  purged     boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint midnote_media_id check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint midnote_media_kind check (kind in ('theme', 'icon')),
  constraint midnote_media_color check (text_color is null or text_color ~ '^#[0-9a-fA-F]{6}$'),
  -- a live row holds a real picture as a data URL (jpeg / png / webp / gif, base64 only); a deleted marker holds nothing
  constraint midnote_media_shape check (
    (purged and data is null and size = 0)
    or (not purged and data is not null and size = octet_length(data) and size <= 600000
        and data ~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$')
  )
);

alter table public.midnote_media enable row level security;

-- the app may only READ the table; every change goes through midnote_push_media below
revoke all on public.midnote_media from anon, authenticated;
grant select on public.midnote_media to authenticated;

drop policy if exists midnote_media_select on public.midnote_media;
create policy midnote_media_select on public.midnote_media for select to authenticated using (user_id = (select auth.uid()));

-- no insert / update / delete policies on purpose: only midnote_push_media below can change the table

create or replace function public.midnote_push_media(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  max_items constant integer := 40;
  max_bytes constant bigint := 4194304;
  max_item constant integer := 600000;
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
