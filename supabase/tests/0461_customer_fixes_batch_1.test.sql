-- 0461: imports never wait on the shared count rows; spellings are searchable;
-- places carry their path.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into tenants(name, slug) values ('0461 test', 'customer-0461');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0461'), '9820061001', 'Synthetic', 'master_sheet', now()) as id;
select customer.set_field_value((select id from c), 'city', 'Zzqville East', 'master_sheet', now());

select ok(not exists (select 1 from customer.std_value_stats where field_key = 'city' and input_key = 'zzqville east'),
  'an import does not write the shared count row');
select ok(exists (select 1 from customer.std_dirty where field_key = 'city' and input_key = 'zzqville east'), '... it only marks it');
select is(customer.recount_dirty_std_values(1000) > 0, true, 'the recount runs');
select is((select customers from customer.std_value_stats where field_key = 'city' and input_key = 'zzqville east'), 1, '... and counts it');
select is(customer.ref_path((select id from customer.ref_values where domain = 'place' and code = 'mumbai')) like 'Mumbai, %', true,
  'a place shows its path');

select * from finish();
rollback;
