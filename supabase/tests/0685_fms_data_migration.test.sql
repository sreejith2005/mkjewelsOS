begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create temporary table dm(name text primary key,id uuid);
grant select,insert on dm to authenticated;
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; a uuid; u uuid; person text;
begin
  insert into tenants(name,slug) values('Migration test','migration-test') returning id into t;
  insert into tenants(name,slug) values('Other jeweller','migration-other') returning id into t2;
  insert into branches(tenant_id,name,code) values(t,'Main','DMT') returning id into b;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'CRM','DMT') returning id into d;
  insert into branches(tenant_id,name,code) values(t2,'Other','DMO') returning id into b2;
  insert into departments(tenant_id,branch_id,name,code) values(t2,b2,'CRM','DMO') returning id into d2;
  foreach person in array array['admin','crm','left','staff','outsider'] loop
    insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
      values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-dm@test.local','x',now(),now()) returning id into a;
    insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled)
      values(case when person='outsider' then t2 else t end,a,case when person='outsider' then b2 else b end,case when person='outsider' then d2 else d end,'DM '||person,'DM-'||person,person||'-dm@test.local',
        (case when person in ('admin','outsider') then 'super_admin' when person='crm' then 'crm' else 'staff' end)::user_role,(case when person='left' then 'resigned' else 'active' end)::working_status,person<>'left') returning id into u;
    insert into dm values(person,u),(person||'_auth',a);
  end loop;
  insert into dm values('tenant',t),('branch',b),('dept',d);
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from dm where name=p $$;
create function pg_temp.act(p text) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.fx(p||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true),
    set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fx(p||'_auth'),'role','authenticated')::text,true)
$$;
-- Lead form -> Call (form) -> Call again (form, loops to itself) -> Won / Lost.
do $$
declare t uuid:=pg_temp.fx('tenant'); ad uuid:=pg_temp.fx('admin'); f uuid; lead uuid; call uuid; s0 uuid; s1 uuid; s2 uuid; won uuid; lost uuid; x uuid;
  rule jsonb:='{"assignment":{"mode":"previous_form","sources":[],"allowHandoff":true,"fallbackRule":{"type":"previous_step_doer"}},"deadlineEnabled":false}';
begin
  insert into form_templates(tenant_id,name,version,lifecycle,is_active,family_id,created_by,updated_by,permissions,sections) values(t,'Lead',1,'draft',true,gen_random_uuid(),ad,ad,'{"roles":["staff","crm"]}','[{"key":"s","title":"S"}]') returning id into lead;
  insert into form_templates(tenant_id,name,version,lifecycle,is_active,family_id,created_by,updated_by,permissions,sections) values(t,'Call',1,'draft',true,gen_random_uuid(),ad,ad,'{"roles":["staff","crm"]}','[{"key":"s","title":"S"}]') returning id into call;
  insert into form_fields(form_template_id,field_key,field_name,field_type,group_name,is_shown,is_editable,is_required,sort_order) values(lead,'customer','CUSTOMER NAME','text','s',true,true,true,0),(lead,'phone','CONTACT NUMBER','phone','s',true,true,true,1);
  insert into form_fields(form_template_id,field_key,field_name,field_type,group_name,is_shown,is_editable,is_required,options,sort_order)
    values(call,'result','STATUS','select','s',true,true,true,'[{"value":"again","label":"AGAIN"},{"value":"yes","label":"BOUGHT"},{"value":"no","label":"NOT INTERESTED"}]',0);
  update form_templates set lifecycle='published' where id in (lead,call);
  insert into fms_flows(tenant_id,family_id,version,name,scope_type,status,is_active,created_by,updated_by,assignment_version,start_mode) values(t,gen_random_uuid(),1,'Old sheet','tenant','draft',true,ad,ad,2,'form') returning id into f;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule,completion_rule,form_template_id) values(f,'lead','Lead','form',0,true,rule,'any_doer',lead) returning id into s0;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule,completion_rule,form_template_id) values(f,'call','Call','task',1,true,rule,'any_doer',call) returning id into s1;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule,completion_rule,form_template_id) values(f,'again','Follow-up 1','task',2,true,rule,'any_doer',call) returning id into s2;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule) values(f,'won','Sold','end',3,true,'{"terminal":{"outcome":"won"}}') returning id into won;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule) values(f,'lost','Lost','end',4,true,'{"terminal":{"outcome":"lost"}}') returning id into lost;
  update fms_stages set default_next_stage_id=s1 where id=s0;
  foreach x in array array[s1,s2] loop
    insert into fms_branch_rules(fms_stage_id,source_type,source_key,condition_field,condition_operator,condition_value,next_stage_id,sort_order)
      values(x,'form_answer','result','result','equals','again',s2,0),(x,'form_answer','result','result','equals','yes',won,1),(x,'form_answer','result','result','equals','no',lost,2);
  end loop;
  insert into dm values('flow',f),('call_form',call);
  update fms_flows set status='published',execution_version=2 where id=f;
