-- 0508 (first 0504, 0506): Timeline - contacts without a date come last, in their own group; kinds and counts (synthetic customers only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0504 test', 'customer-0504') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK504') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0504 Store', 'S0504') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0504') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0504@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0504 ' || p.name, 'E0504-' || p.name, p.name || '-0504@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- A sheet row without a date: its importer dates the contact when the row was read (here, today).
insert into fx values ('client', customer.find_or_create_client((select id from fx where label = 'tenant'), '9820050401', 'Zzq Asha', 'walkin', now()));
with r as (insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, received_at)
  values ((select id from fx where label = 'tenant'), 'walkin', 'zzq-0504', '{}', 'f0504', 'applied', (select id from fx where label = 'client'), '2026-12-01 09:00+05:30')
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
create temp table tl as select customer_get_timeline_v2((select id from fx where label = 'client')) as r;
select is((select (r ->> 'total')::int from tl), 3, 'every contact is on the timeline');
select is((select (r ->> 'undated')::int from tl), 1, 'the contact from a sheet without a date is counted apart');
select is((select r -> 'entries' -> 0 ->> 'channel' from tl), 'call', 'dated contacts come first, newest first');
select is((select r -> 'entries' -> 2 ->> 'date_given' from tl), 'false', 'the contact without a date comes last, although it was read today');
select is((select r -> 'entries' -> 2 ->> 'source_label' from tl), 'Store walk-in form', '... with the sheet it came from');
select is((select r -> 'entries' -> 1 ->> 'kind' from tl), 'purchase', 'a billing row is a purchase');
select is((select r -> 'counts' ->> 'call' from tl), '1', 'each kind is counted');
select is(jsonb_array_length(customer_get_timeline_v2((select id from fx where label = 'client'), 'purchase') -> 'entries'), 1, 'the timeline filters by kind');
select is(customer_get_timeline_v2((select id from fx where label = 'client'), 'all', 1, 1) -> 'entries' -> 0 ->> 'kind', 'purchase', 'paged by position');
select throws_ok(format('select customer_get_timeline_v2(%L, %L)', (select id from fx where label = 'client'), 'gifts'), '22023', 'Unknown kind of contact', 'an unknown kind is refused');
select pg_temp.sign_in('staff');
select throws_ok(format('select customer_get_timeline_v2(%L)', (select id from fx where label = 'client')), '42501', 'Section access denied', 'someone without CRM access is refused');

select * from finish();
rollback;
