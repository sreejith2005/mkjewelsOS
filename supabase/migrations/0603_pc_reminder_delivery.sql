-- 0603: A Process Coordinator's reminder reaches the person (owner request 2026-12-23).
--
-- Before: the bell on Home only queued an event. It became a notification when (and only if) the minute job ran,
-- and nothing was emailed. Now, for "reminder":
--   1. Notifications: the person's inbox row is written in the same transaction as the reminder, with the due time.
--      The Android app (0600) shows every new inbox row as a phone alert, so the phone alert follows by itself.
--   2. Home: get_my_pc_reminders_v1() lists the reminders on the person's own open work until the work is done.
--   3. Email: one email with the full details of the work to the person's official email address.
--   4. Phone alerts for iPhone and browsers (web push), next to the Android ones: each new notification, once.
-- 3 and 4 need the internet, so the Edge Function `notification-sender` does them after commit, called every minute
-- by pg_cron only while something is waiting. Its keys are made and kept in Vault; nobody types them.
-- Email needs MAIL_USER and MAIL_PASSWORD as Edge Function secrets (docs/NOTIFICATIONS.md).
--
-- Permissions: no new one. Sending a reminder keeps pc_record_activity_v1's rule (the coordinator of that work, or
-- supervision.manage). Home shows a person only reminders sent to them. Sending status needs notifications.manage;
-- starting the sender also needs the Super Admin role.
--
-- Re-runnable (2026-12-23): the first production run stopped part way, leaving some of the objects below in place
-- ("constraint notification_deliveries_rule_pair already exists"). Each step now skips what is already there and
-- ends in the same state as one clean run.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------------------------
-- 1. Deliveries that come from a direct action have no rule or template.
-- ---------------------------------------------------------------------------------------------
alter table notification_deliveries alter column rule_id drop not null, alter column template_id drop not null;
alter table notification_deliveries drop constraint if exists notification_deliveries_rule_pair;
alter table notification_deliveries add constraint notification_deliveries_rule_pair check ((rule_id is null)=(template_id is null));
create unique index if not exists notification_deliveries_direct on notification_deliveries(event_id,recipient_profile_id,channel) where rule_id is null;
create index if not exists notification_deliveries_email_waiting on notification_deliveries(next_attempt_at)
  where channel='email' and state in ('pending','scheduled','retry_wait','processing');
create index if not exists supervision_activities_doer_reminders on supervision_activities(doer_id,created_at desc) where action='reminder';

-- The official address; the sign-in address when no official one is saved. Never the personal one.
create or replace function notification_email_address(p_profile uuid)
returns text language sql stable security definer set search_path=public as $$
  select x.address from user_profiles u
  cross join lateral (values (1,lower(btrim(u.official_email))),(2,lower(btrim(u.email)))) as x(rank,address)
  where u.id=p_profile and x.address ~ '^[^[:space:]@,;<>"]+@[^[:space:]@,;<>"]+\.[a-z]{2,}$' and x.address !~ '\.(invalid|local|test|example|localhost)$'
  order by x.rank limit 1
$$;

