-- Company delivery hours. Inbox writes continue independently of delivery.
set search_path = public, extensions;

alter table notification_policies
  add column alerts_from time not null default time '11:00',
  add column alerts_until time not null default time '21:00',
  add constraint notification_alert_hours_order check (alerts_from < alerts_until and alerts_until < time '24:00');
alter table notification_policies alter column due_today_local_time set default time '11:00';
update notification_policies set due_today_local_time = time '11:00'
where due_today_local_time = time '09:00';

alter table notification_reminder_occurrences drop constraint notification_reminder_occurrences_kind_check;
alter table notification_reminder_occurrences add constraint notification_reminder_occurrences_kind_check
  check (kind in ('task_start','due_today','due_soon','overdue','escalation_coordinator','escalation_creator'));

create index idx_notification_task_start_recipient on notification_reminder_occurrences(recipient_profile_id,created_at) where kind='task_start';

-- Include the row ID so that a batch ending midway through a transaction's
-- notifications (all with the same created_at) does not lose the rest.
alter table push_devices add column delivered_notification_id uuid;
alter table web_push_subscriptions add column delivered_notification_id uuid;

create function public.notification_alert_window(p_tenant uuid, p_now timestamptz)
returns table(opens_at timestamptz, closes_at timestamptz, previous_closes_at timestamptz,
  next_opens_at timestamptz, is_open boolean, can_send boolean)
language sql stable set search_path = public as $$
  with hours as (
    select (p_now at time zone 'Asia/Kolkata')::date as local_day,
      coalesce(p.alerts_from, time '11:00') as starts,
      coalesce(p.alerts_until, time '21:00') as ends
    from (values (1)) x(n) left join notification_policies p on p.tenant_id = p_tenant
  ), bounds as (
    select (local_day + starts) at time zone 'Asia/Kolkata' as opens,
      (local_day + ends) at time zone 'Asia/Kolkata' as closes,
      (local_day - 1 + ends) at time zone 'Asia/Kolkata' as previous_close,
      (local_day + 1 + starts) at time zone 'Asia/Kolkata' as tomorrow_open,
      (local_day - 1 + starts) at time zone 'Asia/Kolkata' as previous_open
    from hours
  )
  select opens, closes, previous_close, tomorrow_open,
    p_now between opens and closes, p_now between opens and closes + interval '5 minutes'
  from bounds
  where p_now >= opens or p_now > previous_close + interval '5 minutes'
  union all
  select previous_open, previous_close, previous_close - interval '1 day', opens, false, true
  from bounds
  where p_now < opens and p_now <= previous_close + interval '5 minutes'
$$;

-- Only a notification created in the window may be picked up during the grace period;
-- quiet-hours notifications wait for the next opening. Email age starts at that opening.
create function public.notification_email_available_at(p_tenant uuid, p_created timestamptz)
returns timestamptz language sql stable set search_path = public as $$
  select case when w.is_open then p_created
    when p_created < w.opens_at then w.opens_at else w.next_opens_at end
  from notification_alert_window(p_tenant, p_created) w
$$;

create function public.notification_push_candidates(
  p_tenant uuid, p_user uuid, p_cursor timestamptz, p_cursor_id uuid, p_now timestamptz, p_web boolean
)
returns setof public.notifications language sql stable set search_path = public as $$
  select n.* from notification_alert_window(p_tenant, p_now) w
  join notifications n on
    n.tenant_id = p_tenant and n.user_profile_id = p_user and not n.is_read
    and n.created_at >= p_cursor
    and (n.created_at > p_cursor or n.id > p_cursor_id)
    and n.created_at <= p_now
    and (
      n.created_at <= w.closes_at or (
        n.event_type = 'task_overdue' and exists (
          select 1 from notification_events e
          where e.id = n.event_id and e.occurred_at = w.closes_at
        )
      )
    )
    and (w.is_open or n.created_at >= w.opens_at)
    and (not p_web or n.created_at > w.previous_closes_at)
    and (
      n.created_at >= w.opens_at or
      n.event_type not in ('task_started','task_due_today','task_due_soon','task_overdue','task_overdue_escalation')
    )
  where w.can_send
$$;

create function public.notification_push_batch(
  p_tenant uuid, p_user uuid, p_cursor timestamptz, p_cursor_id uuid, p_now timestamptz,
  p_web boolean, p_limit integer
)
returns table(items jsonb, delivered_at timestamptz, delivered_id uuid)
language sql stable set search_path = public as $$
  with candidates as (
    select n.id, n.title, n.message, n.link_url, n.created_at, n.created_at < w.opens_at as waiting
    from notification_alert_window(p_tenant, p_now) w,
      notification_push_candidates(p_tenant, p_user, p_cursor, p_cursor_id, p_now, p_web) n
  ), backlog as (
    select count(*) as n from candidates where waiting
  ), last_waiting as (
    select id, created_at from candidates where waiting order by created_at desc, id desc limit 1
  ), direct as (
    select id, title, message, link_url, created_at from candidates
    where not waiting order by created_at, id limit p_limit - (select case when n > 0 then 1 else 0 end from backlog)
  ), outgoing as (
    select id, n || case when n = 1 then ' new notification' else ' new notifications' end as title,
      'Open Notifications to see what came in.' as message, '/notifications' as link_url, created_at
    from last_waiting cross join backlog
    union all select * from direct
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title,
    'message', case when p_web then left(message, 400) else message end,
    'link', link_url, 'created_at', created_at) order by created_at, id), '[]'::jsonb),
    max(created_at), (select id from outgoing order by created_at desc, id desc limit 1)
  from outgoing
$$;

