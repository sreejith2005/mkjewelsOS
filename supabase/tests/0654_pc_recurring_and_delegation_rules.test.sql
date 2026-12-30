-- 0654: Process Coordinators for recurring tasks and delegations (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('65200000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'ptr-' || n || '@example.invalid', now(), now()
from generate_series(1, 9) n;
insert into tenants(id, name, slug) values ('65210000-0000-4000-8000-000000000001', 'Task rules', 'pc-task-rules-0654'),
  ('65210000-0000-4000-8000-000000000002', 'Other company', 'pc-task-rules-0654-b');
insert into branches(id, tenant_id, name, code) values
  ('65220000-0000-4000-8000-000000000001', '65210000-0000-4000-8000-000000000001', 'Head office', 'PTR-HO'),
  ('65220000-0000-4000-8000-000000000002', '65210000-0000-4000-8000-000000000002', 'Elsewhere', 'PTR-EL');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('65230000-0000-4000-8000-000000000001', '65210000-0000-4000-8000-000000000001', null, 'Sales', 'PTR-SAL'),
  ('65230000-0000-4000-8000-000000000002', '65210000-0000-4000-8000-000000000001', null, 'Office', 'PTR-OFF'),
  ('65230000-0000-4000-8000-000000000003', '65210000-0000-4000-8000-000000000001', null, 'Leadership', 'PTR-LEA'),
  ('65230000-0000-4000-8000-000000000004', '65210000-0000-4000-8000-000000000002', null, 'Elsewhere', 'PTR-OTH');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('65250000-0000-4000-8000-000000000001', '65210000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('65240000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('65200000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  ('65210000-0000-4000-8000-00000000000' || f.t)::uuid, ('65220000-0000-4000-8000-00000000000' || f.t)::uuid, ('65230000-0000-4000-8000-00000000000' || f.dep)::uuid,
  f.name, '00065400' || lpad(f.n::text, 2, '0'), 'ptr-' || f.n || '@example.invalid', 'PTR-' || f.n, f.role::user_role,
  case when f.pc then '65250000-0000-4000-8000-000000000001'::uuid end, 'active', 'active', true, '{}'
from (values (1, 'Zzq Admin', 'super_admin', 2, false, 1), (2, 'ZZQDEPT PC', 'staff', 2, true, 1), (3, 'ZZQRULE PC', 'staff', 2, true, 1),
  (4, 'ZZQBACKUP PC', 'staff', 2, true, 1), (5, 'ZZQ DIRECTOR', 'admin', 3, false, 1), (6, 'Zzq Seller', 'staff', 1, false, 1),
  (7, 'Zzq Clerk', 'staff', 2, false, 1), (8, 'Zzq Other Admin', 'super_admin', 4, false, 2), (9, 'Zzq Boss', 'admin', 3, false, 1)) as f(n, name, role, dep, pc, t);

insert into task_templates(id, tenant_id, title, default_assignee_type, default_assignee_user_id, created_by) values
  ('65260000-0000-4000-8000-000000000001', '65210000-0000-4000-8000-000000000001', 'Zzq Daily', 'specific_user', '65240000-0000-4000-8000-000000000006', '65240000-0000-4000-8000-000000000005');

create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '65200000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
-- One open task: who gave it, who does it, recurring or not, its source.
create function pg_temp.task(n int, giver int, doer int, recurring boolean default false, src text default 'manual') returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := ('65270000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid; d uuid := ('65240000-0000-4000-8000-0000000000' || lpad(doer::text, 2, '0'))::uuid;
begin
  insert into task_instances(id, tenant_id, branch_id, department_id, task_type, title, status, planned_datetime, source, created_by, task_template_id, scheduled_date)
  select v, u.tenant_id, u.branch_id, u.department_id, case when recurring then 'checklist' else 'delegation' end::task_type, 'Zzq task ' || n, 'pending', now() + interval '1 day',
    case when recurring then 'checklist' else src end, ('65240000-0000-4000-8000-0000000000' || lpad(giver::text, 2, '0'))::uuid,
    case when recurring then '65260000-0000-4000-8000-000000000001'::uuid end, current_date + n from user_profiles u where u.id = d;
  insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, d, 'doer', true, true);
  return v;
end $$;
create function pg_temp.sup(n int) returns text language sql security definer set search_path = public as $$
  select coalesce(string_agg(coalesce(u.employee_code, 'NONE') || ':' || w.origin, ', ' order by u.employee_code), '') from work_supervisions w
  left join user_profiles u on u.id = w.coordinator_id where w.task_instance_id = ('65270000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid and w.ended_at is null $$;
create function pg_temp.away(n int, is_away boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from user_availability where user_profile_id = ('65240000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid;
  if is_away then insert into user_availability(tenant_id, user_profile_id, date, status) values ('65210000-0000-4000-8000-000000000001',
    ('65240000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, (now() at time zone 'Asia/Kolkata')::date, 'absent'); end if;
  perform pc_enqueue_coordinator('65210000-0000-4000-8000-000000000001', ('65240000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'test');
  perform pc_process_sync_queue(1000);
end $$;
grant execute on function pg_temp.act(int), pg_temp.task(int, int, int, boolean, text), pg_temp.sup(int), pg_temp.away(int, boolean) to authenticated, anon;

select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select pg_temp.act(1);
select lives_ok($$select pc_save_department_responsibilities_v1('65240000-0000-4000-8000-000000000002', null,
  '[{"department_id":"65230000-0000-4000-8000-000000000001"},{"department_id":"65230000-0000-4000-8000-000000000002"},{"department_id":"65230000-0000-4000-8000-000000000003"}]')$$, 'one coordinator has every department');
-- 1 recurring, Sales. 2 given by the Director to Sales. 3 given by the Admin to Sales. 4 a CRM task the Director made. 5 given by the Director to
-- the clerk. 6 recurring, Leadership. 7 recurring work of the rule's own coordinator. 8 given by the Director to the rule's coordinator.
select pg_temp.task(1, 5, 6, true), pg_temp.task(2, 5, 6), pg_temp.task(3, 1, 6), pg_temp.task(4, 5, 6, false, 'crm'), pg_temp.task(5, 5, 7), pg_temp.task(6, 5, 5, true),
  pg_temp.task(7, 1, 3, true), pg_temp.task(8, 5, 3);
select is((select string_agg(pg_temp.sup(n), ' | ' order by n) from generate_series(1, 8) n),
  'PTR-2:department | PTR-2:department | PTR-2:department | PTR-2:department | PTR-2:department | PTR-2:department | PTR-2:department | PTR-2:department', 'before: every task by department');

-- ------------------------------------------------------------------ who may do it
select pg_temp.act(6);
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[]')$$, '42501', null, 'staff cannot set the rules');
select pg_temp.act(3);
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000005"}]')$$, '42501', null, 'a coordinator cannot give themselves a Director''s delegations');
select pg_temp.act(8);
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[]')$$, '42501', null, 'another company cannot reach the coordinator');
reset role; set local role anon;
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[]')$$, '42501', null, 'nor anyone signed out');
reset role; set local role service_role;
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[]')$$, '42501', null, 'nor the service role: a person must be named');
reset role; set local role authenticated;
select throws_ok($$select pc_resolve_supervisors(null, null, null, now())$$, '42501', null, 'the resolver is not callable by clients');
select throws_ok($$select pc_enqueue_task_rule(null, 'recurring', '{}', 'x')$$, '42501', null, 'nor its queue');
select throws_ok($$select * from pc_responsibilities$$, '42501', null, 'nor the table');
select pg_temp.act(1);
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'everything', '[]')$$, '22023', null, 'only the known kinds');
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[{"id":"x"}]')$$, '22023', null, 'a bad list is refused');
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000006', 'recurring', '[{"id":"65230000-0000-4000-8000-000000000001"}]')$$, '22023', null, 'only a Process Coordinator can be chosen');
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring', '[{"id":"65230000-0000-4000-8000-000000000004"}]')$$, '42501', null, 'another company''s department is refused');
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000008"}]')$$, '42501', null, 'another company''s person is refused');
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_to', '[{"id":"65240000-0000-4000-8000-000000000003"}]')$$, '22023', null, 'nobody follows up what they are given themselves');

-- ------------------------------------------------------------------ recurring tasks of a department
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring',
  '[{"id":"65230000-0000-4000-8000-000000000001"},{"id":"65230000-0000-4000-8000-000000000002"}]')->>'changed', '2', 'two departments'' recurring tasks go to the other coordinator');
select is(pg_temp.sup(1), 'PTR-3:recurring', 'the rule''s coordinator replaces the department''s');
select is(pg_temp.sup(3), 'PTR-2:department', 'one-time work of the department stays');
select is(pg_temp.sup(6), 'PTR-2:department', 'and another department''s recurring work');
select is(pg_temp.sup(7), 'PTR-2:department', 'a coordinator''s own recurring work goes by department');
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'recurring',
  '[{"id":"65230000-0000-4000-8000-000000000001"},{"id":"65230000-0000-4000-8000-000000000002"}]')->>'changed', '0', 'saving the same again changes nothing');
select pg_temp.task(9, 5, 6, true);
select is(pg_temp.sup(9), 'PTR-3:recurring', 'tomorrow''s occurrence gets the same coordinator');

-- ------------------------------------------------------------------ what a Director delegates
select pg_temp.act(2);
select ok(exists (select 1 from task_instances where id = '65270000-0000-4000-8000-000000000002'), 'the department coordinator sees the Director''s task before');
select pg_temp.act(1);
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000005"}]')->>'queued', '3', 'the Director''s open one-time tasks are looked at again');
select is(pg_temp.sup(2), 'PTR-3:delegation_by', 'what the Director gives Sales goes to the ticked coordinator alone');
select is(pg_temp.sup(5), 'PTR-3:delegation_by', 'whichever department does it');
select is(pg_temp.sup(3), 'PTR-2:department', 'what somebody else gives stays');
select is(pg_temp.sup(4), 'PTR-2:department', 'a CRM task is not a delegation');
select is(pg_temp.sup(1), 'PTR-3:recurring', 'a recurring task is not a delegation, whoever made the schedule');
-- 0664 (owner 2026-12-30): what a coordinator is given themselves goes to another coordinator.
select is(pg_temp.sup(8), 'PTR-2:backup', 'given to that coordinator: another coordinator follows it up');
select pg_temp.act(2);
select is((select count(*)::int from task_instances where id in ('65270000-0000-4000-8000-000000000002', '65270000-0000-4000-8000-000000000005')), 0, 'the other coordinator can no longer open them');
select is(can_read_task('65270000-0000-4000-8000-000000000002'), false, 'nor through a link');
select pg_temp.act(3);
select is((select count(*)::int from task_instances where id in ('65270000-0000-4000-8000-000000000002', '65270000-0000-4000-8000-000000000005')), 2, 'the ticked one can');
select ok(exists (select 1 from jsonb_array_elements(get_supervised_work_v1('{}')->'rows') r where r->>'task_id' = '65270000-0000-4000-8000-000000000002'), 'and has it under Supervising');
reset role;
select is((select pc_task_attestation_doers(t, '65240000-0000-4000-8000-000000000003') from task_instances t where t.id = '65270000-0000-4000-8000-000000000002'),
  array['65240000-0000-4000-8000-000000000006'::uuid], 'and may complete it for the doer, as in their departments');
select is((select pc_task_attestation_doers(t, '65240000-0000-4000-8000-000000000002') from task_instances t where t.id = '65270000-0000-4000-8000-000000000002'), '{}'::uuid[], 'the other one may not');
set local role authenticated;

-- While writing the task.
select pg_temp.act(5);
select is((select string_agg(c->>'name', ',') from jsonb_array_elements(pc_preview_supervisors_v1(array['65240000-0000-4000-8000-000000000006'::uuid])->0->'coordinators') c), 'ZZQRULE PC', 'the Director is told who follows it up');
select pg_temp.act(9);
select is((select string_agg(c->>'name', ',') from jsonb_array_elements(pc_preview_supervisors_v1(array['65240000-0000-4000-8000-000000000006'::uuid])->0->'coordinators') c), 'ZZQDEPT PC', 'somebody else is told their own');
select is((select string_agg(c->>'name', ',') from jsonb_array_elements(pc_preview_supervisors_v1(array['65240000-0000-4000-8000-000000000006'::uuid], true)->0->'coordinators') c), 'ZZQRULE PC', 'and a recurring task goes by its rule');

-- ------------------------------------------------------------------ what a person is given
select pg_temp.act(1);
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000004', 'delegation_to', '[{"id":"65240000-0000-4000-8000-000000000006"}]')->>'changed', '1', 'the seller''s delegations go to a third coordinator');
select is(pg_temp.sup(3), 'PTR-4:delegation_to', 'what the seller is given');
select is(pg_temp.sup(2), 'PTR-3:delegation_by', 'the person who gave it decides first');
select is(pg_temp.sup(1), 'PTR-3:recurring', 'the seller''s recurring work keeps its rule');
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000004', 'delegation_to', '[]')->>'changed', '1', 'taken away again');
select is(pg_temp.sup(3), 'PTR-2:department', 'the department''s coordinator is back');
select lives_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000002', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000002"}]')$$, 'a coordinator may follow up what they give themselves');

-- ------------------------------------------------------------------ away
select pg_temp.away(3, true);
select is(pg_temp.sup(2), 'NONE:uncovered', 'away without a backup: coverage required, never the department''s coordinator');
select is(pg_temp.sup(1), 'NONE:uncovered', 'the same for recurring work');
select lives_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000004', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000005","responsibility":"backup"}]')$$, 'a backup for the Director');
select is(pg_temp.sup(2), 'PTR-4:backup', 'the ticked backup steps in');
select pg_temp.away(3, false);
select is(pg_temp.sup(2), 'PTR-3:delegation_by', 'and steps back');
select is(pg_temp.sup(1), 'PTR-3:recurring', 'recurring work comes back too');

-- ------------------------------------------------------------------ with the other rules
select lives_ok($$select pc_add_responsibility_v1('{"scope_kind":"employee","coordinator_id":"65240000-0000-4000-8000-000000000004","employee_id":"65240000-0000-4000-8000-000000000006"}')$$, 'an employee rule for the seller');
select is(pg_temp.sup(1), 'PTR-4:employee', 'one person''s rule comes before the department''s recurring rule');
select is(pg_temp.sup(2), 'PTR-3:delegation_by', 'but not before what a Director gives');
select is(pc_save_department_responsibilities_v1('65240000-0000-4000-8000-000000000003', null, '[]')->>'removed', '0', 'the Departments list leaves the new rules alone');

-- ------------------------------------------------------------------ the screen
select is((select d->'open_recurring' from jsonb_array_elements(pc_get_management_v1()->'departments') d where d->>'name' = 'Sales'), '2', 'open recurring tasks of a department');
select is((select jsonb_build_array(e->'given', e->'received') from jsonb_array_elements(pc_get_management_v1()->'employees') e where e->>'name' = 'ZZQ DIRECTOR'), '[3, 0]', 'open tasks a person gave and was given');
select is((select count(*)::int from jsonb_array_elements(pc_get_management_v1()->'history') h where h->>'action' = 'pc_delegation_rules_saved'), 5, 'every change is in History');
select is((select h->'new_value'->'rules'->0->>'name' from jsonb_array_elements(pc_get_management_v1()->'history') h where h->>'action' = 'pc_recurring_rules_saved' limit 1), 'Office', 'with names');

-- A coordinator who left: their list can still be emptied, not extended.
reset role;
update user_profiles set account_status = 'inactive', is_login_enabled = false where id = '65240000-0000-4000-8000-000000000003';
select pc_process_sync_queue(1000);
select is(pg_temp.sup(2), 'PTR-4:backup', 'the coordinator left: the backup');
set local role authenticated;
select throws_ok($$select pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_by', '[{"id":"65240000-0000-4000-8000-000000000005"},{"id":"65240000-0000-4000-8000-000000000009"}]')$$, '22023', null, 'nothing new for someone who left');
select is(pc_save_task_rules_v1('65240000-0000-4000-8000-000000000003', 'delegation_by', '[]')->>'changed', '1', 'their list can be emptied');
select is(pg_temp.sup(5), 'PTR-2:department', 'nobody ticked but a backup: by department again');

select * from finish();
rollback;
