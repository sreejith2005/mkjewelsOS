-- 0514 Notification reliability: canonical assignment alert, task reminder engine, outbox fixes.
-- Deadlines are relative to now() (fixed for the whole transaction); detection takes a simulated clock.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

update permission_catalog set default_roles = array_append(default_roles, 'admin') where key = 'notifications.manage' and not ('admin' = any(default_roles));

create temp table ids(name text primary key, id uuid);
grant select on ids to authenticated;
create function pg_temp.id(p text) returns uuid language sql stable as $$ select id from ids where name=p $$;

do $$
declare t uuid; tb uuid; b uuid; d1 uuid; d2 uuid; a uuid; u uuid; person text;
begin
  insert into tenants(name,slug) values('Notify A','notify-513-a') returning id into t;
  insert into tenants(name,slug) values('Notify B','notify-513-b') returning id into tb;
  insert into branches(tenant_id,name,code) values(t,'Main','N13') returning id into b;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','N13S') returning id into d1;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'Stock','N13T') returning id into d2;
  foreach person in array array['admin','creator','doer1','doer2','doer3','doer4','pc','inactive','staff'] loop
    insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
      values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-n13@test.local','x',now(),now()) returning id into a;
    insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,account_status,is_login_enabled,week_off)
      values(t,a,b,case when person='doer2' then d2 else d1 end,'N13 '||person,'N13-'||person,person||'-n13@test.local',
        case person when 'admin' then 'admin' when 'creator' then 'manager' else 'staff' end::user_role,
        case when person='inactive' then 'inactive' else 'active' end::working_status,'active',true,'{}') returning id into u;
    insert into ids values(person,u),(person||'_auth',a);
  end loop;
  insert into ids values('tenant',t),('tenant_b',tb),('branch',b),('d1',d1),('d2',d2);
end $$;

-- A task with one or more doers. The department is always Sales (d1).
create function pg_temp.task(p_name text,p_due timestamptz,p_doers text[],p_status text default 'pending',p_type text default 'delegation',p_priority text default 'medium')
returns uuid language plpgsql as $$
declare v uuid; v_doer text;
begin
  insert into task_instances(tenant_id,branch_id,department_id,task_type,title,priority,planned_datetime,due_datetime,status,created_by)
  values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('d1'),p_type::task_type,'N13 '||p_name,p_priority::task_priority,p_due,p_due,p_status::task_status,pg_temp.id('creator'))
  returning id into v;
  foreach v_doer in array p_doers loop
    insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(v,pg_temp.id(v_doer),'doer',true,true);
  end loop;
  insert into ids values(p_name,v);
  -- Age the assignment alert so it does not suppress the due-soon reminder (tested separately).
  update notifications set created_at=now()-interval '2 hours' where source_record_id=v and event_type in ('task_assigned','task_delegated');
  return v;
end $$;

-- One scheduler cycle: detect, then drain events and in-app deliveries like notification_minute_job does.
create function pg_temp.drain() returns void language plpgsql as $$
declare b record; n integer;
begin
  loop select * into b from process_notification_events(200,null); exit when b.events_processed+b.events_failed<200; end loop;
  loop n:=deliver_in_app_notifications(1000); exit when n<1000; end loop;
end $$;
create function pg_temp.run(p_now timestamptz) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  v:=detect_task_reminders(p_now,500);
  perform pg_temp.drain();
  return v;
end $$;

create function pg_temp.inbox(p_task text,p_user text,p_event text) returns integer language sql stable as $$
  select count(*)::integer from notifications where source_record_id=pg_temp.id(p_task) and user_profile_id=pg_temp.id(p_user) and event_type=p_event
$$;

