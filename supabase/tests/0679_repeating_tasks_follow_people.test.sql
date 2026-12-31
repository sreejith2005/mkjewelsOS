-- 0679: repeating tasks follow a person to another department; nobody is late for work that reached them too late (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(36);

create temp table fx(label text primary key, id uuid);
create function pg_temp.f(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
do $$
declare t uuid; b uuid; b2 uuid; d uuid; d2 uuid; v uuid; p text;
begin
  insert into tenants(name, slug) values ('T679', 't-679') returning id into t;
  insert into branches(tenant_id, name, code) values (t, 'T679 One', 'T6791') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'T679 Two', 'T6792') returning id into b2;
  insert into departments(tenant_id, name, code) values (t, 'T679 Old', 'T679O') returning id into d;
  insert into departments(tenant_id, name, code) values (t, 'T679 New', 'T679N') returning id into d2;
  insert into fx values ('t', t), ('b', b), ('b2', b2), ('d', d), ('d2', d2);
  foreach p in array array['admin', 'owner', 'first', 'second', 'mover', 'alone'] loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p || '-679@test.local', 'x', now(), now()) returning id into v;
    insert into fx values ('auth_' || p, v);
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, week_off)
    values (t, v, b, d, 'T679 ' || p, 'T679-' || p, p || '-679@test.local', case p when 'admin' then 'super_admin' else 'staff' end::user_role, 'active', 'active', true, '{}') returning id into v;
    insert into fx values (p, v);
  end loop;
  update user_profiles set buddy_id = pg_temp.f('first'), secondary_buddy_id = pg_temp.f('second') where id = pg_temp.f('owner');
end $$;

create function pg_temp.template(p_label text, p_person text, p_kind text, p_due time, p_department text default 'd', p_branch text default 'b') returns void language plpgsql as $$
declare v uuid;
begin
  insert into task_templates(tenant_id, branch_id, department_id, title, task_type, recurrence_rule, schedule_kind, starts_on, planned_time, due_time, is_active, default_assignee_type, default_assignee_user_id, assignment_status, checklist_items, created_by, buddy_assignment_allowed)
  values (pg_temp.f('t'), pg_temp.f(p_branch), pg_temp.f(p_department), p_label, 'checklist', 'FREQ=DAILY', p_kind, pg_temp.today() - 5, '00:00', p_due, p_kind <> 'as_required', 'specific_user', pg_temp.f(p_person), 'assigned', '[{"item_text":"x","is_required":true,"sort_order":0}]', pg_temp.f('admin'), true) returning id into v;
  insert into fx values (p_label, v);
end $$;
create function pg_temp.make(p_label text, p_person text, p_day date) returns uuid language sql as $$
  select create_recurring_todo_instance(pg_temp.f(p_label), p_day, array[pg_temp.f(p_person)]) $$;
-- Who has the task now, and what its coverage says.
create function pg_temp.who(p_task uuid) returns text language sql as $$
  select coalesce((select string_agg(u.employee_name, ',') from task_assignees a join user_profiles u on u.id = a.user_profile_id where a.task_instance_id = i.id and a.is_active and a.role_at_task = 'doer'), 'nobody')
    || '/' || coalesce(i.coverage_status, '-') from task_instances i where i.id = p_task $$;
create function pg_temp.scored(p_person text) returns integer language sql as $$
  select count(*)::int from performance_work_rows_v2(pg_temp.f('t'), null, 'infinity', null, null, pg_temp.f(p_person), null, 'all', false, null, 'due', null, null) where bucket <> 'excluded' $$;
create function pg_temp.task(p_label text, p_due timestamptz, p_template uuid default null) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into task_instances(tenant_id, branch_id, department_id, task_type, title, status, planned_datetime, due_datetime, created_by, task_template_id, scheduled_date)
  values (pg_temp.f('t'), pg_temp.f('b'), pg_temp.f('d'), 'checklist', p_label, 'pending', p_due - interval '1 hour', p_due, pg_temp.f('admin'), p_template, case when p_template is not null then current_date - 400 end) returning id into v;
  insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.f('owner'), 'doer', true, true);
  insert into fx values (p_label, v);
  return v;
end $$;

select set_config('request.jwt.claim.role', 'service_role', true);

