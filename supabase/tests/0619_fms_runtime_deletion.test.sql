begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(76);

create temp table fx (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fx (name) values ('Owner'), ('Admin'), ('Granted'), ('Lead'), ('Asha'), ('Bina'), ('Foreign');
create temp table ids (label text primary key, id uuid not null);
do $$
declare company uuid; other uuid; b uuid; b2 uuid; b3 uuid; d uuid; d2 uuid;
begin
  insert into tenants (name, slug) values ('Delete 0619', 'delete-0619') returning id into company;
  insert into tenants (name, slug) values ('Delete else 0619', 'delete-else-0619') returning id into other;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'M19') returning id into b;
  insert into branches (tenant_id, name, code) values (company, 'Second', 'S19') returning id into b2;
  insert into branches (tenant_id, name, code) values (other, 'Main', 'M19') returning id into b3;
  insert into departments (tenant_id, name, code) values (company, 'Work', 'W19') returning id into d;
  insert into departments (tenant_id, name, code) values (other, 'Work', 'W19') returning id into d2;
  insert into ids values ('company', company), ('branch', b), ('branch 2', b2), ('department', d);
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fx;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case name when 'Foreign' then other else company end, case name when 'Foreign' then b3 when 'Lead' then b2 else b end, case name when 'Foreign' then d2 else d end,
    name, 'D19-' || name, auth_id::text || '@example.invalid',
    (case when name in ('Owner', 'Foreign') then 'super_admin' when name in ('Admin', 'Granted') then 'admin' when name = 'Lead' then 'manager' else 'staff' end)::user_role, 'active', 'active', true from fx;
end $$;
create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fx where name = p $$;
create function pg_temp.id(p text) returns uuid language sql stable as $$ select id from ids where label = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fx where name = p $$;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values
  (pg_temp.fid('Granted'), pg_temp.id('company'), 'tasks.delete', 'grant'), (pg_temp.fid('Lead'), pg_temp.id('company'), 'tasks.delete', 'grant');

-- One workflow of three steps, and the runs this file deletes from.
do $$
declare flow uuid := gen_random_uuid(); fam uuid; form uuid;
begin
  insert into fms_flows (id, tenant_id, name, status, is_active, created_by) values (flow, pg_temp.id('company'), 'Repair 0619', 'draft', true, pg_temp.fid('Owner'));
  insert into ids values ('flow', flow), ('s1', gen_random_uuid()), ('s2', gen_random_uuid()), ('s3', gen_random_uuid());
  insert into fms_stages (id, fms_flow_id, name, sort_order) values (pg_temp.id('s1'), flow, 'Inspect', 0), (pg_temp.id('s2'), flow, 'Polish', 1), (pg_temp.id('s3'), flow, 'Deliver', 2);
  update fms_flows set status = 'published' where id = flow;
  insert into form_templates (tenant_id, name) values (pg_temp.id('company'), 'Intake 0619') returning id into form;
  insert into ids values ('form', form);
end $$;
create function pg_temp.run(p text, p_status text default 'active', p_parent uuid default null, p_context jsonb default '{}') returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into fms_instances (tenant_id, branch_id, department_id, fms_flow_id, flow_family_id, flow_version, reference_number, title, status, started_by, parent_instance_id, context, completed_at)
  select f.tenant_id, pg_temp.id('branch'), pg_temp.id('department'), f.id, f.family_id, f.version, 'REF-' || p, p, p_status::fms_instance_status, pg_temp.fid('Owner'), p_parent, p_context, case when p_status = 'completed' then now() end
  from fms_flows f where f.id = pg_temp.id('flow') returning id into v;
  insert into ids values (p, v); return v;
