begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create temporary table mv_fixture(name text primary key,id uuid);
grant select,insert on mv_fixture to authenticated;
do $$
declare t uuid; b uuid; d uuid; a uuid; u uuid; person text;
begin
  insert into tenants(name,slug) values('Order moves','order-moves') returning id into t;
  insert into branches(tenant_id,name,code) values(t,'Main','ORD') returning id into b;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'Orders','ORD') returning id into d;
  foreach person in array array['admin','badri','asha','ravi','ravi_two','sheet_builder','sheet_publisher'] loop
    insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
      values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-mv@test.local','x',now(),now()) returning id into a;
    insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled)
      values(t,a,b,d,case person when 'asha' then 'Asha  Sample Seller' when 'ravi' then 'Ravi One' when 'ravi_two' then 'Ravi Two' else person end,'MV-'||person,person||'-mv@test.local',
        (case when person='admin' then 'super_admin' else 'staff' end)::user_role,'active',true) returning id into u;
    insert into mv_fixture values(person,u),(person||'_auth',a);
  end loop;
  insert into mv_fixture values('tenant',t),('branch',b),('dept',d);
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from mv_fixture where name=p $$;
create function pg_temp.act(p_person text) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.fx(p_person||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true),
         set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fx(p_person||'_auth'),'role','authenticated')::text,true)
$$;
create function pg_temp.config() returns jsonb language sql as $$
  select '{"titleField":"order_no","fields":[
    {"id":"order_no","label":"Work order no","type":"identifier","required":true,"unique":true,"visible":true,"aliases":[]},
    {"id":"seller","label":"Sales person","type":"text","required":false,"unique":false,"visible":true,"aliases":[]},
    {"id":"category","label":"Category","type":"text","required":false,"unique":false,"visible":true,"condition":true,"aliases":[]},
    {"id":"status","label":"Status","type":"text","required":false,"unique":false,"visible":true,"aliases":[]}],
   "statusField":"status","statusMoves":[
    {"id":"a","values":["Pending"],"from":["issue"]},
    {"id":"b","values":["To Karigar"],"from":["issue"],"to":"making"},
    {"id":"c","values":["In Stock"],"from":["making"],"to":"received"},
    {"id":"d","values":["In Stock"],"from":["issue","client","send","handover"]},
    {"id":"e","values":["On Approval"],"from":["issue","making","received","client","send","handover"]},
    {"id":"f","values":["Issued","Sold"],"from":["client","send","handover"],"to":"closed"}]}'::jsonb
$$;
-- issue -> making -> received -> client -> (send + handover together) -> closed
create function pg_temp.draft(p_name text,p_config jsonb) returns uuid language plpgsql as $$
declare flow uuid; s record; ids jsonb:='{}'; sid uuid; admin uuid:=pg_temp.fx('admin');
  fixed jsonb:='{"assignment":{"mode":"fixed_employee","sources":[],"allowHandoff":false},"timingMethod":"tat_hours","tatHours":24,"tatMinutes":1440,"deadlineEnabled":true}';
begin
  insert into fms_flows(tenant_id,family_id,version,name,scope_type,status,is_active,created_by,updated_by,assignment_version,start_mode,start_trigger)
    values(pg_temp.fx('tenant'),gen_random_uuid(),1,p_name,'tenant','draft',true,admin,admin,2,'data_upload',p_config) returning id into flow;
  for s in select * from (values(0,'issue','task'),(1,'making','task'),(2,'received','task'),(3,'client','task'),(4,'both','parallel_start'),(5,'send','task'),(6,'handover','task'),(7,'closed','end')) v(n,k,kind) loop
    insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule)
      values(flow,s.k,initcap(s.k),s.kind::fms_step_type,s.n,true,case when s.kind='end' then '{"terminal":{"outcome":"other"},"deadlineEnabled":false}'::jsonb when s.kind<>'task' then '{"deadlineEnabled":false}'::jsonb
        when s.k in ('client','send','handover') then '{"assignment":{"mode":"configured_fallback","sources":[],"allowHandoff":true,"fallbackRule":{"type":"reporter"},"uploadField":"seller"},"deadlineEnabled":false}'::jsonb else fixed end) returning id into sid;
    ids:=ids||jsonb_build_object(s.k,sid);
    if s.k in ('issue','making','received') then insert into fms_stage_assignees(fms_stage_id,assignee_type,user_profile_id,sort_order) values(sid,'specific_user',pg_temp.fx('badri'),0); end if;
  end loop;
  update fms_stages set default_next_stage_id=(ids->>(case stage_key when 'issue' then 'making' when 'making' then 'received' when 'received' then 'client' when 'client' then 'both' when 'handover' then 'closed' end))::uuid where fms_flow_id=flow and stage_key in ('issue','making','received','client','handover');
  update fms_stages set parallel_target_stage_ids=array[(ids->>'send')::uuid,(ids->>'handover')::uuid] where fms_flow_id=flow and stage_key='both';
  return flow;
