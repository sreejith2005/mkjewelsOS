-- 0587: Attendance: check-in places, visits, regularization, automatic absence, team scope, salary (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('AT test', 'at-test') returning id into t;
  insert into tenants(name, slug) values ('AT other', 'at-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'AT01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'AT02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'ATD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'AT01'),
      ('staff', 'staff', 'active', true, 'AT01'),
      ('staff2', 'staff', 'active', true, 'AT01'),
      ('office', 'staff', 'active', true, 'AT01'),
      ('visitor', 'staff', 'active', true, 'AT01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-at@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'ATO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'ATD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EAT-' || p.name, p.name || '-at@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'AT02' then b2 else b end, d, 'CI ' || p.name, 'EAT-' || p.name, p.name || '-at@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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
create function pg_temp.back(p_who text) returns void language sql as $$
  update attendance.punches set at = at - interval '5 minutes' where user_profile_id = pg_temp.fid('profile_' || p_who) $$;

-- Grants.
select ok(not has_function_privilege('anon', 'public.attendance_punch(text,numeric,numeric,numeric,text,jsonb,jsonb)', 'EXECUTE'), 'signed-out callers cannot check in');
select ok(not has_schema_privilege('authenticated', 'attendance', 'USAGE'), 'the attendance tables are not reachable from the app');
select ok(not has_function_privilege('authenticated', 'attendance.mark_no_shows(timestamptz)', 'EXECUTE'), 'the absence job is not callable from the app');
select ok(default_section_availability() ? 'attendance', 'Attendance is a Developer Mode section');

select pg_temp.sign_out();
set local role authenticated;
select throws_ok($$ select public.attendance_home() $$, '42501', null, 'signed out: no attendance');
reset role;

-- HR sets up two stores' locations and enrols the first store.
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Bandra store', 'branch_id', %L, 'latitude', 19.0596, 'longitude', 72.8295, 'radius_m', 150)) $$, pg_temp.fid('branch')), 'HR adds a location');
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Andheri store', 'branch_id', %L, 'latitude', 19.1197, 'longitude', 72.8468, 'radius_m', 150)) $$, pg_temp.fid('branch2')), 'and another store');
select ok(public.attendance_people_enrol(pg_temp.fid('branch')) >= 5, 'enrols everyone in the store');
select lives_ok(format($$ select public.attendance_person_save(%L, '{"check_mode":"anywhere","must_check_in":true}') $$, pg_temp.fid('profile_office')), 'office boy may check in anywhere');
select lives_ok(format($$ select public.attendance_person_save(%L, '{"allow_outside":true,"must_check_in":true}') $$, pg_temp.fid('profile_visitor')), 'a visitor may check in away with a note');
reset role;

-- Checking in.
select pg_temp.sign_in('staff');
set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'place', 'office', 'inside the store radius: office');
reset role; select pg_temp.back('staff'); select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_punch('in', 19.0600, 72.8297, 20) $$, '22023', null, 'cannot check in twice');
select is(public.attendance_punch('out', 19.0600, 72.8297, 20) ->> 'kind', 'out', 'checks out');
select throws_ok($$ select public.attendance_setup() $$, '42501', null, 'staff cannot open setup');
select throws_ok($$ select public.attendance_register(current_date, current_date) $$, '42501', null, 'staff cannot read the team register');
reset role;

select pg_temp.sign_in('staff2');
set local role authenticated;
select is(public.attendance_punch('in', 19.1197, 72.8468, 20) ->> 'reason', 'away', 'far from own store: refused, and the try is kept (0620)');
select throws_ok(format($$ select public.attendance_days(%L, current_date - 3, current_date) $$, pg_temp.fid('profile_staff')), '42501', null, 'staff cannot read a colleague');
select lives_ok($$ select public.attendance_request_save(current_date - 1, '10:00', '19:00', 'Phone battery was dead') $$, 'asks to correct yesterday');
reset role;
insert into fx select 'request', id from attendance.requests where user_profile_id = pg_temp.fid('profile_staff2');
select pg_temp.sign_in('staff2');
set local role authenticated;
select throws_ok(format($$ select public.attendance_request_decide(%L, true) $$, pg_temp.fid('request')), '42501', null, 'nobody decides their own request');
reset role;

