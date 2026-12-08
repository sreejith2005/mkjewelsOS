begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

create temp table fixture (
  name text primary key,
  profile_id uuid not null default gen_random_uuid(),
  auth_id uuid not null default gen_random_uuid()
);
insert into fixture (name)
values ('Manager'), ('Admin'), ('Staff'), ('Assistant'), ('Second Assistant'), ('Former'), ('Other Store'), ('Other Tenant');

do $$
declare
  company uuid;
  outsider_company uuid;
  main_store uuid;
  other_store uuid;
  outsider_store uuid;
  department uuid;
  outsider_department uuid;
  designation uuid;
begin
  insert into tenants (name, slug) values ('Quick delegation fixture', 'quick-delegation-fixture') returning id into company;
  insert into tenants (name, slug) values ('Outside quick delegation', 'outside-quick-delegation') returning id into outsider_company;
  insert into branches (tenant_id, name, code) values (company, 'Main store', 'QD1') returning id into main_store;
  insert into branches (tenant_id, name, code) values (company, 'Other store', 'QD2') returning id into other_store;
  insert into branches (tenant_id, name, code) values (outsider_company, 'Outside store', 'QD3') returning id into outsider_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'QDS') returning id into department;
  insert into departments (tenant_id, name, code) values (outsider_company, 'Sales', 'QDS') returning id into outsider_department;
  insert into dropdown_masters (tenant_id, master_type, value, label) values (company, 'designation', 'qd_sales_executive', 'Sales Executive') returning id into designation;

  insert into auth.users (id, aud, role, email)
  select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, designation_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Other Tenant' then outsider_company else company end,
    case name when 'Other Tenant' then outsider_store when 'Other Store' then other_store else main_store end,
    case when name = 'Other Tenant' then outsider_department else department end,
    case when name = 'Assistant' then designation end,
    name, 'QD-' || replace(name, ' ', '-'), auth_id::text || '@example.invalid',
    case name when 'Manager' then 'manager'::user_role when 'Admin' then 'admin'::user_role else 'staff'::user_role end,
    case when name = 'Former' then 'inactive'::working_status else 'active'::working_status end,
    'active', true
  from fixture;
end;
$$;

-- Since 0517 Quick delegation needs an explicit user grant (Settings > Permissions).
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select u.id, u.tenant_id, 'tasks.quick_delegation', 'grant'
from user_profiles u join fixture f on f.profile_id = u.id where f.name in ('Manager', 'Admin');

grant select on fixture to authenticated;
create function pg_temp.fixture_id(p_name text) returns uuid
language sql stable as $$ select profile_id from fixture where name = p_name $$;
create function pg_temp.login(p_name text) returns text
language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p_name $$;
grant execute on function pg_temp.fixture_id(text), pg_temp.login(text) to authenticated;

-- Privileges
select ok(not has_function_privilege('anon', 'public.get_home_pinned_employees()', 'EXECUTE'), 'Anon cannot read pinned people');
select ok(not has_function_privilege('anon', 'public.save_home_pinned_employees(uuid[])', 'EXECUTE'), 'Anon cannot save pinned people');
select ok(not has_function_privilege('service_role', 'public.save_home_pinned_employees(uuid[])', 'EXECUTE'), 'Service role does not use the actor RPC');
select ok(not has_function_privilege('authenticated', 'public.home_quick_delegation_actor()', 'EXECUTE'), 'The actor helper is internal');
select ok(not has_table_privilege('authenticated', 'public.home_pinned_employees', 'SELECT'), 'Signed-in users cannot read the table directly');
select ok(not has_table_privilege('authenticated', 'public.home_pinned_employees', 'INSERT'), 'Signed-in users cannot write the table directly');

set local role authenticated;

-- A manager pins, reads and reorders their own list.
select pg_temp.login('Manager');
select is((select count(*)::int from get_home_pinned_employees()), 0, 'A new list is empty');
select lives_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Assistant'), pg_temp.fixture_id('Other Store')]) $$, 'Manager can pin two people');
select results_eq(
  $$ select user_profile_id from get_home_pinned_employees() $$,
  $$ values (pg_temp.fixture_id('Assistant')), (pg_temp.fixture_id('Other Store')) $$,
  'Returns pinned people in saved order');
select is((select designation from get_home_pinned_employees() where user_profile_id = pg_temp.fixture_id('Assistant')), 'Sales Executive', 'Returns the designation label');
select is((select department_name from get_home_pinned_employees() where user_profile_id = pg_temp.fixture_id('Assistant')), 'Sales', 'Returns the department name');
select ok((select in_progress_scope from get_home_pinned_employees() where user_profile_id = pg_temp.fixture_id('Assistant')), 'Manager sees counts for their own branch');
select ok(not (select in_progress_scope from get_home_pinned_employees() where user_profile_id = pg_temp.fixture_id('Other Store')), 'Manager does not see counts for another branch');
select lives_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Other Store'), pg_temp.fixture_id('Assistant'), pg_temp.fixture_id('Second Assistant')]) $$, 'Manager can reorder and add');
select results_eq(
  $$ select user_profile_id from get_home_pinned_employees() $$,
  $$ values (pg_temp.fixture_id('Other Store')), (pg_temp.fixture_id('Assistant')), (pg_temp.fixture_id('Second Assistant')) $$,
  'Reorder is saved');
select lives_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Other Store'), pg_temp.fixture_id('Assistant'), pg_temp.fixture_id('Second Assistant')]) $$, 'Saving the same list again is accepted');

-- Validation
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Assistant'), pg_temp.fixture_id('Assistant')]) $$, '22023', 'A person can be pinned only once', 'Rejects duplicates');
select throws_ok($$ select save_home_pinned_employees(array_fill(gen_random_uuid(), array[21])) $$, '22023', 'Pin at most 20 people', 'Rejects more than 20 people');
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Assistant'), null]) $$, '22023', 'A pinned person is missing', 'Rejects a missing person');
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Former')]) $$, '42501', 'Task participant is inactive or outside your company', 'Rejects an inactive person');
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Other Tenant')]) $$, '42501', 'Task participant is inactive or outside your company', 'Rejects a person from another company');

-- Isolation and permission
select pg_temp.login('Admin');
select is((select count(*)::int from get_home_pinned_employees()), 0, 'Another leader has their own list');
select pg_temp.login('Staff');
select throws_ok($$ select * from get_home_pinned_employees() $$, '42501', 'Quick delegation is not authorized', 'Staff without the Quick delegation grant cannot read a list');
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fixture_id('Assistant')]) $$, '42501', 'Quick delegation is not authorized', 'Staff without the Quick delegation grant cannot save a list');

reset role;
select is((select count(*)::int from audit_logs where actor_user_id = pg_temp.fixture_id('Manager') and action = 'home_pinned_employees_saved'), 2, 'Audits each change, not unchanged saves or refused ones');

-- A person who becomes inactive drops out of the list without an error.
update user_profiles set working_status = 'inactive' where id = pg_temp.fixture_id('Second Assistant');
set local role authenticated;
select pg_temp.login('Manager');
select results_eq(
  $$ select user_profile_id from get_home_pinned_employees() $$,
  $$ values (pg_temp.fixture_id('Other Store')), (pg_temp.fixture_id('Assistant')) $$,
  'Hides a pinned person who becomes inactive');

select * from finish();
rollback;
