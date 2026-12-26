-- 0635: uploads to an employee whose due day is a day off, reasons shown, only the key required (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create temporary table st_fixture(name text primary key,id uuid);
grant select,insert on st_fixture to authenticated,service_role;
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; a uuid; u uuid; person text; f uuid;
begin
  insert into tenants(name,slug) values('Trigger test','trigger-test') returning id into t;
  insert into branches(tenant_id,name,code) values(t,'Main','TRG') returning id into b;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','TRG') returning id into d;
  insert into tenants(name,slug) values('Other jeweller','other-jeweller') returning id into t2;
  insert into branches(tenant_id,name,code) values(t2,'Other','OTH') returning id into b2;
  insert into departments(tenant_id,branch_id,name,code) values(t2,b2,'Sales','OTH') returning id into d2;
  foreach person in array array['sales','manager','admin','other_admin','resigned'] loop
    insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
      values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-st@test.local','x',now(),now()) returning id into a;
    insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled)
      values(case when person='other_admin' then t2 else t end,a,case when person='other_admin' then b2 else b end,case when person='other_admin' then d2 else d end,
        'ST '||person,'ST-'||person,person||'-st@test.local',
        case person when 'manager' then 'manager' when 'admin' then 'super_admin' when 'other_admin' then 'super_admin' else 'staff' end::user_role,
        (case when person='resigned' then 'resigned' else 'active' end)::working_status,person<>'resigned') returning id into u;
    insert into st_fixture values(person,u),(person||'_auth',a);
  end loop;
  insert into st_fixture values('tenant',t),('tenant2',t2),('branch',b),('dept',d);
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from st_fixture where name=p $$;
create function pg_temp.act(p_person text) returns void language sql as $$
  select set_config('request.jwt.claim.sub',(select id::text from st_fixture where name=p_person||'_auth'),true),
         set_config('request.jwt.claim.role','authenticated',true),
         set_config('request.jwt.claims',jsonb_build_object('sub',(select id::text from st_fixture where name=p_person||'_auth'),'role','authenticated')::text,true);
$$;
create function pg_temp.as_service() returns void language sql as $$
  select set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claims','{"role":"service_role"}',true);
$$;
-- A draft: Follow-Up 1 (task) -> Follow-Up 2 (task). Both use a fixed employee (the manager).
create function pg_temp.draft(p_name text,p_mode text,p_trigger jsonb,p_first_type text default 'task') returns uuid language plpgsql as $$
declare flow uuid; s1 uuid; s2 uuid; admin uuid:=pg_temp.fx('admin'); rule jsonb:='{"assignment":{"mode":"fixed_employee","sources":[],"allowHandoff":false},"deadlineEnabled":true,"timingMethod":"tat_hours","tatHours":24,"tatMinutes":1440,"tatUnit":"hours"}';
begin
  insert into fms_flows(tenant_id,family_id,version,name,scope_type,status,is_active,created_by,updated_by,assignment_version,start_mode,start_trigger)
    values(pg_temp.fx('tenant'),gen_random_uuid(),1,p_name,'tenant','draft',true,admin,admin,2,p_mode,p_trigger) returning id into flow;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule,completion_rule)
    values(flow,'follow_1','Follow-Up 1',p_first_type::fms_step_type,0,true,rule,(case when p_first_type='approval' then 'manager_approval' else 'any_doer' end)::fms_completion_rule) returning id into s1;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule)
    values(flow,'follow_2','Follow-Up 2','task',1,true,rule) returning id into s2;
  update fms_stages set default_next_stage_id=s2 where id=s1;
  insert into fms_stage_assignees(fms_stage_id,assignee_type,user_profile_id,sort_order) values(s1,'specific_user',pg_temp.fx('manager'),0),(s2,'specific_user',pg_temp.fx('manager'),0);
  return flow;
end $$;

create function pg_temp.schema_config() returns jsonb language sql as $$
  select '{"titleField":"label","fields":[
    {"id":"key","label":"Record code","type":"identifier","required":true,"unique":true,"visible":true,"aliases":[]},
    {"id":"day","label":"Visit day","type":"date","required":true,"unique":true,"visible":true,"aliases":[]},
    {"id":"label","label":"Record title","type":"text","required":true,"unique":false,"visible":true,"aliases":[]},
    {"id":"private","label":"Private note","type":"text","required":false,"unique":false,"visible":false,"aliases":[]},
    {"id":"phone","label":"Phone","type":"phone","required":false,"unique":false,"visible":true,"aliases":[]}
  ]}'::jsonb
$$;

insert into st_fixture values('upload',pg_temp.draft('Data upload','data_upload',pg_temp.schema_config()));
grant execute on function pg_temp.schema_config(),pg_temp.fx(text) to authenticated;
select pg_temp.act('admin');
set local role authenticated;
select lives_ok($$select publish_fms_flow_with_audit(pg_temp.fx('upload'))$$,'an upload workflow publishes with a composite key');
select throws_ok($$select start_fms_manual_with_audit(pg_temp.fx('upload'),'Wrong path',null,null,null,null,null,gen_random_uuid())$$,'23514',null,'manual start cannot start an upload workflow');
reset role;
select throws_ok($$update fms_flows set start_trigger=pg_temp.schema_config()||'{"titleField":"key"}' where id=pg_temp.fx('upload')$$,'42501',null,'published upload schema is immutable');

