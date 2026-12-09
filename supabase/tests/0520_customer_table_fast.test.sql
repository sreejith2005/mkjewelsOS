-- 0520: the Client database table and its filter lists stay fast at production size (synthetic customers only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0520 test', 'customer-0520') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK520') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0520 Store', 'S0520') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0520') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0520@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0520 ' || p.name, 'E0520-' || p.name, p.name || '-0520@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Three customers: in Andheri (under Mumbai), in Mumbai, and one whose city is still as written.
do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; b uuid; c uuid;
begin
  a := customer.find_or_create_client(t, '9820052001', 'Zzq Asha', 'walkin', now());
  b := customer.find_or_create_client(t, '9820052002', 'Zzq Bina', 'walkin', now());
  c := customer.find_or_create_client(t, '9820052003', 'Zzq Chitra', 'walkin', now());
  update customer.clients set franchise_group_id = (select id from franchise_groups where code = 'MK520') where id in (a, b, c);
  update customer.clients set std_codes = std_codes || '{"city": "place:mumbai-andheri"}' where id = a;
  update customer.clients set std_codes = std_codes || '{"city": "place:mumbai"}' where id = b;
  perform customer.set_field_value(c, 'city', 'ZZQ NAGAR', 'walkin', now());
  -- A second name on Asha's number.
  insert into customer.client_names (tenant_id, client_id, name, name_key) values (t, a, 'Zzq Kusum Rao', customer.name_key('Zzq Kusum Rao'));
  insert into fx values ('a', a), ('b', b), ('c', c);
end $$;

select pg_temp.sign_in('boss');
create function pg_temp.total(p_filter text) returns integer language sql as $$
  select (public.customer_table(jsonb_build_object('columns', jsonb_build_array('name'), 'q', 'zzq', 'filter', jsonb_build_object('match', 'all', 'items', jsonb_build_array(p_filter::jsonb)))) ->> 'total')::integer $$;

-- 2. A standard value covers the values under it.
select is(pg_temp.total('{"field": "city", "op": "is_any_of", "value": ["place:mumbai"]}'), 2, 'Mumbai finds the customers in Mumbai and in Andheri');
select is(pg_temp.total('{"field": "city", "op": "is_none_of", "value": ["place:mumbai"]}'), 1, '"is none of" leaves them out');
-- 3. An answer as written.
select is(pg_temp.total('{"field": "city", "op": "is_any_of", "value": ["@zzq nagar"]}'), 1, 'an answer as written is found');
-- 4. Fields read through a query per customer.
select is(pg_temp.total('{"field": "phone", "op": "contains", "value": "5200"}'), 3, 'Phone contains');
select is(pg_temp.total('{"field": "phone", "op": "not_contains", "value": "52001"}'), 2, 'Phone does not contain');
select is(pg_temp.total('{"field": "other_names", "op": "contains", "value": "kusum"}'), 1, 'Other names contains');
select is(pg_temp.total('{"field": "other_names", "op": "is_empty"}'), 2, 'Other names is empty');
select is(pg_temp.total('{"field": "employee", "op": "is_false"}'), 3, 'Employee: no');

-- 1. Lists of values: counted in the background, read at once.
select throws_ok($$select public.customer_table_values('city', null, 'all')$$, 'P0001', 'The values of "City" are being counted. Try again in a minute.',
  'a list not counted yet says so, never a timeout');
reset role;
select ok(customer.refresh_table_values((select id from fx where label = 'tenant'), 'city') > 0, 'the background counts the list');
select pg_temp.sign_in('boss');
select is((select (x ->> 'count')::int from jsonb_array_elements(public.customer_table_values('city', null, 'all')) x where x ->> 'code' = 'place:mumbai-andheri'), 1,
  'a standard value with its count');
select is((select x ->> 'value' from jsonb_array_elements(public.customer_table_values('city', 'nagar', 'all')) x where x ->> 'written' = 'true'), 'ZZQ NAGAR',
  'an answer as written, searched in the counted list');
reset role;
select ok(public.customer_table_values_pass() ? 'fields', 'the background job runs');

select * from finish();
rollback;
