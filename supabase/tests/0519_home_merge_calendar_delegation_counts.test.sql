begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Owner'), ('Doer'), ('Later'), ('Staff'), ('Outsider');

do $$
declare company uuid; outsider uuid; store uuid; outside_store uuid; dept uuid; outside_dept uuid;
begin
  insert into tenants (name, slug) values ('Home 0519', 'home-0519') returning id into company;
  insert into tenants (name, slug) values ('Other 0519', 'other-0519') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'H19') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Other', 'O19') returning id into outside_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S19') returning id into dept;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'S19') returning id into outside_dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Outsider' then outsider else company end, case when name = 'Outsider' then outside_store else store end,
    case when name = 'Outsider' then outside_dept else dept end, name, 'H19-' || name, auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Outsider' then 'super_admin'::user_role else 'staff'::user_role end,
    'active', 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select u.id, u.tenant_id, 'tasks.quick_delegation', 'grant' from user_profiles u where u.id = pg_temp.fid('Owner');
insert into home_pinned_employees (owner_profile_id, tenant_id, pinned_profile_id, position)
select pg_temp.fid('Owner'), tenant_id, pg_temp.fid('Doer'), 1 from user_profiles where id = pg_temp.fid('Owner');

create function pg_temp.task(p_title text, p_doer text, p_status text, p_due timestamptz, p_done timestamptz default null)
returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid('Owner');
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority, planned_datetime, due_datetime, status, actual_datetime, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'Details for ' || p_title, 'medium', p_due, p_due, p_status::task_status, p_done, u.id)
  returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  return v;
end $$;
select pg_temp.task('Overdue open', 'Doer', 'pending', now() - interval '3 days');
select pg_temp.task('Due next month', 'Doer', 'pending', now() + interval '40 days');
select pg_temp.task('Done on time', 'Doer', 'completed', now() - interval '2 days', now() - interval '3 days');

-- 1. Today keeps unfinished overdue work
select ok(task_calendar_scope_matches('today', now() - interval '5 days', 'pending'), 'Today includes an open task from earlier days');
select ok(task_calendar_scope_matches('today', now() - interval '5 days', 'in_progress'), 'and one in progress');
select ok(not task_calendar_scope_matches('today', now() - interval '5 days', 'completed'), 'but not finished earlier work');
select ok(not task_calendar_scope_matches('today', now() + interval '3 days', 'pending'), 'Today still leaves out later work');
select ok(task_calendar_scope_matches('overdue', now() - interval '5 days', 'pending'), 'Overdue is unchanged');

-- Privileges
select ok(not has_function_privilege('anon', 'public.get_home_delegation_counts(text)', 'EXECUTE'), 'Anon cannot read counts');
select ok(not has_function_privilege('authenticated', 'public.save_google_calendar_connection(uuid,text,text,uuid)', 'EXECUTE'), 'Users cannot store calendar tokens');
select ok(not has_function_privilege('authenticated', 'public.google_calendar_sync_work(uuid,integer)', 'EXECUTE'), 'Users cannot read sync work directly');
select ok(not has_function_privilege('authenticated', 'public.consume_google_calendar_link(text)', 'EXECUTE'), 'Users cannot consume link states');
select ok(not has_table_privilege('authenticated', 'public.google_calendar_connections', 'SELECT'), 'No direct reads of connections');
select ok(not has_table_privilege('authenticated', 'public.home_layout_preferences', 'SELECT'), 'No direct reads of Home layouts');

set local role authenticated;
-- 2. Counts
select pg_temp.login('Owner');
select results_eq($$ select assigned, pending, completed, on_time, overdue from get_home_delegation_counts('overall') $$,
  $$ values (3, 2, 1, 1, 1) $$, 'Overall counts every task, including one due next month');
select results_eq($$ select assigned, pending, overdue from get_home_delegation_counts('today') $$,
  $$ values (1, 1, 1) $$, 'Today counts open overdue work but not work due next month');
select throws_ok($$ select * from get_home_delegation_counts('year') $$, '22023', 'Unknown range', 'Unknown ranges are refused');
select pg_temp.login('Staff');
select throws_ok($$ select * from get_home_delegation_counts('overall') $$, '42501', 'Quick delegation is not authorized', 'People without Quick delegation cannot read counts');