create function pg_temp.as_user(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',pg_temp.id(p_name||'_auth')::text,true);
end $$;

-- ------------------------------------------------------------------ structure and grants
select has_table('public','notification_policies','policy table exists');
select has_table('public','notification_reminder_occurrences','reminder occurrence ledger exists');
select has_table('public','task_deadline_revisions','deadline lifecycle table exists');
select ok(not exists(select 1 from pg_trigger where tgname='trg_notify_task_assignment'),'the duplicate legacy assignment trigger is detached');
select ok(exists(select 1 from pg_trigger where tgname='task_assignment_notification_event'),'one canonical assignment trigger remains');
select ok(not has_function_privilege('authenticated','detect_task_reminders(timestamptz,integer)','EXECUTE'),'employees cannot run reminder detection');
select ok(not has_function_privilege('authenticated','notification_minute_job()','EXECUTE'),'employees cannot run the minute job');
select ok(not has_function_privilege('service_role','schedule_notification_jobs()','EXECUTE'),'only the owner schedules the job');
select ok(has_function_privilege('service_role','finish_notification_delivery(uuid,text,text,text,boolean,uuid)','EXECUTE'),'the provider worker can finish deliveries');
select ok(not has_table_privilege('authenticated','notification_policies','SELECT,INSERT,UPDATE,DELETE'),'policies are read and written only through audited RPCs');
select ok(position('notification_task_reminders_active' in pg_get_functiondef('pc_send_auto_reminders(timestamptz)'::regprocedure))>0,
  'Process Coordinator auto reminders hand Tasks to the reminder engine where it is on');

-- ------------------------------------------------------------------ 1. one canonical assignment alert
select pg_temp.task('assigned',now()+interval '3 hours',array['doer1']);
select is((select count(*)::integer from notifications where source_record_id=pg_temp.id('assigned') and user_profile_id=pg_temp.id('doer1')),1,
  'a new assignment creates exactly one inbox notification');
select is((select link_url from notifications where source_record_id=pg_temp.id('assigned')),'/tasks?task_id='||pg_temp.id('assigned'),'the alert opens the exact task');
select is((select e.status from notifications n join notification_events e on e.id=n.event_id where n.source_record_id=pg_temp.id('assigned')),'processed',
  'the inbox row is linked to a processed canonical event, so the outbox never adds a second one');
select is((select count(*)::integer from notification_deliveries d join notification_events e on e.id=d.event_id where e.source_record_id=pg_temp.id('assigned')),0,
  'no outbox delivery is created for the immediate alert');
update task_assignees set is_active=false where task_instance_id=pg_temp.id('assigned');
update task_assignees set is_active=true where task_instance_id=pg_temp.id('assigned');
select is(pg_temp.inbox('assigned','doer1','task_assigned'),2,'a reactivated assignment alerts once more');
update task_assignees set is_active=true where task_instance_id=pg_temp.id('assigned');
select is(pg_temp.inbox('assigned','doer1','task_assigned'),2,'an update that keeps the assignment active does not alert');

insert into task_instances(tenant_id,branch_id,department_id,task_type,title,planned_datetime,due_datetime,status,created_by,on_demand)
values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('d1'),'checklist','N13 on demand',now()+interval '1 hour',now()+interval '1 hour','pending',pg_temp.id('doer1'),true)
returning id \gset ondemand_
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(:'ondemand_id',pg_temp.id('doer1'),'doer',true,true);
select is((select count(*)::integer from notifications where source_record_id=:'ondemand_id'),0,'on-demand self-assignment stays silent (both old paths now agree)');

select set_config('jewelos.bulk_task_reassignment','on',true);
select pg_temp.task('bulk',now()+interval '3 hours',array['doer1']);
select set_config('jewelos.bulk_task_reassignment','off',true);
select is(pg_temp.inbox('bulk','doer1','task_assigned'),0,'bulk reassignment keeps its single summary instead of per-task alerts');

