-- 0473: provider problems are kept, explained and acted on.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

update customer.std_ai_settings set providers = '{}' where id;
select public.customer_std_ai_report('anthropic', 'credit', 400, 'Your credit balance is too low to access the Anthropic API.', null);
select is((select providers -> 'anthropic' ->> 'kind' from customer.std_ai_settings), 'credit', 'out of credit: set aside');
select is((select providers -> 'anthropic' ->> 'until' from customer.std_ai_settings), null, '... until the owner resumes');
select ok(exists (select 1 from customer.std_ai_errors where provider = 'anthropic' and kind = 'credit' and message like 'Your credit balance%'),
  'the problem is kept with the provider''s own message');

select public.customer_std_ai_report('openai', 'rate', 429, 'Rate limit reached', null);
select is((select (providers -> 'openai' ->> 'wait_minutes')::integer from customer.std_ai_settings), 2, 'too many requests: waits 2 minutes');
select public.customer_std_ai_report('openai', 'rate', 429, 'Rate limit reached', null);
select is((select (providers -> 'openai' ->> 'wait_minutes')::integer from customer.std_ai_settings), 4, '... longer while it keeps happening');
select public.customer_std_ai_report('openai', 'ok');
select ok(not (select providers ? 'openai' from customer.std_ai_settings), 'a success clears it');

select public.customer_std_ai_report('openai', 'unreadable', null, 'no readable answers', null);
select public.customer_std_ai_report('openai', 'unreadable', null, 'no readable answers', null);
select ok(not (select providers ? 'openai' from customer.std_ai_settings), 'two unreadable replies: carry on');
select public.customer_std_ai_report('openai', 'unreadable', null, 'no readable answers', null);
select is((select (providers -> 'openai' ->> 'wait_minutes')::integer from customer.std_ai_settings), 10, 'three in 15 minutes: waits 10 minutes');

select is(public.customer_std_ai_health() -> 'providers' -> 'anthropic' ->> 'kind', 'credit', 'the worker sees the providers'' state');
select ok(not has_function_privilege('authenticated', 'public.customer_std_ai_report(text,text,integer,text,uuid)', 'execute'), 'only the worker reports');
select ok(pg_get_functiondef('public.customer_std_ai_auto(boolean)'::regprocedure) like '%providers = ''{}''%', 'Resume gives every provider another chance');

select * from finish();
rollback;
