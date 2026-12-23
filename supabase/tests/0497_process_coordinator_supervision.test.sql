begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Synthetic fixture: one company, departments Finance / Sales / CRM / HR, three Process
-- Coordinators, ordinary staff and an outsider tenant.
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('49500000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'pcs-' || n || '@example.invalid', now(), now()
from generate_series(1, 12) n;

insert into tenants(id, name, slug) values
  ('49510000-0000-4000-8000-000000000001', 'PC supervision', 'pc-supervision-0497'),
  ('49510000-0000-4000-8000-000000000002', 'PC outsider', 'pc-outsider-0497');
insert into branches(id, tenant_id, name, code) values
  ('49520000-0000-4000-8000-000000000001', '49510000-0000-4000-8000-000000000001', 'Head office', 'PCS-HO'),
  ('49520000-0000-4000-8000-000000000002', '49510000-0000-4000-8000-000000000002', 'Outsider', 'PCS-OT');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('49530000-0000-4000-8000-000000000001', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', 'Finance', 'PCS-FIN'),
  ('49530000-0000-4000-8000-000000000002', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', 'Sales', 'PCS-SAL'),
  ('49530000-0000-4000-8000-000000000003', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', 'CRM', 'PCS-CRM'),
  ('49530000-0000-4000-8000-000000000004', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', 'HR', 'PCS-HR'),
  ('49530000-0000-4000-8000-000000000005', '49510000-0000-4000-8000-000000000002', '49520000-0000-4000-8000-000000000002', 'Outsider', 'PCS-OUT');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('49550000-0000-4000-8000-000000000001', '49510000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);

insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('49540000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('49500000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  f.tenant::uuid, f.branch::uuid, f.department::uuid, f.name, '00004950' || lpad(f.n::text, 2, '0'), 'pcs-' || f.n || '@example.invalid',
  'PCS-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'PCS Super Admin', 'super_admin', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000001', null),
  (2, 'PCS Coordinator One', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000001', '49550000-0000-4000-8000-000000000001'),
  (3, 'PCS Coordinator Two', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000003', '49550000-0000-4000-8000-000000000001'),
  (4, 'PCS Coordinator Three', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000001', '49550000-0000-4000-8000-000000000001'),
  (5, 'PCS Finance Staff', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000001', null),
  (6, 'PCS Sales Staff', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000002', null),
  (7, 'PCS CRM Staff', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000003', null),
  (8, 'PCS HR Staff', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000004', null),
  (9, 'PCS Other Staff', 'staff', '49510000-0000-4000-8000-000000000001', '49520000-0000-4000-8000-000000000001', '49530000-0000-4000-8000-000000000004', null),
  (10, 'PCS Outsider', 'staff', '49510000-0000-4000-8000-000000000002', '49520000-0000-4000-8000-000000000002', '49530000-0000-4000-8000-000000000005', null)
) as f(n, name, role, tenant, branch, department, designation);

create temp table ids(kind text primary key, id uuid);
grant all on ids to authenticated;

create function pg_temp.task_for(p_doers uuid[], p_title text, p_planned timestamptz default now() + interval '2 days') returns uuid
language plpgsql security definer set search_path = public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id = p_doers[1];
  return create_manual_task_with_mode_with_audit(jsonb_build_object('title', p_title, 'planned_datetime', p_planned, 'priority', 'medium',
    'branch_id', u.branch_id, 'department_id', u.department_id, 'task_type', 'delegation'), p_doers, '{}', '[]');
end $$;
grant execute on function pg_temp.task_for(uuid[], text, timestamptz) to authenticated;
-- Active supervisors of one work item as "doer-name>coordinator-name:origin", sorted.
create function pg_temp.sup(p_work uuid) returns text
language sql security definer set search_path = public as $$
  select coalesce(string_agg(replace(d.employee_name,'PCS ','') || '>' || coalesce(replace(c.employee_name,'PCS ',''),'NONE') || ':' || w.origin, ', '
    order by d.employee_name, c.employee_name), '')
  from work_supervisions w join user_profiles d on d.id = w.doer_id left join user_profiles c on c.id = w.coordinator_id
  where coalesce(w.task_instance_id, w.fms_instance_stage_id) = p_work and w.ended_at is null
$$;
grant execute on function pg_temp.sup(uuid) to authenticated;
-- Raw supervision rows for assertions (clients cannot read the table directly).
create function pg_temp.ws() returns setof work_supervisions
language sql security definer set search_path = public as $$ select * from work_supervisions $$;
grant execute on function pg_temp.ws() to authenticated;
create function pg_temp.events() returns setof notification_events
language sql security definer set search_path = public as $$ select * from notification_events $$;
grant execute on function pg_temp.events() to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);

-- ---------------------------------------------------------------- management authorization
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000006',true);
select throws_ok($$select pc_get_management_v1()$$, '42501', null, 'ordinary staff cannot open Process Coordinator management');
select throws_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000002', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000002"}]')$$, '42501', null, 'ordinary staff cannot change responsibility mappings');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000010',true);
select throws_ok($$select pc_get_management_v1()$$, '42501', null, 'another tenant cannot open management');

select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
select throws_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000006', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000002"}]')$$, '22023', null, 'only the Process Coordinator designation can supervise');
select throws_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000002', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000005"}]')$$, '42501', null, 'another tenant''s department is refused');

-- PC1: Finance + Sales. PC2: Sales (shared) + CRM. PC3: Finance backup.
select is((pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000002', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000001","responsibility":"primary"},{"department_id":"49530000-0000-4000-8000-000000000002","responsibility":"primary"}]')->>'added')::int,
  2, 'one PC is mapped to two departments');
select lives_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000003', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000002","responsibility":"shared"},{"department_id":"49530000-0000-4000-8000-000000000003","responsibility":"primary"}]')$$,
  'a second PC shares Sales and owns CRM');
select lives_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000004', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000001","responsibility":"backup","backup_rank":1}]')$$, 'a third PC is Finance backup without a code change');
select is((pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000002', null,
  '[{"department_id":"49530000-0000-4000-8000-000000000001","responsibility":"primary"},{"department_id":"49530000-0000-4000-8000-000000000002","responsibility":"primary"}]')->>'added')::int,
  0, 'saving the same list again is idempotent');
