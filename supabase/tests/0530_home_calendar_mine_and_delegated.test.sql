begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Boss'), ('Doer'), ('Bystander');

do $$
declare company uuid; other_company uuid; store uuid; dept uuid;
begin
  insert into tenants (name, slug) values ('Home 0530', 'home-0530') returning id into company;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'H27') returning id into store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S27') returning id into dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, company, store, dept, name, 'H27-' || name, auth_id::text || '@example.invalid', 'staff'::user_role, 'active', 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

create function pg_temp.task(p_title text, p_author text, p_doer text, p_status text, p_due timestamptz, p_type text default 'delegation')
returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid(p_author);
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority, planned_datetime, due_datetime, status, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, p_type::task_type, p_title, null, 'high', p_due, p_due, p_status::task_status, u.id)
  returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  return v;
end $$;

-- Noon India time on a day relative to today.
create function pg_temp.noon(p_days int) returns timestamptz language sql stable as $$ select ((now() at time zone 'Asia/Kolkata')::date + p_days + time '12:00') at time zone 'Asia/Kolkata' $$;
create function pg_temp.day(p_days int) returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date + p_days $$;
grant execute on function pg_temp.day(int) to authenticated;

select pg_temp.task('Given to Doer tomorrow', 'Boss', 'Doer', 'pending', pg_temp.noon(1));
select pg_temp.task('Boss own task', 'Doer', 'Boss', 'in_progress', pg_temp.noon(2));
select pg_temp.task('Boss to self', 'Boss', 'Boss', 'pending', pg_temp.noon(0));
select pg_temp.task('Already done', 'Boss', 'Doer', 'completed', pg_temp.noon(1));
select pg_temp.task('Next month', 'Boss', 'Doer', 'pending', pg_temp.noon(40));
select pg_temp.task('Not involved', 'Bystander', 'Bystander', 'pending', pg_temp.noon(1));

select ok(not has_function_privilege('anon', 'public.get_home_calendar(date, date)', 'EXECUTE'), 'Signed-out callers cannot read it');
select ok(not has_function_privilege('service_role', 'public.get_home_calendar(date, date)', 'EXECUTE'), 'It is a caller-only read');

set local role authenticated;
select pg_temp.login('Boss');
create temp view boss_week as select value from jsonb_array_elements(get_home_calendar(pg_temp.day(0), pg_temp.day(7))->'tasks');
select is((select count(*)::int from boss_week), 3, 'Boss sees work given to them, their own task and what they delegated, open only, this week');
select is((select value->>'delegated' from boss_week where value->>'title' = 'Given to Doer tomorrow'), 'true', 'A task given to someone else is marked delegated');
select is((select value->>'assignees' from boss_week where value->>'title' = 'Given to Doer tomorrow'), 'Doer', 'and names who does it');
select is((select value->>'delegated' from boss_week where value->>'title' = 'Boss own task'), 'false', 'Work given to Boss is not delegated');
select is((select value->>'delegated' from boss_week where value->>'title' = 'Boss to self'), 'false', 'A task to oneself is not delegated');
select is((select count(*)::int from boss_week where value->>'title' in ('Already done', 'Next month', 'Not involved')), 0, 'Completed, out-of-range and unrelated tasks are left out');
select is((select value->>'title' from boss_week limit 1), 'Boss to self', 'Earliest due first');

select pg_temp.login('Doer');
select is((select count(*)::int from jsonb_array_elements(get_home_calendar(pg_temp.day(0), pg_temp.day(7))->'tasks') e where e.value->>'title' = 'Given to Doer tomorrow' and e.value->>'delegated' = 'false'), 1, 'The person it was given to sees it as their own work');

select pg_temp.login('Bystander');
select is((select count(*)::int from jsonb_array_elements(get_home_calendar(pg_temp.day(0), pg_temp.day(7))->'tasks') e where e.value->>'title' <> 'Not involved'), 0, 'Nobody sees other people''s work');

select throws_ok($$ select get_home_calendar(pg_temp.day(7), pg_temp.day(0)) $$, '22023', 'Choose a range of 1 to 62 days', 'A reversed range is refused');
select throws_ok($$ select get_home_calendar(pg_temp.day(0), pg_temp.day(90)) $$, '22023', 'Choose a range of 1 to 62 days', 'An overlong range is refused');

select * from finish();
rollback;
