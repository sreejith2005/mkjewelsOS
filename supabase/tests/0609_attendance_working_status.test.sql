begin;
select plan(24);
set search_path = public, extensions;

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('WS test', 'ws-test') returning id into t;
  insert into tenants(name, slug) values ('WS other', 'ws-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'WS01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'WS02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'WSD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'WS01'),
      ('staff', 'staff', 'active', true, 'WS01'),
      ('staff2', 'staff', 'active', true, 'WS01'),
      ('office', 'staff', 'active', true, 'WS01'),
      ('visitor', 'staff', 'active', true, 'WS01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-ws@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'WSO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'WSD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EWS-' || p.name, p.name || '-ws@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'WS02' then b2 else b end, d, 'CI ' || p.name, 'EWS-' || p.name, p.name || '-ws@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

grant execute on all functions in schema pg_temp to authenticated;
create function pg_temp.avail(p_who text) returns text language sql as $$
  select status::text || ':' || source from public.user_availability where user_profile_id = pg_temp.fid('profile_' || p_who) and date = attendance.today() $$;

-- Setup: one store, everyone in it checks in there.
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Bandra store', 'branch_id', %L, 'latitude', 19.0596, 'longitude', 72.8295, 'radius_m', 150)) $$, pg_temp.fid('branch')), 'HR adds the store');
select ok(public.attendance_people_enrol(pg_temp.fid('branch')) >= 5, 'everyone in the store checks in');
reset role;
update attendance.people set must_check_in = true where user_profile_id in (select id from fx where label like 'profile_%');

-- The status precedence on a verified check-in (owner 2026-12-23: the check-in wins, except approved leave).
insert into public.user_availability(tenant_id, user_profile_id, date, status, reason, source)
values (pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), attendance.today(), 'absent', 'Marked absent by the manager', 'manual');
with leave as (
  insert into public.leave_requests(tenant_id, applicant_id, branch_id, leave_type, duration, reason, leave_start, leave_end, work_start_date, work_start_in, inform_status, total_leave_count, tl_approval_path, status, reference_code)
  values (pg_temp.fid('tenant'), pg_temp.fid('profile_staff2'), pg_temp.fid('branch'), 'Casual', 'FULL DAY', 'Family function', attendance.today(), attendance.today(), attendance.today() + 1, '1ST HALF', 'Inform Adv', 1, 'Direct', 'approved', 'LV-WS-1')
  returning id)
insert into public.user_availability(tenant_id, user_profile_id, date, status, reason, source)
select pg_temp.fid('tenant'), pg_temp.fid('profile_staff2'), attendance.today(), 'absent', 'Approved leave ' || id::text, 'manual' from leave;

select pg_temp.sign_in('visitor'); set local role authenticated;
select throws_ok($$ select public.attendance_punch('in', 19.1197, 72.8468, 20) $$, null, null, 'a check-in away from the store without a note is refused');
reset role;
select is(pg_temp.avail('visitor'), null, 'a refused check-in records no presence');

select pg_temp.sign_in('office'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'kind', 'in', 'checks in with no status recorded yet');
reset role;
select is(pg_temp.avail('office'), 'present:attendance', 'no status before: the check-in records Present');

select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'kind', 'in', 'checks in while marked absent by the manager');
reset role;
select is(pg_temp.avail('staff'), 'present:attendance', 'the check-in wins over a manual absence');
select ok(exists (select 1 from public.audit_logs where action = 'availability_recorded' and old_value ->> 'reason' = 'Marked absent by the manager'
  and new_value ->> 'status' = 'present'), 'the manager''s entry is kept in the audit log');

select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'kind', 'in', 'checks in on a day of approved leave');
reset role;
select is(pg_temp.avail('staff2'), 'absent:manual', 'approved leave stands');
select is((select count(*) from attendance.punches where user_profile_id = pg_temp.fid('profile_staff2')), 1::bigint, 'the check-in itself is kept');

-- Check out, then in again: in now, and checking out never takes the presence away.
select pg_temp.back('staff'); select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('out', 19.0600, 72.8297, 20) ->> 'kind', 'out', 'checks out for lunch');
reset role;
select is(pg_temp.avail('staff'), 'present:attendance', 'checking out keeps the day Present');
update attendance.punches set at = at - interval '1 hour' where user_profile_id = pg_temp.fid('profile_staff');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'kind', 'in', 'checks in again after lunch');
reset role;
select is((select is_in from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_staff')], attendance.today(), attendance.today())), true,
  'in now after an earlier check-out');
select is((select status from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_staff')], attendance.today(), attendance.today())), 'working',
  'today shows Working while in');
select is((select count(*) from public.user_availability where user_profile_id = pg_temp.fid('profile_staff') and date = attendance.today()), 1::bigint,
  'one status row for the day, however many check-ins');

-- The no-show job leaves people who checked in alone and never writes twice.
insert into attendance.settings(tenant_id, auto_absent, absent_after, started_on) values (pg_temp.fid('tenant'), true, '00:00', attendance.today() - 1)
  on conflict (tenant_id) do update set auto_absent = true, absent_after = '00:00', started_on = attendance.today() - 1;
update attendance.people set since = attendance.today() - 1 where tenant_id = pg_temp.fid('tenant');
select ok(attendance.mark_no_shows() >= 1, 'the no-show job marks who has not checked in');
select is(pg_temp.avail('visitor'), 'absent:attendance', 'no check-in: automatic absence');
select is(pg_temp.avail('office'), 'present:attendance', 'checked in: left alone');
select is(attendance.mark_no_shows(), 0, 'running again writes nothing');

-- Presence for the Working status board: own row for staff, the store for HR, times only.
select pg_temp.sign_in('staff'); set local role authenticated;
select is(jsonb_array_length(public.attendance_presence()), 1, 'staff see only themselves');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select ok(jsonb_array_length(public.attendance_presence()) >= 5
  and (select (e ->> 'open')::boolean from jsonb_array_elements(public.attendance_presence()) e where e ->> 'id' = pg_temp.fid('profile_staff')::text)
  and not exists (select 1 from jsonb_array_elements(public.attendance_presence()) e where e ? 'latitude' or e ? 'place'),
  'HR see the store, who is in now, and no places');
reset role;

select * from finish();
rollback;