end $$;
create function pg_temp.cells(p_ref text,p_phone text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('sheet','LEADS','row',2,'cells',jsonb_build_array(jsonb_build_object('label','REFERENCE','value',p_ref),jsonb_build_object('label','WHATSAPP','value',p_phone))))
$$;
create function pg_temp.visit(p_step text,p_at text,p_person uuid,p_status text,p_answer text) returns jsonb language sql as $$
  select jsonb_build_object('step',p_step,'at',p_at,'person',p_person,'outcome',p_status,'remark','Old remark '||p_status,'answers',jsonb_build_object('result',p_answer))
$$;
create function pg_temp.rec(p_ref text,p_visits jsonb,p_state jsonb,p_rows jsonb default null) returns jsonb language sql as $$
  select jsonb_build_object('key',p_ref,'title','Customer '||p_ref,'startedAt','2026-03-01T10:00:00+05:30','person',pg_temp.fx('crm'),'start',jsonb_build_object('answers',jsonb_build_object('customer','Customer '||p_ref,'phone','9820012345'),'remark',null),
    'visits',p_visits,'state',p_state,'rows',coalesce(p_rows,pg_temp.cells(p_ref,'9820012345')))
$$;
create function pg_temp.load(p_name text,p_records jsonb,p_leftovers jsonb default '[]') returns jsonb language plpgsql as $$
declare id uuid:=gen_random_uuid(); r jsonb; n integer;
begin
  n:=(select sum(jsonb_array_length(x->'rows')) from jsonb_array_elements(p_records) x)+jsonb_array_length(p_leftovers);
  perform begin_fms_migration(pg_temp.fx('flow'),id,'old.xlsx',jsonb_array_length(p_records),n,'{"perDay":5}');
  perform append_fms_migration_records(id,1,p_records);
  if p_leftovers<>'[]' then perform append_fms_migration_leftovers(id,1,p_leftovers); end if;
  insert into dm values(p_name,id);
  return prepare_fms_migration(id);
end $$;
create function pg_temp.finish(p_name text) returns jsonb language plpgsql as $$
declare r jsonb; begin for n in 1..50 loop r:=run_fms_migration(pg_temp.fx(p_name),3); exit when r->>'status'='done'; end loop; return r; end $$;
create function pg_temp.standard() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.rec('OLD-1',jsonb_build_array(pg_temp.visit('call','2026-03-02T11:00:00+05:30',null,'AGAIN','again'),pg_temp.visit('again','2026-03-05T11:00:00+05:30',pg_temp.fx('crm'),'AGAIN','again'),
      pg_temp.visit('again','2026-03-09T11:00:00+05:30',pg_temp.fx('left'),'BOUGHT','yes')),jsonb_build_object('kind','ended','step','won','at','2026-03-10T11:00:00+05:30','person',null,'remark','Closer')),
    pg_temp.rec('OLD-2',jsonb_build_array(pg_temp.visit('call','2026-04-02T11:00:00+05:30',pg_temp.fx('crm'),'NOT INTERESTED','no')),jsonb_build_object('kind','ended','step','lost','at','2026-04-02T11:00:00+05:30')),
    pg_temp.rec('OLD-3',jsonb_build_array(pg_temp.visit('call','2026-05-02T11:00:00+05:30',pg_temp.fx('crm'),'AGAIN','again'),pg_temp.visit('again','2026-05-03T11:00:00+05:30',pg_temp.fx('crm'),'AGAIN','again')),
      jsonb_build_object('kind','open','step','again','person',pg_temp.fx('crm'),'due','2099-01-05T19:00:00+05:30')),
    pg_temp.rec('OLD-4','[]',jsonb_build_object('kind','open','step','call','person',pg_temp.fx('crm'),'due',null)))