-- 3. Home layout
select is(get_home_layout(), '{}'::text[], 'Nothing hidden at first');
select lives_ok($$ select save_home_layout(null, array['work', 'reports']) $$, 'A person hides two sections');
select is(get_home_layout(), array['work', 'reports'], 'and reads them back');
select throws_ok($$ select save_home_layout(null, array['salary']) $$, '22023', 'Unknown or repeated Home section', 'Unknown sections are refused');
select throws_ok($$ select save_home_layout(null, array['work', 'work']) $$, '22023', 'Unknown or repeated Home section', 'Repeats are refused');
select throws_ok($$ select save_home_layout(pg_temp.fid('Doer'), array['work']) $$, '42501', 'Only a permission manager can set Home for someone else', 'Staff cannot set someone else''s Home');
select throws_ok($$ select get_home_layout(pg_temp.fid('Doer')) $$, '42501', 'Only a permission manager can set Home for someone else', 'or read it');
select pg_temp.login('Owner');
select lives_ok($$ select save_home_layout(pg_temp.fid('Staff'), array['delegated']) $$, 'A Super Admin sets Home for a person');
select is(get_home_layout(pg_temp.fid('Staff')), array['delegated'], 'and reads it');
select lives_ok($$ select save_home_layout(pg_temp.fid('Staff'), array['delegated']) $$, 'An unchanged save is accepted');
select throws_ok($$ select save_home_layout(pg_temp.fid('Outsider'), array['work']) $$, '42501', 'Profile not found or not accessible', 'Another company is out of reach');

-- 4. Google Calendar
select is((get_google_calendar_status())->>'connected', 'false', 'Not connected at first');
select ok(create_google_calendar_link() ~ '^[0-9a-f]{48}$', 'A person starts their own link');
select ok(create_google_calendar_link(pg_temp.fid('Doer')) ~ '^[0-9a-f]{48}$', 'A Super Admin starts a link for someone else');
select pg_temp.login('Staff');
select throws_ok($$ select create_google_calendar_link(pg_temp.fid('Doer')) $$, '42501', 'Only a permission manager can manage someone else''s calendar', 'Staff cannot link someone else');
select throws_ok($$ select * from get_google_calendar_people() $$, '42501', 'Permission management denied', 'Staff cannot list everyone''s calendars');

reset role;
select is((select count(*)::int from consume_google_calendar_link((select state from google_calendar_link_states where target_profile_id = pg_temp.fid('Doer'))) ), 1, 'The function consumes a link once');
select is((select count(*)::int from consume_google_calendar_link((select state from google_calendar_link_states where target_profile_id = pg_temp.fid('Doer'))) ), 0, 'and never twice');
select lives_ok($$ select save_google_calendar_connection(pg_temp.fid('Doer'), 'doer@example.com', 'v1:abc', pg_temp.fid('Owner')) $$, 'The function stores the connection');
select lives_ok($$ select save_google_calendar_connection(pg_temp.fid('Owner'), 'owner@example.com', 'v1:def', pg_temp.fid('Owner')) $$, 'and the owner''s own');
select is((select count(*)::int from google_calendar_sync_work(pg_temp.fid('Owner'))), 3, 'The owner''s calendar gets open, later-due and recently finished delegated work');
select lives_ok($$ select record_task_calendar_event(t.task_instance_id, pg_temp.fid('Owner'), 'evt-' || left(t.task_instance_id::text, 8), t.fingerprint) from google_calendar_sync_work(pg_temp.fid('Owner')) t $$, 'Events are recorded');
select is((select count(*)::int from google_calendar_sync_work(pg_temp.fid('Owner'))), 0, 'Recorded events are not sent again');
update task_instances set title = 'Overdue open (renamed)' where title = 'Overdue open';
select is((select count(*)::int from google_calendar_sync_work(pg_temp.fid('Owner'))), 1, 'A changed task is sent again');

set local role authenticated;
select pg_temp.login('Owner');
select is((get_google_calendar_status())->>'google_email', 'owner@example.com', 'Status shows the connected account');
select ok(exists (select 1 from google_calendar_sync_targets() where user_profile_id = pg_temp.fid('Doer')), 'A just-delegated task brings the doer''s calendar up to date too');
select is((select count(*)::int from get_google_calendar_people() where connected), 2, 'A Super Admin sees who is connected');
select lives_ok($$ select disconnect_google_calendar(pg_temp.fid('Doer')) $$, 'and can disconnect someone');
reset role;
select is((select count(*)::int from audit_logs where action in ('google_calendar_connected', 'google_calendar_disconnected', 'google_calendar_link_created', 'home_layout_saved') and tenant_id = (select tenant_id from user_profiles where id = pg_temp.fid('Owner'))), 6, 'Connections, links, disconnects and Home layouts are audited');

select * from finish();
rollback;