insert into task_instances(tenant_id,branch_id,department_id,task_type,title,planned_datetime,due_datetime,status,created_by)
values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('d1'),'delegation','N13 urgent',now()+interval '10 minutes',now()+interval '10 minutes','pending',pg_temp.id('creator'))
returning id \gset urgent_
insert into ids values('urgent',:'urgent_id');
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(:'urgent_id',pg_temp.id('doer1'),'doer',true,true);
select is((select title from notifications where source_record_id=:'urgent_id'),'New task due in 10 minutes','an assignment close to its deadline says how long is left');
insert into task_instances(tenant_id,branch_id,department_id,task_type,title,planned_datetime,due_datetime,status,created_by)
values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('d1'),'delegation','N13 late',now()-interval '1 hour',now()-interval '1 hour','pending',pg_temp.id('creator'))
returning id \gset late_
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(:'late_id',pg_temp.id('doer1'),'doer',true,true);
select is((select title from notifications where source_record_id=:'late_id'),'New task (already overdue)','an assignment after its deadline says it is already overdue');
select ok((select message from notifications where source_record_id=:'late_id') like 'N13 late%','the alert still carries the task title');

-- ------------------------------------------------------------------ 2. policy gate
select pg_temp.task('soon',now()+interval '20 minutes',array['doer1'],'pending','delegation','high');
select is(pg_temp.run(now())->>'due_soon','0','with reminders off nothing is generated');

select pg_temp.as_user('staff');
set local role authenticated;
select throws_ok($$select save_notification_policy_v1('{"task_reminders_enabled":true}')$$,'42501',null,'ordinary staff cannot change reminder policy');
select throws_ok($$select preview_task_reminder_activation_v1()$$,'42501',null,'ordinary staff cannot preview activation');
reset role;
select pg_temp.as_user('admin');
set local role authenticated;
select throws_ok($$select save_notification_policy_v1('{"due_soon_minutes":2}')$$,'22023',null,'out-of-range policy values are refused');
select throws_ok($$select save_notification_policy_v1('{"native_push_enabled":true}')$$,'22023',null,'push cannot be switched on before its phase');
select ok((preview_task_reminder_activation_v1()->>'open_tasks')::integer>0,'an administrator gets a dry-run count before activation');
select is((save_notification_policy_v1('{"task_reminders_enabled":true,"due_today_local_time":"00:00"}')->>'task_reminders_enabled')::boolean,true,
  'an administrator switches task reminders on');
select is((get_notification_policy_v1()->>'reminders_active_from')::timestamptz,now(),'switching on records the activation moment');
reset role;
select is((select count(*)::integer from audit_logs where action='notification_policy_updated' and tenant_id=pg_temp.id('tenant')),1,'the policy change is audited');

-- ------------------------------------------------------------------ 3. due soon
select pg_temp.task('soon12',now()+interval '12 minutes',array['doer1']);
select pg_temp.task('early',now()+interval '25 minutes',array['doer1']);
update task_instances set status='completed' where id=pg_temp.id('early');
update task_assignees set completed_at=now() where task_instance_id=pg_temp.id('early');
select pg_temp.task('stale',now()+interval '15 minutes',array['doer3']);
select pg_temp.task('fresh_assign',now()+interval '18 minutes',array['doer3']);
update notifications set created_at=now() where source_record_id=pg_temp.id('fresh_assign');
-- The stale task gets its event and pending delivery, then is completed before delivery.
select detect_task_reminders(now(),500);
select process_notification_events(200,null);
update task_instances set status='completed' where id=pg_temp.id('stale');
update task_assignees set completed_at=now() where task_instance_id=pg_temp.id('stale');
select deliver_in_app_notifications(500);
select is((select title from notifications where source_record_id=pg_temp.id('soon') and event_type='task_due_soon'),'Task due in 20 minutes','due-soon says the real time left');
select is((select title from notifications where source_record_id=pg_temp.id('soon12') and event_type='task_due_soon'),'Task due in 12 minutes',
  'a late scheduler run says 12 minutes, not 30');
select ok((select message from notifications where source_record_id=pg_temp.id('soon') and event_type='task_due_soon') like 'N13 soon is due %','the body names the task and its deadline');
select is(pg_temp.inbox('early','doer1','task_due_soon'),0,'work completed early gets no reminder');
select is(pg_temp.inbox('fresh_assign','doer3','task_due_soon'),0,'an assignment alert sent moments ago is not followed by a near-identical due-soon alert');
select is(pg_temp.inbox('stale','doer3','task_due_soon'),0,'a reminder queued before completion is not delivered');
select is((select d.state||'/'||d.error_category from notification_deliveries d join notification_events e on e.id=d.event_id
  where e.source_record_id=pg_temp.id('stale') and e.event_type='task_due_soon'),'cancelled/no_longer_actionable','the stale delivery is cancelled, with a reason');
