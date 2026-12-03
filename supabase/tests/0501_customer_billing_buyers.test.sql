-- 0501: a buyer is someone in the billing data; every other buyer mark is shown, second (synthetic rows only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid;
begin
  insert into tenants(name, slug) values ('0501 test', 'customer-0501') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into fx values ('tenant', t);
end $$;
create function pg_temp.client(p_phone text) returns customer.clients language sql as $$
  select c.* from customer.clients c join customer.client_phones ph on ph.client_id = c.id
   where ph.tenant_id = (select id from fx where label = 'tenant') and ph.phone = customer.normalize_phone(p_phone) $$;

-- Marked a buyer in BUYER / NON BUYER SOFT only.
select customer_ingest_store('master_buyer_soft', jsonb_build_array(jsonb_build_object('row_key', '9820010101', 'sheet_row', 2, 'payload', jsonb_build_object(
  'BUYER / NON BUYER', 'BUYER', 'CLIENT NAME', 'Synthetic Soft', 'CONTACT NUMBER', '9820010101', 'TYPE OF CLIENT', 'GOLD',
  'FIRST PURCHASE DATE', '05-Jan-2024', 'RECENT PURCHASE DATE', '18-Sep-2026'))), '{"next_row": 3}');
select customer_ingest_apply('master_buyer_soft', 100);
select is((pg_temp.client('9820010101')).segment, 'lead', 'BUYER in BUYER / NON BUYER SOFT alone is no longer a buyer');
select ok((pg_temp.client('9820010101')).buyer_marks @> array['BUYER / NON BUYER SOFT', 'Ticket size in Buyer / non-buyer list'], '... but it is shown where they were marked');
select ok('marked_buyer' = any (customer.client_tags((pg_temp.client('9820010101')).id)), '... with the tag "Marked buyer elsewhere"');
select is((pg_temp.client('9820010101')).last_purchase_at, null, 'the sheet''s purchase dates are not the purchase dates');
select is(customer.current_answer((pg_temp.client('9820010101')).id, 'recent_purchase_date'), '2026-09-18', '... they stay as the sheet wrote them');

-- The same person then appears in the billing data.
select customer_ingest_store('sales_mumbai_2026_2027', jsonb_build_array(jsonb_build_object('row_key', 'row:2', 'sheet_row', 2, 'payload', jsonb_build_object(
  'TAG NO.', 'Z1', 'PARTICULARS', 'GOLD RING', 'SALE DATE', '10/10/2026', 'CUSTOMER', 'Synthetic Soft', 'MOBILE', '9820010101', 'SALS MAN', 'ZZQ'))), '{"next_row": 3}');
select customer_ingest_apply('sales_mumbai_2026_2027', 100);
select is((pg_temp.client('9820010101')).segment, 'buyer', 'a sale in the billing data makes a buyer');
select is(((pg_temp.client('9820010101')).last_purchase_at at time zone 'Asia/Kolkata')::date, '2026-10-10'::date, 'the purchase date comes from the billing data');
select ok(not ('marked_buyer' = any (customer.client_tags((pg_temp.client('9820010101')).id))), 'a buyer has no "Marked buyer elsewhere" tag');

-- SCOT: not LEAD is a buyer; LEAD is not.
select customer_ingest_store('scot_ahd', jsonb_build_array(
  jsonb_build_object('row_key', 'row:2', 'sheet_row', 2, 'payload', '{"TYPE OF CLIENT": "SILVER", "CONTACT NUMBER": "9820010102", "CLIENT NAME": "Synthetic Silver", "SALES PERSON": "ZZQ"}'::jsonb),
  jsonb_build_object('row_key', 'row:3', 'sheet_row', 3, 'payload', '{"TYPE OF CLIENT": "LEAD", "CONTACT NUMBER": "9820010103", "CLIENT NAME": "Synthetic Lead", "SALES PERSON": "ZZQ"}'::jsonb)),
  '{"next_row": 4}');
select customer_ingest_apply('scot_ahd', 100);
select is((pg_temp.client('9820010102')).segment, 'buyer', 'A-SCOT SILVER is a buyer');
select is((pg_temp.client('9820010103')).segment, 'lead', 'A-SCOT LEAD is not');

-- A purchase recorded in JewelOS only.
create temp table c4 as select customer.find_or_create_client((select id from fx where label = 'tenant'), '9820010104', 'Synthetic Walkin', 'walkin', now()) as id;
insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, outcome, result, successful, source)
select (select id from fx where label = 'tenant'), id, now(), 'walk_in', 'in_person', 'visit', 'Visited - Bought', 'positive', true, 'walkin' from c4;
select customer.refresh_client_stats((select id from c4));
select is((select segment from customer.clients where id = (select id from c4)), 'lead', 'a purchase recorded in JewelOS alone is second priority');
select ok((select buyer_marks from customer.clients where id = (select id from c4)) @> array['Purchase recorded in JewelOS'], '... and shown');

-- Everyone was worked out again by the migration.
select ok(not exists (select 1 from customer.clients c where c.merged_into_client_id is null and c.segment = 'buyer'
                        and not exists (select 1 from customer.interactions i where i.client_id = c.id and i.archived_at is null and i.purpose = 'purchase' and customer.is_billing_source(i.source))
                        and not exists (select 1 from customer.client_field_values v where v.client_id = c.id and v.field_key = 'client_category' and customer.is_buyer_list_source(v.source))),
  'no buyer is left without billing data or SCOT');
select ok(exists (select 1 from pg_proc where proname = 'client_buyer_marks'), 'buyer marks are worked out by one function');

select * from finish();
rollback;
