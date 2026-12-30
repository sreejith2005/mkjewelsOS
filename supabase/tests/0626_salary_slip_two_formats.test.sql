-- 0626: one salary per person, split as on the company's slip (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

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
insert into attendance.settings (tenant_id, started_on, full_day_minutes, month_days) values (pg_temp.fid('tenant'), '2026-12-01', 480, 'calendar');
-- Only recorded days are paid (0675): everyone works 10:00 to 18:00 on every day until the end of August.
insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place)
select u.tenant_id, u.id, d::date, k.kind, (d::date + k.at) at time zone 'Asia/Kolkata', 'device', 'field'
  from public.user_profiles u, generate_series('2026-01-01'::date, '2026-08-31', '1 day') d, (values ('in', time '10:00'), ('out', time '18:00')) k(kind, at) where u.tenant_id = pg_temp.fid('tenant')
   and (u.id <> pg_temp.fid('profile_staff') or d >= '2026-02-02');
create function pg_temp.sheet(p_who text, p_month date) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.attendance_salary(p_month)) x where x ->> 'user_id' = pg_temp.fid('profile_' || p_who)::text $$;
create function pg_temp.pay(p_who text, p jsonb) returns integer language sql as $$ select public.salary_pay_save(jsonb_build_array(p || jsonb_build_object('user_id', pg_temp.fid('profile_' || p_who)))) $$;

select pg_temp.sign_in('owner'); set local role authenticated;
create temp table g on commit drop as select public.salary_group_save('{"name": "PF and PT", "basic_percent": 50, "pf_percent": 12, "pf_cap": 15000, "pt_amount": 200, "pt_february": 300}') as id;
select is(pg_temp.pay('staff', jsonb_build_object('gross', 60000, 'joined_on', '2026-02-02', 'group_id', (select id from g))), 1, 'one amount is entered');
create temp table f on commit drop as select pg_temp.sheet('staff', '2026-02-01') as x;
select is((select x #>> '{units,total}' || '/' || (x #>> '{units,effective}') from f), '28.00/27.00', '27 of the 28 days in February');
select is((select x ->> 'earned' from f), '57857', '60,000 ÷ 28 × 27, in whole rupees');
select is((select array[x #>> '{earnings,basic}', x #>> '{earnings,hra}', x #>> '{earnings,other}'] from f), array['28929', '14465', '14463'], 'Basic, HRA and Other allowances');
select is((select (x #>> '{earnings,basic}')::numeric + (x #>> '{earnings,hra}')::numeric + (x #>> '{earnings,other}')::numeric from f), 57857::numeric, 'add up to what was earned');
select is((select array[x #>> '{deductions,pf}', x #>> '{deductions,pf_base}', x #>> '{deductions,pt}'] from f), array['1800', '15000.00', '300.00'], 'PF up to its limit, PT of February');
select is((select (x ->> 'net')::numeric from f), 55757::numeric, 'the salary less the deductions');
select ok((select not (x ? 'salary' or x ? 'payable' or x ? 'additions') from f), 'no Part A and Part B');
select is((pg_temp.sheet('staff', '2026-08-01') ->> 'earned')::numeric, 60000::numeric, 'a full month of 31 days pays exactly the gross');
select is(pg_temp.sheet('staff', '2026-01-01') ->> 'net', '0', 'nothing before joining, and no PT either');

select is(pg_temp.pay('office', '{"unit": "hours", "gross": 24800}'), 1, 'by the hour');
select is(pg_temp.sheet('office', '2026-08-01') ->> 'rate', '100.00', '24,800 ÷ 248 hours');
select is((pg_temp.sheet('office', '2026-08-01') ->> 'net')::numeric, 24800::numeric, 'the full month is the gross here too');

select lives_ok(format($$ select public.salary_adjust_save(%L, '2026-02-01', '{"incentive": 5000, "ot_a": 700, "arrears_a": 300, "balance_a": -57}') $$, pg_temp.fid('profile_staff')), 'an incentive for one month');
select is(pg_temp.sheet('staff', '2026-02-01') #>> '{earnings,total}', '63857.00', 'is part of the salary');
select is((pg_temp.sheet('staff', '2026-02-01') ->> 'net')::numeric, 61700::numeric, 'and of what is paid');
select throws_ok(format($$ select public.salary_adjust_save(%L, '2026-02-01', '{"incentive": -1}') $$, pg_temp.fid('profile_staff')), '22023', null, 'never below zero');
select lives_ok($$ select public.salary_settings_save('{"basic_percent": 40, "hra_percent": 25, "leave_credit": 1, "late_count": 0, "late_days": 0.5, "letterhead": {}}') $$, 'the split is set in Slip details');
select is((select array[x #>> '{earnings,basic}', x #>> '{earnings,hra}', x #>> '{earnings,leave}'] from pg_temp.sheet('office', '2026-08-01') x), array['9920', '2480', '800'], 'for people in no group, with a leave day credited when that is set');
select is(pg_temp.sheet('staff', '2026-08-01') #>> '{earnings,basic}', '30000', 'a group keeps its own Basic');
select throws_ok($$ select public.salary_settings_save('{"basic_percent": 140, "hra_percent": 25, "leave_credit": 0, "late_count": 0, "late_days": 0.5, "letterhead": {}}') $$, '23514', null, 'never more than the whole');
select throws_ok($$ select pg_temp.pay('staff', '{"gross": 60000, "cheque": 10000}') $$, null, null, 'a Part A is refused');
reset role;
select pg_temp.sign_in('staff'); set local role authenticated;
select throws_ok(format($$ select public.salary_adjust_save(%L, '2026-02-01', '{"incentive": 9000}') $$, pg_temp.fid('profile_staff')), '42501', null, 'nobody gives themselves an incentive');
select throws_ok($$ select public.salary_settings() $$, '42501', null, 'nor opens the settings');
reset role;
select * from finish();
rollback;
