-- 0605: A save that meets a newer version is refused once, not retried forever (production incident 2026-12-23).
--
-- Twenty server functions refused a stale save (someone else changed the settings first) with SQLSTATE 40001,
-- "serialization_failure". PostgREST 14, which serves the app, treats 40001 as a passing clash between two
-- transactions and runs the whole request again, without limit (Supabase knowledge base: "SQLSTATE 40001 in an
-- RPC function causes infinite retries"; fixed in PostgREST 16). On 23 Dec at about 13:40 one save of the
-- Attendance rules with an old version started two such loops: about 377 attempts a second that never finished,
-- never reached the request logs and kept the database's processors at 95% for hours.
--
-- The refusal now uses PT409: PostgREST answers HTTP 409 Conflict with code PT409 and does not retry. The message
-- is unchanged. The app treats PT409 like the old code (packages/data, the CRM walk-in visit). Real serialization
-- failures raised by Postgres itself are unaffected, and so is the one handler that catches them (0420).
do $migration$
declare
  f record;
  changed integer := 0;
begin
  for f in
    select p.oid, p.oid::regprocedure as signature
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'customer', 'attendance', 'fms_upload_private')
       and p.prokind in ('f', 'p')
       and p.prosrc ~ 'errcode\s*=\s*''40001'''
  loop
    execute regexp_replace(pg_get_functiondef(f.oid), '(errcode\s*=\s*)''40001''', '\1''PT409''', 'g');
    changed := changed + 1;
  end loop;
  if exists (select 1 from pg_proc p where p.prosrc ~ 'errcode\s*=\s*''40001''') then
    raise exception '0605: a function still raises 40001';
  end if;
  raise notice '0605: % functions now refuse a stale save with PT409', changed;
end
$migration$;

notify pgrst, 'reload schema';
