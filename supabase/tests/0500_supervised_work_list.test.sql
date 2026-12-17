begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Synthetic fixture: one company (Finance, Sales, HR), one Process Coordinator for Finance + Sales,
-- staff, and an outsider company.
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('49900000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'swl-' || n || '@example.invalid', now(), now()
from generate_series(1, 7) n;
insert into tenants(id, name, slug) values
  ('49910000-0000-4000-8000-000000000001', 'Supervised list', 'supervised-list-0500'),
  ('49910000-0000-4000-8000-000000000002', 'Supervised outsider', 'supervised-outsider-0500');
insert into branches(id, tenant_id, name, code) values
  ('49920000-0000-4000-8000-000000000001', '49910000-0000-4000-8000-000000000001', 'Head office', 'SWL-HO'),
  ('49920000-0000-4000-8000-000000000002', '49910000-0000-4000-8000-000000000002', 'Outsider', 'SWL-OT');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('49930000-0000-4000-8000-000000000001', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', 'Finance', 'SWL-FIN'),
  ('49930000-0000-4000-8000-000000000002', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', 'Sales', 'SWL-SAL'),
  ('49930000-0000-4000-8000-000000000003', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', 'HR', 'SWL-HR'),
  ('49930000-0000-4000-8000-000000000004', '49910000-0000-4000-8000-000000000002', '49920000-0000-4000-8000-000000000002', 'Outsider', 'SWL-OUT');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('49950000-0000-4000-8000-000000000001', '49910000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('49940000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('49900000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  f.tenant::uuid, f.branch::uuid, f.department::uuid, f.name, '00005000' || lpad(f.n::text, 2, '0'), 'swl-' || f.n || '@example.invalid',
  'SWL-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'SWL Super Admin', 'super_admin', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', '49930000-0000-4000-8000-000000000001', null),
  (2, 'SWL Coordinator', 'staff', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', '49930000-0000-4000-8000-000000000001', '49950000-0000-4000-8000-000000000001'),
  (3, 'SWL Finance Staff', 'staff', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', '49930000-0000-4000-8000-000000000001', null),
  (4, 'SWL Sales Staff', 'staff', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', '49930000-0000-4000-8000-000000000002', null),
  (5, 'SWL HR Staff', 'staff', '49910000-0000-4000-8000-000000000001', '49920000-0000-4000-8000-000000000001', '49930000-0000-4000-8000-000000000003', null),
  (6, 'SWL Outsider Admin', 'super_admin', '49910000-0000-4000-8000-000000000002', '49920000-0000-4000-8000-000000000002', '49930000-0000-4000-8000-000000000004', null)
) as f(n, name, role, tenant, branch, department, designation);

create temp table ids(kind text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.task_for(p_doer uuid, p_title text) returns uuid
language plpgsql security definer set search_path = public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id = p_doer;
  return create_manual_task_with_mode_with_audit(jsonb_build_object('title', p_title, 'planned_datetime', now() + interval '2 days', 'priority', 'medium',
    'branch_id', u.branch_id, 'department_id', u.department_id, 'task_type', 'delegation'), array[p_doer], '{}', '[]');
end $$;
grant execute on function pg_temp.task_for(uuid, text) to authenticated;
create function pg_temp.titles(p jsonb) returns text language sql as $$
  select coalesce(string_agg(replace(r->>'title','SWL ',''), ', ' order by r->>'title'), '') from jsonb_array_elements(p->'rows') r
$$;
grant execute on function pg_temp.titles(jsonb) to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);

-- The super admin maps the coordinator to Finance + Sales.
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('49940000-0000-4000-8000-000000000002', null,
  '[{"department_id":"49930000-0000-4000-8000-000000000001","responsibility":"primary"},{"department_id":"49930000-0000-4000-8000-000000000002","responsibility":"primary"}]')$$,
  'the coordinator covers Finance and Sales');
insert into ids values
  ('sales', pg_temp.task_for('49940000-0000-4000-8000-000000000004', 'SWL Sales call')),
  ('late', pg_temp.task_for('49940000-0000-4000-8000-000000000004', 'SWL Sales late')),
  ('finance', pg_temp.task_for('49940000-0000-4000-8000-000000000003', 'SWL Finance invoice')),
  ('hr', pg_temp.task_for('49940000-0000-4000-8000-000000000005', 'SWL HR leave')),
  ('own', pg_temp.task_for('49940000-0000-4000-8000-000000000002', 'SWL Coordinator own work'));

-- Make one task late and one finished (fixture time travel, not a client path).
reset role;
update task_instances set planned_datetime = now() - interval '1 day', due_datetime = now() - interval '1 day', revised_datetime = null
  where id = (select id from ids where kind = 'late');
update task_instances set status = 'completed', actual_datetime = now() where id = (select id from ids where kind = 'finance');
update task_instances set description = E'Count the trays.\nPhotograph them.'
  where id = (select id from ids where kind = 'late');
insert into task_checklists(task_instance_id, item_text, is_required, is_completed, sort_order)
select id, 'Count trays', true, true, 0 from ids where kind = 'late'
union all
select id, 'Review the photo', true, false, 1 from ids where kind = 'late';
set local role authenticated;

-- ---------------------------------------------------------------- the coordinator's own list
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000002',true);
select is(pg_temp.titles(get_supervised_work_v1()), 'Sales call, Sales late',
  'Supervising lists open work of the mapped departments only, not HR and not the coordinator''s own task');
select is((get_supervised_work_v1()->>'isCoordinator')::boolean, true, 'the caller is recognised as a coordinator');
select is(get_supervised_work_v1()->'rows'->0->>'title', 'SWL Sales late', 'overdue work is listed first');
select is(get_supervised_work_v1()->'rows'->0->>'doer_names', 'SWL Sales Staff', 'each row names the doer');
select is(get_supervised_work_v1()->'rows'->0->'details',
  jsonb_build_object('assignedBy','SWL Super Admin','description',E'Count the trays.\nPhotograph them.',
    'checklistCompleted',1,'checklistTotal',2,'requiresUpload',true,'requiresForm',false),
  'supervision retains the recorded assigner, description and task requirements');
select is(get_supervised_work_v1()->'counts', '{"open": 2, "today": 0, "overdue": 1, "no_date": 0, "upcoming": 1, "completed": 1, "escalated": 0, "needs_follow_up": 2}'::jsonb,
  'counts split open work by when it is due and keep finished work apart');
select is(pg_temp.titles(get_supervised_work_v1('{"view":"overdue"}')), 'Sales late', 'Overdue view');
select is(pg_temp.titles(get_supervised_work_v1('{"view":"completed"}')), 'Finance invoice', 'Completed view keeps finished supervised work');
select is(pg_temp.titles(get_supervised_work_v1('{"doer_id":"49940000-0000-4000-8000-000000000003","view":"completed"}')), 'Finance invoice', 'filter by doer');
select is(pg_temp.titles(get_supervised_work_v1('{"query":"call"}')), 'Sales call', 'search by title');
select is(pg_temp.titles(get_supervised_work_v1('{"kind":"fms"}')), '', 'kind filter');
select is(jsonb_array_length(get_supervised_work_v1('{}', 0, 1)->'rows'), 1, 'paging limits rows');
select is((get_supervised_work_v1('{}', 0, 1)->>'total')::int, 2, 'paging keeps the total');

select lives_ok($$select pc_record_activity_v1((select id from ids where kind='sales'), null, null, 'reminder', null)$$, 'the coordinator follows up');
select is(pg_temp.titles(get_supervised_work_v1('{"follow":"needs"}')), 'Sales late', 'Needs follow-up drops work already followed up');
select is(pg_temp.titles(get_supervised_work_v1('{"follow":"followed"}')), 'Sales call', 'Followed up view');
select is((get_supervised_work_v1('{"query":"call"}')->'rows'->0->>'follow_ups')::int, 1, 'the row counts follow-ups');

select throws_ok($$select get_supervised_work_v1('{"view":"nope"}')$$, '22023', null, 'an unknown view is refused');
select throws_ok($$select get_supervised_work_v1('{"extra":"x"}')$$, '22023', null, 'an unknown filter is refused');
select throws_ok($$select get_supervised_work_v1('{}', 0, 500)$$, '22023', null, 'an oversized page is refused');
select throws_ok($$select get_supervised_work_v1('{"coordinator_id":"49940000-0000-4000-8000-000000000001"}')$$, '42501', null,
  'a coordinator cannot read another person''s list');

-- ---------------------------------------------------------------- ordinary staff and viewers
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000004',true);
select is(get_supervised_work_v1()->'rows', '[]'::jsonb, 'a doer supervises nothing');
select is((get_supervised_work_v1()->>'isCoordinator')::boolean, false, 'a doer is not a coordinator');
select throws_ok($$select get_supervised_work_v1('{"coordinator_id":"49940000-0000-4000-8000-000000000002"}')$$, '42501', null,
  'staff cannot read a coordinator''s list');

select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000001',true);
select is(pg_temp.titles(get_supervised_work_v1('{"coordinator_id":"49940000-0000-4000-8000-000000000002"}')), 'Sales call, Sales late',
  'a viewer of all supervision can open a coordinator''s list');
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000006',true);
select throws_ok($$select get_supervised_work_v1('{"coordinator_id":"49940000-0000-4000-8000-000000000002"}')$$, '42501', null,
  'another company cannot read it');

select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select get_supervised_work_v1()$$, null, null, 'signed-out callers are refused');
reset role;
select ok(not has_function_privilege('anon', 'get_supervised_work_v1(jsonb,integer,integer)', 'execute'), 'anon cannot call it');

-- Coordinator completion requires explicit confirmation and the current assignment.
update task_instances set source='bulk_import' where id=(select id from ids where kind='late');
insert into task_watchers(tenant_id,task_instance_id,user_profile_id,created_by)
select '49910000-0000-4000-8000-000000000001',id,'49940000-0000-4000-8000-000000000002','49940000-0000-4000-8000-000000000001'
from ids where kind='late';
set local role authenticated;
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000002',true);
select is(get_supervised_work_v1()->'rows'->0->>'canCompleteOnBehalf', 'true',
  'the open task exposes the completion action to its coordinator');
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],false) from ids where kind='late'$$,
  '22023', null, 'an unconfirmed request is refused');
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000003'::uuid],true) from ids where kind='late'$$,
  '22023', null, 'a stale assignment is refused');
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000005'::uuid],true) from ids where kind='hr'$$,
  '42501', null, 'a task outside the coordinator scope is refused');
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000004',true);
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  '42501', null, 'an ordinary doer cannot use the attestation path');
select throws_ok($$select update_task_with_audit(id,'complete') from ids where kind='late'$$,
  '23514', 'A required upload is missing', 'the ordinary completion still requires proof');
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000001',true);
select is(get_supervised_work_v1('{"coordinator_id":"49940000-0000-4000-8000-000000000002"}')->'rows'->0->>'canCompleteOnBehalf', 'false',
  'permission to view other coordinators does not grant completion');
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  '42501', null, 'a viewer of all supervision cannot attest for another coordinator');
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000006',true);
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  '42501', null, 'another tenant cannot attest');
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000002',true);
reset role;
update user_profiles set is_login_enabled=false where id='49940000-0000-4000-8000-000000000002';
set local role authenticated;
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  '42501', null, 'an inactive coordinator cannot attest');
reset role;
select set_config('request.jwt.claim.sub','',true);
update user_profiles set is_login_enabled=true where id='49940000-0000-4000-8000-000000000002';
insert into task_assignees(task_instance_id,user_profile_id,role_at_task)
select id,'49940000-0000-4000-8000-000000000005','doer' from ids where kind='late';
set local role authenticated;
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000002',true);
select is(get_supervised_work_v1()->'rows'->0->>'canCompleteOnBehalf', 'false',
  'a coordinator who supervises only some assignees is not offered completion');
