-- 0668: shifts by fixed times, by hours and by days, and who may set them (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(61);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('SH test', 'sh-test') returning id into t;
  insert into tenants(name, slug) values ('SH other', 'sh-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'SH01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'SH02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'SHD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'SH01'),
      ('owner', 'super_admin', 'active', true, 'SH01'),
      ('admin', 'admin', 'active', true, 'SH01'),
      ('staff', 'staff', 'active', true, 'SH01'),
      ('staff2', 'staff', 'active', true, 'SH01'),
      ('office', 'staff', 'active', true, 'SH01'),
      ('visitor', 'staff', 'active', true, 'SH01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-sh@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'SHO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'SHD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ESH-' || p.name, p.name || '-sh@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'SH02' then b2 else b end, d, 'CI ' || p.name, 'ESH-' || p.name, p.name || '-sh@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    end if;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('branch', b), ('branch2', b2);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;
grant select on fx to authenticated;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
update public.user_profiles set created_at = '2026-01-01', week_off = '{}' where tenant_id = pg_temp.fid('tenant');
insert into attendance.settings (tenant_id, shift_start, shift_end, grace_minutes, started_on, full_day_minutes, half_day_minutes, month_days, auto_absent, absent_after)
values (pg_temp.fid('tenant'), '10:00', '19:00', 15, '2026-08-01', 480, 240, 'calendar', true, '12:00');
insert into attendance.people (user_profile_id, tenant_id, check_mode, must_check_in, shift_start, since)
select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 'anywhere', true, case w when 'visitor' then '11:00'::time end, '2026-08-01' from unnest(array['staff', 'staff2', 'office', 'visitor']) w;
-- Everyone works 10:30 to 18:30 on every day of August.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place)
select pg_temp.fid('tenant'), pg_temp.fid('profile_' || w), d::date, k.kind, (d::date + k.at) at time zone 'Asia/Kolkata', 'device', 'field'
  from unnest(array['staff', 'staff2', 'office', 'visitor']) w, generate_series('2026-08-01'::date, '2026-08-31', '1 day') d, (values ('in', time '10:30'), ('out', time '18:30')) k(kind, at);
create function pg_temp.sheet(p_who text) returns jsonb language sql as $$ select attendance.slip(pg_temp.fid('tenant'), pg_temp.fid('profile_' || p_who), '2026-08-01') $$;
create function pg_temp.day(p_who text, p_day date) returns text language sql as $$
  select status || case when late then ' late' else '' end from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_' || p_who)], p_day, p_day) $$;
create function pg_temp.shift(p_name text) returns uuid language sql security definer as $$ select id from attendance.shifts where name = p_name and removed_at is null and tenant_id = pg_temp.fid('tenant') $$;
create function pg_temp.save(p jsonb) returns uuid language sql as $$ select public.attendance_shift_save(p) $$;
create function pg_temp.people(p_name text) returns text language sql as $$
  select coalesce(string_agg(m ->> 'name', ', ' order by m ->> 'name'), '') from jsonb_array_elements(public.attendance_shifts()) x, jsonb_array_elements(x -> 'members') m where x ->> 'name' = p_name $$;
insert into attendance.pay (user_profile_id, tenant_id, monthly_gross, unit) select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 31000, 'days' from unnest(array['staff', 'staff2', 'office', 'visitor']) w;

-- Before any shift: company rules, and own times
select is(pg_temp.day('staff', '2026-08-03'), 'present late', '10:30 is late for a 10:00 start');
select is(pg_temp.day('visitor', '2026-08-03'), 'present', 'an own start of 11:00 still counts');
select is((pg_temp.sheet('staff') ->> 'earned')::numeric, 31000::numeric, 'a full month pays the gross without a shift');

-- Who may
select ok(not has_function_privilege('anon', 'public.attendance_shift_save(jsonb)', 'EXECUTE'), 'nobody signed out saves a shift');
select ok(not has_function_privilege('anon', 'public.attendance_shifts()', 'EXECUTE'), 'or reads them');
select ok(not has_table_privilege('authenticated', 'attendance.shifts', 'SELECT') and not has_table_privilege('authenticated', 'attendance.shift_people', 'SELECT'), 'the tables are not readable from the app');
select ok(not has_function_privilege('authenticated', 'attendance.set_shift(public.user_profiles,uuid,uuid,date)', 'EXECUTE'), 'the inner step is not callable');
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_shifts() $$, '42501', null, 'staff do not read shifts');
select throws_ok($$ select pg_temp.save('{"name": "Mine", "kind": "days", "full_day_minutes": 60, "half_day_minutes": 30}') $$, '42501', null, 'nor make one');
select throws_ok($$ select public.attendance_shift_remove(gen_random_uuid()) $$, '42501', null, 'nor remove one');
reset role;