end $$;
create function pg_temp.upload(p_name text,p_rows jsonb) returns jsonb language plpgsql as $$
declare batch uuid:=gen_random_uuid(); counts jsonb;
begin
  perform begin_fms_upload(pg_temp.fx('flow'),batch,p_name,jsonb_array_length(p_rows));
  perform append_fms_upload_rows(batch,1,p_rows);
  insert into mv_fixture values(p_name,batch);
  counts:=prepare_fms_upload(batch);
  perform confirm_fms_upload(batch);
  return counts;
end $$;
create function pg_temp.open(p_order text) returns text language sql as $$
  select coalesce(string_agg(s.stage_key,'+' order by s.sort_order),i.status::text) from fms_instances i
  left join fms_instance_stages w on w.fms_instance_id=i.id and w.status in ('pending','in_progress','in_review','overdue')
  left join fms_stages s on s.id=w.fms_stage_id where i.title=p_order and i.tenant_id=pg_temp.fx('tenant') group by i.status
$$;
create function pg_temp.finish(p_order text) returns void language plpgsql as $$
declare w uuid;
begin
  select v.id into w from fms_instances i join fms_instance_stages v on v.fms_instance_id=i.id join fms_stages s on s.id=v.fms_stage_id
    where i.title=p_order and v.status in ('pending','in_progress','in_review','overdue') order by s.sort_order limit 1;
  perform complete_fms_stage_with_audit(w,'completed','',null,null);
end $$;

insert into mv_fixture values('flow',pg_temp.draft('Order to delivery',pg_temp.config()));
grant execute on function pg_temp.fx(text),pg_temp.config(),pg_temp.upload(text,jsonb) to authenticated;

-- A custom workflow builder can save the upload schema the sheet importer generates.
select pg_temp.act('admin');
insert into mv_fixture values ('sheet_draft', pg_temp.draft('Workflow from sheet', pg_temp.config()));
update fms_flows set start_mode = 'manual', start_trigger = null where id = pg_temp.fx('sheet_draft');
set local role authenticated;
select lives_ok($$
  insert into mv_fixture values ('mis_role', public.save_custom_role_with_audit(null,
    '{"name":"MIS","base_role":"admin","permissions":{"fms.view":true,"fms.manage":true,"forms.manage":true}}'))
$$, 'Super Admin can grant the existing workflow and forms permissions to MIS');
select lives_ok($$
  select public.set_user_custom_role_with_audit(pg_temp.fx('sheet_builder'), pg_temp.fx('mis_role'))
$$, 'an employee is assigned the custom MIS role');
reset role;

insert into fms_flow_access_grants (tenant_id, family_id, user_profile_id, access_level, granted_by)
  select tenant_id, family_id, pg_temp.fx('sheet_publisher'), 'publish', pg_temp.fx('admin')
  from fms_flows where id = pg_temp.fx('sheet_draft');

select pg_temp.act('ravi_two');
set local role authenticated;
select throws_ok($$
  select public.set_fms_flow_start_with_audit(pg_temp.fx('sheet_draft'), 'data_upload', pg_temp.config())
$$, '42501', null, 'ordinary staff cannot configure a data upload by direct RPC');

reset role;
select pg_temp.act('sheet_publisher');
set local role authenticated;
select throws_ok($$
  select public.set_fms_flow_start_with_audit(pg_temp.fx('sheet_draft'), 'data_upload', pg_temp.config())
$$, '42501', 'FMS workflow management access is required to change data upload settings',
  'a publish grant for one workflow does not give upload schema management');

