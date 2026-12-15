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
declare flow uuid; s1 uuid; s2 uuid; admin uuid:=pg_temp.fx('admin'); rule jsonb:='{"assignment":{"mode":"fixed_employee","sources":[],"allowHandoff":false},"deadlineEnabled":false}';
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
select pg_temp.stage_batch('initial',(select jsonb_agg(jsonb_build_object('key',lpad(n::text,5,'0'),'day','2026-12-20','label','Record '||n,'private','Restricted')) from generate_series(1,100) n));
select is((get_fms_upload_batch(pg_temp.fx('initial'))->'counts'->>'new')::int,100,'preview counts all new records');
reset role;
select is((select count(*) from fms_instances where fms_flow_id=pg_temp.fx('upload')),0::bigint,'preview never starts a workflow');
set local role authenticated;
select confirm_fms_upload(pg_temp.fx('initial'));
select confirm_fms_upload(pg_temp.fx('initial'));
reset role;
select is(fms_upload_private.process_queue(50),50,'worker limits first run to 50');
select is(fms_upload_private.process_queue(50),50,'worker resumes the same batch');
select is((select count(*) from fms_instances where fms_flow_id=pg_temp.fx('upload')),100::bigint,'100 distinct rows are started exactly once');
select is((select count(*) from fms_instance_stages s join fms_instances i on i.id=s.fms_instance_id
  where i.fms_flow_id=pg_temp.fx('upload') and pg_temp.fx('manager')=any(s.assigned_to)),100::bigint,'first stage uses the configured assignee');
select is(fms_upload_private.process_queue(50),0,'finished work is not reprocessed');

set local role authenticated;
select pg_temp.stage_batch('replay',(select jsonb_agg(jsonb_build_object('key',lpad(n::text,5,'0'),'day','20/12/2026','label','Record '||n,'private','Restricted')) from generate_series(1,100) n));
select is((get_fms_upload_batch(pg_temp.fx('replay'))->'counts'->>'existing')::int,100,'normalized replay counts 100 existing');
select is((list_fms_upload_records(pg_temp.fx('upload'),'FMS-','active')->'counts'->>'active')::int,100,'the imported records dashboard uses the existing workflow status');
select is(jsonb_array_length(list_fms_upload_records(pg_temp.fx('upload'),null,'active')->'records'),50,'the imported records dashboard is paginated');
select ok(not (confirm_fms_upload(pg_temp.fx('replay')) ? 'new'),'replaying the file queues no new rows');
select pg_temp.stage_batch('overlap',(select jsonb_agg(jsonb_build_object('key',lpad(n::text,5,'0'),'day','2026-12-20','label','Record '||n,'private','Restricted')) from generate_series(1,150) n));
select is((get_fms_upload_batch(pg_temp.fx('overlap'))->'counts'->>'new')::int,50,'overlap includes fifty new keys');
select confirm_fms_upload(pg_temp.fx('overlap'));
reset role;
select is(fms_upload_private.process_queue(50),50,'starts the fifty new workflows');
select is((select count(*) from fms_instances where fms_flow_id=pg_temp.fx('upload')),150::bigint,'only the fifty new instances are added');

set local role authenticated;
select pg_temp.stage_batch('mixed','[
 {"key":"00001","day":"2026-12-20","label":"Changed"},
 {"key":"00001","day":"2026-12-21","label":"Same ID different day","phone":"(98765) 43210"},
 {"key":"abc","day":"2026-12-20","label":"One"},
 {"key":" ABC ","day":"2026-12-20","label":"Two"},
 {"key":"duplicate","day":"2026-12-20","label":"Same"},
 {"key":"duplicate","day":"2026-12-20","label":"Same"},
 {"day":"2026-12-20","label":"Missing key"},
 {}
]');
select is(get_fms_upload_batch(pg_temp.fx('mixed'))->'counts','{"blank":1,"changed":1,"conflict":2,"duplicate":1,"missing_key":1,"new":2}'::jsonb,'all eight rows reconcile with conflicts, repeats and missing keys');
select confirm_fms_upload(pg_temp.fx('mixed'));
reset role;
select is(fms_upload_private.process_queue(50),2,'only two valid keys start');
select is((select title from fms_instances where fms_flow_id=pg_temp.fx('upload') and title='Record 1'),'Record 1','changed duplicate never overwrites the original title');

