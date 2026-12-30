begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

create temp table login_fixture(label text primary key, auth_id uuid, profile_id uuid);
grant select on login_fixture to authenticated;

do $fixture$
declare
  tenant uuid;
  franchise uuid;
  branch uuid;
  department uuid;
  other_tenant uuid;
  other_branch uuid;
  other_department uuid;
  auth_id uuid;
  profile_id uuid;
  person record;
begin
  insert into tenants(name, slug) values ('Login name fixture', 'login-name-0664') returning id into tenant;
  insert into franchise_groups(tenant_id, name, code) values (tenant, 'Mumbai', 'LN664') returning id into franchise;
  insert into branches(tenant_id, franchise_group_id, name, code)
    values (tenant, franchise, 'Login name store', 'LN664') returning id into branch;
  insert into departments(tenant_id, branch_id, name, code)
    values (tenant, branch, 'Login name department', 'LN664') returning id into department;
  for person in
    select * from (values ('boss', 'super_admin', true), ('admin', 'admin', true),
      ('worker', 'staff', true), ('off', 'super_admin', false)) as people(label, role_name, enabled)
  loop
    insert into auth.users(id, aud, role, email, encrypted_password)
      values (gen_random_uuid(), 'authenticated', 'authenticated', person.label || '-0664@example.invalid', 'synthetic')
      returning id into auth_id;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id,
      employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, username)
      values (tenant, auth_id, branch, department, 'Fixture ' || person.label, 'LN0664-' || person.label,
        person.label || '-0664@example.invalid', person.role_name::user_role, 'active', 'active', person.enabled, person.label || '0664')
      returning id into profile_id;
    insert into login_fixture values (person.label, auth_id, profile_id);
  end loop;

  insert into tenants(name, slug) values ('Other login fixture', 'other-login-0664') returning id into other_tenant;
  insert into branches(tenant_id, name, code) values (other_tenant, 'Other login store', 'LN664')
    returning id into other_branch;
  insert into departments(tenant_id, branch_id, name, code)
    values (other_tenant, other_branch, 'Other login department', 'LN664') returning id into other_department;
  insert into auth.users(id, aud, role, email)
    values (gen_random_uuid(), 'authenticated', 'authenticated', 'other-0664@example.invalid') returning id into auth_id;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id,
    employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, username)
    values (other_tenant, auth_id, other_branch, other_department, 'Fixture other', 'LN0664-other',
      'other-0664@example.invalid', 'staff', 'active', 'active', true, 'other0664') returning id into profile_id;
  insert into login_fixture values ('other', auth_id, profile_id);
end
$fixture$;

create function pg_temp.login_as(person text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', auth_id::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true),
         set_config('request.jwt.claims', jsonb_build_object('sub', auth_id, 'role', 'authenticated')::text, true)
  from login_fixture where label = person
$$;

create function pg_temp.rename_worker(changes jsonb) returns text language sql as $$
  select (public.update_user_profile_with_audit(profile_id, changes)).username
  from login_fixture where label = 'worker'
$$;

create function pg_temp.direct_self_rename() returns boolean language plpgsql as $$
begin
  update public.user_profiles set username = 'direct0664' where auth_user_id = auth.uid();
  return found;
exception when insufficient_privilege then
  return false;
end
$$;

grant execute on function pg_temp.login_as(text), pg_temp.rename_worker(jsonb), pg_temp.direct_self_rename() to authenticated;

select ok(not has_function_privilege('anon', 'public.update_user_profile_with_audit(uuid,jsonb)', 'execute'),
  'anonymous users cannot call the edit RPC');
set local role authenticated;
select pg_temp.login_as('admin');
select throws_ok($$select pg_temp.rename_worker('{"username":"adminchange"}')$$, '42501',
  'Only an active Super Admin can change a login name', 'a regular Admin cannot change a login name');
select pg_temp.login_as('worker');
select throws_ok($$select pg_temp.rename_worker('{"username":"selfchange"}')$$, '42501', null, 'Staff cannot rename their own login');
select ok(not pg_temp.direct_self_rename(), 'Staff cannot bypass the RPC with a direct username update');
select pg_temp.login_as('off');
select throws_ok($$select pg_temp.rename_worker('{"username":"disabledchange"}')$$, '42501', null, 'a disabled Super Admin cannot rename a login');

reset role;
-- Reproduce a legacy dashboard override from before System role promotion.
insert into user_access_profiles(user_profile_id, tenant_id, dashboard_authority)
select p.id, p.tenant_id, 'super_admin' from user_profiles p
join login_fixture f on f.profile_id = p.id where f.label = 'admin';
set local role authenticated;
select pg_temp.login_as('admin');
select is((current_profile()).user_role::text, 'super_admin', 'the legacy override grants dashboard authority');
select throws_ok($$select pg_temp.rename_worker('{"username":"overridechange"}')$$, '42501',
  'Only an active Super Admin can change a login name', 'dashboard authority without the System role cannot change a login name');

select pg_temp.login_as('boss');
select throws_ok($$select public.update_user_profile_with_audit(
  (select profile_id from login_fixture where label = 'other'), '{"username":"crosscompany"}')$$,
  '42501', null, 'a Super Admin cannot rename a user in another tenant');
select throws_ok($$select pg_temp.rename_worker('{"username":" "}')$$, '22023', null, 'a login name cannot be cleared');
select throws_ok($$select pg_temp.rename_worker('{"username":1234}')$$, '22023', null, 'a login name must be a string');
select throws_ok($$select pg_temp.rename_worker('{"username":" ADMIN0664 "}')$$, '23505', null, 'an existing login name cannot be reused');
select is(pg_temp.rename_worker('{"username":"  NewLogin0664  "}'), 'newlogin0664', 'a Super Admin saves a normalized login name');
select is(pg_temp.rename_worker('{"employee_name":"Fixture Updated"}'), 'newlogin0664', 'an ordinary profile edit preserves the login name');

reset role;
select ok(exists (
  select 1 from user_profiles p
  join login_fixture f on f.profile_id = p.id and f.auth_id = p.auth_user_id
  join auth.users a on a.id = p.auth_user_id and a.email = p.email
  where f.label = 'worker' and p.username = 'newlogin0664'
    and a.email = 'worker-0664@example.invalid' and a.encrypted_password = 'synthetic'
), 'the same profile and Auth account keep their email and password');
select ok(exists (
  select 1 from audit_logs
  where action = 'user_updated' and record_id = (select profile_id from login_fixture where label = 'worker')
    and actor_user_id = (select profile_id from login_fixture where label = 'boss')
    and old_value->>'username' = 'worker0664' and new_value->>'username' = 'newlogin0664'
), 'the audited save records the actor and both login names');

select * from finish();
rollback;
