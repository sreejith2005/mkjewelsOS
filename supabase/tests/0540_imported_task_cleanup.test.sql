begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(41);
-- Migration 0397 withdrew tasks.delete from Admin by default; this test keeps an Admin as the task administrator who deletes.
update permission_catalog set default_roles = array_append(default_roles, 'admin') where key = 'tasks.delete' and not ('admin' = any(default_roles));
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('20800000-0000-4000-8000-000000000001','authenticated','authenticated','admin-208@example.invalid',crypt('local-test-only',gen_salt('bf')),now(),'{}','{}',now(),now());
insert into public.tenants(id,name,slug) values('20810000-0000-4000-8000-000000000001','Import 208','import-208');
insert into public.branches(id,tenant_id,name,code) values('20820000-0000-4000-8000-000000000001','20810000-0000-4000-8000-000000000001','Import Branch 208','I208');
insert into public.departments(id,tenant_id,branch_id,name,code) values('20830000-0000-4000-8000-000000000001','20810000-0000-4000-8000-000000000001','20820000-0000-4000-8000-000000000001','Import Department 208','D208');
insert into public.user_profiles(id,auth_user_id,tenant_id,branch_id,department_id,employee_name,personal_mobile,email,employee_code,user_role,working_status,account_status,is_login_enabled)
values('20840000-0000-4000-8000-000000000001','20800000-0000-4000-8000-000000000001','20810000-0000-4000-8000-000000000001','20820000-0000-4000-8000-000000000001','20830000-0000-4000-8000-000000000001','Import Admin 208','0000002081','admin-208@example.invalid','I208-1','admin','active','active',true);
insert into public.dropdown_masters(tenant_id,master_type,label,value,sort_order,created_by)
values('20810000-0000-4000-8000-000000000001','task_category','Import Category 208','import_category_208',1,'20840000-0000-4000-8000-000000000001');

create function pg_temp.import_row(p_source_row integer,p_task_key text,p_task_type text,p_destination text,p_schedule_kind text,p_title text) returns jsonb language sql as $$
select jsonb_build_object(
  'source_row',p_source_row,'task_key',p_task_key,'destination',p_destination,'schedule_kind',p_schedule_kind,
  'task_type',p_task_type,'core_task_label','Opening group','title',p_title,'description','Unlock before opening',
  'priority','medium','branch','I208','department','Import Department 208','category','Import Category 208',
  'assignee_email','admin-208@example.invalid','assignee_profile_id','','assignee_name','Import Admin 208',
  'verifier_label','','verifier_profile_id','','starts_on',(now() at time zone 'Asia/Kolkata')::date::text,
  'start_time','09:00','due_time','10:00','planned_at',(now() at time zone 'Asia/Kolkata')::date::text||' 09:00',
  'due_at',(now() at time zone 'Asia/Kolkata')::date::text||' 10:00',
  'recurrence_rule',case when p_schedule_kind='daily' then 'FREQ=DAILY' else null end,
  'requires_upload',false,'verification_required',false,'buddy_assignment_allowed',false,'is_active',true,
  'assignment_status','assigned','checklist',jsonb_build_array(jsonb_build_object('item_text',p_title,'required',true))
)
$$;
grant execute on function pg_temp.import_row(integer,text,text,text,text,text) to authenticated;

create temp table cleanup_fixture (kind text primary key, id uuid);
grant all on cleanup_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','20800000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
insert into cleanup_fixture values ('batch',(begin_task_bulk_import(repeat('e',64),'cleanup.csv',3)->>'batch_id')::uuid);
create function pg_temp.cleanup_rows() returns jsonb language sql as $body$
  select jsonb_build_array(
    pg_temp.import_row(2,'bad-schedule','checklist','recurring_todo','daily','Bad schedule'),
    pg_temp.import_row(3,'valid-one-off','delegation','tasks','one_time','Valid one-off'),
    pg_temp.import_row(4,'bad-inactive','delegation','recurring_todo','daily','Bad inactive') || '{"is_active": false, "starts_on": null}'::jsonb
  )
