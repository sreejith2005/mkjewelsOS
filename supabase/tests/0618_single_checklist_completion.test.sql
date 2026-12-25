begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);

create temp table fx (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fx (name) values ('Owner'), ('Doer'), ('Second'), ('Watcher'), ('Stranger'), ('Foreign');
create temp table ids (label text primary key, id uuid not null, item uuid);
do $$
declare company uuid; other uuid; b uuid; b2 uuid; d uuid; d2 uuid;
begin
  insert into tenants (name, slug) values ('Tick 0618', 'tick-0618') returning id into company;
  insert into tenants (name, slug) values ('Tick else 0618', 'tick-else-0618') returning id into other;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'M18') returning id into b;
  insert into branches (tenant_id, name, code) values (other, 'Main', 'M18') returning id into b2;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S18') returning id into d;
  insert into departments (tenant_id, name, code) values (other, 'Sales', 'S18') returning id into d2;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fx;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case name when 'Foreign' then other else company end, case name when 'Foreign' then b2 else b end, case name when 'Foreign' then d2 else d end,
    name, 'T18-' || name, auth_id::text || '@example.invalid', (case when name in ('Owner', 'Foreign') then 'super_admin' else 'staff' end)::user_role, 'active', 'active', true from fx;
end $$;
create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fx where name = p $$;
create function pg_temp.id(p text) returns uuid language sql stable as $$ select id from ids where label = p $$;
create function pg_temp.item(p text) returns uuid language sql stable as $$ select item from ids where label = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fx where name = p $$;
create function pg_temp.task(p_title text, p_items integer, p_status text default 'pending', p_upload boolean default false, p_form uuid default null)
returns uuid language plpgsql as $$
declare v uuid; u user_profiles; i uuid;
begin
  select * into u from user_profiles where id = pg_temp.fid('Owner');
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, priority, planned_datetime, due_datetime, status, requires_upload, requires_form, form_template_id, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'medium', now() + interval '1 hour', now() + interval '1 hour', p_status::task_status, p_upload, p_form is not null, p_form, u.id) returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid('Doer'), 'doer', true, true);
  insert into task_checklists (task_instance_id, item_text, is_required, sort_order) select v, 'Step ' || n, true, n from generate_series(1, p_items) n;
  select id into i from task_checklists where task_instance_id = v order by sort_order limit 1;
  insert into ids values (p_title, v, i);
  return v;
end $$;
select pg_temp.task('One', 1);
select pg_temp.task('Retry', 1);
select pg_temp.task('Three', 3);
select pg_temp.task('None', 0);
select pg_temp.task('Upload', 1, 'pending', true);
insert into form_templates (id, tenant_id, name) values ('06180000-0000-4000-8000-000000000001', (select tenant_id from user_profiles where id = pg_temp.fid('Owner')), 'Form 0618');
select pg_temp.task('Form', 1, 'pending', false, '06180000-0000-4000-8000-000000000001');
select pg_temp.task('Blocked', 1, 'blocked');
select pg_temp.task('Moved', 1);
update task_assignees set is_active = false where task_instance_id = pg_temp.id('Moved');
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (pg_temp.id('Moved'), pg_temp.fid('Second'), 'doer', false, true);
select pg_temp.task('Deleted', 1);
update task_instances set deleted_at = now() where id = pg_temp.id('Deleted');
select pg_temp.task('Archived item', 2);
select pg_temp.login('Owner');
select set_config('jewelos.admin_task_actor', pg_temp.fid('Owner')::text, true);
update task_checklists set deleted_at = now() where task_instance_id = pg_temp.id('Archived item') and id <> pg_temp.item('Archived item');
select set_config('jewelos.admin_task_actor', '', true);
select pg_temp.task('Shared', 1);
insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (pg_temp.id('Shared'), pg_temp.fid('Second'), 'doer', false, true);
insert into task_watchers (tenant_id, task_instance_id, user_profile_id, created_by) select tenant_id, pg_temp.id('Shared'), pg_temp.fid('Watcher'), id from user_profiles where id = pg_temp.fid('Owner');
grant select on fx, ids to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.id(text), pg_temp.item(text), pg_temp.login(text) to authenticated;
create function pg_temp.tick(p text) returns jsonb language sql as $$ select complete_single_checklist_task_with_audit(pg_temp.id(p), pg_temp.item(p)) $$;
grant execute on function pg_temp.tick(text) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);

-- One tap
select pg_temp.login('Doer');
select is(pg_temp.tick('One')->>'outcome', 'completed', 'One tap ticks the step and completes the task');
reset role;
select is((select status::text from task_instances where id = pg_temp.id('One')), 'completed', 'The task is completed');
select ok((select is_completed and completed_by = pg_temp.fid('Doer') from task_checklists where id = pg_temp.item('One')), 'its step is ticked, by the doer');
select ok((select completed_by = pg_temp.fid('Doer') and actual_datetime is not null and completion_mode = 'own' and on_time_status = 'on_time' from task_instances where id = pg_temp.id('One')), 'with the real person, time and timing');
select results_eq($$ select action, count(*)::int from audit_logs where record_id = pg_temp.id('One') group by action order by action $$, $$ values ('task_checklist', 1), ('task_complete', 1) $$, 'and one audit row for each');