select is(jsonb_array_length(pc_get_management_v1()->'responsibilities'), 5, 'management lists every active responsibility');
select ok((select count(*) from audit_logs where module='process_coordinators' and action='pc_department_responsibilities_saved'
  and tenant_id='49510000-0000-4000-8000-000000000001') = 3, 'each effective mapping change is audited once');

-- ---------------------------------------------------------------- resolution on creation
-- A Finance employee assigns work to a Sales employee: the Sales PCs supervise, not Finance's.
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000005',true);
insert into ids values ('cross', pg_temp.task_for(array['49540000-0000-4000-8000-000000000006'::uuid], 'Cross department'));
select is(pg_temp.sup((select id from ids where kind='cross')), 'Sales Staff>Coordinator One:department, Sales Staff>Coordinator Two:department',
  'receiving doer''s department decides, and overlapping PCs both supervise');
select is((select count(*) from task_watchers where task_instance_id=(select id from ids where kind='cross')), 0::bigint,
  'supervision does not create In Loop watcher rows');
select is((select verification_status::text from task_instances where id=(select id from ids where kind='cross')), 'pending',
  'delegated work waits for its delegator''s review (0599), whoever supervises it');

insert into ids values ('shared', pg_temp.task_for(array['49540000-0000-4000-8000-000000000006'::uuid], 'Shared'));
-- A second doer from another department added outside the composer (import, bulk or direct API).
reset role;
insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_original, is_active)
values ((select id from ids where kind='shared'), '49540000-0000-4000-8000-000000000007', 'doer', false, true);
set local role authenticated;
select is(pg_temp.sup((select id from ids where kind='shared')),
  'CRM Staff>Coordinator Two:department, Sales Staff>Coordinator One:department, Sales Staff>Coordinator Two:department',
  'a shared task keeps each doer''s own PCs, whatever path added the doer');

insert into ids values ('finance', pg_temp.task_for(array['49540000-0000-4000-8000-000000000005'::uuid], 'Finance self work'));
select is(pg_temp.sup((select id from ids where kind='finance')), 'Finance Staff>Coordinator One:department', 'self-assigned work is supervised too');

