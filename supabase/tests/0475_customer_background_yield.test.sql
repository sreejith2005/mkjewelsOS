-- 0475: background work gives way to the app.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is(customer.app_busy(), false, 'no app requests: not busy');
select is(customer.app_busy(0), true, 'the threshold counts other API requests');
select ok((public.customer_process_std_jobs() ->> 'skipped') is null, 'not busy: the reading job works');
select is(public.customer_recount_dirty_std_values() >= 0, true, '... the recount too');
select ok(pg_get_functiondef('public.customer_process_std_jobs()'::regprocedure) like '%customer.app_busy(1)%process_std_jobs(4)%', 'reading yields to an active request and uses a short pass');
select ok(pg_get_functiondef('public.customer_recount_dirty_std_values()'::regprocedure) like '%customer.app_busy(1)%recount_dirty_std_values(5)%', 'recounts yield to an active request and use a short pass');
select ok(pg_get_functiondef('public.customer_process_place_queue()'::regprocedure) like '%interval ''15 seconds''%customer.app_busy()%', 'places: 15 seconds, never while busy');
select ok(pg_get_functiondef('public.customer_std_ai_claim(integer)'::regprocedure) like '%app_busy%', 'the AI worker claims nothing while busy');

select * from finish();
rollback;
