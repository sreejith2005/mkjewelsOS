-- 0621: Check in first starts off and covers everyone but the skip list; people and designations left out of check-in.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('SK test', 'sk-test') returning id into t;
  insert into tenants(name, slug) values ('SK other', 'sk-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'SK01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'SK02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'SKD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'SK01'),
      ('owner', 'super_admin', 'active', true, 'SK01'),
      ('admin', 'admin', 'active', true, 'SK01'),
      ('staff', 'staff', 'active', true, 'SK01'),
      ('staff2', 'staff', 'active', true, 'SK01'),
      ('office', 'staff', 'active', true, 'SK01'),
      ('visitor', 'staff', 'active', true, 'SK01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-sk@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'SKO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'SKD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'ESK-' || p.name, p.name || '-sk@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'SK02' then b2 else b end, d, 'CI ' || p.name, 'ESK-' || p.name, p.name || '-sk@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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
with m as (insert into public.dropdown_masters (tenant_id, master_type, value, label) values (pg_temp.fid('tenant'), 'designation', 'director_0621', 'Director') returning id)
insert into fx select 'director', id from m;

select ok(not has_function_privilege('anon', 'public.attendance_skip_save(uuid,uuid)', 'EXECUTE') and not has_table_privilege('authenticated', 'attendance.check_in_skips', 'SELECT'), 'signed-out callers and the table are closed');
insert into attendance.locations (tenant_id, name, latitude, longitude, radius_m, branch_id) values (pg_temp.fid('tenant'), 'Bandra store', 19.0596, 72.8295, 150, pg_temp.fid('branch'));

-- The switch.
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_gate() ->> 'on', 'false', 'the switch starts off');
select lives_ok($$ select public.assert_module_enabled('checklist_tasks') $$, 'and nobody waits');
select throws_ok($$ select public.attendance_check_in_rule() $$, '42501', null, 'staff do not see the rule');
select throws_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'nor take themselves out');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select public.attendance_lock_save(true) $$, 'HR switches it on');
select is(public.attendance_check_in_rule() ->> 'on', 'true', 'it shows as on');
select is((public.attendance_check_in_rule() ->> 'covers')::integer, 7, 'for everyone with a place to check in, set up or not');
reset role;
select ok(attendance.check_in_first(pg_temp.fid('profile_staff')), 'staff wait');
select ok(not attendance.check_in_first(pg_temp.fid('profile_owner_other')), 'another company does not');
insert into attendance.people (user_profile_id, tenant_id, must_check_in) values (pg_temp.fid('profile_office'), pg_temp.fid('tenant'), false);
select ok(not attendance.check_in_first(pg_temp.fid('profile_office')), 'nor someone marked as not having to check in');

-- Leaving a person out.
update public.user_profiles set created_at = now() - interval '20 days' where id = pg_temp.fid('profile_staff');
insert into attendance.people (user_profile_id, tenant_id, must_check_in, since) values (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), true, pg_temp.today() - 10);
insert into attendance.settings (tenant_id, started_on, auto_absent, absent_after) values (pg_temp.fid('tenant'), pg_temp.today() - 10, true, '00:00') on conflict (tenant_id) do update set started_on = excluded.started_on, auto_absent = true, absent_after = '00:00';
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_hr')), '42501', null, 'HR cannot leave themselves out');
select throws_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_owner_other')), '42501', null, 'nor someone of another company');
select throws_ok($$ select public.attendance_skip_save() $$, '22023', null, 'one of the two is needed');
select lives_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_staff')), 'HR leaves a person out');
select throws_ok(format($$ select public.attendance_skip_save(%L) $$, pg_temp.fid('profile_staff')), '23505', null, 'once');
reset role;
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff')), 'everything is open to them');
select is(pg_temp.status('staff', pg_temp.today()), 'no_record', 'today is not an absence');
select is(pg_temp.status('staff', pg_temp.today() - 1), 'absent', 'yesterday stays as it was');
select lives_ok($$ select attendance.mark_no_shows() $$, 'the automatic absence runs');
select ok(not exists (select 1 from public.user_availability where user_profile_id = pg_temp.fid('profile_staff') and status = 'absent'), 'and passes them by');
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, place) values (pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), pg_temp.today() - 1, 'in', now() - interval '16 hours', 'office');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'check_in', 'false', 'they see no check-in, also after a check-out forgotten yesterday');
select is(public.attendance_home() -> 'rule' ->> 'skipped', 'true', 'because they are left out');
select throws_ok($$ select public.attendance_punch('in', 19.0600, 72.8297, 20) $$, '22023', 'You do not need to check in', 'nor can they check in');
select is(public.attendance_presence() -> 0 ->> 'tracked', 'false', 'the working status does not wait for them');
reset role;

-- A whole designation.
update public.user_profiles set designation_id = pg_temp.fid('director') where id in (pg_temp.fid('profile_staff2'), pg_temp.fid('profile_admin'));
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_skip_save(null, %L) $$, pg_temp.fid('director')), 'HR leaves a designation out');
select is((select s ->> 'people' from jsonb_array_elements(public.attendance_check_in_rule() -> 'skips') s where s ->> 'kind' = 'designation'), '2', 'with how many people it is');
reset role;
select ok(not attendance.check_in_first(pg_temp.fid('profile_staff2')) and not attendance.check_in_first(pg_temp.fid('profile_admin')), 'everyone with it is left out');
select ok(attendance.check_in_first(pg_temp.fid('profile_visitor')), 'the others still wait');

-- Added while checked in: they can still check out.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, place) values (pg_temp.fid('tenant'), pg_temp.fid('profile_staff2'), pg_temp.today(), 'in', now() - interval '1 hour', 'office');
select pg_temp.sign_in('staff2'); set local role authenticated;
select is(public.attendance_punch('out', 19.0600, 72.8297, 20) ->> 'kind', 'out', 'someone still checked in checks out');
reset role;

-- Taking them off the list again.
update attendance.check_in_skips set from_day = pg_temp.today() - 3 where user_profile_id = pg_temp.fid('profile_staff');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_skip_remove(%L) $$, (select s ->> 'id' from jsonb_array_elements(public.attendance_check_in_rule() -> 'skips') s where s ->> 'kind' = 'person')), 'HR takes a person off the list');
reset role;
select ok(attendance.check_in_first(pg_temp.fid('profile_staff')), 'they check in again from today');
select is(pg_temp.status('staff', pg_temp.today() - 2), 'no_record', 'the days they were left out stay so');
select ok((select count(*) from audit_logs where action in ('attendance_skip_added', 'attendance_skip_removed') and tenant_id = pg_temp.fid('tenant')) = 3, 'every change is in the history');

select * from finish();
rollback;
