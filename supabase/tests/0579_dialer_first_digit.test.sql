-- 0579: the New Walk-in dialer finds clients from the first digit, in each CRM its own (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; a uuid;
begin
  insert into tenants(name, slug) values ('0579 test', 'crm-0579') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK573') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 573', 'S0579', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'CRM', 'D0579') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('crm', 'staff', d), ('plain', 'housekeeping', d)) as x(name, role, dept) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0579@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, p.dept, '0579 ' || p.name, 'E0579-' || p.name, p.name || '-0579@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  perform set_config('customer.current_franchise', m::text, true), set_config('customer.book', 'main', true);
  a := customer.find_or_create_client(t, '8080312345', 'Zzq Asha', 'walkin', now());
  perform customer.find_or_create_client(t, '8180300000', 'Zzq Bina', 'walkin', now());
  perform customer.find_or_create_client(t, '7918080300', 'Zzq Middle', 'walkin', now());
  insert into customer.client_phones (tenant_id, client_id, phone, kind, franchise_group_id) values (t, a, '919920099200', 'other', m);
  perform set_config('customer.book', 'v2', true);
  perform customer.find_or_create_client(t, '8080399999', 'Zzq Chirag', 'crm_walkin', now());
  perform set_config('customer.current_franchise', '', true), set_config('customer.book', '', true);
end $$;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fx('plain_profile'), pg_temp.fx('tenant'), 'crm.view', 'deny');
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.v1(p_q text) returns jsonb language sql as $$ select public.customer_list(jsonb_build_object('q', p_q, 'include_data_problems', true), 50, 0) $$;
create function pg_temp.names(p jsonb) returns text language sql as $$ select coalesce(string_agg(r ->> 'primary_name', ', ' order by r ->> 'primary_name'), '') from jsonb_array_elements(p -> 'rows') r $$;

select pg_temp.sign_in('crm');
select is(pg_temp.names(pg_temp.v1('+918')), 'Zzq Asha, Zzq Bina', 'one digit: every number that starts with it');
select is(pg_temp.names(pg_temp.v1('+9180')), 'Zzq Asha', 'two digits narrow it');
select is(pg_temp.names(pg_temp.v1('+9180803')), 'Zzq Asha', 'five digits: the start only, not the middle of another number');
select is(pg_temp.v1('+9180803') ->> 'total', '1', '... and the total says the same');
select is(pg_temp.names(pg_temp.v1('+91808031234')), 'Zzq Asha', 'nine digits');
select is(pg_temp.names(pg_temp.v1('+918080312345')), 'Zzq Asha', 'the whole number, as before');
select is(pg_temp.v1('+9180803') -> 'rows' -> 0 ->> 'matched_phone', '918080312345', 'the number that matched is given');
select is((pg_temp.v1('+9199') -> 'rows' -> 0 ->> 'matched_phone') || ' ' || (pg_temp.v1('+9199') -> 'rows' -> 0 ->> 'primary_phone'), '919920099200 918080312345', '... also when it is not the main one');
select is(pg_temp.names(pg_temp.v1('+916')), '', 'nobody starts with that');
select is(pg_temp.names(public.crm_v2_customer_list('{"q":"+918"}', 50, 0)), 'Zzq Chirag', 'CRM V2 has only its own client');
select is(pg_temp.names(pg_temp.v1('80803')), 'Zzq Asha, Zzq Middle', 'digits typed in the client list are still found anywhere in a number');
select is(pg_temp.names(pg_temp.v1('zzq bi')), 'Zzq Bina', 'and names as before');
select is(pg_temp.v1('80803') -> 'rows' -> 0 ->> 'matched_phone', null, '... without a matched number');
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fx('crm_profile'), pg_temp.fx('tenant'), 'customers.view_full_phone', 'deny');
select is(pg_temp.v1('+918080') -> 'rows' -> 0 ->> 'matched_phone', '••••••2345', 'someone without full numbers gets it hidden');
select pg_temp.sign_in('plain');
select throws_ok($$ select customer.search_client_ids('+918'), public.customer_list__unmasked('{"q":"+918"}', 50, 0) $$, '42501', null, 'someone without CRM is refused');
select ok(not has_function_privilege('authenticated', 'customer.search_client_ids(text,text[],boolean)', 'EXECUTE') and not has_function_privilege('authenticated', 'public.customer_list__unmasked(jsonb,integer,integer)', 'EXECUTE'), 'the search itself is not open to the app');
select * from finish();
rollback;