-- Is the reminded work still open and still this person's?
create or replace function pc_reminder_open(p_task_id uuid,p_stage_id uuid,p_doer_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select case when p_task_id is not null then exists(
      select 1 from task_instances t join task_assignees x on x.task_instance_id=t.id
      where t.id=p_task_id and t.deleted_at is null and t.status::text in ('pending','in_progress','overdue')
        and x.user_profile_id=p_doer_id and x.is_active and x.role_at_task='doer' and x.completed_at is null)
    else exists(
      select 1 from fms_instance_stages v join fms_instances fi on fi.id=v.fms_instance_id
      where v.id=p_stage_id and v.status::text in ('pending','in_progress','overdue') and fi.status::text not in ('cancelled','completed')
        and p_doer_id=any(v.assigned_to)) end
$$;

-- One reminder: inbox row now, email queued. Returns the event; the event is already processed, so the minute job
-- never adds a second row.
create or replace function pc_deliver_reminder(p_tenant uuid,p_doer uuid,p_task_id uuid,p_stage_id uuid,p_title text,p_message text,p_link text,p_key text,p_actor uuid,p_email boolean)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_event uuid; v_record uuid:=coalesce(p_task_id,p_stage_id); v_title text:=left(p_title,200); v_message text:=left(p_message,1500);
begin
  if coalesce(current_setting('jewelos.pc_quiet',true),'')='on' then return null; end if;
  insert into notification_events(tenant_id,event_type,source_module,source_record_id,actor_profile_id,payload,idempotency_key,occurred_at,status,processed_at)
  values(p_tenant,'system_alert','tasks',v_record,p_actor,
    jsonb_build_object('alert_title',v_title,'alert_message',v_message,'priority','high','_assigned_user_ids',jsonb_build_array(p_doer),
      '_link_url',p_link,'_direct_inbox',true,'_reminder_kind','pc_reminder','_doer_id',p_doer,'_task_id',p_task_id,'_stage_id',p_stage_id),
    lower(p_key),now(),'processed',now())
  on conflict (tenant_id,idempotency_key) do nothing returning id into v_event;
  if v_event is null then return null; end if;
  insert into notifications(tenant_id,user_profile_id,event_type,title,message,link_url,channel,delivered_status,priority,source_module,source_record_id,delivered_at,event_id)
  select p_tenant,u.id,'system_alert',v_title,v_message,p_link,'in_app','delivered','high','tasks',v_record,now(),v_event
  from user_profiles u where u.id=p_doer and u.tenant_id=p_tenant and u.account_status='active' and u.is_login_enabled
    and u.working_status not in ('inactive','resigned')
  on conflict (event_id,user_profile_id) where event_id is not null do nothing;
  if p_email and notification_email_address(p_doer) is not null then
    insert into notification_deliveries(tenant_id,event_id,recipient_profile_id,channel,priority,resolved_title,resolved_body,resolved_link_url,max_attempts,backoff_minutes)
    values(p_tenant,v_event,p_doer,'email','high',v_title,v_message,p_link,4,2)
    on conflict (event_id,recipient_profile_id,channel) where rule_id is null do nothing;
  end if;
  return v_event;
end $$;

create function pg_temp.patch_0603(sig text,old_text text,new_text text)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body:=replace(pg_get_functiondef(sig::regprocedure),E'\r','');
  -- Already changed by an earlier, interrupted run of this file (production, 2026-12-23): nothing to do.
  if position(old_text in body)=0 and position(new_text in body)>0 then return; end if;
  matches:=(length(body)-length(replace(body,old_text,'')))/length(old_text);
  if matches<>1 then raise exception '0603: unexpected contract in % (% matches)',sig,matches; end if;
  execute replace(body,old_text,new_text);
end $$;

-- Queued email: dropped when the work was finished or given to someone else, and by "Pause all reminders".
select pg_temp.patch_0603('public.notification_delivery_still_relevant(notification_events,uuid,timestamptz)',
$o$  if v_kind='due_today' then$o$,
$n$  if v_kind='pc_reminder' then
    return pc_reminder_open((p_event.payload->>'_task_id')::uuid,(p_event.payload->>'_stage_id')::uuid,p_recipient);
  end if;
  if v_kind='due_today' then$n$);

-- The bell. Same rules, audit and activity row as before; the message now says when the work is due.
select pg_temp.patch_0603('public.pc_record_activity_v1(uuid,uuid,uuid,text,text,timestamptz)',
$o$      v_event:=pc_notify(w.tenant_id,array[v_doer],
        case when p_action='reminder' then$o$,
$n$      v_event:=pc_deliver_reminder(w.tenant_id,v_doer,p_task_id,p_stage_id,
        case when p_action='reminder' then$n$);
select pg_temp.patch_0603('public.pc_record_activity_v1(uuid,uuid,uuid,text,text,timestamptz)',
$o$        coalesce(v_remark,case when p_action='reminder' then 'Please complete this work.' else 'Please add a progress update on this work.' end),
        v_link,v_key,'pc:'||p_action||':'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);$o$,
$n$        pc_reminder_due_text(p_task_id,p_stage_id)||coalesce(v_remark,case when p_action='reminder' then 'Please complete this work.' else 'Please add a progress update on this work.' end),
        v_link,'pc:'||p_action||':'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id,p_action='reminder');$n$);

create or replace function pc_work_due(p_task_id uuid,p_stage_id uuid)
returns timestamptz language sql stable security definer set search_path=public as $$
  select case when p_task_id is not null then (select coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) from task_instances t where t.id=p_task_id)
    else (select v.planned_datetime from fms_instance_stages v where v.id=p_stage_id) end
