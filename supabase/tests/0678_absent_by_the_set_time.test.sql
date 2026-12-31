-- 0678: absent by the set time, and tasks go to a buddy who is there (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p text; k uuid;
begin
  insert into tenants(name, slug) values ('AB test', 'ab-test') returning id into t;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'AB01') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'ABD1') returning id into d;
  insert into fx values ('tenant', t);
  foreach p in array array['asha', 'first', 'second', 'alone', 'eleven'] loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p || '-ab@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, 'CI ' || p, 'EAB-' || p, p || '-ab@test.local', 'staff', 'active', 'active', true) returning id into v_id;
    insert into fx values (p, v_id);
  end loop;
  update user_profiles set created_at = '2026-01-01', week_off = '{}' where tenant_id = t;
  update user_profiles set buddy_id = (select id from fx where label = 'first'), secondary_buddy_id = (select id from fx where label = 'second') where id = (select id from fx where label = 'asha');
  insert into attendance.settings (tenant_id, shift_start, shift_end, grace_minutes, started_on, full_day_minutes, half_day_minutes, month_days, auto_absent, absent_after)
  values (t, '10:00', '19:00', 15, '2026-08-01', 480, 240, 'calendar', true, '12:00');
  insert into attendance.people (user_profile_id, tenant_id, check_mode, must_check_in, since) select id, t, 'anywhere', true, '2026-08-01' from fx where label <> 'tenant';
  -- 11:00 start, as a shift
  insert into attendance.shifts (tenant_id, name, kind, shift_start, shift_end, grace_minutes, full_day_minutes, half_day_minutes) values (t, 'Eleven', 'fixed', '11:00', '20:00', 10, 480, 240) returning id into k;
  insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) values ((select id from fx where label = 'eleven'), '2026-08-01', k, t);
