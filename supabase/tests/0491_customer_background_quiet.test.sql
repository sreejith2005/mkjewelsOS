-- 0491: background clean-up gives way by day and uses an index for comma-separated answers (synthetic data).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

select is((select array_agg(k order by k) from unnest(customer.std_part_keys('beverage', 'Tea, Coffee')) k), array['beverage:coffee', 'beverage:tea', 'beverage:tea coffee'], 'every part of an answer, and the whole answer');
select ok(exists (select 1 from pg_indexes where indexname = 'client_field_values_part_keys_idx'), 'the parts are indexed');
select ok(customer.quiet_hours() is not null, 'quiet hours are known');
select ok(position('app_busy(2)' in pg_get_functiondef('customer.process_std_jobs(integer)'::regprocedure)) > 0, 'applying fixes stops between steps when people use the app');
select ok(position('app_busy(2)' in pg_get_functiondef('customer.recount_dirty_std_values(integer)'::regprocedure)) > 0, '... and so does the small recount');

-- Applying a fix still finds the answers of a comma-separated field.
insert into tenants(name, slug) values ('0491 test', 'customer-0491');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0491'), '9820091001', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'beverage', 'Zzqchai, Coffee', 'walkin', now());
select customer.recount_std_value('beverage', 'zzqchai');
select is((select customers from customer.std_value_stats where field_key = 'beverage' and input_key = 'zzqchai'), 1, 'a part of a comma-separated answer is counted');
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('beverage', 'zzqchai', '[{"field": "beverage", "code": "beverage:tea"}]', 'approved', 'person', now());
select customer.enqueue_std_job('beverage', 'zzqchai', 'rule', null);
select customer.process_std_jobs(30);
select ok((select std_codes -> 'beverage' from customer.clients where id = (select id from c)) @> '"beverage:tea"', 'a fix reaches the customer through the index');

select * from finish();
rollback;
