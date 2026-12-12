-- 0476: a set-aside customer can be moved into the main list by someone allowed to.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0476 test', 'customer-0476') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK976') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0476 Store', 'S0476') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0476') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0476@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0476 ' || p.name, 'E0476-' || p.name, p.name || '-0476@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;
update customer.source_tables set franchise_code = 'MK976' where source in ('master_sheet', 'software_account_list');

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Six customers: names, last contact and a set-aside one.
do $$
declare i integer;
begin
  for i in 1..5 loop
    perform customer.find_or_create_client((select id from fx where label = 'tenant'), '98200760' || lpad(i::text, 2, '0'), 'Zzq Lean ' || i, 'walkin', now() - make_interval(days => i));
  end loop;
end $$;
update customer.clients c set last_contacted_at = now() - make_interval(days => (right(primary_name, 1))::integer), city = 'Mumbai', segment = 'buyer',
       franchise_group_id = (select id from fx where label = 'mumbai'), std_values = jsonb_build_object('note', repeat('x', 5000))
 where c.tenant_id = (select id from fx where label = 'tenant');
update customer.clients set data_problems = '{wrong_number}' where primary_name = 'Zzq Lean 5' and tenant_id = (select id from fx where label = 'tenant');

select pg_temp.sign_in('boss');
create temp table l as select public.customer_list('{"franchise": "all"}', 2, 0) as r;
select is((select (r ->> 'total')::integer from l), 4, 'the total counts the main list (the set-aside one is out)');
select is((select string_agg(x ->> 'primary_name', ', ') from jsonb_array_elements((select r -> 'rows' from l)) x), 'Zzq Lean 1, Zzq Lean 2',
  'the most recently contacted first, one page');
select ok((select (r -> 'rows' -> 0) ?& array['client_code', 'primary_phone', 'tags', 'place', 'franchise', 'next_follow_up_at'] from l), 'page rows keep every detail');
select is((select string_agg(x ->> 'primary_name', ', ') from jsonb_array_elements(public.customer_list('{"franchise": "all"}', 2, 2) -> 'rows') x),
  'Zzq Lean 3, Zzq Lean 4', 'the next page');
select is((select string_agg(x ->> 'primary_name', ', ') from jsonb_array_elements(public.customer_list('{"franchise": "all", "sort": "name"}', 10, 0) -> 'rows') x),
  'Zzq Lean 1, Zzq Lean 2, Zzq Lean 3, Zzq Lean 4', 'sorting by name');
select is((public.customer_list('{"franchise": "all", "data_problems": ["wrong_number"]}', 10, 0) -> 'rows' -> 0 ->> 'primary_name'), 'Zzq Lean 5', 'the set-aside one on request');

create temp table f as select public.customer_list_filters('all') as r;
select is((select (r ->> 'total')::integer from f), 5, 'filters: total');
-- 0544: value counts cover only customers shown by default (the set-aside one is counted under data problems).
select ok((select r -> 'cities' @> '[{"value": "Mumbai", "count": 4}]' and (r ->> 'with_data_problems')::integer = 1 and (r -> 'data_problems' ->> 'wrong_number')::integer = 1 from f),
  'filters: cities and data problems in one pass');
select is((select (r -> 'segments' ->> 'buyer')::integer from f), 4, 'filters: segments of the main list');

select * from finish();
rollback;
