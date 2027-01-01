begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(95);

-- Two branches. Asha does most of the work; Bina shares one task; Chand sits in the other branch;
-- Gone has left; Nobody holds nothing. Owner is the Super Admin, Lead manages the first branch.
create temp table fx (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fx (name) values ('Owner'), ('Lead'), ('Asha'), ('Bina'), ('Chand'), ('Gone'), ('Foreign');
create temp table ids (label text primary key, id uuid not null);
do $$
declare company uuid; other uuid; b1 uuid; b2 uuid; b3 uuid; d1 uuid; d2 uuid; d3 uuid;
begin
  insert into tenants (name, slug) values ('Count 0618', 'count-0618') returning id into company;
  insert into tenants (name, slug) values ('Else 0618', 'else-0618') returning id into other;
  insert into branches (tenant_id, name, code) values (company, 'Bandra', 'B18') returning id into b1;
  insert into branches (tenant_id, name, code) values (company, 'Thane', 'T18') returning id into b2;
  insert into branches (tenant_id, name, code) values (other, 'Else', 'E18') returning id into b3;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S18') returning id into d1;
  insert into departments (tenant_id, name, code) values (company, 'Stock', 'K18') returning id into d2;
  insert into departments (tenant_id, name, code) values (other, 'Sales', 'S18') returning id into d3;
  insert into ids values ('company', company), ('b1', b1), ('b2', b2), ('d1', d1), ('d2', d2);
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fx;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case name when 'Foreign' then other else company end,
    case name when 'Foreign' then b3 when 'Chand' then b2 else b1 end, case name when 'Foreign' then d3 when 'Bina' then d2 else d1 end,
    name, 'C18-' || name, auth_id::text || '@example.invalid',
    (case name when 'Owner' then 'super_admin' when 'Foreign' then 'super_admin' when 'Lead' then 'manager' else 'staff' end)::user_role,
    (case name when 'Gone' then 'resigned' else 'active' end)::working_status, 'active', true from fx;
end $$;
create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fx where name = p $$;
create function pg_temp.id(p text) returns uuid language sql stable as $$ select id from ids where label = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fx where name = p $$;
create function pg_temp.at(p_days integer, p_time time default '12:00') returns timestamptz language sql stable as $$ select ((now() at time zone 'Asia/Kolkata')::date + p_days + p_time) at time zone 'Asia/Kolkata' $$;
create function pg_temp.task(p_title text, p_doer text, p_status text, p_due timestamptz, p_done timestamptz default null, p_planned timestamptz default null, p_type text default 'delegation')
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority, planned_datetime, due_datetime, status, actual_datetime, created_by)
  values (pg_temp.id('company'), pg_temp.id('b1'), pg_temp.id('d1'), p_type::task_type, p_title, 'Details for ' || p_title, 'medium', coalesce(p_planned, p_due), p_due, p_status::task_status, p_done, pg_temp.fid('Owner'))
  returning id into v;
  if p_doer is not null then
    insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  end if;
  insert into ids values (p_title, v);
  return v;
end $$;

-- 1. The Today rule, on its own
select ok(task_work_in_scope('today', pg_temp.at(0, '00:00'), 'pending', null), 'Due at midnight, India time, is today');
select ok(task_work_in_scope('today', pg_temp.at(0, '23:59:59'), 'pending', null), 'Due a second before the next midnight is today');
select ok(not task_work_in_scope('today', pg_temp.at(1, '00:00'), 'pending', null), 'Due at the next midnight is tomorrow');
select ok(task_work_in_scope('today', pg_temp.at(-1, '23:59:59'), 'pending', null), 'Open work from yesterday carries into today');
select ok(not task_work_in_scope('today', pg_temp.at(-1), 'completed', pg_temp.at(-1)), 'Work finished yesterday does not');
select ok(task_work_in_scope('today', pg_temp.at(-5), 'completed', pg_temp.at(0)), 'Old work finished today is today''s');
select ok(task_work_in_scope('today', pg_temp.at(5), 'completed', pg_temp.at(0)), 'So is later work finished early today');
select ok(not task_work_in_scope('today', pg_temp.at(-5), 'blocked', null), 'Work waiting for cover does not carry over');
select ok(not task_work_in_scope('today', null, 'pending', null), 'Work with no date is never claimed to be due today');
select ok(task_work_in_scope('overdue', now() - interval '1 minute', 'pending', null), 'Overdue starts at the exact deadline');
select ok(not task_work_in_scope('overdue', now() + interval '1 minute', 'pending', null), 'and not before it');
select ok(not task_work_in_scope('overdue', now() - interval '1 day', 'completed', now()), 'Finished work is not overdue');
select ok(task_work_in_scope('overall', null, 'pending', null), 'Overall has no dates');

