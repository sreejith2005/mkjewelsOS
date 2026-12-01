-- 0481: Seen tags are shown as written and never sent to the AI; saving AI answers waits for a busy row.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is((select policy from customer.field_catalog where key = 'seen_tags'), 'none', 'Seen tags are not cleaned up');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'seen_tags'), '... nothing waits for the AI');

insert into tenants(name, slug) values ('0481 test', 'customer-0481');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0481'), '9820081001', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'seen_tags', 'Zzq Ring #4411', 'walkin', now());
select customer.recount_dirty_std_values(60);
select ok(not exists (select 1 from customer.std_value_stats where field_key = 'seen_tags'), 'a new answer is not counted for clean-up');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'seen_tags'), '... and not queued for the AI');
select customer.refresh_client_answers((select id from c));
select is((select answers ->> 'seen_tags' from customer.client_answers where client_id = (select id from c)), 'Zzq Ring #4411', 'the answer shows what was written');

select is((select policy from customer.field_catalog where key = 'bought_tags'), 'none', 'Bought tags stay off');
select ok((select proconfig @> array['lock_timeout=30s'] from pg_proc where oid = 'public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure),
  'saving AI answers waits up to 30 seconds for a busy customer');

select is((select label from customer.field_catalog where key = 'employee'), 'Staff (in Users)', 'the Users match is labelled Staff');

select * from finish();
rollback;
