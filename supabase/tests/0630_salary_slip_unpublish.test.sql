-- 0630: published salary slips are taken back (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('PT test', 'pt-test') returning id into t;
  insert into tenants(name, slug) values ('PT other', 'pt-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'PT01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'PT02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'PTD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'PT01'),
      ('owner', 'super_admin', 'active', true, 'PT01'),
      ('admin', 'admin', 'active', true, 'PT01'),
      ('staff', 'staff', 'active', true, 'PT01'),
      ('staff2', 'staff', 'active', true, 'PT01'),
      ('office', 'staff', 'active', true, 'PT01'),
      ('visitor', 'staff', 'active', true, 'PT01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-pt@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'PTO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'PTD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EPT-' || p.name, p.name || '-pt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'PT02' then b2 else b end, d, 'CI ' || p.name, 'EPT-' || p.name, p.name || '-pt@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.status(p_who text, p_day date) returns text language sql as $$
  select status from attendance.day_rows(pg_temp.fid('tenant'), array[pg_temp.fid('profile_' || p_who)], p_day, p_day) $$;
with m as (insert into public.dropdown_masters (tenant_id, master_type, value, label) values (pg_temp.fid('tenant'), 'designation', 'director_0624', 'Director') returning id)
insert into fx select 'director', id from m;

update public.user_profiles set created_at = '2026-01-01' where tenant_id = pg_temp.fid('tenant');
insert into attendance.settings (tenant_id, started_on, full_day_minutes, month_days) values (pg_temp.fid('tenant'), '2026-12-01', 480, 'fixed_30');
-- Only recorded days are paid (0675): everyone works 10:00 to 18:00 on every day until the end of August.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place)
select u.tenant_id, u.id, d::date, k.kind, (d::date + k.at) at time zone 'Asia/Kolkata', 'device', 'field'
  from public.user_profiles u, generate_series('2026-01-01'::date, '2026-08-31', '1 day') d, (values ('in', time '10:00'), ('out', time '18:00')) k(kind, at) where u.tenant_id = pg_temp.fid('tenant');
create function pg_temp.sheet(p_who text, p_month date) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.attendance_salary(p_month)) x where x ->> 'user_id' = pg_temp.fid('profile_' || p_who)::text $$;
create function pg_temp.pay(p_who text, p jsonb) returns integer language sql as $$ select public.salary_pay_save(jsonb_build_array(p || jsonb_build_object('user_id', pg_temp.fid('profile_' || p_who)))) $$;

create function pg_temp.take_back(p_who text) returns integer language sql as $$ select public.attendance_salary_unpublish('2026-08-01', array[pg_temp.fid('profile_' || p_who)]) $$;

select pg_temp.sign_in('owner'); set local role authenticated;
select is(pg_temp.pay('staff', '{"gross": 40000}') + pg_temp.pay('staff2', '{"gross": 30000}') + pg_temp.pay('office', '{"gross": 20000}'), 3, 'three salaries');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'can_change', false)) $$, pg_temp.fid('profile_hr')), 'HR only sees');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'can_change', true)) $$, pg_temp.fid('profile_office')), 'someone changes salaries');
select is(public.attendance_salary_publish('2026-08-01', array[pg_temp.fid('profile_staff'), pg_temp.fid('profile_staff2'), pg_temp.fid('profile_office')]), 3, 'three slips are published');
reset role;

-- Who may not.
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok($$ select pg_temp.take_back('staff') $$, '42501', null, 'an employee takes back no slip');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok($$ select pg_temp.take_back('staff') $$, '42501', null, 'nor someone who only sees salary');
reset role;
select pg_temp.sign_in('office'); set local role authenticated;
select throws_ok($$ select pg_temp.take_back('office') $$, '42501', null, 'nor someone their own');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select throws_ok($$ select pg_temp.take_back('staff') $$, '42501', null, 'nor another company');
reset role;
select ok(not has_function_privilege('anon', 'public.attendance_salary_unpublish(date,uuid[])', 'EXECUTE'), 'nor a signed-out caller');

-- Who may.
select pg_temp.sign_in('office'); set local role authenticated;
select is(pg_temp.take_back('staff'), 1, 'whoever changes the salary takes the slip back');
select is(pg_temp.take_back('staff'), 0, 'once');
select throws_ok($$ select public.attendance_salary_unpublish('2026-08-01', '{}') $$, '22023', null, 'somebody has to be chosen');
reset role;
select is((select count(*)::int from attendance.payslips where tenant_id = pg_temp.fid('tenant')), 2, 'the other slips stay');
select ok(exists (select 1 from attendance.salary_log where person_id = pg_temp.fid('profile_staff') and action = 'slip_unpublished' and old_value ->> 'net' is not null)
  and exists (select 1 from audit_logs where action = 'attendance_salary_slip_unpublished' and record_id = pg_temp.fid('profile_staff') and old_value is null and new_value is null), 'what it said is kept in the salary log, not in the general one');
select is((select count(*)::int from notifications where user_profile_id = pg_temp.fid('profile_staff') and event_type = 'attendance_payslip' and is_read is not true), 0, 'its notification is closed');
select pg_temp.sign_in('staff'); set local role authenticated;
select is(jsonb_array_length(public.attendance_payslips()), 0, 'the person no longer sees it');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_salary_publish('2026-08-01', array[pg_temp.fid('profile_staff')]), 1, 'and it can be published again');
reset role;
select * from finish();
rollback;