reset role;
select pg_temp.act('sheet_builder');
set local role authenticated;
select lives_ok($$
  select public.set_fms_flow_start_with_audit(pg_temp.fx('sheet_draft'), 'data_upload', pg_temp.config())
$$, 'MIS can save the upload schema using its effective fms.manage grant');
reset role;
select is((select start_mode from fms_flows where id = pg_temp.fx('sheet_draft')), 'data_upload', 'the draft keeps its data upload start mode');
select ok(exists(select from audit_logs where record_id = pg_temp.fx('sheet_draft')
  and actor_user_id = pg_temp.fx('sheet_builder') and action = 'fms_flow_start_saved'), 'saving the schema is audited');

-- What a workflow may publish
select pg_temp.act('admin');
insert into mv_fixture values('gone',pg_temp.draft('Missing step',jsonb_set(pg_temp.config(),'{statusMoves,1,to}','"polish"')));
insert into mv_fixture values('column',pg_temp.draft('Missing column',pg_temp.config()));
update fms_stages set planned_time_rule=jsonb_set(planned_time_rule,'{assignment,uploadField}','"nobody"') where fms_flow_id=pg_temp.fx('column') and stage_key='client';
select throws_ok($$update fms_flows set start_trigger=jsonb_set(start_trigger,'{statusField}','"nothing"') where id=pg_temp.fx('gone')$$,'22023',null,'the status must be a column of the file');
select throws_ok($$update fms_flows set start_trigger=jsonb_set(start_trigger,'{statusMoves,0,values}','["To  karigar"]') where id=pg_temp.fx('gone')$$,'22023',null,'two rules cannot cover the same status and step');
set local role authenticated;
select throws_ok($$select publish_fms_flow_with_audit(pg_temp.fx('gone'))$$,'23514',null,'a rule cannot name a missing step');
select throws_ok($$select publish_fms_flow_with_audit(pg_temp.fx('column'))$$,'23514',null,'an employee column must exist');
select lives_ok($$select publish_fms_flow_with_audit(pg_temp.fx('flow'))$$,'the order workflow publishes');