-- Making shifts
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_shifts(), '[]'::jsonb, 'no shifts at first');
select lives_ok($$ select pg_temp.save('{"name": " Late  shift ", "kind": "fixed", "shift_start": "14:00", "shift_end": "22:00", "grace_minutes": 10, "full_day_minutes": 480, "half_day_minutes": 240}') $$, 'a shift with fixed times');
select lives_ok($$ select pg_temp.save('{"name": "Hours 9", "kind": "hours", "full_day_minutes": 540, "half_day_minutes": 270}') $$, 'by the hour');
select lives_ok($$ select pg_temp.save('{"name": "Day of 8", "kind": "days", "full_day_minutes": 480, "half_day_minutes": 240}') $$, 'a day of 8 hours');
select lives_ok($$ select pg_temp.save('{"name": "Day of 9", "kind": "days", "full_day_minutes": 540, "half_day_minutes": 270, "shift_start": "09:00"}') $$, 'a day of 9 hours');
select is((select string_agg(x ->> 'name', '|' order by x ->> 'name') from jsonb_array_elements(public.attendance_shifts()) x), 'Day of 8|Day of 9|Hours 9|Late shift', 'all four, names tidied');
select throws_ok($$ select pg_temp.save('{"name": "late shift", "kind": "days", "full_day_minutes": 480, "half_day_minutes": 240}') $$, '22023', 'There is already a shift called late shift', 'a name once');
select throws_ok($$ select pg_temp.save('{"name": "No times", "kind": "fixed", "full_day_minutes": 480, "half_day_minutes": 240}') $$, '22023', null, 'fixed times are needed for a fixed shift');
select throws_ok($$ select pg_temp.save('{"name": "Odd", "kind": "weekly", "full_day_minutes": 480, "half_day_minutes": 240}') $$, '22023', null, 'an unknown kind is refused');
select throws_ok($$ select pg_temp.save('{"name": "Odd", "kind": "days", "full_day_minutes": 480, "half_day_minutes": 500}') $$, '22023', null, 'half is not more than full');
select throws_ok($$ select pg_temp.save('{"name": "Odd", "kind": "days", "full_day_minutes": 480, "half_day_minutes": 240, "from": "2020-01-01"}') $$, '22023', null, 'not from years ago');
select throws_ok($$ select pg_temp.save('{"name": "Odd", "kind": "days", "full_day_minutes": 480, "half_day_minutes": 240, "tenant_id": "x"}') $$, null, null, 'unknown fields are refused');

-- People
select lives_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('id', pg_temp.shift('Late shift'), 'version', 1, 'name', 'Late shift', 'kind', 'fixed', 'shift_start', '14:00', 'shift_end', '22:00', 'grace_minutes', 10, 'full_day_minutes', 480, 'half_day_minutes', 240,
  'add', jsonb_build_array(pg_temp.fid('profile_staff'), pg_temp.fid('profile_staff2')))::text), 'two people are added');
