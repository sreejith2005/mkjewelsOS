-- 0615: the phone's call history only for the people chosen (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d_crm uuid; d_sales uuid; d_acct uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0615 test', 'calls-0615') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK615') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 615', 'S0615', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Zzq CRM 615', 'D0615C') returning id into d_crm;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0615S') returning id into d_sales;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0615A') returning id into d_acct;
  for p in select * from (values
      ('caller', 'crm', d_crm, 'Zzq Asha Caller', '9820061590'),
      ('seller', 'manager', d_sales, 'Zzq Sales Manager', '9820061591'),
      ('accounts', 'manager', d_acct, 'Zzq Accounts Manager', '9820061592'),
      ('boss', 'super_admin', d_acct, 'Zzq Sanket Boss', '9820061599')) as x(name, role, dept, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0615@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, p.dept, p.full_name, 'E0615-' || p.name, p.name || '-0615@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('tenant', t), ('mumbai', m), ('sales', d_sales), ('accounts_dept', d_acct);
end $$;
-- Since 0616 a phone's calls are taken only from an office phone: every test user has an Official mobile in Users.
update user_profiles set official_mobile = '97' || lpad((abs(hashtext(id::text)) % 100000000)::text, 8, '0')
 where tenant_id = (select id from fx where label = 'tenant');
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820061501', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;
create function pg_temp.history(p_entry text, p_phone text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('entry_id', p_entry, 'direction', 'inbound', 'phone', p_phone,
    'started_at', now() - interval '5 minutes', 'duration_seconds', 30, 'answered', true)) $$;

select is((select kind || '|' || array_to_string(default_roles, ',') from permission_catalog where key = 'calls.phone_history'), 'action|super_admin,crm',
          'the permission exists, for the CRM department by default');

-- Someone outside CRM and Sales: the phone's history is not taken.
select pg_temp.sign_in('accounts');
select is(public.has_permission('crm.make_calls'), true, 'the Accounts manager can make calls');
select is(public.has_permission('calls.phone_history'), false, '... but their phone''s history is not taken');
insert into r select 'acct', public.crm_v1_call_report(pg_temp.history('l-615', '+919820000615'));
select is(pg_temp.row_of('acct', 'l-615') ->> 'action', 'dropped', 'a call from the phone''s history is dropped');
select is(pg_temp.row_of('acct', 'l-615') ->> 'reason', 'phone_history_off', '... saying why');
insert into r select 'acct_client', public.crm_v1_call_report(pg_temp.history('r-615', '+919820061501'));
insert into r select 'acct_wa', public.crm_v1_call_report_whatsapp(jsonb_build_array(jsonb_build_object('entry_id', 'w-615', 'direction', 'inbound',
  'phone', '+919820061501', 'started_at', now(), 'duration_seconds', 10, 'answered', true)));
select is(pg_temp.row_of('acct_wa', 'w-615') ->> 'action', 'dropped', 'so is a WhatsApp call seen on the phone');
select is((select count(*)::int from customer.calls_all where staff_user_id = pg_temp.fid('profile_accounts')), 0, 'nothing is kept, even a client''s call');

-- A call placed from JewelOS is still the person's work.
insert into r select 'start', public.crm_v1_call_start((select client_code from customer.clients_all where id = pg_temp.fid('ravi')), null, null);
insert into r select 'placed', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'o-615', 'direction', 'outbound',
  'call_id', (select value #>> '{call,id}' from r where label = 'start'), 'phone', '+919820061501', 'started_at', now(), 'duration_seconds', 40, 'answered', true)));
select is((select status || '|' || from_phone from customer.calls_all where id = (select (value #>> '{call,id}')::uuid from r where label = 'start')), 'ended|false',
          'a call placed from JewelOS is logged, not as phone history');

-- The CRM department is read.
select pg_temp.sign_in('caller');
insert into r select 'crm', public.crm_v1_call_report(pg_temp.history('l-616', '+919820000616'));
select is((select from_phone from customer.calls_all where device_entry_id = 'l-616'), true, 'the CRM department''s phone history is taken and marked');

-- Sales, once chosen (the migration chooses every CRM and Sales department that exists).
select pg_temp.sign_in('seller');
insert into r select 'sales_off', public.crm_v1_call_report(pg_temp.history('l-617', '+919820000617'));
select is(pg_temp.row_of('sales_off', 'l-617') ->> 'action', 'dropped', 'a department not chosen is not read');
select pg_temp.sign_in('boss');
select lives_ok(format($$ select public.save_department_permissions_with_audit(%L, '{"calls.phone_history": "grant"}') $$, pg_temp.fid('sales')), 'Super Admin chooses the Sales department');
select pg_temp.sign_in('seller');
insert into r select 'sales_on', public.crm_v1_call_report(pg_temp.history('l-618', '+919820000618'));
select is(pg_temp.row_of('sales_on', 'l-618') ->> 'action', 'done', 'once the Sales department is chosen, its phones are read');

-- Not shown either: a call the phone reported before the person lost the permission.
select pg_temp.sign_in('boss');
select lives_ok(format($$ select public.save_department_permissions_with_audit(%L, '{"calls.phone_history": null}') $$, pg_temp.fid('sales')), '... and takes it back');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_seller')), 0, 50) ->> 'total')::int, 0,
          'a reviewer no longer sees the phone history of someone not chosen');
select throws_ok(format($$ select public.crm_v1_call_get(%L) $$, (select id from customer.calls_all where device_entry_id = 'l-618')), 'P0002', NULL, '... nor opens it');
select pg_temp.sign_in('seller');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_seller')), 0, 50) ->> 'total')::int, 0, '... and neither does the person');
select pg_temp.sign_in('boss');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_accounts')), 0, 50) ->> 'total')::int, 1,
          'calls placed from JewelOS still show');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_caller')), 0, 50) ->> 'total')::int, 1,
          'the CRM department''s phone history shows');
select is((select count(*)::int from customer.calls_all where device_entry_id = 'l-618'), 1, 'nothing is deleted: choosing the person again shows it');

select * from finish();
rollback;
