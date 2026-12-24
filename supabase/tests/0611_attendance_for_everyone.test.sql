-- Attendance for everyone (owner 2026-12-24): its migration runs inside 0611_marketing_guided.sql, part 1.
begin;
select plan(6);
set search_path = public, extensions;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('61010000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'everyone-staff@example.invalid', crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());
insert into tenants(id, name, slug) values ('61020000-0000-4000-8000-000000000001', 'Attendance for everyone', 'attendance-for-everyone');
insert into branches(id, tenant_id, name, code) values ('61030000-0000-4000-8000-000000000001', '61020000-0000-4000-8000-000000000001', 'Store', 'AFE-B');
insert into departments(id, tenant_id, branch_id, name, code) values ('61040000-0000-4000-8000-000000000001', '61020000-0000-4000-8000-000000000001', '61030000-0000-4000-8000-000000000001', 'Sales', 'AFE-D');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled, week_off)
values ('61050000-0000-4000-8000-000000000001', '61010000-0000-4000-8000-000000000001', '61020000-0000-4000-8000-000000000001', '61030000-0000-4000-8000-000000000001', '61040000-0000-4000-8000-000000000001', 'Everyone Staff', '0000061011', 'everyone-staff@example.invalid', 'AFE-S', 'staff', 'active', 'active', true, '{}');

select is((select default_roles from permission_catalog where key = 'attendance.view'),
  array['super_admin', 'admin', 'manager', 'hr', 'crm', 'staff', 'doer', 'housekeeping']::user_role[], 'Attendance is open to every role by default');
select ok(permission_effective_for('61050000-0000-4000-8000-000000000001', 'attendance.view'), 'staff open Attendance');


select set_config('request.jwt.claim.sub', '61010000-0000-4000-8000-000000000001', true);
select ok(module_enabled('availability'), 'Working status and Leave are open while Attendance is');

insert into tenant_section_controls(tenant_id, developer_mode_enabled, section_availability, settings_version)
values ('61020000-0000-4000-8000-000000000001', false, '{"attendance": false, "availability": true}', 1);
select is(module_enabled('availability'), false, 'switching Attendance off closes Availability''s screens too');
select is(module_enabled('attendance'), false, 'and Attendance itself');
update tenant_section_controls set section_availability = '{"attendance": true, "availability": true}' where tenant_id = '61020000-0000-4000-8000-000000000001';
select ok(module_enabled('availability'), 'switching Attendance on opens them again');

select * from finish();
rollback;