create function public.pull_push_notifications_at(p_device_id uuid, p_secret text, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  d push_devices;
  batch record;
begin
  if p_device_id is null or p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then
    raise exception 'Phone is not recognised' using errcode = '28000';
  end if;
  select * into d from push_devices where id = p_device_id and revoked_at is null for update;
  if d.id is null or d.secret_hash <> digest(p_secret, 'sha256') or not exists (
    select 1 from user_profiles u where u.id = d.user_profile_id and u.tenant_id = d.tenant_id
      and u.removed_at is null and u.account_status = 'active' and u.is_login_enabled and u.working_status = 'active'
  ) then
    raise exception 'Phone is not recognised' using errcode = '28000';
  end if;
  if d.last_pulled_at > p_now - interval '20 seconds' then return '[]'::jsonb; end if;
  if not (select can_send from notification_alert_window(d.tenant_id, p_now)) then return '[]'::jsonb; end if;

  select * into batch from notification_push_batch(d.tenant_id, d.user_profile_id,
    coalesce(d.delivered_until, d.created_at), d.delivered_notification_id, p_now, false, 20);
  update push_devices set last_pulled_at = p_now,
    delivered_until = coalesce(batch.delivered_at, delivered_until),
    delivered_notification_id = coalesce(batch.delivered_id, delivered_notification_id)
  where id = d.id;
  return batch.items;
end
$$;

create or replace function public.pull_push_notifications_v1(p_device_id uuid, p_secret text)
returns jsonb language sql security definer set search_path = public as $$
  select pull_push_notifications_at(p_device_id, p_secret, now())
$$;

create function public.web_push_claim_at(p_limit integer, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s record;
  batch record;
  v_out jsonb := '[]'::jsonb;
begin
  if p_limit not between 1 and 500 then raise exception 'Batch size is invalid' using errcode = '22023'; end if;
  for s in
    select w.* from web_push_subscriptions w join user_profiles u on u.id = w.user_profile_id and u.tenant_id = w.tenant_id
    where w.revoked_at is null and u.removed_at is null and u.account_status = 'active'
      and u.is_login_enabled and u.working_status not in ('inactive','resigned')
      and exists (select 1 from notification_push_candidates(w.tenant_id, w.user_profile_id,
        w.delivered_until, w.delivered_notification_id, p_now, true))
    order by w.delivered_until limit p_limit for update of w skip locked
  loop
    select * into batch from notification_push_batch(s.tenant_id, s.user_profile_id,
      s.delivered_until, s.delivered_notification_id, p_now, true, 5);
    if batch.delivered_id is null then continue; end if;
    update web_push_subscriptions set delivered_until = batch.delivered_at,
      delivered_notification_id = batch.delivered_id where id = s.id;
    v_out := v_out || jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh,
      'auth', s.auth, 'notifications', batch.items);
  end loop;
  return v_out;
end
$$;

create or replace function public.web_push_claim(p_limit integer default 200)
returns jsonb language sql volatile security definer set search_path = public as $$
  select web_push_claim_at(p_limit, now())
$$;

revoke all on function public.notification_alert_window(uuid,timestamptz),
  public.notification_email_available_at(uuid,timestamptz),
  public.notification_push_candidates(uuid,uuid,timestamptz,uuid,timestamptz,boolean),
  public.notification_push_batch(uuid,uuid,timestamptz,uuid,timestamptz,boolean,integer),
  public.pull_push_notifications_at(uuid,text,timestamptz),
  public.web_push_claim_at(integer,timestamptz)
from public, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION public.notification_policy_json(p notification_policies)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('task_reminders_enabled',coalesce(p.task_reminders_enabled,false),'reminders_active_from',p.reminders_active_from,
    'alerts_from',to_char(coalesce(p.alerts_from,time '11:00'),'HH24:MI'),
    'alerts_until',to_char(coalesce(p.alerts_until,time '21:00'),'HH24:MI'),
    'due_today_enabled',coalesce(p.due_today_enabled,true),'due_today_local_time',to_char(coalesce(p.due_today_local_time,time '11:00'),'HH24:MI'),
    'due_soon_enabled',coalesce(p.due_soon_enabled,true),'due_soon_minutes',coalesce(p.due_soon_minutes,30),
    'overdue_enabled',coalesce(p.overdue_enabled,true),'overdue_catch_up_hours',coalesce(p.overdue_catch_up_hours,24),
    'escalations_enabled',coalesce(p.escalations_enabled,false),'escalate_to_coordinator_minutes',coalesce(p.escalate_to_coordinator_minutes,30),
    'escalate_to_creator_minutes',coalesce(p.escalate_to_creator_minutes,120),'native_push_enabled',coalesce(p.native_push_enabled,false),
    'browser_push_enabled',coalesce(p.browser_push_enabled,false),'delivery_paused',coalesce(p.delivery_paused,false),'updated_at',p.updated_at)
$function$;

CREATE OR REPLACE FUNCTION public.save_notification_policy_v1(p_policy jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a user_profiles:=assert_notification_admin(); v_old notification_policies; v_new notification_policies; v_enabled boolean; v_from timestamptz;
begin
  perform public.assert_feature_enabled('notifications.reminders');
  if jsonb_typeof(p_policy)<>'object' then raise exception 'Notification policy is invalid' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_policy) k where k not in ('task_reminders_enabled','due_today_enabled','due_today_local_time',
      'due_soon_enabled','due_soon_minutes','overdue_enabled','overdue_catch_up_hours','escalations_enabled','escalate_to_coordinator_minutes',
      'escalate_to_creator_minutes','delivery_paused','alerts_from','alerts_until')) then
    raise exception 'Notification policy has an unknown setting' using errcode='22023';
  end if;
  select * into v_old from notification_policies where tenant_id=a.tenant_id for update;
  v_enabled:=coalesce((p_policy->>'task_reminders_enabled')::boolean,v_old.task_reminders_enabled,false);
  -- Switching reminders on sets the activation moment: earlier deadlines are never replayed.
  v_from:=case when v_enabled and not coalesce(v_old.task_reminders_enabled,false) then now() else v_old.reminders_active_from end;
  begin
    insert into notification_policies as np(tenant_id,task_reminders_enabled,reminders_active_from,due_today_enabled,due_today_local_time,due_soon_enabled,due_soon_minutes,
      overdue_enabled,overdue_catch_up_hours,escalations_enabled,escalate_to_coordinator_minutes,escalate_to_creator_minutes,delivery_paused,updated_by,updated_at,alerts_from,alerts_until)
    values(a.tenant_id,v_enabled,v_from,
      coalesce((p_policy->>'due_today_enabled')::boolean,v_old.due_today_enabled,true),
      coalesce((p_policy->>'due_today_local_time')::time,v_old.due_today_local_time,time '11:00'),
      coalesce((p_policy->>'due_soon_enabled')::boolean,v_old.due_soon_enabled,true),
      coalesce((p_policy->>'due_soon_minutes')::integer,v_old.due_soon_minutes,30),
      coalesce((p_policy->>'overdue_enabled')::boolean,v_old.overdue_enabled,true),
      coalesce((p_policy->>'overdue_catch_up_hours')::integer,v_old.overdue_catch_up_hours,24),
      coalesce((p_policy->>'escalations_enabled')::boolean,v_old.escalations_enabled,false),
      coalesce((p_policy->>'escalate_to_coordinator_minutes')::integer,v_old.escalate_to_coordinator_minutes,30),
      coalesce((p_policy->>'escalate_to_creator_minutes')::integer,v_old.escalate_to_creator_minutes,120),
      coalesce((p_policy->>'delivery_paused')::boolean,v_old.delivery_paused,false),a.id,now(),
      coalesce((p_policy->>'alerts_from')::time,v_old.alerts_from,time '11:00'),
      coalesce((p_policy->>'alerts_until')::time,v_old.alerts_until,time '21:00'))
    on conflict (tenant_id) do update set task_reminders_enabled=excluded.task_reminders_enabled,reminders_active_from=excluded.reminders_active_from,
      due_today_enabled=excluded.due_today_enabled,due_today_local_time=excluded.due_today_local_time,due_soon_enabled=excluded.due_soon_enabled,
      due_soon_minutes=excluded.due_soon_minutes,overdue_enabled=excluded.overdue_enabled,overdue_catch_up_hours=excluded.overdue_catch_up_hours,
      escalations_enabled=excluded.escalations_enabled,escalate_to_coordinator_minutes=excluded.escalate_to_coordinator_minutes,
      escalate_to_creator_minutes=excluded.escalate_to_creator_minutes,delivery_paused=excluded.delivery_paused,updated_by=excluded.updated_by,updated_at=excluded.updated_at,alerts_from=excluded.alerts_from,alerts_until=excluded.alerts_until
    returning * into v_new;
  exception when invalid_text_representation or check_violation or datetime_field_overflow or invalid_datetime_format then
    raise exception 'Notification policy value is out of range' using errcode='22023';
  end;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'notification_policy_updated','notification_policies',a.tenant_id,notification_policy_json(v_old),notification_policy_json(v_new));
  return notification_policy_json(v_new);
