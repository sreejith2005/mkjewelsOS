-- 0664: Process Coordinators see who has checked in; a coordinator's own work goes to the other one (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Two stores. 1 owner, 2 and 3 the two coordinators, 4 seller, 5 CRM, 6 driver in the second store, 7 HR, 8 another company's owner,
-- 9 another company's coordinator, 10 an accountant nobody coordinates.
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('66400000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'pta-' || n || '@example.invalid', now(), now() from generate_series(1, 10) n;
insert into tenants(id, name, slug) values ('66410000-0000-4000-8000-000000000001', 'Coordinators', 'pc-attendance-0664'), ('66410000-0000-4000-8000-000000000002', 'Other company', 'pc-attendance-0664-b');
insert into branches(id, tenant_id, name, code) values ('66420000-0000-4000-8000-000000000001', '66410000-0000-4000-8000-000000000001', 'Zzq Main', 'PTA-1'),
  ('66420000-0000-4000-8000-000000000002', '66410000-0000-4000-8000-000000000001', 'Zzq Second', 'PTA-2'), ('66420000-0000-4000-8000-000000000003', '66410000-0000-4000-8000-000000000002', 'Zzq Elsewhere', 'PTA-3');
insert into departments(id, tenant_id, branch_id, name, code)
select ('66430000-0000-4000-8000-00000000000' || n)::uuid, ('66410000-0000-4000-8000-00000000000' || t)::uuid, null, name, 'PTA-D' || n
from (values (1, 1, 'Zzq Sales'), (2, 1, 'Zzq CRM desk'), (3, 1, 'Zzq Drivers'), (4, 1, 'Zzq Office'), (5, 2, 'Zzq Other'), (6, 1, 'Zzq Accounts')) d(n, t, name);
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('66450000-0000-4000-8000-000000000001', '66410000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true),
  ('66450000-0000-4000-8000-000000000002', '66410000-0000-4000-8000-000000000002', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('66440000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('66400000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('66410000-0000-4000-8000-00000000000' || f.t)::uuid,
  ('66420000-0000-4000-8000-00000000000' || f.b)::uuid, ('66430000-0000-4000-8000-00000000000' || f.d)::uuid, f.name, '00066400' || lpad(f.n::text, 2, '0'), 'pta-' || f.n || '@example.invalid', 'PTA-' || f.n,
  f.role::user_role, case when f.pc then ('66450000-0000-4000-8000-00000000000' || f.t)::uuid end, 'active', 'active', true, '{}'
from (values (1, 'ZZQ OWNER', 'super_admin', 4, false, 1, 1), (2, 'ZZQ PCONE', 'staff', 4, true, 1, 1), (3, 'ZZQ PCTWO', 'staff', 4, true, 1, 1), (4, 'ZZQ SELLER', 'staff', 1, false, 1, 1),
  (5, 'ZZQ CRM', 'staff', 2, false, 1, 1), (6, 'ZZQ DRIVER', 'staff', 3, false, 1, 2), (7, 'ZZQ HR', 'hr', 4, false, 1, 1), (8, 'ZZQ OTHEROWNER', 'super_admin', 5, false, 2, 3), (9, 'ZZQ OTHERPC', 'staff', 5, true, 2, 3),
  (10, 'ZZQ ACCOUNTS', 'staff', 6, false, 1, 1)) as f(n, name, role, d, pc, t, b);
create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '66400000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
create function pg_temp.who(n int) returns uuid language sql immutable as $$ select ('66440000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
select set_config('request.jwt.claim.role', 'authenticated', true);

-- The first coordinator has Sales and the office (their own department), the second CRM and the recurring tasks of the drivers.
insert into pc_responsibilities(tenant_id, coordinator_id, scope_kind, department_id, responsibility, backup_rank, starts_on, created_by) values
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(2), 'department', '66430000-0000-4000-8000-000000000001', 'primary', null, pg_temp.today(), pg_temp.who(1)),
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(2), 'department', '66430000-0000-4000-8000-000000000004', 'primary', null, pg_temp.today(), pg_temp.who(1)),
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(3), 'department', '66430000-0000-4000-8000-000000000002', 'primary', null, pg_temp.today(), pg_temp.who(1)),
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(3), 'recurring', '66430000-0000-4000-8000-000000000003', 'primary', null, pg_temp.today(), pg_temp.who(1)),
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(3), 'department', '66430000-0000-4000-8000-000000000001', 'backup', 1, pg_temp.today(), pg_temp.who(1));
-- Everybody checks in, from yesterday on. The seller is in; the driver is on tour.
update attendance.settings set started_on = pg_temp.today() - 1, absent_after = '23:59:59' where tenant_id = '66410000-0000-4000-8000-000000000001';
insert into attendance.settings(tenant_id, started_on, absent_after) values ('66410000-0000-4000-8000-000000000001', pg_temp.today() - 1, '23:59:59') on conflict (tenant_id) do nothing;
insert into attendance.people(user_profile_id, tenant_id, must_check_in, since) select id, tenant_id, user_role <> 'super_admin', pg_temp.today() - 1 from user_profiles where tenant_id = '66410000-0000-4000-8000-000000000001';
insert into attendance.punches(tenant_id, user_profile_id, work_date, kind, at, place, latitude, longitude, source) values
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(4), pg_temp.today(), 'in', now() - interval '1 minute', 'office', 19.06, 72.83, 'device');
insert into attendance.requests(tenant_id, user_profile_id, kind, work_date, to_date, place, reason, status) values
  ('66410000-0000-4000-8000-000000000001', pg_temp.who(6), 'on_duty', pg_temp.today(), pg_temp.today(), 'Zzq supplier', 'Pick up trays', 'approved');