$$;
grant execute on all functions in schema pg_temp to authenticated;
create temporary table before as select (select count(*) from notification_events) events,(select count(*) from notifications) notes,(select count(*) from fms_trigger_events) triggers,(select count(*) from customer.v2_capture_log) captures;
grant select on before to authenticated;

-- Access.
select pg_temp.act('crm'); set local role authenticated;
select throws_ok($$select begin_fms_migration(pg_temp.fx('flow'),gen_random_uuid(),'x.xlsx',1,1,'{}')$$,'42501',null,'CRM staff cannot start a migration');
reset role; select pg_temp.act('outsider'); set local role authenticated;
select throws_ok($$select list_fms_migrations(pg_temp.fx('flow'))$$,'42501',null,'another company cannot see it');
reset role; set local role anon;
select throws_ok($$select run_fms_migration(gen_random_uuid(),1)$$,'42501',null,'no access without signing in');
reset role; select pg_temp.act('admin'); set local role authenticated;

-- A file that did not arrive whole is refused.
select begin_fms_migration(pg_temp.fx('flow'),'00000000-0000-4000-8000-00000000d001','part.xlsx',2,2,'{}');
select append_fms_migration_records('00000000-0000-4000-8000-00000000d001',1,jsonb_build_array(pg_temp.standard()->0));
select throws_ok($$select prepare_fms_migration('00000000-0000-4000-8000-00000000d001')$$,'23514',null,'missing rows stop the check');

