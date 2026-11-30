-- 0465: PIN codes and addresses fill places, never overwrite, keep originals.
-- Synthetic customers; PIN codes from the India Post directory.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

select ok((select count(*) from customer.pincodes where source = 'india_post') > 19000, 'the India Post directory is loaded');
select is((select district from customer.pincodes where pincode = '400050'), 'Mumbai Suburban', 'a PIN code with one district keeps it');
select is((select district from customer.pincodes where pincode = '362620'), null, 'a PIN code over several districts keeps none');
select ok(cardinality(customer.ref_lookup('place', 'mumbai')) = 1, 'the Mumbai district does not make the city Mumbai ambiguous');

insert into tenants(name, slug) values ('0465 test', 'customer-0465');
create temp table fx(label text primary key, id uuid);
create function pg_temp.client(p_label text, p_phone text) returns void language sql as $$
  insert into fx values (p_label, customer.find_or_create_client((select id from tenants where slug = 'customer-0465'), p_phone, 'Synthetic ' || p_label, 'walkin', now())) $$;
create function pg_temp.answer(p_label text, p_field text, p_value text) returns void language sql as $$
  select customer.set_field_value((select id from fx where label = p_label), p_field, p_value, 'walkin', now()) $$;
create function pg_temp.c(p_label text) returns customer.clients language sql as $$
  select * from customer.clients where id = (select id from fx where label = p_label) $$;

select pg_temp.client('pin', '9820065001');
select pg_temp.answer('pin', 'pincode', '400050');
select pg_temp.client('addr', '9820065002');
select pg_temp.answer('addr', 'address', 'Flat 4, Sunshine Apartments, Near Station, Andheri West, Mumbai 400 058');
select pg_temp.client('area', '9820065003');
select pg_temp.answer('area', 'city', 'Mumbai');
select pg_temp.answer('area', 'address', '12 Shanti Nagar, Borivali West');
select pg_temp.client('other', '9820065004');
select pg_temp.answer('other', 'city', 'Pune');
select pg_temp.answer('other', 'address', 'Andheri, near the lake');
select pg_temp.client('conflict', '9820065005');
select pg_temp.answer('conflict', 'state', 'Gujarat');
select pg_temp.answer('conflict', 'pincode', '400050');
select pg_temp.client('many', '9820065006');
select pg_temp.answer('many', 'pincode', '362620');

select ok((select count(*) from customer.place_queue where client_id in (select id from fx)) = 6, 'customers with place answers wait for the enrichment');
select public.customer_process_place_queue();
select ok(not exists (select 1 from customer.place_queue where client_id in (select id from fx)), '... and are done');

select is((pg_temp.c('pin')).district, 'Mumbai Suburban', 'PIN code 400050: district');
select is(coalesce((pg_temp.c('pin')).state, '-') || '|' || coalesce((pg_temp.c('pin')).country, '-'), 'Maharashtra' || '|' || 'India', '... state and country from the district');
select is((pg_temp.c('pin')).city, null, '... and no city: a PIN code does not decide a city');

select is((pg_temp.c('addr')).pincode, '400058', 'a PIN code written inside the address is found');
select is(coalesce((pg_temp.c('addr')).locality, '-') || '|' || coalesce((pg_temp.c('addr')).city, '-'), 'Andheri' || '|' || 'Mumbai', '... and the area and city it names');
select is((select count(*) from customer.client_field_values where client_id = (select id from fx where label = 'addr') and field_key = 'address'
             and value like 'Flat 4, Sunshine Apartments%'), 1::bigint, 'the address is kept as written');

select is(coalesce((pg_temp.c('area')).city, '-') || '|' || coalesce((pg_temp.c('area')).locality, '-'), 'Mumbai' || '|' || 'Borivali', 'city Mumbai and the area from the address together');
select is(coalesce((pg_temp.c('other')).city, '-') || '|' || coalesce((pg_temp.c('other')).locality, '-'), 'Pune' || '|' || '-', 'an area of another city is not added');

select is((pg_temp.c('conflict')).state, 'Gujarat', 'a written state is never overwritten');
select is((pg_temp.c('conflict')).std_status ->> 'state', 'conflict', '... a different PIN code state shows as a conflict');
select is(coalesce((pg_temp.c('many')).district, '-') || '|' || coalesce((pg_temp.c('many')).state, '-'), '-' || '|' || 'Gujarat', 'a PIN code over several districts gives the state only');

-- A changed answer works the derived ones out again.
select customer.set_field_value((select id from fx where label = 'pin'), 'pincode', '380015', 'walkin', now() + interval '1 day');
select public.customer_process_place_queue();
select is(coalesce((pg_temp.c('pin')).district, '-') || '|' || coalesce((pg_temp.c('pin')).state, '-'), 'Ahmadabad' || '|' || 'Gujarat', 'a new PIN code replaces what was worked out');

select * from finish();
rollback;