end $$;
create function pg_temp.visit(p text, p_run text, p_stage text, p_status text, p_who text[], p_prev text default null, p_revision text default null, p_number integer default 1) returns uuid language plpgsql as $$
declare v uuid; w text;
begin
  insert into fms_instance_stages (fms_instance_id, fms_stage_id, status, assigned_to, planned_datetime, activated_at, actual_datetime, previous_instance_stage_id, revision_of_id, visit_number)
  values (pg_temp.id(p_run), pg_temp.id(p_stage), p_status::task_status, (select array_agg(pg_temp.fid(x)) from unnest(p_who) x), now() - interval '1 day', now() - interval '2 days', case when p_status = 'completed' then now() - interval '25 hours' end,
    pg_temp.id(p_prev), pg_temp.id(p_revision), p_number) returning id into v;
  foreach w in array p_who loop
    insert into fms_instance_stage_assignees (tenant_id, fms_instance_stage_id, user_profile_id, status, is_active) values (pg_temp.id('company'), v, pg_temp.fid(w), case when p_status = 'completed' then 'completed' else 'assigned' end, true);
  end loop;
  insert into fms_stage_logs (fms_instance_stage_id, actor_id, action) values (v, pg_temp.fid('Owner'), 'activated');
  insert into ids values (p, v); return v;
end $$;

-- A: Inspect twice (a real repeat), then Polish, open and shared by two people.
select pg_temp.run('A');
select pg_temp.visit('A1', 'A', 's1', 'completed', array['Asha']);
select pg_temp.visit('A1b', 'A', 's1', 'completed', array['Asha'], 'A1', 'A1', 2);
select pg_temp.visit('A1c', 'A', 's1', 'completed', array['Asha'], 'A1b', 'A1', 3);
select pg_temp.visit('A2', 'A', 's2', 'overdue', array['Asha', 'Bina'], 'A1c');
insert into notifications (tenant_id, user_profile_id, event_type, title, message, channel, delivered_status, source_module, source_record_id)
  values (pg_temp.id('company'), pg_temp.fid('Asha'), 'fms_stage_assigned', 'Polish', 'Polish', 'in_app', 'delivered', 'fms', pg_temp.id('A2'));
-- B: finished, with a submitted form, a file, a linked run and an old mirrored task row.
insert into form_submissions (id, tenant_id, form_template_id, submitted_by, data, linked_module, linked_record_id, status) values (gen_random_uuid(), pg_temp.id('company'), pg_temp.id('form'), pg_temp.fid('Asha'), '{}', 'fms_entry', pg_temp.id('flow'), 'submitted');
insert into ids select 'submission', id from form_submissions where tenant_id = pg_temp.id('company');
insert into fms_starter_assignments (tenant_id, fms_flow_id, fms_stage_id, form_template_id, user_profile_id, status, assigned_by, completed_at) values (pg_temp.id('company'), pg_temp.id('flow'), pg_temp.id('s1'), pg_temp.id('form'), pg_temp.fid('Asha'), 'completed', pg_temp.fid('Owner'), now());
insert into ids select 'starter', id from fms_starter_assignments where tenant_id = pg_temp.id('company');
select pg_temp.run('B', 'completed', null, jsonb_build_object('form_submission_id', pg_temp.id('submission'), 'starter_assignment_id', pg_temp.id('starter')));
select pg_temp.visit('B1', 'B', 's1', 'completed', array['Asha']);
update fms_instance_stages set form_submission_id = pg_temp.id('submission') where id = pg_temp.id('B1');
select pg_temp.visit('B2', 'B', 's2', 'completed', array['Bina'], 'B1');
insert into fms_evidence (tenant_id, fms_instance_stage_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by) values (pg_temp.id('company'), pg_temp.id('B2'), 'company/b2.jpg', 'b2.jpg', 'image/jpeg', 100, pg_temp.fid('Bina'));
insert into task_instances (tenant_id, branch_id, department_id, task_type, title, planned_datetime, due_datetime, status, actual_datetime, source, source_ref_id, created_by)
  values (pg_temp.id('company'), pg_temp.id('branch'), pg_temp.id('department'), 'fms', 'Mirror of B2', now() - interval '1 day', now() - interval '1 day', 'completed', now() - interval '25 hours', 'fms', pg_temp.id('B2'), pg_temp.fid('Owner'));
