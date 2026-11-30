-- 0474: Bought tags are shown as written and never sent to the AI.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select is((select policy from customer.field_catalog where key = 'bought_tags'), 'none', 'Bought tags are not cleaned up');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'bought_tags'), '... nothing waits for the AI');

insert into tenants(name, slug) values ('0474 test', 'customer-0474');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0474'), '9820074001', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'bought_tags', 'Zzq Ring #4411', 'walkin', now());
select customer.recount_dirty_std_values(60);
select ok(not exists (select 1 from customer.std_value_stats where field_key = 'bought_tags'), 'a new answer is not counted for clean-up');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'bought_tags'), '... and not queued for the AI');
select customer.refresh_client_answers((select id from c));
select is((select answers ->> 'bought_tags' from customer.client_answers where client_id = (select id from c)), 'Zzq Ring #4411', 'the answer shows what was written');

select * from finish();
rollback;