-- 2. The work
select pg_temp.task('Shared', 'Asha', 'pending', pg_temp.at(0, '23:59:58'));
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (pg_temp.id('Shared'), pg_temp.fid('Bina'), 'doer', false, true);
select pg_temp.task('Earlier open', 'Asha', 'pending', pg_temp.at(-3));
select pg_temp.task('Old done today', 'Asha', 'completed', pg_temp.at(-4), now());
select pg_temp.task('Done on time', 'Asha', 'completed', pg_temp.at(-6), pg_temp.at(-7));
select pg_temp.task('Done, time unknown', 'Asha', 'pending', pg_temp.at(-8));
update task_instances set status = 'completed', actual_datetime = null where id = pg_temp.id('Done, time unknown');
select pg_temp.task('Two years ago', 'Asha', 'completed', pg_temp.at(-800), pg_temp.at(-800));
select pg_temp.task('Next month', 'Asha', 'pending', pg_temp.at(40));
select pg_temp.task('Rejected', 'Asha', 'rejected', pg_temp.at(-2));
select pg_temp.task('Deleted', 'Asha', 'pending', pg_temp.at(-2));
update task_instances set deleted_at = now() where id = pg_temp.id('Deleted');
select pg_temp.task('Watched only', null, 'pending', pg_temp.at(-2));
insert into task_watchers (tenant_id, task_instance_id, user_profile_id, created_by) values (pg_temp.id('company'), pg_temp.id('Watched only'), pg_temp.fid('Asha'), pg_temp.fid('Owner'));
select pg_temp.task('Moved to Bina', 'Asha', 'pending', pg_temp.at(-2));
update task_assignees set is_active = false where task_instance_id = pg_temp.id('Moved to Bina');
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (pg_temp.id('Moved to Bina'), pg_temp.fid('Bina'), 'doer', false, true);
select pg_temp.task('Left behind', 'Gone', 'pending', pg_temp.at(-2));
select pg_temp.task('Chand''s own', 'Chand', 'pending', pg_temp.at(-2));
-- Started in the period, due after it: planned and effective dates disagree.
select pg_temp.task('Planned then, due later', 'Asha', 'pending', pg_temp.at(20), null, pg_temp.at(-5));
-- Details that must never multiply a count.
insert into task_checklists (task_instance_id, item_text, is_required, sort_order) select pg_temp.id('Shared'), 'Step ' || n, true, n from generate_series(1, 4) n;
insert into task_attachments (task_instance_id, file_url, uploaded_by, original_filename, mime_type, size_bytes)
  select pg_temp.id('Shared'), 'x/' || n, pg_temp.fid('Asha'), n || '.jpg', 'image/jpeg', 10 from generate_series(1, 3) n;

