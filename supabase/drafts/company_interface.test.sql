-- DRAFT pgTAP test for supabase/drafts/company_interface.sql (synthetic data only).
-- Move to supabase/tests/NNNN_company_interface.test.sql with the migration's number.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; v_auth uuid; v_id uuid; p record;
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
      insert into user_profiles(tenant_id, auth_user_id, branch_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, 'CI ' || p.name, 'ECI-' || p.name, p.name || '-ci@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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
    from unnest(array['settings.manage_organization', 'developer_mode.manage']) k;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;

-- Grants and direct access.
select ok(not has_function_privilege('anon', 'public.get_company_interface()', 'EXECUTE')
      and not has_function_privilege('anon', 'public.set_company_interface_with_audit(text,integer,uuid)', 'EXECUTE'), 'signed-out callers cannot call either function');
select ok(not has_function_privilege('authenticated', 'public.company_interface_actor()', 'EXECUTE'), 'the actor helper is internal');
select ok(not has_table_privilege('authenticated', 'public.tenant_section_controls', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.tenant_section_controls', 'SELECT'), 'no direct table read or write for clients');

-- Default.
select pg_temp.sign_in('staff');
select is(get_company_interface(), '{"interface": "classic", "revision": 0}'::jsonb, 'Classic, revision 0, before anything is chosen');
select ok(not (get_company_interface() ? 'updated_by'), 'staff see no actor details');

-- Refusals.
select pg_temp.sign_out();
select throws_ok($$ select get_company_interface() $$, '42501', null, 'anonymous read is refused');
select pg_temp.sign_in('staff_inactive');
select throws_ok($$ select get_company_interface() $$, '42501', null, 'an inactive account cannot read');
select pg_temp.sign_in('staff');
select throws_ok($$ select set_company_interface_with_audit('focus', 0, gen_random_uuid()) $$, '42501', null, 'staff cannot publish');
select pg_temp.sign_in('admin');
select throws_ok($$ select set_company_interface_with_audit('focus', 0, gen_random_uuid()) $$, '42501', null, 'an admin cannot publish');
select pg_temp.sign_in('director');
select throws_ok($$ select set_company_interface_with_audit('focus', 0, gen_random_uuid()) $$, '42501', null, 'Super Admin dashboard authority is not enough');
select pg_temp.sign_in('settings_manager');
select throws_ok($$ select set_company_interface_with_audit('focus', 0, gen_random_uuid()) $$, '42501', null, 'delegated settings permissions are not enough');
select pg_temp.sign_in('owner_inactive');
select throws_ok($$ select set_company_interface_with_audit('focus', 0, gen_random_uuid()) $$, '42501', null, 'a resigned Super Admin cannot publish');

-- The Super Admin.
select pg_temp.sign_in('owner');
select throws_ok($$ select set_company_interface_with_audit('modern', 0, gen_random_uuid()) $$, '22023', null, 'only classic or focus');
select throws_ok($$ select set_company_interface_with_audit('focus', 5, gen_random_uuid()) $$, '40001', null, 'a stale revision is refused');
create temp table k(key uuid); insert into k values (gen_random_uuid());
select is(set_company_interface_with_audit('focus', 0, (select key from k)), '{"interface": "focus", "revision": 1}'::jsonb, 'Focus is published');
select is(set_company_interface_with_audit('focus', 0, (select key from k)), '{"interface": "focus", "revision": 1}'::jsonb, 'a duplicate submit replays the first answer');
select is((select count(*)::int from audit_logs where action = 'company_interface_changed' and tenant_id = pg_temp.fid('tenant')), 1, 'one audit row for one change');
select is((select old_value || jsonb_build_object('new', new_value - 'request_key') from audit_logs where action = 'company_interface_changed' and tenant_id = pg_temp.fid('tenant')),
          '{"interface": "classic", "revision": 0, "new": {"interface": "focus", "revision": 1}}'::jsonb, 'the audit keeps before and after');
select is((select actor_user_id from audit_logs where action = 'company_interface_changed' and tenant_id = pg_temp.fid('tenant')), pg_temp.fid('profile_owner'), '... and the actor');
select ok(exists (select 1 from tenant_realtime_events where tenant_id = pg_temp.fid('tenant') and topic = 'settings'), 'the settings realtime event is emitted');
select is((select settings_version from tenant_section_controls where tenant_id = pg_temp.fid('tenant')), 0, 'Developer Mode version is untouched');

-- Everyone in the tenant (every branch) sees it; the other tenant does not.
select pg_temp.sign_in('staff_branch2');
select is(get_company_interface() ->> 'interface', 'focus', 'staff in another branch of the tenant get Focus');
select pg_temp.sign_in('owner_other');
select is(get_company_interface() ->> 'interface', 'classic', 'another tenant is unaffected');

-- Back to Classic.
select pg_temp.sign_in('owner');
select is(set_company_interface_with_audit('classic', 1, gen_random_uuid()) ->> 'revision', '2', 'switching back to Classic is a new revision');

select * from finish();
rollback;
