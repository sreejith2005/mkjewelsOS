-- 0572: the CRM team's access is set for its department, closer by designation; the role follows the department (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

create temp table fx(label text primary key, id uuid);
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.person(p_label text, p_role text, p_dept text, p_branch text default 'bandra') returns uuid language plpgsql as $$
declare v_auth uuid; v_id uuid;
begin
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_label || '-0572@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (pg_temp.fx('tenant'), v_auth, pg_temp.fx(p_branch), pg_temp.fx(p_dept), '0572 ' || p_label, 'E0572-' || p_label, p_label || '-0572@test.local', p_role::user_role, 'active', 'active', true) returning id into v_id;
  insert into fx values (p_label, v_id), (p_label || '_auth', v_auth);
  return v_id;
end $$;
do $$
declare t uuid; b uuid; a uuid; d uuid;
begin
  insert into tenants(name, slug) values ('0572 test', 'crm-0572') returning id into t;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Bandra 572', 'S0572') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Andheri 572', 'A0572') returning id into a;
  insert into fx values ('tenant', t), ('bandra', b), ('andheri', a);
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'CRM', 'C0572') returning id into d; insert into fx values ('crm_bandra', d);
  insert into departments(tenant_id, branch_id, name, code) values (t, a, 'Crm', 'C0572A') returning id into d; insert into fx values ('crm_andheri', d);
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0572') returning id into d; insert into fx values ('sales', d);
  insert into dropdown_masters(tenant_id, master_type, label, value, is_active) values (t, 'designation', 'Zzq CRM Executive', 'zzq_crm_executive', true) returning id into d; insert into fx values ('executive', d);
end $$;
select pg_temp.person('boss', 'super_admin', 'sales'), pg_temp.person('asha', 'staff', 'crm_bandra'), pg_temp.person('bina', 'staff', 'crm_andheri', 'andheri'),
       pg_temp.person('sam', 'staff', 'sales'), pg_temp.person('mgr', 'manager', 'crm_bandra'), pg_temp.person('old', 'crm', 'sales');
create function pg_temp.role_of(p text) returns text language sql as $$ select user_role::text from user_profiles where id = pg_temp.fx(p) $$;
create function pg_temp.may(p text, p_key text) returns boolean language sql as $$ select permission_effective_for(pg_temp.fx(p), p_key) $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who || '_auth'), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who || '_auth')::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- 1. The role follows the department --------------------------------------------------------------------------------------
select is((select string_agg(is_crm::text, ' ' order by code) from departments where tenant_id = pg_temp.fx('tenant')), 'true true false', 'the CRM departments of every store are the CRM team; Sales is not');
select is(pg_temp.role_of('asha') || ' ' || pg_temp.role_of('bina') || ' ' || pg_temp.role_of('sam') || ' ' || pg_temp.role_of('mgr'), 'crm crm staff manager', 'Staff of a CRM department are CRM without anyone choosing it; a manager stays one');
select ok(pg_temp.may('asha', 'crm.view') and pg_temp.may('asha', 'crm.walkin') and not pg_temp.may('sam', 'crm.walkin'), 'so the department alone opens CRM and walk-ins');
update user_profiles set department_id = pg_temp.fx('sales') where id = pg_temp.fx('asha');
select is(pg_temp.role_of('asha') || ' ' || pg_temp.may('asha', 'crm.walkin')::text, 'staff false', 'leaving the department takes it away');
update user_profiles set department_id = pg_temp.fx('crm_bandra') where id = pg_temp.fx('asha');
select is(pg_temp.role_of('asha'), 'crm', '... and coming back gives it again');
update user_profiles set user_role = 'staff' where id = pg_temp.fx('asha');
select is(pg_temp.role_of('asha'), 'crm', 'choosing Staff for someone in the CRM department keeps them CRM');
update user_profiles set user_role = 'crm', employee_name = '0572 old' where id = pg_temp.fx('old');
select is(pg_temp.role_of('old'), 'crm', 'a save that changes nothing leaves an old CRM role outside the department alone');
update user_profiles set user_role = 'staff' where id = pg_temp.fx('old');
select is(pg_temp.role_of('old'), 'staff', '... until it is set to Staff');
select is(user_role_hierarchy_rank('crm'), user_role_hierarchy_rank('staff'), 'CRM is no rank above Staff');

