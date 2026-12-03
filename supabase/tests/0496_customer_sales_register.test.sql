-- 0496: the sales register and SCOT tabs (synthetic rows only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid;
begin
  insert into tenants(name, slug) values ('0496 test', 'customer-0496') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into fx values ('tenant', t);
end $$;
create function pg_temp.client(p_phone text) returns customer.clients language sql as $$
  select c.* from customer.clients c join customer.client_phones ph on ph.client_id = c.id
   where ph.tenant_id = (select id from fx where label = 'tenant') and ph.phone = customer.normalize_phone(p_phone) $$;
create function pg_temp.sale(p_row integer, p_tag text, p_product text, p_date text, p_name text, p_mobile text, p_salesman text) returns jsonb language sql as $$
  select jsonb_build_object('row_key', 'row:' || p_row, 'sheet_row', p_row, 'payload', jsonb_strip_nulls(jsonb_build_object(
    'TAG NO.', p_tag, 'PARTICULARS', p_product, 'SALE DATE', p_date, 'CUSTOMER', p_name, 'MOBILE', p_mobile, 'SALS MAN', p_salesman))) $$;
create function pg_temp.purchases(p_phone text) returns bigint language sql as $$
  select count(*) from customer.interactions where client_id = (pg_temp.client(p_phone)).id and purpose = 'purchase' and archived_at is null $$;
create function pg_temp.items(p_phone text) returns text language sql as $$
  select string_agg(p.product_code || ' ' || p.product_category, ', ' order by p.product_code)
    from customer.interaction_products p join customer.interactions i on i.id = p.interaction_id
   where p.client_id = (pg_temp.client(p_phone)).id and i.archived_at is null $$;

select ok(exists (select 1 from customer.source_tables where source = 'sales_mumbai_2026_2027' and importer = 'sales_register' and not one_time and scheduled),
  'the live sales tab is read on schedule');
select ok((select one_time from customer.source_tables where source = 'sales_mumbai_2020_2024'), 'an old sales tab is read once');

select customer_ingest_store('sales_mumbai_2026_2027', jsonb_build_array(
  pg_temp.sale(2, 'A1001', 'GOLD RING', '05/04/2026', 'Synthetic Mehta', '9820096001', 'ZZQ SALESMAN'),
  pg_temp.sale(3, 'A1002', 'DIAMOND EARRINGS', '05/04/2026', 'Synthetic Mehta', '9820096001', 'ZZQ SALESMAN'),
  pg_temp.sale(4, 'A1003', 'GOLD CHAIN', '20/11/2026', 'Synthetic Mehta', '919820096001', 'ZZQ SALESMAN'),
  pg_temp.sale(5, 'B200', 'NOSE PIN', '01/12/2026', 'Synthetic Nonumber', '0', 'ZZQ OTHER'),
  pg_temp.sale(6, 'B201', 'BANGLE', '02/12/2026', 'Synthetic Nonumber', '0', 'ZZQ OTHER'),
  pg_temp.sale(7, 'B202', 'RING', 'not a date', 'Synthetic Bad', '9820096009', 'ZZQ OTHER')), '{"next_row": 8}');
select is(customer_ingest_apply('sales_mumbai_2026_2027', 100) - 'pending', '{"applied": 5, "rejected": 1}'::jsonb, 'every row with a sale date applies');
select is((select reject_reason from customer.ingest_rows where source = 'sales_mumbai_2026_2027' and sheet_row = 7), 'No sale date', 'a sale without a date is not guessed');

select is((pg_temp.client('9820096001')).segment, 'buyer', 'a sale makes a buyer');
select is(pg_temp.purchases('9820096001'), 2::bigint, 'one purchase per customer and day (two items on 5 April are one visit)');
select is(pg_temp.items('9820096001'), 'A1001 GOLD RING, A1002 DIAMOND EARRINGS, A1003 GOLD CHAIN', 'every item is a product bought, with its tag');
select is(((pg_temp.client('9820096001')).first_purchase_at at time zone 'Asia/Kolkata')::date, '2026-04-05'::date, 'the first purchase date is the sale date (dd/mm/yyyy)');
select is(((pg_temp.client('9820096001')).last_purchase_at at time zone 'Asia/Kolkata')::date, '2026-11-20'::date, '... and the latest');
select is((select count(*) from customer.client_phones where client_id = (pg_temp.client('9820096001')).id), 1::bigint, 'a 91-prefixed mobile is the same number');
select ok(exists (select 1 from customer.client_field_values where client_id = (pg_temp.client('9820096001')).id and field_key = 'salesperson' and value = 'ZZQ SALESMAN'),
  'SALS MAN fills Salesperson');
select ok(exists (select 1 from customer.client_field_values where client_id = (pg_temp.client('9820096001')).id and field_key = 'bought_categories' and value = 'DIAMOND EARRINGS'),
  'PARTICULARS fills Bought categories');
select is((select staff_name from customer.interactions where client_id = (pg_temp.client('9820096001')).id order by occurred_at limit 1), 'ZZQ SALESMAN', 'the purchase names the salesman');
select is((select count(distinct client_id) from customer.ingest_rows where source = 'sales_mumbai_2026_2027' and sheet_row in (5, 6)), 1::bigint,
  'rows without a number and the same name are one customer');

-- A live row edited, and one removed.
select customer_ingest_store('sales_mumbai_2026_2027', jsonb_build_array(
  pg_temp.sale(4, 'A1003', 'GOLD NECKLACE', '21/11/2026', 'Synthetic Mehta', '9820096001', 'ZZQ SALESMAN')), '{"next_row": 8}');
select customer_ingest_apply('sales_mumbai_2026_2027', 100);
select is(pg_temp.items('9820096001'), 'A1001 GOLD RING, A1002 DIAMOND EARRINGS, A1003 GOLD NECKLACE', 'an edited row replaces its item');
select is(pg_temp.purchases('9820096001'), 2::bigint, '... and a purchase left without items is archived');
select customer.remove_source_row((select id from customer.ingest_rows where source = 'sales_mumbai_2026_2027' and sheet_row = 3));
select is(pg_temp.items('9820096001'), 'A1001 GOLD RING, A1003 GOLD NECKLACE', 'a removed row takes its item');

-- SCOT, this layout.
select customer_ingest_store('scot_mumbai', jsonb_build_array(
  jsonb_build_object('row_key', 'row:2', 'sheet_row', 2, 'payload', '{"TYPE OF CLIENT": "GOLD", "CONTACT NUMBER": "9820096101", "CLIENT NAME": "Synthetic Gold", "SALES PERSON": "ZZQ SALESMAN"}'::jsonb),
  jsonb_build_object('row_key', 'row:3', 'sheet_row', 3, 'payload', '{"TYPE OF CLIENT": "LEAD", "CONTACT NUMBER": "9820096102", "CLIENT NAME": "Synthetic Lead", "SALES PERSON": "ZZQ SALESMAN"}'::jsonb)),
  '{"next_row": 4}');
select is(customer_ingest_apply('scot_mumbai', 100) - 'pending', '{"applied": 2, "rejected": 0}'::jsonb, 'SCOT rows apply');
select is(customer.current_answer((pg_temp.client('9820096101')).id, 'client_category'), 'GOLD', 'TYPE OF CLIENT is the ticket size');
select is((pg_temp.client('9820096102')).segment, 'lead', 'LEAD is not a ticket size and does not make a buyer');

select * from finish();
rollback;