-- FMS: two visits of the same step in one run, one more step, a skipped visit, a cancelled run and a start form.
do $$
declare flow uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); fam uuid; form uuid; run uuid := gen_random_uuid(); dead uuid := gen_random_uuid(); v1 uuid := gen_random_uuid();
begin
  insert into fms_flows (id, tenant_id, name, status, is_active, created_by) values (flow, pg_temp.id('company'), 'Repair 0618', 'draft', true, pg_temp.fid('Owner'));
  insert into fms_stages (id, fms_flow_id, name, sort_order) values (s1, flow, 'Inspect', 0), (s2, flow, 'Polish', 1);
  update fms_flows set status = 'published' where id = flow;
  select family_id into fam from fms_flows where id = flow;
  insert into fms_instances (id, tenant_id, branch_id, department_id, fms_flow_id, flow_family_id, flow_version, reference_number, title, status, started_by)
  values (run, pg_temp.id('company'), pg_temp.id('b1'), pg_temp.id('d1'), flow, fam, 1, 'FMS-0618-1', 'Ring of a client', 'active', pg_temp.fid('Owner')),
         (dead, pg_temp.id('company'), pg_temp.id('b1'), pg_temp.id('d1'), flow, fam, 1, 'FMS-0618-2', 'Cancelled', 'cancelled', pg_temp.fid('Owner'));
  insert into fms_instance_stages (id, fms_instance_id, fms_stage_id, status, assigned_to, planned_datetime, activated_at, actual_datetime, visit_number, outcome) values
    (v1, run, s1, 'completed', array[pg_temp.fid('Asha')], pg_temp.at(-9), pg_temp.at(-9), pg_temp.at(-9, '11:00'), 1, null),
    (gen_random_uuid(), run, s2, 'pending', array[pg_temp.fid('Asha')], pg_temp.at(-1), pg_temp.at(-1), null, 1, null),
    (gen_random_uuid(), dead, s1, 'blocked', array[pg_temp.fid('Asha')], pg_temp.at(-3), pg_temp.at(-3), null, 1, null);
  insert into fms_instance_stages (fms_instance_id, fms_stage_id, status, assigned_to, planned_datetime, activated_at, actual_datetime, visit_number, revision_of_id)
  values (run, s1, 'completed', array[pg_temp.fid('Asha')], pg_temp.at(-5), pg_temp.at(-5), pg_temp.at(-4), 2, v1);
  insert into fms_instance_stages (fms_instance_id, fms_stage_id, status, assigned_to, planned_datetime, activated_at, actual_datetime, visit_number, revision_of_id, outcome)
  values (run, s1, 'completed', array[pg_temp.fid('Asha')], pg_temp.at(-5), pg_temp.at(-5), pg_temp.at(-5), 3, v1, 'condition_skipped');
  insert into form_templates (id, tenant_id, name) values (gen_random_uuid(), pg_temp.id('company'), 'Intake 0618') returning id into form;
  insert into fms_starter_assignments (tenant_id, fms_flow_id, fms_stage_id, form_template_id, user_profile_id, status, assigned_by) values (pg_temp.id('company'), flow, s1, form, pg_temp.fid('Asha'), 'pending', pg_temp.fid('Owner'));
  insert into ids values ('run', run), ('visit 1', v1);
end $$;
-- An old task row that mirrors the first visit, as the first releases wrote them.
select pg_temp.task('Mirror of visit 1', 'Asha', 'completed', pg_temp.at(-9), pg_temp.at(-9), null, 'fms');
update task_instances set source = 'fms', source_ref_id = pg_temp.id('visit 1') where id = pg_temp.id('Mirror of visit 1');

grant select on fx, ids to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.id(text), pg_temp.login(text), pg_temp.at(integer, time) to authenticated;
select ok(not has_function_privilege('authenticated', 'public.performance_work_rows_v2(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean,boolean,text,uuid,text)', 'EXECUTE'), 'Nobody calls the projection directly');
select ok(not has_function_privilege('anon', 'public.complete_single_checklist_task_with_audit(uuid,uuid)', 'EXECUTE'), 'Signed-out callers cannot complete work');

-- Reads the same person's figures from every screen's own function.
create function pg_temp.sum_progress(p jsonb) returns integer language sql as $$ select coalesce(sum((e->>'assigned')::int), 0)::int from jsonb_array_elements(p->'employees') e $$;
create function pg_temp.home(p text) returns jsonb language sql as $$ select get_home_my_work(p) $$;
grant execute on function pg_temp.sum_progress(jsonb), pg_temp.home(text) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);

