-- Brought to u by MidManStudio
-- Read-only: is midnote-012-cloud-limits.sql applied? One statement, nothing is changed. All four columns should say true.
select
  to_regprocedure('public.midnote_cloud_limits(text)') is not null as limits_fn,
  to_regprocedure('public.midnote_cloud_usage()') is not null as usage_fn,
  coalesce((select pg_get_functiondef(p.oid) like '%midnote_cloud_limits%' from pg_proc p where p.oid = to_regprocedure('public.midnote_push_entries(jsonb)')), false) as push_is_new,
  coalesce((select pg_get_functiondef(p.oid) like '%10000 rows%' from pg_proc p where p.oid = to_regprocedure('public.midnote_entries_before_write()')), false) as trigger_is_new;