end $function$;

CREATE OR REPLACE FUNCTION public.emit_task_notification_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_task task_instances; v_event_type text; v_resolution record; v_persisted_active boolean;
  v_task_date date; v_today date:=(now() at time zone 'Asia/Kolkata')::date; v_due timestamptz; v_minutes integer;
  v_title text; v_key text; v_event uuid;
begin
  if current_setting('jewelos.bulk_task_reassignment', true) = 'on' then return new; end if;
  if tg_op='UPDATE' and old.is_active then return new; end if;
  select * into v_task from task_instances where id=new.task_instance_id;
  if v_task.id is null or v_task.deleted_at is not null then return new; end if;
  -- Automated recurring task creation has no signed-in actor. Human
  -- assignments, including manual runs and reassignments, keep their alert.
  if auth.uid() is null and v_task.task_type in ('checklist','delegation') and v_task.task_template_id is not null
    and not v_task.on_demand and v_task.source = 'checklist' then return new; end if;
  if v_task.on_demand and v_task.created_by=new.user_profile_id then return new; end if;
  v_task_date:=(coalesce(v_task.revised_datetime,v_task.planned_datetime) at time zone 'Asia/Kolkata')::date;
  if new.is_original and v_task.status='pending' and v_task_date between v_today and v_today+1 then
    select * into v_resolution from resolve_task_coverage(new.user_profile_id,v_task_date);
    if v_resolution.resolution<>'original' then return new; end if;
  end if;
  -- Coverage runs first and may have replaced this assignee with a buddy.
  select is_active into v_persisted_active from task_assignees where id=new.id;
  if not coalesce(v_persisted_active,false) then return new; end if;
  v_event_type:=case when new.is_original then 'task_assigned' else 'task_delegated' end;
  v_due:=coalesce(v_task.revised_datetime,v_task.due_datetime,v_task.planned_datetime);
  v_minutes:=case when v_due is null then null else ceil(extract(epoch from v_due-now())/60)::integer end;
  v_title:=case
    when v_task.status in ('pending','in_progress','overdue') and v_minutes is not null and v_minutes<=0 then 'New task (already overdue)'
    when v_task.status in ('pending','in_progress','overdue') and v_minutes is not null and v_minutes<=30 then 'New task due in '||notification_duration_text(v_minutes)
    when new.is_original then 'New task assigned' else 'Task delegated to you' end;
  v_key:=v_event_type||':assignment:'||new.id||case when tg_op='UPDATE' then ':reactivated:'||txid_current() else '' end;
  insert into notification_events(tenant_id,branch_id,department_id,event_type,source_module,source_record_id,actor_profile_id,payload,idempotency_key,occurred_at,status,processed_at)
  values(v_task.tenant_id,v_task.branch_id,v_task.department_id,v_event_type,'tasks',v_task.id,(select id from current_profile()),
    jsonb_build_object('task_title',v_task.title,'_assigned_user_ids',jsonb_build_array(new.user_profile_id),'_link_url','/tasks?task_id='||v_task.id,'_direct_inbox',true),
    lower(v_key),now(),'processed',now())
  on conflict (tenant_id,idempotency_key) do nothing returning id into v_event;
  insert into notifications(tenant_id,branch_id,department_id,user_profile_id,event_type,title,message,
    link_url,channel,delivered_status,priority,source_module,source_record_id,delivered_at,event_id)
  values(v_task.tenant_id,v_task.branch_id,v_task.department_id,new.user_profile_id,v_event_type,v_title,
    left(coalesce(nullif(v_task.title,''),'Untitled Task')||case when v_due is not null and v_task.status in ('pending','in_progress','overdue')
      then ' · Due '||notification_ist_time_text(v_due,now()) else '' end,4000),
    '/tasks?task_id='||v_task.id,'in_app','delivered',v_task.priority,'tasks',v_task.id,now(),v_event)
  on conflict (event_id,user_profile_id) where event_id is not null do nothing;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.pc_send_uncovered_digest(p_now timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t record; v_key text;
begin
  -- Once per tenant per day during delivery hours.
  for t in
    select w.tenant_id,count(distinct coalesce(w.task_instance_id,w.fms_instance_stage_id)) n from work_supervisions w
    where w.ended_at is null and w.coordinator_id is null
      and (select is_open from notification_alert_window(w.tenant_id,p_now)) group by w.tenant_id
  loop
    v_key:='pc:uncovered:'||t.tenant_id||':'||(p_now at time zone 'Asia/Kolkata')::date;
    if exists(select 1 from notification_events e where e.tenant_id=t.tenant_id and e.idempotency_key=v_key) then continue; end if;
    perform pc_notify(t.tenant_id,pc_supervision_managers(t.tenant_id),'Work without a Process Coordinator',
      t.n||' open work item(s) have no available Process Coordinator. Open Users › Process Coordinators › Coverage required.',
      '/users?tab=process-coordinators',t.tenant_id,v_key);
  end loop;
end $function$;

-- This helper is used by the worker and by the claims it checks. In grace,
-- only email whose event happened before today's closing can go out.
create function public.notification_email_can_claim(p_tenant uuid, p_created timestamptz, p_now timestamptz)
returns boolean language sql stable set search_path = public as $$
  select w.can_send and (w.is_open or p_created between w.opens_at and w.closes_at)
    and notification_email_available_at(p_tenant, p_created) <= p_now
  from notification_alert_window(p_tenant, p_now) w
$$;

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_limit integer DEFAULT 25, p_worker_id uuid DEFAULT gen_random_uuid(), p_lease_minutes integer DEFAULT 5, p_channels text[] DEFAULT NULL::text[])
 RETURNS TABLE(id uuid, channel text, attempt_number integer, max_attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if current_user not in ('postgres','service_role') or p_limit not between 1 and 100 or p_lease_minutes not between 1 and 30 or p_worker_id is null then raise exception 'Delivery claiming is not authorized' using errcode='42501'; end if;
 return query with candidates as (
  select d.id from notification_deliveries d
  where ((d.state in ('pending','scheduled','retry_wait') and d.scheduled_at<=now() and d.next_attempt_at<=now()) or (d.state='processing' and d.lease_expires_at<now()))
    and (d.channel = 'in_app' or exists (
      select 1 from notification_events e
      where e.id=d.event_id and notification_email_can_claim(d.tenant_id,e.occurred_at,now())
    ))
    and d.attempt_count<d.max_attempts and (p_channels is null or d.channel=any(p_channels))
  order by d.next_attempt_at,d.id for update skip locked limit p_limit
 ), claimed as (
  update notification_deliveries d set state='processing',attempt_count=d.attempt_count+1,processing_started_at=now(),lease_expires_at=now()+make_interval(mins=>p_lease_minutes),worker_id=p_worker_id,updated_at=now()
  from candidates c where d.id=c.id returning d.id,d.channel,d.attempt_count,d.max_attempts
 ) select claimed.id,claimed.channel,claimed.attempt_count,claimed.max_attempts from claimed;
end $function$;

CREATE OR REPLACE FUNCTION public.notification_email_payload(p_delivery_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d notification_deliveries; e notification_events; s record; t task_instances; v_task uuid; v_stage uuid; v jsonb; v_to text; tz constant text:='Asia/Kolkata';
begin
  select * into d from notification_deliveries where id=p_delivery_id and channel='email';
  select * into e from notification_events where id=d.event_id;
  if d.id is null or e.payload->>'_reminder_kind' is distinct from 'pc_reminder' or notification_email_available_at(d.tenant_id,e.occurred_at)<now()-interval '6 hours'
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
end $function$;

CREATE OR REPLACE FUNCTION public.seed_task_reminder_notification_rules(p_tenant_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_event text; v_title text; v_body text; v_priority task_priority; v_template uuid;
begin
  for v_event,v_title,v_body,v_priority in values
    ('task_due_today','You have {{task_count}} task(s) due today','{{high_priority_count}} high-priority and {{other_count}} other task(s) are due on {{due_date}}.','medium'::task_priority),
    ('task_due_soon','Task due in {{time_left}}','{{task_title}} is due {{due_at}}.','high'::task_priority),
    ('task_overdue','Task overdue: {{task_title}}','{{assignee_name}}, this {{priority}} task was due {{planned_datetime}}.','high'::task_priority),
    ('task_overdue_escalation','Overdue for {{overdue_by}}: {{task_title}}','{{assignee_name}} has not finished this {{priority}} task, due {{due_at}}.','high'::task_priority)
  loop
    if exists(select 1 from notification_rules where tenant_id=p_tenant_id and event_type=v_event) then continue; end if;
    insert into notification_templates(tenant_id,event_type,channel,title_template,body_template,is_active,name,lifecycle)
    values(p_tenant_id,v_event,'in_app',v_title,v_body,true,'Default '||replace(v_event,'_',' '),'active') returning id into v_template;
    insert into notification_rules(tenant_id,event_type,conditions,channels,is_active,name,recipient_rules,channel_templates,delay_minutes,cooldown_minutes,max_attempts,backoff_minutes,priority,lifecycle)
    values(p_tenant_id,v_event,'[]',array['in_app'],true,'Default '||replace(v_event,'_',' '),'[{"type":"assigned_users"}]',jsonb_build_object('in_app',v_template),0,0,3,5,v_priority,'active');
  end loop;
end $function$;

create or replace function public.notification_sender_has_work()
returns boolean language sql stable security definer set search_path = public as $$
  select (exists(select 1 from notification_sender_config where email_ready_at is not null)
      and exists(select 1 from notification_deliveries d join notification_events e on e.id=d.event_id
        where d.channel='email' and d.attempt_count<d.max_attempts
          and ((d.state in ('pending','scheduled','retry_wait') and d.scheduled_at<=now() and d.next_attempt_at<=now())
            or (d.state='processing' and d.lease_expires_at<now()))
          and notification_email_can_claim(d.tenant_id,e.occurred_at,now())))
    or exists(select 1 from web_push_subscriptions s join user_profiles u
        on u.id=s.user_profile_id and u.tenant_id=s.tenant_id
      where s.revoked_at is null and u.removed_at is null and u.account_status='active'
        and u.is_login_enabled and u.working_status not in ('inactive','resigned')
        and exists(select 1 from notification_push_candidates(s.tenant_id,s.user_profile_id,
          s.delivered_until,s.delivered_notification_id,now(),true)))
$$;

create function public.notification_task_start_key(p_person uuid, p_start timestamptz)
returns text language sql immutable set search_path = '' as $$
  select 'task_start:' || p_person || ':' || extract(epoch from p_start)::bigint
$$;

create function public.send_task_start_alerts(p_now timestamptz, p_limit integer)
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_sent integer := 0;
begin
  for r in
    with work as (
      select t.tenant_id, a.user_profile_id, t.id, t.title,
        greatest(w.opens_at,date_trunc('minute',t.planned_datetime)) as starts_at,
        coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) as due
      from task_instances t
      join task_assignees a on a.task_instance_id = t.id and a.is_active
        and a.role_at_task = 'doer' and a.completed_at is null
      join user_profiles u on u.id = a.user_profile_id and u.tenant_id = t.tenant_id
        and u.removed_at is null and u.is_login_enabled and u.account_status = 'active'
        and u.working_status not in ('inactive','resigned')
      left join notification_policies p on p.tenant_id = t.tenant_id
      cross join lateral notification_alert_window(t.tenant_id,p_now) w
      where w.is_open and not coalesce(p.delivery_paused,false)
        and t.planned_datetime >= date_trunc('day',p_now at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
        and t.planned_datetime <= p_now
        and t.task_type in ('checklist','delegation') and t.task_template_id is not null and t.source = 'checklist'
        and not t.on_demand and not t.anytime and t.deleted_at is null
        and t.status in ('pending','in_progress','overdue')
        and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) >= p_now
    ), grouped as (
      select tenant_id, user_profile_id, starts_at, count(*) as count, min(due) as first_due,
        min(title) as title, min(id::text)::uuid as task_id,
        notification_task_start_key(user_profile_id,starts_at) as key
      from work group by tenant_id, user_profile_id, starts_at
    )
    select * from grouped g
    where not exists(select 1 from notification_reminder_occurrences o where o.occurrence_key = g.key)
    order by starts_at, user_profile_id limit p_limit
  loop
    insert into notification_reminder_occurrences(occurrence_key,tenant_id,kind,recipient_profile_id,created_at)
    values(r.key,r.tenant_id,'task_start',r.user_profile_id,p_now) on conflict do nothing;
    if not found then continue; end if;
    insert into notifications(tenant_id,user_profile_id,event_type,title,message,link_url,channel,
      delivered_status,source_module,source_record_id,delivered_at,created_at)
    values(r.tenant_id,r.user_profile_id,'task_started',
      case when r.count = 1 then left(r.title,200) else r.count || ' tasks to do now' end,
      case when r.count = 1 then 'Due ' else 'First due ' end || notification_ist_time_text(r.first_due,p_now),
      case when r.count = 1 then '/tasks?task_id=' || r.task_id else '/tasks' end,
      'in_app','delivered','tasks',case when r.count = 1 then r.task_id end,p_now,p_now);
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end
$$;

revoke all on function public.notification_email_can_claim(uuid,timestamptz,timestamptz),
  public.notification_task_start_key(uuid,timestamptz), public.send_task_start_alerts(timestamptz,integer)
from public, anon, authenticated, service_role;

do $seed_overdue$
declare t uuid;
begin
  for t in select id from tenants loop
    perform seed_task_reminder_notification_rules(t);
  end loop;
end
$seed_overdue$;


CREATE OR REPLACE FUNCTION public.detect_task_reminders(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p notification_policies; r record; v_event uuid; v_key text;
  v_soon integer:=0; v_overdue integer:=0; v_today integer:=0; v_esc integer:=0; v_local_date date; v_batch integer; v_hours record;
begin
  if current_user not in ('postgres','service_role') or p_limit not between 1 and 2000 then raise exception 'Reminder detection is not authorized' using errcode='42501'; end if;
  v_local_date:=(p_now at time zone 'Asia/Kolkata')::date;
  for p in select * from notification_policies where task_reminders_enabled and not delivery_paused
      and reminders_active_from is not null and reminders_active_from<=p_now order by tenant_id loop

    select * into v_hours from notification_alert_window(p.tenant_id,p_now);
    if not v_hours.can_send then continue; end if;

    -- Due soon: once per doer and deadline revision, with the real time left.
    if p.due_soon_enabled and v_hours.is_open then
      for r in
        select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
          coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,coalesce(dr.revision,0) rev,a.user_profile_id doer,u.employee_name
        from task_instances t
        join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
        join user_profiles u on u.id=a.user_profile_id and u.tenant_id=t.tenant_id and u.is_login_enabled
          and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')
        left join task_deadline_revisions dr on dr.task_instance_id=t.id
        where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
          and t.deleted_at is null and t.task_type<>'fms' and not t.anytime
          and t.planned_datetime<=p_now
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>p_now
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now+interval '30 minutes'
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=p.reminders_active_from
          and not exists(select 1 from notification_reminder_occurrences o
            where o.occurrence_key='due_soon:'||t.id||':'||coalesce(dr.revision,0)||':'||a.user_profile_id)
          -- An assignment alert sent inside the window already told this person the deadline.
          and not exists(select 1 from notifications n where n.user_profile_id=a.user_profile_id and n.source_record_id=t.id
            and n.event_type in ('task_assigned','task_delegated') and n.created_at>greatest(v_hours.opens_at,p_now-interval '30 minutes'))
        order by 8,t.id limit p_limit
      loop
        v_key:='due_soon:'||r.id||':'||r.rev||':'||r.doer;
        insert into notification_reminder_occurrences(occurrence_key,tenant_id,kind,task_instance_id,recipient_profile_id,deadline_revision,created_at)
        values(v_key,r.tenant_id,'due_soon',r.id,r.doer,r.rev,p_now) on conflict do nothing;
        if not found then continue; end if;
        v_event:=enqueue_notification_event(r.tenant_id,r.branch_id,r.department_id,'task_due_soon','tasks',r.id,null,
          jsonb_build_object('assignee_name',coalesce(r.employee_name,'Team member'),'task_title',coalesce(nullif(r.title,''),'Task'),
            'due_at',notification_ist_time_text(r.due,p_now),
            'time_left',notification_duration_text(greatest(1,ceil(extract(epoch from r.due-p_now)/60)::integer)),
            'priority',r.priority,'_assigned_user_ids',jsonb_build_array(r.doer),'_task_creator_id',r.created_by,
            '_link_url','/tasks?task_id='||r.id,'_reminder_kind','due_soon','_deadline_revision',r.rev),
          'task_due_soon:'||v_key,least(p_now,now()));
        update notification_reminder_occurrences set event_id=v_event where occurrence_key=v_key;
        v_soon:=v_soon+1;
      end loop;
    end if;

    -- Overdue: at the effective deadline, allowing the minute scheduler to run a little late.
    if p.overdue_enabled and date_trunc('minute',p_now)<=v_hours.closes_at then
      for r in
        select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
          coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,coalesce(dr.revision,0) rev,a.user_profile_id doer,u.employee_name
        from task_instances t
        join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
        join user_profiles u on u.id=a.user_profile_id and u.tenant_id=t.tenant_id and u.is_login_enabled
          and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')
        left join task_deadline_revisions dr on dr.task_instance_id=t.id
        where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
          and t.deleted_at is null and t.task_type<>'fms' and not t.anytime
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=least(p_now,v_hours.closes_at)
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=greatest(
            p.reminders_active_from,v_hours.opens_at,date_trunc('minute',p_now) - interval '1 minute')
          and t.planned_datetime<=p_now
          and not exists(select 1 from notification_reminder_occurrences o
            where o.occurrence_key='overdue:'||t.id||':'||coalesce(dr.revision,0)||':'||a.user_profile_id)
        order by 8,t.id limit p_limit
      loop
        v_key:='overdue:'||r.id||':'||r.rev||':'||r.doer;
        insert into notification_reminder_occurrences(occurrence_key,tenant_id,kind,task_instance_id,recipient_profile_id,deadline_revision,created_at)
        values(v_key,r.tenant_id,'overdue',r.id,r.doer,r.rev,p_now) on conflict do nothing;
        if not found then continue; end if;
        v_event:=enqueue_notification_event(r.tenant_id,r.branch_id,r.department_id,'task_overdue','tasks',r.id,null,
          jsonb_build_object('assignee_name',coalesce(r.employee_name,'Team member'),'task_title',coalesce(nullif(r.title,''),'Task'),
            'planned_datetime',notification_ist_time_text(r.due,p_now),'priority',r.priority,
            '_assigned_user_ids',jsonb_build_array(r.doer),'_task_creator_id',r.created_by,
            '_link_url','/tasks?task_id='||r.id,'_reminder_kind','overdue','_deadline_revision',r.rev),
          'task_overdue:'||v_key,least(r.due,now()));
        update notification_reminder_occurrences set event_id=v_event where occurrence_key=v_key;
        v_overdue:=v_overdue+1;
      end loop;
    end if;

    -- Due today: one morning summary per person per day (after the configured IST time).
    if p.due_today_enabled and v_hours.is_open and (p_now at time zone 'Asia/Kolkata')::time>=p.due_today_local_time
       and v_local_date>=(p.reminders_active_from at time zone 'Asia/Kolkata')::date
       and p.due_today_swept_on is distinct from v_local_date then
      v_batch:=0;
      for r in
        select a.user_profile_id doer,u.employee_name,u.branch_id,count(distinct t.id)::integer n,
          count(distinct t.id) filter (where t.priority='high')::integer high
        from task_instances t
        join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
        join user_profiles u on u.id=a.user_profile_id and u.tenant_id=t.tenant_id and u.is_login_enabled
          and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')
        where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
          and t.deleted_at is null and t.task_type<>'fms' and not t.anytime
          and t.planned_datetime<=p_now
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=p_now
          and not exists(select 1 from notification_reminder_occurrences o
            where o.recipient_profile_id=a.user_profile_id and o.kind='task_start'
              and o.created_at>=greatest(v_hours.opens_at,
                (v_local_date+p.due_today_local_time) at time zone 'Asia/Kolkata')
              and o.created_at<=p_now)
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=(v_local_date::timestamp at time zone 'Asia/Kolkata')
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<((v_local_date+1)::timestamp at time zone 'Asia/Kolkata')
          and not exists(select 1 from notification_reminder_occurrences o where o.occurrence_key='due_today:'||a.user_profile_id||':'||v_local_date)
        group by a.user_profile_id,u.employee_name,u.branch_id
        order by a.user_profile_id limit p_limit
      loop
        v_batch:=v_batch+1;
        v_key:='due_today:'||r.doer||':'||v_local_date;
        insert into notification_reminder_occurrences(occurrence_key,tenant_id,kind,recipient_profile_id,created_at)
        values(v_key,p.tenant_id,'due_today',r.doer,p_now) on conflict do nothing;
        if not found then continue; end if;
        v_event:=enqueue_notification_event(p.tenant_id,null,null,'task_due_today','tasks',r.doer,null,
          jsonb_build_object('assignee_name',coalesce(r.employee_name,'Team member'),'task_count',r.n::text,
            'high_priority_count',r.high::text,'other_count',(r.n-r.high)::text,'due_date',to_char(v_local_date,'DD Mon YYYY'),
            '_assigned_user_ids',jsonb_build_array(r.doer),'_link_url','/tasks','_reminder_kind','due_today','_due_local_date',v_local_date),
          'task_due_today:'||v_key,least(p_now,now()));
        update notification_reminder_occurrences set event_id=v_event where occurrence_key=v_key;
        v_today:=v_today+1;
      end loop;
      if v_batch<p_limit then update notification_policies set due_today_swept_on=v_local_date where tenant_id=p.tenant_id; end if;
    end if;

    -- Escalations (opt-in): the doer's current Process Coordinator, then the task creator.
    if p.escalations_enabled and v_hours.is_open then
      for r in
        -- Late work first (a few hundred rows through the deadline index), materialized so the planner
        -- cannot re-run the task/assignee join once per candidate recipient (measured: 30 s -> ms).
        with late as materialized (
          select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
            coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due
          from task_instances t
          where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
            and t.deleted_at is null and t.task_type<>'fms' and not t.anytime
            and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=greatest(
              p.reminders_active_from,v_hours.opens_at,p_now-make_interval(hours=>p.overdue_catch_up_hours))
            and t.planned_datetime<=p_now
            and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now-make_interval(mins=>least(p.escalate_to_coordinator_minutes,p.escalate_to_creator_minutes))
        ), work as materialized (
          select l.*,coalesce(dr.revision,0) rev,a.user_profile_id doer,u.employee_name
          from late l
          join task_assignees a on a.task_instance_id=l.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
          join user_profiles u on u.id=a.user_profile_id
          left join task_deadline_revisions dr on dr.task_instance_id=l.id
        ), targets as (
          select wk.*,'escalation_coordinator'::text kind,w.coordinator_id recipient
          from work wk join work_supervisions w on w.task_instance_id=wk.id and w.doer_id=wk.doer and w.ended_at is null and w.coordinator_id is not null
          where wk.due<=p_now-make_interval(mins=>p.escalate_to_coordinator_minutes)
          union all
          select wk.*,'escalation_creator',wk.created_by
          from work wk
          where wk.created_by is not null and wk.created_by<>wk.doer
            and wk.due<=p_now-make_interval(mins=>p.escalate_to_creator_minutes)
        )
        select x.id,x.tenant_id,x.branch_id,x.department_id,x.title,x.priority,x.created_by,x.due,x.rev,x.doer,x.employee_name,x.kind,x.recipient
        from targets x
        join user_profiles rcp on rcp.id=x.recipient and rcp.tenant_id=x.tenant_id and rcp.is_login_enabled
          and coalesce(rcp.account_status,'active')='active' and rcp.working_status not in ('inactive','resigned')
        where not exists(select 1 from notification_reminder_occurrences o
            where o.occurrence_key=x.kind||':'||x.id||':'||x.rev||':'||x.doer||':'||x.recipient)
        order by x.due,x.id limit p_limit
      loop
        v_key:=r.kind||':'||r.id||':'||r.rev||':'||r.doer||':'||r.recipient;
        insert into notification_reminder_occurrences(occurrence_key,tenant_id,kind,task_instance_id,recipient_profile_id,deadline_revision,created_at)
        values(v_key,r.tenant_id,r.kind,r.id,r.recipient,r.rev,p_now) on conflict do nothing;
        if not found then continue; end if;
        v_event:=enqueue_notification_event(r.tenant_id,r.branch_id,r.department_id,'task_overdue_escalation','tasks',r.id,null,
          jsonb_build_object('assignee_name',coalesce(r.employee_name,'Team member'),'task_title',coalesce(nullif(r.title,''),'Task'),
            'due_at',notification_ist_time_text(r.due,p_now),
            'overdue_by',notification_duration_text(greatest(1,floor(extract(epoch from p_now-r.due)/60)::integer)),
            'priority',r.priority,'_assigned_user_ids',jsonb_build_array(r.recipient),'_task_creator_id',r.created_by,'_doer_id',r.doer,
            '_link_url','/tasks?task_id='||r.id,'_reminder_kind',r.kind,'_deadline_revision',r.rev),
          'task_overdue_escalation:'||v_key,least(p_now,now()));
        update notification_reminder_occurrences set event_id=v_event where occurrence_key=v_key;
        v_esc:=v_esc+1;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('due_soon',v_soon,'overdue',v_overdue,'due_today',v_today,'escalations',v_esc);
end $function$;

CREATE OR REPLACE FUNCTION public.notification_minute_job()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_run bigint; v_from timestamptz; v_started timestamptz:=clock_timestamp(); v_rem jsonb:='{}'::jsonb; v_rec integer:=0;
  v_events integer:=0; v_in_app integer:=0; v_batch record; v_n integer;
begin
  if current_user not in ('postgres','service_role') then raise exception 'Notification job is not authorized' using errcode='42501'; end if;
  select processing_from into v_from from notification_scheduler_config where singleton;
  if v_from is null then return jsonb_build_object('skipped','not_scheduled'); end if;
  insert into notification_worker_runs(started_at) values(v_started) returning id into v_run;
  begin
    v_rec:=recover_notification_work(now());
    v_rem:=jsonb_build_object('starts',send_task_start_alerts(now(),500)) || detect_task_reminders(now(),500);
    for v_i in 1..10 loop
      select * into v_batch from process_notification_events(200,v_from);
      v_events:=v_events+v_batch.events_processed;
      exit when v_batch.events_processed+v_batch.events_failed<200 or clock_timestamp()-v_started>interval '25 seconds';
    end loop;
    for v_i in 1..10 loop
      v_n:=deliver_in_app_notifications(500);
      v_in_app:=v_in_app+v_n;
      exit when v_n<500 or clock_timestamp()-v_started>interval '40 seconds';
    end loop;
    update notification_worker_runs set finished_at=clock_timestamp(),succeeded=true,
      reminders_created=coalesce((v_rem->>'starts')::integer,0)+coalesce((v_rem->>'due_soon')::integer,0)+coalesce((v_rem->>'overdue')::integer,0)+coalesce((v_rem->>'due_today')::integer,0)+coalesce((v_rem->>'escalations')::integer,0),
      events_processed=v_events,in_app_delivered=v_in_app,recovered=v_rec where id=v_run;
  exception when others then
    update notification_worker_runs set finished_at=clock_timestamp(),succeeded=false,error_category=left(sqlstate||' '||sqlerrm,200) where id=v_run;
  end;
  -- Bounded housekeeping: heartbeats for 7 days, reminder occurrences for 90 days.
  delete from notification_worker_runs where id in (select id from notification_worker_runs where started_at<now()-interval '7 days' order by id limit 2000);
  delete from notification_reminder_occurrences where occurrence_key in (select occurrence_key from notification_reminder_occurrences where created_at<now()-interval '90 days' order by created_at limit 2000);
  return jsonb_build_object('reminders',v_rem,'events_processed',v_events,'in_app_delivered',v_in_app,'recovered',v_rec);
end $function$;


CREATE OR REPLACE FUNCTION public.notification_sender_setup_actor_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a user_profiles:=assert_notification_admin();
begin
  if a.user_role<>'super_admin' then raise exception 'Only a Super Admin can start phone and email sending' using errcode='42501'; end if;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'notification_sender_started','notifications',a.tenant_id,'{}'::jsonb);
  return jsonb_build_object('name',a.employee_name,'email',case when (select is_open from notification_alert_window(a.tenant_id,now())) then notification_email_address(a.id) end);
end $function$;

CREATE OR REPLACE FUNCTION public.notification_delivery_still_relevant(p_event notification_events, p_recipient uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_kind text:=p_event.payload->>'_reminder_kind'; t task_instances; v_rev integer;
begin
  if not exists(select 1 from user_profiles u where u.id=p_recipient and u.tenant_id=p_event.tenant_id and u.is_login_enabled
      and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')) then return false; end if;
  if v_kind is null then return true; end if;
  if coalesce((select delivery_paused from notification_policies where tenant_id=p_event.tenant_id),false) then return false; end if;
  if v_kind='pc_reminder' then
    return pc_reminder_open((p_event.payload->>'_task_id')::uuid,(p_event.payload->>'_stage_id')::uuid,p_recipient);
  end if;
  if v_kind='due_today' then
    return (p_event.payload->>'_due_local_date')::date=(p_now at time zone 'Asia/Kolkata')::date;
  end if;
  select * into t from task_instances where id=p_event.source_record_id and tenant_id=p_event.tenant_id;
  if t.id is null or t.deleted_at is not null or t.status::text not in ('pending','in_progress','overdue') then return false; end if;
  select revision into v_rev from task_deadline_revisions where task_instance_id=t.id;
  if coalesce(v_rev,0)<>coalesce((p_event.payload->>'_deadline_revision')::integer,-1) then return false; end if;
  if v_kind='due_soon' and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now then return false; end if;
  if v_kind='overdue' and
    (p_event.occurred_at at time zone 'Asia/Kolkata')::date
      is distinct from (p_now at time zone 'Asia/Kolkata')::date then return false; end if;
  if v_kind in ('due_soon','overdue') then
    return exists(select 1 from task_assignees a where a.task_instance_id=t.id and a.user_profile_id=p_recipient
      and a.is_active and a.role_at_task='doer' and a.completed_at is null);
  end if;
  -- Escalations: the doer named in the event must still hold the work.
  return exists(select 1 from task_assignees a where a.task_instance_id=t.id and a.user_profile_id=(p_event.payload->>'_doer_id')::uuid
    and a.is_active and a.role_at_task='doer' and a.completed_at is null);
end $function$;

notify pgrst, 'reload schema';