-- 3. Grain
select pg_temp.login('Owner');
create temp table seen (k text primary key, v jsonb);
insert into seen select 'all', get_employee_task_progress('{"range":"all_time"}');
-- Asha: Shared, Earlier open, Old done today, Done on time, Done time unknown, Two years ago, Next month, Planned then due later, 3 visits = 11
select is((select (e->>'assigned')::int from seen, jsonb_array_elements(v->'employees') e where k = 'all' and e->>'user_profile_id' = pg_temp.fid('Asha')::text), 11, 'Asha: eight tasks and three real visits, all time');
select is((select (e->>'assigned')::int from seen, jsonb_array_elements(v->'employees') e where k = 'all' and e->>'user_profile_id' = pg_temp.fid('Bina')::text), 2, 'Bina: the shared task and the one moved to her');
select is((select (v->'summary'->>'assigned')::int from seen where k = 'all'), 14, 'Assignments: Asha 11, Bina 2, Chand 1');
select is((select (v->'summary'->>'unique_tasks')::int from seen where k = 'all'), 13, 'Unique tasks: the shared one counts once');
select is((select pg_temp.sum_progress(v) from seen where k = 'all'), (select (v->'summary'->>'assigned')::int from seen where k = 'all'), 'People add up to the total');
select is((select sum((e->>'assigned')::int)::int from seen, jsonb_array_elements(v->'branches') e where k = 'all'), 14, 'So do branches');
select is((select sum((e->>'assigned')::int)::int from seen, jsonb_array_elements(v->'departments') e where k = 'all'), 14, 'and departments');
select ok(not exists(select 1 from seen, jsonb_array_elements(v->'employees') e where k = 'all' and e->>'employee_name' in ('GONE', 'OWNER')), 'Former employees and people without work are not listed');
select is((select count(*)::int from seen, jsonb_array_elements(v->'branches') e where k = 'all'), 2, 'Chand''s work belongs to his branch, whatever branch the task names');

-- 4. One person, one period, every screen
create function pg_temp.person(p jsonb) returns jsonb language sql as $$ select jsonb_build_object('scope', 'team', 'user_profile_id', pg_temp.fid('Asha')) || p $$;
create function pg_temp.control(p jsonb) returns jsonb language sql as $$ select jsonb_build_object('user_profile_id', pg_temp.fid('Asha')) || p $$;
create function pg_temp.days(a integer, b integer) returns jsonb language sql as $$ select jsonb_build_object('from', (pg_temp.at(a) at time zone 'Asia/Kolkata')::date, 'to', (pg_temp.at(b) at time zone 'Asia/Kolkata')::date) $$;
grant execute on function pg_temp.person(jsonb), pg_temp.control(jsonb), pg_temp.days(integer, integer) to authenticated;
create temp table period (name text primary key, f jsonb, want integer);
insert into period values ('last 30 days', pg_temp.days(-29, 0), 8), ('today', '{"range":"today"}', 4), ('all time', '{"range":"all_time"}', 11), ('custom', pg_temp.days(-6, -4), 3), ('one year', pg_temp.days(-300, 65), 10);
select is((get_employee_task_progress(pg_temp.control(f))->'summary'->>'assigned')::int, want, 'Task Control summary, ' || name) from period order by name;
select is((get_task_performance_dashboard_v1(pg_temp.person(f))->'summary'->>'assigned')::int, want, 'Person report, ' || name) from period order by name;
select is((get_task_performance_records_v1(pg_temp.person(f), 'assigned')->>'total')::int, want, 'The records behind it, ' || name) from period order by name;
select is((get_task_evidence_workspace(pg_temp.control(f))->'membership'->>'assignments')::int, want, 'Task Control list, ' || name) from period order by name;
select pg_temp.login('Asha');
select is((pg_temp.home('today')->>'total')::int, 4, 'Asha''s own Home says the same for today');
select is((pg_temp.home('overall')->>'total')::int, 11, 'and for all time');
select is((get_task_performance_dashboard_v1('{"scope":"me","range":"all_time"}')->'summary'->>'assigned')::int, 11, 'as does her own report');
select throws_ok($$ select get_employee_task_progress('{}') $$, '42501', null, 'Staff cannot read the team');
select throws_ok(format($$ select get_task_performance_dashboard_v1('{"scope":"team","user_profile_id":"%s"}') $$, pg_temp.fid('Bina')), '42501', null, 'or a colleague');

