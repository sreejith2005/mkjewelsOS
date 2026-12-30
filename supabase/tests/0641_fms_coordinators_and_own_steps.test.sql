-- 0641: Process Coordinators per FMS workflow, and a coordinator's own FMS steps (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('63700000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'fco-' || n || '@example.invalid', now(), now()
from generate_series(1, 7) n;
insert into tenants(id, name, slug) values ('63710000-0000-4000-8000-000000000001', 'FMS coordinators', 'fms-coordinators-0641'),
  ('63710000-0000-4000-8000-000000000002', 'Other company', 'fms-coordinators-0641-b');
insert into branches(id, tenant_id, name, code) values
  ('63720000-0000-4000-8000-000000000001', '63710000-0000-4000-8000-000000000001', 'Head office', 'FCO-HO'),
  ('63720000-0000-4000-8000-000000000002', '63710000-0000-4000-8000-000000000002', 'Elsewhere', 'FCO-EL');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('63730000-0000-4000-8000-000000000001', '63710000-0000-4000-8000-000000000001', '63720000-0000-4000-8000-000000000001', 'Sales', 'FCO-SAL'),
  ('63730000-0000-4000-8000-000000000002', '63710000-0000-4000-8000-000000000001', '63720000-0000-4000-8000-000000000001', 'Office', 'FCO-OFF'),
  ('63730000-0000-4000-8000-000000000003', '63710000-0000-4000-8000-000000000002', '63720000-0000-4000-8000-000000000002', 'Office', 'FCO-OTH');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('63750000-0000-4000-8000-000000000001', '63710000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('63740000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('63700000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  ('63710000-0000-4000-8000-00000000000' || f.t)::uuid, ('63720000-0000-4000-8000-00000000000' || f.t)::uuid, ('63730000-0000-4000-8000-00000000000' || f.dep)::uuid,
  f.name, '00064100' || lpad(f.n::text, 2, '0'), 'fco-' || f.n || '@example.invalid', 'FCO-' || f.n, f.role::user_role,
  case when f.pc then '63750000-0000-4000-8000-000000000001'::uuid end, 'active', 'active', true, '{}'
from (values (1, 'Zzq Admin', 'super_admin', 2, false, 1), (2, 'Zzq Dept Pc', 'staff', 2, true, 1), (3, 'Zzq Sales', 'staff', 1, false, 1),
  (4, 'Zzq Flow Pc', 'staff', 2, true, 1), (5, 'Zzq Backup Pc', 'staff', 2, true, 1), (6, 'Zzq Other Admin', 'super_admin', 3, false, 2)) as f(n, name, role, dep, pc, t);

insert into fms_flows(id, tenant_id, name, status, family_id, version, is_active, created_by)
select ('63760000-0000-4000-8000-00000000000' || n)::uuid, '63710000-0000-4000-8000-000000000001', 'Zzq Flow ' || n, 'draft',
  ('63760000-0000-4000-8000-00000000000' || n)::uuid, 1, true, '63740000-0000-4000-8000-000000000001' from generate_series(1, 3) n;
insert into fms_stages(id, fms_flow_id, name, step_type, sort_order, stage_key)
select ('63770000-0000-4000-8000-00000000000' || n)::uuid, ('63760000-0000-4000-8000-00000000000' || n)::uuid, 'Do it', 'task', 1, 'do_it' from generate_series(1, 3) n;
update fms_flows set status = 'published' where tenant_id = '63710000-0000-4000-8000-000000000001' and name <> 'Zzq Flow 3';

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '63700000-0000-4000-8000-000000000001', true);
select lives_ok($$select pc_save_department_responsibilities_v1('63740000-0000-4000-8000-000000000002', null,
  '[{"department_id":"63730000-0000-4000-8000-000000000001"}]')$$, 'the department coordinator covers Sales');
reset role;

-- Runs: 1 and 2 of flow 1 for Sales, 3 of flow 2 for Sales, 4 of flow 1 done by the flow coordinator, due next week,
-- 5 of flow 1 moved past that step.
insert into fms_instances(id, tenant_id, branch_id, fms_flow_id, flow_family_id, reference_number, title, started_by)
select ('63780000-0000-4000-8000-00000000000' || r.n)::uuid, '63710000-0000-4000-8000-000000000001', '63720000-0000-4000-8000-000000000001',
  ('63760000-0000-4000-8000-00000000000' || r.f)::uuid, ('63760000-0000-4000-8000-00000000000' || r.f)::uuid, 'ZZQ-' || r.n, 'Zzq run ' || r.n, '63740000-0000-4000-8000-000000000001'
from (values (1, 1), (2, 1), (3, 2), (4, 1), (5, 1)) r(n, f);
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, outcome, assigned_to, planned_datetime)
select ('63790000-0000-4000-8000-00000000000' || r.n)::uuid, ('63780000-0000-4000-8000-00000000000' || r.n)::uuid, ('63770000-0000-4000-8000-00000000000' || r.f)::uuid,
  r.st::task_status, r.outcome, array[('63740000-0000-4000-8000-00000000000' || r.who)::uuid], now() + r.due::interval
