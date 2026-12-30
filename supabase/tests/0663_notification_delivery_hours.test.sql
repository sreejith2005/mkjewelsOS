begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create temp table ids(name text primary key, id uuid not null);
grant select on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
create function pg_temp.ist(p_time time, p_day integer default 0) returns timestamptz language sql immutable as $$
  select (date '2026-01-20' + p_day + p_time) at time zone 'Asia/Kolkata'
$$;

do $fixtures$
declare t uuid; b uuid; d uuid; u uuid; p uuid; s uuid; person text;
begin
  insert into tenants(name,slug) values('Alert test company','alert-test-0663') returning id into t;
  insert into branches(tenant_id,name,code) values(t,'Test branch','QA') returning id into b;
  insert into departments(tenant_id,branch_id,name,code) values(t,b,'Test department','QAD') returning id into d;
  insert into ids values ('tenant',t),('branch',b),('department',d);
  foreach person in array array['doer','manager'] loop
    insert into auth.users(id,aud,role,email,created_at,updated_at)
    values(gen_random_uuid(),'authenticated','authenticated',person||'-qa66@example.invalid',now(),now()) returning id into u;
    insert into user_profiles(auth_user_id,tenant_id,branch_id,department_id,employee_name,employee_code,email,
      user_role,working_status,account_status,is_login_enabled,week_off)
    values(u,t,b,d,upper(person),'QA-'||person,person||'-qa66@example.invalid',
      (case when person='manager' then 'super_admin' else 'staff' end)::user_role,'active','active',true,'{}') returning id into p;
    insert into auth.sessions(id,user_id,created_at,updated_at)
    values(gen_random_uuid(),u,now(),now()) returning id into s;
    insert into ids values (person,p),(person||'_auth',u),(person||'_session',s);
  end loop;
end
$fixtures$;

create function pg_temp.as_user(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',pg_temp.id(p_name||'_auth')::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated',
    'sub',pg_temp.id(p_name||'_auth'),'session_id',pg_temp.id(p_name||'_session'))::text,true);
end
$$;
create function pg_temp.task(p_title text, p_starts time, p_due time, p_recurring boolean) returns uuid
language plpgsql as $$
declare t uuid; template uuid;
begin
  if p_recurring then
    insert into task_templates(tenant_id,title,default_assignee_type,default_assignee_user_id,created_by)
    values(pg_temp.id('tenant'),p_title,'specific_user',pg_temp.id('doer'),pg_temp.id('manager')) returning id into template;
  end if;
  insert into task_instances(tenant_id,branch_id,department_id,task_template_id,task_type,title,planned_datetime,
    due_datetime,scheduled_date,source,status,created_by,on_demand)
  values(pg_temp.id('tenant'),pg_temp.id('branch'),pg_temp.id('department'),
    template,
    (case when p_recurring then 'checklist' else 'delegation' end)::task_type,
    p_title,pg_temp.ist(p_starts),pg_temp.ist(p_due),
    case when p_recurring then date '2026-01-20' end,
    case when p_recurring then 'checklist' else 'manual' end,'pending',pg_temp.id('manager'),false) returning id into t;
  insert into task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active)
  values(t,pg_temp.id('doer'),'doer',true,true);
  return t;
end
$$;

select results_eq($$select can_send from unnest(array[time '00:00',time '10:59',time '11:00',time '18:00',
  time '20:30',time '21:00',time '21:03',time '21:06',time '23:59']) with ordinality as x(t,i),
  notification_alert_window(pg_temp.id('tenant'),pg_temp.ist(x.t)) order by x.i$$,
  array[false,false,true,true,true,true,true,false,false], 'delivery hours and closing grace in India time');
select is(notification_email_available_at(pg_temp.id('tenant'),pg_temp.ist('22:30',-1)),
  pg_temp.ist('11:00'),'a night email begins its six-hour life at opening');
select ok(not notification_email_can_claim(pg_temp.id('tenant'),pg_temp.ist('21:01'),pg_temp.ist('21:03')),
  'closing grace does not release new quiet-hours email');

insert into ids select 'duty-'||n,pg_temp.task('Duty '||n,'11:00','13:00',true)
from generate_series(1,16) n;
insert into ids values ('evening',pg_temp.task('Close counter','18:00','21:00',true));
select is((select count(*) from notifications where tenant_id=pg_temp.id('tenant')),0::bigint,
  'automatically created duties have no assignment alerts at midnight');