-- 5. Buckets reconcile and drill down
select pg_temp.login('Owner');
create temp table buckets as select (get_employee_task_progress(pg_temp.control('{"range":"all_time"}'))->'summary') s;
select is((select (s->>'on_time')::int + (s->>'late')::int + (s->>'completed_untimed')::int + (s->>'pending')::int + (s->>'in_progress')::int + (s->>'overdue')::int from buckets), 11, 'Every assignment is in exactly one bucket');
select is((select (s->>'completed_untimed')::int from buckets), 1, 'A completion without a time is neither on time nor late');
select is((select (s->>'late')::int from buckets), 2, 'Late: the old task finished today and the second visit');
select is((select (s->>'overdue')::int from buckets), 2, 'Overdue: the open task and the open visit from earlier days');
select results_eq($$ select b, (get_task_performance_records_v1(pg_temp.person('{"range":"all_time"}'), b)->>'total')::int from unnest(array['completed', 'on_time', 'late', 'completed_untimed', 'remaining', 'overdue']) b $$,
  $$ select b, case b when 'completed' then (s->>'on_time')::int + (s->>'late')::int + (s->>'completed_untimed')::int when 'remaining' then (s->>'pending')::int + (s->>'in_progress')::int + (s->>'overdue')::int else (s->>b)::int end from buckets, unnest(array['completed', 'on_time', 'late', 'completed_untimed', 'remaining', 'overdue']) b $$, 'Each figure opens exactly as many records');

-- 6. The list says what no figure counts
create temp table list as select get_task_evidence_workspace(jsonb_build_object('page_size', 100) || pg_temp.days(-29, 0)) b;
select is((select b->'membership'->>'rejected' from list), '1', 'Rejected work is listed and said not to count');
select is((select b->'membership'->>'no_active_doer' from list), '2', 'So is work nobody active is doing');
select is((select b->'membership'->>'start_forms' from list), '1', 'and a start form');
select is((select b->'membership'->>'outside_period' from list), '1', 'and work planned in the period but due after it');
select is((select (b->'membership'->>'unique_tasks')::int + 5 from list), (select (b->>'tasks_total')::int from list), 'Counted and not counted make the whole list');
select ok((select not exists(select 1 from jsonb_array_elements(b->'tasks') r where r->>'task_id' = pg_temp.id('Mirror of visit 1')::text) from list), 'A mirror row is not a second task');
select is((select count(*)::int from list, jsonb_array_elements(b->'tasks') r where r->>'task_title' = 'Inspect'), 2, 'Two visits of one step are two pieces of work');
select ok((select bool_and((r->>'counted')::boolean = (r->>'not_counted_reason' is null)) from list, jsonb_array_elements(b->'tasks') r), 'Every row says whether it counts');

-- 7. One filter everywhere: search and kind
select is((get_employee_task_progress('{"range":"all_time","search":"polish"}')->'summary'->>'assigned')::int, 1, 'Search reaches the figures');
select is((get_task_evidence_workspace('{"range":"all_time","search":"polish"}')->'membership'->>'assignments')::int, 1, 'and the list');
select is((get_task_performance_records_v1('{"scope":"team","range":"all_time","search":"polish"}', 'assigned')->>'total')::int, 1, 'and the records');
select is((get_employee_task_progress('{"range":"all_time","kind":"fms"}')->'summary'->>'assigned')::int, 3, 'Type reaches the figures');
select is((get_employee_task_progress('{"range":"all_time","search":"bina"}')->'summary'->>'assigned')::int, 2, 'A name finds that person''s work');
select throws_ok($$ select get_employee_task_progress('{"range":"forever"}') $$, '22023', 'Date range is invalid', 'Unknown ranges are refused');