insert into ids values ('hr', pg_temp.task_for(array['49540000-0000-4000-8000-000000000008'::uuid], 'HR work'));
select is(pg_temp.sup((select id from ids where kind='hr')), 'HR Staff>NONE:uncovered', 'work without a mapping is a visible coverage gap, not dropped');
select is((select gap_reason from pg_temp.ws() where task_instance_id=(select id from ids where kind='hr') and ended_at is null), 'no_mapping', 'gap explains why');

-- A PC is never their own supervisor.
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
insert into ids values ('pcself', pg_temp.task_for(array['49540000-0000-4000-8000-000000000003'::uuid], 'PC two own work'));
select is(pg_temp.sup((select id from ids where kind='pcself')), 'Coordinator Two>NONE:uncovered', 'a PC doer does not supervise their own work');

-- Composer preview uses the same resolver.
select is(jsonb_array_length((pc_preview_supervisors_v1(array['49540000-0000-4000-8000-000000000006'::uuid])->0)->'coordinators'), 2,
  'composer preview shows both automatically assigned PCs');

-- ---------------------------------------------------------------- read, but never write
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000002',true);
select ok(can_read_task((select id from ids where kind='cross')), 'supervising PC reads the work');
select ok(not can_read_task((select id from ids where kind='hr')), 'a PC does not read unrelated work');
select throws_ok($$update task_instances set title='Changed by PC' where id=(select id from ids where kind='cross')$$, '42501', null, 'supervising PC cannot edit the task directly');
select throws_ok($$select update_task_with_audit((select id from ids where kind='cross'),'start')$$, '42501', null, 'supervising PC cannot start the doer''s task');
select throws_ok($$select update_task_with_audit((select id from ids where kind='cross'),'complete')$$, '42501', null, 'supervising PC cannot complete the doer''s task');
select throws_ok($$select get_work_supervision_v1((select id from ids where kind='hr'), null)$$, '42501', null, 'unrelated work detail is denied');
select is((get_work_supervision_v1((select id from ids where kind='cross'), null)->>'canFollowUp')::boolean, true, 'supervising PC may follow up');

-- ---------------------------------------------------------------- follow-ups
select throws_ok($$select pc_record_activity_v1((select id from ids where kind='cross'), null, null, 'escalate', '  ')$$, '22023', null, 'escalation needs a remark');
select is(pc_record_activity_v1((select id from ids where kind='cross'), null, null, 'reminder', null), 1, 'PC sends a reminder to the doer');
select throws_ok($$select pc_record_activity_v1((select id from ids where kind='cross'), null, null, 'reminder', null)$$, '22023', null, 'repeat reminder within 10 minutes is refused');
select ok(exists(select 1 from pg_temp.events() e where e.source_record_id=(select id from ids where kind='cross')
  and e.event_type='system_alert' and e.payload->'_assigned_user_ids' ? '49540000-0000-4000-8000-000000000006'), 'reminder is delivered to the doer');
select is(pc_record_activity_v1((select id from ids where kind='cross'), null, null, 'escalate', 'Customer waiting'), 1, 'PC escalates');
select is((get_work_supervision_v1((select id from ids where kind='cross'), null)->>'escalationOpen')::boolean, true, 'escalation is open');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000009',true);
select throws_ok($$select pc_record_activity_v1((select id from ids where kind='cross'), null, null, 'remark', 'x')$$, '42501', null, 'non-supervisor cannot record follow-ups');

-- ---------------------------------------------------------------- absence, backup, coverage
reset role;
insert into user_availability(tenant_id, user_profile_id, date, status)
values ('49510000-0000-4000-8000-000000000001', '49540000-0000-4000-8000-000000000002', (now() at time zone 'Asia/Kolkata')::date, 'absent');
set local role authenticated;
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000005',true);
insert into ids values ('absent1', pg_temp.task_for(array['49540000-0000-4000-8000-000000000005'::uuid], 'During absence'));
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator Three:backup', 'absent primary falls to the ranked backup');
insert into ids values ('absent_sales', pg_temp.task_for(array['49540000-0000-4000-8000-000000000006'::uuid], 'Sales during absence'));
select is(pg_temp.sup((select id from ids where kind='absent_sales')), 'Sales Staff>Coordinator Two:department', 'jointly responsible PC continues when the other is absent');

