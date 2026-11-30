-- 0470: the minute job recounts at most every 10 minutes, at once when asked.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

update customer.std_ai_settings set enqueue_requested = false, counted_at = now() - interval '1 minute' where id;
select is(customer.std_ai_prepare() ->> 'counted', 'false', 'counted a minute ago: not again');

update customer.std_ai_settings set counted_at = now() - interval '11 minutes' where id;
select is((customer.std_ai_prepare() ->> 'counted'), null, 'after 10 minutes it counts again');
select ok((select counted_at > now() - interval '1 minute' from customer.std_ai_settings), '... and stores the time');

update customer.std_ai_settings set enqueue_requested = true, counted_at = now() where id;
select is((customer.std_ai_prepare() ->> 'counted'), null, 'a start counts at once');
select ok(not (select enqueue_requested from customer.std_ai_settings), '... and queues once');

select * from finish();
rollback;