-- ------------------------------------------------------------------ who may see what
-- The rules have their own right since 0675; here HR is given it.
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.who(7), '66410000-0000-4000-8000-000000000001', 'attendance.rules', 'grant');
create function pg_temp.names(p jsonb, p_mine boolean default null) returns text language sql as $$
  select string_agg(replace(x->>'name', 'ZZQ ', ''), ',' order by x->>'name') from jsonb_array_elements(p->'people') x where p_mine is null or (x->>'mine')::boolean = p_mine $$;
create function pg_temp.reg() returns jsonb language sql as $$ select public.attendance_register(pg_temp.today(), pg_temp.today()) $$;
grant execute on function pg_temp.act(int), pg_temp.who(int), pg_temp.today(), pg_temp.names(jsonb, boolean), pg_temp.reg() to authenticated, anon;

set local role authenticated;
select pg_temp.act(2);
select is(attendance_home()->'can'->>'view_team', 'true', 'a coordinator has the Team page');
select is(attendance_home()->'can'->>'coordinates', 'true', 'as a coordinator');
select is((attendance_home()->'can') - array['check_in', 'view_team', 'coordinates'], '{"rules": false, "review": false, "manage": false, "payroll": false, "salary": 0, "salary_all": 0}'::jsonb, 'and nothing else of Attendance');
select is(pg_temp.names(pg_temp.reg()), 'ACCOUNTS,CRM,DRIVER,HR,OWNER,PCONE,PCTWO,SELLER', 'everyone in the company''s stores');
select is(pg_temp.names(pg_temp.reg(), true), 'HR,OWNER,PCONE,PCTWO,SELLER', 'with the people of their own departments marked');
select is((select x->>'department' from jsonb_array_elements(pg_temp.reg()->'people') x where x->>'name' = 'ZZQ DRIVER'), 'Zzq Drivers', 'and each person''s department');
select is((select count(*)::int from jsonb_array_elements(attendance_days(pg_temp.who(5), pg_temp.today() - 1, pg_temp.today())->'days') d), 2, 'a person''s days open');
select throws_ok($$select attendance_punches(pg_temp.today(), pg_temp.today(), pg_temp.who(4))$$, '42501', null, 'not where they checked in');
select throws_ok($$select attendance_setup()$$, '42501', null, 'not the setup');
select throws_ok($$select attendance_coordinators_save(false)$$, '42501', null, 'nor the rule itself');
select throws_ok($$select attendance_days(pg_temp.who(8), pg_temp.today(), pg_temp.today())$$, '42501', null, 'nobody of another company');
select pg_temp.act(3);
select is(pg_temp.names(pg_temp.reg(), true), 'CRM,DRIVER', 'the other coordinator''s own departments, recurring ones too, without those they only back up');
select is(pg_temp.names(pg_temp.reg()), 'ACCOUNTS,CRM,DRIVER,HR,OWNER,PCONE,PCTWO,SELLER', 'and also everyone');

