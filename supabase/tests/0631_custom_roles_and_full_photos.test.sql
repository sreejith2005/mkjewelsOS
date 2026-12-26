-- 0631: custom roles and full profile photos (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('PT test', 'pt-test') returning id into t;
  insert into tenants(name, slug) values ('PT other', 'pt-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'PT01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'PT02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'PTD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'PT01'),
      ('owner', 'super_admin', 'active', true, 'PT01'),
      ('admin', 'admin', 'active', true, 'PT01'),
      ('staff', 'staff', 'active', true, 'PT01'),
      ('staff2', 'staff', 'active', true, 'PT01'),
      ('office', 'staff', 'active', true, 'PT01'),
      ('visitor', 'staff', 'active', true, 'PT01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-pt@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'PTO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'PTD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EPT-' || p.name, p.name || '-pt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'PT02' then b2 else b end, d, 'CI ' || p.name, 'EPT-' || p.name, p.name || '-pt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    end if;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('branch', b), ('branch2', b2);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;


grant select on fx to authenticated;
create temp table made(label text primary key, id uuid); grant select, insert on made to authenticated;
create function pg_temp.role(p_label text) returns uuid language sql as $$ select id from made where label = p_label $$;
create function pg_temp.can(p_who text, p_key text) returns boolean language sql security definer as $$ select public.permission_effective_for(pg_temp.fid('profile_' || p_who), p_key) $$;
create function pg_temp.version(p_label text) returns integer language sql security definer as $$ select version from public.custom_roles where id = pg_temp.role(p_label) $$;
create function pg_temp.give(p_who text, p_role text) returns void language sql as $$ select public.set_user_custom_role_with_audit(pg_temp.fid('profile_' || p_who), pg_temp.role(p_role)) $$;

-- Making a role.
select pg_temp.sign_in('admin'); set local role authenticated;
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "MIS", "base_role": "staff"}') $$, '42501', null, 'an Admin makes no role');
select throws_ok($$ select public.save_permission_audience_with_audit('crm.upload_calls', '{}', '{}', '{}', '{}', 'x', '{}') $$, '42501', null, 'nor changes who has access');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok($$ insert into made select 'mis', public.save_custom_role_with_audit(null, '{"name": " MIS ", "description": "Reports", "base_role": "staff", "permissions": {"calls.view": true, "crm.upload_calls": true, "reports.view": false}}') $$, 'a Super Admin makes MIS');
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "mis", "base_role": "staff"}') $$, '22023', 'A role named mis exists already', 'once');
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "HR", "base_role": "staff"}') $$, '22023', null, 'a system role keeps its name');
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "Boss", "base_role": "super_admin"}') $$, '22023', null, 'no role works like Super Admin');
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "Boss", "base_role": "staff", "permissions": {"permissions.manage": true}}') $$, '22023', null, 'nor gives Super Admin permissions');
select throws_ok($$ select public.save_custom_role_with_audit(null, '{"name": "Boss", "base_role": "staff", "permissions": {"tasks.view_all": true}}') $$, '22023', null, 'nor those that follow the system role');

-- What it gives.
select ok(not pg_temp.can('staff', 'crm.upload_calls') and pg_temp.can('staff', 'reports.view'), 'before: as Staff');
select lives_ok($$ select pg_temp.give('staff', 'mis') $$, 'a person is given MIS');
select ok(pg_temp.can('staff', 'crm.upload_calls'), 'and may import calls');
select ok(not pg_temp.can('staff', 'reports.view'), 'a no in the role is a no');
select ok(pg_temp.can('staff', 'attendance.view') and not pg_temp.can('staff', 'users.manage'), 'what the role does not say follows Staff');
select ok(not pg_temp.can('staff2', 'crm.upload_calls'), 'others stay as they were');
select throws_ok(format($$ select public.set_user_custom_role_with_audit(%L, %L) $$, pg_temp.fid('profile_owner'), pg_temp.role('mis')), '42501', null, 'nobody changes their own role');
select lives_ok(format($$ select public.save_user_access_with_audit(%L, '{"crm.upload_calls": "deny"}', 'unchanged') $$, pg_temp.fid('profile_staff')), 'a setting on the person');
select ok(not pg_temp.can('staff', 'crm.upload_calls'), 'wins over the role');
select lives_ok(format($$ select public.save_user_access_with_audit(%L, '{"crm.upload_calls": null}', 'unchanged') $$, pg_temp.fid('profile_staff')), 'and is taken back');

-- The screens say the same as the resolver.
select ok((select bool_and((r ->> 'effective')::boolean = pg_temp.can('staff', r ->> 'key')) and bool_or(r ->> 'key' = 'crm.upload_calls' and (r ->> 'role_default')::boolean and (r ->> 'role_configured')::boolean)
  from jsonb_array_elements(public.get_user_access_breakdown(pg_temp.fid('profile_staff')) -> 'rows') r), 'the person''s access page');