$body$;
select is((commit_task_bulk_import_chunk((select id from cleanup_fixture where kind='batch'),pg_temp.cleanup_rows())->>'created')::int,3,'fixture imports a mixed batch');
reset role;
insert into task_instances(id,tenant_id,branch_id,department_id,task_type,title,status,planned_datetime,source,created_by)
select '20850000-0000-4000-8000-000000000001',tenant_id,branch_id,department_id,'delegation','Valid manual','pending',planned_datetime,'manual',created_by
from task_instances where title='Valid one-off';
update task_instances set status='completed',actual_datetime=planned_datetime+interval '1 day',completed_by=created_by where title='Bad schedule';
insert into task_instances(id,tenant_id,branch_id,department_id,task_template_id,task_type,title,status,planned_datetime,due_datetime,source,created_by)
select '20850000-0000-4000-8000-000000000002',tenant_id,branch_id,department_id,task_template_id,task_type,
  'Overdue imported occurrence','pending',planned_datetime-interval '1 day',planned_datetime-interval '1 day',source,created_by
from task_instances where title='Bad schedule';
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active)
values ('20850000-0000-4000-8000-000000000002','20840000-0000-4000-8000-000000000001','doer',true,true);
insert into tenants(id,name,slug) values('20810000-0000-4000-8000-000000000002','Other company','other-208');
insert into task_import_batches(id,tenant_id,created_by,import_hash,source_headers,requested_count,outcome,completed_at)
values ('20850000-0000-4000-8000-000000000005','20810000-0000-4000-8000-000000000002',
  '20840000-0000-4000-8000-000000000001',repeat('f',64),array['test'],1,'completed',now());
insert into cleanup_fixture values ('foreign','20850000-0000-4000-8000-000000000005');
create function pg_temp.date_filter() returns jsonb language sql as $body$
  select jsonb_build_object('from', day, 'to', day, 'kind','recurring')
  from (select (now() at time zone 'Asia/Kolkata')::date as day) q
$body$;
create function pg_temp.overdue_filter() returns jsonb language sql as $body$
  select jsonb_build_object('from', day, 'to', day, 'kind','recurring')
  from (select (now() at time zone 'Asia/Kolkata')::date-1 as day) q
$body$;
create function pg_temp.batch_filter() returns jsonb language sql as $body$
  select jsonb_build_object('batch_id',id) from cleanup_fixture where kind='batch'
$body$;
grant execute on function pg_temp.date_filter(), pg_temp.overdue_filter(), pg_temp.batch_filter(), pg_temp.cleanup_rows() to authenticated;
select ok(not has_function_privilege('anon','public.delete_imported_tasks_with_audit(text,jsonb,text,text,text)','execute'),'anon cannot call cleanup');
select ok(not has_function_privilege('service_role','public.delete_imported_tasks_with_audit(text,jsonb,text,text,text)','execute'),'service role cannot call cleanup');
set local role authenticated;
select throws_ok($test$select delete_imported_tasks_with_audit('dates',pg_temp.date_filter())$test$,'42501','Imported task deletion denied','Admin cannot clean up across the company');
reset role;
update user_profiles set user_role='super_admin' where id='20840000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok($test$select delete_imported_tasks_with_audit('batch',jsonb_build_object('batch_id',(select id from cleanup_fixture where kind='foreign')))$test$,'22023','Completed import batch is unavailable.','unknown or out-of-tenant batch cannot be selected');
select is((delete_imported_tasks_with_audit('dates',pg_temp.date_filter())->>'tasks')::int,1,'date preview finds only imported recurring occurrences');
select is((delete_imported_tasks_with_audit('dates',pg_temp.date_filter()||'{"status":"unfinished"}')->>'tasks')::int,0,'date status filter excludes completed work');
select is((delete_imported_tasks_with_audit('dates',pg_temp.date_filter())->>'schedules')::int,0,'date cleanup preserves schedules');
select is(jsonb_array_length(delete_imported_tasks_with_audit('batches',pg_temp.date_filter()-'kind')->'batches'),1,'same-day batch listing finds the upload');
insert into cleanup_fixture values ('replay',(begin_task_bulk_import(repeat('a',64),'replay.csv',3)->>'batch_id')::uuid);
select is((commit_task_bulk_import_chunk((select id from cleanup_fixture where kind='replay'),pg_temp.cleanup_rows())->>'replayed')::int,3,'the second upload only replays earlier rows');
select is((delete_imported_tasks_with_audit('batch',jsonb_build_object('batch_id',(select id from cleanup_fixture where kind='replay')))->>'schedules')::int,0,'a replay cannot take ownership of older schedules');
create temp table import_cleanup_preview as select delete_imported_tasks_with_audit('batch',pg_temp.batch_filter()) result;
select is((select (result->>'schedules')::int from import_cleanup_preview),2,'batch preview includes inactive recurring schedules');
select is((select (result->>'completed')::int from import_cleanup_preview),1,'batch preview includes completed occurrences');
select is((get_employee_task_progress(pg_temp.date_filter()-'kind')->'employees'->0->>'completed')::int,1,
  'the completed occurrence is counted in task performance before deletion');