-- 2. One setting for the whole team ------------------------------------------------------------------------------------------
select pg_temp.sign_in('boss');
select lives_ok($$ select save_department_permissions_with_audit(pg_temp.fx('crm_bandra'), '{"reports.export":"deny","customers.export":"grant","crm.gift_entries":"grant"}') $$, 'a department can set any action, not only sections');
select is(pg_temp.may('asha', 'reports.export')::text || pg_temp.may('bina', 'reports.export') || pg_temp.may('asha', 'customers.export') || pg_temp.may('bina', 'customers.export'), 'falsefalsetruetrue', 'it holds for the CRM staff of every store');
select ok(pg_temp.may('mgr', 'customers.export') and not pg_temp.may('mgr', 'reports.export'), '... and for the manager in that department');
select ok(not pg_temp.may('sam', 'customers.export'), '... and for nobody in Sales');
select is((select new_value ->> 'all_crm_departments' from audit_logs where action = 'department_permissions_saved' and actor_user_id = pg_temp.fx('boss')), 'true', '... and is in the audit log once');
select lives_ok($$ select save_department_permissions_with_audit(pg_temp.fx('sales'), '{"customers.verify":"grant"}') $$, 'another department is set on its own');
select ok(pg_temp.may('sam', 'customers.verify') and not exists (select 1 from department_permission_overrides where department_id = pg_temp.fx('crm_bandra') and permission_key = 'customers.verify'), '... without touching CRM');
select throws_ok($$ select save_department_permissions_with_audit(pg_temp.fx('crm_bandra'), '{"tasks.quick_delegation":"grant"}') $$, '22023', null, 'what is given person by person cannot be given to a department');
select throws_ok($$ select save_department_permissions_with_audit(pg_temp.fx('crm_bandra'), '{"permissions.manage":"grant"}') $$, '22023', null, 'nor what belongs to a Super Admin');
select throws_ok($$ select save_role_permissions_with_audit('crm', '{"reports.export":true}') $$, '22023', null, 'the CRM role is not set any more');

-- 3. The designation goes deeper than the department, the person deepest ---------------------------------------------------------
update user_profiles set designation_id = pg_temp.fx('executive') where id = pg_temp.fx('asha');
select save_designation_permissions_with_audit(pg_temp.fx('executive'), '{"reports.export":"grant","crm.view":"deny"}') is not null;
select is(pg_temp.may('asha', 'reports.export')::text || pg_temp.may('bina', 'reports.export'), 'truefalse', 'a designation wins over the department, for those who have it');
select ok(not pg_temp.may('asha', 'crm.view') and pg_temp.may('bina', 'crm.view'), '... also to refuse');
select is((select u -> 'inherited' ->> 'crm.view' from jsonb_array_elements(get_section_access_matrix() -> 'users') u where u ->> 'id' = pg_temp.fx('asha')::text), 'false', 'the section table says the same');
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fx('asha'), pg_temp.fx('tenant'), 'crm.view', 'grant');
select ok(pg_temp.may('asha', 'crm.view'), 'a person''s own setting wins over both');
select is((select r ->> 'department' || ' ' || (r ->> 'designation') from jsonb_array_elements(get_user_access_breakdown(pg_temp.fx('asha')) -> 'rows') r where r ->> 'key' = 'reports.export'), 'deny grant', 'the person''s page shows both');

-- 4. A new store's CRM department ----------------------------------------------------------------------------------------------------
do $$ declare d uuid; begin
  insert into departments(tenant_id, branch_id, name, code) values (pg_temp.fx('tenant'), pg_temp.fx('andheri'), 'CRM Evening', 'C0572E') returning id into d; insert into fx values ('crm_new', d);
  insert into departments(tenant_id, branch_id, name, code) values (pg_temp.fx('tenant'), pg_temp.fx('andheri'), 'Client care', 'C0572F') returning id into d; insert into fx values ('care', d);
end $$;
select is((select count(*)::int from department_permission_overrides where department_id = pg_temp.fx('crm_new')), 3, 'starts with the team''s permissions');
select pg_temp.person('carla', 'staff', 'care', 'andheri') is not null;
select is(pg_temp.role_of('carla'), 'staff', 'another department has none of it');
update departments set name = 'Client care CRM' where id = pg_temp.fx('care');
select is(pg_temp.role_of('carla') || ' ' || pg_temp.may('carla', 'customers.export')::text, 'crm true', 'renamed to a CRM department, its people join the team');
update departments set name = 'Client relations' where id = pg_temp.fx('care');
select ok(pg_temp.role_of('carla') = 'crm' and (select is_crm from departments where id = pg_temp.fx('care')), 'a later name does not take their access away');

-- 5. What the page gets, and who may not ------------------------------------------------------------------------------------------------
select ok(not (get_permission_admin_context() -> 'roles' ? 'crm') and (get_permission_admin_context() -> 'roles' ? 'staff'), 'the roles offered have no CRM');
select is((select d ->> 'is_crm' from jsonb_array_elements(get_permission_admin_context() -> 'departments') d where d ->> 'id' = pg_temp.fx('crm_bandra')::text), 'true', '... and the departments say which are CRM');
select pg_temp.sign_in('mgr');
select throws_ok($$ select save_department_permissions_with_audit(pg_temp.fx('crm_bandra'), '{"customers.export":"grant"}') $$, '42501', null, 'only who may manage permissions changes them');
select ok(not has_table_privilege('authenticated', 'public.departments', 'UPDATE') and not has_function_privilege('authenticated', 'public.department_permission_allowed(text)', 'EXECUTE'), 'nothing here is open to the app directly');
select * from finish();
rollback;
