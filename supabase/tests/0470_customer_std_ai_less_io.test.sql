-- 0470: the minute job recounts at most every 10 minutes, at once when asked.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

update customer.std_ai_settings set enqueue_requested = false, counted_at = now() - interval '1 minute' where id;
select is(customer.std_ai_prepare() ->> 'counted', 'false', 'counted a minute ago: not again');
update customer.std_ai_settings set counted_at = now() - interval '11 minutes' where id;
select ok((customer.std_ai_prepare() ->> 'counted') is null and (select counted_at > now() - interval '1 minute' from customer.std_ai_settings),
  'after 10 minutes it counts again');
update customer.std_ai_settings set enqueue_requested = true, counted_at = now() where id;
select ok((customer.std_ai_prepare() ->> 'counted') is null and not (select enqueue_requested from customer.std_ai_settings), 'a start counts at once');

select * from finish();
rollback;