$$;
create or replace function pc_reminder_due_text(p_task_id uuid,p_stage_id uuid)
returns text language sql stable security definer set search_path=public as $$
  select coalesce((select case when d<now() then 'Overdue: was due ' else 'Due ' end||to_char(d at time zone 'Asia/Kolkata','DD Mon YYYY, HH12:MI AM')||'. '
    from pc_work_due(p_task_id,p_stage_id) d where d is not null),'')
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Home: reminders sent to me on work that is still open, newest per work item.
-- ---------------------------------------------------------------------------------------------
create or replace function get_my_pc_reminders_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles;
begin
  a:=current_profile();
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in to see your reminders' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'task_id',r.task_instance_id,'stage_id',r.fms_instance_stage_id,
      'title',case when r.task_instance_id is not null then (select t.title from task_instances t where t.id=r.task_instance_id)
        else (select concat(ff.name,' · ',st.name) from fms_instance_stages v join fms_stages st on st.id=v.fms_stage_id
          join fms_instances fi on fi.id=v.fms_instance_id join fms_flows ff on ff.id=fi.fms_flow_id where v.id=r.fms_instance_stage_id) end,
      'due_at',pc_work_due(r.task_instance_id,r.fms_instance_stage_id),'from_name',r.from_name,'remark',r.remark,'sent_at',r.created_at,
      'link',case when r.task_instance_id is not null then '/tasks?task_id='||r.task_instance_id
        else '/tasks/fms?instance='||(select v.fms_instance_id from fms_instance_stages v where v.id=r.fms_instance_stage_id)||'&stage='||r.fms_instance_stage_id end)
      order by r.created_at desc)
    from (select * from (
        select distinct on (coalesce(s.task_instance_id,s.fms_instance_stage_id)) s.*,u.employee_name as from_name
        from supervision_activities s left join user_profiles u on u.id=s.actor_id
        where s.doer_id=a.id and s.tenant_id=a.tenant_id and s.action='reminder' and s.created_at>now()-interval '90 days'
          and pc_reminder_open(s.task_instance_id,s.fms_instance_stage_id,a.id)
        order by coalesce(s.task_instance_id,s.fms_instance_stage_id),s.created_at desc) latest
      where module_accessible(case when latest.task_instance_id is not null then 'checklist_tasks' else 'fms_tasks' end,false)
      order by latest.created_at desc limit 20) r),'[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Web push subscriptions (iPhone Home Screen app, desktop and phone browsers)