select is(pg_temp.run(now())->>'due_soon','0','a second run creates no second due-soon reminder');
select is(pg_temp.inbox('soon','doer1','task_due_soon'),1,'exactly one due-soon notification per doer and deadline');

-- ------------------------------------------------------------------ 4. overdue, completion, deadline lifecycle
update task_instances set status='completed' where id=pg_temp.id('soon');
update task_assignees set completed_at=now() where task_instance_id=pg_temp.id('soon');
select pg_temp.task('overdue',now()+interval '30 minutes',array['doer1']);
select pg_temp.task('moved',now()+interval '1 hour',array['doer1']);
select pg_temp.task('crossdept',now()+interval '30 minutes',array['doer2']);
select pg_temp.task('review',now()+interval '30 minutes',array['doer1'],'in_review');
select pg_temp.task('blocked',now()+interval '30 minutes',array['doer1'],'blocked');
select pg_temp.task('deleted',now()+interval '30 minutes',array['doer1']);
update task_instances set deleted_at=now() where id=pg_temp.id('deleted');
select pg_temp.task('fmsmirror',now()+interval '30 minutes',array['doer1'],'pending','fms');
select pg_temp.task('inactivework',now()+interval '30 minutes',array['inactive']);
select pg_temp.task('reassigned',now()+interval '30 minutes',array['doer1']);
update task_assignees set is_active=false where task_instance_id=pg_temp.id('reassigned');
insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(pg_temp.id('reassigned'),pg_temp.id('doer3'),'doer',false,true);
select pg_temp.task('shared',now()+interval '30 minutes',array['doer1','doer3']);
update task_assignees set completed_at=now() where task_instance_id=pg_temp.id('shared') and user_profile_id=pg_temp.id('doer1');

select pg_temp.run(now()+interval '70 minutes');
select is(pg_temp.inbox('overdue','doer1','task_overdue'),1,'an overdue alert follows the deadline without the status being changed');
select is((select status::text from task_instances where id=pg_temp.id('overdue')),'pending','reminders never change task status');
select is(pg_temp.inbox('soon','doer1','task_overdue'),0,'work completed after its due-soon reminder gets no overdue alert');
select is(pg_temp.inbox('crossdept','doer2','task_overdue'),1,'a doer from another department, legitimately assigned, is notified');
select is((select count(*)::integer from notifications where source_record_id in (pg_temp.id('review'),pg_temp.id('blocked'),pg_temp.id('deleted'),pg_temp.id('fmsmirror'))
  and event_type='task_overdue'),0,'in-review, blocked, deleted and FMS-mirror work get no doer overdue alert');
select is(pg_temp.inbox('inactivework','inactive','task_overdue'),0,'an inactive employee receives nothing');
select is(pg_temp.inbox('reassigned','doer1','task_overdue')||'/'||pg_temp.inbox('reassigned','doer3','task_overdue'),'0/1','after reassignment only the new doer is reminded');
select is(pg_temp.inbox('shared','doer1','task_overdue')||'/'||pg_temp.inbox('shared','doer3','task_overdue'),'0/1',
  'with several doers, a doer whose part is done stops; the others continue');
select is(pg_temp.inbox('moved','doer1','task_overdue'),1,'the moved task was overdue at its first deadline');

update task_instances set revised_datetime=now()+interval '3 hours' where id=pg_temp.id('moved');
select is((select revision from task_deadline_revisions where task_instance_id=pg_temp.id('moved')),1,'moving a deadline starts a new lifecycle');
select pg_temp.run(now()+interval '70 minutes');
select is(pg_temp.inbox('moved','doer1','task_overdue'),1,'an extended deadline is not overdue yet');
select pg_temp.run(now()+interval '200 minutes');
select is(pg_temp.inbox('moved','doer1','task_overdue'),2,'the new deadline gets its own overdue alert');
update task_instances set revised_datetime=null where id=pg_temp.id('moved');
select pg_temp.run(now()+interval '201 minutes');
select is(pg_temp.inbox('moved','doer1','task_overdue'),3,'a deadline moved back to its first value is a new lifecycle, alerted again');

