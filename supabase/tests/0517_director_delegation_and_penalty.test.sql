begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(35);

create temp table fixture (
  name text primary key,
  profile_id uuid not null default gen_random_uuid(),
  auth_id uuid not null default gen_random_uuid()
);
insert into fixture (name) values ('Owner'), ('Granted Owner'), ('Manager'), ('Doer'), ('Second Doer'), ('Former'), ('Other Tenant');

do $$
declare
  company uuid; outsider uuid; store uuid; outsider_store uuid; department uuid; outsider_department uuid;
begin
  insert into tenants (name, slug) values ('Director fixture', 'director-fixture') returning id into company;
  insert into tenants (name, slug) values ('Outside director fixture', 'outside-director-fixture') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'DR1') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Outside', 'DR2') returning id into outsider_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'DRS') returning id into department;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'DRS') returning id into outsider_department;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id,
    case when name = 'Other Tenant' then outsider else company end,
    case when name = 'Other Tenant' then outsider_store else store end,
    case when name = 'Other Tenant' then outsider_department else department end,
    name, 'DR-' || replace(name, ' ', '-'), auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Granted Owner' then 'super_admin'::user_role
      when 'Other Tenant' then 'super_admin'::user_role when 'Manager' then 'manager'::user_role else 'staff'::user_role end,
    case when name = 'Former' then 'inactive'::working_status else 'active'::working_status end, 'active', true
  from fixture;
end $$;

insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select u.id, u.tenant_id, 'tasks.quick_delegation', 'grant' from user_profiles u join fixture f on f.profile_id = u.id where f.name = 'Granted Owner';

create function pg_temp.fid(p_name text) returns uuid language sql stable as $$ select profile_id from fixture where name = p_name $$;
create function pg_temp.login(p_name text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p_name $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

-- Tasks created by Manager: two for other people, one only for themself, one by someone else.
create function pg_temp.task(p_title text, p_creator text, p_doer text, p_status text, p_due timestamptz, p_done timestamptz default null)
returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid(p_creator);
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, priority, planned_datetime, due_datetime, status, actual_datetime, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'medium', p_due, p_due, p_status::task_status, p_done, u.id)
  returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  return v;
end $$;
select pg_temp.task('DR overdue for doer', 'Manager', 'Doer', 'pending', now() - interval '2 hours');
select pg_temp.task('DR upcoming for second doer', 'Manager', 'Second Doer', 'pending', now() + interval '1 day');
select pg_temp.task('DR done late', 'Manager', 'Doer', 'completed', now() - interval '3 days', now() - interval '2 days');
select pg_temp.task('DR done long ago', 'Manager', 'Doer', 'completed', now() - interval '40 days', now() - interval '39 days');
select pg_temp.task('DR only mine', 'Manager', 'Manager', 'pending', now() + interval '1 day');
select pg_temp.task('DR by someone else', 'Owner', 'Doer', 'pending', now() + interval '1 day');

-- Privileges
select ok(not has_function_privilege('anon', 'public.get_my_delegated_work(integer,integer)', 'EXECUTE'), 'Anon cannot read delegated work');
select ok(not has_function_privilege('anon', 'public.save_task_penalty_settings(integer,integer)', 'EXECUTE'), 'Anon cannot save penalty settings');
select ok(not has_table_privilege('authenticated', 'public.task_penalty_settings', 'SELECT'), 'No direct reads of penalty settings');
select ok(not has_table_privilege('authenticated', 'public.task_penalty_settings', 'UPDATE'), 'No direct writes of penalty settings');
select is((select default_roles from permission_catalog where key = 'tasks.quick_delegation'), '{}'::user_role[], 'Quick delegation has no role default');

-- 1. Explicit grant only, even for Super Admin
select ok(not permission_effective_for(pg_temp.fid('Owner'), 'tasks.quick_delegation'), 'Super Admin without a grant does not get Quick delegation');
select ok(permission_effective_for(pg_temp.fid('Granted Owner'), 'tasks.quick_delegation'), 'An explicit user grant turns it on');
select ok(not permission_effective_for(pg_temp.fid('Manager'), 'tasks.quick_delegation'), 'Voice assignment alone no longer turns it on');
select ok(permission_effective_for(pg_temp.fid('Owner'), 'tasks.voice_assign'), 'Other Super Admin permissions are unchanged');
select ok(permission_effective_for(pg_temp.fid('Owner'), 'availability.apply_leave_exception') = false, 'The earlier explicit-grant permission is unchanged');