-- 8. Scope
select pg_temp.login('Lead');
select is((get_employee_task_progress('{"range":"all_time"}')->'summary'->>'assigned')::int, 13, 'A manager sees their own branch');
select throws_ok(format($$ select get_employee_task_progress('{"branch_id":"%s"}') $$, pg_temp.id('b2')), '42501', 'Branch is not authorized', 'and no other');
select pg_temp.login('Foreign');
select is((get_employee_task_progress('{"range":"all_time"}')->'summary'->>'assigned')::int, 0, 'Another company sees nothing');

-- 9. Paging never caps a total
reset role;
insert into task_instances (tenant_id, branch_id, department_id, task_type, title, priority, planned_datetime, due_datetime, status, actual_datetime, created_by)
  select pg_temp.id('company'), pg_temp.id('b2'), pg_temp.id('d1'), 'delegation', 'Bulk ' || n, 'medium', pg_temp.at(-1), pg_temp.at(-1), 'completed', pg_temp.at(-1, '10:00'), pg_temp.fid('Owner') from generate_series(1, 130) n;
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) select id, pg_temp.fid('Chand'), 'doer', true, true from task_instances where title like 'Bulk %' and tenant_id = pg_temp.id('company');
set local role authenticated;
select pg_temp.login('Owner');
create temp table pages as select n, get_task_performance_records_v1(jsonb_build_object('scope', 'team', 'range', 'all_time', 'user_profile_id', pg_temp.fid('Chand')), 'assigned', null, n * 50, 50) b from generate_series(0, 2) n;
select is((select count(distinct r->>'work_id')::int from pages, jsonb_array_elements(b->'rows') r), 131, 'Three pages hold all 131, none twice');
select is((select min((b->>'total')::int) from pages), 131, 'and every page says 131');

-- 10. The Tasks page: Today, exact columns, no task in two of them
select pg_temp.login('Asha');
create temp table board as select st, task_workspace_page(jsonb_build_object('mode', 'board', 'subsection', 'any', 'scope', 'today', 'status', st, 'kind', 'all'), 0, 50) b from unnest(array['overdue', 'todo', 'started', 'completed', 'all']) st;
select is((select sum((b->>'total')::int)::int from board where st <> 'all'), (select (b->>'total')::int from board where st = 'all'), 'The four columns add up to the board');
select is((select count(*)::int from (select i from board, jsonb_array_elements_text(b->'ids') i where st <> 'all' group by i having count(*) > 1) d), 0, 'and no task is in two');
select ok((select b->'ids' ? pg_temp.id('Old done today')::text from board where st = 'completed'), 'Old work finished today shows as done today');
select ok((select b->'ids' ? pg_temp.id('Earlier open')::text from board where st = 'overdue'), 'Open work from earlier days shows as overdue');
select ok((select not (b->'ids' ? pg_temp.id('Next month')::text) from board where st = 'all'), 'Next month''s work does not show today');
select is((select b->'counts'->>'started' from board where st = 'all'), '0', 'The server counts started work itself');

-- 11. A visit with no deadline: all time counts it, no period claims it, and no month is made up for it
reset role;
update fms_instance_stages set planned_datetime = null where id = pg_temp.id('visit 1');
set local role authenticated;
create temp table undated as select get_task_performance_dashboard_v1('{"scope":"me","range":"all_time"}') b;
select is((select (b->'summary'->>'assigned')::int from undated), 11, 'Work without a date still counts in all time');
select is((select (b->'summary'->>'completed_untimed')::int from undated), 2, 'its timing is unknown, not late');
select ok((select bool_and(t->>'bucket_start' is not null) from undated, jsonb_array_elements(b->'trend') t), 'and the trend has no point without a month');