-- A reminder queued for an old deadline is not delivered after the deadline moves.
select pg_temp.task('requeued',now()+interval '30 minutes',array['doer4']);
select detect_task_reminders(now()+interval '40 minutes',500);
select process_notification_events(200,null);
update task_instances set revised_datetime=now()+interval '6 hours' where id=pg_temp.id('requeued');
select deliver_in_app_notifications(500);
select is(pg_temp.inbox('requeued','doer4','task_overdue'),0,'a reminder for a superseded deadline is cancelled at delivery');

-- ------------------------------------------------------------------ 5. starvation, idempotency, duplicate rules
do $$ declare i integer; v uuid; begin
  for i in 1..600 loop
    insert into task_instances(tenant_id,branch_id,department_id,task_type,title,planned_datetime,due_datetime,status,created_by)
    values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('d1'),'delegation','N13 bulk '||i,now()+interval '1 minute',now()+interval '1 minute','pending',pg_temp.id('creator')) returning id into v;
    insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active) values(v,pg_temp.id('doer4'),'doer',true,true);
  end loop;
end $$;
select is((detect_task_reminders(now()+interval '5 hours',500)->>'overdue')::integer,500,'a batch is bounded');
select pg_temp.task('newcomer',now()+interval '4 hours',array['doer3']);
select is((detect_task_reminders(now()+interval '5 hours',500)->>'overdue')::integer,101,'the next batch skips already-alerted work and reaches newer work');
select is((select count(*)::integer from notification_reminder_occurrences where task_instance_id=pg_temp.id('newcomer') and kind='overdue'),1,
  'newer overdue work is not starved by older work');
select is((detect_task_reminders(now()+interval '5 hours',500)->>'overdue')::integer,0,'a third run has nothing left');
update task_instances set status='completed' where title like 'N13 bulk %';

insert into notification_rules(tenant_id,event_type,conditions,channels,is_active,name,recipient_rules,channel_templates,priority,lifecycle)
select tenant_id,event_type,conditions,channels,true,'Second overdue rule',recipient_rules,channel_templates,priority,'active'
from notification_rules where tenant_id=pg_temp.id('tenant') and event_type='task_overdue' and name='Default task overdue';
select pg_temp.drain(); select pg_temp.drain();
select is(pg_temp.inbox('newcomer','doer3','task_overdue'),1,'two matching rules and repeated worker runs still give one inbox row');
select is((select count(*)::integer from notification_deliveries d join notification_events e on e.id=d.event_id
  where e.source_record_id=pg_temp.id('newcomer') and d.error_category='duplicate_suppressed'),1,'the second rule''s delivery is recorded as a suppressed duplicate');

-- ------------------------------------------------------------------ 6. due-today summary
select pg_temp.task('today1',(date_trunc('day',now() at time zone 'Asia/Kolkata')+interval '1 minute') at time zone 'Asia/Kolkata',array['creator'],'pending','delegation','high');
select pg_temp.task('today2',(date_trunc('day',now() at time zone 'Asia/Kolkata')+interval '2 minutes') at time zone 'Asia/Kolkata',array['creator']);
select pg_temp.task('today3',(date_trunc('day',now() at time zone 'Asia/Kolkata')+interval '3 minutes') at time zone 'Asia/Kolkata',array['creator']);
select pg_temp.task('tomorrow',(date_trunc('day',now() at time zone 'Asia/Kolkata')+interval '1 day 1 hour') at time zone 'Asia/Kolkata',array['creator']);
-- Earlier sections already ran today's sweep (before these tasks existed); start from a fresh morning.
update notification_policies set due_today_swept_on=null where tenant_id=pg_temp.id('tenant');
select pg_temp.run(now());
select is((select title||' | '||message from notifications where user_profile_id=pg_temp.id('creator') and event_type='task_due_today'),
  'You have 3 task(s) due today | 1 high-priority and 2 other task(s) are due on '||to_char((now() at time zone 'Asia/Kolkata')::date,'DD Mon YYYY')||'.',
  'one morning summary counts today''s open tasks and their priority');