-- Again: a retry, a double tap, a second device
set local role authenticated;
select is(pg_temp.tick('One')->>'outcome', 'already_completed', 'A second tap gets the state that is there');
select ok(pg_temp.tick('One')->>'completed_at' is not null, 'with its completion time');
reset role;
select is((select count(*)::int from audit_logs where record_id = pg_temp.id('One')), 2, 'and writes nothing more');

-- Gates: the tick is kept, the task stays open, and the answer names what is owed
set local role authenticated;
select is(pg_temp.tick('Upload'), jsonb_build_object('outcome', 'checked', 'gates', jsonb_build_array('upload'), 'status', 'in_progress', 'completed_at', null, 'review', false), 'A missing file keeps the task open and is named');
select is(pg_temp.tick('Form')->'gates', '["form"]'::jsonb, 'So is a missing form');
reset role;
select ok((select is_completed from task_checklists where id = pg_temp.item('Upload')), 'The tick was saved');
select ok((select status <> 'completed' and actual_datetime is null from task_instances where id = pg_temp.id('Upload')), 'and nothing was marked done');
insert into task_attachments (task_instance_id, file_url, uploaded_by) values (pg_temp.id('Upload'), 'x/y.jpg', pg_temp.fid('Doer'));
set local role authenticated;
select is(pg_temp.tick('Upload')->>'outcome', 'completed', 'With the file there, the same tap completes it');

-- Only one live item
select throws_ok($$ select pg_temp.tick('Three') $$, 'PT409', null, 'A longer checklist is not finished from the card');
reset role;
select ok((select not bool_or(is_completed) from task_checklists where task_instance_id = pg_temp.id('Three')), 'and none of its steps is ticked');
set local role authenticated;
select throws_ok(format($$ select complete_single_checklist_task_with_audit(%L, gen_random_uuid()) $$, pg_temp.id('None')), 'PT409', null, 'Nor is one without a checklist');
select throws_ok(format($$ select complete_single_checklist_task_with_audit(%L, gen_random_uuid()) $$, pg_temp.id('Retry')), 'PT409', null, 'An item that was replaced meanwhile is refused as changed');
select is(pg_temp.tick('Archived item')->>'outcome', 'completed', 'An archived step does not count as a second one');

-- Who
select throws_ok($$ select pg_temp.tick('Blocked') $$, '22023', null, 'Work waiting for cover cannot be completed');
select throws_ok($$ select pg_temp.tick('Moved') $$, '42501', null, 'A former doer cannot complete it');
select throws_ok($$ select pg_temp.tick('Deleted') $$, '42501', null, 'Nor can anyone complete a deleted task');
select pg_temp.login('Watcher');
select throws_ok($$ select pg_temp.tick('Shared') $$, '42501', null, 'An In Loop person only watches');
select pg_temp.login('Stranger');
select throws_ok($$ select pg_temp.tick('Shared') $$, '42501', null, 'Someone else''s task is out of reach');
select pg_temp.login('Owner');
select throws_ok($$ select pg_temp.tick('Shared') $$, '42501', null, 'An administrator is not given the doer''s tap');
select pg_temp.login('Foreign');
select throws_ok($$ select pg_temp.tick('Shared') $$, '42501', null, 'Another company is refused the same way');
reset role;
select ok((select not is_completed from task_checklists where id = pg_temp.item('Shared')), 'None of them left a tick');

-- A shared task keeps its meaning: either doer finishes it, once
set local role authenticated;
select pg_temp.login('Second');
select is(pg_temp.tick('Shared')->>'outcome', 'completed', 'Either doer finishes a shared task');
select pg_temp.login('Doer');
select is(pg_temp.tick('Shared')->>'outcome', 'already_completed', 'and the other finds it done');
reset role;
select is((select completed_by from task_instances where id = pg_temp.id('Shared')), pg_temp.fid('Second'), 'by the one who did it');

-- The gate of 0342 still stands on the ordinary path
set local role authenticated;
select throws_ok(format($$ select update_task_with_audit(%L, 'complete') $$, pg_temp.id('Retry')), '23514', null, 'Completing with an open step is still refused');
select lives_ok(format($$ select update_task_with_audit(%L, 'checklist', %L, true) $$, pg_temp.id('Retry'), pg_temp.item('Retry')), 'A step ticked the older way');
select is(pg_temp.tick('Retry')->>'outcome', 'completed', 'leaves a task one tap completes');

-- Signed out, or a switched-off account
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select pg_temp.tick('Form') $$, null, null, 'Signed out: refused');
reset role;
update user_profiles set is_login_enabled = false where id = pg_temp.fid('Doer');
set local role authenticated;
select pg_temp.login('Doer');
select throws_ok($$ select pg_temp.tick('Form') $$, null, null, 'A switched-off account: refused');
reset role;
select ok((select status <> 'completed' from task_instances where id = pg_temp.id('Form')), 'and the task is still open');
select ok(not has_function_privilege('anon', 'public.complete_single_checklist_task_with_audit(uuid,uuid)', 'EXECUTE'), 'Anon has no right to call it');
select ok(has_function_privilege('authenticated', 'public.complete_single_checklist_task_with_audit(uuid,uuid)', 'EXECUTE'), 'Signed-in people do; the function decides');
select ok(not has_function_privilege('authenticated', 'public.write_task_completion(task_instances,uuid,text,text)', 'EXECUTE'), 'The completion writer itself stays closed');

select * from finish();
rollback;