select is((get_task_performance_dashboard_v1(pg_temp.date_filter())->'summary'->>'late')::int,1,
  'the late completion contributes to the dashboard penalty inputs before cleanup');
select is((get_task_performance_dashboard_v1(pg_temp.overdue_filter())->'summary'->>'overdue')::int,1,
  'the unfinished recurring occurrence contributes to the dashboard overdue penalty input');
select throws_ok($test$select delete_imported_tasks_with_audit('batch',pg_temp.batch_filter(),'stale','DELETE IMPORTED TASKS','Wrong schedules')$test$,'40001','The selection changed. Preview it again.','stale preview cannot write');
select is((delete_imported_tasks_with_audit('batch',pg_temp.batch_filter(),(select result->>'snapshot' from import_cleanup_preview),'DELETE IMPORTED TASKS','Wrong schedules')->>'tasks')::int,2,'batch confirmation removes occurrences across dates');
select is((select count(*)::int from task_instances_live where title in ('Valid manual','Valid one-off','Bad schedule')),2,'live reporting keeps manual and one-time tasks and excludes the deleted completion');
select is((select count(*)::int from task_templates where title in ('Bad schedule','Bad inactive')),0,'both schedules are retired');
select is((get_employee_task_progress(pg_temp.date_filter()-'kind')->'employees'->0->>'completed')::int,0,
  'the deleted occurrence no longer contributes a completion to Task Control');
select is((get_task_performance_dashboard_v1(pg_temp.date_filter())->'summary'->>'late')::int,0,
  'the dashboard no longer counts the removed occurrence as a late task');
select is((get_task_performance_dashboard_v1(pg_temp.overdue_filter())->'summary'->>'overdue')::int,0,
  'the removed unfinished occurrence contributes no overdue penalty');
select is((select count(*)::int from audit_logs where action='imported_tasks_deleted'),1,'cleanup is audited');
select is((commit_task_bulk_import_chunk((begin_task_bulk_import(repeat('e',64),'cleanup.csv',3)->>'batch_id')::uuid,pg_temp.cleanup_rows())->>'created')::int,2,'reimport restores only the retired schedules');
create temp table date_cleanup_preview as select delete_imported_tasks_with_audit('dates',pg_temp.date_filter()||'{"kind":"one_time"}') result;
select is((select (result->>'tasks')::int from date_cleanup_preview),1,'same-date manual work is absent from the one-time preview');
select is((delete_imported_tasks_with_audit('dates',pg_temp.date_filter()||'{"kind":"one_time"}',
  (select result->>'snapshot' from date_cleanup_preview),'DELETE IMPORTED TASKS','Correct this date')->>'tasks')::int,1,'date cleanup removes the imported one-time task');
select is((select count(*)::int from task_instances_live where title='Valid manual'),1,'manual task survives date cleanup');
select is((select count(*)::int from task_templates where title in ('Bad schedule','Bad inactive')),2,'date cleanup leaves the recurring schedules');