-- 1. Department and store
select pg_temp.template('old department', 'mover', 'daily', '23:59:59', 'd2');
select ok(pg_temp.make('old department', 'mover', pg_temp.today() + 1) is not null, 'a named person gets their task in another department');
select pg_temp.template('other store', 'mover', 'daily', '23:59:59', 'd', 'b2');
select ok(pg_temp.make('other store', 'mover', pg_temp.today() + 1) is null, 'a task of another store is still not made');
select is((select array_agg(title || ':' || shown order by title) from task_assignment_rows_v1(pg_temp.f('t'), pg_temp.f('mover'))), array['old department:true', 'other store:false'], 'and Assigned marks it');
select ok(not exists (select 1 from task_instances where task_template_id = pg_temp.f('other store')), 'nothing was made for the other store');
insert into task_templates(tenant_id, branch_id, department_id, title, task_type, recurrence_rule, schedule_kind, starts_on, planned_time, is_active, default_assignee_type, default_assignee_role, assignment_status, created_by)
values (pg_temp.f('t'), pg_temp.f('b'), pg_temp.f('d2'), 'role task', 'checklist', 'FREQ=DAILY', 'daily', pg_temp.today() - 5, '23:00', true, 'role', 'staff', 'assigned', pg_temp.f('admin'));
select ok(create_recurring_todo_instance((select id from task_templates where title = 'role task' and tenant_id = pg_temp.f('t')), pg_temp.today() + 1, array[pg_temp.f('mover')]) is null, 'a task for a role stays with that department');

-- 2. Schedules move with the person
select pg_temp.template('own daily', 'mover', 'daily', '23:59:59');
select pg_temp.template('own duty', 'mover', 'as_required', null);
select pg_temp.template('colleague', 'alone', 'daily', '23:59:59');
update user_profiles set department_id = pg_temp.f('d2') where id = pg_temp.f('mover');
select is((select department_id from task_templates where id = pg_temp.f('own daily')), pg_temp.f('d2'), 'a repeating task moves with the person');
select is((select department_id from task_templates where id = pg_temp.f('own duty')), pg_temp.f('d2'), 'so does an as-needed duty, which they keep seeing');
select is((select department_id from task_templates where id = pg_temp.f('colleague')), pg_temp.f('d'), 'a colleague''s does not');
select is((select department_id from task_templates where id = pg_temp.f('other store')), pg_temp.f('d'), 'nor one of another store');
select ok(exists (select 1 from audit_logs where action = 'task_schedules_moved_with_person' and record_id = pg_temp.f('mover') and jsonb_array_length(new_value -> 'template_ids') = 2), 'the move is on record');
select ok(pg_temp.make('own daily', 'mover', pg_temp.today() + 1) is not null, 'and the task is made after the move');

-- 3. Not after the deadline
select pg_temp.template('past daily', 'alone', 'daily', '00:01');
select ok(pg_temp.make('past daily', 'alone', pg_temp.today()) is null, 'a daily task is not made after its deadline');
select ok(exists (select 1 from audit_logs where action = 'recurring_task_skipped' and record_id = pg_temp.f('past daily') and new_value ->> 'reason' = 'deadline_already_passed'), 'the reason is on record');
select is(pg_temp.scored('alone'), 0, 'so nobody is late for it');
select ok(pg_temp.make('past daily', 'alone', pg_temp.today() + 1) is not null, 'tomorrow''s is made');
select pg_temp.template('past weekly', 'alone', 'weekly', '00:01');
select ok(pg_temp.make('past weekly', 'alone', pg_temp.today()) is not null, 'a weekly one is still made: the next is a week away');