set local role authenticated;
select pg_temp.login('Owner');
select throws_ok($$ select * from get_home_pinned_employees() $$, '42501', 'Quick delegation is not authorized', 'Super Admin without the grant cannot read pinned people');
select pg_temp.login('Granted Owner');
select lives_ok($$ select save_home_pinned_employees(array[pg_temp.fid('Doer')]) $$, 'A granted Super Admin can pin');
select is((select count(*)::int from get_home_pinned_employees()), 1, 'and read the list');
select pg_temp.login('Manager');
select throws_ok($$ select save_home_pinned_employees(array[pg_temp.fid('Doer')]) $$, '42501', 'Quick delegation is not authorized', 'A manager without the grant cannot pin');
select is((select (access->'permissions'->>'tasks.quick_delegation')::boolean from (select get_my_access_context() access) x), false, 'The access snapshot reports it off for the manager');

-- 2. Delegated by you
select is((get_my_delegated_work())->>'open', '2', 'Counts the two open tasks given to other people');
select is((get_my_delegated_work())->>'overdue', '1', 'Flags the overdue one');
select is((get_my_delegated_work())->>'completed_recent', '1', 'Includes work completed in the last 7 days');
select is((get_my_delegated_work())->>'completed_late', '1', 'Marks recent work finished after its deadline');
select is((select jsonb_array_length((get_my_delegated_work())->'rows')), 3, 'Lists open and recently completed work only');
select is((get_my_delegated_work())->'rows'->0->>'title', 'DR overdue for doer', 'Overdue work comes first');
select is((get_my_delegated_work())->'rows'->0->>'assignees', 'Doer', 'Each row names who is doing it');
select is((get_my_delegated_work())->'rows'->2->>'title', 'DR done late', 'Completed work comes last, with its completion time');
select ok(((get_my_delegated_work())->'rows'->2->>'completed_at') is not null, 'Completion time is returned');
select is((get_my_delegated_work(60))->>'completed_recent', '2', 'A longer window includes older completions');
select ok(not exists (select 1 from jsonb_array_elements((get_my_delegated_work(60))->'rows') r where r->>'title' in ('DR only mine', 'DR by someone else')), 'Never lists self-only work or work created by someone else');
select pg_temp.login('Doer');
select is((get_my_delegated_work())->>'open', '0', 'A doer sees nothing they did not create');

-- 3. Penalty points
select results_eq($$ select points_per_late_task, points_per_overdue_task from get_task_penalty_settings() $$, $$ values (1, 1) $$, 'Defaults are 1 point each');
select throws_ok($$ select save_task_penalty_settings(5, 5) $$, '42501', 'Organization settings permission is required', 'Staff cannot change the points');
select pg_temp.login('Owner');
select throws_ok($$ select save_task_penalty_settings(101, 1) $$, '22023', 'Points must be whole numbers from 0 to 100', 'Out-of-range points are refused');
select lives_ok($$ select save_task_penalty_settings(2, 3) $$, 'Super Admin saves the points');
select lives_ok($$ select save_task_penalty_settings(2, 3) $$, 'Saving the same points again is accepted');
select results_eq($$ select points_per_late_task, points_per_overdue_task from get_task_penalty_settings() $$, $$ values (2, 3) $$, 'Saved points are read back');
select pg_temp.login('Other Tenant');
select results_eq($$ select points_per_late_task, points_per_overdue_task from get_task_penalty_settings() $$, $$ values (1, 1) $$, 'Another company keeps its own defaults');

reset role;
select is((select count(*)::int from audit_logs where action = 'task_penalty_settings_saved' and actor_user_id = pg_temp.fid('Owner')), 1, 'One audit row for the change, none for the unchanged save');

select * from finish();
rollback;
