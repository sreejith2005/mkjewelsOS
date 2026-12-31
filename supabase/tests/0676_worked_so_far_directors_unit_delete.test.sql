-- 0676: worked so far, fixed shifts paid by hours, Directors with a profile of their own, deleting branches and departments (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(60);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('ST test', 'st-test') returning id into t;
  insert into tenants(name, slug) values ('ST other', 'st-other') returning id into t2;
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
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-st@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'SHO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'SHD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EST-' || p.name, p.name || '-st@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'SH02' then b2 else b end, d, 'CI ' || p.name, 'EST-' || p.name, p.name || '-st@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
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

create function pg_temp.dept(p text) returns uuid language sql as $$ select id from public.departments where tenant_id = pg_temp.fid('tenant') and code = p $$;
create function pg_temp.reads(p text) returns text language sql as $$ select string_agg(b.name, ',' order by b.name) from public.branches b where b.id = any (public.org_scope_branch_ids(pg_temp.fid('profile_' || p), false)) $$;
insert into public.departments(tenant_id, branch_id, name, code) values (pg_temp.fid('tenant'), null, 'Office', 'OFFICE'), (pg_temp.fid('tenant'), null, 'Empty', 'EMPTY'), (pg_temp.fid('tenant'), pg_temp.fid('branch2'), 'Second only', 'SECOND');
insert into public.dropdown_masters(tenant_id, master_type, value, label, is_active, sort_order) values (pg_temp.fid('tenant'), 'designation', 'st_director', 'ST Director', true, 1);
create function pg_temp.designation() returns uuid language sql as $$ select id from public.dropdown_masters where tenant_id = pg_temp.fid('tenant') and value = 'st_director' $$;

-- ------------------------------------------------------------------ worked so far, and fixed times paid by hours
update public.user_profiles set created_at = '2026-01-01', week_off = '{sunday}' where tenant_id = pg_temp.fid('tenant');
insert into attendance.settings (tenant_id, shift_start, shift_end, grace_minutes, started_on, full_day_minutes, half_day_minutes, month_days, auto_absent, absent_after)
values (pg_temp.fid('tenant'), '10:00', '19:00', 15, '2026-08-01', 480, 240, 'calendar', true, '12:00');
insert into attendance.people (user_profile_id, tenant_id, check_mode, must_check_in, since) select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 'anywhere', true, '2026-08-01' from unnest(array['staff', 'staff2']) w;
-- Both work 11:00 to 18:30, 7.5 hours, on every day but Sunday.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place)
select pg_temp.fid('tenant'), pg_temp.fid('profile_' || w), d::date, k.kind, (d::date + k.at) at time zone 'Asia/Kolkata', 'device', 'field'
  from unnest(array['staff', 'staff2']) w, generate_series('2026-08-01'::date, '2026-08-31', '1 day') d, (values ('in', time '11:00'), ('out', time '18:30')) k(kind, at) where extract(dow from d) <> 0;
insert into attendance.pay (user_profile_id, tenant_id, monthly_gross, unit) values (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), 31000, 'days');
insert into attendance.shifts (tenant_id, name, kind, shift_start, shift_end, grace_minutes, full_day_minutes, half_day_minutes) values (pg_temp.fid('tenant'), 'ST 11 to 7', 'fixed', '11:00', '19:00', 15, 480, 240);
create function pg_temp.shift() returns uuid language sql security definer as $$ select id from attendance.shifts where name = 'ST 11 to 7' $$;
insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id) select pg_temp.fid('profile_' || w), '2026-08-01', pg_temp.shift(), pg_temp.fid('tenant') from unnest(array['staff', 'staff2']) w;
create function pg_temp.save_shift(p jsonb) returns uuid language sql as $$ select public.attendance_shift_save(jsonb_build_object('id', pg_temp.shift(), 'name', 'ST 11 to 7', 'kind', 'fixed', 'shift_start', '11:00', 'shift_end', '19:00', 'grace_minutes', 15,
  'full_day_minutes', 480, 'half_day_minutes', 240, 'version', (select (x ->> 'version')::int from jsonb_array_elements(public.attendance_shifts()) x where x ->> 'id' = pg_temp.shift()::text)) || p) $$;
create function pg_temp.pay_by() returns text language sql security definer as $$ select pay_by from attendance.shifts where id = pg_temp.shift() $$;

