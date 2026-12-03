-- 0498: many customers buy on the same day; an item listed twice is one item (synthetic rows only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid;
begin
  insert into tenants(name, slug) values ('0498 test', 'customer-0498') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into fx values ('tenant', t);
end $$;
create function pg_temp.client(p_phone text) returns customer.clients language sql as $$
  select c.* from customer.clients c join customer.client_phones ph on ph.client_id = c.id
   where ph.tenant_id = (select id from fx where label = 'tenant') and ph.phone = customer.normalize_phone(p_phone) $$;
create function pg_temp.sale(p_row integer, p_tag text, p_product text, p_name text, p_mobile text) returns jsonb language sql as $$
  select jsonb_build_object('row_key', 'row:' || p_row, 'sheet_row', p_row, 'payload', jsonb_build_object(
    'TAG NO.', p_tag, 'PARTICULARS', p_product, 'SALE DATE', '07/06/2026', 'CUSTOMER', p_name, 'MOBILE', p_mobile, 'SALS MAN', 'ZZQ SALESMAN')) $$;

select customer_ingest_store('sales_mumbai_2026_2027', jsonb_build_array(
  pg_temp.sale(2, 'C1', 'GOLD RING', 'Synthetic One', '9820098001'),
  pg_temp.sale(3, 'C2', 'GOLD CHAIN', 'Synthetic Two', '9820098002'),
  pg_temp.sale(4, 'C3', 'BANGLE', 'Synthetic Three', '9820098003'),
  pg_temp.sale(5, 'C3', 'BANGLE', 'Synthetic Three', '9820098003')), '{"next_row": 6}');
select is(customer_ingest_apply('sales_mumbai_2026_2027', 100) - 'pending', '{"applied": 4, "rejected": 0}'::jsonb, 'three customers on the same day, and an item listed twice: every row applies');
select is((pg_temp.client('9820098002')).segment, 'buyer', 'the second customer of the day is a buyer');
select is((pg_temp.client('9820098003')).segment, 'buyer', '... and the third');
select is((select count(*) from customer.interactions where source = 'sales_mumbai_2026_2027' and purpose = 'purchase'
             and client_id in ((pg_temp.client('9820098001')).id, (pg_temp.client('9820098002')).id, (pg_temp.client('9820098003')).id)), 3::bigint,
  'one purchase each');
select is((select count(*) from customer.interaction_products where client_id = (pg_temp.client('9820098003')).id), 1::bigint, 'an item listed twice is one item');

-- A purchase of the first run (tab and day only) is renamed.
select ok(not exists (select 1 from customer.interactions where source = 'sales_mumbai_2026_2027' and external_ref ~ '^sales_mumbai_2026_2027:\d{4}-\d{2}-\d{2}$'),
  'every purchase is named by tab, customer and day');

select * from finish();
rollback;
