-- 0507 (first 0505): remarks (Do not contact why, Why not bought, Wrong number why) are not cleaned up (synthetic values only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

select is((select count(*)::int from customer.field_catalog where key in ('do_not_contact_reason', 'not_bought_reasons', 'wrong_number_reason') and policy = 'none'), 3,
  'the three remarks are shown as written');
select is((select policy from customer.field_catalog where key = 'wrong_number_call_status'), 'reference', 'Wrong number, call status (a status) is still cleaned up');
select ok(not exists (select 1 from customer.std_board_rows where field_key in ('do_not_contact_reason', 'not_bought_reasons', 'wrong_number_reason')), 'Clean up data no longer lists them');

-- A customer cleaned before the change.
insert into tenants(name, slug) values ('0505 test', 'customer-0505');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0505'), '9820050501', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'not_bought_reasons', 'ZZQ PRICE TOO HIGH', 'walkin', now());
update customer.clients set std_values = std_values || '{"not_bought_reasons": ["Price"]}', std_codes = std_codes || '{"not_bought_reasons": ["not_bought_reasons:price"]}'
 where id = (select id from c);
select customer.recount_dirty_std_values(60);
select ok(not exists (select 1 from customer.std_value_stats where field_key = 'not_bought_reasons'), 'a new remark is not counted for clean-up');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'not_bought_reasons'), '... and never goes to the AI');

-- The background job removes the old cleaned value.
update customer.std_off_fields set values_done = false, last_value_id = null;
select ok((public.customer_std_remarks_off_pass() ->> 'customers')::int >= 1, 'the background job works through the customers');
select ok(not ((select std_values from customer.clients where id = (select id from c)) ? 'not_bought_reasons'), 'the cleaned value is gone');
select customer.refresh_client_answers((select id from c));
select is((select answers ->> 'not_bought_reasons' from customer.client_answers where client_id = (select id from c)), 'ZZQ PRICE TOO HIGH', 'the answer shows what was written');
select is(public.customer_std_remarks_off_pass() ->> 'done', 'true', 'it stops when nothing is left');

select * from finish();
rollback;
