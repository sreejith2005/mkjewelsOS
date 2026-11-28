-- 0458: a decision runs before the first reading of a whole field; "To review" shows only read values.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

insert into tenants(name, slug) values ('0458 test', 'customer-0458');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0458'), '9820058001', 'Synthetic', 'master_sheet', now()) as id;
select customer.set_field_value((select id from c), 'city', 'Airoli Sector 3', 'master_sheet', now());
delete from customer.std_jobs;
insert into customer.std_jobs (field_key, reason) values ('city', 'a whole-field reading');
insert into customer.std_rules (field_key, input_key, outputs, approved_at) values ('city', 'airoli sector 3', '[{"field": "city", "code": "place:navi-mumbai"}]', now());
select customer.enqueue_std_job('city', 'airoli sector 3', 'rule', null);
select is((select priority from customer.std_jobs where input_key = 'airoli sector 3'), 10, 'a decision has a higher priority');

-- Run one batch: the decision's job goes first.
select customer.run_std_job_batch((select id from customer.std_jobs where status in ('pending', 'running') order by priority desc, created_at limit 1), 500);
select is((select status from customer.std_jobs where input_key = 'airoli sector 3'), 'done', 'the decision ran first');
select is((select city from customer.clients where id = (select id from c)), 'Navi Mumbai', '... and the customer shows it');

update customer.std_value_stats set status = 'pending', has_rule = false where field_key = 'city' and input_key = 'airoli sector 3';
select is((select count(*) from customer.std_value_stats s where s.field_key = 'city' and s.status in ('unmapped', 'ambiguous', 'wrong_field')
             and not s.has_rule and s.input_key = 'airoli sector 3'), 0::bigint, 'a value still waiting to be read is not offered for review');

select * from finish();
rollback;