select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
select throws_ok($$select pc_save_coverage_v1('49540000-0000-4000-8000-000000000002','49540000-0000-4000-8000-000000000002',null,now()-interval '1 hour',now()+interval '1 day','x')$$,
  '22023', null, 'a PC cannot cover themselves');
insert into ids values ('cov', pc_save_coverage_v1('49540000-0000-4000-8000-000000000002','49540000-0000-4000-8000-000000000003',null,
  now()-interval '1 hour',now()+interval '1 day','Leave'));
select throws_ok($$select pc_save_coverage_v1('49540000-0000-4000-8000-000000000003','49540000-0000-4000-8000-000000000002',null,now(),now()+interval '2 hours','x')$$,
  '22023', null, 'circular coverage is refused');
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator Two:coverage', 'takeover replaces the backup for open work');
select is((select on_behalf_of_id from pg_temp.ws() where task_instance_id=(select id from ids where kind='absent1') and ended_at is null),
  '49540000-0000-4000-8000-000000000002'::uuid, 'coverage remembers whose work it is');
select is((select count(*) from pg_temp.ws() where task_instance_id=(select id from ids where kind='absent1') and ended_at is not null and origin='backup'),
  1::bigint, 'the earlier backup row is kept as history');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000005',true);
insert into ids values ('during_cov', pg_temp.task_for(array['49540000-0000-4000-8000-000000000005'::uuid], 'New during coverage'));
select is(pg_temp.sup((select id from ids where kind='during_cov')), 'Finance Staff>Coordinator Two:coverage', 'new work during coverage goes to the covering PC');

select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_end_coverage_v1((select id from ids where kind='cov'))$$, 'coverage can be ended');
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator Three:backup', 'ended coverage returns to the backup while still absent');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000003',true);
select ok(not can_read_task((select id from ids where kind='absent1')), 'expired coverage revokes the covering PC''s access');

reset role;
delete from user_availability where user_profile_id='49540000-0000-4000-8000-000000000002';
select pc_enqueue_coordinator('49510000-0000-4000-8000-000000000001','49540000-0000-4000-8000-000000000002','test');
select pc_process_sync_queue(1000);
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator One:department', 'returning PC resumes normal responsibility');

-- Everyone unavailable: the backup is absent too.
insert into user_availability(tenant_id, user_profile_id, date, status) values
  ('49510000-0000-4000-8000-000000000001', '49540000-0000-4000-8000-000000000002', (now() at time zone 'Asia/Kolkata')::date, 'absent'),
  ('49510000-0000-4000-8000-000000000001', '49540000-0000-4000-8000-000000000004', (now() at time zone 'Asia/Kolkata')::date, 'absent');
select pc_enqueue_coordinator('49510000-0000-4000-8000-000000000001','49540000-0000-4000-8000-000000000002','test');
select pc_process_sync_queue(1000);
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>NONE:uncovered', 'all PCs unavailable is a visible gap');
select is((select gap_reason from pg_temp.ws() where task_instance_id=(select id from ids where kind='absent1') and ended_at is null), 'all_unavailable', 'gap reason says nobody was available');
delete from user_availability where user_profile_id in ('49540000-0000-4000-8000-000000000002','49540000-0000-4000-8000-000000000004');
select pc_enqueue_coordinator('49510000-0000-4000-8000-000000000001','49540000-0000-4000-8000-000000000002','test');
select pc_process_sync_queue(1000);
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator One:department', 'gap closes when a PC is available again');

-- ---------------------------------------------------------------- reassignment, org change, history
update task_assignees set user_profile_id='49540000-0000-4000-8000-000000000007' where task_instance_id=(select id from ids where kind='cross');
select is(pg_temp.sup((select id from ids where kind='cross')), 'CRM Staff>Coordinator Two:department', 'reassignment re-resolves supervision');
select ok(exists(select 1 from pg_temp.ws() where task_instance_id=(select id from ids where kind='cross') and end_reason='doer_removed'),
  'the previous doer''s supervision is ended, not deleted');