insert into ids select 'mirror', id from task_instances where title = 'Mirror of B2';
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (pg_temp.id('mirror'), pg_temp.fid('Bina'), 'doer', true, true);
select pg_temp.run('Child of B', 'active', pg_temp.id('B'));
select pg_temp.visit('C1', 'Child of B', 's1', 'pending', array['Bina']);
-- D: another run of the same workflow, which must not notice any of this.
select pg_temp.run('D');
select pg_temp.visit('D1', 'D', 's1', 'completed', array['Asha']);
select pg_temp.visit('D2', 'D', 's2', 'in_progress', array['Asha'], 'D1');
-- E: open, nothing finished yet.
select pg_temp.run('E');
select pg_temp.visit('E1', 'E', 's1', 'in_review', array['Bina']);
-- J: two parallel branches; the first has arrived at a join that still waits for the second.
select pg_temp.run('J');
select pg_temp.visit('J1', 'J', 's1', 'completed', array['Asha']);
select pg_temp.visit('J2', 'J', 's2', 'pending', array['Bina'], 'J1');
do $$
declare scope uuid;
begin
  insert into fms_execution_scopes (tenant_id, fms_instance_id, split_instance_stage_id, execution_scope_id) values (pg_temp.id('company'), pg_temp.id('J'), pg_temp.id('J1'), gen_random_uuid()) returning id into scope;
  update fms_instance_stages set parallel_scope_id = scope where id in (pg_temp.id('J1'), pg_temp.id('J2'));
  insert into fms_join_arrivals (parallel_scope_id, join_stage_id, branch_stage_id, source_instance_stage_id, execution_path) values (scope, pg_temp.id('s3'), pg_temp.id('s1'), pg_temp.id('J1'), '{}');
end $$;

grant select on fx, ids to authenticated;
create temp table said (label text primary key, body jsonb);
grant all on said to authenticated;
create function pg_temp.look(p text) returns jsonb language sql as $$ select preview_fms_runtime_deletion(pg_temp.id(p)) $$;
-- Deletes what the person previewed: the stage a label names, or the run of that stage.
create function pg_temp.del(p_visit text, p_scope text, p_confirm text default 'DELETE', p_key uuid default gen_random_uuid(), p_reason text default 'Entered by mistake') returns jsonb language plpgsql as $$
declare v jsonb := pg_temp.look(p_visit)->p_scope;
begin return delete_fms_runtime_work_with_audit(p_scope, (v->>'target_id')::uuid, v->>'token', p_reason, p_confirm, p_key); end $$;
create function pg_temp.total(p text) returns integer language sql as $$ select (get_task_performance_dashboard_v1(jsonb_build_object('scope', 'team', 'range', 'all_time', 'user_profile_id', pg_temp.fid(p)))->'summary'->>'assigned')::int $$;
grant execute on function pg_temp.fid(text), pg_temp.id(text), pg_temp.login(text), pg_temp.look(text), pg_temp.del(text, text, text, uuid, text), pg_temp.total(text) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);

