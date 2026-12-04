-- 0509: a value written in the wrong field moves to its own field by rule (synthetic customers only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create function pg_temp.eval(p_field text, p_written text) returns jsonb language sql as $$
  select customer.std_engine_eval(p_field, customer.std_key(p_written)) $$;
select customer.std_seed('community', 'Zzqcatholic', '{}');
select customer.std_seed('occupation', 'Zzqchemist', '{}');

select is(customer.std_engine_version(), 5, 'engine version 5: every spelling is looked at again');
select is(pg_temp.eval('beverage', 'ZZQCATHOLIC') -> 'outputs' -> 0 ->> 'field', 'community', 'a community written as a beverage moves to Community');
select is(pg_temp.eval('community', 'Zzqchemist') -> 'outputs' -> 0 ->> 'code', 'occupation:zzqchemist', 'an occupation written as a community moves to Occupation');
select is(pg_temp.eval('snack', 'Mumbai') -> 'outputs' -> 0 ->> 'field', 'city', 'a place written as a snack moves to City');
select is(pg_temp.eval('beverage', 'Ring') ->> 'outcome', 'review', 'a value of several other fields waits for a person, never the AI');
select is(pg_temp.eval('beverage', 'Tea') ->> 'method', 'saved_spelling', 'the field''s own values come first');

-- Applied to a customer: the value is kept as written and shown in its own field.
insert into tenants(name, slug) values ('0509 test', 'customer-0509');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0509'), '9820050901', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'beverage', 'ZZQCATHOLIC', 'walkin', now());
select customer.recount_dirty_std_values(60);
-- An earlier AI decision called it not a real value.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('beverage', 'zzqcatholic', '[{"field": "beverage", "status": "invalid"}]', 'approved', 'ai', now());
update customer.std_value_stats set status = 'invalid', has_rule = true where field_key = 'beverage' and input_key = 'zzqcatholic';
update customer.std_ai_settings set rules_auto = true;
select public.customer_std_rules_pass();
select is((select proposed_by from customer.std_rules where field_key = 'beverage' and input_key = 'zzqcatholic' and status = 'approved'), 'rule',
  'the rules replace the AI''s "not a real value"');
select customer.process_std_jobs(10000);
select customer.refresh_client_answers((select id from c));
select ok((select std_values -> 'community' from customer.clients where id = (select id from c))::text ilike '%zzqcatholic%', 'the customer''s Community now holds it');
select ok(exists (select 1 from customer.client_field_values where client_id = (select id from c) and field_key = 'beverage' and value = 'ZZQCATHOLIC'), 'what was written is kept');
-- A customer moved earlier but never shown (before this fix) is shown by the background job.
update customer.clients set std_values = std_values - 'community', std_codes = std_codes - 'community' where id = (select id from c);
update customer.std_cross_reproject set last_client = null, done_at = null;
select ok((public.customer_std_cross_reproject_pass() ->> 'customers')::int >= 1, 'the background job shows earlier moved values');
select ok((select std_values -> 'community' from customer.clients where id = (select id from c))::text ilike '%zzqcatholic%', '... in their own field');

-- A person's decision is never replaced.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('snack', 'zzqmumbai shop', '[{"field": "snack", "status": "invalid"}]', 'approved', 'person', now());
select ok(not customer.std_ai_status_rule('snack', 'zzqmumbai shop'), 'a person''s "not a real value" is not looked at again');
select ok(customer.std_ai_status_rule('beverage', 'zzqcatholic') = false, '... and the replaced AI decision is no longer in force');

select * from finish();
rollback;
