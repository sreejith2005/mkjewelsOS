-- Company sidebar order, using synthetic staff in two tenants.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('CI test', 'ci-test') returning id into t;
  insert into tenants(name, slug) values ('CI other', 'ci-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'CI01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'CI02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'CID1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner', 'super_admin', 'active', true, 'CI01'),
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('owner_inactive', 'super_admin', 'resigned', true, 'CI01'),
      ('admin', 'admin', 'active', true, 'CI01'),
      ('director', 'admin', 'active', true, 'CI01'),
      ('settings_manager', 'manager', 'active', true, 'CI01'),
      ('staff', 'staff', 'active', true, 'CI01'),
      ('staff_branch2', 'staff', 'active', true, 'CI02'),
      ('staff_inactive', 'staff', 'active', false, 'CI01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-ci@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'CIO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Sales', 'CID2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ECI-' || p.name, p.name || '-ci@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'CI02' then b2 else b end, d, 'CI ' || p.name, 'ECI-' || p.name, p.name || '-ci@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    end if;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- A director: an admin whose dashboard authority is Super Admin. Not enough.
  insert into user_access_profiles(user_profile_id, tenant_id, dashboard_authority)
    values ((select id from fx where label = 'profile_director'), t, 'super_admin');
  -- A delegated settings manager: every settings permission granted. Not enough either.
  insert into user_permission_overrides(user_profile_id, tenant_id, permission_key, effect)
    select (select id from fx where label = 'profile_settings_manager'), t, k, 'grant'
    from unnest(array['settings.manage_organization']) k;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;


select ok(not has_function_privilege('anon', 'public.get_company_sidebar_order()', 'EXECUTE'), 'Signed-out callers cannot read');
select ok(not has_function_privilege('service_role', 'public.save_company_sidebar_order(text[],text[])', 'EXECUTE'), 'Service role cannot write');
select ok(not has_function_privilege('authenticated', 'public.save_sidebar_order(text[])', 'EXECUTE'), 'Legacy personal writes are retired');

select pg_temp.sign_in('staff');
select is(get_company_sidebar_order(), '{}'::text[], 'Unconfigured tenants use the default');
select throws_ok($$ select save_company_sidebar_order(array['home'], '{}') $$, '42501', null, 'Staff cannot change the company sidebar');
select pg_temp.sign_in('admin');
select throws_ok($$ select save_company_sidebar_order(array['home'], '{}') $$, '42501', null, 'An Admin cannot change the company sidebar');
select pg_temp.sign_in('director');
select throws_ok($$ select save_company_sidebar_order(array['home'], '{}') $$, '42501', null, 'Effective dashboard authority cannot publish');
select pg_temp.sign_in('settings_manager');
select throws_ok($$ select save_company_sidebar_order(array['home'], '{}') $$, '42501', null, 'Delegated settings permissions cannot publish');
select pg_temp.sign_in('staff_inactive');
select throws_ok($$ select get_company_sidebar_order() $$, '42501', null, 'Inactive staff cannot read');
select pg_temp.sign_in('owner_inactive');
select throws_ok($$ select save_company_sidebar_order(array['home'], '{}') $$, '42501', null, 'A resigned Super Admin cannot publish');

select pg_temp.sign_in('owner');
select throws_ok($$ select save_company_sidebar_order(array['crm','crm'], '{}') $$, '22023', null, 'Duplicate sections are rejected');
select throws_ok($$ select save_company_sidebar_order(array['unknown'], '{}') $$, '22023', null, 'Unknown sections are rejected');
select throws_ok($$ select save_company_sidebar_order(array['home', null], '{}') $$, '22023', null, 'Null sections are rejected');
select throws_ok($$ select save_company_sidebar_order(array[['home', 'calls']], '{}') $$, '22023', null, 'Multidimensional orders are rejected');
select is(save_company_sidebar_order(array['calls','home'], '{}'), array['calls','home'], 'The actual Super Admin can publish');
select is(save_company_sidebar_order(array['calls','home'], '{}'), array['calls','home'], 'Retry after a lost response is safe');
select throws_ok($$ select save_company_sidebar_order(array['crm'], '{}') $$, 'PT409', null, 'A stale editor cannot overwrite another change');
select is((select count(*)::int from audit_logs where action = 'company_sidebar_order_saved' and tenant_id = pg_temp.fid('tenant')), 1, 'One audit record for one change');
select ok(exists (select 1 from tenant_realtime_events where tenant_id = pg_temp.fid('tenant') and topic = 'settings'),
          'Company settings listeners receive sidebar order changes');

select pg_temp.sign_in('staff_branch2');
select is(get_company_sidebar_order(), array['calls','home'], 'Staff at another branch get the same order');
select pg_temp.sign_in('owner_other');
select is(get_company_sidebar_order(), '{}'::text[], 'Another tenant is unaffected');
select pg_temp.sign_in('owner');
select is(save_company_sidebar_order('{}', array['calls','home']), '{}'::text[], 'Reset restores the company default');
select * from finish();
rollback;
