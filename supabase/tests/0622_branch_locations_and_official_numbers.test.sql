-- 0622: check-in places follow the branch, nobody is set up by hand; contact details and official numbers in Users.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(47);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('NT test', 'nt-test') returning id into t;
  insert into tenants(name, slug) values ('NT other', 'nt-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'NT01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'NT02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'NTD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'NT01'),
      ('owner', 'super_admin', 'active', true, 'NT01'),
      ('admin', 'admin', 'active', true, 'NT01'),
      ('staff', 'staff', 'active', true, 'NT01'),
      ('staff2', 'staff', 'active', true, 'NT01'),
      ('office', 'staff', 'active', true, 'NT01'),
      ('visitor', 'staff', 'active', true, 'NT01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-nt@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'NTO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'NTD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ENT-' || p.name, p.name || '-nt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'NT02' then b2 else b end, d, 'CI ' || p.name, 'ENT-' || p.name, p.name || '-nt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.status(p_who text, p_day date) returns text language sql as $$
  select status from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_' || p_who)], p_day, p_day) $$;
with m as (insert into public.dropdown_masters (tenant_id, master_type, value, label) values (pg_temp.fid('tenant'), 'designation', 'process_0622', 'Process Coordinator') returning id)
insert into fx select 'process', id from m;

update public.user_profiles set created_at = now() - interval '20 days';
insert into attendance.settings (tenant_id, started_on, auto_absent, absent_after) values (pg_temp.fid('tenant'), pg_temp.today() - 10, true, '00:00');
insert into attendance.locations (tenant_id, name, latitude, longitude, radius_m, branch_id) values (pg_temp.fid('tenant'), 'Main store', 19.0592, 72.8330, 100, pg_temp.fid('branch'));
create function pg_temp.person(p_who text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.attendance_people()) x where x ->> 'id' = pg_temp.fid('profile_' || p_who)::text $$;

-- Places come from the branch in Users.
select pg_temp.sign_in('hr'); set local role authenticated;
select is(pg_temp.person('staff') -> 'places', '["Main store"]'::jsonb, 'a person nobody set up checks in at their branch');
select is(pg_temp.person('staff') ->> 'expected', 'false', 'and is not expected while Check in first is off');
select is((select x ->> 'people' from jsonb_array_elements(public.attendance_setup() -> 'locations') x), '7', 'the location counts everyone of the branch');
reset role;
select is(pg_temp.status('staff', pg_temp.today()), 'no_record', 'no absence while it is off');
select is(attendance.mark_no_shows(), 0, 'and the automatic absence passes everyone by');
update public.user_profiles set branch_id = pg_temp.fid('branch2') where id = pg_temp.fid('profile_visitor');
select pg_temp.sign_in('hr'); set local role authenticated;
select is(pg_temp.person('visitor') -> 'places', '[]'::jsonb, 'moved to another branch in Users, their place moves too');

-- Switched on.
select lives_ok($$ select public.attendance_lock_save(true) $$, 'HR switches Check in first on');
select is(pg_temp.person('staff') ->> 'expected', 'true', 'now they have to check in');
select is(pg_temp.person('visitor') ->> 'expected', 'false', 'but not someone whose branch has no location');
reset role;
select is(pg_temp.status('staff', pg_temp.today()), 'absent', 'not in by the cut-off counts as absent');
select is(pg_temp.status('staff', pg_temp.today() - 1), 'no_record', 'days before the switch do not');
select is(pg_temp.status('owner', pg_temp.today()), 'no_record', 'nor a Super Admin nobody set up');
select ok(attendance.mark_no_shows() > 0, 'the automatic absence runs');
select ok(exists (select 1 from public.user_availability where user_profile_id = pg_temp.fid('profile_staff') and status = 'absent'), 'the automatic absence includes them');
select ok(not exists (select 1 from public.user_availability where user_profile_id = pg_temp.fid('profile_visitor')), 'and leaves out who has nowhere to check in');
insert into attendance.people (user_profile_id, tenant_id, must_check_in) values (pg_temp.fid('profile_office'), pg_temp.fid('tenant'), false);
select ok(not attendance.expected(pg_temp.fid('profile_office'), pg_temp.today()), 'a person''s own setting wins');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_lock_save(false) $$, 'switched off again');
reset role;
select is(pg_temp.status('staff2', pg_temp.today()), 'no_record', 'nobody is expected any more');

-- Contact details.
select pg_temp.sign_in('owner'); set local role authenticated;
select is((public.update_user_profile_with_audit(pg_temp.fid('profile_staff'), '{"official_email": " Asha@MKJewels.in ", "personal_email": "asha@example.in", "official_mobile": "98200 11111"}')).official_email, 'asha@mkjewels.in', 'the official email is kept in small letters');
select throws_ok(format($$ select public.update_user_profile_with_audit(%L, '{"official_email": "not an email"}') $$, pg_temp.fid('profile_staff')), '22023', 'Enter a valid email address or leave it empty', 'a wrong email is refused');
select throws_ok(format($$ select public.update_user_profile_with_audit(%L, '{"official_mobile": "abc"}') $$, pg_temp.fid('profile_staff')), '22023', 'Official mobile format is invalid', 'and a wrong number');
select ok((public.update_user_profile_with_audit(pg_temp.fid('profile_staff'), '{"official_email": ""}')).official_email is null, 'it can be emptied');
select throws_ok(format($$ select public.update_user_profile_with_audit(%L, '{"username": "x"}') $$, pg_temp.fid('profile_staff')), '22023', null, 'the login name is not changed here');

