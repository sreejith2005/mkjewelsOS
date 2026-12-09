-- 0466: the customer table - chosen columns, any filter, sort, values.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);
-- This test checks lists that start empty: the starter values of 0482 are taken away for it.
delete from customer.ref_values where notes = 'Starter value, migration 0482';

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0466 test', 'customer-0466') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK966') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0466 Store', 'S0466') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0466') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0466@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0466 ' || p.name, 'E0466-' || p.name, p.name || '-0466@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.client(p_label text, p_phone text) returns void language sql as $$
  insert into fx values (p_label, customer.find_or_create_client((select id from fx where label = 'tenant'), p_phone, 'Zzq ' || p_label, 'walkin', now())) $$;
create function pg_temp.answer(p_label text, p_field text, p_value text, p_at timestamptz default now()) returns void language sql as $$
  select customer.set_field_value((select id from fx where label = p_label), p_field, p_value, 'walkin', p_at) $$;
create function pg_temp.names(p jsonb) returns text language sql as $$
  select string_agg(x -> 'values' ->> 'name', ', ' order by x -> 'values' ->> 'name') from jsonb_array_elements(public.customer_table(p) -> 'rows') x $$;
-- 0520: the lists are counted in the background; each check counts its list first.
create function pg_temp.values(p_field text, p_q text default null) returns jsonb language plpgsql as $$
begin
  perform customer.refresh_table_values(public.current_tenant_id(), p_field);
  return public.customer_table_values(p_field, p_q, 'all');
end $$;

select pg_temp.client('engineer', '9820066001');
select pg_temp.answer('engineer', 'occupation', 'Engineer');
select pg_temp.client('ca', '9820066002');
select pg_temp.answer('ca', 'occupation', 'Chartered Accountant');
select pg_temp.client('changed', '9820066003');
select pg_temp.answer('changed', 'occupation', 'Zzq Kite Flyer', now() - interval '2 years');
select pg_temp.answer('changed', 'occupation', 'Doctor');
select pg_temp.client('typo', '9820066004');
select pg_temp.answer('typo', 'occupation', 'engeneer');
-- Beverage: Coffee with Cold Coffee under it, and an unread drink.
insert into customer.ref_values (domain, code, label) values ('beverage', 'coffee', 'Coffee');
insert into customer.ref_values (domain, code, label, parent_id) values ('beverage', 'cold-coffee', 'Cold Coffee', customer.ref_by_code('beverage:coffee'));
insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
select id, 'beverage', label, customer.std_key(label), 'label' from customer.ref_values where domain = 'beverage';
select pg_temp.client('cold', '9820066005');
select pg_temp.answer('cold', 'beverage', 'COLD COFFEE');
select pg_temp.client('hot', '9820066006');
select pg_temp.answer('hot', 'beverage', 'coffee, Zzq Moon Tea');
select customer.project_reference_field(id, 'beverage') from fx where label in ('cold', 'hot');
select customer.project_reference_field(id, 'occupation') from fx where label in ('engineer', 'ca', 'changed', 'typo');

select pg_temp.sign_in('boss');
select ok((select count(*) from jsonb_array_elements(pg_temp.values('occupation')) x where x ->> 'value' in ('Engineer', 'Chartered Accountant', 'Doctor', 'engeneer', 'Zzq Kite Flyer')) = 5,
  'every occupation ever written is offered, misspelt and older ones too');
select ok((select bool_and(x ->> 'code' like '@%' and (x ->> 'written')::boolean) from jsonb_array_elements(pg_temp.values('occupation')) x where x ->> 'value' = 'engeneer'),
  '... as written, with a code to filter on');
select is(jsonb_array_length(pg_temp.values('occupation', 'kite')), 1, 'the list can be searched');
select is(pg_temp.names('{"columns": ["name"], "filter": {"items": [{"field": "occupation", "op": "is_any_of", "value": ["@zzq kite flyer"]}]}}'), 'Zzq changed',
  'a filter on a written value finds everyone who ever wrote it');
select is(pg_temp.names('{"columns": ["name"], "filter": {"items": [{"field": "occupation", "op": "is_any_of", "value": ["@engineer", "@engeneer"]}]}}'), 'Zzq engineer, Zzq typo',
  'several written values at once');
select is(pg_temp.names('{"columns": ["name"], "filter": {"items": [{"field": "occupation", "op": "is_none_of", "value": ["@doctor"]}]}, "sort": [{"field": "name"}]}'),
  'Zzq ca, Zzq cold, Zzq engineer, Zzq hot, Zzq typo', 'is none of leaves out everyone who wrote it');

select ok((select count(*) from jsonb_array_elements(pg_temp.values('beverage')) x where x ->> 'code' in ('beverage:coffee', 'beverage:cold-coffee')) = 2,
  'standard values are offered');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.values('beverage')) x where x ->> 'value' = 'Cold Coffee' and x ->> 'parent' = 'Coffee'), '... with the value they come under');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.values('beverage')) x where x ->> 'value' = 'Zzq Moon Tea' and x ->> 'code' = '@zzq moon tea'),
  'a drink not standardized yet can still be chosen');
select is(pg_temp.names('{"columns": ["name"], "filter": {"items": [{"field": "beverage", "op": "has_any_of", "value": ["beverage:coffee"]}]}}'), 'Zzq cold, Zzq hot',
  'Coffee includes Cold Coffee');
select is(pg_temp.names('{"columns": ["name"], "filter": {"items": [{"field": "beverage", "op": "has_any_of", "value": ["beverage:cold-coffee", "@zzq moon tea"]}]}}'), 'Zzq cold, Zzq hot',
  'standard and written values together');

select * from finish();
rollback;