from (values (1, 1, 3, 'in_progress', null, '-2 days'), (2, 1, 3, 'in_progress', null, '3 days'), (3, 2, 3, 'in_progress', null, '-2 days'),
  (4, 1, 4, 'in_progress', null, '9 days'), (5, 1, 4, 'blocked', 'workflow_closed', '1 day')) r(n, f, who, st, outcome, due);
insert into fms_instance_stage_assignees(tenant_id, fms_instance_stage_id, user_profile_id)
select '63710000-0000-4000-8000-000000000001', s.id, s.assigned_to[1] from fms_instance_stages s
where s.id::text like '63790000%' and not exists (select 1 from fms_instance_stage_assignees a where a.fms_instance_stage_id = s.id);

create function pg_temp.sup(n int) returns text language sql security definer set search_path = public as $$
  select coalesce(string_agg(coalesce(u.employee_code, 'NONE') || ':' || w.origin, ', ' order by u.employee_code), '') from work_supervisions w
  left join user_profiles u on u.id = w.coordinator_id where w.fms_instance_stage_id = ('63790000-0000-4000-8000-00000000000' || n)::uuid and w.ended_at is null $$;
create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '63700000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
select is(pg_temp.sup(1), 'FCO-2:department', 'before: the department coordinator');
-- 0664 (owner 2026-12-30): a coordinator's own step goes to another coordinator.
select is(pg_temp.sup(4), 'FCO-2:backup', 'before: a coordinator''s own step goes to the other coordinator');

