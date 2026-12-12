-- 0549: the search jobs do one bounded step per run, keep each step, pause on request and count words exactly (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

do $$
declare t uuid; x uuid; y uuid;
begin
  insert into tenants(name, slug) values ('0549 test', 'customer-0549') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK549');
  x := customer.find_or_create_client(t, '9820054901', 'Zqx Alpha', 'walkin', now());
  y := customer.find_or_create_client(t, '9820054902', 'Zqx Beta', 'walkin', now());
  perform customer.set_field_value(x, 'feedback', 'zqxglitter necklace', 'walkin', now());
  perform customer.set_field_value(y, 'feedback', 'zqxglitter ring', 'walkin', now());
end $$;

-- Only this test's customers are waiting, and the first build is over.
delete from customer.search_queue where client_id not in (select id from customer.clients_all where primary_name like 'Zqx %');
update customer.search_state set backfill_started_at = now() - interval '1 hour', backfill_done_at = now(), words_built_at = null,
       recount_started_at = null, recount_cursor = null, batch_size = 1, paused = false;

select is(public.customer_search_index_pass() ->> 'done', '1', 'one run builds one batch');
select is((select count(*)::int from customer.search_queue where client_id in (select id from customer.clients_all where primary_name like 'Zqx %')), 1, '... and keeps it; the rest waits');
update customer.search_state set paused = true;
select is(public.customer_search_index_pass() ->> 'skipped', 'paused or read-only', 'a paused index job does nothing');
select is(public.customer_search_words_refresh() ->> 'skipped', 'paused or read-only', 'nor does the word recount');
update customer.search_state set paused = false;
select public.customer_search_index_pass();

select is(public.customer_search_words_refresh() ->> 'started', 'true', 'a due recount starts');
select ok(public.customer_search_words_refresh() ? 'counted', 'each run counts one slice of customers');
do $$ begin for i in 1..400 loop exit when (public.customer_search_words_refresh() ? 'finished'); end loop; end $$;
select is((select recount_started_at from customer.search_state), null, 'the recount ends');
select is((select n from customer.search_words where word = 'zqxglitter'), 2, 'a word counts every customer who has it');
select is((select n from customer.search_words where word = 'necklac' or word = 'necklace' limit 1), 1, '... once per customer');
select is(public.customer_search_words_refresh() ->> 'skipped', 'fresh', 'a finished recount is not run again the same day');
select is(public.customer_search_words_rebuild(), 0, 'the old all-at-once recount only asks for a recount');

select * from finish();
rollback;
