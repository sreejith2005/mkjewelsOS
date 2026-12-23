-- 0605: no server function refuses with 40001 (PostgREST 14 retries it forever); stale saves use PT409.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'customer', 'attendance') and p.prosrc ~ 'errcode\s*=\s*''40001'''), 0,
  'no function raises serialization_failure itself');
select ok((select prosrc ~ 'errcode\s*=\s*''PT409''' from pg_proc where oid = 'public.attendance_settings_save(jsonb)'::regprocedure),
  'Attendance rules refuse a stale save with PT409');
select ok((select prosrc ~ 'when deadlock_detected or lock_not_available or serialization_failure' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'customer') and p.prosrc ~ 'serialization_failure' limit 1),
  'the handler for real serialization failures is unchanged');

select * from finish();
rollback;