update task_instances set status='completed', actual_datetime=now() where id=(select id from ids where kind='finance');
update user_profiles set department_id='49530000-0000-4000-8000-000000000003' where id='49540000-0000-4000-8000-000000000006';
select pc_process_sync_queue(1000);
select is(pg_temp.sup((select id from ids where kind='shared')), 'CRM Staff>Coordinator Two:department, Sales Staff>Coordinator Two:department',
  'a department move re-resolves that employee''s open work');
select is(pg_temp.sup((select id from ids where kind='finance')), 'Finance Staff>Coordinator One:department', 'completed work keeps its supervisor');
set local role authenticated;
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('49540000-0000-4000-8000-000000000002', null, '[{"department_id":"49530000-0000-4000-8000-000000000002"}]')$$,
  'PC1 is removed from Finance');
select is(pg_temp.sup((select id from ids where kind='finance')), 'Finance Staff>Coordinator One:department', 'a mapping change never rewrites completed history');
select is(pg_temp.sup((select id from ids where kind='absent1')), 'Finance Staff>Coordinator Three:backup', 'open work moves to the remaining backup');

-- Manual answer to a gap; reconciliation keeps it.
insert into ids select 'hr_gap', id from pg_temp.ws() where task_instance_id=(select id from ids where kind='hr') and ended_at is null;
select lives_ok($$select pc_assign_manual_v1((select id from ids where kind='hr_gap'), '49540000-0000-4000-8000-000000000004')$$, 'manager assigns a PC to uncovered work');
reset role;
select pc_sync_work((select id from ids where kind='hr'), null);
select is(pg_temp.sup((select id from ids where kind='hr')), 'HR Staff>Coordinator Three:manual', 'manual supervision survives reconciliation');

-- ---------------------------------------------------------------- FMS stage visits
insert into fms_flows(id, tenant_id, name, status, family_id, version, is_active, created_by)
values ('49560000-0000-4000-8000-000000000001','49510000-0000-4000-8000-000000000001','PCS Flow','draft','49560000-0000-4000-8000-000000000001',1,true,'49540000-0000-4000-8000-000000000001');
insert into fms_stages(id, fms_flow_id, name, step_type, sort_order, stage_key, method)
values ('49570000-0000-4000-8000-000000000001','49560000-0000-4000-8000-000000000001','Call client','task',1,'call_client','Confirm the preferred callback time.'),
       ('49570000-0000-4000-8000-000000000002','49560000-0000-4000-8000-000000000001','Notify','notification',2,'notify',null);
update fms_flows set status='published' where id='49560000-0000-4000-8000-000000000001';
insert into fms_instances(id, tenant_id, branch_id, fms_flow_id, flow_family_id, reference_number, title, started_by)
values ('49580000-0000-4000-8000-000000000001','49510000-0000-4000-8000-000000000001','49520000-0000-4000-8000-000000000001',
  '49560000-0000-4000-8000-000000000001','49560000-0000-4000-8000-000000000001','PCS-1','Run','49540000-0000-4000-8000-000000000001');
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, assigned_to, planned_datetime)
values ('49590000-0000-4000-8000-000000000001','49580000-0000-4000-8000-000000000001','49570000-0000-4000-8000-000000000001','pending',
  array['49540000-0000-4000-8000-000000000007'::uuid], now() + interval '1 day'),
       ('49590000-0000-4000-8000-000000000002','49580000-0000-4000-8000-000000000001','49570000-0000-4000-8000-000000000002','pending',
  array['49540000-0000-4000-8000-000000000007'::uuid], now() + interval '1 day');
select is(pg_temp.sup('49590000-0000-4000-8000-000000000001'), 'CRM Staff>Coordinator Two:department', 'an FMS stage visit is supervised by its doer''s PC');
select is(pg_temp.sup('49590000-0000-4000-8000-000000000002'), '', 'notification nodes are not supervised work');
update fms_instance_stages set assigned_to=array['49540000-0000-4000-8000-000000000005'::uuid] where id='49590000-0000-4000-8000-000000000001';
select is(pg_temp.sup('49590000-0000-4000-8000-000000000001'), 'Finance Staff>Coordinator Three:backup', 'FMS handoff re-resolves for the new doer');
insert into fms_instance_stage_assignees(tenant_id, fms_instance_stage_id, user_profile_id, assigned_by)
values ('49510000-0000-4000-8000-000000000001','49590000-0000-4000-8000-000000000001',
  '49540000-0000-4000-8000-000000000005','49540000-0000-4000-8000-000000000003');