-- A batch with a standing duty must be discoverable even without scheduled rows.
insert into cleanup_fixture values ('anytime',(begin_task_bulk_import(repeat('c',64),'anytime.csv',1)->>'batch_id')::uuid);
create function pg_temp.anytime_row() returns jsonb language sql as $body$
  select jsonb_build_array(pg_temp.import_row(2,'imported-anytime','checklist','recurring_todo','as_required','Imported anytime')
    || '{"is_active": false, "recurrence_rule": "FREQ=DAILY", "starts_on": null}'::jsonb)
$body$;
grant execute on function pg_temp.anytime_row() to authenticated;
select is((commit_task_bulk_import_chunk((select id from cleanup_fixture where kind='anytime'),pg_temp.anytime_row())->>'created')::int,1,
  'fixture imports a standing duty');
insert into cleanup_fixture select 'imported_duty',id from task_templates where title='Imported anytime';
reset role;
insert into task_templates(tenant_id,branch_id,department_id,title,task_type,schedule_kind,default_assignee_type,default_assignee_user_id,assignment_status,is_active,created_by)
select tenant_id,branch_id,department_id,'Manual anytime',task_type,schedule_kind,default_assignee_type,default_assignee_user_id,assignment_status,false,created_by
from task_templates where title='Imported anytime';
set local role authenticated;
select is(jsonb_array_length(get_my_on_demand_duties()->'duties'),2,'employee sees both imported and manual duties');
insert into cleanup_fixture select 'started_duty',start_on_demand_task_with_audit(id) from cleanup_fixture where kind='imported_duty';
create function pg_temp.anytime_batch_filter() returns jsonb language sql as $body$
  select jsonb_build_object('batch_id',id,'include_anytime',true) from cleanup_fixture where kind='anytime'
$body$;
grant execute on function pg_temp.anytime_batch_filter() to authenticated;
select ok(not (delete_imported_tasks_with_audit('batches',pg_temp.date_filter()-'kind')->'batches'
  @> (select jsonb_build_array(jsonb_build_object('id',id)) from cleanup_fixture where kind='anytime')), 'old clients keep their recurring-only batch scope');
select ok(delete_imported_tasks_with_audit('batches',(pg_temp.date_filter()-'kind')||'{"include_anytime":true}')->'batches'
  @> (select jsonb_build_array(jsonb_build_object('id',id)) from cleanup_fixture where kind='anytime'), 'anytime-only import appears in batch search');
create temp table anytime_cleanup_preview as select delete_imported_tasks_with_audit('batch',pg_temp.anytime_batch_filter()) result;
select is((select (result->>'schedules')::int from anytime_cleanup_preview),1,'preview includes the imported standing duty');
select is((select (result->>'tasks')::int from anytime_cleanup_preview),1,'preview includes the task launched from the imported duty');
select is((delete_imported_tasks_with_audit('batch',pg_temp.anytime_batch_filter(),(select result->>'snapshot' from anytime_cleanup_preview),
  'DELETE IMPORTED TASKS','Remove imported standing duty')->>'schedules')::int,1,'confirmed batch cleanup retires the imported standing duty');
select is((select count(*)::int from task_instances_live where id=(select id from cleanup_fixture where kind='started_duty')),0,
  'started task from the imported duty disappears from live tasks');
select is(get_my_on_demand_duties()->'duties'->0->>'title','Manual anytime','employee retains their manually created duty');
select is(jsonb_array_length(get_my_on_demand_duties()->'duties'),1,'employee can no longer see the imported duty');
select is((commit_task_bulk_import_chunk((begin_task_bulk_import(repeat('c',64),'anytime.csv',1)->>'batch_id')::uuid,pg_temp.anytime_row())->>'created')::int,1,
  'the same standing duty can be reimported after deletion');
reset role;
update user_profiles set is_login_enabled=false where id='20840000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok($test$select delete_imported_tasks_with_audit('dates',pg_temp.date_filter())$test$,'42501','Imported task deletion denied','disabled Super Admin cannot clean up');
reset role;
select * from finish();
rollback;