select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_worked('2026-08-15') ->> 'unit', 'days', 'a fixed shift is paid by days');
select is(public.attendance_worked('2026-08-15') #>> '{units,present}', '18.00', '26 days of seven and a half hours are 26 half days, and 5 Sundays');
select is(public.attendance_worked('2026-08-15') #>> '{counts,hours}', '195.00', 'with the hours really worked');
select is(jsonb_array_length(public.attendance_worked('2026-08-01') -> 'days'), 31, 'day by day');
select ok(not public.attendance_worked('2026-08-01')::text ~ '31000|gross|net|earn', 'and no amount of money');
select throws_ok(format($$ select public.attendance_worked('2026-08-01', %L) $$, pg_temp.fid('profile_staff2')), '42501', null, 'only their own');
select throws_ok($$ select public.attendance_worked('2099-01-01') $$, '22023', null, 'not a month to come');
reset role;
select ok(not has_function_privilege('anon', 'public.attendance_worked(date,uuid)', 'EXECUTE'), 'nobody signed out');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok(format($$ select public.attendance_worked('2026-08-01', %L) $$, pg_temp.fid('profile_staff2')), 'HR sees the days of others');
select lives_ok($$ select pg_temp.save_shift('{"pay_by": "hours"}') $$, 'the shift is paid by hours');
select is(pg_temp.pay_by(), 'hours', 'and stays so');
select lives_ok($$ select pg_temp.save_shift('{}') $$, 'a save that does not mention it');
select is(pg_temp.pay_by(), 'hours', 'leaves it');
select throws_ok($$ select pg_temp.save_shift('{"pay_by": "weeks"}') $$, '22023', null, 'days or hours only');
reset role;
select is(attendance.slip(pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), '2026-08-01') ->> 'unit', 'hours', 'the slip follows');
select is(attendance.slip(pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), '2026-08-01') #>> '{units,present}', '235.00', '195 hours worked and 5 Sundays of 8 hours');
select is(attendance.slip(pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), '2026-08-01') ->> 'earned', '29375', 'pays 235 of 248 hours');
select pg_temp.sign_in('hr'); set local role authenticated;
select lives_ok($$ select pg_temp.save_shift('{"kind": "days", "shift_start": null, "shift_end": null, "pay_by": "hours"}') $$, 'a shift by day');
select is(pg_temp.pay_by(), 'days', 'is always paid by days');
reset role;

-- ------------------------------------------------------------------ Directors
update public.user_profiles set designation_id = pg_temp.designation(), reports_to_user_id = pg_temp.fid('profile_owner'), user_role = 'admin' where id = pg_temp.fid('profile_visitor');
select pg_temp.sign_in('admin'); set local role authenticated;
select throws_ok(format($$ select public.save_director_with_audit(%L, '{}', array[%L::uuid], null, 'x') $$, pg_temp.fid('profile_visitor'), pg_temp.fid('branch2')), '42501', 'Choosing franchises and stores for a Director is not available to you', 'an Admin does not choose franchises');
select throws_ok(format($$ select public.end_director_with_audit(%L, 'x') $$, pg_temp.fid('profile_visitor')), '42501', null, 'nor take them away');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok(format($$ select public.save_director_with_audit(%L, '{}', array[%L::uuid], null, 'x') $$, pg_temp.fid('profile_visitor'), pg_temp.fid('branch2')), 'a Super Admin does');
reset role;
select is((select (designation_id = pg_temp.designation())::text || (department_id = pg_temp.dept('SHD1')) || (branch_id = pg_temp.fid('branch')) || (reports_to_user_id = pg_temp.fid('profile_owner')) from public.user_profiles where id = pg_temp.fid('profile_visitor')),
  'truetruetruetrue', 'and the Director keeps designation, department, store and manager');
select is(pg_temp.reads('visitor'), 'CI Second', 'they see the chosen store only, not their own');
select is(pg_temp.reads('staff'), 'CI Main', 'everyone else still has their own');
select pg_temp.sign_in('visitor'); set local role authenticated;
select throws_ok(format($$ select public.attendance_worked('2026-08-01', %L) $$, pg_temp.fid('profile_staff')), '42501', null, 'a Director opens nobody of another store');
select is(public.get_my_org_scope() ->> 'company_scope', 'false', 'and reads their own scope');
select throws_ok(format($$ select public.save_director_with_audit(%L, '{}', array[%L::uuid], null, 'x') $$, pg_temp.fid('profile_staff'), pg_temp.fid('branch2')), '42501', null, 'a Director makes no Directors');
reset role;
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select pg_temp.fid('profile_' || w), pg_temp.fid('tenant'), 'users.franchise_access', 'grant' from unnest(array['visitor', 'admin']) w;
select pg_temp.sign_in('visitor'); set local role authenticated;
select throws_ok(format($$ select public.save_director_with_audit(%L, '{}', array[%L::uuid], null, 'x') $$, pg_temp.fid('profile_admin'), pg_temp.fid('branch2')), '42501', null, 'not even with the right, because they see some stores only');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select lives_ok(format($$ select public.save_director_with_audit(%L, '{}', array[%L::uuid], null, 'x') $$, pg_temp.fid('profile_visitor'), pg_temp.fid('branch')), 'an Admin given the right does');
reset role;
select is(pg_temp.reads('visitor'), 'CI Main', 'changed');