-- ---------------------------------------------------------------------------------------------
create table if not exists web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_profile_id uuid not null references user_profiles(id) on delete cascade,
  -- Only the browsers' own push services: the server posts to this address.
  endpoint text not null check (length(endpoint)<=1000 and endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now(),
  delivered_until timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index if not exists web_push_one_active on web_push_subscriptions(endpoint) where revoked_at is null;
create index if not exists web_push_profile on web_push_subscriptions(user_profile_id) where revoked_at is null;
alter table web_push_subscriptions enable row level security;
revoke all on table web_push_subscriptions from public,anon,authenticated;

create table if not exists notification_sender_config (
  singleton boolean primary key default true check (singleton),
  vapid_public text,
  function_url text,
  scheduled_at timestamptz,
  email_ready_at timestamptz,
  last_run_at timestamptz,
  last_error text,
  last_error_at timestamptz
);
insert into notification_sender_config default values on conflict (singleton) do nothing;
alter table notification_sender_config enable row level security;
revoke all on table notification_sender_config from public,anon,authenticated;

create or replace function get_web_push_key_v1()
returns text language plpgsql stable security definer set search_path=public as $$
begin
  if not current_profile_is_active() then raise exception 'Sign in to turn on phone alerts' using errcode='42501'; end if;
  return (select vapid_public from notification_sender_config where scheduled_at is not null);
end $$;

create or replace function register_web_push_v1(p_endpoint text,p_p256dh text,p_auth text)
returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles; v_id uuid;
begin
  a:=current_profile();
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in to turn on phone alerts' using errcode='42501'; end if;
  -- Same browser, same person: keep it (and what was already delivered).
  update web_push_subscriptions set p256dh=p_p256dh,auth=p_auth where endpoint=p_endpoint and user_profile_id=a.id and revoked_at is null returning id into v_id;
  if v_id is not null then return; end if;
  -- One browser = one person.
  update web_push_subscriptions set revoked_at=now() where endpoint=p_endpoint and revoked_at is null;
  begin
    insert into web_push_subscriptions(tenant_id,user_profile_id,endpoint,p256dh,auth) values(a.tenant_id,a.id,p_endpoint,p_p256dh,p_auth) returning id into v_id;
  exception when check_violation or not_null_violation then raise exception 'This browser is not supported' using errcode='22023';
  end;
  -- At most ten browsers per person; the oldest stop.
  update web_push_subscriptions set revoked_at=now() where id in (
    select id from web_push_subscriptions where user_profile_id=a.id and revoked_at is null order by created_at desc,id offset 10);
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'push_device_registered','notifications',v_id,jsonb_build_object('platform','web'));
end $$;

create or replace function unregister_web_push_v1(p_endpoint text)
returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles; v_count integer;
begin
  a:=current_profile();
  if a.id is null then raise exception 'Sign in first' using errcode='42501'; end if;
  update web_push_subscriptions set revoked_at=now() where endpoint=p_endpoint and user_profile_id=a.id and revoked_at is null;
  get diagnostics v_count=row_count;
  if v_count>0 then
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(a.tenant_id,a.id,'push_device_unregistered','notifications',a.id,jsonb_build_object('devices',v_count,'platform','web'));
  end if;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. The sender (Edge Function notification-sender, service role only)
-- ---------------------------------------------------------------------------------------------
create or replace function notification_sender_secret(p_name text)
returns text language plpgsql stable security definer set search_path='' as $$
declare v text;
begin
  if to_regclass('vault.decrypted_secrets') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name=$1' into v using p_name;
  return v;
end $$;

create or replace function notification_sender_authorized(p_secret text)
returns boolean language sql stable security definer set search_path=public,extensions as $$
  select coalesce(length(p_secret)=64 and digest(p_secret,'sha256')=digest(notification_sender_secret('notification_sender_cron_secret'),'sha256'),false)
$$;

create or replace function notification_sender_vapid()
returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('public',vapid_public,'private',notification_sender_secret('notification_sender_vapid_private')) from notification_sender_config
$$;

-- What the minute job checks, so the Edge Function is only called when something is waiting.
create or replace function notification_sender_has_work()
returns boolean language sql stable security definer set search_path=public as $$
  select (exists(select 1 from notification_sender_config where email_ready_at is not null)
      and exists(select 1 from notification_deliveries d where d.channel='email' and d.attempt_count<d.max_attempts
        and ((d.state in ('pending','scheduled','retry_wait') and d.next_attempt_at<=now()) or (d.state='processing' and d.lease_expires_at<now()))))
    or exists(select 1 from web_push_subscriptions s where s.revoked_at is null and exists(select 1 from notifications n
        where n.user_profile_id=s.user_profile_id and n.tenant_id=s.tenant_id and not n.is_read
          and n.created_at>greatest(s.delivered_until,now()-interval '2 hours')))
$$;