end $$;
create function pg_temp.fid(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.task(p_who text, p_day date default pg_temp.today()) returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid(p_who);
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, status, planned_datetime, source, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', 'CI task of ' || p_who, 'pending', (p_day + time '18:00') at time zone 'Asia/Kolkata', 'manual', u.id) returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, u.id, 'doer', true, true);
  return v;
end $$;
-- Who has the task now, and how
create function pg_temp.has(p_task uuid) returns text language sql as $$
  select coalesce((select string_agg(f.label, ',' order by f.label) from task_assignees a join fx f on f.id = a.user_profile_id where a.task_instance_id = p_task and a.is_active and a.role_at_task = 'doer'), 'nobody')
    || ' ' || coalesce((select coverage_resolution from task_instances where id = p_task), '-') $$;
create function pg_temp.set_day(p_who text, p_status text, p_day date default pg_temp.today()) returns uuid language sql as $$
  select attendance.record_availability(pg_temp.fid(p_who), p_day, p_status::availability_status, 'CI') $$;
create function pg_temp.status_of(p_who text) returns text language sql as $$ select status::text from user_availability where user_profile_id = pg_temp.fid(p_who) and date = pg_temp.today() $$;
create function pg_temp.jobs(p_at time) returns integer language sql as $$ select attendance.mark_no_shows((pg_temp.today() + p_at) at time zone 'Asia/Kolkata') $$;

-- The time
select is(attendance.absent_from('10:00', '12:00', null), '12:00'::time, 'company times: 12:00');
select is(attendance.absent_from('10:00', '12:00', '11:00'), '12:00'::time, 'an 11:00 shift is absent at 12:00 too');
select is(attendance.absent_from('10:00', '12:00', '11:30'), '13:30'::time, 'less than an hour before it keeps its time to come');
select is(attendance.absent_from('10:00', '12:00', '14:00'), '16:00'::time, 'an afternoon shift as before');
select is(attendance.absent_from('10:00', '12:00', '23:30'), '23:40'::time, 'a night shift the same day');

-- Nobody can call them
select ok(not has_function_privilege('authenticated', 'attendance.pass_on_cover(uuid,date,boolean)', 'EXECUTE'), 'signed-in people cannot move tasks with it');
select ok(not has_function_privilege('anon', 'attendance.pass_on_cover(uuid,date,boolean)', 'EXECUTE'), 'nor anyone signed out');

-- Task goes to the first buddy, comes back with the check-in
create temp table t1 as select pg_temp.task('asha') as id;
select is(pg_temp.has((select id from t1)), 'asha -', 'her own task');
select pg_temp.set_day('asha', 'absent');
select is(pg_temp.has((select id from t1)), 'first primary_buddy', 'absent: to the primary buddy');
-- That buddy is absent too
select pg_temp.set_day('first', 'absent');
select is(pg_temp.has((select id from t1)), 'second secondary_buddy', 'the primary buddy is absent too: to the secondary');
select pg_temp.set_day('second', 'absent');
select is(pg_temp.has((select id from t1)), 'nobody coverage_required', 'no buddy there: waiting for somebody, not with someone absent');
select is((select coverage_original_assignee_id from task_instances where id = (select id from t1)), pg_temp.fid('asha'), 'it is still her task');
-- A new task for someone absent
create temp table t2 as select pg_temp.task('asha') as id;
select is(pg_temp.has((select id from t2)), 'nobody coverage_required', 'a new task is not given to someone absent');
-- The buddy comes in late
select pg_temp.set_day('first', 'present');
select is(pg_temp.has((select id from t1)) || ' / ' || pg_temp.has((select id from t2)), 'first primary_buddy / first primary_buddy', 'the buddy who comes in gets what was waiting');
select pg_temp.set_day('second', 'present');
select is(pg_temp.has((select id from t1)), 'first primary_buddy', 'and keeps it when the other buddy comes');
select pg_temp.set_day('asha', 'present');
select is(pg_temp.has((select id from t1)) || ' / ' || pg_temp.has((select id from t2)), 'asha - / asha -', 'her check-in brings her tasks back');
select ok((select count(*) from audit_logs where record_id = (select id from t1) and new_value ->> 'reason' = 'The buddy is absent too') = 2, 'each step is in the history');

-- Started work and other days stay
create temp table t3 as select pg_temp.task('asha') as id;
select pg_temp.set_day('asha', 'absent');
update task_instances set status = 'in_progress' where id = (select id from t3);
create temp table t4 as select pg_temp.task('asha', pg_temp.today() + 1) as id;
select pg_temp.set_day('first', 'absent');
select is(pg_temp.has((select id from t3)), 'first primary_buddy', 'work the buddy started is not taken away');
select is(pg_temp.has((select id from t4)), 'asha -', 'tomorrow is not touched');

-- The job at 12:00, everyone missing
delete from user_availability where tenant_id = pg_temp.fid('tenant');
update task_instances set deleted_at = now() where tenant_id = pg_temp.fid('tenant');
create temp table t5 as select pg_temp.task('asha') as id;
create temp table t6 as select pg_temp.task('alone') as id;
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place) values (pg_temp.fid('tenant'), pg_temp.fid('second'), pg_temp.today(), 'in', (pg_temp.today() + time '10:00') at time zone 'Asia/Kolkata', 'device', 'field');
select is(pg_temp.jobs('11:50'), 0, 'nobody is absent before 12:00');
select is(pg_temp.jobs('12:00'), 4, 'at 12:00 everyone who has not checked in');
select is(pg_temp.status_of('eleven'), 'absent', 'also the 11:00 shift');
select is(pg_temp.status_of('second'), null, 'not the one who checked in');
select is(pg_temp.has((select id from t5)), 'second secondary_buddy', 'the task goes straight to the buddy who is there');
select is((select count(*) from task_assignees where task_instance_id = (select id from t5) and user_profile_id = pg_temp.fid('first')), 0::bigint, 'and was never given to the absent one');
select is(pg_temp.has((select id from t6)), 'nobody coverage_required', 'without a buddy it waits for somebody');
select attendance.mark_present(pg_temp.fid('alone'), pg_temp.today());
select is(pg_temp.status_of('alone') || ' ' || pg_temp.has((select id from t6)), 'present alone -', 'a check-in after 12:00 makes them present, with their tasks');
select is((select count(*) from audit_logs where tenant_id = pg_temp.fid('tenant') and action in ('coverage_pass_on_failed', 'attendance_no_show_failed')), 0::bigint, 'nothing failed on the way');
select * from finish();
rollback;
