-- 0675: salary only from recorded attendance, the days behind it, and who may change the rules (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('SR test', 'sr-test') returning id into t;
  insert into tenants(name, slug) values ('SR other', 'sr-other') returning id into t2;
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
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-sr@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'SHO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'SHD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ESR-' || p.name, p.name || '-sr@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'SH02' then b2 else b end, d, 'CI ' || p.name, 'ESR-' || p.name, p.name || '-sr@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

update public.user_profiles set created_at = '2026-01-01', week_off = '{sunday}' where tenant_id = pg_temp.fid('tenant');
insert into attendance.settings (tenant_id, shift_start, shift_end, grace_minutes, started_on, full_day_minutes, half_day_minutes, month_days, auto_absent, absent_after)
values (pg_temp.fid('tenant'), '10:00', '19:00', 15, '2026-08-17', 480, 240, 'calendar', true, '12:00');
insert into attendance.people (user_profile_id, tenant_id, check_mode, must_check_in, since)
select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 'anywhere', true, '2026-08-17' from unnest(array['staff', 'staff2', 'office']) w;
-- Attendance starts on Monday 17 August 2026. staff works every day but Sunday, except: 18 absent, 19 half a day, 20 no check-out, 23 a worked Sunday.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place)
select pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), d::date, k.kind, (d::date + case when d::date = '2026-08-19' and k.kind = 'out' then time '15:00' else k.at end) at time zone 'Asia/Kolkata', 'device', 'field'
  from generate_series('2026-08-17'::date, '2026-08-31', '1 day') d, (values ('in', time '10:00'), ('out', time '18:30')) k(kind, at)
 where d::date <> '2026-08-18' and d::date <> '2026-08-30' and not (d::date = '2026-08-20' and k.kind = 'out');
insert into attendance.pay (user_profile_id, tenant_id, monthly_gross, unit) select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 31000, 'days' from unnest(array['staff', 'staff2', 'office', 'visitor', 'hr']) w;
insert into attendance.salary_access (tenant_id, user_profile_id, can_change) values (pg_temp.fid('tenant'), pg_temp.fid('profile_hr'), true);
create function pg_temp.sheet(p_who text, p_month date) returns jsonb language sql as $$ select attendance.slip(pg_temp.fid('tenant'), pg_temp.fid('profile_' || p_who), p_month) $$;
create function pg_temp.publish(p_month date, variadic p_who text[]) returns integer language sql as $$ select public.attendance_salary_publish(p_month, (select array_agg(pg_temp.fid('profile_' || w)) from unnest(p_who) w)) $$;
create function pg_temp.days(p_who text, p_month date) returns jsonb language sql as $$ select public.attendance_salary_days(pg_temp.fid('profile_' || p_who), p_month) $$;
create function pg_temp.of(p_days jsonb, p_day date) returns text language sql as $$ select (x ->> 'status') || ' ' || (x ->> 'paid') || case when (x ->> 'extra')::numeric > 0 then ' +' || (x ->> 'extra') else '' end from jsonb_array_elements(p_days) x where x ->> 'day' = p_day::text $$;

-- A month nobody recorded has no salary.
select is(pg_temp.sheet('staff', '2026-07-01') #>> '{units,present}', '0.00', 'a month before attendance started pays no day');
select is(pg_temp.sheet('staff', '2026-07-01') ->> 'ready', 'false', 'and has no slip');
select is(pg_temp.sheet('staff', '2026-07-01') ->> 'has_attendance', 'false', 'it says why');
select is(pg_temp.sheet('staff', '2026-07-01') ->> 'salary_set', 'true', 'apart from a salary that is not set');
select is(pg_temp.sheet('staff2', '2026-08-01') ->> 'ready', 'false', 'someone who never came has no slip, whatever their week offs');
select is(pg_temp.sheet('admin', '2026-08-01') ->> 'salary_set', 'false', 'and a missing salary is still said');

-- A month that attendance knows partly: only its days count. 17 to 31 August is 15 days: 11 full ones, one absent, two halves, and two Sundays, one of them worked.
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,present}', '13.00', 'full days, halves and week offs since the start');
select is(pg_temp.sheet('staff', '2026-08-01') ->> 'earned', '13000', 'at 1,000 a day');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,absent}', '18.00', 'the 16 days before the start, the absent day and the two halves are not paid');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{counts,no_data}', '16', 'the days without records are counted');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{counts,attended}', '13', 'and the days they came');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{earnings,ot}', '1000', 'the worked Sunday is paid on top');
select ok(pg_temp.sheet('staff', '2026-08-01') ->> 'notes' like '%16 day(s) without attendance records are not paid%', 'the slip says so');

