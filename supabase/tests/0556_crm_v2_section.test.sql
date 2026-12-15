-- 0556: CRM V2 section: its Client database list and the walk-in lookup (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0556 test', 'crm-v2-0556') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK539') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 539', 'S0556', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0556') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('sales', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0556@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0556 ' || p.name, 'E0556-' || p.name, p.name || '-0556@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
-- Linked-mode regression (0560): these assertions describe CRM V2 linked to the main database.
insert into customer.integration_settings (tenant_id, mode, version, reason)
select id, 'linked', 1, 'linked-mode regression test' from public.tenants
on conflict (tenant_id) do update set mode = 'linked';
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Two customers in the main database, three in CRM V2 (one visited yesterday).
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820055601', 'Zzq Main One', 'walkin', now() - interval '50 days');
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820055602', 'Zzq Main Two', 'walkin', now() - interval '40 days');
select set_config('customer.book', 'v2', true);
insert into fx select 'v_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820055611', 'Zzq Asha Mehta', 'crm_walkin', now() - interval '3 days');
insert into fx select 'v_neel', customer.find_or_create_client(pg_temp.fid('tenant'), '9820055612', 'Zzq Neel Form', 'app_form', now() - interval '2 days');
insert into fx select 'v_same', customer.find_or_create_client(pg_temp.fid('tenant'), '9820055601', 'Zzq Main One', 'crm_walkin', now() - interval '5 days');
select customer.record_interaction(pg_temp.fid('v_asha'), jsonb_build_object('occurred_at', now() - interval '1 day', 'channel', 'walk_in', 'direction', 'in_person',
  'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', gen_random_uuid()::text, 'branch_id', pg_temp.fid('bandra'), 'outcome', 'NO'));
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);

select ok(not has_function_privilege('anon', 'public.crm_v2_customer_list(jsonb,integer,integer)', 'EXECUTE'), 'signed-out callers cannot list');
select ok(not has_function_privilege('anon', 'public.crm_v2_walkin_lookup(text)', 'EXECUTE'), '... nor look up');

select pg_temp.sign_in('sales');
select throws_ok($$ select public.crm_v2_customer_list('{}'::jsonb) $$, '42501', null, 'without CRM V2 the list is refused');
select throws_ok($$ select public.crm_v2_walkin_lookup('9820055611') $$, '42501', null, '... and the lookup');

select pg_temp.sign_in('crm');
select is((public.crm_v2_customer_list('{"q": "Zzq"}'::jsonb) ->> 'total')::int, 3, 'the CRM V2 Client database lists its three own customers, not the main database');
select ok((select bool_and(r ->> 'client_code' like 'MKV-%') from jsonb_array_elements(public.crm_v2_customer_list('{"q": "Zzq"}'::jsonb) -> 'rows') r), '... with MKV- codes');
select ok((public.crm_v2_customer_list_filters(null) ->> 'total')::int >= 3, 'its counts are CRM V2''s');
select is(current_setting('customer.book', true), 'main', 'the caller is left in its own store');

select is(jsonb_array_length(public.crm_v2_walkin_lookup('98200') -> 'people'), 0, 'five digits are not looked up yet');
select is(public.crm_v2_walkin_lookup('9820055611') #>> '{people,0,name}', 'Zzq Asha Mehta', 'a full number finds the CRM V2 customer');
select is(public.crm_v2_walkin_lookup('982005560') #>> '{people,0,store}', 'v2', 'part of a number: CRM V2 first');
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select id, tenant_id, 'customers.lookup_main', 'deny' from public.user_profiles where email = 'crm-0556@test.local';
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_walkin_lookup('Zzq Main') -> 'people') p where p ->> 'store' = 'main'), 0,
          'without main database lookup (switched off for this CRM; 0561 gives it to CRM staff), a name does not search the main database');
delete from public.user_permission_overrides where permission_key = 'customers.lookup_main'
   and user_profile_id = (select id from public.user_profiles where email = 'crm-0556@test.local');
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select id, tenant_id, 'customers.lookup_main', 'grant' from public.user_profiles where email = 'crm-0556@test.local';
select ok((select count(*) from jsonb_array_elements(public.crm_v2_walkin_lookup('Zzq Main') -> 'people') p where p ->> 'store' = 'main') = 1
          and jsonb_array_length(public.crm_v2_walkin_lookup('Zzq Main') -> 'people') <= 3,
          'with it, a name finds the main database too, not twice for a number already in CRM V2, and three at most');
delete from public.user_permission_overrides where permission_key = 'customers.lookup_main'
   and user_profile_id = (select id from public.user_profiles where email = 'crm-0556@test.local');
select is(public.crm_v2_walkin_lookup('9820055699') ->> 'phone', '919820055699', 'a full new number comes back to start a walk-in');

select * from finish();
rollback;
