-- 0606: the sender's settings updates name their row (hosted sessions refuse an UPDATE without WHERE).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

select is((select count(*)::int from pg_proc p cross join lateral regexp_matches(p.prosrc, '(update notification_sender_config[^;]*)', 'gi') m
  where p.pronamespace = 'public'::regnamespace and m[1] !~* '\mwhere\M'), 0, 'every update of the settings row has a WHERE clause');
select is((select count(*)::int from pg_proc p cross join lateral regexp_matches(p.prosrc, '(update notification_sender_config[^;]*)', 'gi') m
  where p.pronamespace = 'public'::regnamespace), 3, 'and all three were looked at');

set local role service_role;
select lives_ok($$select notification_sender_report('The email server could not be reached.')$$, 'the sender reports a problem');
reset role;
select is((select last_error from notification_sender_config), 'The email server could not be reached.', 'and it is kept');
set local role authenticated;
select throws_ok($$select notification_sender_report('x')$$, '42501', null, 'staff cannot report');
select throws_ok($$select notification_sender_setup('x','x','x',true)$$, '42501', null, 'staff cannot reach the setup');
reset role;
select * from finish();
rollback;
