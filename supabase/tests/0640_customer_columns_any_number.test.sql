-- 0640: the client table and an export take any number of columns up to one limit (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; p record;
begin
  insert into tenants(name, slug) values ('0640 test', 'customer-0640') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK640');
  insert into branches(tenant_id, name, code) values (t, '0640 Store', 'S0640') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0640') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0640@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0640 ' || p.name, 'E0640-' || p.name, p.name || '-0640@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'plain_profile'), t, k, 'deny' from unnest(array['customers.view_sensitive']) k;
  x := customer.find_or_create_client(t, '9820064001', 'Zqx Columns', 'walkin', now());
  perform customer.set_field_value(x, 'community', 'Zqxcommunity', 'walkin', now());
  -- The live catalog holds 133 fields: as many here, whatever a new database starts with.
  insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order)
  select 'zqx_field_' || i, 'Zqx field ' || i, 'Other details', 'text', 'answer', customer.answer_expr('zqx_field_' || i, 'text'), 3000 + i
    from generate_series(1, greatest(0, 133 - (select count(*)::int from customer.field_catalog))) i;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.keys(n integer) returns jsonb language sql as $$ select jsonb_agg(key) from (select key from customer.field_catalog order by key = 'name' desc, sort_order, key limit n) x $$;
create function pg_temp.table_width(n integer) returns integer language sql as $$
  select count(*)::int from jsonb_object_keys(public.customer_table(jsonb_build_object('columns', pg_temp.keys(n), 'franchise', 'all')) -> 'rows' -> 0 -> 'values') $$;
create function pg_temp.export_width(n integer) returns integer language plpgsql as $$
declare v uuid := (public.customer_export_start(jsonb_build_object('columns', pg_temp.keys(n), 'file_type', 'xlsx', 'table', '{"franchise": "all"}'::jsonb, 'reason', 'Test 0640')) ->> 'id')::uuid;
begin
  perform public.customer_export_prepare(v);
  return (select count(*) from jsonb_object_keys(public.customer_export_rows(v, 0, 10) -> 'rows' -> 0 -> 'values'));
end $$;
select pg_temp.sign_in('boss');

select ok((select count(*) from customer.field_catalog) >= 133, 'as many fields as the live catalog');
select is(pg_temp.table_width(49), 49, 'the table: 49 columns');
select is(pg_temp.table_width(50), 50, '... 50');
select is(pg_temp.table_width(51), 51, '... 51, which always failed');
select is(pg_temp.table_width(100), 100, '... 100');
select is(pg_temp.table_width(1000), (select count(*)::int from customer.field_catalog), '... and every field');
select is(pg_temp.export_width(49), 49, 'an export: 49 columns');
select is(pg_temp.export_width(50), 50, '... 50');
select is(pg_temp.export_width(51), 51, '... 51');
select is(pg_temp.export_width(100), 100, '... 100');
select is(pg_temp.export_width(1000), (select count(*)::int from customer.field_catalog), '... and every field');
select is(public.customer_table('{"columns": ["city", "name"], "franchise": "all"}') -> 'rows' -> 0 -> 'values' ->> 'name', 'Zqx Columns', 'the values are the same as before');

select throws_ok($$ select public.customer_table(jsonb_build_object('columns', (select jsonb_agg('name'::text) from generate_series(1, 251)))) $$, '22023', 'Choose up to 250 columns', 'one limit for the table');
select throws_ok($$ select public.customer_export_start(jsonb_build_object('columns', (select jsonb_agg('c' || i) from generate_series(1, 251) i), 'file_type', 'csv', 'reason', 'Test 0640')) $$, '22023', 'An export holds up to 250 columns', '... and the same for a file');
select throws_ok($$ select public.customer_table('{"columns": ["nothing_like_it"]}') $$, '22023', 'Choose at least one column', 'unknown columns alone are refused');

select pg_temp.sign_in('plain');
select ok(not (public.customer_table('{"columns": ["name", "community"], "franchise": "all"}') -> 'rows' -> 0 -> 'values') ? 'community', 'a sensitive field is left out for someone who may not see it');
select is(pg_temp.table_width(1000), (select count(*)::int from customer.field_catalog where not sensitive), '... among every field too');
select ok(not has_function_privilege('authenticated', 'customer.fields_object_sql(text[])', 'execute') and not has_function_privilege('anon', 'customer.fields_object_sql(text[])', 'execute'), 'the helper is not callable from the app');
select is((select count(*)::int from pg_proc where prosrc ~ 'jsonb_build_object\(%s\)'), 0, 'no other function builds an object with one argument list per column');

select * from finish();
rollback;
