-- 0471: the worker's calls carry their own time limit.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);
select ok((select proconfig @> array['statement_timeout=120s'] from pg_proc where oid = 'public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure), 'saving a batch may take 2 minutes');
select ok((select proconfig @> array['statement_timeout=120s'] from pg_proc where oid = 'public.customer_std_ai_claim(integer)'::regprocedure), 'claiming a batch too');
select ok(not has_function_privilege('authenticated', 'public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)', 'execute'), 'still only for the worker');
select * from finish();
rollback;