-- Official numbers.
create function pg_temp.num(p jsonb) returns uuid language sql as $$ select public.official_number_save(p) $$;
select lives_ok(format($$ select public.official_number_save(jsonb_build_object('phone', '98200 22222', 'belongs_to', 'person', 'user_id', %L)) $$, pg_temp.fid('profile_staff')), 'a second official number for a person');
select throws_ok(format($$ select public.official_number_save(jsonb_build_object('phone', '+91 9820011111', 'belongs_to', 'person', 'user_id', %L)) $$, pg_temp.fid('profile_staff')), '23505', 'This is already their official mobile', 'not the one they already have');
select throws_ok($$ select public.official_number_save('{"phone": "+91 98200-22222", "belongs_to": "team", "label": "Accounts"}') $$, '23505', 'This number is already in the list', 'a number is listed once, however it is written');
select throws_ok($$ select public.official_number_save('{"phone": "12", "belongs_to": "team", "label": "Accounts"}') $$, '22023', null, 'a wrong number is refused');
select throws_ok($$ select public.official_number_save('{"phone": "9820033333", "belongs_to": "team"}') $$, '22023', null, 'a team needs a name');
select lives_ok($$ select public.official_number_save('{"phone": "9820033333", "belongs_to": "team", "label": "Accounts team"}') $$, 'a number for a team');
select lives_ok(format($$ select public.official_number_save(jsonb_build_object('phone', '9820044444', 'belongs_to', 'designation', 'designation_id', %L, 'moves', true, 'users', jsonb_build_array(%L::text, %L::text))) $$, pg_temp.fid('process'), pg_temp.fid('profile_staff'), pg_temp.fid('profile_office')), 'a designation''s phone with two people');
create function pg_temp.one(p_phone text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.official_numbers_list()) x where x ->> 'phone' = p_phone $$;
select is(jsonb_array_length(public.official_numbers_list()), 3, 'the list has all three');
select is(pg_temp.one('9820044444') ->> 'name', 'Process Coordinator', 'named after what it belongs to');
select is(jsonb_array_length(pg_temp.one('9820044444') -> 'users'), 2, 'with both people');
select lives_ok(format($$ select public.official_number_save(jsonb_build_object('id', %L, 'phone', '9820044444', 'belongs_to', 'designation', 'designation_id', %L, 'moves', true, 'users', jsonb_build_array(%L::text))) $$, pg_temp.one('9820044444') ->> 'id', pg_temp.fid('process'), pg_temp.fid('profile_staff2')), 'handed over to someone else');
select is(pg_temp.one('9820044444') #>> '{users,0,id}', pg_temp.fid('profile_staff2')::text, 'who has it now');
select is(jsonb_array_length(pg_temp.one('9820044444') -> 'before'), 2, 'and who had it before');
select throws_ok(format($$ select public.official_number_save(jsonb_build_object('phone', '9820055555', 'belongs_to', 'person', 'user_id', %L)) $$, pg_temp.fid('profile_owner_other')), '22023', null, 'not for another company');
reset role;
select ok((select count(*) from audit_logs where tenant_id = pg_temp.fid('tenant') and action like 'official_number%') = 4, 'every change is in the audit log');

select pg_temp.sign_in('owner_other'); set local role authenticated;
select is(public.official_numbers_list(), '[]'::jsonb, 'another company sees none');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select public.official_number_save('{"phone": "9820066666", "belongs_to": "team", "label": "Mine"}') $$, '42501', null, 'staff cannot add one');
select throws_ok($$ select public.official_numbers_list() $$, '42501', null, 'nor read the list without Users');
reset role;
select ok(not has_function_privilege('anon', 'public.official_numbers_list()', 'EXECUTE') and not has_table_privilege('authenticated', 'public.official_numbers', 'SELECT') and not has_table_privilege('authenticated', 'public.official_number_users', 'SELECT'), 'signed-out callers and the tables are closed');

-- A person leaves: their phone stays with the company.
update public.user_profiles set account_status = 'left', working_status = 'resigned' where id in (pg_temp.fid('profile_staff'), pg_temp.fid('profile_staff2'));
select pg_temp.sign_in('owner'); set local role authenticated;
select is(pg_temp.one('98200 22222') ->> 'name', 'Not assigned', 'a leaver''s extra number is free again');
select is(pg_temp.one('9820044444') -> 'users', '[]'::jsonb, 'and they no longer have the shared one');
select lives_ok(format($$ select public.official_number_remove(%L) $$, pg_temp.one('9820033333') ->> 'id'), 'a number is removed');
select is(jsonb_array_length(public.official_numbers_list()), 2, 'and gone from the list');
select lives_ok($$ select public.official_number_save('{"phone": "9820033333", "belongs_to": "team", "label": "Accounts team"}') $$, 'it can be added again');
reset role;

select * from finish();
rollback;
