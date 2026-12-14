-- 0552: leads without a phone number are deleted in batches with their records kept 30 days; everyone else stays (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; v uuid; k record; fam uuid;
begin
  insert into tenants(name, slug) values ('0552 test', 'customer-0552') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK552');
  -- Each starts with a number (the way customers are made) and loses it below where the case has none.
  for k in select * from (values ('gone', '9820055201'), ('gone_contacts', '9820055202'), ('client', '9820055203'), ('has_phone', '9820055204'),
                                 ('family_a', '9820055205'), ('family_b', '9820055206'), ('follow_up', '9820055207'), ('billing', '9820055208'),
                                 ('account_list_first', '9820055209'), ('v2', '9820055210')) x(l, p) loop
    v := customer.find_or_create_client(t, k.p, 'Purgo ' || k.l, 'walkin', now() - interval '10 days');
    insert into fx values (k.l, v);
  end loop;
  delete from customer.client_phones_all where client_id in (select id from fx where label <> 'has_phone');
  update customer.clients_all set segment = 'lead' where id in (select id from fx);
  update customer.clients_all set segment = 'buyer' where id = (select id from fx where label = 'client');
  update customer.clients_all set book = 'v2' where id = (select id from fx where label = 'v2');
  update customer.clients_all set first_source = 'software_account_list' where id = (select id from fx where label = 'account_list_first');
  select household_id into fam from customer.clients_all where id = (select id from fx where label = 'family_a');
  update customer.clients_all set household_id = fam where id = (select id from fx where label = 'family_b');
  insert into customer.follow_ups_all (tenant_id, client_id, kind, due_at, status, book)
  select t, id, 'call_later', now() + interval '1 day', 'pending', 'main' from fx where label = 'follow_up';
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
  select t, 'software', '0552-b', '{}'::jsonb, 'x', 'applied', id from fx where label = 'billing';
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
  select t, 'runo', '0552-g', '{"Name": "Purgo gone"}'::jsonb, 'y', 'applied', id from fx where label = 'gone';
  perform customer.set_field_value((select id from fx where label = 'gone'), 'feedback', 'zqpurge note', 'runo', now() - interval '9 days');
  insert into customer.interactions_all (tenant_id, client_id, channel, direction, purpose, occurred_at, source, book)
  select t, id, 'call', 'outbound', 'follow_up', now() - interval '8 days', 'runo', 'main' from fx where label = 'gone_contacts';
end $$;

create function pg_temp.alive(p text) returns boolean language sql as $$ select exists (select 1 from customer.clients_all where id = (select id from fx where label = p)) $$;
create function pg_temp.mine() returns int language sql as $$ select count(*)::int from customer.purge_no_phone_ids() x where x in (select id from fx) $$;

select is(pg_temp.mine(), 2, 'two of the test customers would be deleted');
select is(customer.purge_no_phone_batch(), '{"skipped": "not started"}'::jsonb, 'nothing is deleted before the start');
select throws_ok($$ select customer.purge_no_phone_start(-1) $$, '22023', null, 'the start needs the number from the preview');
select ok((customer.purge_no_phone_preview() ->> 'total')::int >= 2, 'the preview counts them');
select customer.purge_no_phone_start((customer.purge_no_phone_preview() ->> 'total')::int);
select ok((customer.purge_no_phone_batch(1000) ->> 'deleted')::int >= 0, 'a batch runs');
do $$ begin for i in 1..50 loop exit when customer.purge_no_phone_batch(1000) ? 'finished'; end loop; end $$;

select ok(not pg_temp.alive('gone'), 'a lead with no number is deleted');
select ok(not pg_temp.alive('gone_contacts'), '... also with past contacts');
select ok(pg_temp.alive('client'), 'a client who bought stays');
select ok(pg_temp.alive('has_phone'), 'a lead with a number stays');
select ok(pg_temp.alive('family_a') and pg_temp.alive('family_b'), 'family members stay');
select ok(pg_temp.alive('follow_up'), 'a lead with an open follow-up stays');
select ok(pg_temp.alive('billing') and pg_temp.alive('account_list_first'), 'anyone from the billing software stays');
select ok(pg_temp.alive('v2'), 'CRM V2 customers stay');
select ok((select snapshot -> 'field_values' @> '[{"value": "zqpurge note"}]' from customer.purged_clients where client_id = (select id from fx where label = 'gone')), 'their records are kept');
select ok(exists (select 1 from customer.ingest_rows where row_key = '0552-g' and client_id is null), 'their sheet row stays, without the customer');
select ok(not exists (select 1 from customer.search_facts_all where client_id = (select id from fx where label = 'gone')), 'search forgets them');
select ok((customer.purge_no_phone_status() ->> 'finished_at') is not null, 'the job ends when no one is left');

select * from finish();
rollback;
