-- 0459: decided spellings count as clean at once; place readings first.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule)
values ('city', 'zz test spelling', 7, 5, 'unmapped', false) on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
insert into customer.std_rules (field_key, input_key, outputs, approved_at) values ('city', 'zz test spelling', '[{"field": "city", "code": "place:mumbai"}]', now());
select ok((select has_rule from customer.std_value_stats where field_key = 'city' and input_key = 'zz test spelling'), 'a decision marks the spelling decided at once');
create temp table j as select customer.enqueue_std_job('city', null, 'test', null) as id;
select is((select priority from customer.std_jobs where id = (select id from j)), 5, 'reading every city answer comes before other fields');

select * from finish();
rollback;
