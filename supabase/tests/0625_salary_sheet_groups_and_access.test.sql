-- 0625: the salary sheet, PF / PT / ESIC groups, and who may see salary (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(71);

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
create function pg_temp.sheet(p_who text, p_month date) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.attendance_salary(p_month)) x where x ->> 'user_id' = pg_temp.fid('profile_' || p_who)::text $$;
create function pg_temp.pay(p_who text, p jsonb) returns integer language sql as $$ select public.salary_pay_save(jsonb_build_array(p || jsonb_build_object('user_id', pg_temp.fid('profile_' || p_who)))) $$;

-- Until a salary master is chosen.
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'a Super Admin looks after salary first');
select is(pg_temp.pay('staff', '{"unit": "days", "gross": 40000, "cheque": 30000}'), 1, 'and sets a monthly salary');
create temp table g on commit drop as select public.salary_group_save(jsonb_build_object('name', 'PT only', 'pt_amount', 200, 'pt_february', 300, 'members', jsonb_build_array(pg_temp.fid('profile_staff')))) as id;

-- The company's own sheet for August 2026: 40,000 of which 30,000 by cheque, 31 days present, PT 200, one leave day credited.
select is(pg_temp.sheet('staff', '2026-08-01') -> 'payable', '[30800.00, 10666.67]'::jsonb, 'Part A 30,800.00 and Part B 10,666.67');
select is((pg_temp.sheet('staff', '2026-08-01') ->> 'net')::numeric, 41466.67, 'together 41,466.67');
select is(pg_temp.sheet('staff', '2026-08-01') -> 'rate', '[1000.00, 333.33, 1333.33]'::jsonb, 'the rate per day is worked out');
select is(pg_temp.sheet('staff', '2026-08-01') #> '{additions,leave}', '[0.00, 333.33]'::jsonb, 'the leave day is credited in Part B');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{deductions,pt}', '200.00', 'PT from the group');
select is(pg_temp.sheet('staff', '2026-02-01') #>> '{deductions,pt}', '300.00', 'and the February amount in February');
select is(pg_temp.sheet('staff2', '2026-08-01') ->> 'ready', 'false', 'someone without a salary is listed as not set');

-- By the hour, from the same monthly amount.
select is(pg_temp.pay('office', '{"unit": "hours", "gross": 24000}'), 1, 'a person paid by the hour');
select is(pg_temp.sheet('office', '2026-08-01') #>> '{rate,2}', '100.00', '24,000 a month is 100 an hour (30 days of 8 hours)');
select is(pg_temp.sheet('office', '2026-08-01') #>> '{units,effective}', '248.00', 'and the sheet counts hours');
select is((pg_temp.sheet('office', '2026-08-01') ->> 'net')::numeric, 25600.00, '248 hours and the 8 of the credited leave day');

-- PF, its limit, ESIC.
select lives_ok(format($$ select public.salary_group_save(jsonb_build_object('name', 'PF 12%%', 'basic_percent', 50, 'pf_percent', 12, 'pf_cap', 25000, 'pt_amount', 200, 'pt_february', 300, 'esic_percent', 0.75, 'esic_limit', 21000, 'members', jsonb_build_array(%L::text, %L::text))) $$, pg_temp.fid('profile_visitor'), pg_temp.fid('profile_admin')), 'a PF group');
select is(pg_temp.pay('visitor', jsonb_build_object('gross', 90000, 'group_id', (select x ->> 'id' from jsonb_array_elements(public.salary_groups()) x where x ->> 'name' = 'PF 12%'))), 1, 'above the limit');
select is(pg_temp.sheet('visitor', '2026-08-01') #>> '{deductions,pf}', '3000', 'PF is 12% of at most 25,000');
select is(pg_temp.sheet('visitor', '2026-08-01') #>> '{deductions,esic}', '0', 'no ESIC above its limit');
select is(pg_temp.pay('admin', jsonb_build_object('gross', 18000, 'group_id', (select x ->> 'id' from jsonb_array_elements(public.salary_groups()) x where x ->> 'name' = 'PF 12%'))), 1, 'below both limits');
select is(pg_temp.sheet('admin', '2026-08-01') #>> '{deductions,pf}', '1116', 'PF on half of what was earned (18,600)');
select is(pg_temp.sheet('admin', '2026-08-01') #>> '{deductions,esic}', '140', 'ESIC rounded up to the rupee');
select is(pg_temp.pay('admin', '{"gross": 30000, "joined_on": "2026-08-22"}'), 1, 'someone who joined on 22 August');
select is(pg_temp.sheet('admin', '2026-08-01') #>> '{units,present}', '10.00', 'is paid from that day');
select is(pg_temp.sheet('admin', '2025-12-01') #>> '{units,present}', '0.00', 'and not before');
select is(pg_temp.pay('office', '{"unit": "hours", "gross": 24000, "joined_on": "2025-01-01"}'), 1, 'someone who joined long before the account was made');
select is(pg_temp.sheet('office', '2025-12-01') #>> '{units,present}', '248.00', 'is paid for that time too');
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 1000, "cheque": 2000}') $$, '22023', null, 'Part A is never more than the whole');

-- Attendance: absent, half day, leave, late, a week off worked.
reset role;
update attendance.settings set started_on = '2026-07-01' where tenant_id = pg_temp.fid('tenant');
insert into attendance.people (user_profile_id, tenant_id, must_check_in, since) values (pg_temp.fid('profile_staff'), pg_temp.fid('tenant'), true, '2026-07-01') on conflict do nothing;
update public.user_profiles set week_off = '{sunday}' where id = pg_temp.fid('profile_staff');
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, place)
select pg_temp.fid('tenant'), pg_temp.fid('profile_staff'), d::date, k, (d::date + case when k = 'in' then case when d::date <= '2026-08-05' then time '11:00' else time '10:00' end when d::date = '2026-08-10' then time '15:00' else time '19:30' end) at time zone 'Asia/Kolkata', 'office'
  from generate_series('2026-08-01'::date, '2026-08-31', interval '1 day') d, unnest(array['in', 'out']) k where (extract(dow from d) <> 0 or d::date = '2026-08-09') and d::date not in ('2026-08-11', '2026-08-12');
select pg_temp.sign_in('owner'); set local role authenticated;
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,present}', '28.50', '31 days less two absent and half a day');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,absent}', '2.50', 'the rest is absent');
select is(pg_temp.sheet('staff', '2026-08-01') #> '{additions,ot}', '[1000.00, 333.33]'::jsonb, 'a worked week off is paid on top');
select lives_ok($$ select public.salary_settings_save('{"leave_credit": 0, "leave_credit_part_b": true, "late_count": 3, "late_days": 0.5, "letterhead": {"company": "Test Ltd", "approved_by": "Finance"}}') $$, 'three late days cost half a day');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{units,late}', '0.50', 'four late days: once');
select is(pg_temp.sheet('staff', '2026-08-01') #> '{additions,leave}', '[0.00, 0.00]'::jsonb, 'no leave credited when it is off');
select lives_ok(format($$ select public.salary_adjust_save(%L, '2026-08-01', '{"arrears_a": 500, "voucher_b": 250, "other_deduction": 100, "balance_a": -50, "note": "Advance"}') $$, pg_temp.fid('profile_staff')), 'changes for one month');
select is(pg_temp.sheet('staff', '2026-08-01') -> 'payable', '[29150.00, 9916.67]'::jsonb, 'reach the sheet');

-- Slips and the person's own view.
select is(public.attendance_salary_publish('2026-08-01', array[pg_temp.fid('profile_staff')]), 1, 'the slip is published');
select throws_ok(format($$ select public.attendance_salary_publish('2026-08-01', array[%L::uuid]) $$, pg_temp.fid('profile_staff2')), '42501', null, 'not for someone without a salary');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select is(public.attendance_payslips() #>> '{0,prepared_by}', 'CI OWNER', 'everyone sees their own slip');
select is(public.salary_letterhead() ->> 'company', 'Test Ltd', 'with the letterhead');
select throws_ok(format($$ select public.attendance_payslips(%L) $$, pg_temp.fid('profile_office')), '42501', null, 'never someone else''s');
select throws_ok($$ select public.attendance_salary('2026-08-01') $$, '42501', null, 'nor payroll');
select throws_ok($$ select public.salary_people() $$, '42501', null, 'nor salaries');
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 99999}') $$, '42501', null, 'nor change one');
select throws_ok($$ select public.salary_access_list() $$, '42501', null, 'nor the list');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select throws_ok($$ select public.salary_people() $$, '42501', null, 'HR sees salary only when on the list');
reset role;

-- The list, Directors, and the salary master.
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'can_change', false)) $$, pg_temp.fid('profile_hr')), 'HR may see');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'can_change', true, 'branch_id', %L::text)) $$, pg_temp.fid('profile_office'), pg_temp.fid('branch2')), 'someone changes one store');
select throws_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text)) $$, pg_temp.fid('profile_owner_other')), '22023', null, 'not someone of another company');
reset role;
update public.user_profiles set designation_id = pg_temp.fid('director') where id = pg_temp.fid('profile_admin');
update public.user_profiles set branch_id = pg_temp.fid('branch2') where id = pg_temp.fid('profile_visitor');
select pg_temp.sign_in('hr'); set local role authenticated;
select ok(jsonb_array_length(public.salary_people() -> 'people') >= 7, 'HR sees everyone');
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 50000}') $$, '42501', null, 'but does not change');
select throws_ok($$ select public.salary_groups() $$, '42501', null, 'nor the groups');
reset role;
select pg_temp.sign_in('office'); set local role authenticated;
select is(jsonb_array_length(public.salary_people() -> 'people'), 1, 'one store means its people only');
select is(pg_temp.pay('visitor', '{"gross": 91000}'), 1, 'whose salary is changed');
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 1}') $$, '42501', null, 'and no other');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '2', 'a Director sees and changes salary by default');
select is(pg_temp.pay('staff', '{"gross": 41000, "cheque": 30000}'), 1, 'for others');
select throws_ok($$ select pg_temp.pay('admin', '{"gross": 900000}') $$, '42501', 'Someone else must change your own salary', 'never their own');
select throws_ok($$ select public.salary_access_list() $$, '42501', null, 'the list is for the salary master');
reset role;
select pg_temp.sign_in('owner'); set local role authenticated;
select lives_ok($$ select public.salary_directors_save(true, false) $$, 'Directors may be set to see only');
select lives_ok(format($$ select public.salary_access_save(jsonb_build_object('kind', 'person', 'id', %L::text, 'is_master', true)) $$, pg_temp.fid('profile_hr')), 'a salary master is chosen');
select is(public.attendance_home() -> 'can' ->> 'salary', '0', 'from then on the Super Admin sees none');
select throws_ok($$ select public.attendance_salary('2026-08-01') $$, '42501', null, 'not payroll');
select throws_ok(format($$ select public.attendance_payslips(%L) $$, pg_temp.fid('profile_staff')), '42501', null, 'not a slip');
select throws_ok($$ select public.salary_access_list() $$, '42501', null, 'and cannot put themselves back');
select ok(not exists (select 1 from audit_logs where module = 'attendance' and (coalesce(old_value, '{}')::text || coalesce(new_value, '{}')::text) ~ '(40000|41000|91000|gross|cheque)'), 'the general audit log holds no amount');
reset role;
select pg_temp.sign_in('admin'); set local role authenticated;
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 1}') $$, '42501', null, 'the Director now only sees');
reset role;
select pg_temp.sign_in('hr'); set local role authenticated;
select is(public.salary_access_list() ->> 'has_master', 'true', 'the master looks after the list');
select ok(jsonb_array_length(public.salary_history(pg_temp.fid('profile_staff'))) >= 3, 'and sees every change with its amounts');
reset role;
update public.user_profiles set account_status = 'inactive' where id = pg_temp.fid('profile_hr');
select pg_temp.sign_in('owner'); set local role authenticated;
select is(public.attendance_home() -> 'can' ->> 'salary', '3', 'when no master is active any more, the Super Admins take over again');
reset role;
select pg_temp.sign_in('owner_other'); set local role authenticated;
select ok(not (public.salary_people() -> 'people')::text like '%CI STAFF%', 'another company sees nobody of this one');
reset role;
select ok(not has_function_privilege('anon', 'public.salary_people()', 'EXECUTE') and not has_table_privilege('authenticated', 'attendance.pay', 'SELECT') and not has_table_privilege('authenticated', 'attendance.salary_log', 'SELECT'), 'signed-out callers and the tables are closed');

select is((attendance.settings_for(gen_random_uuid())).month_days, 'fixed_30', 'a company that never saved its rules also divides by 30');
select * from finish();
rollback;