select throws_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid,
    '49940000-0000-4000-8000-000000000005'::uuid],true) from ids where kind='late'$$,
  '42501', null, 'the completion request cannot bypass an unsupervised co-assignee');
reset role;
select set_config('request.jwt.claim.sub','',true);
delete from task_assignees where task_instance_id=(select id from ids where kind='late')
  and user_profile_id='49940000-0000-4000-8000-000000000005';
set local role authenticated;
select set_config('request.jwt.claim.sub','49900000-0000-4000-8000-000000000002',true);
select lives_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  'a coordinator who is also In Loop can attest to imported work without uploaded proof or checklist ticks');
select is(pg_temp.titles(get_supervised_work_v1('{"view":"completed"}')), 'Finance invoice, Sales late',
  'the task appears in the completed view after attestation');
select lives_ok($$select pc_complete_task_on_behalf_v1(id,array['49940000-0000-4000-8000-000000000004'::uuid],true) from ids where kind='late'$$,
  'retrying a completed attestation is safe');
reset role;
select is((select completion_mode from task_instances where id=(select id from ids where kind='late')), 'on_behalf',
  'completion is attributed on behalf of the doer');
select is((select completed_by from task_instances where id=(select id from ids where kind='late')),
  '49940000-0000-4000-8000-000000000002'::uuid, 'task records the person who confirmed');
select is((select count(*) from task_checklists where task_instance_id=(select id from ids where kind='late') and is_completed),
  1::bigint, 'attestation does not tick missing checklist items');
select is((select count(*) from audit_logs where record_id=(select id from ids where kind='late') and action='task_complete_on_behalf'
  and new_value->>'completion_source'='coordinator_attestation'), 1::bigint, 'one audited attestation is recorded');
select ok(not has_function_privilege('anon', 'pc_complete_task_on_behalf_v1(uuid,uuid[],boolean)', 'execute'), 'anon cannot attest');
select ok(not has_function_privilege('service_role', 'pc_complete_task_on_behalf_v1(uuid,uuid[],boolean)', 'execute'), 'service role cannot attest');

select * from finish();
rollback;
