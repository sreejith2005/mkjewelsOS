begin;
select plan(17);
set search_path = public, extensions;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('61300000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', 'audience-' || n || '@example.invalid', crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()
from generate_series(1, 5) n;
insert into tenants(id, name, slug) values ('61310000-0000-4000-8000-000000000001', 'Audience fixture', 'audience-fixture');
insert into branches(id, tenant_id, name, code) values ('61320000-0000-4000-8000-000000000001', '61310000-0000-4000-8000-000000000001', 'Store', 'AUD-B');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('61330000-0000-4000-8000-000000000001', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', 'Sales', 'AUD-S'),
  ('61330000-0000-4000-8000-000000000002', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', 'Operations', 'AUD-O');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled, week_off)
values
  ('61340000-0000-4000-8000-000000000001', '61300000-0000-4000-8000-000000000001', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', '61330000-0000-4000-8000-000000000002', 'Owner', '0000061301', 'audience-1@example.invalid', 'AUD-1', 'super_admin', 'active', 'active', true, '{}'),
  ('61340000-0000-4000-8000-000000000002', '61300000-0000-4000-8000-000000000002', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', '61330000-0000-4000-8000-000000000002', 'Admin Asha', '0000061302', 'audience-2@example.invalid', 'AUD-2', 'admin', 'active', 'active', true, '{}'),
  ('61340000-0000-4000-8000-000000000003', '61300000-0000-4000-8000-000000000003', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', '61330000-0000-4000-8000-000000000001', 'Sales Sam', '0000061303', 'audience-3@example.invalid', 'AUD-3', 'staff', 'active', 'active', true, '{}'),
  ('61340000-0000-4000-8000-000000000004', '61300000-0000-4000-8000-000000000004', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', '61330000-0000-4000-8000-000000000002', 'Ops Omi', '0000061304', 'audience-4@example.invalid', 'AUD-4', 'staff', 'active', 'active', true, '{}'),
  ('61340000-0000-4000-8000-000000000005', '61300000-0000-4000-8000-000000000005', '61310000-0000-4000-8000-000000000001', '61320000-0000-4000-8000-000000000001', '61330000-0000-4000-8000-000000000001', 'Sales Riya', '0000061305', 'audience-5@example.invalid', 'AUD-5', 'staff', 'active', 'active', true, '{}');
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect)
values ('61310000-0000-4000-8000-000000000001', '61340000-0000-4000-8000-000000000005', 'attendance.view_team', 'grant');

create function pg_temp.allowed(p_who text) returns boolean language sql as $$
  select (e ->> 'allowed')::boolean from jsonb_array_elements(public.permission_audience('attendance.view_team') -> 'people') e where upper(e ->> 'name') = upper(p_who) $$;
create function pg_temp.revision() returns text language sql as $$ select public.permission_audience('attendance.view_team') ->> 'revision' $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '61300000-0000-4000-8000-000000000002', true);
select throws_ok($$ select public.permission_audience('attendance.view_team') $$, '42501', 'Permission management denied', 'an Admin cannot read who has access');
select throws_ok($$ select public.permission_access_overview() $$, '42501', 'Permission management denied', 'nor the overview');
select throws_ok($$ select public.save_permission_audience_with_audit('attendance.view_team', '{"staff": true}', '{}', '{}', '{}', null) $$,
  '42501', 'Permission management denied', 'nor change it');

select set_config('request.jwt.claim.sub', '61300000-0000-4000-8000-000000000001', true);
select is(jsonb_array_length(public.permission_audience('attendance.view_team') -> 'people'), 5, 'everyone who has not left is listed');
select is(pg_temp.allowed('Sales Riya'), true, 'a personal setting shows as access');
select is(pg_temp.allowed('Ops Omi'), false, 'staff do not see the team register by default');

-- Everyone except Sales.
select lives_ok($$ select public.save_permission_audience_with_audit('attendance.view_team',
    '{"staff": true, "doer": true, "housekeeping": true}', '{"61330000-0000-4000-8000-000000000001": "deny"}', '{}', '{}', pg_temp.revision()) $$,
  'everyone except Sales is saved in one step');
select is(pg_temp.allowed('Ops Omi'), true, 'outside Sales: allowed');
select is(pg_temp.allowed('Sales Sam'), false, 'in Sales: not allowed');
select is(pg_temp.allowed('Sales Riya'), true, 'her own setting still wins over her department');
select ok(exists (select 1 from audit_logs where action = 'permission_audience_saved' and new_value ->> 'permission' = 'attendance.view_team' and (new_value ->> 'people_with_access')::integer = 4)
  and exists (select 1 from audit_logs where action = 'department_permissions_saved' and record_id = '61330000-0000-4000-8000-000000000001'),
  'one summary row and the usual department row are audited');
select is((select (e ->> 'allowed')::integer from jsonb_array_elements(public.permission_access_overview() -> 'permissions') e where e ->> 'key' = 'attendance.view_team'), 4,
  'the overview counts the same people');

select throws_ok($$ select public.save_permission_audience_with_audit('attendance.view_team', '{"staff": false}', '{}', '{}', '{}', 'stale') $$,
  'PT409', 'Someone changed this permission; reload and try again', 'a save from old rules is refused once, never retried');
select throws_ok($$ select public.save_permission_audience_with_audit('attendance.view_team', '{"staff": false}', '{}', '{}', '{"61340000-0000-4000-8000-000000000001": "deny"}', pg_temp.revision()) $$,
  '42501', null, 'nobody changes their own access');
select is(pg_temp.allowed('Ops Omi'), true, 'and the refused save changed nothing');

-- Only these: no role, only Operations.
select lives_ok($$ select public.save_permission_audience_with_audit('attendance.view_team',
    '{"staff": false, "doer": false, "housekeeping": false, "manager": false, "hr": false, "admin": false}',
    '{"61330000-0000-4000-8000-000000000001": null, "61330000-0000-4000-8000-000000000002": "grant"}', '{}', '{}', pg_temp.revision()) $$,
  'only Operations is saved in one step');
select ok(pg_temp.allowed('Ops Omi') and pg_temp.allowed('Admin Asha') and not pg_temp.allowed('Sales Sam') and pg_temp.allowed('Sales Riya'),
  'Operations and the person allowed by name have access, Sales does not');
reset role;

select * from finish();
rollback;
