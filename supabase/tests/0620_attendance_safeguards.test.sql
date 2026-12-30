-- 0620: Attendance safeguards: wrong clock, fake location, alerts, where each check-in was made, change history, who may
-- see them, nothing else before the check-in, profile photos (synthetic people, places and pictures only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(79);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('SG test', 'sg-test') returning id into t;
  insert into tenants(name, slug) values ('SG other', 'sg-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'SG01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'SG02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'SGD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'SG01'),
      ('owner', 'super_admin', 'active', true, 'SG01'),
      ('admin', 'admin', 'active', true, 'SG01'),
      ('staff', 'staff', 'active', true, 'SG01'),
      ('staff2', 'staff', 'active', true, 'SG01'),
      ('office', 'staff', 'active', true, 'SG01'),
      ('visitor', 'staff', 'active', true, 'SG01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-sg@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'SGO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'SGD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ESG-' || p.name, p.name || '-sg@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'SG02' then b2 else b end, d, 'CI ' || p.name, 'ESG-' || p.name, p.name || '-sg@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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
-- The rules have their own right since 0675; here HR is given it.
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fid('profile_hr'), pg_temp.fid('tenant'), 'attendance.rules', 'grant');
create function pg_temp.back(p_who text) returns void language sql as $$
  update attendance.punches set at = at - interval '5 minutes' where user_profile_id = pg_temp.fid('profile_' || p_who) $$;

-- A made-up face: 128 numbers around p_base. The first p_moved numbers are shifted by 0.1 (distance = 0.1 x sqrt(p_moved)).
create function pg_temp.face(p_moved integer default 0) returns jsonb language sql as $$
  select jsonb_agg(0.05 + case when i <= p_moved then 0.1 else 0 end order by i) from generate_series(1, 128) i $$;
create function pg_temp.photo() returns text language sql as $$ select translate(encode('\xffd8ff'::bytea || decode(repeat('00', 1500), 'hex'), 'base64'), E'\n', '') $$;
create function pg_temp.selfie(p_moved integer default 0) returns jsonb language sql as $$ select jsonb_build_object('descriptor', pg_temp.face(p_moved), 'photo', pg_temp.photo()) $$;

create function pg_temp.device(p_off interval default '0', p_mock boolean default null, p_id integer default 1, p_phone boolean default true) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('clock', clock_timestamp() + p_off, 'id', ('00000000-0000-4000-8000-00000000000' || p_id)::uuid, 'phone', p_phone, 'mock', p_mock)) $$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.open_alerts(p_who text) returns text language sql as $$
  select string_agg(kind, ',' order by kind) from attendance.alerts where user_profile_id = pg_temp.fid('profile_' || p_who) and checked_at is null $$;

-- Who may call and read.
select ok(not exists (select 1 from unnest(array['public.attendance_alerts(boolean,integer)', 'public.attendance_alert_check(uuid,text)', 'public.attendance_punches(date,date,uuid)', 'public.attendance_history(date,date,uuid,uuid,integer)',
  'public.attendance_gate()', 'public.attendance_lock_save(boolean)', 'public.save_profile_photo(text,text)', 'public.profile_photos(uuid[])']) f where has_function_privilege('anon', f, 'EXECUTE')), 'signed-out callers can use none of it');
select ok(not has_function_privilege('authenticated', 'attendance.punch_with_face(text,numeric,numeric,numeric,text,jsonb)', 'EXECUTE'), 'the check-in without the phone checks is not callable from the app');
select ok(not has_table_privilege('authenticated', 'attendance.alerts', 'SELECT') and not has_table_privilege('authenticated', 'public.profile_photos', 'SELECT'), 'the tables are not readable from the app');
select is((select default_roles::text from permission_catalog where key = 'attendance.audit'), '{super_admin}', 'only Super Admins have it to begin with');

select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Bandra store', 'branch_id', %L, 'latitude', 19.0596, 'longitude', 72.8295, 'radius_m', 150)) $$, pg_temp.fid('branch')), 'HR adds a location');
reset role;

