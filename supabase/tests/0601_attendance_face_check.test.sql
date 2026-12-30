-- 0601: Attendance face check: switching on, registering, comparing on the server, refusing, reviewing, who may see a
-- photo, deleting old photos (synthetic numbers and a synthetic picture only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('FC test', 'fc-test') returning id into t;
  insert into tenants(name, slug) values ('FC other', 'fc-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'FC01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'FC02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'FCD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'FC01'),
      ('staff', 'staff', 'active', true, 'FC01'),
      ('staff2', 'staff', 'active', true, 'FC01'),
      ('office', 'staff', 'active', true, 'FC01'),
      ('visitor', 'staff', 'active', true, 'FC01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-fc@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'FCO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'FCD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EFC-' || p.name, p.name || '-fc@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'FC02' then b2 else b end, d, 'CI ' || p.name, 'EFC-' || p.name, p.name || '-fc@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

-- Grants.
select ok(not has_function_privilege('anon', 'public.attendance_punch(text,numeric,numeric,numeric,text,jsonb,jsonb)', 'EXECUTE'), 'signed-out callers cannot check in');
select ok(not has_function_privilege('authenticated', 'attendance.record_punch(text,numeric,numeric,numeric,text)', 'EXECUTE'), 'the check-in without the face is not callable from the app');
select ok(not has_function_privilege('anon', 'public.attendance_face_photo(uuid,uuid)', 'EXECUTE'), 'signed-out callers cannot read a photo');
select ok(not has_table_privilege('authenticated', 'attendance.faces', 'SELECT') and not has_table_privilege('authenticated', 'attendance.face_checks', 'SELECT'), 'the tables are not readable from the app');

-- Off: nothing changes.
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_location_save(jsonb_build_object('name', 'Bandra store', 'branch_id', %L, 'latitude', 19.0596, 'longitude', 72.8295, 'radius_m', 150)) $$, pg_temp.fid('branch')), 'HR adds a location');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_face_state() ->> 'mode', 'off', 'the face check starts switched off');
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'place', 'office', 'off: checks in without a selfie');
select throws_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, true) $$, jsonb_build_array(pg_temp.face()), pg_temp.photo()), '22023', null, 'off: nobody registers a face');
select throws_ok($$ select public.attendance_face_mode_save('off') $$, '42501', null, 'staff cannot change the rule');
reset role; select pg_temp.back('staff');

-- Must match.
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok($$ select public.attendance_face_mode_save('sometimes') $$, '22023', null, 'only the three choices');
select lives_ok($$ select public.attendance_face_mode_save('require') $$, 'HR switches the face check on');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_punch('out', 19.0600, 72.8297, 20) $$, '22023', 'Register your face first', 'an old app cannot skip the face check');
select throws_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, false) $$, jsonb_build_array(pg_temp.face()), pg_temp.photo()), '22023', null, 'registering needs agreement');
select throws_ok(format($$ select public.attendance_face_register('[[1,2]]'::jsonb, %L, true) $$, pg_temp.photo()), '22023', null, 'a malformed face is refused');
select throws_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, true) $$, jsonb_build_array(pg_temp.face(), pg_temp.face(100)), pg_temp.photo()), '22023', null, 'the photos of one registration must be one person');
select throws_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, true) $$, jsonb_build_array(pg_temp.face()), repeat('QUJD', 500)), '22023', null, 'only a JPEG');
select lives_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, true) $$, jsonb_build_array(pg_temp.face(), pg_temp.face(4)), pg_temp.photo()), 'registers their own face');
select throws_ok(format($$ select public.attendance_face_register(%L::jsonb, %L, true) $$, jsonb_build_array(pg_temp.face(100)), pg_temp.photo()), '22023', null, 'and cannot replace it themselves');
select throws_ok($$ select public.attendance_punch('out', 19.0600, 72.8297, 20) $$, '22023', null, 'no selfie, no check-out');
select is(public.attendance_punch('out', 19.0600, 72.8297, 20, null, pg_temp.selfie(100)) ->> 'refused', 'true', 'another face is refused');
reset role;
select is((select kind from attendance.punches where user_profile_id = pg_temp.fid('profile_staff') order by at desc limit 1), 'in', 'and nothing is recorded as a check-out');
select is((select count(*)::integer from attendance.face_checks where result = 'refused' and punch_id is null and photo is not null), 1, 'the refused try is kept for the reviewer');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('out', 19.0600, 72.8297, 20, null, pg_temp.selfie(9)) ->> 'face', 'waiting', 'their own face: accepted, waiting for approval');
select throws_ok(format($$ select public.attendance_face_decide(%L, 'approve') $$, pg_temp.fid('profile_staff')), '42501', null, 'nobody approves their own face');
select throws_ok(format($$ select public.attendance_face_photo(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'the registered photo is for reviewers only (0620)');
reset role;

-- Who may look and decide.
select pg_temp.sign_in('staff2'); set local role authenticated;
select throws_ok(format($$ select public.attendance_face_photo(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'a colleague cannot see the photo');
select throws_ok(format($$ select public.attendance_face_review(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'nor the checks');
select is(jsonb_array_length(public.attendance_face_review() -> 'waiting'), 0, 'and has nothing to review');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select throws_ok(format($$ select public.attendance_face_photo(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'another company cannot see the photo');
select throws_ok(format($$ select public.attendance_face_decide(%L, 'approve') $$, pg_temp.fid('profile_staff')), '42501', null, 'nor decide');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select is((public.attendance_face_state() ->> 'to_review')::integer, 1, 'HR sees one new face; the refused try is an alert (0620)');
select ok(length(public.attendance_face_photo(pg_temp.fid('profile_staff'))) > 1000, 'and may see its photo');
select lives_ok(format($$ select public.attendance_face_decide(%L, 'approve') $$, pg_temp.fid('profile_staff')), 'HR approves the face');
select lives_ok(format($$ select public.attendance_face_check_seen(%L) $$, public.attendance_face_review(pg_temp.fid('profile_staff')) -> 'checks' -> 1 ->> 'id'), 'and marks the refused try as seen');
select is((public.attendance_face_state() ->> 'to_review')::integer, 0, 'nothing is left to review');
reset role; select pg_temp.back('staff');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20, null, pg_temp.selfie(4)) ->> 'face', 'matched', 'an approved face matches');
reset role; select pg_temp.back('staff');

-- Keep and flag; excuse; renew.
select pg_temp.sign_in('hr'); set local role authenticated;
select public.attendance_face_mode_save('record');
select public.attendance_face_decide(pg_temp.fid('profile_staff2'), 'excuse');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_punch('out', 19.0600, 72.8297, 20, null, pg_temp.selfie(100)) ->> 'face', 'not_matched', 'keep and flag: accepted and shown to the reviewer');
reset role;
select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_punch('in', 19.0600, 72.8297, 20) ->> 'place', 'office', 'an excused person needs no selfie');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_face_decide(%L, 'renew') $$, pg_temp.fid('profile_staff')), 'HR asks for a new registration');
reset role;
select is((select count(*)::integer from attendance.faces where user_profile_id = pg_temp.fid('profile_staff')), 0, 'which deletes the old face');

-- Old photos go.
update attendance.face_checks set at = at - interval '31 days';
select ok(attendance.clear_old_faces() >= 1, 'the nightly job finds old selfies');
select ok(not exists (select 1 from attendance.face_checks where photo is not null), 'and deletes them after 30 days');
select ok((select count(*) from audit_logs where module = 'attendance' and action like 'attendance_face%') >= 6, 'every decision is audited');

select * from finish();
rollback;
