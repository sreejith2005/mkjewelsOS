-- 0599: delegation review by the delegator, follow-up notes, revised dates, the "All" lists and the
-- report counts (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('59900000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'pcf-' || n || '@example.invalid', now(), now()
from generate_series(1, 5) n;
insert into tenants(id, name, slug) values ('59910000-0000-4000-8000-000000000001', 'PC follow-ups', 'pc-follow-ups-0599');
insert into branches(id, tenant_id, name, code) values
  ('59920000-0000-4000-8000-000000000001', '59910000-0000-4000-8000-000000000001', 'Head office', 'PCF-HO');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('59930000-0000-4000-8000-000000000001', '59910000-0000-4000-8000-000000000001', '59920000-0000-4000-8000-000000000001', 'Sales', 'PCF-SAL'),
  ('59930000-0000-4000-8000-000000000002', '59910000-0000-4000-8000-000000000001', '59920000-0000-4000-8000-000000000001', 'Office', 'PCF-OFF');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('59950000-0000-4000-8000-000000000001', '59910000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('59940000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('59900000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  '59910000-0000-4000-8000-000000000001', '59920000-0000-4000-8000-000000000001', f.department::uuid, f.name, '00059900' || lpad(f.n::text, 2, '0'),
  'pcf-' || f.n || '@example.invalid', 'PCF-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'PCF Super Admin', 'super_admin', '59930000-0000-4000-8000-000000000002', null),
  (2, 'PCF Coordinator', 'staff', '59930000-0000-4000-8000-000000000002', '59950000-0000-4000-8000-000000000001'),
  (3, 'PCF Sales Staff', 'staff', '59930000-0000-4000-8000-000000000001', null),
  (4, 'PCF Manager', 'manager', '59930000-0000-4000-8000-000000000002', null)
) as f(n, name, role, department, designation);

create temp table ids(kind text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.task_for(p_doer uuid, p_title text, p_type text, p_watchers uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id = p_doer;
  return create_manual_task_with_mode_with_audit(jsonb_build_object('title', p_title, 'planned_datetime', now() + interval '2 days', 'priority', 'medium',
    'branch_id', u.branch_id, 'department_id', u.department_id, 'task_type', p_type), array[p_doer], p_watchers,
    case when p_type = 'checklist' then '[{"item_text":"Check","is_required":true,"sort_order":0}]'::jsonb else '[]'::jsonb end);
end $$;
grant execute on function pg_temp.task_for(uuid, text, text, uuid[]) to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('59940000-0000-4000-8000-000000000002', null,
  '[{"department_id":"59930000-0000-4000-8000-000000000001","responsibility":"primary"}]')$$, 'the coordinator covers Sales');

-- The manager delegates to Sales with the coordinator In Loop.
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000004',true);
insert into ids values
  ('quote', pg_temp.task_for('59940000-0000-4000-8000-000000000003', 'PCF Send quotation', 'delegation', array['59940000-0000-4000-8000-000000000002'::uuid])),
  ('check', pg_temp.task_for('59940000-0000-4000-8000-000000000003', 'PCF Daily cash', 'checklist'));

-- ------------------------------------------------------------------ 1. review by the delegator
select is((select verification_status::text from task_instances where id = (select id from ids where kind = 'quote')), 'pending',
  'delegated work is reviewed by the person who delegated it');
select is((select verification_status::text from task_instances where id = (select id from ids where kind = 'check')), 'not_required',
  'checklist work needs no review');
reset role;
update task_instances set status = 'completed', actual_datetime = now() where id = (select id from ids where kind = 'quote');
set local role authenticated;
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000002',true);
select throws_ok($$select verify_recurring_task_with_audit((select id from ids where kind = 'quote'), 'verified', '')$$, '42501', null,
  'the coordinator In Loop cannot approve');
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000004',true);
select is((get_my_delegated_work()->>'review_pending')::int, 1, 'Delegated by you counts work waiting for review');
select is((select (r->>'review_pending')::boolean from jsonb_array_elements(get_my_delegated_work()->'rows') r where r->>'title' = 'PCF Send quotation'), true,
  'the row is marked as waiting for review');
select lives_ok($$select verify_recurring_task_with_audit((select id from ids where kind = 'quote'), 'verified', '')$$, 'the delegator approves');
select is((get_my_delegated_work()->>'review_pending')::int, 0, 'nothing waits after approval');
select is((select status::text from task_instances where id = (select id from ids where kind = 'quote')), 'completed', 'the work stays completed');

-- -------------------------------------------------------------------- 2-3. follow-ups and revise
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000004',true);
insert into ids values ('late', pg_temp.task_for('59940000-0000-4000-8000-000000000003', 'PCF Collect payment', 'delegation', array['59940000-0000-4000-8000-000000000002'::uuid]));
reset role;
update task_instances set planned_datetime = now() - interval '1 day', due_datetime = now() - interval '1 day' where id = (select id from ids where kind = 'late');
set local role authenticated;
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000002',true);
select throws_ok($$select pc_record_activity_v1((select id from ids where kind = 'late'), null, null, 'follow_up')$$, '22023', null,
  'a follow-up needs a note');
select is(pc_record_activity_v1((select id from ids where kind = 'late'), null, null, 'follow_up', 'Called; customer pays tomorrow'), 1, 'the coordinator records a follow-up with a note');
select is(jsonb_array_length((select r->'follow_ups_today' from jsonb_array_elements(get_pc_home_work_v1('overdue')->'rows') r where r->>'title' = 'PCF Collect payment')), 1,
  'the follow-up shows with its time and note');
select is((select r->'follow_ups_today'->0->>'remark' from jsonb_array_elements(get_pc_home_work_v1('overdue')->'rows') r where r->>'title' = 'PCF Collect payment'),
  'Called; customer pays tomorrow', 'the note is kept');

select throws_ok($$select pc_revise_task_v1((select id from ids where kind = 'late'), now() + interval '1 day', '')$$, '22023', null, 'a revision needs a reason');
select throws_ok($$select pc_revise_task_v1((select id from ids where kind = 'late'), now() - interval '1 hour', 'More time')$$, '22023', null, 'a revised date must be in the future');
select throws_ok($$select pc_revise_task_v1((select id from ids where kind = 'check'), now() + interval '1 day', 'More time')$$, '22023', null, 'only delegated tasks are revised here');
select lives_ok($$select pc_revise_task_v1((select id from ids where kind = 'late'), now() + interval '1 day', 'Customer travelling')$$,
  'the coordinator In Loop revises the due date');
select ok((select revised_datetime > now() from task_instances where id = (select id from ids where kind = 'late')), 'the due date moved');
select is((select r->>'bucket' from jsonb_array_elements(get_pc_home_work_v1('overall')->'rows') r where r->>'title' = 'PCF Collect payment'), 'upcoming',
  'revised work is no longer overdue');
select is((select (r->>'revisions')::int from jsonb_array_elements(get_pc_home_work_v1('overall')->'rows') r where r->>'title' = 'PCF Collect payment'), 1,
  'the revision is counted');
reset role;
select ok(exists(select 1 from notification_events e where e.source_record_id = (select id from ids where kind = 'late')
  and e.payload->'_assigned_user_ids' ? '59940000-0000-4000-8000-000000000004'), 'the person who delegated it is notified');
select ok(exists(select 1 from audit_logs where action = 'supervision_revise' and record_id = (select id from ids where kind = 'late')), 'the revision is audited');
set local role authenticated;
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000003',true);
select throws_ok($$select pc_revise_task_v1((select id from ids where kind = 'late'), now() + interval '2 days', 'Need more time')$$, '42501', null,
  'a doer cannot revise through the coordinator path');

-- ------------------------------------------------------------------------------- 4. the lists
reset role;
-- An FMS step for Sales, supervised by the coordinator (fixture rows, not a client path).
insert into fms_flows(id, tenant_id, name, created_by) values
  ('59960000-0000-4000-8000-000000000001', '59910000-0000-4000-8000-000000000001', 'PCF Repair', '59940000-0000-4000-8000-000000000001');
insert into fms_stages(id, fms_flow_id, name, sort_order, stage_key) values
  ('59970000-0000-4000-8000-000000000001', '59960000-0000-4000-8000-000000000001', 'Collect piece', 1, 'collect');
insert into fms_instances(id, tenant_id, fms_flow_id, reference_number, title, started_by, flow_family_id, flow_version) values
  ('59980000-0000-4000-8000-000000000001', '59910000-0000-4000-8000-000000000001', '59960000-0000-4000-8000-000000000001', 'R-1', 'Ring repair',
   '59940000-0000-4000-8000-000000000001', (select family_id from fms_flows where id = '59960000-0000-4000-8000-000000000001'), 1);
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, planned_datetime, assigned_to) values
  ('59990000-0000-4000-8000-000000000001', '59980000-0000-4000-8000-000000000001', '59970000-0000-4000-8000-000000000001', 'pending',
   now() - interval '3 hours', array['59940000-0000-4000-8000-000000000003'::uuid]);
insert into work_supervisions(tenant_id, fms_instance_stage_id, doer_id, coordinator_id, department_id, origin)
select '59910000-0000-4000-8000-000000000001', '59990000-0000-4000-8000-000000000001', '59940000-0000-4000-8000-000000000003',
  '59940000-0000-4000-8000-000000000002', '59930000-0000-4000-8000-000000000001', 'department'
where not exists (select 1 from work_supervisions w where w.fms_instance_stage_id = '59990000-0000-4000-8000-000000000001'
  and w.coordinator_id = '59940000-0000-4000-8000-000000000002' and w.ended_at is null);
set local role authenticated;
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000002',true);
select is(get_pc_work_list_v1('{"category":"fms","view":"overall"}')->'flows'->0->>'name', 'PCF Repair', 'FMS work is grouped by workflow');
select is(get_pc_work_list_v1(jsonb_build_object('category','fms','view','overall','flow_id',
  (select family_id::text from fms_flows where id = '59960000-0000-4000-8000-000000000001')))->'stages'->0->>'name', 'Collect piece',
  'inside a workflow, by step');
select is(get_pc_work_list_v1('{"category":"fms","view":"overall"}')->'people'->0->>'name', 'PCF Sales Staff', 'and by person');
select is(get_pc_work_list_v1('{"category":"fms","view":"overall","stage_key":"collect"}')->>'total', '1', 'a step tab lists its work');
select is((get_pc_work_list_v1('{"category":"delegation","view":"overall"}')->>'total')::int, 2, 'the Delegation list has open work and what was completed today');
select is(get_pc_work_list_v1('{"category":"delegation","view":"overall","doer_id":"59940000-0000-4000-8000-000000000001"}')->>'total', '0',
  'a person filter narrows the list');
select throws_ok($$select get_pc_work_list_v1('{"category":"tasks"}')$$, '22023', null, 'an unknown type is refused');
select throws_ok($$select get_pc_work_list_v1('{"category":"fms","extra":"x"}')$$, '22023', null, 'an unknown filter is refused');
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000003',true);
select is((get_pc_work_list_v1('{"category":"fms"}')->>'isCoordinator')::boolean, false, 'a non-coordinator gets nothing');

-- ------------------------------------------------------------------------------- 5. the report
select set_config('request.jwt.claim.sub','59900000-0000-4000-8000-000000000002',true);
select ok((get_pc_follow_up_slots_v1(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 2)::text,
  'to', ((now() at time zone 'Asia/Kolkata')::date)::text))->'summary'->>'follow_ups')::int >= 2, 'follow-ups and revisions are counted');
select is((get_pc_follow_up_slots_v1(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 2)::text,
  'to', ((now() at time zone 'Asia/Kolkata')::date)::text))->'summary'->>'revisions')::int, 1, 'revisions are counted');

reset role;
select ok(not has_function_privilege('anon', 'pc_revise_task_v1(uuid,timestamptz,text)', 'execute'), 'anon cannot revise');
select ok(not has_function_privilege('anon', 'get_pc_work_list_v1(jsonb,integer,integer)', 'execute'), 'anon cannot read the lists');
select ok(not has_function_privilege('authenticated', 'pc_work_rows_v1(uuid,uuid,text)', 'execute'), 'the row source is internal');

select * from finish();
rollback;