-- 4. The reported case: the person and then the buddy are both marked absent (a day ahead, so the clock does not matter)
select pg_temp.task('handover', now() + interval '1 day');
create function pg_temp.day() returns date language sql as $$ select ((now() + interval '1 day') at time zone 'Asia/Kolkata')::date $$;
select attendance.record_availability(pg_temp.f('owner'), pg_temp.day(), 'absent', 'No check-in');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 FIRST/covered', 'an absent person''s task goes to the primary buddy');
select attendance.record_availability(pg_temp.f('first'), pg_temp.day(), 'absent', 'No check-in');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 SECOND/covered', 'primary buddy absent too: on to the secondary buddy');
select is(pg_temp.scored('first'), 0, 'the absent buddy is not scored for it');
select attendance.record_availability(pg_temp.f('second'), pg_temp.day(), 'absent', 'No check-in');
select is(pg_temp.who(pg_temp.f('handover')), 'nobody/coverage_required', 'both absent: nobody has it');
select is(pg_temp.scored('owner') + pg_temp.scored('first') + pg_temp.scored('second'), 0, 'and it is in nobody''s figures');
select attendance.record_availability(pg_temp.f('second'), pg_temp.day(), 'present', 'Checked in');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 SECOND/covered', 'a buddy who comes in later gets what is still in time');
select attendance.record_availability(pg_temp.f('owner'), pg_temp.day(), 'present', 'Checked in');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 OWNER/-', 'the person themselves comes in: their task is theirs again');
select is(pg_temp.scored('second'), 0, 'and the buddy no longer has it');
select ok(exists (select 1 from audit_logs where action in ('absence_coverage_assigned', 'coverage_required') and new_value ->> 'reason' = 'The buddy is absent too' and record_id = pg_temp.f('handover')), 'each step is on record');
select ok(not exists (select 1 from audit_logs where action = 'coverage_pass_on_failed' and tenant_id = pg_temp.f('t')), 'nothing failed on the way');

-- A second absence the same day works as the first did
select attendance.record_availability(pg_temp.f('owner'), pg_temp.day(), 'absent', 'Went home');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 SECOND/covered', 'absent again: the buddy who is in gets it');

-- Work a buddy has finished stays finished
update task_instances set status = 'completed', actual_datetime = now() where id = pg_temp.f('handover');
select attendance.record_availability(pg_temp.f('second'), pg_temp.day(), 'absent', 'No check-in');
select is(pg_temp.who(pg_temp.f('handover')), 'T679 SECOND/covered', 'finished work stays with who did it');

-- 5. Past its deadline
delete from user_availability where tenant_id = pg_temp.f('t');
select pg_temp.template('late schedule', 'owner', 'weekly', '23:59:59');
select pg_temp.task('too late', now() - interval '1 second', pg_temp.f('late schedule'));
select pg_temp.task('late one-time', now() - interval '1 second');
create function pg_temp.past() returns date language sql as $$ select ((now() - interval '1 second') at time zone 'Asia/Kolkata')::date $$;
select attendance.record_availability(pg_temp.f('owner'), pg_temp.past(), 'absent', 'No check-in');
select is(pg_temp.who(pg_temp.f('too late')), 'nobody/coverage_required', 'a buddy is not given a repeating task that is already late');
select is(pg_temp.who(pg_temp.f('late one-time')), 'T679 FIRST/covered', 'one-time work still goes to them');
select is(pg_temp.scored('first'), 1, 'and is scored for the one-time task only');

select attendance.record_availability(pg_temp.f('first'), pg_temp.past(), 'absent', 'No check-in');
select attendance.record_availability(pg_temp.f('second'), pg_temp.past(), 'absent', 'No check-in');
select attendance.record_availability(pg_temp.f('second'), pg_temp.past(), 'present', 'Checked in');
select is(pg_temp.who(pg_temp.f('too late')) || ' ' || pg_temp.who(pg_temp.f('late one-time')), 'nobody/coverage_required T679 SECOND/covered', 'nor is a buddy who comes in after the deadline');
delete from user_availability where tenant_id = pg_temp.f('t');

-- The same rule when HR records the absence
select pg_temp.task('hr', now() + interval '1 day');
select set_config('request.jwt.claim.sub', pg_temp.f('auth_admin')::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
  set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.f('auth_admin'), 'role', 'authenticated')::text, true);
grant select on fx to authenticated;
set local role authenticated;
select lives_ok(format($$ select record_availability_with_audit(%L, %L, 'absent', 'Called in') $$, pg_temp.f('first'), pg_temp.day()), 'HR marks the buddy absent first');
select lives_ok(format($$ select record_availability_with_audit(%L, %L, 'absent', 'Called in') $$, pg_temp.f('owner'), pg_temp.day()), 'then the person');
reset role;
select is(pg_temp.who(pg_temp.f('hr')), 'T679 SECOND/covered', 'the task goes straight to the secondary buddy');

-- Access
select ok(not has_function_privilege('authenticated', 'public.move_schedules_with_person(uuid,uuid,uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.move_schedules_with_person(uuid,uuid,uuid)', 'EXECUTE'), 'nobody can move schedules with it directly');
select * from finish();
rollback;