update fms_instance_stages set status='completed', actual_datetime=now() where id='49590000-0000-4000-8000-000000000001';
select is(pg_temp.sup('49590000-0000-4000-8000-000000000001'), 'Finance Staff>Coordinator Three:backup', 'a completed visit keeps its supervisor');
set local role authenticated;
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000004',true);
select ok(can_read_fms_instance('49580000-0000-4000-8000-000000000001'), 'supervising PC reads the workflow run');
select is(get_supervised_work_v1('{"kind":"fms","view":"completed"}')->'rows'->0->'details'->>'assignedBy',
  'PCS Coordinator Two','supervision names the FMS visit assigner rather than the workflow starter');
select is(get_supervised_work_v1('{"kind":"fms","view":"completed"}')->'rows'->0->'details'->>'description',
  'Confirm the preferred callback time.','supervision includes the authorized FMS stage instructions');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000009',true);
select ok(not can_read_fms_instance('49580000-0000-4000-8000-000000000001'), 'unrelated staff still cannot read the run');

-- ---------------------------------------------------------------- supervision performance
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000003',true);
select throws_ok($$select get_supervision_dashboard_v1('{"coordinator_id":"49540000-0000-4000-8000-000000000002"}')$$, '42501', null,
  'a PC cannot read another PC''s supervision');
select lives_ok($$select get_supervision_dashboard_v1(jsonb_build_object('from',(now() at time zone 'Asia/Kolkata')::date,'to',(now() at time zone 'Asia/Kolkata')::date+5))$$,
  'a PC reads their own supervision');
select set_config('request.jwt.claim.sub','49500000-0000-4000-8000-000000000001',true);
select is(pc_record_activity_v1((select id from ids where kind='shared'), null, '49540000-0000-4000-8000-000000000007', 'remark', 'Checked with the team'), 1,
  'a supervision manager can add a follow-up remark for one doer');
create temp table dash as select get_supervision_dashboard_v1(jsonb_build_object('from',(now() at time zone 'Asia/Kolkata')::date-1,
  'to',(now() at time zone 'Asia/Kolkata')::date+5)) d;
select is((select (d->'summary'->>'assigned')::int from dash),
  (select (d->'summary'->>'on_time')::int+(d->'summary'->>'late')::int+(d->'summary'->>'completed_untimed')::int
    +(d->'summary'->>'pending')::int+(d->'summary'->>'in_progress')::int+(d->'summary'->>'overdue')::int from dash),
  'total = completed + remaining');
select ok((select (d->'summary'->>'supervision_links')::int>=(d->'summary'->>'assigned')::int and (d->'summary'->>'assigned')::int>=(d->'summary'->>'work_items')::int from dash),
  'PC links >= assignments >= distinct work items (overlap never inflates the work count)');
select is((select sum((x->>'assigned')::int)::int from dash, jsonb_array_elements(d->'employees') x), (select (d->'summary'->>'assigned')::int from dash),
  'employee rows add up to the summary');
select is((get_supervision_records_v1(jsonb_build_object('from',(now() at time zone 'Asia/Kolkata')::date-1,'to',(now() at time zone 'Asia/Kolkata')::date+5),'assigned',0,100)->>'total')::int,
  (select (d->'summary'->>'assigned')::int from dash), 'drill-down total reconciles with the clicked count');
select is((select d->>'callEvidence' from dash), 'unavailable', 'call attempts are reported unknown, never zero');
select is((select (d->'summary'->>'followed_up')::int from dash), 1, 'follow-ups count per doer, and a reassigned doer''s follow-ups do not carry over');
select is((get_supervision_records_v1(jsonb_build_object('from',(now() at time zone 'Asia/Kolkata')::date-1,'to',(now() at time zone 'Asia/Kolkata')::date+5),'followed_up',0,100)->>'total')::int,
  1, 'followed-up drill-down matches its count');

select * from finish();
rollback;