select is(pg_temp.load('first',pg_temp.standard(),'[{"reason":"No reference in this row","row":{"sheet":"LEADS","row":9,"cells":[{"label":"CITY","value":"SURAT"}]}}]')->'counts'->>'new','4','four new records');
reset role; select is((select count(*) from fms_instances where fms_flow_id=pg_temp.fx('flow')),0::bigint,'checking writes no run'); set local role authenticated;
select is(pg_temp.finish('first')->'counts'->>'imported','4','all four are brought in');
select is((get_fms_migration(pg_temp.fx('first'))->>'keptRows')::int+(get_fms_migration(pg_temp.fx('first'))->>'leftovers')::int,5,'every row of the file is accounted for');
select is(get_fms_migration(pg_temp.fx('first'),'leftovers')#>>'{items,0,row,cells,0,value}','SURAT','a row without a record is kept and shown');
reset role;

select is((select count(*) from notification_events),(select events from before),'nobody is notified of past work, closed runs included');
select is((select count(*) from notifications),(select notes from before),'no notification appears');
select is((select count(*) from fms_trigger_events),(select triggers from before),'no automatic workflow starts from an old form');
select is((select count(*) from customer.v2_capture_log),(select captures from before),'no CRM record is made');
select is((select count(*) from fms_instance_outcomes where fms_flow_id=pg_temp.fx('flow') and outcome='won'),1::bigint,'the sale counts as Won');
select is((select count(*) from fms_instance_outcomes where fms_flow_id=pg_temp.fx('flow') and outcome='lost'),1::bigint,'the refusal counts as Lost');
select is((select completed_at from fms_instances where reference_number='OLD-1'),timestamptz '2026-03-10 11:00+05:30','the run closes on its real date');
select results_eq($$select s.stage_key,v.visit_number,v.created_at from fms_instance_stages v join fms_stages s on s.id=v.fms_stage_id join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-1' order by v.created_at$$,
  $$values ('lead',1,timestamptz '2026-03-01 10:00+05:30'),('call',1,'2026-03-02 11:00+05:30'),('again',1,'2026-03-05 11:00+05:30'),('again',2,'2026-03-09 11:00+05:30'),('won',1,'2026-03-10 11:00+05:30')$$,'every follow-up is a visit on its own date');
select is((select completed_by from fms_instance_stages v join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-1' and v.visit_number=2),pg_temp.fx('left'),'a former employee keeps the credit in history');
select is((select count(*) from fms_instance_stages v join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-3' and v.status='in_progress' and v.planned_datetime='2099-01-05 19:00+05:30'),1::bigint,'an open record has one open step with its call date');
select ok((select planned_datetime is not null from fms_instance_stages v join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-4' and v.status='in_progress'),'an open step without a date gets one');
select is((select count(*) from performance_work_rows_v2(pg_temp.fx('tenant'),null,'infinity',null,null,pg_temp.fx('crm'),null,'fms',false,null,'all',null,null)),2::bigint,'only the two open steps count as work');

-- The sheet's own rows, masked like every other number.
select pg_temp.act('crm'); set local role authenticated;
select is(get_fms_migration_source((select id from fms_instances where reference_number='OLD-3'))#>>'{rows,0,cells,0,value}','OLD-3','the employee sees the old row');
reset role; select pg_temp.act('staff'); set local role authenticated;
select throws_ok($$select get_fms_migration_source((select id from dm where name='none'))$$,'42501',null,'no run, no row');
reset role;

-- Work goes on with the ordinary engine.
select pg_temp.act('crm'); set local role authenticated;
select lives_ok($$select submit_fms_form_and_progress_with_audit(pg_temp.fx('call_form'),'{"result":"again"}','fms_stage',(select v.id from fms_instance_stages v join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-3' and v.status='in_progress'),gen_random_uuid(),'again')$$,'the employee completes the open follow-up');
reset role;
select is((select count(*) from fms_instance_stages v join fms_instances i on i.id=v.fms_instance_id where i.reference_number='OLD-3' and v.status='in_progress' and v.visit_number=3),1::bigint,'and the next follow-up opens');
select ok((select count(*) from notification_events)>(select events from before),'new work notifies again');

-- The same file again, then a newer one.
select pg_temp.act('admin'); set local role authenticated;
select is(pg_temp.load('again',pg_temp.standard())->'counts','{"unchanged":4}'::jsonb,'the same file brings nothing twice');
select is(pg_temp.load('newer',jsonb_build_array(
  pg_temp.rec('OLD-3','[]',jsonb_build_object('kind','ended','step','lost','at','2026-06-01T10:00:00+05:30'),pg_temp.cells('OLD-3','1')),
  pg_temp.rec('OLD-4',jsonb_build_array(pg_temp.visit('call','2026-06-02T11:00:00+05:30',pg_temp.fx('crm'),'BOUGHT','yes')),jsonb_build_object('kind','ended','step','won','at','2026-06-02T11:00:00+05:30'),pg_temp.cells('OLD-4','1')),
  pg_temp.rec('OLD-5','[]',jsonb_build_object('kind','open','step','call','person',pg_temp.fx('left'),'due',null)),
  pg_temp.rec('OLD-6',jsonb_build_array(pg_temp.visit('nowhere','2026-06-02T11:00:00+05:30',null,'X','yes')),jsonb_build_object('kind','ended','step','won','at','2026-06-02T11:00:00+05:30'))))->'counts','{"new":2,"update":1,"worked":1}'::jsonb,'changed records are updated unless somebody worked on them');
insert into dm select 'old4',id from fms_instances where reference_number='OLD-4';
select is(pg_temp.finish('newer')->'counts','{"failed":2,"worked":1,"updated":1}'::jsonb,'one bad record does not stop the others');
select is((select id from fms_instances where reference_number='OLD-4'),pg_temp.fx('old4'),'an updated record keeps its address');
select is((select status::text from fms_instances where reference_number='OLD-4'),'completed','and takes the newer state');
select is((select count(*) from fms_instances where reference_number in ('OLD-5','OLD-6')),0::bigint,'a failed record leaves nothing half written');
select is((select x->>'detail' from jsonb_array_elements(get_fms_migration(pg_temp.fx('newer'),'failed')->'items') x where x->>'key'='OLD-5'),'Choose an active employee for the open step','the reason is shown');
select is(list_fms_migrations(pg_temp.fx('flow'))->'mapping'->>'perDay','5','the next file starts from the last choices');

-- Undo.
select throws_ok($$select undo_fms_migration(pg_temp.fx('first'),'yes')$$,'22023',null,'undo needs the typed word');
select is(undo_fms_migration(pg_temp.fx('first'),'UNDO'),'{"removed":2,"remaining":0,"kept":1}'::jsonb,'undo removes what nobody touched and keeps worked records');
reset role;
select is((select array_agg(reference_number order by reference_number) from fms_instances where fms_flow_id=pg_temp.fx('flow')),array['OLD-3','OLD-4'],'the worked record and the other file''s record stay');
select is((select count(*) from form_submissions where data->>'customer' in ('Customer OLD-1','Customer OLD-2')),0::bigint,'their forms go with them');
select ok((select count(*) from audit_logs where action='fms_instance_migrated' and tenant_id=pg_temp.fx('tenant'))=4,'each record is audited');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='fms_migration_private' and has_function_privilege('authenticated',p.oid,'execute')),'the inner functions are closed');
-- A workflow that starts with Data Upload knows the migrated record afterwards.
do $$
declare ad uuid:=pg_temp.fx('admin'); f uuid; s uuid;
begin
  insert into fms_flows(tenant_id,family_id,version,name,scope_type,status,is_active,created_by,updated_by,assignment_version,start_mode,start_trigger)
    values(pg_temp.fx('tenant'),gen_random_uuid(),1,'Orders','tenant','draft',true,ad,ad,2,'data_upload','{"fields":[{"id":"order_no","label":"Order no","type":"identifier","required":true,"unique":true,"visible":true,"aliases":[]}]}') returning id into f;
  insert into fms_stages(fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule,completion_rule) values(f,'make','Make','task',0,true,'{"assignment":{"mode":"fixed_employee","sources":[],"allowHandoff":false},"deadlineEnabled":false}','any_doer') returning id into s;
  insert into fms_stage_assignees(fms_stage_id,assignee_type,user_profile_id,sort_order) values(s,'specific_user',pg_temp.fx('crm'),0);
  update fms_flows set status='published',execution_version=2 where id=f;
  insert into dm values('orders',f);
end $$;
select pg_temp.act('admin'); set local role authenticated;
select begin_fms_migration(pg_temp.fx('orders'),'00000000-0000-4000-8000-00000000d00a','orders.xlsx',1,1,'{}');
select append_fms_migration_records('00000000-0000-4000-8000-00000000d00a',1,jsonb_build_array(pg_temp.rec('WO-7','[]',jsonb_build_object('kind','open','step','make','person',pg_temp.fx('crm'),'due',null))));
select prepare_fms_migration('00000000-0000-4000-8000-00000000d00a');
select is(run_fms_migration('00000000-0000-4000-8000-00000000d00a',10)->'counts','{"imported":1}'::jsonb,'a data upload workflow takes a migration');
select begin_fms_upload(pg_temp.fx('orders'),'00000000-0000-4000-8000-00000000d00b','later.xlsx',1);
select append_fms_upload_rows('00000000-0000-4000-8000-00000000d00b',1,'[{"order_no":"WO-7"}]');
select is(prepare_fms_upload('00000000-0000-4000-8000-00000000d00b')->>'existing','1','and a later upload does not start the order twice');
select is(undo_fms_migration('00000000-0000-4000-8000-00000000d00a','UNDO')->>'removed','1','its undo also clears the upload registry');
reset role;
select * from finish();
rollback;