select pg_temp.run(now());
select is((select count(*)::integer from notifications where user_profile_id=pg_temp.id('creator') and event_type='task_due_today'),1,'the summary is sent once a day');
select is((select due_today_swept_on from notification_policies where tenant_id=pg_temp.id('tenant')),(now() at time zone 'Asia/Kolkata')::date,
  'the finished morning sweep is recorded, so later minutes skip it');
select is((select count(*)::integer from notifications where source_record_id in (pg_temp.id('today1'),pg_temp.id('today2')) and event_type='task_overdue'),0,
  'deadlines before activation are summarised, never replayed one by one');

-- ------------------------------------------------------------------ 7. escalations (opt-in)
insert into work_supervisions(tenant_id,task_instance_id,doer_id,coordinator_id,origin,department_id,branch_id)
values(pg_temp.id('tenant'),pg_temp.id('overdue'),pg_temp.id('doer1'),pg_temp.id('pc'),'manual',pg_temp.id('d1'),pg_temp.id('branch'));
select pg_temp.run(now()+interval '65 minutes');
select is((select count(*)::integer from notifications where event_type='task_overdue_escalation'),0,'escalations stay off until management enables them');
select pg_temp.as_user('admin');
set local role authenticated;
select lives_ok($$select save_notification_policy_v1('{"escalations_enabled":true}')$$,'an administrator enables escalations');
reset role;
select pg_temp.run(now()+interval '65 minutes');
select is(pg_temp.inbox('overdue','pc','task_overdue_escalation')||'/'||pg_temp.inbox('overdue','creator','task_overdue_escalation'),'1/0',
  'after 30 minutes the doer''s Process Coordinator is told, not yet the creator');
select pg_temp.run(now()+interval '155 minutes');
select is(pg_temp.inbox('overdue','pc','task_overdue_escalation')||'/'||pg_temp.inbox('overdue','creator','task_overdue_escalation'),'1/1',
  'after two hours the creator is told once; the coordinator is not told again');
select ok((select title from notifications where source_record_id=pg_temp.id('overdue') and user_profile_id=pg_temp.id('creator') and event_type='task_overdue_escalation')
  like 'Overdue for 2 hours: N13 overdue','the escalation says how long the work is overdue');

-- ------------------------------------------------------------------ 8. emergency stop
select pg_temp.as_user('admin');
set local role authenticated;
select lives_ok($$select save_notification_policy_v1('{"delivery_paused":true}')$$,'an administrator pauses delivery');
reset role;
select pg_temp.task('paused',now()+interval '30 minutes',array['doer1']);
select is((pg_temp.run(now()+interval '6 hours')->>'overdue')::integer,0,'a paused tenant generates no reminders');
select is((select count(*)::integer from task_instances where id=pg_temp.id('paused') and deleted_at is null),1,'pausing never touches the tasks');

-- ------------------------------------------------------------------ 9. outbox state machine
insert into notification_events(tenant_id,event_type,source_module,source_record_id,payload,idempotency_key)
values(pg_temp.id('tenant'),'system_alert','system',pg_temp.id('tenant'),'{"alert_title":"t","alert_message":"m","priority":"low"}','n13-push-test') returning id \gset ev_
insert into notification_deliveries(tenant_id,event_id,rule_id,template_id,recipient_profile_id,channel,state,resolved_title,resolved_body,attempt_count,max_attempts,worker_id,lease_expires_at)
select pg_temp.id('tenant'),:'ev_id',r.id,(r.channel_templates->>'in_app')::uuid,pg_temp.id('doer1'),'push','processing','t','m',1,3,'00000000-0000-4000-8000-000000000001',now()+interval '5 minutes'
from notification_rules r where r.tenant_id=pg_temp.id('tenant') and r.event_type='system_alert' limit 1 returning id \gset push_
select throws_ok(format($$select finish_notification_delivery(%L,'delivered','fcm',null,false,'00000000-0000-4000-8000-000000000002')$$,:'push_id'),'40001',null,
  'a worker whose lease was taken over cannot finish the delivery');