select pg_temp.act('manager');
set local role authenticated;
select throws_ok($$select begin_fms_upload(pg_temp.fx('upload'),gen_random_uuid(),'denied.csv',1)$$,'42501',null,'an ordinary assignee cannot upload');
with work as (
  select get_fms_assigned_work_context(i.id,w.id) context
  from fms_instances i join fms_instance_stages w on w.fms_instance_id=i.id
  where i.title='Record 1' and i.fms_flow_id=pg_temp.fx('upload')
)
select is(context->>'recordName','Record 1','the imported title names existing assigned work') from work;
with work as (
  select get_fms_assigned_work_context(i.id,w.id) context
  from fms_instances i join fms_instance_stages w on w.fms_instance_id=i.id
  where i.title='Record 1' and i.fms_flow_id=pg_temp.fx('upload')
)
select is(jsonb_array_length(context->'importedFields'),3,'the assigned stage shows only the three visible populated fields') from work;
reset role;
set local role authenticated;
select lives_ok($$select complete_fms_stage_with_audit((select w.id from fms_instance_stages w join fms_instances i on i.id=w.fms_instance_id
  where i.fms_flow_id=pg_temp.fx('upload') and i.title='Record 3'),null,null,'{}',null)$$,'the assigned employee can complete imported work through the standard FMS engine');
reset role;
select is((select count(*) from fms_instance_stages w join fms_instances i on i.id=w.fms_instance_id join fms_stages s on s.id=w.fms_stage_id
  where i.fms_flow_id=pg_temp.fx('upload') and i.title='Record 3' and s.stage_key='follow_2' and w.status='in_progress'),1::bigint,'completion activates the next configured step');
select pg_temp.act('other_admin');
set local role authenticated;
select throws_ok($$select get_fms_upload_batch(pg_temp.fx('initial'))$$,'42501',null,'a different tenant cannot inspect upload history');
reset role;

select is(fms_upload_private.value(' 98765 43210 ','phone'),'"+919876543210"'::jsonb,'Indian phone numbers are normalized');
select is(fms_upload_private.value('0044 7700 900123','phone'),'"+447700900123"'::jsonb,'international phone numbers are normalized');
select is(fms_upload_private.value('46376','date'),' "2026-12-20" '::jsonb,'Excel date serials normalize to the same ISO date');
select is(fms_upload_private.value(' 00001 ','identifier'),'"00001"'::jsonb,'identifier leading zeros are preserved');

select pg_temp.act('admin');
set local role authenticated;
select pg_temp.stage_batch('race-a','[{"key":"new-race","day":"2026-12-20","label":"Same"}]');
select pg_temp.stage_batch('race-b','[{"key":"new-race","day":"2026-12-20","label":"Same"}]');
insert into st_fixture values('queued-revision',create_fms_revision_with_audit(pg_temp.fx('upload')));

select confirm_fms_upload(pg_temp.fx('race-a'));
select confirm_fms_upload(pg_temp.fx('race-b'));
select throws_ok($$select publish_fms_flow_with_audit(pg_temp.fx('queued-revision'))$$,'23514',null,'publishing a revision cannot strand queued records');
reset role;
select fms_upload_private.process_queue(50);
select fms_upload_private.process_queue(50);
select is((select count(*) from fms_upload_private.records where record_key->>'key'='new-race'),1::bigint,'overlapping queued batches retain one record key');

-- Simulate a failure inside activation and verify that both the instance and the key roll back.
create function pg_temp.fail_activation() returns trigger language plpgsql as $$
begin
  raise exception 'Synthetic activation failure';
end $$;
create trigger fail_upload_activation before insert on fms_instance_stages
  for each row execute function pg_temp.fail_activation();

select pg_temp.act('admin');
set local role authenticated;
select pg_temp.stage_batch('retry','[{"key":"retry","day":"2026-12-20","label":"Retry me"}]');
select confirm_fms_upload(pg_temp.fx('retry'));
reset role;
select fms_upload_private.process_queue(50);
select is((select count(*) from fms_instances where title='Retry me'),0::bigint,'activation failure rolls back the instance');
select is((select count(*) from fms_upload_private.records where record_key->>'key'='retry'),0::bigint,'activation failure does not reserve the record key');
drop trigger fail_upload_activation on fms_instance_stages;
set local role authenticated;
select is((get_fms_upload_batch(pg_temp.fx('retry'))->'counts'->>'failed')::int,1,'failed row is visible in history');
select retry_fms_upload(pg_temp.fx('retry'));
reset role;
select fms_upload_private.process_queue(50);
select is((select count(*) from fms_instances where title='Retry me'),1::bigint,'retry starts the workflow exactly once');
select is((select count(*) from fms_upload_private.records where record_key->>'key'='retry'),1::bigint,'retry now permanently reserves the key');

