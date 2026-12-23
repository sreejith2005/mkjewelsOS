-- 0604: faster screens. Same answers as before, kept results checked for access (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0604 test', 'speed-0604') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK603') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Store 603', 'S0603', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0603') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('crm1', 'crm'), ('plain', 'crm'), ('no_crm', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0604@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0604 ' || p.name, 'E0603-' || p.name, p.name || '-0604@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select id, t, 'customers.view_sensitive', 'deny' from fx where label = 'plain_profile';
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Four customers in CRM V1's store, written loosely as sheets write them.
do $$
declare i integer;
begin
  for i in 1..4 loop
    perform customer.find_or_create_client((select id from fx where label = 'tenant'), '98200603' || lpad(i::text, 2, '0'), 'Zzq Speed ' || i, 'walkin', now() - make_interval(days => i));
  end loop;
end $$;
update customer.clients c
   set city = case when right(primary_name, 1) in ('1', '2') then '  mumbai ' else 'PUNE' end,
       state = 'maharashtra', community = case when right(primary_name, 1) = '1' then 'jain' end,
       franchise_group_id = (select id from fx where label = 'mumbai'),
       segment = case when right(primary_name, 1) = '4' then 'buyer' else 'lead' end,
       data_problems = case when right(primary_name, 1) = '3' then '{wrong_number}'::text[] else '{}'::text[] end
 where c.tenant_id = (select id from fx where label = 'tenant');

-- 0. The kept results are the server's alone -------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'customer.result_cache', 'select'), 'no one reads kept results directly');
select ok(not has_table_privilege('authenticated', 'customer.result_cache', 'insert'), '... or writes them');
select ok(not has_function_privilege('authenticated', 'customer.keep_result(uuid,text,text,jsonb)', 'execute'), '... or keeps one through the helper');
select ok((select relrowsecurity from pg_class where oid = 'customer.result_cache'::regclass), 'the store has row security on, with no policy');

-- 1. CRM Analytics: the clients' labels, as before -----------------------------------------------------------------------
select is((select string_agg(distinct city, ', ' order by city)
             from customer.crm_analytics_clients((select id from fx where label = 'tenant'), null, null, null, null, null)),
          'Mumbai, Pune', 'written values still show tidied: one label for each place');
select is((select count(*)::int from customer.crm_analytics_clients((select id from fx where label = 'tenant'), null, null, null, null, null)
            where state = 'Maharashtra'), 4, '... the state too');

-- 2. CRM Analytics' filter choices: counted once, then kept ------------------------------------------------------------
select pg_temp.sign_in('crm1');
create temp table o1 as select crm_v1_analytics_options() as r;
select ok((select r -> 'cities' @> '[{"label": "Mumbai", "count": 2}]' from o1), 'the choices count the clients by place');
select ok((select r ? 'communities' from o1), 'someone allowed sensitive fields sees the communities');
select is((select count(*)::int from customer.result_cache where tenant_id = (select id from fx where label = 'tenant') and name = 'crm_analytics_options'), 1,
  'the count is kept once');
select is(crm_v1_analytics_options(), (select r from o1), 'opening the report again gives the same choices');
select pg_temp.sign_in('plain');
select ok(not (crm_v1_analytics_options() ? 'communities'), 'the kept count still leaves communities out for someone without sensitive fields');
select pg_temp.sign_in('no_crm');
select throws_ok($$ select crm_v1_analytics_options() $$, '42501', null, 'without CRM there are no choices, kept or not');

-- 3. Client database counts: one pass, same numbers ----------------------------------------------------------------
select pg_temp.sign_in('crm1');
create temp table f as select customer_list_filters('all') as r;
select is((select (r ->> 'total')::int from f), 4, 'the total counts every customer in view');
select is((select r -> 'segments' from f), '{"buyer": 1, "lead": 2}'::jsonb, 'segments leave out the one set aside for bad data');
select is((select r -> 'data_problems' from f), '{"wrong_number": 1}'::jsonb, '... which is counted under its problem');
select is((select r -> 'cities' from f), '[{"value": "  mumbai ", "count": 2}, {"value": "PUNE", "count": 1}]'::jsonb,
  'places are counted as written, the biggest first');

select * from finish();
rollback;
