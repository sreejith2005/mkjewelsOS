-- 0607: the EM report: designation, kinds of work, walk-ins per person, and who may open it (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

-- Synthetic-only identities and work. Assertions compare counts; no payloads are printed.
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select aid,'authenticated','authenticated',email,crypt('synthetic-test-value',gen_salt('bf')),now(),'{}','{}',now(),now() from (values
 ('a6070000-0000-0000-0000-000000000001'::uuid,'em-super@example.invalid'),
 ('a6070000-0000-0000-0000-000000000002'::uuid,'em-manager@example.invalid'),
 ('a6070000-0000-0000-0000-000000000003'::uuid,'em-staff-one@example.invalid'),
 ('a6070000-0000-0000-0000-000000000004'::uuid,'em-staff-two@example.invalid'),
 ('a6070000-0000-0000-0000-000000000005'::uuid,'em-inactive@example.invalid'),
 ('a6070000-0000-0000-0000-000000000006'::uuid,'em-other-tenant@example.invalid')
) x(aid,email);
insert into tenants(id,name,slug,timezone) values
 ('16070000-0000-0000-0000-000000000001','Synthetic Performance Tenant','em-test','Asia/Kolkata'),
 ('16070000-0000-0000-0000-000000000002','Synthetic Other Tenant','em-other','Asia/Kolkata');
insert into branches(id,tenant_id,name,code) values
 ('26070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001','EM Branch One','EB1'),
 ('26070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','EM Branch Two','EB2'),
 ('26070000-0000-0000-0000-000000000003','16070000-0000-0000-0000-000000000002','Other Branch','OB1');
insert into departments(id,tenant_id,branch_id,name,code) values
 ('36070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001',null,'EM Sales','ED1'),
 ('36070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000002',null,'Other Sales','OD1');
insert into user_profiles(id,auth_user_id,tenant_id,branch_id,department_id,employee_name,personal_mobile,email,employee_code,user_role,working_status,is_login_enabled)
select pid,aid,tid,bid,did,label,mobile,email,code,role::user_role,status::working_status,enabled from (values
 ('46070000-0000-0000-0000-000000000001'::uuid,'a6070000-0000-0000-0000-000000000001'::uuid,'16070000-0000-0000-0000-000000000001'::uuid,'26070000-0000-0000-0000-000000000001'::uuid,'36070000-0000-0000-0000-000000000001'::uuid,'EM Super','9000060701','em-super@example.invalid','PF-1','super_admin','active',true),
 ('46070000-0000-0000-0000-000000000002','a6070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','26070000-0000-0000-0000-000000000001','36070000-0000-0000-0000-000000000001','EM Manager','9000060702','em-manager@example.invalid','PF-2','manager','active',true),
 ('46070000-0000-0000-0000-000000000003','a6070000-0000-0000-0000-000000000003','16070000-0000-0000-0000-000000000001','26070000-0000-0000-0000-000000000001','36070000-0000-0000-0000-000000000001','EM Staff One','9000060703','em-staff-one@example.invalid','PF-3','staff','active',true),
 ('46070000-0000-0000-0000-000000000004','a6070000-0000-0000-0000-000000000004','16070000-0000-0000-0000-000000000001','26070000-0000-0000-0000-000000000002','36070000-0000-0000-0000-000000000001','EM Staff Two','9000060704','em-staff-two@example.invalid','PF-4','staff','active',true),
 ('46070000-0000-0000-0000-000000000005','a6070000-0000-0000-0000-000000000005','16070000-0000-0000-0000-000000000001','26070000-0000-0000-0000-000000000001','36070000-0000-0000-0000-000000000001','EM Inactive','9000060705','em-inactive@example.invalid','PF-5','admin','inactive',false),
 ('46070000-0000-0000-0000-000000000006','a6070000-0000-0000-0000-000000000006','16070000-0000-0000-0000-000000000002','26070000-0000-0000-0000-000000000003','36070000-0000-0000-0000-000000000002','Other Staff','9000060706','em-other-tenant@example.invalid','PF-6','staff','active',true)
) x(pid,aid,tid,bid,did,label,mobile,email,code,role,status,enabled);

-- Period = yesterday .. tomorrow in India time. y = yesterday 00:00 IST.
create temporary table em_day as select (date_trunc('day',now() at time zone 'Asia/Kolkata')-interval '1 day') at time zone 'Asia/Kolkata' as y;
create temporary table em_ctx as select jsonb_build_object('from',((select y from em_day) at time zone 'Asia/Kolkata')::date,
  'to',((select y from em_day) at time zone 'Asia/Kolkata')::date+2) as c;
grant select on em_day,em_ctx to authenticated;

-- Tasks. Staff One (S1) and Staff Two (S2).
insert into task_instances(id,tenant_id,branch_id,department_id,task_type,title,priority,status,planned_datetime,revised_datetime,actual_datetime,created_by,source,deleted_at)
select tid::uuid,tenant::uuid,'26070000-0000-0000-0000-000000000001','36070000-0000-0000-0000-000000000001','checklist',title,'medium',status::task_status,
  planned,revised,actual,'46070000-0000-0000-0000-000000000001',src,deleted
from (select y from em_day) d cross join lateral (values
 -- t1 first-half deadline (15:00 IST) completed exactly on the deadline: on time.
 ('56070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001','t1 on time at 15:00','completed',d.y+interval '15 hours',null::timestamptz,d.y+interval '15 hours','manual',null::timestamptz),
 -- t2 second-half deadline (21:00 IST) completed one minute late.
 ('56070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','t2 late after 21:00','completed',d.y+interval '21 hours',null,d.y+interval '21 hours 1 minute','manual',null),
 -- t3 due exactly at the first instant of the period, still open: overdue, inside the cohort.
 ('56070000-0000-0000-0000-000000000003','16070000-0000-0000-0000-000000000001','t3 overdue at period start','pending',d.y,null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000004','16070000-0000-0000-0000-000000000001','t4 pending later','pending',now()+interval '1 hour',null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000005','16070000-0000-0000-0000-000000000001','t5 in progress later','in_progress',now()+interval '2 hours',null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000006','16070000-0000-0000-0000-000000000001','t6 rejected','rejected',d.y+interval '10 hours',null,null,'manual',null),
 -- t7 completed but no completion time was recorded: completed, never on time.
 ('56070000-0000-0000-0000-000000000007','16070000-0000-0000-0000-000000000001','t7 completed without a time','completed',d.y+interval '13 hours',null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000008','16070000-0000-0000-0000-000000000001','t8 shared on time','completed',d.y+interval '12 hours',null,d.y+interval '11 hours','manual',null),
 -- t9 / t15 open and due before the period: current backlog, never in the cohort.
 ('56070000-0000-0000-0000-000000000009','16070000-0000-0000-0000-000000000001','t9 old backlog','pending',d.y-interval '10 days',null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000015','16070000-0000-0000-0000-000000000001','t15 one minute before the period','pending',d.y-interval '1 minute',null,null,'manual',null),
 -- t10 planned long ago, revised into the period: the effective deadline decides.
 ('56070000-0000-0000-0000-000000000010','16070000-0000-0000-0000-000000000001','t10 revised into period','pending',d.y-interval '10 days',now()+interval '3 hours',null,'manual',null),
 ('56070000-0000-0000-0000-000000000011','16070000-0000-0000-0000-000000000001','t11 deleted','pending',d.y+interval '9 hours',null,null,'manual',null),
 ('56070000-0000-0000-0000-000000000014','16070000-0000-0000-0000-000000000001','t14 crm client task','pending',d.y+interval '9 hours',null,null,'crm',null),
 ('56070000-0000-0000-0000-000000000016','16070000-0000-0000-0000-000000000002','t16 other tenant','pending',d.y+interval '9 hours',null,null,'manual',null)
) x(tid,tenant,title,status,planned,revised,actual,src,deleted);
update task_instances set branch_id='26070000-0000-0000-0000-000000000003',department_id='36070000-0000-0000-0000-000000000002' where id='56070000-0000-0000-0000-000000000016';
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values
 ('56070000-0000-0000-0000-000000000001','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000001','46070000-0000-0000-0000-000000000004','doer',false,false), -- reassigned away: not S2's
 ('56070000-0000-0000-0000-000000000002','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000003','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000004','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000005','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000006','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000007','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000008','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000008','46070000-0000-0000-0000-000000000004','doer',true,true),
 ('56070000-0000-0000-0000-000000000009','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000015','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000010','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000011','46070000-0000-0000-0000-000000000003','doer',true,true),
 ('56070000-0000-0000-0000-000000000014','46070000-0000-0000-0000-000000000004','doer',true,true),
 ('56070000-0000-0000-0000-000000000016','46070000-0000-0000-0000-000000000006','doer',true,true);

update task_instances set deleted_at=now() where id='56070000-0000-0000-0000-000000000011';

-- FMS: one workflow family with a form step, a task step, a notification and an End node.
insert into fms_flows(id,tenant_id,family_id,version,name,scope_type,status,is_active,created_by,updated_by)
values('66070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-0000000000ff',1,'EM Order FMS','tenant','draft',true,
  '46070000-0000-0000-0000-000000000001','46070000-0000-0000-0000-000000000001'),
 ('66070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-0000000000fe',1,'EM Idle FMS','tenant','draft',true,
  '46070000-0000-0000-0000-000000000001','46070000-0000-0000-0000-000000000001');
insert into fms_stages(id,fms_flow_id,stage_key,name,step_type,sort_order,is_required,planned_time_rule) values
 ('76070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000001','enquiry','Enquiry form','form',0,true,'{}'),
 ('76070000-0000-0000-0000-000000000002','66070000-0000-0000-0000-000000000001','call','Call customer','task',1,true,'{}'),
 ('76070000-0000-0000-0000-000000000003','66070000-0000-0000-0000-000000000001','notify','Notify','notification',2,true,'{}'),
 ('76070000-0000-0000-0000-000000000004','66070000-0000-0000-0000-000000000001','done','Won','end',3,true,'{}');
update fms_flows set status='published' where id in ('66070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000002');
insert into fms_instances(id,tenant_id,fms_flow_id,flow_family_id,flow_version,reference_number,title,started_by,status,branch_id)
values('86070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-0000000000ff',1,'EM-1','Synthetic run','46070000-0000-0000-0000-000000000001','active','26070000-0000-0000-0000-000000000001'),
 ('86070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-0000000000ff',1,'EM-2','Synthetic cancelled run','46070000-0000-0000-0000-000000000001','cancelled','26070000-0000-0000-0000-000000000001'),
 ('86070000-0000-0000-0000-000000000003','16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-0000000000ff',1,'EM-3','Synthetic skipped run','46070000-0000-0000-0000-000000000001','active','26070000-0000-0000-0000-000000000001');
alter table fms_instance_stages disable trigger user;
insert into fms_instance_stages(id,fms_instance_id,fms_stage_id,status,assigned_to,planned_datetime,actual_datetime,activated_at,visit_number,outcome)
select vid::uuid,iid::uuid,sid::uuid,status::task_status,who,planned,actual,act,vn,outcome from (select y from em_day) d cross join lateral (values
 -- v1 S1 form step, late by an hour.
 ('96070000-0000-0000-0000-000000000001','86070000-0000-0000-0000-000000000001','76070000-0000-0000-0000-000000000001','completed',array['46070000-0000-0000-0000-000000000003'::uuid],d.y+interval '10 hours',d.y+interval '11 hours',d.y+interval '8 hours',1,null::text),
 -- v2 shared S1+S2 task step, open past its deadline.
 ('96070000-0000-0000-0000-000000000002','86070000-0000-0000-0000-000000000001','76070000-0000-0000-0000-000000000002','pending',array['46070000-0000-0000-0000-000000000003'::uuid,'46070000-0000-0000-0000-000000000004'::uuid],d.y+interval '10 hours',null,d.y+interval '9 hours',1,null),
 -- v3 a visit of the same stage in another run, skipped by a condition.
 ('96070000-0000-0000-0000-000000000003','86070000-0000-0000-0000-000000000003','76070000-0000-0000-0000-000000000002','pending',array['46070000-0000-0000-0000-000000000003'::uuid],d.y+interval '12 hours',null,d.y+interval '11 hours',1,'condition_skipped'),
 -- v4 End node and v6 notification: never work, even with a name on them.
 ('96070000-0000-0000-0000-000000000004','86070000-0000-0000-0000-000000000001','76070000-0000-0000-0000-000000000004','completed',array['46070000-0000-0000-0000-000000000003'::uuid],d.y+interval '12 hours',d.y+interval '12 hours',d.y+interval '12 hours',1,null),
 ('96070000-0000-0000-0000-000000000006','86070000-0000-0000-0000-000000000001','76070000-0000-0000-0000-000000000003','completed',array['46070000-0000-0000-0000-000000000003'::uuid],d.y+interval '12 hours',d.y+interval '12 hours',d.y+interval '12 hours',1,null),
 -- v5 open step of a cancelled run: excluded.
 ('96070000-0000-0000-0000-000000000005','86070000-0000-0000-0000-000000000002','76070000-0000-0000-0000-000000000002','pending',array['46070000-0000-0000-0000-000000000004'::uuid],d.y+interval '10 hours',null,d.y+interval '9 hours',1,null)
) x(vid,iid,sid,status,who,planned,actual,act,vn,outcome);
alter table fms_instance_stages enable trigger user;
insert into form_templates(id,tenant_id,name,version,lifecycle,is_active,created_by,updated_by)
values('a6070000-0000-0000-0000-0000000000f1','16070000-0000-0000-0000-000000000001','EM start form',1,'published',true,'46070000-0000-0000-0000-000000000001','46070000-0000-0000-0000-000000000001');
insert into fms_starter_assignments(tenant_id,fms_flow_id,fms_stage_id,form_template_id,user_profile_id,status)
values('16070000-0000-0000-0000-000000000001','66070000-0000-0000-0000-000000000001','76070000-0000-0000-0000-000000000001','a6070000-0000-0000-0000-0000000000f1','46070000-0000-0000-0000-000000000003','pending');

-- Designations: S1 is a coordinator, S2 a salesperson.
insert into dropdown_masters(id,tenant_id,master_type,label,value) values
 ('b6070000-0000-0000-0000-000000000001','16070000-0000-0000-0000-000000000001','designation','EM Coordinator','em_coordinator'),
 ('b6070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','designation','EM Salesperson','em_salesperson'),
 ('b6070000-0000-0000-0000-000000000003','16070000-0000-0000-0000-000000000002','designation','Other','other');
update user_profiles set designation_id='b6070000-0000-0000-0000-000000000001' where id='46070000-0000-0000-0000-000000000003';
update user_profiles set designation_id='b6070000-0000-0000-0000-000000000002' where id='46070000-0000-0000-0000-000000000004';

-- Walk-ins: w1 S1 as CRM and S2 as salesperson, bought; w2 S1 as both; w3 before the period; w4 nobody from the app.
do $$
declare h uuid; c uuid; t uuid:='16070000-0000-0000-0000-000000000001'; y timestamptz:=(select em_day.y from em_day);
begin
  insert into customer.households(tenant_id) values (t) returning id into h;
  insert into customer.clients(tenant_id,household_id,primary_name,first_seen_at) values (t,h,'EM Synthetic Client',now()-interval '1 year') returning id into c;
  insert into customer.interactions(tenant_id,client_id,occurred_at,channel,direction,purpose,outcome,source,external_ref,recorded_by_user_id,staff_user_id) values
   (t,c,y+interval '12 hours','walk_in','in_person','purchase','YES','walkin','em-w1','46070000-0000-0000-0000-000000000003','46070000-0000-0000-0000-000000000004'),
   (t,c,y+interval '13 hours','walk_in','in_person','visit','NO','walkin','em-w2','46070000-0000-0000-0000-000000000003','46070000-0000-0000-0000-000000000003'),
   (t,c,y-interval '5 days','walk_in','in_person','visit','NO','walkin','em-w3','46070000-0000-0000-0000-000000000003',null),
   (t,c,y+interval '14 hours','walk_in','in_person','visit','NO','walkin','em-w4',null,null);
end $$;

select ok(not has_function_privilege('anon','get_performance_walkins_v1(jsonb)','EXECUTE'),'anon cannot read walk-in counts');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);

-- ------------------------------------------------------------------ the EM report (Super Admin)
select set_config('request.jwt.claim.sub','a6070000-0000-0000-0000-000000000001',true);
create function pg_temp.em(p jsonb) returns jsonb language sql as $$ select get_task_performance_dashboard_v1((select c from em_ctx)||'{"scope":"team"}'||p) $$;
select is((pg_temp.em('{}')->'summary'->>'assigned')::int,13,'everyone: every branch');
select is((pg_temp.em('{"designation_id":"b6070000-0000-0000-0000-000000000001"}')->'summary'->>'assigned')::int,10,'one designation counts only its people');
select is((select jsonb_agg(e->>'employee_name') from jsonb_array_elements(pg_temp.em('{"designation_id":"b6070000-0000-0000-0000-000000000001"}')->'employees') e),'["EM Staff One"]'::jsonb,'and lists only them');
select is((select e->>'designation_name' from jsonb_array_elements(pg_temp.em('{"user_profile_id":"46070000-0000-0000-0000-000000000004"}')->'employees') e),'EM Salesperson','with the designation');
select is((pg_temp.em('{"designation_id":"b6070000-0000-0000-0000-000000000002"}')->'backlog'->>'overdue_before_period')::int,0,'the older backlog follows the designation');
select is((select sum((k->>'on_time')::int+(k->>'late')::int+(k->>'completed_untimed')::int+(k->>'pending')::int+(k->>'in_progress')::int+(k->>'overdue')::int)::int
  from jsonb_array_elements(pg_temp.em('{"user_profile_id":"46070000-0000-0000-0000-000000000003"}')->'kinds') k),10,'every task is in one bucket of one kind of work');
select is((select k->>'late' from jsonb_array_elements(pg_temp.em('{"user_profile_id":"46070000-0000-0000-0000-000000000003"}')->'kinds') k where k->>'work_kind'='fms_step'),'1','FMS steps late are counted apart');
select is((get_task_performance_records_v1((select c from em_ctx)||'{"scope":"team","designation_id":"b6070000-0000-0000-0000-000000000001"}','assigned')->>'total')::int,10,'the list behind a count is the same people');
select is((select jsonb_agg(d->>'name') from jsonb_array_elements(get_task_performance_options_v1()->'designations') d),'["EM Coordinator","EM Salesperson"]'::jsonb,'designation choices are the tenant''s own');
select throws_ok($$select pg_temp.em('{"designation_id":"b6070000-0000-0000-0000-000000000003"}')$$,'42501','Designation filter denied','another tenant''s designation is refused');

-- ------------------------------------------------------------------ walk-ins
create function pg_temp.walkins(p jsonb) returns jsonb language sql as $$ select get_performance_walkins_v1((select c from em_ctx)||p) $$;
select is(pg_temp.walkins('{"scope":"team","user_profile_id":"46070000-0000-0000-0000-000000000003"}')-'people','{"total":2,"bought":1,"not_bought":1}'::jsonb,'S1: a visit counts once even as both CRM and salesperson');
select is(pg_temp.walkins('{"scope":"team","user_profile_id":"46070000-0000-0000-0000-000000000004"}')-'people','{"total":1,"bought":1,"not_bought":0}'::jsonb,'S2: the salesperson has it too');
select is((pg_temp.walkins('{"scope":"team"}')->>'total')::int,2,'together a shared visit is one');

-- ------------------------------------------------------------------ everyone else: their own only
select set_config('request.jwt.claim.sub','a6070000-0000-0000-0000-000000000003',true);
select throws_ok($$select pg_temp.em('{}')$$,'42501','Team performance is not authorized','staff cannot open the EM report');
select throws_ok($$select pg_temp.walkins('{"scope":"team"}')$$,'42501','Team performance is not authorized','nor everyone''s walk-ins');
select throws_ok($$select pg_temp.walkins('{"user_profile_id":"46070000-0000-0000-0000-000000000004"}')$$,'42501',null,'nor a colleague''s');
select throws_ok($$select pg_temp.walkins('{"designation_id":"b6070000-0000-0000-0000-000000000002"}')$$,'42501',null,'nor a designation''s');
select is((pg_temp.walkins('{}')->>'total')::int,2,'their own walk-ins are theirs to see');
select is(get_task_performance_options_v1()->'designations','[]'::jsonb,'and no list of designations');
select set_config('request.jwt.claim.sub','a6070000-0000-0000-0000-000000000002',true);
select throws_ok($$select pg_temp.em('{}')$$,'42501',null,'a manager needs the permission');
select throws_ok($$select get_report_data('people_task_performance','{}')$$,'42501','Report access denied','also for the older report');
reset role;
insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) values
 ('46070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','dashboard.view_team_performance','grant'),
 ('46070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','dashboard.view','deny');
set local role authenticated;
select is((pg_temp.em('{}')->'summary'->>'assigned')::int,13,'with it the EM report opens from Reports, even without the Dashboard section');
reset role;
insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) values
 ('46070000-0000-0000-0000-000000000002','16070000-0000-0000-0000-000000000001','reports.view','deny');
set local role authenticated;
select throws_ok($$select pg_temp.em('{}')$$,'42501',null,'and not without either section');
reset role;
select * from finish();
rollback;
