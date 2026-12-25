-- 0627: Super Admin rights open the whole salary setup, however they were given (synthetic only).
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
insert into public.user_access_profiles (user_profile_id, tenant_id, dashboard_authority) values
  (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), 'super_admin'), (pg_temp.fid('profile_admin'), pg_temp.fid('tenant'), 'admin')
  on conflict (user_profile_id) do update set dashboard_authority = excluded.dashboard_authority;

-- Staff by role, Super Admin by Dashboard authority.
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'Dashboard authority Super Admin opens salary');
select is(public.attendance_home() -> 'can' ->> 'salary_all', '3', 'for every store');
select lives_ok($$ select public.salary_people() $$, 'Monthly salary');
select lives_ok($$ select public.salary_groups() $$, 'PF and PT');
select lives_ok($$ select public.salary_settings() $$, 'Slip details');
select lives_ok($$ select public.salary_access_list() $$, 'Who sees salary');
select is(public.salary_pay_save(jsonb_build_array(jsonb_build_object('user_id', pg_temp.fid('profile_staff2'), 'gross', 30000))), 1, 'and sets a salary');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'is_master', true)) $$, pg_temp.fid('profile_hr')), 'a salary master is chosen');
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'the rights stay with a master');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'also for a Super Admin by role');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'the master has the same');
reset role;
-- Nobody else.
select pg_temp.sign_in('admin'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '0', 'an Admin sees no salary');
select throws_ok($$ select public.salary_people() $$, '42501', null, 'nor by asking directly');
reset role;
select pg_temp.sign_in('visitor'); set local role authenticated;
select throws_ok($$ select public.salary_settings() $$, '42501', null, 'Staff neither');
reset role;
select is(attendance.salary_level(pg_temp.fid('profile_owner_other'), pg_temp.fid('profile_staff')), 0, 'a Super Admin of another company has nothing here');
update public.user_access_profiles set dashboard_authority = 'staff' where user_profile_id = pg_temp.fid('profile_staff');
select is(attendance.salary_level(pg_temp.fid('profile_staff')), 0, 'taking the authority away closes it');
update public.user_profiles set is_login_enabled = false where id = pg_temp.fid('profile_owner');
select is(attendance.salary_level(pg_temp.fid('profile_owner')), 0, 'so does switching the login off');
select * from finish();
rollback;
