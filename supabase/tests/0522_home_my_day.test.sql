begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Staff'), ('Other');

do $$
declare company uuid; store uuid; dept uuid;
begin
  insert into tenants (name, slug) values ('Home 0522', 'home-0522') returning id into company;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'H22') returning id into store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S22') returning id into dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, company, store, dept, name, 'H22-' || name, auth_id::text || '@example.invalid', 'staff'::user_role, 'active', 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

create function pg_temp.task(p_title text, p_doer text, p_status text, p_due timestamptz, p_done timestamptz default null)
returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid('Other');
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority, planned_datetime, due_datetime, status, actual_datetime, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'Details for ' || p_title, 'medium', p_due, p_due, p_status::task_status, p_done, u.id)
  returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  return v;
end $$;

-- Today noon in India time, whatever the clock says now.
create function pg_temp.today_noon() returns timestamptz language sql stable as $$ select ((now() at time zone 'Asia/Kolkata')::date + time '12:00') at time zone 'Asia/Kolkata' $$;
select pg_temp.task('Due today, done', 'Staff', 'completed', pg_temp.today_noon(), now());
select pg_temp.task('Open from earlier', 'Staff', 'pending', now() - interval '3 days');
select pg_temp.task('Due later', 'Staff', 'pending', now() + interval '3 days');
select pg_temp.task('Late, finished today', 'Staff', 'completed', now() - interval '2 days', now());
select pg_temp.task('Finished earlier', 'Staff', 'completed', now() - interval '2 days', now() - interval '2 days');
select pg_temp.task('Someone else', 'Other', 'pending', pg_temp.today_noon());

select ok(not has_function_privilege('anon', 'public.get_home_my_day()', 'EXECUTE'), 'Signed-out callers cannot read it');

set local role authenticated;
select pg_temp.login('Staff');
select is((get_home_my_day()->>'assigned')::int, 3, 'Counts work due today, open overdue work and work finished today');
select is((get_home_my_day()->>'done')::int, 2, 'Both tasks finished today count as done');
select is((get_home_my_day()->>'overdue')::int, 1, 'Open work from earlier days is overdue');
select is((get_home_my_day()->>'open')::int, 1, 'and still open');
select pg_temp.login('Other');
select is((get_home_my_day()->>'assigned')::int, 1, 'Each person sees only their own work');

select * from finish();
rollback;
