-- 0460: skipped answers and customers are tried again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

insert into tenants(name, slug) values ('0460 test', 'customer-0460');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0460'), '9820060001', 'Synthetic', 'master_sheet', now()) as id;
select customer.set_field_value((select id from c), 'city', 'BOMBAY', 'master_sheet', now());
-- As if a deadlock had skipped this customer: the raw value is back on the column.
update customer.clients set city = 'BOMBAY' where id = (select id from c);
insert into customer.std_retry (kind, item_id, field_key) select 'customer', id, 'city' from c;
select is(customer.run_std_retries(10), 1, 'the skipped customer is tried again');
select is((select city from customer.clients where id = (select id from c)), 'Mumbai', '... and now shows the standardized city');

select * from finish();
rollback;
