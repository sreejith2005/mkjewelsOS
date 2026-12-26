-- 0636: uploaded orders on the client whose number they carry (synthetic data only).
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
  insert into franchise_groups(tenant_id,name,code) values(t,'Mumbai','MK636') returning id into f; insert into st_fixture values('mumbai',f);
  insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Main','TRG',f) returning id into b;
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
  insert into customer.ingest_settings(tenant_id) values(t);
  insert into franchise_groups(tenant_id,name,code) values(t,'Ahmedabad','AH636') returning id into f; insert into st_fixture values('ahmedabad',f);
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


-- One number is a client in Mumbai (main database), another person in Ahmedabad, and a CRM V2 client.
create function pg_temp.client(p_label text,p_name text,p_book text,p_franchise text,p_phone text) returns void language plpgsql as $$
declare v_id uuid; v_home uuid;
begin
  perform set_config('customer.book',p_book,true);
  insert into customer.households(tenant_id) values(pg_temp.fx('tenant')) returning id into v_home;
  insert into customer.clients_all(tenant_id,household_id,primary_name,franchise_group_id,book) values(pg_temp.fx('tenant'),v_home,p_name,pg_temp.fx(p_franchise),p_book) returning id into v_id;
  insert into customer.client_phones_all(tenant_id,client_id,phone,kind,franchise_group_id,book) values(pg_temp.fx('tenant'),v_id,p_phone,'primary',pg_temp.fx(p_franchise),p_book);
  insert into st_fixture values(p_label,v_id);
  perform set_config('customer.book','',true);
end $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients_all where id=pg_temp.fx(p_label) $$;
select pg_temp.client('asha','Zzq Asha','main','mumbai','919820063601');
select pg_temp.client('asha_ahm','Zzq Asha Ahmedabad','main','ahmedabad','919820063601');
select pg_temp.client('asha_v2','Zzq Asha V2','v2','mumbai','919820063601');
select pg_temp.client('bina','Zzq Bina','main','mumbai','919820063602');

select pg_temp.act('admin');
select pg_temp.stage_batch('orders','[
  {"key":"O-1","day":"2026-12-20","label":"Order 1","phone":"98200 63601","private":"Karigar cost"},
  {"key":"O-2","day":"2026-12-20","label":"Order 2","phone":"+91 9820063601"},
  {"key":"O-3","day":"2026-12-20","label":"Order 3","phone":"9820063699"},
  {"key":"O-4","day":"2026-12-20","label":"Order 4"}]'::jsonb);
select is(fms_upload_client_matches(pg_temp.fx('orders')),'{"clients":2,"with_phone":3,"without_phone":1}'::jsonb,'the preview says how many numbers are clients');
select confirm_fms_upload(pg_temp.fx('orders'));
select fms_upload_private.process_queue(25);
select is(fms_upload_client_matches(pg_temp.fx('orders')),'{"clients":2,"with_phone":3,"without_phone":1}'::jsonb,'... and the same once the orders started');
select is((select count(*)::int from customer.clients_all where tenant_id=pg_temp.fx('tenant')),4,'no client is made from an upload');

create temp table o as select crm_v1_client_orders(pg_temp.code('asha')) v;
select is((select (v->>'total')||'/'||(v->>'open') from o),'2/2','the client''s two orders are found, however the number was typed');
select ok((select v::text from o) not like '%Karigar cost%','a column hidden from users stays hidden');
select is((select v#>>'{rows,0,stage}' from o),'Follow-Up 1','with the step each is at');
select is((select v#>>'{rows,0,can_open}' from o),'true','someone who may see the work may open it');
select is((crm_v1_client_orders(pg_temp.code('asha'),1,1)->'rows')->0->>'title' is not null and jsonb_array_length(crm_v1_client_orders(pg_temp.code('asha'),1,1)->'rows')=1,true,'a page at a time');
select is(crm_v1_client_orders(pg_temp.code('asha_ahm'))->>'total','0','the same number in another franchise is another client');
select is(crm_v2_client_orders(pg_temp.code('asha_v2'))->>'total','2','CRM V2''s own client with the number sees them too');
select is(crm_v1_client_orders(pg_temp.code('bina'))->>'total','0','another client has none');
-- A number added later finds the earlier order.
insert into customer.client_phones_all(tenant_id,client_id,phone,kind,franchise_group_id,book) values(pg_temp.fx('tenant'),pg_temp.fx('bina'),'919820063699','billing',pg_temp.fx('mumbai'),'main');
select is(crm_v1_client_orders(pg_temp.code('bina'))#>>'{rows,0,title}','Order 3','a number added to a client later finds its earlier order');
-- A corrected number moves the order.
select fms_upload_private.process_queue(1);
update fms_upload_private.records set payload=payload||'{"phone":"+919820063602"}' where record_key->>'key'='o-2' and tenant_id=pg_temp.fx('tenant');
select is(crm_v1_client_orders(pg_temp.code('asha'))->>'total'||'/'||(crm_v1_client_orders(pg_temp.code('bina'))->>'total'),'1/2','a corrected number moves the order to the right client');
-- A finished order stays, after the open ones.
update fms_instances set status='completed',completed_at=now() where title='Order 3' and tenant_id=pg_temp.fx('tenant');
select is((select v#>>'{rows,1,status}'||'/'||(v->>'open') from (select crm_v1_client_orders(pg_temp.code('bina')) v) x),'completed/1','a finished order stays in the history');

-- Access.
select ok(not has_function_privilege('anon','public.crm_v1_client_orders(text,integer,integer)','execute') and not has_function_privilege('anon','public.fms_upload_client_matches(uuid)','execute')
  and not has_function_privilege('authenticated','public.crm_client_orders__v2(text,integer,integer)','execute'),'signed-in people only, through the entries');
insert into user_permission_overrides(tenant_id,user_profile_id,permission_key,effect) values(pg_temp.fx('tenant'),pg_temp.fx('sales'),'crm.view','deny');
select pg_temp.act('sales');
select throws_ok($$ select crm_v1_client_orders(pg_temp.code('asha')) $$,'42501',null,'without CRM access the orders are refused');
select pg_temp.act('other_admin');
select throws_ok($$ select crm_v1_client_orders(pg_temp.code('asha')) $$,'P0002',null,'another company finds no such client');
select throws_ok($$ select fms_upload_client_matches(pg_temp.fx('orders')) $$,null,null,'... and not the upload');
-- Someone in CRM who may not open the work still sees the order, masked without full numbers.
update user_permission_overrides set effect='grant' where user_profile_id=pg_temp.fx('sales') and permission_key='crm.view';
insert into user_permission_overrides(tenant_id,user_profile_id,permission_key,effect) values(pg_temp.fx('tenant'),pg_temp.fx('sales'),'customers.view_full_phone','deny');
select pg_temp.act('sales');
select is((select v#>>'{rows,0,can_open}' from (select crm_v1_client_orders(pg_temp.code('asha')) v) x),'false','a person outside the work sees the order without opening it');
select ok((select v::text from (select crm_v1_client_orders(pg_temp.code('asha')) v) x) !~ '9820063601','... with the number masked');
select * from finish();
rollback;