select is((select (u -> 'inherited' ->> 'reports.view')::boolean from jsonb_array_elements(public.get_section_access_matrix() -> 'users') u where u ->> 'id' = pg_temp.fid('profile_staff')::text), false, 'Section access');
select is((select r -> 'permissions' ->> 'crm.upload_calls' from jsonb_array_elements(public.get_permission_admin_context() -> 'custom_roles') r where r ->> 'name' = 'MIS'), 'true', 'Permission management');
select is((select (r ->> 'configured')::boolean from jsonb_array_elements(public.permission_audience('crm.upload_calls') -> 'custom_roles') r where r ->> 'name' = 'MIS'), true, 'Who has access');
select lives_ok($$ select public.save_permission_audience_with_audit('crm.upload_calls', '{}', '{}', '{}', '{}', public.permission_audience('crm.upload_calls') ->> 'revision', jsonb_build_object(pg_temp.role('mis')::text, false)) $$, 'where it is changed too');
select ok(not pg_temp.can('staff', 'crm.upload_calls'), 'with the same result');

-- Changing it.
select throws_ok($$ select public.save_custom_role_with_audit(pg_temp.role('mis'), '{"name": "MIS", "base_role": "staff"}', 1) $$, 'PT409', null, 'an old copy is not saved over a newer one');
select lives_ok($$ select public.save_custom_role_with_audit(pg_temp.role('mis'), '{"name": "MIS", "base_role": "manager", "permissions": {"crm.upload_calls": true}, "salary": "see"}', pg_temp.version('mis')) $$, 'MIS now works like a Manager and sees salary');
reset role;
select is((select user_role::text from user_profiles where id = pg_temp.fid('profile_staff')), 'manager', 'its people take that system role');
select is((select count(*)::int from user_custom_roles where user_profile_id = pg_temp.fid('profile_staff')), 1, 'and keep MIS');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.get_my_access_context() ->> 'custom_role', 'MIS', 'the person sees the role''s name');
select is(public.attendance_home() -> 'can' ->> 'salary', '1', 'and salary');
select throws_ok($$ select public.salary_pay_save('[]') $$, '42501', null, 'without changing it');
select throws_ok($$ select public.custom_role_list(), public.remove_custom_role_with_audit(pg_temp.role('mis')) $$, '42501', null, 'and changes no role');
reset role;

-- Someone who adds users.
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok($$ insert into made select 'hr2', public.save_custom_role_with_audit(null, '{"name": "HR Executive", "base_role": "hr", "permissions": {"users.view": true, "users.manage": true}}') $$, 'a role that adds users');
select lives_ok($$ insert into made select 'plain', public.save_custom_role_with_audit(null, '{"name": "Runner", "base_role": "staff", "permissions": {"reports.view": false}}') $$, 'and a plain one');
select lives_ok($$ select pg_temp.give('hr', 'hr2') $$, 'given to HR');
reset role;
update user_profiles set created_by = pg_temp.fid('profile_hr'), created_at = now() where id = pg_temp.fid('profile_staff2');
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok($$ select pg_temp.give('office', 'plain') $$, '42501', 'Only a Super Admin can change this role', 'HR changes nobody''s role');
select throws_ok(format($$ select public.set_user_custom_role_with_audit(%L, %L) $$, pg_temp.fid('profile_staff2'), pg_temp.role('mis')), '42501', null, 'gives no role above their own access');
select lives_ok($$ select pg_temp.give('staff2', 'plain') $$, 'but gives a plain role to someone just added');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select throws_ok($$ select pg_temp.give('visitor', 'plain') $$, '42501', null, 'another company reaches neither');
reset role;

-- Leaving a role.
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok(format($$ select public.update_user_profile_with_audit(%L, '{"user_role": "staff"}') $$, pg_temp.fid('profile_hr')), 'a new system role');
reset role;
select is((select count(*)::int from user_custom_roles where user_profile_id = pg_temp.fid('profile_hr')), 0, 'ends the custom one');
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.remove_custom_role_with_audit(pg_temp.role('mis')), 1, 'MIS is removed');
select ok(pg_temp.can('staff', 'reports.view'), 'its people have what the system role gives');
reset role;
select ok(not has_table_privilege('authenticated', 'public.custom_roles', 'SELECT') and not has_function_privilege('anon', 'public.custom_role_list()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.write_custom_role_permissions(uuid,uuid,jsonb)', 'EXECUTE'), 'nothing is read or written around the functions');

-- Photos.
create function pg_temp.jpeg(n integer) returns text language sql as $$ select translate(encode('\xffd8ffe0'::bytea || decode(repeat('ab', n), 'hex'), 'base64'), E'\n', '') $$;
select pg_temp.sign_in('staff'); set local role authenticated;
select lives_ok($$ select public.save_profile_photo(pg_temp.jpeg(2000), pg_temp.jpeg(9000)) $$, 'a person saves a photo, small and large');
select throws_ok(format($$ select public.profile_photo_full(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'and does not open it in full');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.profile_photo_full(pg_temp.fid('profile_staff')), pg_temp.jpeg(9000), 'a Super Admin does');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select is(public.profile_photo_full(pg_temp.fid('profile_staff')), null, 'only in their own company');
reset role;
select * from finish();
rollback;