-- ------------------------------------------------------------------ who may do it
set local role authenticated;
select pg_temp.act(3);
select throws_ok($$select pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001', '[]')$$, '42501', null, 'staff cannot set a workflow''s coordinators');
select throws_ok($$select pc_get_flow_coordinators_v1('63760000-0000-4000-8000-000000000001')$$, '42501', null, 'staff cannot read them');
select throws_ok($$select pc_save_workflow_responsibilities_v1('63740000-0000-4000-8000-000000000004', '[]')$$, '42501', null, 'nor from Users');
select pg_temp.act(4);
select throws_ok($$select pc_save_workflow_responsibilities_v1('63740000-0000-4000-8000-000000000004', '[]')$$, '42501', null, 'a coordinator cannot choose their own workflows');
select pg_temp.act(6);
select throws_ok($$select pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001', '[]')$$, '42501', null, 'another company cannot reach the workflow');
reset role; set local role anon;
select throws_ok($$select pc_get_flow_coordinators_v1('63760000-0000-4000-8000-000000000001')$$, '42501', null, 'nor anyone signed out');
reset role; set local role authenticated;

-- ------------------------------------------------------------------ from the workflow
select pg_temp.act(1);
select is((select jsonb_agg(c->>'responsibility') from jsonb_array_elements(pc_get_flow_coordinators_v1('63760000-0000-4000-8000-000000000001')->'coordinators') c),
  '[null,null,null]'::jsonb, 'every coordinator is offered, none chosen yet');
select throws_ok($$select pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001', '[{"coordinator_id":"63740000-0000-4000-8000-000000000003"}]')$$,
  '22023', null, 'only a Process Coordinator can be chosen');
select throws_ok($$select pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001', '[{"coordinator_id":"x"}]')$$, '22023', null, 'a bad list is refused');
select is(pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001',
  '[{"coordinator_id":"63740000-0000-4000-8000-000000000004","responsibility":"primary"}]')->>'changed', '1', 'the workflow gets its coordinator');
select is(pg_temp.sup(1), 'FCO-4:workflow', 'the workflow''s coordinator replaces the department one');
select is(pg_temp.sup(2), 'FCO-4:workflow', 'on every open step');
select is(pg_temp.sup(3), 'FCO-2:department', 'another workflow keeps the department rule');
select is(pg_temp.sup(4), 'FCO-2:backup', 'and never to themselves');
select is(pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001',
  '[{"coordinator_id":"63740000-0000-4000-8000-000000000004","responsibility":"primary"}]')->>'changed', '0', 'saving the same again changes nothing');

-- The same rows are seen and changed from Users.
select is((select string_agg(r->>'coordinator_id', ',') from jsonb_array_elements(pc_get_management_v1()->'responsibilities') r where r->>'scope_kind' = 'workflow'),
  '63740000-0000-4000-8000-000000000004', 'Users shows the choice made in the workflow');
select is((select jsonb_object_agg(f->>'name', f->'open_steps') from jsonb_array_elements(pc_get_management_v1()->'flows') f),
  '{"Zzq Flow 1": 3, "Zzq Flow 2": 1, "Zzq Flow 3": 0}'::jsonb, 'workflows are listed with the open steps, a draft too');
select is(pc_save_workflow_responsibilities_v1('63740000-0000-4000-8000-000000000005',
  '[{"flow_family_id":"63760000-0000-4000-8000-000000000001","responsibility":"backup"},{"flow_family_id":"63760000-0000-4000-8000-000000000003"}]')->>'changed', '2', 'ticks from Users');
select is((select c->>'responsibility' from jsonb_array_elements(pc_get_flow_coordinators_v1('63760000-0000-4000-8000-000000000001')->'coordinators') c
  where c->>'id' = '63740000-0000-4000-8000-000000000005'), 'backup', 'and the workflow shows them');
select is(pg_temp.sup(1), 'FCO-4:workflow', 'a backup waits while the coordinator is there');
select is(pg_temp.sup(4), 'FCO-5:backup', 'and follows up the coordinator''s own step');
select throws_ok($$select pc_save_workflow_responsibilities_v1('63740000-0000-4000-8000-000000000005', '[{"flow_family_id":"63760000-0000-4000-8000-0000000000ff"}]')$$,
  '42501', null, 'an unknown workflow is refused');

-- Away: the workflow's backup, then the department.
reset role;
insert into user_availability(tenant_id, user_profile_id, date, status) values
  ('63710000-0000-4000-8000-000000000001', '63740000-0000-4000-8000-000000000004', (now() at time zone 'Asia/Kolkata')::date, 'absent');
select pc_enqueue_coordinator('63710000-0000-4000-8000-000000000001', '63740000-0000-4000-8000-000000000004', 'test'); select pc_process_sync_queue(1000);
select is(pg_temp.sup(1), 'FCO-5:backup', 'coordinator away: the workflow''s backup');
insert into user_availability(tenant_id, user_profile_id, date, status) values
  ('63710000-0000-4000-8000-000000000001', '63740000-0000-4000-8000-000000000005', (now() at time zone 'Asia/Kolkata')::date, 'absent');
select pc_enqueue_coordinator('63710000-0000-4000-8000-000000000001', '63740000-0000-4000-8000-000000000004', 'test'); select pc_process_sync_queue(1000);
select is(pg_temp.sup(1), 'FCO-2:department', 'both away: the department coordinator');
delete from user_availability where tenant_id = '63710000-0000-4000-8000-000000000001';
select pc_enqueue_coordinator('63710000-0000-4000-8000-000000000001', '63740000-0000-4000-8000-000000000004', 'test'); select pc_process_sync_queue(1000);
select is(pg_temp.sup(1), 'FCO-4:workflow', 'back again: the workflow''s coordinator');

-- ------------------------------------------------------------------ the coordinator's Home
set local role authenticated; select pg_temp.act(4);
create temp table home as select get_pc_home_work_v1('today', 30) j;
select is((select j->'categories'->'fms'->>'total' from home), '2', 'Today: the late step they follow up and their own step due next week');
select is((select j->'categories'->'fms'->>'mine' from home), '1', 'their own is counted');
select is((select j->'rows'->0->>'stage_id' from home), '63790000-0000-4000-8000-000000000004', 'and comes first');
select is((select (j->'tabs'->>'today') || '/' || (j->'summary'->>'total') || '/' || (j->'summary'->>'pending') || '/' || (j->'summary'->>'overdue') from home), '2/2/1/1', 'the tab and the figures agree');
select is(get_pc_home_work_v1('overdue', 30)->'categories'->'fms'->>'total', '1', 'Overdue holds only late work');
select is((select string_agg((f->>'name') || '=' || (f->>'total'), ',' order by f->>'name') from jsonb_array_elements(get_pc_work_list_v1('{"category":"fms","view":"overdue"}')->'flows') f),
  'Zzq Flow 1=1', 'the list names the workflow');
select is(get_pc_work_list_v1('{"category":"fms","view":"today","follow":"mine"}')->>'total', '1', 'Your own tasks opens it');
select is((select jsonb_agg(s->>'stage_id') from jsonb_array_elements(get_home_summary()->'fms_stages') s), '["63790000-0000-4000-8000-000000000004"]'::jsonb,
  'Home lists the waiting step and not the one its run moved past');
select pg_temp.act(5);
select is((select string_agg(f->>'name', ',' order by f->>'name') from jsonb_array_elements(get_pc_work_list_v1('{"category":"fms","view":"today"}')->'flows') f),
  'Zzq Flow 1,Zzq Flow 3', 'a workflow given to a coordinator shows before it has work');

-- ------------------------------------------------------------------ taking it away
select pg_temp.act(1);
select is(pc_save_flow_coordinators_v1('63760000-0000-4000-8000-000000000001', '[]')->>'changed', '2', 'unticked');
select is(pg_temp.sup(1), 'FCO-2:department', 'the department rule is back');
reset role;
select is((select count(*)::int from audit_logs where tenant_id = '63710000-0000-4000-8000-000000000001' and action in ('pc_flow_coordinators_saved', 'pc_workflow_responsibilities_saved')), 3, 'each change is recorded');
select * from finish();
rollback;