-- The phone's clock.
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('2 hours')) ->> 'reason', 'clock', 'a clock two hours ahead cannot check in');
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('-10 minutes')) ->> 'reason', 'clock', 'nor ten minutes behind');
select throws_ok($$ select public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, '{"clock": "yesterday-ish"}') $$, '22023', null, 'an unreadable clock is refused');
select throws_ok($$ select public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, '{"phone": true}') $$, '22023', null, 'a missing clock is refused');
select throws_ok(format($$ select public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, %L::jsonb || '{"admin": true}') $$, pg_temp.device()), null, null, 'unknown facts are refused');
-- The place.
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('0', true)) ->> 'reason', 'fake_location', 'a fake location cannot check in');
select is(public.attendance_punch('in', 19.1197, 72.8468, 20, null, null, pg_temp.device()) ->> 'reason', 'away', 'nor from another place');
select throws_ok($$ select public.attendance_punch('in', null, null, 20) $$, '22023', null, 'no location at all is still an error');
reset role;
select is((select count(*)::integer from attendance.punches where user_profile_id = pg_temp.fid('profile_staff')), 0, 'none of these is a check-in');
select is(pg_temp.open_alerts('staff'), 'away,clock_changed,fake_location', 'and each is kept');
select is((select tries from attendance.alerts where kind = 'clock_changed'), 2, 'two tries within the hour are one alert');
select is((select severity from attendance.alerts where kind = 'away'), 'warning', 'being too far away is a warning');

-- A good check-in keeps the phone and the place.
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('40 seconds', false)) ->> 'place', 'office', 'a clock 40 seconds off is fine');
reset role;
select ok((select location_checked and on_phone and device_id is not null and clock_off_seconds between 38 and 42 from attendance.punches where user_profile_id = pg_temp.fid('profile_staff')), 'the phone and its answers are kept');
select pg_temp.back('staff');
-- An app or page from before 0620 still checks in.
select pg_temp.sign_in('office'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'place', 'office', 'without phone facts it works as before');
reset role;
-- Two people on one phone; not when it is the store's computer.
select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device()) ->> 'place', 'office', 'a colleague checks in on the same phone');
reset role;
select is(pg_temp.open_alerts('staff2'), 'shared_phone', 'which is noted');
select is((select details ->> 'with' from attendance.alerts where kind = 'shared_phone'), 'CI STAFF', 'with whose phone day it was');
select pg_temp.sign_in('visitor'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('0', null, 1, false)) ->> 'place', 'office', 'a computer is shared');
reset role;
select is(pg_temp.open_alerts('visitor'), null, 'without an alert');
-- Too far too fast.
insert into attendance.people (user_profile_id, tenant_id, check_mode, must_check_in) values (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), 'anywhere', false);
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('out', 18.5204, 73.8567, 20, null, null, pg_temp.device()) ->> 'kind', 'out', 'checks out in Pune five minutes later');
reset role;
select ok(pg_temp.open_alerts('staff') like '%too_far_apart%', 'which nobody can drive');
-- The same spot to the last digit on four days.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, latitude, longitude, accuracy_m, place, on_phone)
select pg_temp.fid('tenant'), pg_temp.fid('profile_visitor'), pg_temp.today() - n, 'out', now() - make_interval(days => n), 19.060000, 72.829700, 5, 'office', true from generate_series(1, 3) n;
select pg_temp.back('visitor');
select pg_temp.sign_in('visitor'); set local role authenticated;
select lives_ok($$ select public.attendance_punch('out', 19.0600, 72.8297, 5, null, null, pg_temp.device('0', null, 3)) $$, 'checks out at exactly the same spot');
reset role;
select is(pg_temp.open_alerts('visitor'), 'same_position', 'which is noted');

-- A face that is not theirs.
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_face_mode_save('require') $$, 'HR switches the face check on');
reset role;
insert into attendance.faces (user_profile_id, tenant_id, status, samples, photo, agreed_at) values (pg_temp.fid('profile_office'), pg_temp.fid('tenant'), 'approved', jsonb_build_array(pg_temp.face()), decode(pg_temp.photo(), 'base64'), now());
select pg_temp.back('office');
select pg_temp.sign_in('office'); set local role authenticated;
select is(public.attendance_punch('out', 19.0600, 72.8297, 20, null, pg_temp.selfie(100), pg_temp.device('0', null, 4)) ->> 'reason', 'face', 'another face is refused');
reset role;
select ok((select face_check_id is not null from attendance.alerts where kind = 'face_refused'), 'and kept with its selfie');