select is(pg_temp.people('Late shift'), 'CI STAFF, CI STAFF2', 'they are in it');
select throws_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('id', pg_temp.shift('Late shift'), 'version', 1, 'name', 'Other', 'kind', 'days', 'full_day_minutes', 480, 'half_day_minutes', 240)::text), 'PT409', null, 'an old copy does not overwrite');
select lives_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('id', pg_temp.shift('Hours 9'), 'version', 1, 'name', 'Hours 9', 'kind', 'hours', 'full_day_minutes', 540, 'half_day_minutes', 270, 'add', jsonb_build_array(pg_temp.fid('profile_staff2')))::text), 'one moves to another shift');
select is(pg_temp.people('Late shift') || ' / ' || pg_temp.people('Hours 9'), 'CI STAFF / CI STAFF2', 'a person is in one shift');
select throws_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('name', 'Foreign', 'kind', 'days', 'full_day_minutes', 480, 'half_day_minutes', 240, 'add', jsonb_build_array(pg_temp.fid('profile_owner_other')))::text), '42501', null, 'nobody of another company');
select is((select x #>> '{shift,name}' from jsonb_array_elements(public.attendance_people()) x where x ->> 'id' = pg_temp.fid('profile_staff')::text), 'Late shift', 'People shows the shift');
select is((select (x ->> 'unit') || '/' || (x #>> '{shift,kind}') || '/' || (x #>> '{shift,full_day_minutes}') from jsonb_array_elements(public.salary_people() -> 'people') x where x ->> 'id' = pg_temp.fid('profile_staff2')::text), 'days/hours/540', 'Monthly salary knows the shift and keeps what was chosen');
select ok(exists (select 1 from jsonb_array_elements(public.salary_history(pg_temp.fid('profile_staff2'))) x where x #>> '{new,shift}' = 'Hours 9' and x #>> '{old,shift}' = 'Late shift'), 'the salary history says it');
reset role;
select ok(exists (select 1 from public.audit_logs where module = 'attendance' and action = 'attendance_shift_saved' and record_id = pg_temp.shift('Hours 9')), 'changes are on record');

-- What the person sees
select pg_temp.sign_in('staff'); set local role authenticated;
select is((select array[x #>> '{settings,shift_start}', x #>> '{settings,shift_end}', x #>> '{settings,shift,name}', x #>> '{settings,grace_minutes}', x #>> '{settings,absent_after}'] from public.attendance_home() x), array['14:00', '22:00', 'Late shift', '10', '16:00'], 'the person sees their shift, and two hours to come as everyone');
reset role; select pg_temp.sign_in('office'); set local role authenticated;
select is((select array[x #>> '{settings,shift_start}', x #>> '{settings,shift}', x #>> '{settings,absent_after}'] from public.attendance_home() x), array['10:00', null, '12:00'], 'without a shift nothing changed');
reset role; select pg_temp.sign_out();
select is(attendance.absent_from('10:00', '12:00', '07:00'), '12:00'::time, 'an early shift is not marked absent earlier');
select is(attendance.absent_from('10:00', '12:00', '22:30'), '23:40'::time, 'a night shift still the same day');

-- Not absent at noon when the shift starts at 14:00
select attendance.mark_no_shows((pg_temp.today() + time '12:30') at time zone 'Asia/Kolkata');
select ok(not exists (select 1 from user_availability where user_profile_id = pg_temp.fid('profile_staff') and date = pg_temp.today()), 'the afternoon shift is not absent at 12:30');
select ok(exists (select 1 from user_availability where user_profile_id = pg_temp.fid('profile_office') and date = pg_temp.today() and status = 'absent'), 'someone on company times is');
select attendance.mark_no_shows((pg_temp.today() + time '16:10') at time zone 'Asia/Kolkata');
select is((select status::text || ': ' || reason from user_availability where user_profile_id = pg_temp.fid('profile_staff') and date = pg_temp.today()), 'absent: No check-in by 16:00 (attendance)', 'absent after 16:00');

-- Days before the shift do not move
select is(pg_temp.day('staff', '2026-08-03'), 'present late', 'August is counted as it was');

-- August by shift
delete from attendance.shift_people;
insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) values
  (pg_temp.fid('profile_staff'), '2026-08-01', pg_temp.shift('Day of 8'), pg_temp.fid('tenant')), (pg_temp.fid('profile_staff2'), '2026-08-01', pg_temp.shift('Day of 9'), pg_temp.fid('tenant')),
  (pg_temp.fid('profile_office'), '2026-08-01', pg_temp.shift('Hours 9'), pg_temp.fid('tenant'));
select is(pg_temp.day('staff', '2026-08-03'), 'present', '8 hours fill a day of 8, and nobody is late without a start');
select is(pg_temp.day('staff2', '2026-08-03'), 'half_day', '8 hours do not fill a day of 9');
select is((pg_temp.sheet('staff') ->> 'earned')::numeric, 31000::numeric, 'a day of 8: the whole salary');
select is((pg_temp.sheet('staff2') ->> 'earned')::numeric, 15500::numeric, 'a day of 9: half days');
select is((select array[x ->> 'unit', x ->> 'full_day_hours', x #>> '{units,total}', x #>> '{units,present}', x ->> 'earned', x ->> 'shift'] from pg_temp.sheet('office') x), array['hours', '9.0000', '279.00', '248.00', '27556', 'Hours 9'], '248 of 279 hours are paid');
select is((select array[x ->> 'unit', x ->> 'earned', x ->> 'shift'] from pg_temp.sheet('visitor') x), array['days', '31000', null], 'without a shift the salary is what it was');
insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) values (pg_temp.fid('profile_visitor'), '2026-08-16', pg_temp.shift('Hours 9'), pg_temp.fid('tenant'));
select is((select array[x #>> '{units,present}', x ->> 'earned'] from pg_temp.sheet('visitor') x), array['263.00', '29222'], '15 full days and 16 days of 8 hours, when the shift changes in the month');
insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) values (pg_temp.fid('profile_staff'), '2026-08-11', pg_temp.shift('Late shift'), pg_temp.fid('tenant'));
select is(pg_temp.day('staff', '2026-08-12'), 'present', 'early for a 14:00 start');
update attendance.shifts set shift_start = '10:00', shift_end = '18:00' where id = pg_temp.shift('Late shift');
select is(pg_temp.day('staff', '2026-08-12') || ', ' || pg_temp.day('staff', '2026-08-10'), 'present late, present', 'late by the start of the shift, only from its first day');

-- A check-in now, in a shift without a start time
select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_punch('in', 19.05, 72.83, 10) ->> 'late', 'false', 'checking in is never late in a shift without a start');
reset role; select pg_temp.sign_out();

-- Their own shift
select pg_temp.sign_in('admin'); set local role authenticated;
select throws_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('name', 'For me', 'kind', 'hours', 'full_day_minutes', 60, 'half_day_minutes', 30, 'add', jsonb_build_array(pg_temp.fid('profile_admin')))::text), '42501', 'Someone else has to change the shift you are in', 'nobody makes their own day one hour long');
reset role;
insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) values (pg_temp.fid('profile_admin'), pg_temp.today(), pg_temp.shift('Hours 9'), pg_temp.fid('tenant'));
set local role authenticated;
select throws_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('id', pg_temp.shift('Hours 9'), 'version', 2, 'name', 'Hours 9', 'kind', 'hours', 'full_day_minutes', 60, 'half_day_minutes', 30)::text), '42501', null, 'nor shortens the shift they are in');
select throws_ok(format($$ select public.attendance_shift_remove(%L) $$, pg_temp.shift('Hours 9')), '42501', null, 'nor removes it');
select lives_ok(format($$ select pg_temp.save(%L) $$, jsonb_build_object('id', pg_temp.shift('Hours 9'), 'version', 2, 'name', 'Nine hours', 'kind', 'hours', 'full_day_minutes', 540, 'half_day_minutes', 270, 'remove', jsonb_build_array(pg_temp.fid('profile_office')))::text), 'a new name, and other people, are fine');
reset role;

-- Taking away
select is((select shift_id from attendance.shift_people where user_profile_id = pg_temp.fid('profile_office') order by from_day desc limit 1), null, 'back to the company''s rules');
select is((pg_temp.sheet('office') ->> 'earned')::numeric, 27556::numeric, 'with August as it was worked');
select pg_temp.sign_in('owner_other'); set local role authenticated;
select is(public.attendance_shifts(), '[]'::jsonb, 'another company sees none of them');
select throws_ok(format($$ select public.attendance_shift_remove(%L) $$, (select id from fx where label = 'tenant')), 'P0002', null, 'and removes none');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok(format($$ select public.attendance_shift_remove(%L) $$, pg_temp.shift('Late shift')), 'a shift is removed');
reset role;
select is((attendance.shift_on(pg_temp.fid('profile_staff'), pg_temp.today())).id, null, 'its people are on the company''s rules from today');
select is((attendance.shift_on(pg_temp.fid('profile_staff'), '2026-08-12')).name, 'Late shift', 'and the days worked keep it');
select * from finish();
rollback;
