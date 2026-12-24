-- 0613: Follow-up 1, 2 and 3 as sections, and follow-ups on every task in the reports (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('61200000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'fus-' || n || '@example.invalid', now(), now()
from generate_series(1, 5) n;
insert into tenants(id, name, slug) values ('61210000-0000-4000-8000-000000000001', 'PC follow-ups', 'follow-up-sections-0613');
insert into branches(id, tenant_id, name, code) values
  ('61220000-0000-4000-8000-000000000001', '61210000-0000-4000-8000-000000000001', 'Head office', 'FUS-HO');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('61230000-0000-4000-8000-000000000001', '61210000-0000-4000-8000-000000000001', '61220000-0000-4000-8000-000000000001', 'Sales', 'FUS-SAL'),
  ('61230000-0000-4000-8000-000000000002', '61210000-0000-4000-8000-000000000001', '61220000-0000-4000-8000-000000000001', 'Office', 'FUS-OFF');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('61250000-0000-4000-8000-000000000001', '61210000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('61240000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('61200000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  '61210000-0000-4000-8000-000000000001', '61220000-0000-4000-8000-000000000001', f.department::uuid, f.name, '00061200' || lpad(f.n::text, 2, '0'),
  'fus-' || f.n || '@example.invalid', 'FUS-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'FUS Super Admin', 'super_admin', '61230000-0000-4000-8000-000000000002', null),
  (2, 'FUS Coordinator', 'staff', '61230000-0000-4000-8000-000000000002', '61250000-0000-4000-8000-000000000001'),
  (3, 'FUS Sales Staff', 'staff', '61230000-0000-4000-8000-000000000001', null),
  (4, 'FUS Manager', 'manager', '61230000-0000-4000-8000-000000000002', null)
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
select set_config('request.jwt.claim.sub','61200000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('61240000-0000-4000-8000-000000000002', null,
  '[{"department_id":"61230000-0000-4000-8000-000000000001","responsibility":"primary"}]')$$, 'the coordinator covers Sales');

-- ------------------------------------------------------------------ 1. the section rule
reset role;
create function pg_temp.section(p_at text, p_followed text[], p_due text default '2026-01-05 18:00+05:30', p_bucket text default 'overdue', p_supervised boolean default true)
returns text language sql as $$ select pc_follow_up_section(p_supervised, p_bucket, p_due::timestamptz, p_followed, p_at::timestamptz, 'Asia/Kolkata') $$;
select is(pg_temp.section('2026-01-05 10:00+05:30', '{}'), '1', 'morning, nothing made: Follow-up 1');
select is(pg_temp.section('2026-01-05 10:00+05:30', '{morning}'), '2', 'Follow-up 1 made and still open: Follow-up 2');
select is(pg_temp.section('2026-01-05 14:00+05:30', '{}'), '2', 'after 1 pm the time decides: Follow-up 2');
select is(pg_temp.section('2026-01-05 14:00+05:30', '{morning}'), '2', 'afternoon, Follow-up 1 made: Follow-up 2');
select is(pg_temp.section('2026-01-05 14:00+05:30', '{afternoon}'), '3', 'Follow-up 2 made and still open: Follow-up 3');
select is(pg_temp.section('2026-01-05 18:00+05:30', '{}'), '3', 'after 5 pm: Follow-up 3');
select is(pg_temp.section('2026-01-05 18:00+05:30', '{morning,evening}'), 'done', 'Follow-up 3 made: done for today');
select is(pg_temp.section('2026-01-04 10:00+05:30', '{}', p_bucket => 'upcoming'), 'other', 'due tomorrow: nothing to follow up yet');
select is(pg_temp.section('2026-01-05 10:00+05:30', '{}', null, 'no_date'), 'other', 'no due date: nothing to follow up');
select is(pg_temp.section('2026-01-05 10:00+05:30', '{}', p_bucket => 'done'), 'other', 'completed: nothing to follow up');
select is(pg_temp.section('2026-01-05 10:00+05:30', '{}', p_supervised => false), 'mine', 'own work is kept apart');

-- ------------------------------------------------------------------ 2. the list
set local role authenticated;
select set_config('request.jwt.claim.sub','61200000-0000-4000-8000-000000000004',true);
insert into ids select k, pg_temp.task_for('61240000-0000-4000-8000-000000000003', 'FUS ' || k, 'delegation') from unnest(array['three','two','one','none','later','late_chased','late_missed']) k;
reset role;
update task_instances t set planned_datetime = now() - interval '2 days', due_datetime = now() - interval '2 days' from ids where t.id = ids.id and ids.kind <> 'later';
create function pg_temp.follow(p_kind text, p_ago interval, p_actor uuid default '61240000-0000-4000-8000-000000000002', p_action text default 'follow_up') returns void language sql as $$
  insert into supervision_activities(tenant_id, task_instance_id, doer_id, actor_id, action, remark, next_follow_up_at, created_at)
  select '61210000-0000-4000-8000-000000000001', id, '61240000-0000-4000-8000-000000000003', p_actor, p_action, 'Called',
    case when p_action = 'schedule_follow_up' then now() + interval '1 day' end, now() - p_ago from ids where kind = p_kind $$;
select pg_temp.follow('three', i * interval '1 day' + interval '1 hour') from generate_series(1, 4) i;
select pg_temp.follow('two', i * interval '1 day' + interval '1 hour') from generate_series(1, 2) i;
select pg_temp.follow('one', interval '1 day 1 hour');
select pg_temp.follow('one', interval '1 day 2 hours', p_action => 'schedule_follow_up');
select pg_temp.follow('late_chased', interval '1 day 3 hours');
select pg_temp.follow('late_chased', interval '1 day 4 hours', '61240000-0000-4000-8000-000000000001');
update task_instances t set status = 'completed', actual_datetime = now() - interval '1 day' from ids where t.id = ids.id and ids.kind in ('late_chased', 'late_missed');

set local role authenticated;
select set_config('request.jwt.claim.sub','61200000-0000-4000-8000-000000000002',true);
create temp table l as select get_pc_work_list_v1('{"category":"delegation","view":"overall","follow":"auto"}') v;
create temp table n as select case when (now() at time zone 'Asia/Kolkata')::time < '13:00' then 1 when (now() at time zone 'Asia/Kolkata')::time < '17:00' then 2 else 3 end now_at;
select is((select v->>'follow' from l), (select now_at::text from n), 'the list opens at the follow-up of this time of day');
select is((select (v->'sections'->>(select now_at::text from n))::int from l), 4, 'the four late tasks wait there');
select is((select (v->>'total')::int from l), 4, 'and only they are listed');
select is((get_pc_work_list_v1('{"category":"delegation","view":"overall","follow":"other"}')->>'total')::int, 1, 'work due later has its own place');
select is((get_pc_work_list_v1('{"category":"delegation","view":"overall"}')->>'total')::int, 5, 'no section asked for: every row, as before');
select is((get_pc_work_list_v1('{"category":"delegation","view":"overall"}')->>'follow'), null, 'and none is chosen');
select is((select (p->>'total')::int from l, jsonb_array_elements(v->'people') p where p->>'id' = '61240000-0000-4000-8000-000000000003'), 4, 'the person''s number is the section''s');
select is((get_pc_home_work_v1('overall')->'categories'->'delegation'->'follow'->>(select now_at::text from n))::int, 4, 'Home counts the same');
select lives_ok($$select pc_record_activity_v1((select id from ids where kind = 'none'), null, null, 'follow_up', 'Called')$$, 'the coordinator follows one up');
select is((get_pc_work_list_v1('{"category":"delegation","view":"overall","follow":"auto"}')->'sections'->>(select case when now_at = 3 then 'done' else (now_at + 1)::text end from n))::int, 1, 'still open, it moves on by one');
select throws_ok($$select get_pc_work_list_v1('{"category":"delegation","follow":"4"}')$$, '22023', null, 'an unknown section is refused');
reset role;
delete from supervision_activities where task_instance_id = (select id from ids where kind = 'none');

-- ------------------------------------------------------------------ 3. the reports
set local role authenticated;
select set_config('request.jwt.claim.sub','61200000-0000-4000-8000-000000000001',true);
create temp table ctx as select jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date - 3, 'to', (now() at time zone 'Asia/Kolkata')::date) c;
create temp table em as select get_performance_follow_ups_v1((select c || '{"scope":"team"}' from ctx)) v;
select is((select (v->'employees'->0) - array['id','name'] from em),
  '{"total":6,"three":1,"two":2,"one":1,"none":2,"follow_ups":9,"delayed":6,"delayed_followed_up":4,"delayed_not_followed_up":2}'::jsonb, 'EM report: follow-ups on each task of the employee');
select is((select v->'summary' from em), (select (v->'employees'->0) - array['id','name'] from em), 'the total is the same for one employee');
select is((get_task_performance_dashboard_v1((select c || '{"scope":"team"}' from ctx))->'summary'->>'assigned')::int, (select (v->'summary'->>'total')::int from em), 'over the same work as the rest of the EM report');
select is((select jsonb_object_agg(k, (get_task_performance_records_v1((select c || '{"scope":"team"}' from ctx), k)->>'total')::int)
  from unnest(array['follow_ups_3','follow_ups_2','follow_ups_1','follow_ups_0','delayed_followed_up','delayed_not_followed_up']) k),
  '{"follow_ups_3":1,"follow_ups_2":2,"follow_ups_1":1,"follow_ups_0":2,"delayed_followed_up":4,"delayed_not_followed_up":2}'::jsonb, 'every count opens the same number of tasks');
select is((select jsonb_array_length(r->'follow_up_log') from jsonb_array_elements(get_task_performance_records_v1((select c || '{"scope":"team"}' from ctx), 'follow_ups_3')->'rows') r), 4, 'a task lists each follow-up');
select is((select r->'follow_up_log'->0->>'by' from jsonb_array_elements(get_task_performance_records_v1((select c || '{"scope":"team"}' from ctx), 'follow_ups_3')->'rows') r), (select employee_name from user_profiles where id = '61240000-0000-4000-8000-000000000002'), 'with who made it');

create temp table sv as select get_supervision_follow_ups_v1((select c from ctx)) v;
select is((select (v->'coordinators'->0) - array['id','name'] from sv),
  '{"total":6,"three":1,"two":1,"one":2,"none":2,"follow_ups":8,"delayed":6,"delayed_followed_up":4,"delayed_not_followed_up":2}'::jsonb, 'Supervision: a coordinator''s own follow-ups only');
select is((select jsonb_object_agg(k, (get_supervision_records_v1((select c || '{"coordinator_id":"61240000-0000-4000-8000-000000000002"}' from ctx), k)->>'total')::int)
  from unnest(array['follow_ups_3','follow_ups_2','follow_ups_1','follow_ups_0','delayed_followed_up','delayed_not_followed_up']) k),
  '{"follow_ups_3":1,"follow_ups_2":1,"follow_ups_1":2,"follow_ups_0":2,"delayed_followed_up":4,"delayed_not_followed_up":2}'::jsonb, 'and its counts open the same tasks');

-- ------------------------------------------------------------------ 4. who may see it
select set_config('request.jwt.claim.sub','61200000-0000-4000-8000-000000000003',true);
select throws_ok($$select get_performance_follow_ups_v1('{"scope":"team"}')$$, '42501', null, 'staff cannot read other people''s follow-ups');
select is((get_performance_follow_ups_v1((select c || '{"scope":"me"}' from ctx))->'summary'->>'total')::int, 6, 'staff see those on their own work');
select is((get_supervision_follow_ups_v1((select c from ctx))->'summary'->>'total')::int, 0, 'staff who supervise nobody see no supervision');
select throws_ok($$select get_supervision_follow_ups_v1('{"coordinator_id":"61240000-0000-4000-8000-000000000002"}')$$, '42501', null, 'and cannot ask for a coordinator');
select throws_ok($$select * from work_follow_ups_v1((select id from ids where kind = 'three'), null, null)$$, '42501', null, 'the inner functions are closed');
set local role anon;
select throws_ok($$select get_supervision_follow_ups_v1('{}')$$, '42501', null, 'closed without a sign-in');
select throws_ok($$select get_performance_follow_ups_v1('{}')$$, '42501', null, 'the EM counts too');
reset role;
select * from finish();
rollback;