select is(finish_notification_delivery(:'push_id','delivered','fcm',null,false,'00000000-0000-4000-8000-000000000001'),'delivered','a provider success is recorded as delivered, not as a failure');
select ok((select provider_accepted_at is not null and provider_receipt_at is null from notification_deliveries where id=:'push_id'),
  'provider acceptance is kept apart from a delivery receipt');
select is((select count(*)::integer from notifications where delivery_id=:'push_id'),0,'a push delivery never writes a second inbox row');

insert into notification_deliveries(tenant_id,event_id,rule_id,template_id,recipient_profile_id,channel,state,resolved_title,resolved_body,attempt_count,max_attempts,worker_id,lease_expires_at)
select pg_temp.id('tenant'),:'ev_id',r.id,(r.channel_templates->>'in_app')::uuid,pg_temp.id('doer3'),'push','processing','t','m',3,3,gen_random_uuid(),now()-interval '1 minute'
from notification_rules r where r.tenant_id=pg_temp.id('tenant') and r.event_type='system_alert' limit 1 returning id \gset stuck_
select ok(recover_notification_work(now())>=1,'recovery finds the abandoned lease');
select is((select state||'/'||error_category from notification_deliveries where id=:'stuck_id'),'failed_terminal/lease_expired',
  'a crashed worker''s last attempt ends as failed instead of staying in processing forever');

-- ------------------------------------------------------------------ 10. minute job, backlog protection, admin recovery
insert into notification_events(tenant_id,event_type,source_module,source_record_id,payload,idempotency_key,occurred_at)
values(pg_temp.id('tenant'),'system_alert','system',pg_temp.id('tenant'),'{"alert_title":"old","alert_message":"old","priority":"low","_assigned_user_ids":[]}','n13-old-backlog',now()-interval '30 days') returning id \gset old_
select is(notification_minute_job()->>'skipped','not_scheduled','the job does nothing until the owner schedules it');
insert into notification_scheduler_config(singleton,processing_from,scheduled_at) values(true,now()-interval '1 day',now()-interval '1 day');
select ok(notification_minute_job() ? 'events_processed','the scheduled job runs a full cycle');
select is((select succeeded from notification_worker_runs order by id desc limit 1),true,'the run is recorded as a heartbeat');
select is((select status from notification_events where id=:'old_id'),'pending','an event older than the scheduler start is never delivered by the job');
select pg_temp.as_user('admin');
set local role authenticated;
select ok((get_notification_health_v1()->>'backlog_before_scheduler')::integer>=1,'health shows the untouched backlog');
select ok(expire_notification_backlog_v1(now()-interval '2 days')>=1,'an administrator expires the historic backlog');
select throws_ok($$select expire_notification_backlog_v1(now()+interval '1 day')$$,'22023',null,'a future cut-off is refused');
reset role;
select is((select status from notification_events where id=:'old_id'),'expired','expired events are kept as history, never delivered');
select ok(exists(select 1 from audit_logs where action='notification_backlog_expired' and tenant_id=pg_temp.id('tenant')),'expiry is audited');
update notification_events set status='failed',error_category='event_processing_failed' where id=:'ev_id';
select pg_temp.as_user('admin');
set local role authenticated;
select lives_ok(format($$select retry_notification_event_v1(%L)$$,:'ev_id'),'an administrator retries a failed event');
reset role;
select is((select status from notification_events where id=:'ev_id'),'pending','the retried event is pending again');

-- ------------------------------------------------------------------ 11. tenant isolation
select pg_temp.as_user('admin');
set local role authenticated;
select throws_ok($$select count(*) from notification_policies$$,'42501',null,'policies are not readable directly');
reset role;
select is(notification_task_reminders_active(pg_temp.id('tenant_b'),now()),false,'another tenant stays off when this tenant switches on');

select * from finish();
rollback;
