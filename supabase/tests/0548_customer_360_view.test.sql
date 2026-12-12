-- 0508 (first 0548, 0506): Timeline - contacts without a date come last, in their own group; kinds and counts (synthetic customers only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0548 test', 'customer-0548') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK504') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0548 Store', 'S0548') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0548') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0548@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0548 ' || p.name, 'E0548-' || p.name, p.name || '-0548@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- A sheet row without a date: its importer dates the contact when the row was read (here, today).
insert into fx values ('client', customer.find_or_create_client((select id from fx where label = 'tenant'), '9820054801', 'Zzq Asha', 'walkin', now()));
with r as (insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, received_at)
  values ((select id from fx where label = 'tenant'), 'walkin', 'zzq-0548', '{}', 'f0548', 'applied', (select id from fx where label = 'client'), '2026-12-01 09:00+05:30')
  returning id)
insert into fx select 'row', id from r;
select customer.record_interaction((select id from fx where label = 'client'), jsonb_build_object('occurred_at', '2026-12-01 09:00+05:30',
  'channel', 'walk_in', 'direction', 'in_person', 'purpose', 'visit', 'source', 'walkin', 'source_row', (select id from fx where label = 'row'), 'successful', true));
-- Two dated contacts, both older than the day the sheet was read.
select customer.record_interaction((select id from fx where label = 'client'), jsonb_build_object('occurred_at', '2025-03-01 11:00+05:30',
  'channel', 'call', 'direction', 'outbound', 'purpose', 'follow_up', 'source', 'runo', 'successful', true));
select customer.record_interaction((select id from fx where label = 'client'), jsonb_build_object('occurred_at', '2024-06-10 00:00+05:30',
  'channel', 'software', 'direction', 'in_person', 'purpose', 'purchase', 'source', 'sales_mumbai_2024_2025', 'successful', true));

select pg_temp.sign_in('boss');
create function pg_temp.tl(p_sort text, p_offset int default 0, p_limit int default 50) returns jsonb language sql as $$
  select customer_get_timeline_v2((select id from fx where label = 'client'), 'all', p_offset, p_limit, p_sort) $$;
select is(pg_temp.tl('earliest') -> 'entries' -> 0 ->> 'kind', 'purchase', 'earliest first starts with the oldest contact');
select is(pg_temp.tl('earliest') -> 'entries' -> 2 ->> 'date_given', 'false', 'a contact without a date stays last in either order');
select is(pg_temp.tl('earliest', 1, 1) -> 'entries' -> 0 ->> 'channel', 'call', 'the order is applied before the page is cut');
select is(pg_temp.tl('latest') -> 'entries' -> 0 ->> 'channel', 'call', 'latest first starts with the newest dated contact');
select is(pg_temp.tl('latest') ->> 'sort', 'latest', 'the order is returned');
select throws_ok($$ select pg_temp.tl('random') $$, '22023', null, 'an unknown order is refused');
select is((pg_temp.tl('latest') -> 'journey' ->> 'purchases')::int, 1, 'the journey counts purchases over the whole history');
select is((pg_temp.tl('latest') -> 'journey' ->> 'first_contact_at')::timestamptz, '2024-06-10 00:00+05:30'::timestamptz, '... and knows the first dated contact');
select is((pg_temp.tl('latest') -> 'journey' ->> 'calls_reached')::int, 1, '... and calls that reached the customer');

-- Each person's view.
select is(customer_view_prefs(), '{}'::jsonb, 'nothing chosen yet');
select customer_view_prefs_save('{"hidden": ["products"], "order": ["family", "contact"], "timeline_sort": "earliest", "default_tab": "activity", "junk": 1}');
select is(customer_view_prefs(), '{"hidden": ["products"], "order": ["family", "contact"], "timeline_sort": "earliest", "default_tab": "activity"}'::jsonb, 'the view is kept, unknown keys dropped');
select throws_ok($$ select customer_view_prefs_save('{"hidden": ["<script>"]}') $$, '22023', null, 'a malformed section is refused');
select pg_temp.sign_in('staff');
select throws_ok($$ select customer_view_prefs() $$, '42501', null, 'someone without CRM access has no view');
select pg_temp.sign_in('boss');

-- Sources.
create temp table src as select customer_sources_summary((select client_code from customer.clients where id = (select id from fx where label = 'client'))) as j;
select ok((select j from src) @> '[{"source": "walkin", "rows": 1}]', 'each source shows its sheet rows');
select ok((select j from src) @> '[{"source": "runo", "contacts": 1}]', '... and its contacts');
select ok(jsonb_array_length((select j from src)) >= 3, 'every source that holds something is listed');
select throws_ok($$ select customer_sources_summary('MKC-NOPE') $$, 'P0002', null, 'an unknown customer is not found');

select * from finish();
rollback;