-- Today, for Home.
select is((select string_agg(x->>'name' || ':' || (x->>'status'), ', ' order by x->>'name') from jsonb_array_elements(attendance_team_today()->'people') x),
  'ZZQ ACCOUNTS:not_yet, ZZQ CRM:not_yet, ZZQ DRIVER:on_duty, ZZQ HR:not_yet, ZZQ OWNER:not_yet, ZZQ PCONE:not_yet, ZZQ PCTWO:not_yet, ZZQ SELLER:working', 'who is in and who is not');
select is((select x->>'expected' from jsonb_array_elements(attendance_team_today()->'people') x where x->>'name' = 'ZZQ OWNER'), 'false', 'people who do not have to check in are told apart');
select ok((select x->>'in' is not null and not x ? 'latitude' and not x ? 'place' from jsonb_array_elements(attendance_team_today()->'people') x where x->>'name' = 'ZZQ SELLER'), 'with the time and no position');

-- Everybody else.
select pg_temp.act(4);
select is(attendance_home()->'can'->>'view_team', 'false', 'staff do not get the Team page');
select throws_ok($$select pg_temp.reg()$$, '42501', null, 'nor the register directly');
select throws_ok($$select attendance_days(pg_temp.who(5), pg_temp.today(), pg_temp.today())$$, '42501', null, 'nor a colleague''s days');
select is(attendance_team_today(), null, 'nor the team on Home');
select pg_temp.act(9);
select is(pg_temp.names(attendance_team_today()), 'OTHEROWNER,OTHERPC', 'another company''s coordinator sees their own company');
select throws_ok($$select * from attendance.coordinator_access$$, '42501', null, 'the table is closed to the app');
reset role; set local role anon;
select throws_ok($$select attendance_team_today()$$, '42501', null, 'signed out: nothing');
select throws_ok($$select attendance_coordinators_save(true)$$, '42501', null, 'signed out: no change');
reset role;

-- A company that keeps its stores apart: a coordinator sees only the stores they belong to, whichever way they ask.
insert into tenant_franchise_controls(tenant_id, enforcement_enabled) values ('66410000-0000-4000-8000-000000000001', true) on conflict (tenant_id) do update set enforcement_enabled = true;
set local role authenticated;
select pg_temp.act(2);
select is(pg_temp.names(pg_temp.reg()), 'ACCOUNTS,CRM,HR,OWNER,PCONE,PCTWO,SELLER', 'stores kept apart: only their own store in the register');
select is(pg_temp.names(attendance_team_today()), 'ACCOUNTS,CRM,HR,OWNER,PCONE,PCTWO,SELLER', 'on Home');
select throws_ok($$select attendance_days(pg_temp.who(6), pg_temp.today(), pg_temp.today())$$, '42501', null, 'and for one person''s days');
reset role;
update tenant_franchise_controls set enforcement_enabled = false where tenant_id = '66410000-0000-4000-8000-000000000001';