-- Super Admin pressed "Start" (or "Send me a test"): who asked, checked with their own session.
create or replace function notification_sender_setup_actor_v1()
returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin();
begin
  if a.user_role<>'super_admin' then raise exception 'Only a Super Admin can start phone and email sending' using errcode='42501'; end if;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'notification_sender_started','notifications',a.tenant_id,'{}'::jsonb);
  return jsonb_build_object('name',a.employee_name,'email',notification_email_address(a.id));
end $$;

create or replace function notification_sender_setup(p_function_url text,p_vapid_public text,p_vapid_private text,p_email_ready boolean)
returns jsonb language plpgsql volatile security definer set search_path=public,extensions as $$
declare v_cron name; v_command text;
begin
  if p_function_url is null or p_function_url !~ '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/notification-sender$' then
    raise exception 'Sender address is invalid' using errcode='22023'; end if;
  if to_regclass('vault.secrets') is null then raise exception 'Vault is not available' using errcode='23514'; end if;
  select n.nspname into v_cron from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.oid=to_regclass('cron.job');
  if v_cron is null then raise exception 'pg_cron is not installed' using errcode='23514'; end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then raise exception 'pg_net is not installed' using errcode='23514'; end if;
  perform 1 from notification_sender_config for update;
  -- The browser key pair is made once: changing it would silently stop every registered browser.
  if notification_sender_secret('notification_sender_vapid_private') is null then
    if p_vapid_public !~ '^[A-Za-z0-9_-]{87}$' or p_vapid_private !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'Browser alert keys are invalid' using errcode='22023'; end if;
    execute 'select vault.create_secret($1,$2,$3)' using p_vapid_private,'notification_sender_vapid_private','JewelOS browser alerts signing key';
    update notification_sender_config set vapid_public=p_vapid_public;
  end if;
  if notification_sender_secret('notification_sender_cron_secret') is null then
    execute 'select vault.create_secret($1,$2,$3)' using encode(gen_random_bytes(32),'hex'),'notification_sender_cron_secret','JewelOS notification sender job';
  end if;
  v_command:=format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', '
    ||'''x-cron-secret'', (select decrypted_secret from vault.decrypted_secrets where name = ''notification_sender_cron_secret'')), '
    ||'body := ''{}''::jsonb, timeout_milliseconds := 55000) where public.notification_sender_has_work();',p_function_url);
  execute format('select %I.schedule($1,$2,$3)',v_cron) using 'notification-sender','* * * * *',v_command;
  update notification_sender_config set function_url=p_function_url,scheduled_at=coalesce(scheduled_at,now()),
    email_ready_at=case when p_email_ready then coalesce(email_ready_at,now()) end,last_error=case when p_email_ready then null else last_error end;
  return jsonb_build_object('scheduled',true,'email_ready',p_email_ready);
end $$;

create or replace function notification_sender_report(p_error text default null)
returns void language sql volatile security definer set search_path=public as $$
  update notification_sender_config set last_run_at=now(),last_error=left(p_error,200),last_error_at=case when p_error is null then last_error_at else now() end
$$;

-- New notifications per browser, each once. Marked before sending: a lost answer never repeats an alert.
create or replace function web_push_claim(p_limit integer default 200)
returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare s record; v_rows jsonb; v_until timestamptz; v_out jsonb:='[]'::jsonb;
begin
  if p_limit not between 1 and 500 then raise exception 'Batch size is invalid' using errcode='22023'; end if;
  for s in select w.* from web_push_subscriptions w join user_profiles u on u.id=w.user_profile_id and u.tenant_id=w.tenant_id
      where w.revoked_at is null and u.removed_at is null and u.account_status='active' and u.is_login_enabled and u.working_status not in ('inactive','resigned')
        and exists(select 1 from notifications n where n.user_profile_id=w.user_profile_id and n.tenant_id=w.tenant_id and not n.is_read
          and n.created_at>greatest(w.delivered_until,now()-interval '2 hours'))
      order by w.delivered_until limit p_limit for update of w skip locked
  loop
    select jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'message',left(n.message,400),'link',n.link_url) order by n.created_at),max(n.created_at) into v_rows,v_until
    from (select * from notifications n where n.user_profile_id=s.user_profile_id and n.tenant_id=s.tenant_id and not n.is_read
      and n.created_at>greatest(s.delivered_until,now()-interval '2 hours') order by n.created_at limit 5) n;
    update web_push_subscriptions set delivered_until=v_until where id=s.id;
    v_out:=v_out||jsonb_build_object('id',s.id,'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth,'notifications',v_rows);
  end loop;
  return v_out;
end $$;

create or replace function web_push_gone(p_id uuid)
returns void language sql volatile security definer set search_path=public as $$
  update web_push_subscriptions set revoked_at=now() where id=p_id and revoked_at is null
$$;

-- A mobile number inside free text leaves the app only in its masked form.
create or replace function notification_mask_text(p_text text)
returns text language sql immutable set search_path=public as $$
  select regexp_replace(p_text,'(^|[^0-9])(?:\+?91[ -]?|0)?[6-9][0-9]{4}[ -]?[0-9]([0-9]{4})(?![0-9])','\1••••••\2','g')
$$;

-- Everything the email says, read when it is sent. Null: no longer wanted (work done, moved, paused or too old).
create or replace function notification_email_payload(p_delivery_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare d notification_deliveries; e notification_events; s record; t task_instances; v_task uuid; v_stage uuid; v jsonb; v_to text; tz constant text:='Asia/Kolkata';
begin
  select * into d from notification_deliveries where id=p_delivery_id and channel='email';
  select * into e from notification_events where id=d.event_id;
  if d.id is null or e.payload->>'_reminder_kind' is distinct from 'pc_reminder' or e.occurred_at<now()-interval '6 hours'
    or not notification_delivery_still_relevant(e,d.recipient_profile_id) then return null; end if;
  v_to:=notification_email_address(d.recipient_profile_id);
  if v_to is null then return null; end if;
  v_task:=(e.payload->>'_task_id')::uuid; v_stage:=(e.payload->>'_stage_id')::uuid;
  select x.remark,u.employee_name into s from supervision_activities x left join user_profiles u on u.id=x.actor_id where x.notification_event_id=e.id limit 1;
  v:=jsonb_build_object('to',v_to,'recipient',(select employee_name from user_profiles where id=d.recipient_profile_id),'coordinator',s.employee_name,
    'remark',notification_mask_text(s.remark),'link',d.resolved_link_url,'due_at',pc_work_due(v_task,v_stage),'sent_at',e.occurred_at);
  if v_task is not null then
    select * into t from task_instances where id=v_task;
    return v||jsonb_build_object('kind',case t.task_type::text when 'delegation' then 'Delegated task' when 'checklist' then 'Checklist task' else 'Task' end,
      'title',notification_mask_text(t.title),'description',notification_mask_text(t.description),'priority',t.priority,'status',t.status,
      'assigned_by',(select employee_name from user_profiles where id=t.created_by),
      'assigned_to',(select string_agg(u.employee_name,', ' order by u.employee_name) from task_assignees x join user_profiles u on u.id=x.user_profile_id
        where x.task_instance_id=t.id and x.is_active and x.role_at_task='doer'),
      'department',(select name from departments where id=t.department_id),'branch',(select name from branches where id=t.branch_id),
      'category',(select label from dropdown_masters where id=t.category_id),
      'assigned_at',t.created_at,'original_due_at',case when t.revised_datetime is not null then coalesce(t.due_datetime,t.planned_datetime) end,
      'needs',to_jsonb(array_remove(array[case when t.requires_form then 'a form' end,case when t.requires_upload then 'an upload' end,case when t.requires_remark then 'a remark' end],null)),
      'attachments',(select count(*) from task_attachments where task_instance_id=t.id),
      'checklist',coalesce((select jsonb_agg(jsonb_build_object('text',notification_mask_text(c.item_text),'done',coalesce(c.is_completed,false)) order by c.sort_order)
        from (select * from task_checklists where task_instance_id=t.id order by sort_order limit 40) c),'[]'::jsonb));
  end if;
  return v||(select jsonb_build_object('kind','FMS step','title',notification_mask_text(concat(ff.name,' · ',st.name)),'description',notification_mask_text(ff.description),
      'workflow',ff.name,'step',st.name,'reference',fi.reference_number,'work_item',notification_mask_text(fi.title),'priority',fi.priority,'status',x.status,
      'assigned_by',(select employee_name from user_profiles where id=fi.started_by),
      'assigned_to',(select string_agg(u.employee_name,', ' order by u.employee_name) from user_profiles u where u.id=any(x.assigned_to)),
      'department',(select name from departments where id=fi.department_id),'branch',(select name from branches where id=fi.branch_id),
      'assigned_at',x.activated_at,'needs','[]'::jsonb,'attachments',0,'checklist','[]'::jsonb)
    from fms_instance_stages x join fms_instances fi on fi.id=x.fms_instance_id join fms_stages st on st.id=x.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id
    where x.id=v_stage);
end $$;

-- Notifications > Reminders: is it running, and do people have what they need?
create or replace function get_notification_sender_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); c notification_sender_config;
begin
  select * into c from notification_sender_config;
  return jsonb_build_object('started',c.scheduled_at is not null,'email_ready',c.email_ready_at is not null,'last_run_at',c.last_run_at,'last_error',c.last_error,
    'can_start',a.user_role='super_admin',
    'emails_sent',(select count(*) from notification_deliveries where tenant_id=a.tenant_id and channel='email' and state='delivered' and created_at>now()-interval '7 days'),
    'emails_waiting',(select count(*) from notification_deliveries where tenant_id=a.tenant_id and channel='email' and state in ('pending','scheduled','retry_wait','processing')),
    'emails_failed',(select count(*) from notification_deliveries where tenant_id=a.tenant_id and channel='email' and state='failed_terminal'
      and error_category is distinct from 'no_longer_actionable' and created_at>now()-interval '7 days'),
    'people',(select count(*) from user_profiles u where u.tenant_id=a.tenant_id and u.account_status='active' and u.is_login_enabled and u.working_status not in ('inactive','resigned')),
    'people_with_phone',(select count(*) from user_profiles u where u.tenant_id=a.tenant_id and u.account_status='active' and u.is_login_enabled and u.working_status not in ('inactive','resigned')
      and (exists(select 1 from push_devices p where p.user_profile_id=u.id and p.revoked_at is null) or exists(select 1 from web_push_subscriptions w where w.user_profile_id=u.id and w.revoked_at is null))),
    'without_email',coalesce((select jsonb_agg(x.employee_name order by x.employee_name) from (select u.employee_name from user_profiles u where u.tenant_id=a.tenant_id and u.account_status='active'
      and u.is_login_enabled and u.working_status not in ('inactive','resigned') and notification_email_address(u.id) is null order by u.employee_name limit 50) x),'[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function notification_email_address(uuid),pc_reminder_open(uuid,uuid,uuid),
  pc_deliver_reminder(uuid,uuid,uuid,uuid,text,text,text,text,uuid,boolean),pc_work_due(uuid,uuid),pc_reminder_due_text(uuid,uuid),
  get_my_pc_reminders_v1(),get_web_push_key_v1(),register_web_push_v1(text,text,text),unregister_web_push_v1(text),
  notification_sender_secret(text),notification_sender_authorized(text),notification_sender_vapid(),notification_sender_has_work(),
  notification_sender_setup_actor_v1(),notification_sender_setup(text,text,text,boolean),notification_sender_report(text),
  web_push_claim(integer),web_push_gone(uuid),notification_mask_text(text),notification_email_payload(uuid),get_notification_sender_v1()
from public,anon,authenticated,service_role;
grant execute on function get_my_pc_reminders_v1(),get_web_push_key_v1(),register_web_push_v1(text,text,text),unregister_web_push_v1(text),
  notification_sender_setup_actor_v1(),get_notification_sender_v1() to authenticated;
grant execute on function notification_sender_authorized(text),notification_sender_vapid(),notification_sender_setup(text,text,text,boolean),
  notification_sender_report(text),web_push_claim(integer),web_push_gone(uuid),notification_email_payload(uuid) to service_role;

notify pgrst,'reload schema';