update fms_instances set status='completed',completed_at=now() where fms_flow_id=pg_temp.fx('upload') and title='Record 1';
update fms_instances set status='cancelled' where fms_flow_id=pg_temp.fx('upload') and title='Record 2';
set local role authenticated;
select pg_temp.stage_batch('ended','[{"key":"00001","day":"2026-12-20","label":"Record 1","private":"Restricted"},
 {"key":"00002","day":"2026-12-20","label":"Record 2","private":"Restricted"}]');
select is((get_fms_upload_batch(pg_temp.fx('ended'))->'counts'->>'existing')::int,2,'completed and cancelled keys are still reserved');
select confirm_fms_upload(pg_temp.fx('ended'));
insert into st_fixture values('revision',pg_temp.fx('queued-revision'));
select lives_ok($$select publish_fms_flow_with_audit(pg_temp.fx('revision'))$$,'a revision keeps the stored upload schema');
select pg_temp.stage_batch('revision-replay','[{"key":"00001","day":"2026-12-20","label":"Record 1","private":"Restricted"}]',pg_temp.fx('revision'));
select is((get_fms_upload_batch(pg_temp.fx('revision-replay'))->'counts'->>'existing')::int,1,'the family deduplicates across revisions');
select throws_ok($$select begin_fms_upload(pg_temp.fx('upload'),gen_random_uuid(),'inactive.csv',1)$$,'42501',null,'the old revision cannot accept uploads');
reset role;

-- An employee code remap after preview must never silently send work to a different employee.
insert into st_fixture values('mapped',pg_temp.draft('Mapped assignment','data_upload',pg_temp.schema_config()
  ||jsonb_build_object('assigneeField','employee','fields',(pg_temp.schema_config()->'fields')||
    '[{"id":"employee","label":"Employee code","type":"identifier","required":true,"unique":false,"visible":false,"aliases":[]}]'::jsonb)));
set local role authenticated;
select publish_fms_flow_with_audit(pg_temp.fx('mapped'));
select pg_temp.stage_batch('changed-scope','[{"key":"scope-change","day":"2026-12-20","label":"Mapped employee","employee":"ST-manager"}]',pg_temp.fx('mapped'));
select confirm_fms_upload(pg_temp.fx('changed-scope'));
reset role;
update user_profiles set employee_code='ST-moved' where id=pg_temp.fx('manager');
update user_profiles set employee_code='ST-manager' where id=pg_temp.fx('sales');
select fms_upload_private.process_queue(50);
set local role authenticated;
select is((get_fms_upload_batch(pg_temp.fx('changed-scope'))->'counts'->>'failed')::int,1,'a remapped employee code requires a fresh review');
reset role;
select is((select count(*) from fms_instances where fms_flow_id=pg_temp.fx('mapped')),0::bigint,'mapping drift starts no incorrectly assigned workflow');

-- These batches exercise bounded append calls, classification and reconciliation at scale.
create function pg_temp.bulk_preview(p_size integer) returns jsonb language plpgsql as $$
declare batch uuid:=gen_random_uuid(); first_row integer; rows jsonb;
begin
  perform begin_fms_upload(pg_temp.fx('revision'),batch,'synthetic-bulk.csv',p_size);
  for first_row in 1..p_size by 200 loop
    select jsonb_agg(case when n=1 then '{"key":"load-new","day":"2026-12-20","label":"Load test"}'::jsonb
      else '{"key":"00001","day":"2026-12-20","label":"Record 1","private":"Restricted"}'::jsonb end order by n)
    into rows from generate_series(first_row,least(first_row+199,p_size)) n;
    perform append_fms_upload_rows(batch,first_row,rows);
  end loop;
  return prepare_fms_upload(batch);
end $$;
grant execute on function pg_temp.bulk_preview(integer) to authenticated;
select pg_temp.act('admin');
set local role authenticated;
select is(pg_temp.bulk_preview(10000),'{"existing":9999,"new":1}'::jsonb,'10,000 input rows reconcile in bounded chunks');
select is(pg_temp.bulk_preview(50000),'{"existing":49999,"new":1}'::jsonb,'50,000 input rows reconcile in bounded chunks');
reset role;

select * from finish();
rollback;