-- ------------------------------------------------------------------ the rule, and a person taken out by name
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect) values ('66410000-0000-4000-8000-000000000001', pg_temp.who(3), 'attendance.view_team', 'deny');
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select pg_temp.reg()$$, '42501', null, 'not allowed by name wins over the rule');
select is(attendance_team_today(), null, 'also on Home');
select pg_temp.act(7);
select is(attendance_setup()->'coordinators', '{"on": true, "names": ["ZZQ PCONE", "ZZQ PCTWO"]}'::jsonb, 'HR sees the rule, on from the start, and whom it covers');
select throws_ok($$select attendance_coordinators_save(null)$$, '22023', null, 'on or off');
select lives_ok($$select attendance_coordinators_save(false)$$, 'HR switches it off');
select is(attendance_setup()->'coordinators'->>'on', 'false', 'it is kept');
select pg_temp.act(2);
select throws_ok($$select pg_temp.reg()$$, '42501', null, 'then the register is closed to the coordinator');
select throws_ok($$select attendance_days(pg_temp.who(5), pg_temp.today(), pg_temp.today())$$, '42501', null, 'and a person''s days');
select is(attendance_home()->'can'->>'view_team', 'false', 'and the Team page');
select is(attendance_team_today(), null, 'and Home');
select pg_temp.act(9);
select ok(attendance_team_today() is not null, 'another company''s rule is its own');
select pg_temp.act(7);
select lives_ok($$select attendance_coordinators_save(true)$$, 'and on again');
reset role;
select is((select string_agg(new_value->>'coordinators_see_team', ',' order by new_value->>'coordinators_see_team') from audit_logs where tenant_id = '66410000-0000-4000-8000-000000000001' and action = 'attendance_coordinators_changed' and actor_user_id = pg_temp.who(7)),
  'false,true', 'each change is in the history');
delete from user_permission_overrides where user_profile_id = pg_temp.who(3);
update user_profiles set account_status = 'inactive' where id = pg_temp.who(3);
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select attendance_team_today()$$, null, null, 'a closed account sees nothing');
reset role;
update user_profiles set account_status = 'active' where id = pg_temp.who(3);
insert into tenant_section_controls(tenant_id, feature_availability) values ('66410000-0000-4000-8000-000000000001', '{"home.team_check_in": false}')
on conflict (tenant_id) do update set feature_availability = excluded.feature_availability;
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select attendance_team_today()$$, null, null, 'switched off in Developer Mode, the card''s read is refused');
select lives_ok($$select pg_temp.reg()$$, 'the Team page is a part of its own');
reset role;
update tenant_section_controls set feature_availability = '{}' where tenant_id = '66410000-0000-4000-8000-000000000001';

-- ------------------------------------------------------------------ a coordinator's own work
create function pg_temp.task(n int, giver int, doers int[], recurring boolean default false) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := ('66470000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into task_instances(id, tenant_id, branch_id, department_id, task_type, title, status, planned_datetime, source, created_by)
  select v, u.tenant_id, u.branch_id, u.department_id, 'delegation', 'Zzq own ' || n, 'pending', now() + interval '1 day', 'manual', pg_temp.who(giver) from user_profiles u where u.id = pg_temp.who(doers[1]);
  insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_original, is_active) select v, pg_temp.who(d), 'doer', true, true from unnest(doers) d;
  return v;
