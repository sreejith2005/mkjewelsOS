begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

do $fixture$
declare
  tenant uuid;
  branch uuid;
  department uuid;
  auth_id uuid;
  person record;
begin
  insert into tenants(name, slug) values ('Short login fixture', 'short-login-0670') returning id into tenant;
  insert into branches(tenant_id, name, code) values (tenant, 'Short login store', 'LN670') returning id into branch;
  insert into departments(tenant_id, branch_id, name, code)
    values (tenant, branch, 'Short login department', 'LN670') returning id into department;
  for person in
    select * from (values
      ('active', 'TESTAVA MIDDLE MEHTA', 'testavamiddlemehta', 'staff', 'active', true),
      ('inactive', 'TESTELA VINAY SHAH', 'testelavinayshah', 'staff', 'inactive', false),
      ('same1', 'TESTLAL REKHA PATEL', 'testlalrekhapatel', 'staff', 'inactive', false),
      ('same2', 'TESTLAL ARUN PATEL', 'testlalarunpatel', 'staff', 'inactive', false),
      ('reserved', 'TESTKIA KUMAR SINGH', 'testkiakumarsingh', 'staff', 'active', true),
      ('owner', 'TESTKIA ALTERNATE', 'testkiasingh', 'staff', 'active', true),
      ('system', 'SUPER ADMIN', 'testsystemadmin0670', 'super_admin', 'active', true)
    ) as people(code, name, username, role_name, status, enabled)
  loop
    insert into auth.users(id, aud, role, email, encrypted_password)
      values (gen_random_uuid(), 'authenticated', 'authenticated', person.code || '-0670@example.invalid', 'synthetic')
      returning id into auth_id;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name,
      employee_code, email, user_role, working_status, account_status, is_login_enabled, username)
      values (tenant, auth_id, branch, department, person.name, 'LN0670-' || person.code, person.code || '-0670@example.invalid',
        person.role_name::user_role, 'active', person.status::user_account_status, person.enabled, person.username);
  end loop;
end
$fixture$;

\ir ../migrations/0670_standardize_employee_login_names.sql

select is((select username from user_profiles where employee_code = 'LN0670-active'),
  'testavamehta', 'the active employee uses first and last name only');
select is((select username from user_profiles where employee_code = 'LN0670-inactive'),
  'testelashah', 'inactive employee logins are standardized too');
select is((select array_agg(username order by employee_code) from user_profiles where employee_code like 'LN0670-same%'),
  array['testlalrekhapatel', 'testlalarunpatel'], 'matching names do not result in a guessed assignment');
select is((select username from user_profiles where employee_code = 'LN0670-reserved'),
  'testkiakumarsingh', 'a login currently owned by someone else is skipped');
select is((select username from user_profiles where employee_code = 'LN0670-system'),
  'testsystemadmin0670', 'the shared Super Admin login is excluded');
select ok(exists (
  select 1 from audit_logs log
  join user_profiles p on p.id = log.record_id and p.employee_code = 'LN0670-active'
  join auth.users a on a.id = p.auth_user_id
  where log.action = 'employee_login_name_standardized'
    and log.old_value->>'username' = 'testavamiddlemehta' and log.new_value->>'username' = 'testavamehta'
    and a.email = 'active-0670@example.invalid' and a.encrypted_password = 'synthetic'
), 'the migration records the rename without replacing the Auth identity');

select * from finish();
rollback;