-- Who sees alerts, check-ins and history.
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok($$ select public.attendance_alerts() $$, '42501', null, 'HR sees no alerts until a Super Admin allows it');
select throws_ok($$ select public.attendance_history(current_date - 1, current_date + 1) $$, '42501', null, 'nor the history');
select throws_ok($$ select public.attendance_punches(current_date, current_date) $$, '42501', null, 'nor everyone''s places');
select ok(jsonb_array_length(public.attendance_punches(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_staff'))) = 2, 'but the places of a person in their team');
select is((public.attendance_punches(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_staff')) -> 1 ->> 'latitude')::numeric, 19.06, 'with the coordinates');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select is((select count(*)::integer from audit_logs where module = 'attendance'), 0, 'an Admin cannot read it from the audit log either');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_alerts() $$, '42501', null, 'staff see no alerts');
select throws_ok(format($$ select public.attendance_punches(pg_temp.today(), pg_temp.today(), %L) $$, pg_temp.fid('profile_office')), '42501', null, 'nor a colleague''s places');
select is(jsonb_array_length(public.attendance_punches(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_staff'))), 2, 'only their own');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select is((public.attendance_alerts() ->> 'open')::integer, 0, 'another company sees none of these alerts');
select is(jsonb_array_length(public.attendance_history(pg_temp.today() - 1, pg_temp.today()) -> 'rows'), 0, 'nor this history');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is((public.attendance_alerts() ->> 'open')::integer, 8, 'the Super Admin sees every open alert');
select is(public.attendance_alerts() -> 'alerts' -> 0 ->> 'severity', 'critical', 'critical ones first');
select ok(length(public.attendance_face_photo(null, (select (x ->> 'check')::uuid from jsonb_array_elements(public.attendance_alerts() -> 'alerts') x where x ->> 'kind' = 'face_refused'))) > 1000, 'with the selfie');
select lives_ok(format($$ select public.attendance_alert_check(%L, 'Spoke to him') $$, (select x ->> 'id' from jsonb_array_elements(public.attendance_alerts() -> 'alerts') x where x ->> 'kind' = 'face_refused')), 'and marks one as checked');
select is((public.attendance_alerts() ->> 'open')::integer, 7, 'which leaves the list');
select is(jsonb_array_length(public.attendance_alerts(false) -> 'alerts'), 8, 'and stays under All');
select ok(jsonb_array_length(public.attendance_punches(pg_temp.today(), pg_temp.today())) >= 5, 'everyone''s check-ins of the day');
select throws_ok($$ select public.attendance_punches(current_date - 40, current_date) $$, '22023', null, 'a week at most for everyone');
reset role;

-- The history: who changed what for whom.
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_person_save(%L, '{"check_mode": "assigned", "must_check_in": true}') $$, pg_temp.fid('profile_staff2')), 'HR changes a person''s rules');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_history(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_staff2')) -> 'rows' -> 0 ->> 'actor', 'CI HR', 'the history names who did it');
select is(public.attendance_history(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_staff2')) -> 'rows' -> 0 ->> 'person', 'CI STAFF2', 'and for whom');
select ok(public.attendance_history(pg_temp.today(), pg_temp.today(), null, pg_temp.fid('profile_owner')) -> 'rows' -> 0 ->> 'action' = 'attendance_alert_checked', 'checking an alert is history too');
select ok(not exists (select 1 from jsonb_array_elements(public.attendance_history(pg_temp.today(), pg_temp.today()) -> 'rows') r where r -> 'new' ? 'samples' or r -> 'new' ? 'photo'), 'no faces in it');
reset role;

-- An approved correction shows the time it replaced.
select pg_temp.sign_in('office'); set local role authenticated;
select lives_ok($$ select public.attendance_request_save(pg_temp.today(), '00:01', null, 'Forgot to check in') $$, 'a person asks for a correction');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_request_decide((public.attendance_requests('review') -> 0 ->> 'id')::uuid, true, null) $$, 'HR approves it');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select ok((select (r -> 'old' ->> 'check_in_at')::timestamptz > (r -> 'new' ->> 'check_in_at')::timestamptz from jsonb_array_elements(public.attendance_history(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_office')) -> 'rows') r where r ->> 'action' = 'attendance_request_approved'), 'the history has the time before and after');
select ok(exists (select 1 from jsonb_array_elements(public.attendance_punches(pg_temp.today(), pg_temp.today(), pg_temp.fid('profile_office'))) p where (p ->> 'replaced')::boolean), 'and the replaced check-in keeps its place');
select ok(not exists (select 1 from jsonb_array_elements(public.attendance_history(pg_temp.today(), pg_temp.today()) -> 'rows') r where r ->> 'action' = 'availability_recorded'), 'a check-in itself is not a change');
reset role;

-- Nothing else before the check-in.
insert into attendance.check_in_lock (tenant_id, is_on) values (pg_temp.fid('tenant'), true); -- starts off since 0621
delete from attendance.alerts where user_profile_id = pg_temp.fid('profile_staff2');
delete from attendance.punches where user_profile_id = pg_temp.fid('profile_staff2');
select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_gate() ->> 'waiting', 'true', 'someone who must check in waits');
select throws_ok($$ select public.assert_module_enabled('checklist_tasks') $$, '42501', 'Check in first. JewelOS opens after your check-in in Attendance.', 'Tasks is refused by the database');
select ok(not public.module_accessible('crm', false), 'so is CRM');
select ok(public.module_accessible('attendance') and public.module_accessible('availability') and public.module_accessible('training'), 'Attendance, Leave and Training Videos stay open');
select lives_ok($$ select public.attendance_home() $$, 'Attendance answers');
reset role;
update public.user_profiles set week_off = array[to_char(pg_temp.today(), 'FMDay')] where id = pg_temp.fid('profile_staff2');
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff2')), 'not on a week off');
update public.user_profiles set week_off = '{}' where id = pg_temp.fid('profile_staff2');
update attendance.locations set is_active = false;
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff2')), 'not without a place to check in');
update attendance.locations set is_active = true;
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, place) values (pg_temp.fid('tenant'), pg_temp.fid('profile_staff2'), pg_temp.today() - 1, 'in', now() - interval '15 hours', 'office');
select ok(attendance.check_in_first(pg_temp.fid('profile_staff2')), 'a check-out forgotten yesterday does not open today');
update attendance.punches set at = now() - interval '9 hours' where user_profile_id = pg_temp.fid('profile_staff2');
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff2')), 'a night shift goes on');
delete from attendance.punches where user_profile_id = pg_temp.fid('profile_staff2');
update attendance.face_settings set mode = 'off';
select pg_temp.sign_in('staff2'); set local role authenticated;
select lives_ok($$ select public.attendance_punch('in', 19.0600, 72.8297, 20, null, null, pg_temp.device('0', null, 2)) $$, 'checks in');
select lives_ok($$ select public.assert_module_enabled('checklist_tasks') $$, 'and Tasks opens');
select throws_ok($$ select public.attendance_lock_save(false) $$, '42501', null, 'staff cannot switch the rule off');
reset role;
delete from attendance.alerts where user_profile_id = pg_temp.fid('profile_staff2');
delete from attendance.punches where user_profile_id = pg_temp.fid('profile_staff2');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_lock_save(false) $$, 'HR can');
reset role;
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff2')), 'then nobody waits');

-- Profile photos.
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.save_profile_photo('not a picture') $$, '22023', null, 'only a small JPEG');
select lives_ok(format($$ select public.save_profile_photo(%L) $$, pg_temp.photo()), 'a person saves their own photo');
reset role;
select pg_temp.sign_in('staff2'); set local role authenticated;
select ok(public.profile_photos(array[pg_temp.fid('profile_staff')]) ? pg_temp.fid('profile_staff')::text, 'colleagues see it');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select is(public.profile_photos(array[pg_temp.fid('profile_staff')]), '{}'::jsonb, 'another company does not');
reset role;

select * from finish();
rollback;