end $$;
-- Who follows up whom: DOER>COORDINATOR.
create function pg_temp.sup(n int) returns text language sql security definer set search_path = public as $$
  select coalesce(string_agg(replace(d.employee_name, 'ZZQ ', '') || '>' || coalesce(replace(u.employee_name, 'ZZQ ', ''), 'nobody (' || w.gap_reason || ')'), ', ' order by d.employee_name, u.employee_name), '') from work_supervisions w
  join user_profiles d on d.id = w.doer_id left join user_profiles u on u.id = w.coordinator_id where w.task_instance_id = ('66470000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid and w.ended_at is null $$;
create function pg_temp.away(n int, is_away boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from user_availability where user_profile_id = pg_temp.who(n);
  if is_away then insert into user_availability(tenant_id, user_profile_id, date, status) values ('66410000-0000-4000-8000-000000000001', pg_temp.who(n), pg_temp.today(), 'absent'); end if;
  perform pc_enqueue_coordinator('66410000-0000-4000-8000-000000000001', pg_temp.who(n), 'test');
  perform pc_process_sync_queue(1000);
end $$;
select pg_temp.task(1, 1, '{2}'), pg_temp.task(2, 1, '{3}'), pg_temp.task(3, 1, '{4}'), pg_temp.task(4, 1, '{2,4}'), pg_temp.task(5, 1, '{2,3}'), pg_temp.task(6, 1, '{2,3,4}'), pg_temp.task(7, 1, '{10}');
select is(pg_temp.sup(1), 'PCONE>PCTWO', 'the first coordinator''s own task goes to the second');
select is(pg_temp.sup(2), 'PCTWO>PCONE', 'and the second one''s to the first');
select is(pg_temp.sup(3), 'SELLER>PCONE', 'other people''s tasks go by department as before');
select is(pg_temp.sup(4), 'PCONE>PCTWO, SELLER>PCTWO', 'on a task a coordinator does with others, the other coordinator follows up everybody');
select is(pg_temp.sup(5), 'PCONE>PCTWO, PCTWO>PCONE', 'both on one task: each follows up the other');
select is(pg_temp.sup(6), 'PCONE>PCTWO, PCTWO>PCONE, SELLER>PCONE', 'with both on it, others keep their department''s coordinator');
select is(pg_temp.sup(7), 'ACCOUNTS>nobody (no_mapping)', 'work of a department without a coordinator stays under Coverage required');

-- The other coordinator reads it, follows it up and may complete it for them; the doer themselves cannot.
set local role authenticated;
select pg_temp.act(3);
select ok(can_read_task('66470000-0000-4000-8000-000000000001'), 'the second coordinator can open it');
select ok(exists (select 1 from jsonb_array_elements(get_supervised_work_v1('{}')->'rows') r where r->>'task_id' = '66470000-0000-4000-8000-000000000001'), 'and has it under Supervising');
select lives_ok($$select pc_record_activity_v1('66470000-0000-4000-8000-000000000001', null, pg_temp.who(2), 'remark', 'Zzq asked')$$, 'and records a follow-up');
select pg_temp.act(4);
select is(can_read_task('66470000-0000-4000-8000-000000000001'), false, 'others still cannot');
reset role;
select is((select pc_task_attestation_doers(t, pg_temp.who(3)) from task_instances t where t.id = '66470000-0000-4000-8000-000000000004'), array[pg_temp.who(2), pg_temp.who(4)], 'the second coordinator may complete the shared task for both');
select is((select pc_task_attestation_doers(t, pg_temp.who(2)) from task_instances t where t.id = '66470000-0000-4000-8000-000000000004'), '{}'::uuid[], 'the first may not: it is their own');

-- While writing the task: one for each person, or one shared.
set local role authenticated;
select pg_temp.act(1);
create function pg_temp.preview(p_shared boolean) returns text language sql as $$
  select string_agg(replace(x->>'doer_name', 'ZZQ ', '') || '>' || (select string_agg(replace(c->>'name', 'ZZQ ', ''), '+') from jsonb_array_elements(x->'coordinators') c), ', ' order by x->>'doer_name')
  from jsonb_array_elements(pc_preview_supervisors_v1(array[pg_temp.who(2), pg_temp.who(4)], false, p_shared)) x $$;
select is(pg_temp.preview(false), 'PCONE>PCTWO, SELLER>PCONE', 'separate tasks: each by their own rule');
select is(pg_temp.preview(true), 'PCONE>PCTWO, SELLER>PCTWO', 'a shared task: the other coordinator');
select is(jsonb_array_length(pc_preview_supervisors_v1(array[pg_temp.who(2)])), 1, 'the published web version''s call still works');
reset role;

-- The other coordinator is away, comes back; a coordinator set for the work and away keeps it.
select pg_temp.away(3, true);
select is(pg_temp.sup(1), 'PCONE>nobody (all_unavailable)', 'the other coordinator away: coverage required, never the doer themselves');
select is(pg_temp.sup(4), 'PCONE>nobody (all_unavailable), SELLER>PCONE', 'the seller''s part still has the coordinator who is there');
select pg_temp.away(3, false);
select is(pg_temp.sup(1), 'PCONE>PCTWO', 'back again');
select pg_temp.away(2, true);
select is(pg_temp.sup(3), 'SELLER>PCTWO', 'a department''s ticked backup steps in as before');
select is(pg_temp.sup(2), 'PCTWO>nobody (all_unavailable)', 'and a coordinator set for this work and away keeps it');
select pg_temp.away(2, false);

-- Taken off the task: the usual coordinator again.
update task_assignees set is_active = false where task_instance_id = '66470000-0000-4000-8000-000000000004' and user_profile_id = pg_temp.who(2);
select is(pg_temp.sup(4), 'SELLER>PCONE', 'without the coordinator on the task, the department decides again');

select * from finish();
rollback;