select pg_temp.sign_in('visitor');
set local role authenticated;
select throws_ok($$ select public.attendance_punch('in', 19.1197, 72.8468, 20) $$, '22023', null, 'a visit needs a note');
select is(public.attendance_punch('in', 19.1197, 72.8468, 20, 'Stock count at Andheri') ->> 'place', 'other_branch', 'a visit to another store is marked');
reset role;

select pg_temp.sign_in('office');
set local role authenticated;
select is(public.attendance_punch('in', 18.9300, 72.8300, 500) ->> 'place', 'field', 'office boy: anywhere');
reset role;

select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_request_decide(%L, true, 'OK') $$, pg_temp.fid('request')), 'HR approves the correction');
select is((public.attendance_days(pg_temp.fid('profile_staff2'), current_date - 1, current_date - 1) -> 'days' -> 0 ->> 'status'), 'present', 'the corrected day counts as present');
select is(jsonb_array_length(public.attendance_register(current_date, current_date) -> 'people'), 5, 'HR sees the store register');
reset role;

-- Automatic absence (switched on for this test) and the check-in that gives the day back.
insert into attendance.settings (tenant_id, auto_absent, absent_after) values (pg_temp.fid('tenant'), true, '00:00');
select ok(attendance.mark_no_shows(now()) >= 1, 'people who did not check in are marked absent');
select is((select source || ':' || status from user_availability where user_profile_id = pg_temp.fid('profile_staff2') and date = attendance.today()), 'attendance:absent', 'marked by attendance');
select pg_temp.sign_in('staff2');
set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'place', 'office', 'a late check-in at the store');
reset role;
select is((select status::text from user_availability where user_profile_id = pg_temp.fid('profile_staff2') and date = attendance.today()), 'present', 'gives the day (and the work) back');

-- Salary: last month, two full days, monthly pay 30,000.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, place)
select pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), d, k, (d + case k when 'in' then time '10:00' else time '19:00' end) at time zone 'Asia/Kolkata', 'office'
  from (select (date_trunc('month', attendance.today()) - interval '1 month')::date + n as d from generate_series(1, 2) n) x cross join unnest(array['in', 'out']) k;
select pg_temp.sign_in('staff');
set local role authenticated;
select throws_ok($$ select public.attendance_salary(current_date) $$, '42501', null, 'staff cannot run payroll');
reset role;
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_person_save(%L, '{"must_check_in":true,"pay_basis":"monthly","pay_rate":30000}') $$, pg_temp.fid('profile_staff')), 'HR sets the check-in rules; pay sent by an older page is left out');
select throws_ok($$ select public.salary_people() $$, '42501', null, 'salary has its own list since 0625');
reset role;
insert into attendance.salary_access (tenant_id, user_profile_id, can_change) values (pg_temp.fid('tenant'), pg_temp.fid('profile_hr'), true);
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.salary_pay_save(jsonb_build_array(jsonb_build_object('user_id', %L::text, 'gross', 30000))) $$, pg_temp.fid('profile_staff')), 'on the list, HR sets the monthly salary');
select is(public.attendance_salary_publish((date_trunc('month', current_date) - interval '1 month')::date, array[pg_temp.fid('profile_staff')]), 1, 'HR publishes the slip');
reset role;
select pg_temp.sign_in('staff');
set local role authenticated;
select is(jsonb_array_length(public.attendance_payslips()), 1, 'the person sees their own slip');
reset role;
select pg_temp.sign_in('staff2');
set local role authenticated;
select throws_ok(format($$ select public.attendance_payslips(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'and nobody else does');
reset role;
select pg_temp.sign_in('owner_other');
set local role authenticated;
select throws_ok(format($$ select public.attendance_days(%L, current_date, current_date) $$, pg_temp.fid('profile_staff')), '42501', null, 'another company never sees it');
reset role;
select is((select count(*)::int from audit_logs where module = 'attendance' and action in ('attendance_request_approved', 'attendance_salary_published', 'attendance_person_saved')), 5, 'decisions and pay changes are audited');

select * from finish();
rollback;