-- ------------------------------------------------------------------ branches and departments
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok(format($$ select public.delete_org_unit_with_audit('department', %L) $$, pg_temp.dept('EMPTY')), '42501', null, 'HR deletes no department');
select throws_ok(format($$ select public.restore_org_unit_with_audit('department', %L) $$, pg_temp.dept('EMPTY')), '42501', null, 'nor puts one back');
reset role;
select ok(not has_function_privilege('anon', 'public.delete_org_unit_with_audit(text,uuid,uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.restore_org_unit_with_audit(text,uuid)', 'EXECUTE'), 'nobody signed out');
select pg_temp.sign_in('owner_other'); set local role authenticated;
select throws_ok(format($$ select public.delete_org_unit_with_audit('department', %L) $$, pg_temp.dept('EMPTY')), 'P0002', null, 'nor another company');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.delete_org_unit_with_audit('department', pg_temp.dept('EMPTY')), 0, 'an empty department is deleted');
select is(public.delete_org_unit_with_audit('department', pg_temp.dept('EMPTY')), 0, 'twice is once');
select is((select is_active::text || (removed_at is not null) from public.departments where id = pg_temp.dept('EMPTY')), 'falsetrue', 'hidden, not erased');
select throws_ok(format($$ select public.save_department_with_audit(%L, '{"is_active": true}') $$, pg_temp.dept('EMPTY')), 'P0002', null, 'it is not switched on by an edit');
select throws_ok($$ select public.save_department_with_audit(null, '{"name": "Again", "code": "empty"}') $$, '23505', 'Department code already exists on a deleted department. Put that one back, or use another code.', 'its code is explained');
select lives_ok(format($$ select public.restore_org_unit_with_audit('department', %L) $$, pg_temp.dept('EMPTY')), 'it is put back');
select is((select is_active::text || (removed_at is null) from public.departments where id = pg_temp.dept('EMPTY')), 'truetrue', 'and is active again');
select throws_ok(format($$ select public.restore_org_unit_with_audit('department', %L) $$, pg_temp.dept('EMPTY')), 'P0002', null, 'once');
select throws_ok(format($$ select public.delete_org_unit_with_audit('department', %L) $$, pg_temp.dept('SHD1')), '23503', 'People are still in this department. Choose another one for them.', 'its people need a new department');
select throws_ok(format($$ select public.delete_org_unit_with_audit('department', %L, %L) $$, pg_temp.dept('SHD1'), pg_temp.dept('SHD1')), '22023', null, 'not the same one');
select throws_ok(format($$ select public.delete_org_unit_with_audit('department', %L, %L) $$, pg_temp.dept('SHD1'), pg_temp.dept('SECOND')), '22023', null, 'nor one of another store');
select is(public.delete_org_unit_with_audit('department', pg_temp.dept('SHD1'), pg_temp.dept('OFFICE')), 7, 'everyone moves');
select is((select count(*)::int from public.user_profiles where department_id = pg_temp.dept('OFFICE')), 7, 'to the chosen one');
select throws_ok(format($$ select public.delete_org_unit_with_audit('branch', %L) $$, pg_temp.fid('branch')), '23503', null, 'a branch with people is not deleted');
select throws_ok(format($$ select public.delete_org_unit_with_audit('branch', %L) $$, pg_temp.fid('branch2')), '23503', 'Delete its own departments first: Second only', 'nor one with departments of its own');
select is(public.delete_org_unit_with_audit('department', pg_temp.dept('SECOND')), 0, 'first the department');
select is(public.delete_org_unit_with_audit('branch', pg_temp.fid('branch2')), 0, 'then the branch');
select throws_ok(format($$ select public.save_branch_with_audit(%L, '{"is_active": true}') $$, pg_temp.fid('branch2')), 'P0002', null, 'a deleted branch is not switched on by an edit');
select throws_ok(format($$ select public.restore_org_unit_with_audit('department', %L) $$, pg_temp.dept('SECOND')), '23503', 'Put its branch back first', 'a department waits for its branch');
select lives_ok(format($$ select public.restore_org_unit_with_audit('branch', %L) $$, pg_temp.fid('branch2')), 'which comes back');
select throws_ok($$ select public.delete_org_unit_with_audit('franchise', gen_random_uuid()) $$, '22023', null, 'nothing else');
select is((select x ->> 'target' from jsonb_array_elements(public.salary_access_list() -> 'rules') x limit 1), null, 'no salary rule yet');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::uuid, 'can_change', false)) $$, pg_temp.fid('profile_hr')), 'one is given');
select is((select x ->> 'target' from jsonb_array_elements(public.salary_access_list() -> 'rules') x limit 1), pg_temp.fid('profile_hr')::text, 'and says for whom');
reset role;
select is((select count(*)::int from public.audit_logs where tenant_id = pg_temp.fid('tenant') and action in ('department_deleted', 'department_restored', 'branch_deleted', 'branch_restored')), 6, 'every step is in the history');
select * from finish();
rollback;