-- First upload
select is(pg_temp.upload('first','[
  {"order_no":"A1","seller":"asha sample seller","category":"RINGS GOLD","status":"Pending"},
  {"order_no":"A2","seller":"Ravi","category":"RINGS GOLD","status":" to  KARIGAR "},
  {"order_no":"A3","seller":"Asha","category":"RINGS GOLD","status":"In Stock"},
  {"order_no":"A4","seller":"Asha","category":"RINGS GOLD","status":"Sold"},
  {"order_no":"A5","seller":"Nobody","category":"RINGS GOLD","status":"Pending"}]')::text,'{"new": 4, "skipped": 1}','a delivered order starts no work');
reset role;
select is(fms_upload_private.process_queue(50),4,'four orders start');
select is(pg_temp.open('A1'),'issue','Pending waits at the first step');
select is(pg_temp.open('A2'),'making','To Karigar goes straight to the karigar step');
select is(pg_temp.open('A3'),'issue','In Stock waits until the first step says whether it was made or in store');
select is((select count(*)::int from fms_instances where title='A4' and tenant_id=pg_temp.fx('tenant')),0,'the sold order has no workflow');
select ok((select detail like 'Moved from Issue to Making' from fms_upload_private.rows where batch_id=pg_temp.fx('first') and row_number=2),'the upload report says what moved');
select is((select v.status::text||' '||v.outcome from fms_instances i join fms_instance_stages v on v.fms_instance_id=i.id join fms_stages s on s.id=v.fms_stage_id where i.title='A2' and s.stage_key='issue'),
  'blocked workflow_closed','a step passed by the file is not credited as completed');
select is((select count(*)::int from fms_stage_logs l join fms_instance_stages v on v.id=l.fms_instance_stage_id join fms_instances i on i.id=v.fms_instance_id where i.title='A2' and l.action='moved_by_upload'),1,'the move is in the history');

-- The next day's file
set local role authenticated;
select is(pg_temp.upload('same','[{"order_no":"A1","seller":"asha sample seller","category":"RINGS GOLD","status":"Pending"}]')::text,'{"existing": 1}','an unchanged order is left alone');
select is(pg_temp.upload('second','[
  {"order_no":"A1","seller":"asha sample seller","category":"DIA RING","status":"To Karigar"},
  {"order_no":"A2","seller":"Ravi","category":"RINGS GOLD","status":"In Stock"},
  {"order_no":"A3","seller":"Asha","category":"RINGS GOLD","status":"On Approval"},
  {"order_no":"A5","seller":"Nobody","category":"RINGS GOLD","status":"Sold"}]')::text,'{"update": 4}','changed orders are updated');
reset role;
select is(fms_upload_private.process_queue(50),4,'four updates run');
select is(pg_temp.open('A1'),'making','a new status moves the order on');
select is(pg_temp.open('A2'),'received','In Stock brings a made piece to Received');
select is(pg_temp.open('A3'),'issue','On Approval keeps the step');
select is(pg_temp.open('A5'),'issue','Sold never closes an order that has not reached the client step');
select is((select status from fms_upload_private.rows where batch_id=pg_temp.fx('second') and row_number=4),'check','a status that does not fit is listed for a person');
select is((select context->>'upload.category' from fms_instances where title='A1' and tenant_id=pg_temp.fx('tenant')),'DIA RING','routes read the newest details');

-- Never backwards, and the record steps are only passed by a person
set local role authenticated;
select pg_temp.upload('back','[{"order_no":"A2","seller":"Ravi","category":"RINGS GOLD","status":"To Karigar"}]');
reset role;
select fms_upload_private.process_queue(50);
select is(pg_temp.open('A2'),'received','an older status never moves an order back');
set local role authenticated;
select pg_temp.upload('stock','[{"order_no":"A2","seller":"Ravi","category":"RINGS GOLD","status":"In Stock"},{"order_no":"A1","seller":"asha sample seller","category":"DIA RING","status":"In Stock"}]');
reset role;
select fms_upload_private.process_queue(50);
select is(pg_temp.open('A2')||' '||pg_temp.open('A1'),'received received','In Stock does not pass the Received record');

-- The salesperson from the file
select pg_temp.act('badri');
select pg_temp.finish('A1'); select pg_temp.finish('A2');
select is((select v.assigned_to from fms_instances i join fms_instance_stages v on v.fms_instance_id=i.id join fms_stages s on s.id=v.fms_stage_id where i.title='A1' and s.stage_key='client'),
  array[pg_temp.fx('asha')],'the step goes to the salesperson named in the file');
select is((select v.assigned_to from fms_instances i join fms_instance_stages v on v.fms_instance_id=i.id join fms_stages s on s.id=v.fms_stage_id where i.title='A2' and s.stage_key='client'),
  array[pg_temp.fx('admin')],'a name two people share goes to the fallback, never a guess');

-- Delivered
select pg_temp.act('asha');
select pg_temp.finish('A1');
select is(pg_temp.open('A1'),'send+handover','both delivery steps open together');
select pg_temp.act('admin');
set local role authenticated;
select pg_temp.upload('sold','[{"order_no":"A1","seller":"asha sample seller","category":"DIA RING","status":"Issued"},{"order_no":"A2","seller":"Ravi","category":"RINGS GOLD","status":"SOLD"}]');
reset role;
select fms_upload_private.process_queue(50);
select is(pg_temp.open('A1')||' '||pg_temp.open('A2'),'completed completed','Issued or Sold closes a delivered order');
set local role authenticated;
select is(pg_temp.upload('after','[{"order_no":"A1","seller":"asha sample seller","category":"DIA RING","status":"Sold"}]')::text,'{"update": 1}','a closed order still takes new details');
reset role;
select fms_upload_private.process_queue(50);
select is(pg_temp.open('A1'),'completed','and stays closed');

-- Nobody outside the workflow can use it
select pg_temp.act('ravi');
set local role authenticated;
select throws_ok($$select begin_fms_upload(pg_temp.fx('flow'),gen_random_uuid(),'x.csv',1)$$,'42501',null,'an ordinary employee cannot upload');
select throws_ok($$select fms_upload_private.process_queue(1)$$,'42501',null,'the worker cannot be called from the app');
reset role;
select * from finish();
rollback;