-- 1. Who may look and delete
select pg_temp.login('Asha');
select throws_ok($$ select pg_temp.look('A2') $$, '42501', 'FMS deletion is not authorized', 'Staff cannot preview, not even their own step');
select throws_ok(format($$ select delete_fms_runtime_work_with_audit('stage', %L, 'x', 'r', 'DELETE', gen_random_uuid()) $$, pg_temp.id('A2')), '42501', 'FMS deletion is not authorized', 'or delete by calling the function');
select pg_temp.login('Admin');
select throws_ok($$ select pg_temp.look('A2') $$, '42501', 'FMS deletion is not authorized', 'An admin without the delete permission cannot either');
select pg_temp.login('Lead');
select throws_ok($$ select pg_temp.look('A2') $$, '42501', 'FMS deletion is not authorized', 'A manager given the delete permission alone cannot');
select pg_temp.login('Foreign');
select throws_ok($$ select pg_temp.look('A2') $$, 'P0002', 'This FMS work is no longer available', 'Nor is another company''s Super Admin');
select throws_ok($$ select * from fms_runtime_deletions $$, '42501', null, 'The record of deletions is not readable from the app');
select ok(not has_function_privilege('anon', 'public.delete_fms_runtime_work_with_audit(text,uuid,text,text,text,uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'public.fms_runtime_deletion_impact(text,uuid)', 'EXECUTE'), 'Signed-out callers cannot delete, and the unchecked half is closed');

-- 2. The preview says exactly what would happen, and changes nothing
select pg_temp.login('Owner');
insert into said select 'A2', pg_temp.look('A2');
select is((select body->'stage'->'counts'->>'stages' from said where label = 'A2'), '1', 'Stage: one step');
select is((select body->'stage'->'counts'->>'assignments' from said where label = 'A2'), '2', 'with both people it is assigned to');
select is((select body->'stage'->'visits'->0->'assignees' from said where label = 'A2'), '["ASHA", "BINA"]'::jsonb, 'by name');
select is((select body->'stage'->>'holds_run' from said where label = 'A2'), 'true', 'and the run would wait on hold');
select is((select body->'stage'->>'typed_confirmation' from said where label = 'A2'), 'false', 'An open step needs no typed word');
select is((select body->'run'->'counts'->>'stages' from said where label = 'A2'), '4', 'Run: all four visits');
select is((select body->'run'->'counts'->>'completed' from said where label = 'A2'), '3', 'three of them finished');
select is((select body->'run'->>'typed_confirmation' from said where label = 'A2'), 'true', 'which needs DELETE typed');
select is((select body->'run'->'linked_runs'->0->>'reference_number' from (select pg_temp.look('B2') body) b), 'REF-Child of B', 'A linked run is shown');
reset role;
select is((select count(*)::int from fms_runtime_deletions where tenant_id = pg_temp.id('company')), 0, 'Looking deleted nothing');

-- 3. Refusals
set local role authenticated;
select throws_ok($$ select pg_temp.del('A2', 'stage', 'DELETE', gen_random_uuid(), '  ') $$, '22023', null, 'A reason is required');
select throws_ok($$ select pg_temp.del('A2', 'run', 'delete') $$, '22023', 'Type DELETE to confirm', 'A run needs the exact word');
select throws_ok($$ select pg_temp.del('A1b', 'stage', null) $$, '22023', 'Type DELETE to confirm', 'So does finished work');
select throws_ok(format($$ select delete_fms_runtime_work_with_audit('everything', %L, 'x', 'r', 'DELETE', gen_random_uuid()) $$, pg_temp.id('A2')), '22023', null, 'Only a stage or a run');
select throws_ok($$ select pg_temp.del('J1', 'stage') $$, '23514', 'This FMS work cannot be deleted safely: join_waiting', 'A step another step is waiting for is refused, whole');
reset role;
select is((select count(*)::int from fms_join_arrivals where source_instance_stage_id = pg_temp.id('J1')), 1, 'and nothing of it was touched');
insert into said select 'stale', jsonb_build_object('token', (fms_runtime_deletion_impact('stage', pg_temp.id('E1')))->>'token');
update fms_instance_stages set status = 'in_progress', updated_at = now() + interval '1 second' where id = pg_temp.id('E1');
set local role authenticated;
select throws_ok($$ select delete_fms_runtime_work_with_audit('stage', pg_temp.id('E1'), (select body->>'token' from said where label = 'stale'), 'r', null, gen_random_uuid()) $$, 'PT409', null, 'Work that moved on since the preview is refused');
select pg_temp.login('Granted');
select throws_ok($$ select pg_temp.del('A1b', 'stage') $$, '42501', 'Only a Super Admin can delete finished FMS work', 'Someone given the permission cannot remove finished work');
select is((select body->'run'->>'blocked' from (select pg_temp.look('A2') body) x), 'history_super_admin', 'and the preview already says so');

-- 4. One visit of a repeated step
select pg_temp.login('Owner');
select is(pg_temp.total('Asha'), 8, 'Asha: A four, B one, D two, J one');
select is(pg_temp.del('A1', 'stage')->>'outcome', 'deleted', 'The first of three visits to Inspect is deleted');
reset role;
select is((select count(*)::int from fms_instance_stages where fms_instance_id = pg_temp.id('A') and fms_stage_id = pg_temp.id('s1')), 2, 'The two other visits stay');
select results_eq($$ select id, revision_of_id from fms_instance_stages where fms_instance_id = pg_temp.id('A') and fms_stage_id = pg_temp.id('s1') order by visit_number $$, $$ values (pg_temp.id('A1b'), null::uuid), (pg_temp.id('A1c'), pg_temp.id('A1b')) $$, 'still one chain, in order');
select is((select status::text from fms_instances where id = pg_temp.id('A')), 'active', 'Finished history does not stop the run');
select is((select status::text from fms_instance_stages where id = pg_temp.id('A2')), 'overdue', 'nor touch the open step');
set local role authenticated;
select is(pg_temp.total('Asha'), 7, 'and it leaves her figures once');

-- 5. The open step
select is(pg_temp.del('A2', 'stage', null)->>'run_on_hold', 'true', 'Deleting the open step puts the run on hold');
reset role;
select is((select count(*)::int from fms_instance_stages where id = pg_temp.id('A2')), 0, 'The step is gone');
select is((select count(*)::int from fms_instance_stages where fms_instance_id = pg_temp.id('A')), 2, 'No step was made up, repeated or moved on');
select ok((select status = 'on_hold' and held_by = pg_temp.fid('Owner') and hold_reason like 'Stage deleted in Task Control: Polish.%' from fms_instances where id = pg_temp.id('A')), 'and the run says why it waits');
select is((select count(*)::int from notifications where source_record_id = pg_temp.id('A2')), 0, 'Its alert is gone');
set local role authenticated;
select is(pg_temp.total('Bina'), 4, 'It left both people''s figures (Bina: B, C, E, J)');
select lives_ok($$ select resume_fms_instance_with_audit(pg_temp.id('A'), 'Continue') $$, 'An administrator can resume the run');

-- 6. A retry, a double click, a second tab
insert into said select 'again', delete_fms_runtime_work_with_audit('stage', pg_temp.id('A2'), 'whatever', 'r', null, gen_random_uuid());
select is((select body->>'outcome' from said where label = 'again'), 'already_deleted', 'Deleting it again changes nothing');
reset role;
select is((select count(*)::int from audit_logs where module = 'fms_instances' and record_id = pg_temp.id('A') and action = 'fms_stage_deleted'), 2, 'One audit row for each real deletion');

-- 7. A whole run
set local role authenticated;
select is(pg_temp.del('B2', 'run')->>'outcome', 'deleted', 'The finished run is deleted');
reset role;
select is((select count(*)::int from fms_instances where id = pg_temp.id('B')), 0, 'The run is gone');
select is((select count(*)::int from fms_instance_stages where id in (pg_temp.id('B1'), pg_temp.id('B2'))), 0, 'with every step, finished or not');
select is((select count(*)::int from fms_instance_stage_assignees where fms_instance_stage_id in (pg_temp.id('B1'), pg_temp.id('B2'))), 0, 'and their assignments');
select ok((select deleted_at is not null from task_instances where id = pg_temp.id('mirror')), 'and the old task row that mirrored one');
select is((select status from form_submissions where id = pg_temp.id('submission')), 'submitted', 'The submitted form stays');
select ok((select parent_instance_id is null and status = 'active' from fms_instances where id = pg_temp.id('Child of B')), 'The linked run stays and works on, by itself');
select is((select count(*)::int from fms_instance_stages where id = pg_temp.id('C1')), 1, 'with its step');
select is((select status from fms_starter_assignments where id = pg_temp.id('starter')), 'cancelled', 'Its start form does not come back as finished work');
select ok((select removed->'files'->0->>'storage_path' = 'company/b2.jpg' and jsonb_array_length(removed->'visits') = 2 and reason = 'Entered by mistake' and actor_id = pg_temp.fid('Owner') from fms_runtime_deletions where target_id = pg_temp.id('B')), 'The record keeps who, why, the rows and where the file is');
select throws_ok($$ select pg_temp.run('B again', 'active', null, jsonb_build_object('form_submission_id', pg_temp.id('submission'))) $$, '23514', null, 'A late retry of its form cannot start it again');

-- 8. Nothing else noticed
select is((select count(*)::int from fms_instance_stages where fms_instance_id = pg_temp.id('D')), 2, 'Another run keeps its steps');
select is((select status::text from fms_flows where id = pg_temp.id('flow')), 'published', 'The workflow is still published');
select is((select count(*)::int from fms_stages where fms_flow_id = pg_temp.id('flow')), 3, 'with all its steps');
select lives_ok($$ select pg_temp.run('New') $$, 'and new runs start');

-- 9. Every figure and list agrees, All time included
set local role authenticated;
select is(pg_temp.total('Asha'), 5, 'Asha: A two, D two, J one');
select is((get_employee_task_progress(jsonb_build_object('range', 'all_time', 'user_profile_id', pg_temp.fid('Asha')))->'summary'->>'assigned')::int, 5, 'Task Control agrees');
select is((get_task_evidence_workspace(jsonb_build_object('range', 'all_time', 'user_profile_id', pg_temp.fid('Asha')))->>'tasks_total')::int, 5, 'and its list, with nothing left over');
select is(pg_temp.total('Bina'), 3, 'Bina: C, E, J; no trace of the mirror');
select is((get_task_evidence_workspace('{"range":"all_time","search":"REF-B"}')->>'tasks_total')::int, 0, 'Searching for the deleted run finds nothing');
select pg_temp.login('Asha');
select is((get_home_my_work('overall')->>'total')::int, 5, 'Her own Home agrees');
select is((get_fms_task_workspace('{"status":"completed"}')->'counts'->>'completed')::int, 4, 'and her finished FMS work is A twice, D and J: neither the run nor its start form');

-- 10. A selection
select pg_temp.login('Owner');
select is(jsonb_array_length(preview_fms_runtime_deletions('stage', array[pg_temp.id('D1'), pg_temp.id('D2'), pg_temp.id('E1')])), 3, 'Stage by stage: three deletions');
select is(jsonb_array_length(preview_fms_runtime_deletions('run', array[pg_temp.id('D1'), pg_temp.id('D2'), pg_temp.id('E1')])), 2, 'Whole runs: two, however many of their steps were chosen');
select throws_ok($$ select preview_fms_runtime_deletions(null, array[pg_temp.id('D1')]) $$, '22023', null, 'The choice is never assumed');
select throws_ok($$ select preview_fms_runtime_deletions('stage', array[pg_temp.id('D1'), pg_temp.id('B1')]) $$, 'P0002', null, 'A step that is gone stops the preview');
select throws_ok($$ select preview_fms_runtime_deletions('stage', '{}') $$, '22023', null, 'An empty selection is refused');
insert into said select 'pair', preview_fms_runtime_deletions('stage', array[pg_temp.id('D1'), pg_temp.id('D2')]);
select results_eq($$ select delete_fms_runtime_work_with_audit('stage', (x->>'target_id')::uuid, x->>'token', 'Entered by mistake', 'DELETE', gen_random_uuid())->>'outcome' from said, jsonb_array_elements(body) x where label = 'pair' $$, array['deleted', 'deleted'], 'Two chosen stages of one run go with the previews that were confirmed');
select pg_temp.login('Granted');
select is(pg_temp.del('E1', 'run')->>'outcome', 'deleted', 'Someone given the permission deletes a run with nothing finished in it');

-- 11. One record each, and all or nothing
reset role;
select is((select count(*)::int from fms_runtime_deletions where tenant_id = pg_temp.id('company')), 6, 'Six deletions, six records');
select is((select count(*)::int from audit_logs where tenant_id = pg_temp.id('company') and action in ('fms_run_deleted', 'fms_stage_deleted')), 6, 'and six audit rows');
select ok((select bool_and(new_value->>'reason' = 'Entered by mistake' and old_value ? 'counts') from audit_logs where tenant_id = pg_temp.id('company') and action in ('fms_run_deleted', 'fms_stage_deleted')), 'each with its reason and what it removed');
create function pg_temp.fail() returns trigger language plpgsql as $$ begin raise exception 'storage of the record failed'; end $$;
create trigger fail_record before insert on fms_runtime_deletions for each row execute function pg_temp.fail();
set local role authenticated;
select pg_temp.login('Owner');
select throws_ok($$ select pg_temp.del('J2', 'run') $$, 'P0001', 'storage of the record failed', 'When any part fails');
reset role;
select is((select count(*)::int from fms_instance_stages where fms_instance_id = pg_temp.id('J')), 2, 'nothing is deleted');

select * from finish();
rollback;
