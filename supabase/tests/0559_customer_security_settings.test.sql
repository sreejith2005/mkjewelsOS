-- 0559: Settings > Customer data security (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0559 test', 'crm-0559') returning id into t;
  insert into tenants(name, slug) values ('0559 other', 'crm-0559-other') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK559') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 559', 'S0559', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0559') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2), ('mumbai', m);
  for p in select * from (values ('owner', 'super_admin'), ('owner2', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('manager', 'manager')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0559@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0559 ' || p.name, 'E0559-' || p.name, p.name || '-0559@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- crm2 already had CRM granted by an override; restoring must put it back.
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  values ((select id from fx where label = 'profile_crm2'), t, 'crm.view', 'grant');
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

select ok(not has_function_privilege('anon', 'public.settings_customer_security_overview()', 'EXECUTE')
          and not has_function_privilege('anon', 'public.settings_customer_security_pause(uuid,text)', 'EXECUTE'), 'signed-out callers get nothing');
select ok(not has_table_privilege('authenticated', 'customer.security_pauses', 'SELECT'), 'pauses are not readable directly');

-- Others are refused.
select pg_temp.sign_in('manager');
select throws_ok($$ select public.settings_customer_security_overview() $$, '42501', null, 'a manager cannot open customer data security');
select throws_ok($$ select public.settings_customer_security_pause(pg_temp.fid('profile_crm'), 'testing a pause') $$, '42501', null, '... nor pause anyone');
select pg_temp.sign_in('crm');
select throws_ok($$ select public.settings_customer_security_log() $$, '42501', null, 'CRM staff cannot read the security log');

-- The owner.
select pg_temp.sign_in('owner');
select is(public.settings_customer_security_overview() #>> '{limits,searches_per_minute}', '30', 'the defaults show until they are changed');
select throws_ok($$ select public.settings_customer_security_save_limits('{"searches_per_minute": 2, "profiles_per_hour": 100, "reveals_per_day": 50}') $$,
                 '22023', 'Searches a minute: 5 to 600', 'limits stay within their range');
select is(public.settings_customer_security_save_limits('{"searches_per_minute": 40, "profiles_per_hour": 120, "reveals_per_day": 20}') #>> '{limits,reveals_per_day}', '20',
          'limits are saved');
select is((customer.limits()).searches_per_minute, 40, '... and used by the limits');
select ok(exists (select 1 from audit_logs where action = 'customer_security_limits_saved' and actor_user_id = pg_temp.fid('profile_owner')), '... and audited');

-- Pause and restore.
select throws_ok($$ select public.settings_customer_security_pause(pg_temp.fid('profile_owner'), 'not myself') $$, '22023', 'You cannot pause your own access', 'not yourself');
select throws_ok($$ select public.settings_customer_security_pause(pg_temp.fid('profile_owner2'), 'another owner') $$, '22023', 'A Super Admin cannot be paused', 'not a Super Admin');
select throws_ok($$ select public.settings_customer_security_pause(pg_temp.fid('profile_crm'), 'no') $$, '22023', 'Say why (5 to 300 characters)', 'a reason is needed');
select is(jsonb_array_length(public.settings_customer_security_pause(pg_temp.fid('profile_crm'), 'Copied numbers to a phone') -> 'paused'), 1, 'a person is paused');
select pg_temp.sign_in('crm');
select ok(not public.has_permission('crm.view'), '... and loses CRM at once');
select throws_ok($$ select public.crm_v2_clients() $$, '42501', null, '... their next CRM request is refused');
select pg_temp.sign_in('owner');
select ok((select bool_or(r ->> 'kind' = 'refused' and r ->> 'name' = '0559 crm') from jsonb_array_elements(public.settings_customer_security_log() -> 'rows') r) is not true,
          'a refusal raised outside the web app is not kept (it rolls back)');
select lives_ok($$ select public.settings_customer_security_pause(pg_temp.fid('profile_crm2'), 'Left the company') $$, 'a person with a CRM grant is paused too');
select is(public.settings_customer_security_restore(pg_temp.fid('profile_crm2')) -> 'paused' -> 0 ->> 'name', '0559 crm', 'restoring takes them off the list');
select is((select effect from user_permission_overrides where user_profile_id = pg_temp.fid('profile_crm2') and permission_key = 'crm.view'), 'grant',
          '... and puts back the override they had');
select lives_ok($$ select public.settings_customer_security_restore(pg_temp.fid('profile_crm')) $$, 'the other is restored');
select ok(not exists (select 1 from user_permission_overrides where user_profile_id = pg_temp.fid('profile_crm') and permission_key = 'crm.view'),
          '... with no override left behind');

select * from finish();
rollback;