-- 12. A dated occurrence awaiting cover is visible for the original employee in the Tasks list.
reset role;
do $$
declare schedule_id uuid;
begin
  insert into task_templates (tenant_id, branch_id, department_id, title, task_type, recurrence_rule, schedule_kind, starts_on, planned_time, due_time, is_active, default_assignee_type, default_assignee_user_id, assignment_status, created_by)
  values (pg_temp.id('company'), pg_temp.id('b2'), pg_temp.id('d1'), 'Coverage fixture', 'delegation', 'FREQ=DAILY', pg_temp.at(-2)::date, '00:00', '00:10', true, 'specific_user', pg_temp.fid('Chand'), 'assigned', pg_temp.fid('Owner'))
  returning id into schedule_id;
  insert into task_instances (tenant_id, branch_id, department_id, task_template_id, task_type, title, priority, status, planned_datetime, due_datetime, scheduled_date, coverage_status, coverage_original_assignee_id, created_by)
  select pg_temp.id('company'), pg_temp.id('b2'), pg_temp.id('d1'), schedule_id, 'delegation', 'Coverage fixture ' || d, 'medium', 'pending',
    pg_temp.at(d, '00:00'), pg_temp.at(d, '00:10'), (pg_temp.at(d, '00:00') at time zone 'Asia/Kolkata')::date,
    'coverage_required', pg_temp.fid('Chand'), pg_temp.fid('Owner')
  from unnest(array[0,-1]) dates(d);
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active)
  select id, pg_temp.fid('Chand'), 'doer', true, false from task_instances where task_template_id=schedule_id;
end $$;
create function pg_temp.coverage_filter(p_name text) returns jsonb language sql stable as $$
  select jsonb_build_object('user_profile_id', pg_temp.fid(p_name), 'search', 'Coverage fixture', 'include_coverage', 1, 'kind', 'recurring', 'range', 'today')
$$;
grant execute on function pg_temp.coverage_filter(text) to authenticated;
set local role authenticated;
select pg_temp.login('Owner');
create temp table coverage_list as select get_task_evidence_workspace(pg_temp.coverage_filter('Chand')) b;
select is((select b->>'tasks_total' from coverage_list), '1', 'Today shows the current uncovered occurrence, without carrying yesterday over');
select is((select b->'tasks'->0->>'not_counted_reason' from coverage_list), 'coverage_required', 'The task is explicitly marked Coverage required');
select is((select b->'tasks'->0->>'counted' from coverage_list), 'false', 'It is listed outside counted work');
select is((select b->'tasks'->0->>'overdue' from coverage_list), 'false', 'Waiting for coverage is not employee overdue work');
select is((select b->'membership'->>'assignments' from coverage_list), '0', 'The original employee has no active assignment for it');
select is((select b->'stats'->>'tasks_total' from coverage_list), '0', 'Task evidence totals are not expanded by coverage-only work');
select is((select b->'kind_counts'->>'recurring' from coverage_list), '1', 'The Recurring chip reflects the visible list');
select is(get_task_evidence_workspace(pg_temp.coverage_filter('Chand') - 'include_coverage')->>'tasks_total', '0', 'Standard and bulk-action reads keep the old selection');
select is(get_task_evidence_workspace((pg_temp.coverage_filter('Chand') - 'range') || pg_temp.days(-1, -1))->>'tasks_total', '1', 'An explicit historical date can find its uncovered occurrence');
select is(get_task_evidence_workspace(pg_temp.coverage_filter('Bina'))->>'tasks_total', '0', 'The coverage is listed only for its original employee');
select pg_temp.login('Lead');
select is(get_task_evidence_workspace(pg_temp.coverage_filter('Chand'))->>'tasks_total', '0', 'A manager cannot use the coverage option to see another branch');
select pg_temp.login('Foreign');
select is(get_task_evidence_workspace(pg_temp.coverage_filter('Chand'))->>'tasks_total', '0', 'A Super Admin in another tenant cannot read the occurrence');
select pg_temp.login('Asha');
select throws_ok($$ select public.get_task_evidence_workspace(pg_temp.coverage_filter('Chand')) $$, '42501', null, 'Staff cannot use the management read');

select * from finish();
rollback;
