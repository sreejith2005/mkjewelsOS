begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Owner'), ('Admin'), ('Staff'), ('Former'), ('Outsider');

do $$
declare company uuid; outsider uuid; store uuid; outside_store uuid; dept uuid; outside_dept uuid;
begin
  insert into tenants (name, slug) values ('QD access', 'qd-access') returning id into company;
  insert into tenants (name, slug) values ('QD outside', 'qd-outside') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'QA1') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Other', 'QA2') returning id into outside_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'QAS') returning id into dept;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'QAS') returning id into outside_dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Outsider' then outsider else company end, case when name = 'Outsider' then outside_store else store end, case when name = 'Outsider' then outside_dept else dept end,
    name, 'QA-' || name, auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Outsider' then 'super_admin'::user_role when 'Admin' then 'admin'::user_role else 'staff'::user_role end,
    case when name = 'Former' then 'inactive'::working_status else 'active'::working_status end, 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

select ok(not has_function_privilege('anon', 'public.get_quick_delegation_access()', 'EXECUTE'), 'Anon cannot list access');
select ok(not has_function_privilege('anon', 'public.save_quick_delegation_access(uuid,boolean)', 'EXECUTE'), 'Anon cannot change access');

set local role authenticated;
select pg_temp.login('Admin');
select throws_ok($$ select * from get_quick_delegation_access() $$, '42501', 'Permission management denied', 'An admin without permission management cannot list');
select throws_ok($$ select save_quick_delegation_access(pg_temp.fid('Staff'), true) $$, '42501', 'Permission management denied', 'or change access');

select pg_temp.login('Owner');
select is((select count(*)::int from get_quick_delegation_access()), 3, 'Lists active people in the company only');
select ok(not exists (select 1 from get_quick_delegation_access() where enabled), 'Nobody has it at first');
select lives_ok($$ select save_quick_delegation_access(pg_temp.fid('Owner'), true) $$, 'A Super Admin can turn it on for themselves');
select ok(has_permission('tasks.quick_delegation'), 'and it takes effect for them');
select lives_ok($$ select save_quick_delegation_access(pg_temp.fid('Staff'), true) $$, 'Turn it on for someone else');
select is((select array_agg(employee_name order by employee_name) from get_quick_delegation_access() where enabled), array['Owner', 'Staff'], 'Both now show as on, listed first');
select lives_ok($$ select save_quick_delegation_access(pg_temp.fid('Staff'), true) $$, 'Saving the same value again is accepted');
select lives_ok($$ select save_quick_delegation_access(pg_temp.fid('Staff'), false) $$, 'Turn it off');
select ok(not exists (select 1 from get_quick_delegation_access() where employee_name = 'Staff' and enabled), 'and it is gone');
select throws_ok($$ select save_quick_delegation_access(pg_temp.fid('Former'), true) $$, '22023', 'Quick delegation can only be given to an active person', 'Inactive people cannot get it');
select throws_ok($$ select save_quick_delegation_access(pg_temp.fid('Outsider'), true) $$, '42501', 'Profile not found or not accessible', 'Another company is out of reach');
select throws_ok($$ select save_quick_delegation_access(null, true) $$, '22023', 'A person and on or off are required', 'A person is required');

reset role;
select is((select count(*)::int from audit_logs where action = 'quick_delegation_access_saved' and actor_user_id = pg_temp.fid('Owner')), 3, 'Three real changes, three audit rows');
select is((select count(*)::int from user_permission_overrides where permission_key = 'tasks.quick_delegation' and user_profile_id = pg_temp.fid('Staff')), 0, 'Turning off removes the override');

select * from finish();
rollback;
