begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);

insert into tenants(id, name, slug) values ('f5690000-0000-0000-0000-000000000001', 'Form Defaults Test', 'form-defaults-test');
insert into branches(id, tenant_id, name, code) values
  ('f5690000-0000-0000-0000-000000000002', 'f5690000-0000-0000-0000-000000000001', 'Andheri', 'AND');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('f5690000-0000-0000-0000-000000000005','f5690000-0000-0000-0000-000000000001','f5690000-0000-0000-0000-000000000002','Sales','SALES');
insert into auth.users(id, aud, role, email) values
  ('f5690000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'form-defaults@example.invalid');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, is_login_enabled)
values ('f5690000-0000-0000-0000-000000000004','f5690000-0000-0000-0000-000000000003','f5690000-0000-0000-0000-000000000001',
  'f5690000-0000-0000-0000-000000000002','f5690000-0000-0000-0000-000000000005','Form Defaults Test Author','F569','form-defaults@example.invalid','super_admin','active',true);
insert into dropdown_master_categories(tenant_id, category_key, display_name)
values ('f5690000-0000-0000-0000-000000000001', 'test_branches', 'Test branches');
insert into dropdown_masters(tenant_id, master_type, value, label) values
  ('f5690000-0000-0000-0000-000000000001','test_branches','AND','Andheri'),
  ('f5690000-0000-0000-0000-000000000001','test_branches','BAN','Bandra');

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'f5690000-0000-0000-0000-000000000003', true);
select throws_ok($$select normalize_form_fields('[{"key":"visit","label":"Visit","type":"date","validation":{"prefill":"current_datetime"}}]')$$,
  '22023', 'Field validation contains unsupported values', 'current date and time requires a datetime question');
-- Since 0624 a dropdown with its own choices may open on the branch too; a text question still may not.
select throws_ok($$select normalize_form_fields('[{"key":"store","label":"Store","type":"text","validation":{"prefill":"profile_branch"}}]')$$,
  '22023', 'Field validation contains unsupported values', 'branch prefill requires a dropdown or Branch question');
select throws_ok($$select normalize_form_fields('[{"key":"visit","label":"Visit","type":"datetime","editable":false,"validation":{"prefill":"current_datetime"}}]')$$,
  '22023', 'Field validation contains unsupported values', 'a prefilled question must be editable');
select throws_ok($$select normalize_form_fields('[{"key":"visit","label":"Visit","type":"datetime","validation":{"prefill":"unknown"}}]')$$,
  '22023', 'Field validation contains unsupported values', 'unknown opening values are rejected');

create temp table form_default_fixture(id uuid);
grant all on form_default_fixture to authenticated;
set local role authenticated;
insert into form_default_fixture
select save_form_draft_with_audit(null, '{"name":"Visit defaults","permissions":{"roles":["super_admin","staff"]}}',
  '[{"key":"visit","label":"Visit","type":"datetime","required":true,"validation":{"prefill":"current_datetime"}},
    {"key":"store","label":"Store","type":"select","required":true,"optionSource":{"kind":"master","masterType":"test_branches"},"validation":{"prefill":"profile_branch"}}]');
select is((select validation->>'prefill' from form_fields where form_template_id=(select id from form_default_fixture) and field_key='visit'),
  'current_datetime', 'the audited draft saves the date and time setting');
select is((select validation->>'prefill' from form_fields where form_template_id=(select id from form_default_fixture) and field_key='store'),
  'profile_branch', 'the audited draft saves the branch setting');
select lives_ok($$select publish_form_with_audit((select id from form_default_fixture))$$, 'both settings survive publish validation');
select lives_ok($$select submit_form_with_audit((select id from form_default_fixture), '{"visit":"2026-12-16T21:13","store":"BAN"}')$$,
  'submission accepts the edited time and a different listed branch');
select is((select data from form_submissions where form_template_id=(select id from form_default_fixture)),
  '{"visit":"2026-12-16T21:13","store":"BAN"}'::jsonb, 'submission stores the chosen answers');
select throws_ok($$select submit_form_with_audit((select id from form_default_fixture), '{"visit":"2026-12-16T21:13","store":"missing"}')$$,
  '22023', 'Field store contains an invalid option', 'the default leaves the server choice validation in force');

select * from finish();
rollback;