create function pg_temp.stage_batch(p_name text,p_rows jsonb,p_flow uuid default pg_temp.fx('upload'))
returns uuid language plpgsql as $$
declare batch uuid:=gen_random_uuid();
begin
  perform begin_fms_upload(p_flow,batch,p_name,jsonb_array_length(p_rows));
  perform append_fms_upload_rows(batch,1,p_rows);
  insert into st_fixture values(p_name,batch);
  perform prepare_fms_upload(batch);
  return batch;
end $$;
grant execute on function pg_temp.stage_batch(text,jsonb,uuid) to authenticated;

set local role authenticated;
set local role authenticated;

select pg_temp.stage_batch('orders','[
  {"key":"Z-1","day":"2026-12-20","label":"One"},
  {"key":"Z-2","day":"2026-12-20","label":"Two","phone":"9820000001 / 9820000002"},
  {"key":"Z-3","day":"soon","label":"Three"},
  {"key":"Z-4","day":"2026-12-20"}]'::jsonb);
reset role;
create function pg_temp.row_of(p_batch text,p_row integer) returns fms_upload_private.rows language sql as $$ select r from fms_upload_private.rows r where batch_id=pg_temp.fx(p_batch) and row_number=p_row $$;
select is((pg_temp.row_of('orders',1)).status,'new','no phone is fine');
select is((pg_temp.row_of('orders',2)).status||': '||(pg_temp.row_of('orders',2)).detail,'new: Left blank, not readable: Phone','an unreadable optional value is left blank and named');
select ok(not (pg_temp.row_of('orders',2)).payload ? 'phone','... and not kept');
select is((pg_temp.row_of('orders',3)).status||': '||(pg_temp.row_of('orders',3)).detail,'invalid: Invalid date for Visit day · Record code Z-3, Visit day soon','an unreadable key is invalid, naming the record');
select is((pg_temp.row_of('orders',4)).detail,'Missing required field Record title · Record code Z-4, Visit day 2026-12-20','a missing required value too');

-- The first step falls due tomorrow, its employee's day off, with no buddy.
update user_profiles set week_off=array[lower(trim(to_char((now()+interval '1 day') at time zone 'Asia/Kolkata','Day')))] where id=pg_temp.fx('manager');
select is((resolve_task_coverage(pg_temp.fx('manager'),((now()+interval '1 day') at time zone 'Asia/Kolkata')::date)).effective_assignee_id,null,'nobody covers that day');
set local role authenticated;
select confirm_fms_upload(pg_temp.fx('orders'));
reset role;
select is(fms_upload_private.process_queue(25),2,'both rows are worked');
select is((select string_agg(status||coalesce(': '||detail,''),' / ' order by row_number) from fms_upload_private.rows where batch_id=pg_temp.fx('orders') and row_number<3),
  'started / started: Left blank, not readable: Phone','they start, keeping the note');
select is((select count(*)::int from fms_instance_stages w join fms_instances i on i.id=w.fms_instance_id where i.fms_flow_id=pg_temp.fx('upload') and w.assigned_to=array[pg_temp.fx('manager')]),2,'the step stays with its employee');
select is(coalesce(current_setting('jewelos.fms_upload_run',true),''),'','the exception ends with the worker');
select throws_ok($$ select fms_assignment_coverage((select id from fms_stages where fms_flow_id=pg_temp.fx('upload') order by sort_order limit 1),pg_temp.fx('tenant'),null,array[pg_temp.fx('manager')],false,now()+interval '1 day') $$,
  '23514','Employee for step Follow-Up 1 is unavailable and needs configured coverage','work a person moves still needs cover');

-- A real problem says what it is.
update user_profiles set is_login_enabled=false where id=pg_temp.fx('manager');
set local role authenticated;
select pg_temp.stage_batch('later','[{"key":"Z-5","day":"2026-12-20","label":"Five"}]'::jsonb);
select confirm_fms_upload(pg_temp.fx('later'));
reset role;
select fms_upload_private.process_queue(25);
select is((pg_temp.row_of('later',1)).status||': '||(pg_temp.row_of('later',1)).detail,'failed: Could not start: No eligible employee for step Follow-Up 1. Select a handoff or configure a valid fallback.','the reason is shown');
update user_profiles set is_login_enabled=true where id=pg_temp.fx('manager');
set local role authenticated;
select retry_fms_upload(pg_temp.fx('later'));
reset role;
select fms_upload_private.process_queue(25);
select is((pg_temp.row_of('later',1)).status,'started','... and Retry failed rows starts it once corrected');
select is(fms_upload_private.failure('23514','new row violates check constraint','rows_check'),'Workflow activation failed (23514). Retry after reviewing workflow settings.','a table error stays plain');
select is(fms_upload_private.failure('23514','Bad 98200 00001 here',''),'Could not start: Bad [number] here','phone-like numbers are removed');

select ok(not has_function_privilege('authenticated','fms_upload_private.run_queue()','execute') and not has_function_privilege('service_role','fms_upload_private.run_queue()','execute')
  and not has_function_privilege('authenticated','fms_upload_private.process_queue(integer)','execute'),'nobody runs the worker by hand');
select is((select command from cron.job where jobname='fms-data-upload'),'call fms_upload_private.run_queue()','the job uses it');
select * from finish();
rollback;
