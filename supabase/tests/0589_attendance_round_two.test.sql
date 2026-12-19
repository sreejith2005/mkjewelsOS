-- 0589: Attendance round two: start date, several stores per person, approvers by store and department, tour / on duty (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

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

select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Bandra store', 'branch_id', %L, 'latitude', 19.0596, 'longitude', 72.8295, 'radius_m', 150)) $$, pg_temp.fid('branch')), 'Bandra location');
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Andheri store', 'branch_id', %L, 'latitude', 19.1197, 'longitude', 72.8468, 'radius_m', 150)) $$, pg_temp.fid('branch2')), 'Andheri location');
select ok(public.attendance_people_enrol(pg_temp.fid('branch')) >= 5, 'store enrolled');
select lives_ok(format($$ select public.attendance_person_save(%L, jsonb_build_object('must_check_in', true, 'branch_ids', jsonb_build_array(%L, %L))) $$, pg_temp.fid('profile_staff'), pg_temp.fid('branch'), pg_temp.fid('branch2')), 'a person can work in two stores');
reset role;

-- Start date: nothing before it is absent.
update user_profiles set created_at = now() - interval '1 year' where id = pg_temp.fid('profile_staff2');
select is((select status from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_staff2')], current_date - 1, current_date - 1)), 'before_start', 'days before attendance started are not absent');

select pg_temp.sign_in('staff');
set local role authenticated;
select is(public.attendance_punch('in', 19.1199, 72.8467, 20) ->> 'place', 'office', 'checks in at the second store as their own location');
select throws_ok(format($$ select public.attendance_approver_save(%L) $$, pg_temp.fid('profile_office')), '42501', null, 'staff cannot set approvers');
reset role;

-- An approver for the other store only does not cover Bandra staff.
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_approver_save(%L, %L, null) $$, pg_temp.fid('profile_office'), pg_temp.fid('branch2')), 'HR names an approver for Andheri');
reset role;
select pg_temp.sign_in('staff2');
set local role authenticated;
select lives_ok($$ select public.attendance_request_save(current_date, '10:00', null, 'Phone was off') $$, 'Bandra staff asks for a correction');
select lives_ok($$ select public.attendance_on_duty_save(current_date, current_date + 1, 'Zaveri Bazaar', 'Gold pickup') $$, 'and applies for on duty');
select throws_ok($$ select public.attendance_on_duty_save(current_date + 1, current_date + 2, 'Zaveri Bazaar', 'Again') $$, '23505', null, 'overlapping on duty is refused');
reset role;
insert into fx select 'correction', id from attendance.requests where user_profile_id = pg_temp.fid('profile_staff2') and kind = 'correction';
insert into fx select 'on_duty', id from attendance.requests where user_profile_id = pg_temp.fid('profile_staff2') and kind = 'on_duty';

select pg_temp.sign_in('office');
set local role authenticated;
select is(jsonb_array_length(public.attendance_requests('review', 'pending')), 0, 'the Andheri approver sees no Bandra request');
select throws_ok(format($$ select public.attendance_request_decide(%L, true) $$, pg_temp.fid('correction')), '42501', null, 'and cannot decide it');
reset role;

-- A department rule covers them.
select pg_temp.sign_in('hr');
set local role authenticated;
select lives_ok(format($$ select public.attendance_approver_save(%L, %L, (select department_id from user_profiles where id = %L)) $$, pg_temp.fid('profile_office'), pg_temp.fid('branch'), pg_temp.fid('profile_staff2')), 'HR names them approver for the Bandra department');
reset role;
select pg_temp.sign_in('office');
set local role authenticated;
select is(jsonb_array_length(public.attendance_requests('review', 'pending')), 2, 'now they see both requests');
select ok((public.attendance_home() -> 'can' ->> 'review')::boolean, 'and have reviewing in Attendance');
select ok(jsonb_array_length(public.attendance_register(current_date, current_date) -> 'people') >= 1, 'and the register of the people they cover');
select lives_ok(format($$ select public.attendance_request_decide(%L, true, 'OK') $$, pg_temp.fid('on_duty')), 'they approve the on duty');
reset role;
select is((select status from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_staff2')], current_date + 1, current_date + 1)), 'upcoming', 'future days stay open');
select is((select place from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_staff2')], current_date, current_date)), 'tour', 'today is on duty');

select pg_temp.sign_in('owner_other');
set local role authenticated;
select throws_ok(format($$ select public.attendance_approver_remove(%L) $$, (select id from fx where label = 'on_duty')), 'P0002', null, 'another company cannot touch approvers');
reset role;
select is((select count(*)::int from audit_logs where module = 'attendance' and action in ('attendance_approver_added', 'attendance_on_duty_requested')), 3, 'approvers and on duty are audited');

select * from finish();
rollback;