-- Left out of check-in by HR: paid from the day it was decided.
insert into attendance.check_in_skips (tenant_id, user_profile_id, from_day) values (pg_temp.fid('tenant'), pg_temp.fid('profile_office'), '2026-08-22');
select is(pg_temp.sheet('office', '2026-08-01') #>> '{units,present}', '10.00', 'ten days since 22 August');
select is(pg_temp.sheet('office', '2026-08-01') ->> 'ready', 'true', 'and a slip without a check-in');
select is(pg_temp.sheet('office', '2026-07-01') ->> 'ready', 'false', 'but not for earlier months');
-- Nobody decided anything about the visitor, who has no attendance.
select is(pg_temp.sheet('visitor', '2026-08-01') ->> 'ready', 'false', 'a day nobody recorded is not a day worked');
-- By the hour.
update attendance.pay set unit = 'hours' where user_profile_id = pg_temp.fid('profile_staff');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,present}', round(11 * 8.5 + 5 + 4 + 8 - 8.5 + 8, 2)::text, 'hours worked, half a day without check-out, a day for each week off');
update attendance.pay set unit = 'days' where user_profile_id = pg_temp.fid('profile_staff');

-- The days behind a salary, and who sees them.
select ok(not has_function_privilege('anon', 'public.attendance_salary_days(uuid,date)', 'EXECUTE') and not has_function_privilege('authenticated', 'attendance.slip_days(uuid,uuid,date,numeric)', 'EXECUTE'), 'nobody signed out, and nobody around the check');
select pg_temp.sign_in('hr'); set local role authenticated;
select is(jsonb_array_length(pg_temp.days('staff', '2026-08-01')), 31, 'every day of the month');
select is((select array_agg(pg_temp.of(pg_temp.days('staff', '2026-08-01'), d) order by d) from unnest(array['2026-08-16', '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-23', '2026-08-30']::date[]) d),
  array['before_start 0.00', 'present 1.00', 'absent 0.00', 'half_day 0.50', 'missing_out 0.50', 'present 1.00 +1.00', 'week_off 1.00'], 'with what each pays');
select is((select sum((x ->> 'paid')::numeric)::text from jsonb_array_elements(pg_temp.days('staff', '2026-08-01')) x), '13.00', 'and they add up to the slip');
select throws_ok($$ select pg_temp.days('staff', '2099-01-01') $$, '22023', null, 'not a month to come');
select throws_ok($$ select pg_temp.days('owner_other', '2026-08-01') $$, '42501', null, 'nor another company');
-- Publishing.
select throws_ok($$ select pg_temp.publish('2026-07-01', 'staff') $$, '22023', 'CI STAFF has no attendance in July 2026, so there is no salary to publish', 'no slip without attendance');
select throws_ok($$ select pg_temp.publish('2026-08-01', 'staff', 'staff2') $$, '22023', null, 'nor one hidden among others');
select is(pg_temp.publish('2026-08-01', 'staff'), 1, 'a real month is published');
select throws_ok($$ select public.salary_access_list() $$, '42501', null, 'someone who changes salary does not decide who sees it');
reset role;
select is((select count(*)::int from attendance.payslips where tenant_id = pg_temp.fid('tenant')), 1, 'only that one');
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select pg_temp.days('staff', '2026-08-01') $$, '42501', null, 'an employee opens no calculation, not even their own');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select throws_ok($$ select pg_temp.days('staff', '2026-08-01') $$, '42501', null, 'nor an Admin who is not on the salary list');
reset role;

-- The rules.
select pg_temp.sign_in('hr'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'manage' || (public.attendance_home() -> 'can' ->> 'rules'), 'truefalse', 'HR sets up attendance but not its rules');
select lives_ok($$ select public.attendance_setup() $$, 'Setup opens');
select lives_ok($$ select public.attendance_shifts() $$, 'with the shifts');
select throws_ok($$ select public.attendance_settings_save('{}') $$, '42501', null, 'not the rules');
select throws_ok($$ select public.attendance_start_save('2026-01-01') $$, '42501', null, 'nor the start');
select throws_ok($$ select public.attendance_lock_save(false) $$, '42501', null, 'nor Check in first');
select throws_ok($$ select public.attendance_face_mode_save('off') $$, '42501', null, 'nor the face check');
select throws_ok($$ select public.attendance_coordinators_save(true) $$, '42501', null, 'nor the coordinators');
select throws_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'nor who does not check in');
select throws_ok($$ select public.attendance_skip_remove(gen_random_uuid()) $$, '42501', null, 'also not taking them off');
select throws_ok($$ select public.attendance_check_in_rule() $$, '42501', null, 'nor read that list');
reset role;
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fid('profile_hr'), pg_temp.fid('tenant'), 'attendance.rules', 'grant'), (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), 'attendance.rules', 'grant');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_face_mode_save('off') $$, 'given the right, HR changes them');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_face_mode_save('off') $$, '42501', null, 'the right alone, without Set up attendance, opens nothing');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'rules', 'true', 'an Admin keeps them');
reset role;
select * from finish();
rollback;
