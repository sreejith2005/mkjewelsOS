-- 0539: the CRM V2 customer list shows only CRM V2's own customers (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0539 test', 'crm-v2-0539') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK539') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 539', 'S0539', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0539') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('sales', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0539@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0539 ' || p.name, 'E0539-' || p.name, p.name || '-0539@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Two customers in the main database, three in CRM V2 (one visited yesterday).
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820053901', 'Zzq Main One', 'walkin', now() - interval '50 days');
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820053902', 'Zzq Main Two', 'walkin', now() - interval '40 days');
select set_config('customer.book', 'v2', true);
insert into fx select 'v_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053911', 'Zzq Asha Mehta', 'crm_walkin', now() - interval '3 days');
insert into fx select 'v_neel', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053912', 'Zzq Neel Form', 'app_form', now() - interval '2 days');
insert into fx select 'v_same', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053901', 'Zzq Main One', 'crm_walkin', now() - interval '5 days');
select customer.record_interaction(pg_temp.fid('v_asha'), jsonb_build_object('occurred_at', now() - interval '1 day', 'channel', 'walk_in', 'direction', 'in_person',
  'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', gen_random_uuid()::text, 'branch_id', pg_temp.fid('bandra'), 'outcome', 'NO'));
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);

select ok(not has_function_privilege('anon', 'public.crm_v2_clients(text,integer,integer)', 'EXECUTE'), 'signed-out callers cannot list');
select ok(not has_function_privilege('authenticated', 'public.crm_v2_clients__v2(text,integer,integer)', 'EXECUTE'), 'the body cannot be called directly');

select pg_temp.sign_in('crm');
select is((public.crm_v2_clients() ->> 'total')::int, 3, 'CRM V2 lists its three own customers, not the main database');
select ok((select bool_and(r ->> 'client_code' like 'MKV-%') from jsonb_array_elements(public.crm_v2_clients() -> 'rows') r), '... all with MKV- codes');
select is(public.crm_v2_clients() #>> '{rows,0,name}', 'Zzq Asha Mehta', 'the most recent activity comes first');
select is(public.crm_v2_clients() #>> '{rows,0,branch}', 'Zzq Bandra 539', '... with the branch of that visit');
select is(public.crm_v2_clients() #>> '{rows,0,phone}', '••••••3911', '... and the number, masked to its last 4 digits for a CRM person (0557)');
select is((public.crm_v2_clients('neel') ->> 'total')::int, 1, 'search by name');
select is(public.crm_v2_clients('53912') #>> '{rows,0,name}', 'Zzq Neel Form', 'search by part of the number');
select is((public.crm_v2_clients((select client_code from customer.clients_all where id = pg_temp.fid('v_same'))) ->> 'total')::int, 1, 'search by Client ID');
select is((public.crm_v2_clients(null, 1, 1) -> 'rows' -> 0 ->> 'name') is not null and jsonb_array_length(public.crm_v2_clients(null, 1, 1) -> 'rows') = 1, true, 'pages');
select is(current_setting('customer.book', true), 'main', 'the caller is left in its own store');

select pg_temp.sign_in('sales');
select throws_ok($$ select public.crm_v2_clients() $$, '42501', 'You cannot open CRM V2', 'without CRM V2 nothing is listed');

select * from finish();
rollback;
