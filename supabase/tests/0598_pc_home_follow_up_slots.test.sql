-- 0598: Process Coordinator Home and follow-up slots (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- ------------------------------------------------------------------ the slot rule (shared cases)
-- The same cases are in packages/core/src/pcHome.test.ts; change both together.
select is(pc_follow_up_slots_due('2026-01-05 15:00+05:30', '2026-01-05', 'Asia/Kolkata'), array['morning','afternoon'], 'due 3 pm: morning and afternoon');
select is(pc_follow_up_slots_due('2026-01-05 11:00+05:30', '2026-01-05', 'Asia/Kolkata'), array['morning'], 'due 11 am: morning');
select is(pc_follow_up_slots_due('2026-01-05 08:00+05:30', '2026-01-05', 'Asia/Kolkata'), array['morning'], 'due before the morning slot: morning still applies');
select is(pc_follow_up_slots_due('2026-01-05 13:00+05:30', '2026-01-05', 'Asia/Kolkata'), array['morning'], 'due at 1 pm: the afternoon slot opens too late');
select is(pc_follow_up_slots_due('2026-01-05 18:30+05:30', '2026-01-05', 'Asia/Kolkata'), array['morning','afternoon','evening'], 'due 6:30 pm: all three');
select is(pc_follow_up_slots_due('2026-01-05 15:00+05:30', '2026-01-06', 'Asia/Kolkata'), array['morning','afternoon','evening'], 'overdue days: all three');
select is(pc_follow_up_slots_due('2026-01-05 15:00+05:30', '2026-01-04', 'Asia/Kolkata'), '{}'::text[], 'before the due day: none');
select is(pc_follow_up_slots_due(null, '2026-01-05', 'Asia/Kolkata'), '{}'::text[], 'no due date: none');
select is(pc_follow_up_slot_of('2026-01-05 08:00+05:30', 'Asia/Kolkata'), 'morning', '8 am counts for the morning');
select is(pc_follow_up_slot_of('2026-01-05 12:59+05:30', 'Asia/Kolkata'), 'morning', '12:59 counts for the morning');
select is(pc_follow_up_slot_of('2026-01-05 13:00+05:30', 'Asia/Kolkata'), 'afternoon', '1 pm counts for the afternoon');
select is(pc_follow_up_slot_of('2026-01-05 17:00+05:30', 'Asia/Kolkata'), 'evening', '5 pm counts for the evening');
select is(pc_follow_up_slot_of('2026-01-05 22:30+05:30', 'Asia/Kolkata'), 'evening', 'late at night counts for the evening');
select is((select count(*)::int from pc_follow_up_slot_plan('2026-01-05 15:00+05:30', null, null, '2026-01-05', '2026-01-06', 'Asia/Kolkata')), 5,
  'due day 2 slots + one overdue day 3 slots');
select is((select count(*)::int from pc_follow_up_slot_plan('2026-01-05 15:00+05:30', null, '2026-01-06 14:00+05:30', '2026-01-05', '2026-01-06', 'Asia/Kolkata')), 3,
  'completed at 2 pm the next day: the next day''s afternoon and evening are not needed');
select is((select count(*)::int from pc_follow_up_slot_plan('2026-01-05 15:00+05:30', '2026-01-05 14:00+05:30', null, '2026-01-05', '2026-01-06', 'Asia/Kolkata')), 4,
  'supervised from 2 pm: the morning slot that already closed is not needed');
select is((select count(*)::int from pc_follow_up_slot_plan('2026-01-05 15:00+05:30', null, null, '2026-01-06', '2026-01-06', 'Asia/Kolkata')), 3,
  'the period starts after the due day: only its own days');
select is((select count(*)::int from pc_follow_up_slot_plan(now() + interval '3 days', null, null, current_date, current_date + 1, 'Asia/Kolkata')), 0,
  'nothing is required before the due day');

-- ---------------------------------------------------------------- fixture
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('59800000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'pch-' || n || '@example.invalid', now(), now()
from generate_series(1, 6) n;
insert into tenants(id, name, slug) values
  ('59810000-0000-4000-8000-000000000001', 'PC home', 'pc-home-0598'),
  ('59810000-0000-4000-8000-000000000002', 'PC home outsider', 'pc-home-outsider-0598');
insert into branches(id, tenant_id, name, code) values
  ('59820000-0000-4000-8000-000000000001', '59810000-0000-4000-8000-000000000001', 'Head office', 'PCH-HO'),
  ('59820000-0000-4000-8000-000000000002', '59810000-0000-4000-8000-000000000002', 'Outsider', 'PCH-OT');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('59830000-0000-4000-8000-000000000001', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', 'Sales', 'PCH-SAL'),
  ('59830000-0000-4000-8000-000000000002', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', 'HR', 'PCH-HR'),
  ('59830000-0000-4000-8000-000000000003', '59810000-0000-4000-8000-000000000002', '59820000-0000-4000-8000-000000000002', 'Outsider', 'PCH-OUT');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('59850000-0000-4000-8000-000000000001', '59810000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('59840000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('59800000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  f.tenant::uuid, f.branch::uuid, f.department::uuid, f.name, '00059800' || lpad(f.n::text, 2, '0'), 'pch-' || f.n || '@example.invalid',
  'PCH-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'PCH Super Admin', 'super_admin', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', '59830000-0000-4000-8000-000000000001', null),
  (2, 'PCH Coordinator', 'staff', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', '59830000-0000-4000-8000-000000000002', '59850000-0000-4000-8000-000000000001'),
  (3, 'PCH Sales Staff', 'staff', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', '59830000-0000-4000-8000-000000000001', null),
  (4, 'PCH HR Staff', 'staff', '59810000-0000-4000-8000-000000000001', '59820000-0000-4000-8000-000000000001', '59830000-0000-4000-8000-000000000002', null),
  (5, 'PCH Outsider Admin', 'super_admin', '59810000-0000-4000-8000-000000000002', '59820000-0000-4000-8000-000000000002', '59830000-0000-4000-8000-000000000003', null)
) as f(n, name, role, tenant, branch, department, designation);

create temp table ids(kind text primary key, id uuid);
grant all on ids to authenticated;
create temp table slot_now as select pc_follow_up_slot_of(now(), 'Asia/Kolkata') slot;
grant select on slot_now to authenticated;
create function pg_temp.task_for(p_doer uuid, p_title text, p_type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id = p_doer;
  return create_manual_task_with_mode_with_audit(jsonb_build_object('title', p_title, 'planned_datetime', now() + interval '2 days', 'priority', 'medium',
    'branch_id', u.branch_id, 'department_id', u.department_id, 'task_type', p_type), array[p_doer], '{}', '[]');
end $$;
grant execute on function pg_temp.task_for(uuid, text, text) to authenticated;
create function pg_temp.titles(p jsonb) returns text language sql as $$
  select coalesce(string_agg(replace(r->>'title','PCH ',''), ', ' order by r->>'title'), '') from jsonb_array_elements(p->'rows') r
$$;
grant execute on function pg_temp.titles(jsonb) to authenticated;
create function pg_temp.row_of(p jsonb, p_title text) returns jsonb language sql as $$
  select r from jsonb_array_elements(p->'rows') r where r->>'title' = p_title
$$;
grant execute on function pg_temp.row_of(jsonb, text) to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);

-- The super admin makes the coordinator responsible for Sales.
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('59840000-0000-4000-8000-000000000002', null,
  '[{"department_id":"59830000-0000-4000-8000-000000000001","responsibility":"primary"}]')$$, 'the coordinator covers Sales');
insert into ids values
  ('later', pg_temp.task_for('59840000-0000-4000-8000-000000000003', 'PCH Sales later', 'delegation')),
  ('late', pg_temp.task_for('59840000-0000-4000-8000-000000000003', 'PCH Sales late', 'delegation')),
  ('done', pg_temp.task_for('59840000-0000-4000-8000-000000000003', 'PCH Sales done late', 'delegation')),
  ('hr', pg_temp.task_for('59840000-0000-4000-8000-000000000004', 'PCH HR leave', 'delegation')),
  ('own', pg_temp.task_for('59840000-0000-4000-8000-000000000002', 'PCH Coordinator own', 'delegation'));

-- Fixture time travel: one task overdue since yesterday, one due yesterday and completed now,
-- one an hourly checklist due later today. Not a client path.
reset role;
update task_instances set planned_datetime = now() - interval '1 day', due_datetime = now() - interval '1 day', revised_datetime = null
  where id in (select id from ids where kind in ('late', 'done'));
update task_instances set status = 'completed', actual_datetime = now() where id = (select id from ids where kind = 'done');
update task_instances set task_type = 'checklist' where id = (select id from ids where kind = 'later');
update work_supervisions set assigned_at = now() - interval '3 days'
  where coordinator_id = '59840000-0000-4000-8000-000000000002';
set local role authenticated;

-- ---------------------------------------------------------------- the coordinator's Home
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000002',true);
select is((get_pc_home_work_v1('overall')->>'isCoordinator')::boolean, true, 'the coordinator gets the PC Home');
select is(pg_temp.titles(get_pc_home_work_v1('overall')), 'Coordinator own, Sales done late, Sales late, Sales later',
  'Overall: own work and the supervised department''s work, not another department''s');
select is(pg_temp.titles(get_pc_home_work_v1('today')), 'Sales done late, Sales late',
  'Today: work still open from before and what was completed today');
select is(pg_temp.titles(get_pc_home_work_v1('overdue')), 'Sales late', 'Overdue: open work past its due time');
select is(pg_temp.titles(get_pc_home_work_v1('pending')), 'Coordinator own, Sales later', 'Pending: open work not yet due');
select is(get_pc_home_work_v1('today')->'tabs', '{"today":2,"overdue":1,"pending":2,"overall":4}'::jsonb, 'each tab is counted');
select is(pg_temp.row_of(get_pc_home_work_v1('today'), 'PCH Sales late')->>'days_late', '1', 'overdue work says how many days late (T-1)');
select is(pg_temp.row_of(get_pc_home_work_v1('today'), 'PCH Sales done late')->>'result', 'late', 'work due yesterday and completed today counts as delayed');
select is((get_pc_home_work_v1('today')->'summary'->>'late')::int, 1, 'Today''s figures count the delayed completion');
select is((get_pc_home_work_v1('today')->'summary'->>'overdue')::int, 1, 'Today''s figures count the overdue work');
select is(pg_temp.row_of(get_pc_home_work_v1('overall'), 'PCH Sales later')->>'category', 'checklist', 'checklist tasks are in the Daily Checklist group');
select is(pg_temp.row_of(get_pc_home_work_v1('overall'), 'PCH Sales late')->>'category', 'delegation', 'delegated tasks are in the Delegation group');
select is((pg_temp.row_of(get_pc_home_work_v1('overall'), 'PCH Coordinator own')->>'mine')::boolean, true, 'the coordinator''s own work is marked as theirs');
select is((pg_temp.row_of(get_pc_home_work_v1('overall'), 'PCH Coordinator own')->>'supervised')::boolean, false, 'their own work is not supervised work');
select is(pg_temp.row_of(get_pc_home_work_v1('overall'), 'PCH Sales late')->>'doer_names', 'PCH Sales Staff', 'supervised rows name the doer');
select is((get_pc_home_work_v1('overall')->'categories'->'delegation') - 'follow' - 'mine', '{"total":3,"overdue":1}'::jsonb, 'each group is counted for the tab');

-- Following up: "Followed up" marks the current slot, sends nothing.
select is(pc_record_activity_v1((select id from ids where kind = 'late'), null, null, 'follow_up', 'Called, finishing today'), 1, 'the coordinator records a follow-up');
select ok(pg_temp.row_of(get_pc_home_work_v1('today'), 'PCH Sales late')->'followed_slots' ? (select slot from slot_now),
  'the follow-up fills the current slot');
select ok((get_pc_home_work_v1('today')->'slots'->>'done')::int <= (get_pc_home_work_v1('today')->'slots'->>'due')::int,
  'slots done never exceed slots due');
reset role;
select is((select count(*)::int from notifications n where n.user_profile_id = '59840000-0000-4000-8000-000000000003' and n.title like '%PCH Sales late%'), 0,
  'a follow-up sends no notification');
select is((select count(*)::int from audit_logs where action = 'supervision_follow_up' and record_id = (select id from ids where kind = 'late')), 1,
  'a follow-up is audited');
set local role authenticated;
select throws_ok($$select pc_record_activity_v1((select id from ids where kind = 'hr'), null, null, 'follow_up', 'Called')$$, '42501', null,
  'work the coordinator does not supervise cannot be followed up');
select throws_ok($$select get_pc_home_work_v1('nope')$$, '22023', null, 'an unknown tab is refused');
select throws_ok($$select get_pc_home_work_v1('today', 500)$$, '22023', null, 'an oversized page is refused');

-- ---------------------------------------------------------------- everyone else
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000003',true);
select is(get_pc_home_work_v1('today') - 'today' - 'timezone', '{"isCoordinator":false,"view":"today"}'::jsonb, 'a non-coordinator gets nothing');
select throws_ok($$select pc_record_activity_v1((select id from ids where kind = 'late'), null, null, 'follow_up', 'Called')$$, '42501', null,
  'a doer cannot follow up their own work');
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000005',true);
select is((get_pc_home_work_v1('overall')->>'isCoordinator')::boolean, false, 'another company sees nothing');

-- ---------------------------------------------------------------- the report
reset role;
-- A morning follow-up yesterday on the overdue work (fixture history).
insert into supervision_activities(tenant_id, task_instance_id, doer_id, actor_id, action, created_at)
values ('59810000-0000-4000-8000-000000000001', (select id from ids where kind = 'late'), '59840000-0000-4000-8000-000000000003',
  '59840000-0000-4000-8000-000000000002', 'follow_up', ((now() at time zone 'Asia/Kolkata')::date - 1 + time '10:00') at time zone 'Asia/Kolkata');
set local role authenticated;
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000002',true);
select ok((get_pc_follow_up_slots_v1(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 2)::text, 'to', ((now() at time zone 'Asia/Kolkata')::date)::text))
  ->'summary'->>'done')::int >= 1, 'the report counts yesterday''s morning follow-up');
select ok((select (c->>'missed')::int >= 1 from jsonb_array_elements(get_pc_follow_up_slots_v1(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 2)::text,
    'to', ((now() at time zone 'Asia/Kolkata')::date)::text))->'coordinators') c where c->>'coordinator_name' = 'PCH Coordinator'),
  'yesterday''s afternoon and evening without a follow-up count as missed');
select throws_ok($$select get_pc_follow_up_slots_v1('{"coordinator_id":"59840000-0000-4000-8000-000000000001"}')$$, '42501', null,
  'a coordinator cannot read another coordinator''s slots');
select set_config('request.jwt.claim.sub','59800000-0000-4000-8000-000000000001',true);
select ok(jsonb_array_length(get_pc_follow_up_slots_v1(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 2)::text,
  'to', ((now() at time zone 'Asia/Kolkata')::date)::text))->'coordinators') >= 1, 'the super admin sees every coordinator');

reset role;
select ok(not has_function_privilege('anon', 'get_pc_home_work_v1(text,integer)', 'execute'), 'anon cannot read the PC Home');
select ok(not has_function_privilege('anon', 'get_pc_follow_up_slots_v1(jsonb)', 'execute'), 'anon cannot read the slots report');
select ok(not has_function_privilege('authenticated', 'pc_follow_up_slot_plan(timestamptz,timestamptz,timestamptz,date,date,text)', 'execute'), 'the slot helpers are internal');

select * from finish();
rollback;