select is(send_task_start_alerts(pg_temp.ist('00:00'),500),0,'no start alert at midnight');
select is(send_task_start_alerts(pg_temp.ist('10:59'),500),0,'no early start alert');
select is(send_task_start_alerts(pg_temp.ist('11:00'),500),1,'one start alert for sixteen duties');
select is((select title from notifications where tenant_id=pg_temp.id('tenant') and event_type='task_started'),
  '16 tasks to do now','start alert reports the open duty count');
select is(send_task_start_alerts(pg_temp.ist('11:01'),500),0,'repeated jobs do not send the start twice');
select is(send_task_start_alerts(pg_temp.ist('18:00'),500),1,'evening duties have their own start');
select is((select title from notifications where source_record_id=pg_temp.id('evening') and event_type='task_started'),
  'Close counter','single duty alert uses its title');

select pg_temp.as_user('manager');
insert into ids values ('assigned',pg_temp.task('Human assignment','11:00','15:00',false));
update notifications set created_at=pg_temp.ist('22:30',-1) where source_record_id=pg_temp.id('assigned');
select ok(exists(select 1 from notifications where source_record_id=pg_temp.id('assigned') and event_type='task_assigned'),
  'a human assignment still enters the inbox at night');
insert into notifications(tenant_id,user_profile_id,event_type,title,message,created_at)
select pg_temp.id('tenant'),pg_temp.id('doer'),'system_alert','Quiet notification','body',pg_temp.ist('23:00',-1)
from generate_series(1,5);


select pg_temp.as_user('doer');
set local role authenticated;
select throws_ok($$select save_notification_policy_v1('{"alerts_from":"10:00"}')$$,'42501',null,
  'staff cannot edit the company hours');
select register_push_device_v1('11111111-1111-4111-8111-111111111111') as phone \gset
select register_push_device_v1('22222222-2222-4222-8222-222222222222') as other_phone \gset
select register_web_push_v1('https://web.push.apple.com/jquiet-keep',repeat('A',87),repeat('B',22));
select register_web_push_v1('https://web.push.apple.com/jquiet-lost',repeat('A',87),repeat('B',22));
select lives_ok(format('select revoke_other_alert_registrations_v1(%L, %L)',
  (:'phone'::jsonb->>'device_id'), 'https://web.push.apple.com/jquiet-keep'), 'staff revoke their other alert registrations');
reset role;
select is((select count(*) from push_devices where user_profile_id=pg_temp.id('doer') and revoked_at is null),1::bigint,
  'only the current Android registration remains');
select is((select count(*) from web_push_subscriptions where user_profile_id=pg_temp.id('doer') and revoked_at is null),1::bigint,
  'only the current web registration remains');
select ok(exists(select 1 from audit_logs where actor_user_id=pg_temp.id('doer') and action='other_alert_registrations_revoked'),
  'other-device alert revocation is audited');

select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',pg_temp.id('doer_auth'),
  'session_id',gen_random_uuid())::text,true) is not null;
set local role authenticated;
select throws_ok($$select register_web_push_v1('https://web.push.apple.com/jquiet-lost',repeat('A',87),repeat('B',22))$$,
  '42501',null,'a revoked session cannot register again with an unexpired access token');
reset role;


update push_devices set delivered_until=pg_temp.ist('21:00',-1) where user_profile_id=pg_temp.id('doer');
update web_push_subscriptions set delivered_until=pg_temp.ist('21:00',-1) where user_profile_id=pg_temp.id('doer');
select throws_ok(format('select pull_push_notifications_at(%L,%L,%L)',:'other_phone'::jsonb->>'device_id',
  :'other_phone'::jsonb->>'secret',pg_temp.ist('10:59')),'28000',null,'revoked Android registration cannot pull');
select is(pull_push_notifications_at((:'phone'::jsonb->>'device_id')::uuid,:'phone'::jsonb->>'secret',pg_temp.ist('10:59')),
  '[]'::jsonb,'Android polling at night is silent');
select is(web_push_claim_at(100,pg_temp.ist('10:59')),'[]'::jsonb,'browser claim at night is silent');
select is((select delivered_until from push_devices where id=(:'phone'::jsonb->>'device_id')::uuid),
  pg_temp.ist('21:00',-1),'night poll does not consume its cursor');
