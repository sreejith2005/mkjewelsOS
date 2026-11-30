-- 0469: every update of the settings row names its row (the API's safe-update
-- guard refuses an UPDATE without a WHERE).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

create function pg_temp.unsafe(p_function regprocedure) returns integer language sql as $$
  select count(*)::integer from regexp_matches(pg_get_functiondef(p_function), 'update customer\.std_ai_settings set ([^;]*);', 'g') m
   where m[1] !~ '\mwhere\M' $$;
select is(pg_temp.unsafe('public.customer_std_ai_auto(boolean)'), 0, 'start and pause name the settings row');
select is(pg_temp.unsafe('customer.std_ai_prepare()'), 0, 'the minute job names the settings row');
select is(public.customer_std_ai_prepare() ? 'queued', true, 'the minute job still runs');

select * from finish();
rollback;
