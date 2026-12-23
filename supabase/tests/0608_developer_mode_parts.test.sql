begin;
select plan(22);
set search_path = public, extensions;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('60700000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'parts-admin@example.invalid', crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('60700000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'parts-super@example.invalid', crypt('local-test-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into tenants(id, name, slug) values ('60710000-0000-4000-8000-000000000001', 'Developer Mode parts fixture', 'developer-mode-parts-fixture');
insert into branches(id, tenant_id, name, code) values ('60720000-0000-4000-8000-000000000001', '60710000-0000-4000-8000-000000000001', 'Parts branch', 'DP-B');
insert into departments(id, tenant_id, branch_id, name, code) values ('60730000-0000-4000-8000-000000000001', '60710000-0000-4000-8000-000000000001', '60720000-0000-4000-8000-000000000001', 'Parts department', 'DP-D');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled, week_off)
values
  ('60740000-0000-4000-8000-000000000001', '60700000-0000-4000-8000-000000000001', '60710000-0000-4000-8000-000000000001', '60720000-0000-4000-8000-000000000001', '60730000-0000-4000-8000-000000000001', 'Parts Admin', '0000060801', 'parts-admin@example.invalid', 'DP-A', 'admin', 'active', 'active', true, '{}'),
  ('60740000-0000-4000-8000-000000000002', '60700000-0000-4000-8000-000000000002', '60710000-0000-4000-8000-000000000001', '60720000-0000-4000-8000-000000000001', '60730000-0000-4000-8000-000000000001', 'Parts Super Admin', '0000060802', 'parts-super@example.invalid', 'DP-S', 'super_admin', 'active', 'active', true, '{}');

-- The checks stay in the functions that own them, also after a later migration regenerates one.
select ok((select count(*) from feature_gated_functions) >= 40, 'The parts own their functions');
select is(
  (select count(*) from feature_gated_functions g join pg_proc p on p.proname = g.function_name and p.pronamespace = 'public'::regnamespace
    where p.prosrc !~ ('perform public\.assert_feature_enabled\(''' || replace(g.feature_id, '.', '\.') || '''\)')),
  0::bigint, 'Every owned function checks its own part');
select is((select count(*) from feature_gated_functions g where not exists (select 1 from feature_registry() r where r.id = g.feature_id)),
  0::bigint, 'Every checked part is a Developer Mode part');
select ok(exists(select 1 from feature_gated_functions where function_name = 'crm_v1_gifts' and feature_id = 'crm.v1.gifts')
  and exists(select 1 from feature_gated_functions where function_name like 'crm%gifts' and feature_id = 'crm.v2.gifts'),
  'CRM V1 and CRM V2 pages are checked apart');
select ok(not exists(select 1 from feature_gated_functions where function_name in ('crm_v1_call_log', 'crm_v1_dashboard', 'crm_v1_purchase_shifted', 'attendance_register')),
  'Functions other parts also read are not closed by one part');

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '60700000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$select save_section_controls_with_audit(true, '{}'::jsonb, jsonb_build_object('crm.v1', false), 0, '60750000-0000-4000-8000-000000000001')$$,
  '42501', 'Section controls denied', 'Without developer_mode.manage the parts cannot be changed');

select set_config('request.jwt.claim.sub', '60700000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$select save_section_controls_with_audit(true, '{}'::jsonb, jsonb_build_object('crm.v3', false), 0, '60750000-0000-4000-8000-000000000002')$$,
  '22023', 'Unknown feature: crm.v3', 'An unknown part is refused');
select throws_ok(
  $$select save_section_controls_with_audit(true, '{}'::jsonb, jsonb_build_object('crm.v1', 'no'), 0, '60750000-0000-4000-8000-000000000003')$$,
  '22023', 'Feature availability values must be boolean', 'A switch is true or false');
select lives_ok(
  $$select save_section_controls_with_audit(false, '{}'::jsonb,
      jsonb_build_object('crm.v1', false, 'crm.v1.gifts', false, 'attendance.salary', false), 0, '60750000-0000-4000-8000-000000000004')$$,
  'Super Admin saves sections and parts together');
select is((get_section_availability() -> 'feature_availability' ->> 'crm.v1')::boolean, false, 'The saved part comes back off');
select is((get_section_availability() -> 'feature_availability' ->> 'crm.v2')::boolean, true, 'A part never switched stays on');
select is((get_section_availability() ->> 'developer_mode_enabled')::boolean, false, 'Hiding the strip is saved apart from the parts');
select throws_ok(
  $$select save_section_controls_with_audit(true, '{}'::jsonb, '{}'::jsonb, 0, '60750000-0000-4000-8000-000000000005')$$,
  'PT409', 'Section controls changed; refresh and retry', 'A stale save is refused once with PT409, never 40001');
select lives_ok(
  $$select public.assert_feature_enabled('crm.v1.gifts')$$, 'Developer Mode managers keep every part open');

select set_config('request.jwt.claim.sub', '60700000-0000-4000-8000-000000000001', true);
select is(feature_enabled('crm.v1.referrals'), false, 'A CRM switched off closes its pages');
select is(feature_enabled('crm.v2.referrals'), true, 'The other CRM stays open');
select throws_ok(
  $$select crm_v1_gifts('{}'::jsonb, 0, 10)$$,
  '42501', 'This part of the app is currently unavailable', 'A closed CRM page refuses its own requests');
select throws_ok(
  $$select attendance_salary(date '2026-12-01', null)$$,
  '42501', null, 'A closed tab refuses its own requests');

-- The old save (apps from before 0608) leaves the parts as they are.
select set_config('request.jwt.claim.sub', '60700000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$select save_section_availability_with_audit(true, jsonb_build_object('crm', false), 1, '60750000-0000-4000-8000-000000000006')$$,
  'The old save still works');
select is((get_section_availability() -> 'feature_availability' ->> 'crm.v1.gifts')::boolean, false, 'The old save keeps the parts');

select set_config('request.jwt.claim.sub', '60700000-0000-4000-8000-000000000001', true);
select is(feature_enabled('crm.v2.referrals'), false, 'A section switched off closes all its parts');
reset role;

select set_config('request.jwt.claim.sub', '', true);
select lives_ok($$select public.assert_feature_enabled('crm.v1.gifts')$$, 'Service work without a person is not stopped');

select * from finish();
rollback;