select pull_push_notifications_at((:'phone'::jsonb->>'device_id')::uuid,:'phone'::jsonb->>'secret',pg_temp.ist('11:00')) as android \gset
select web_push_claim_at(100,pg_temp.ist('11:00')) as web \gset
select is(:'android'::jsonb->0->>'title','6 new notifications','Android combines the overnight backlog');
select is(:'web'::jsonb->0->'notifications'->0->>'title','6 new notifications','web push looks back past two hours and combines the backlog');
select is(:'android'::jsonb->0->>'link','/notifications','the summary opens the inbox');
select is(:'android'::jsonb->1->>'title','16 tasks to do now','Android also gets the scheduled start');
select is(:'web'::jsonb->0->'notifications'->1->>'title','16 tasks to do now','web push also gets the scheduled start');
select is(pull_push_notifications_at((:'phone'::jsonb->>'device_id')::uuid,:'phone'::jsonb->>'secret',pg_temp.ist('11:01')),
  '[]'::jsonb,'Android does not repeat the delivery');
select is(web_push_claim_at(100,pg_temp.ist('11:01')),'[]'::jsonb,'web push does not repeat the delivery');

select pg_temp.as_user('manager');
set local role authenticated;
select throws_ok($$select save_notification_policy_v1('{"alerts_from":"22:00","alerts_until":"10:00"}')$$,'22023',null,
  'the admin cannot save a reversed window');
select is((save_notification_policy_v1('{"alerts_from":"10:30","alerts_until":"20:45"}')->>'alerts_from'),'10:30',
  'the admin saves and reads back the company hours');
select is((save_notification_policy_v1('{"alerts_from":"11:00","alerts_until":"21:00"}')->>'task_reminders_enabled'),'false',
  'saving hours leaves the reminder engine off');
reset role;

update notification_policies set task_reminders_enabled=true, reminders_active_from=pg_temp.ist('00:00')
where tenant_id=pg_temp.id('tenant');
select is(detect_task_reminders(pg_temp.ist('11:00'),500)->>'due_today','0','a start replaces the morning summary for the same person');
select is(detect_task_reminders(pg_temp.ist('20:30'),500)->>'due_soon','1','due soon runs 30 minutes before closing');
select is(detect_task_reminders(pg_temp.ist('21:00'),500)->>'overdue','1','only work reaching its deadline gets an overdue alert');
select is(detect_task_reminders(pg_temp.ist('21:00:30'),500)->>'overdue','0','a second run does not repeat overdue');
select is(detect_task_reminders(pg_temp.ist('11:00',1),500)->>'overdue','0','yesterday is not replayed');
select ok(exists(select 1 from notification_rules where tenant_id=pg_temp.id('tenant') and event_type='task_overdue'),
  'new companies have a rule for overdue alerts');
-- Grace handles one last inside-window alert on each channel, and leaves a
-- notification created later available for the next morning.
insert into notifications(tenant_id,user_profile_id,event_type,title,message,created_at)
values
 (pg_temp.id('tenant'),pg_temp.id('doer'),'system_alert','Before close','body',pg_temp.ist('20:59')),
 (pg_temp.id('tenant'),pg_temp.id('doer'),'system_alert','After close','body',pg_temp.ist('21:01'));
select is(pull_push_notifications_at((:'phone'::jsonb->>'device_id')::uuid,:'phone'::jsonb->>'secret',
  pg_temp.ist('21:03'))->-1->>'title','Before close','Android can collect a late poll of an inside-window alert');
select is(web_push_claim_at(100,pg_temp.ist('21:03'))->0->'notifications'->-1->>'title','Before close',
  'web push can collect an inside-window alert in closing grace');
select is(web_push_claim_at(100,pg_temp.ist('21:06')),'[]'::jsonb,'web push is closed after closing grace');
select is(pull_push_notifications_at((:'phone'::jsonb->>'device_id')::uuid,:'phone'::jsonb->>'secret',
  pg_temp.ist('11:00',1))->0->>'title','1 new notification','after-close alert waits until next morning');
select is(web_push_claim_at(100,pg_temp.ist('11:00',1))->0->'notifications'->0->>'title',
  '1 new notification','the same overnight rule applies to web push');

insert into notifications(tenant_id,user_profile_id,event_type,title,message,created_at)
select pg_temp.id('tenant'),pg_temp.id('doer'),'system_alert','Same timestamp','body',pg_temp.ist('12:00',1)
from generate_series(1,7);
select is(jsonb_array_length(web_push_claim_at(100,pg_temp.ist('12:00',1))->0->'notifications'),5,
  'a full web batch may stop in the middle of equal timestamps');
select is(jsonb_array_length(web_push_claim_at(100,pg_temp.ist('12:01',1))->0->'notifications'),2,
  'the next web batch gets the remaining rows sharing the timestamp');

select * from finish();
rollback;
