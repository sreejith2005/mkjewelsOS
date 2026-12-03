-- 0475: background work gives way to the app.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is(customer.app_busy(), false, 'no app requests: not busy');
select is(customer.app_busy(0), true, 'the threshold counts other API requests');
select ok((public.customer_process_std_jobs() ->> 'skipped') is null, 'not busy: the reading job works');
select is(public.customer_recount_dirty_std_values() >= 0, true, '... the recount too');
-- 0491: 6 seconds by day (30 at night), and it gives way at 2 requests.
select ok(pg_get_functiondef('public.customer_process_std_jobs()'::regprocedure) like '%customer.app_busy(2)%process_std_jobs(case when customer.quiet_hours() then 30 else 6 end)%', 'reading: 6 seconds by day, never while busy');
select ok(pg_get_functiondef('public.customer_recount_dirty_std_values()'::regprocedure) like '%customer.app_busy(2)%recount_dirty_std_values(case when customer.quiet_hours() then 40 else 8 end)%', 'recount: 8 seconds by day, never while busy');
select ok(pg_get_functiondef('public.customer_process_place_queue()'::regprocedure) like '%interval ''15 seconds''%customer.app_busy()%', 'places: 15 seconds, never while busy');
select ok(pg_get_functiondef('public.customer_std_ai_claim(integer)'::regprocedure) like '%app_busy%', 'the AI worker claims nothing while busy');

select * from finish();
rollback;
