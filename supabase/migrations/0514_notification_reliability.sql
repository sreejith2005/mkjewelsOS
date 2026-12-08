-- 0514 Notification reliability, phase 1 (Tasks): one canonical assignment alert, backend task
-- reminders (due today, due soon, overdue, opt-in escalations), a self-contained minute job, and
-- fixes to the existing outbox (scheduled-event starvation, cross-department recipients, non-in-app
-- success, abandoned leases, stale reminders, inbox duplicates).
--
-- Nothing here switches anything on for employees:
--   * every reminder policy is OFF until an administrator saves it (notification_policies);
--   * the minute job is scheduled only by the owner (schedule_notification_jobs), and it never
--     processes events that are older than the moment it was scheduled, so a historic backlog
--     cannot flood anyone. Older pending events stay untouched until an administrator expires them.
-- Push channels (native Android, browser) are a later phase; this migration only makes a non-in-app
-- success recordable so the later adapter does not fall into failure handling.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------------------------
-- 1. Event catalogue: three task reminder events, an 'expired' event state, push provider fields
-- ---------------------------------------------------------------------------------------------
alter table notification_events drop constraint notification_events_event_type_check;
alter table notification_events add constraint notification_events_event_type_check check (event_type in (
  'task_assigned','task_delegated','task_completed','task_overdue','task_coverage_required',
  'task_due_today','task_due_soon','task_overdue_escalation',
  'form_submitted','form_approved','form_rejected',
  'fms_stage_assigned','fms_stage_completed','fms_stage_rejected','fms_revision_requested',
  'fms_stage_escalated','fms_sla_breached','fms_completed','system_alert',
  'client_created','client_reassigned','walkin_created','followup_created','followup_due',
  'followup_overdue','followup_completed')) not valid;
alter table notification_events validate constraint notification_events_event_type_check;

alter table notification_events drop constraint notification_events_status_check;
alter table notification_events add constraint notification_events_status_check
  check (status in ('pending','processing','processed','failed','expired')) not valid;
alter table notification_events validate constraint notification_events_status_check;

alter table notification_logs drop constraint notification_logs_status_check;
alter table notification_logs add constraint notification_logs_status_check check (status in (
  'processing','delivered','retry_wait','failed_terminal','blocked_configuration','cancelled')) not valid;
alter table notification_logs validate constraint notification_logs_status_check;

-- A provider accepting a push is not the employee seeing it: acceptance and receipt are kept apart.
alter table notification_deliveries
  add column provider_accepted_at timestamptz,
  add column provider_receipt_at timestamptz,
  add column provider_receipt_status text check (provider_receipt_status is null or provider_receipt_status ~ '^[a-z][a-z0-9_]{1,40}$');

-- One inbox row per event and recipient, however many rules or retries produce it.
alter table notifications add column event_id uuid references notification_events(id) on delete set null;
create unique index idx_notifications_event_recipient on notifications(event_id,user_profile_id) where event_id is not null;
create index idx_notifications_recipient_source on notifications(user_profile_id,source_record_id,created_at desc) where source_record_id is not null;

do $variables$
declare f text; n text;
begin
  f := pg_get_functiondef('public.notification_event_variables(text)'::regprocedure);
  n := replace(f, 'else array[]::text[] end',
    'when ''task_due_today'' then array[''assignee_name'',''task_count'',''high_priority_count'',''other_count'',''due_date''] '
    || 'when ''task_due_soon'' then array[''assignee_name'',''task_title'',''due_at'',''time_left'',''priority''] '
    || 'when ''task_overdue_escalation'' then array[''assignee_name'',''task_title'',''due_at'',''overdue_by'',''priority''] '
    || 'else array[]::text[] end');
  if n = f then raise exception 'notification_event_variables upgrade failed'; end if;
  execute n;
end $variables$;

-- ---------------------------------------------------------------------------------------------
-- 2. Policies (feature flags + emergency stop), per tenant. Default: everything off.
-- ---------------------------------------------------------------------------------------------
create table notification_policies (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  task_reminders_enabled boolean not null default false,
  -- Deadlines before this moment are never reminded one by one (activation without a flood).
  reminders_active_from timestamptz,
  due_today_enabled boolean not null default true,
  due_today_local_time time not null default time '09:00',
  -- The morning sweep finishes once a day; later minutes skip it (later assignments get their own alert).
  due_today_swept_on date,
  due_soon_enabled boolean not null default true,
  due_soon_minutes integer not null default 30 check (due_soon_minutes between 5 and 240),
  overdue_enabled boolean not null default true,
  -- A late scheduler still sends an overdue alert for deadlines inside this window, never older.
  overdue_catch_up_hours integer not null default 24 check (overdue_catch_up_hours between 1 and 72),
  escalations_enabled boolean not null default false,
  escalate_to_coordinator_minutes integer not null default 30 check (escalate_to_coordinator_minutes between 5 and 1440),
  escalate_to_creator_minutes integer not null default 120 check (escalate_to_creator_minutes between 15 and 2880),
  native_push_enabled boolean not null default false,
  browser_push_enabled boolean not null default false,
  -- Emergency stop: no new reminders and no deliveries; tasks and stored notifications are untouched.
  delivery_paused boolean not null default false,
  updated_by uuid references user_profiles(id),
  updated_at timestamptz not null default now(),
  check (escalate_to_creator_minutes > escalate_to_coordinator_minutes)
);
alter table notification_policies enable row level security;
revoke all on notification_policies from public,anon,authenticated;

create function notification_task_reminders_active(p_tenant uuid,p_now timestamptz default now())
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select p.task_reminders_enabled and not p.delivery_paused and p.reminders_active_from is not null
    and p.reminders_active_from<=p_now from notification_policies p where p.tenant_id=p_tenant),false)
$$;

-- Deadline lifecycle: a revision counter per task, so a deadline moved and later moved back is a new
-- lifecycle (its reminders are sent again) and reminders queued for an older deadline are stale.
create table task_deadline_revisions (
  task_instance_id uuid primary key references task_instances(id) on delete cascade,
  revision integer not null check (revision > 0),
  deadline_at timestamptz,
  changed_at timestamptz not null default now()
);
alter table task_deadline_revisions enable row level security;
revoke all on task_deadline_revisions from public,anon,authenticated;

create function task_deadline_revision_bump() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into task_deadline_revisions(task_instance_id,revision,deadline_at,changed_at)
  values(new.id,1,coalesce(new.revised_datetime,new.due_datetime,new.planned_datetime),now())
  on conflict (task_instance_id) do update set revision=task_deadline_revisions.revision+1,
    deadline_at=excluded.deadline_at,changed_at=excluded.changed_at;
  return new;
end $$;
create trigger task_instances_deadline_revision after update of revised_datetime,due_datetime,planned_datetime on task_instances
for each row when (coalesce(new.revised_datetime,new.due_datetime,new.planned_datetime)
  is distinct from coalesce(old.revised_datetime,old.due_datetime,old.planned_datetime))
execute function task_deadline_revision_bump();

-- One row per reminder occurrence (kind + task + deadline revision + recipient, or a daily digest).
-- Already-sent occurrences are excluded BEFORE a batch is limited, so old work cannot starve new work.
create table notification_reminder_occurrences (
  occurrence_key text primary key check (length(occurrence_key) between 8 and 300),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('due_today','due_soon','overdue','escalation_coordinator','escalation_creator')),
  task_instance_id uuid references task_instances(id) on delete cascade,
  recipient_profile_id uuid not null references user_profiles(id) on delete cascade,
  deadline_revision integer,
  event_id uuid references notification_events(id) on delete set null,
  created_at timestamptz not null default now()
);
create index idx_reminder_occurrences_created on notification_reminder_occurrences(created_at);
create index idx_reminder_occurrences_task on notification_reminder_occurrences(task_instance_id) where task_instance_id is not null;
alter table notification_reminder_occurrences enable row level security;
revoke all on notification_reminder_occurrences from public,anon,authenticated;

-- Scheduler state and heartbeat.
create table notification_scheduler_config (
  singleton boolean primary key default true check (singleton),
  processing_from timestamptz not null,
  scheduled_at timestamptz,
  unscheduled_at timestamptz
);
create table notification_worker_runs (
  id bigserial primary key,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  succeeded boolean,
  reminders_created integer not null default 0,
  events_processed integer not null default 0,
  in_app_delivered integer not null default 0,
  recovered integer not null default 0,
  error_category text
);
create index idx_notification_worker_runs_started on notification_worker_runs(started_at desc);
alter table notification_scheduler_config enable row level security;
alter table notification_worker_runs enable row level security;
revoke all on notification_scheduler_config,notification_worker_runs from public,anon,authenticated;
revoke all on sequence notification_worker_runs_id_seq from public,anon,authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Recipients: people the event names (doers, creator, reviewer, coordinator...) are legitimate
--    participants even outside the task's branch or department. Role audiences stay scoped.
-- ---------------------------------------------------------------------------------------------
create or replace function resolve_notification_recipients(p_event notification_events,p_rules jsonb)
returns table(user_profile_id uuid) language plpgsql stable security definer set search_path=public as $$
declare v_rule jsonb; v_type text; v_id_text text; v_candidate uuid;
  v_named uuid[]:=array[]::uuid[]; v_audience uuid[]:=array[]::uuid[];
begin
 for v_rule in select value from jsonb_array_elements(p_rules) loop
  v_type:=v_rule->>'type';
  if v_type='assigned_users' then
   for v_id_text in select jsonb_array_elements_text(coalesce(p_event.payload->'_assigned_user_ids','[]'::jsonb)) loop
     begin v_named:=array_append(v_named,v_id_text::uuid); exception when invalid_text_representation then null; end;
   end loop;
  elsif v_type='task_creator' then v_named:=array_append(v_named,nullif(p_event.payload->>'_task_creator_id','')::uuid);
  elsif v_type='instance_starter' then v_named:=array_append(v_named,nullif(p_event.payload->>'_instance_starter_id','')::uuid);
  elsif v_type='form_submitter' then v_named:=array_append(v_named,nullif(p_event.payload->>'_form_submitter_id','')::uuid);
  elsif v_type='reviewer' then v_named:=array_append(v_named,nullif(p_event.payload->>'_reviewer_id','')::uuid);
  elsif v_type='actor' then v_named:=array_append(v_named,p_event.actor_profile_id);
  elsif v_type='specified_users' then for v_id_text in select jsonb_array_elements_text(coalesce(v_rule->'user_ids','[]'::jsonb)) loop v_named:=array_append(v_named,v_id_text::uuid); end loop;
  elsif v_type='branch_manager' and p_event.branch_id is not null then select manager_id into v_candidate from branches where id=p_event.branch_id and tenant_id=p_event.tenant_id; v_audience:=array_append(v_audience,v_candidate);
  elsif v_type='department_head' and p_event.department_id is not null then select head_id into v_candidate from departments where id=p_event.department_id and tenant_id=p_event.tenant_id; v_audience:=array_append(v_audience,v_candidate);
  elsif v_type='manager' then for v_candidate in select id from user_profiles where tenant_id=p_event.tenant_id and user_role='manager' and (p_event.branch_id is null or branch_id=p_event.branch_id) loop v_audience:=array_append(v_audience,v_candidate); end loop;
  elsif v_type='specified_role' then for v_candidate in select id from user_profiles where tenant_id=p_event.tenant_id and user_role::text=v_rule->>'role' and (p_event.branch_id is null or branch_id=p_event.branch_id) loop v_audience:=array_append(v_audience,v_candidate); end loop;
  end if;
 end loop;
 return query select distinct up.id from user_profiles up
  where up.tenant_id=p_event.tenant_id and up.working_status not in ('inactive','resigned') and up.is_login_enabled
    and coalesce(up.account_status,'active')='active'
    and (up.id=any(v_named)
      or (up.id=any(v_audience)
        and (p_event.branch_id is null or up.branch_id=p_event.branch_id or up.user_role in ('super_admin','admin'))
        and (p_event.department_id is null or up.department_id=p_event.department_id or up.user_role in ('super_admin','admin','manager'))));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Is a reminder still worth delivering? Checked at delivery time, not only when it was queued.
-- ---------------------------------------------------------------------------------------------
create function notification_delivery_still_relevant(p_event notification_events,p_recipient uuid,p_now timestamptz default now())
returns boolean language plpgsql stable security definer set search_path=public as $$
declare v_kind text:=p_event.payload->>'_reminder_kind'; t task_instances; v_rev integer;
begin
  if not exists(select 1 from user_profiles u where u.id=p_recipient and u.tenant_id=p_event.tenant_id and u.is_login_enabled
      and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')) then return false; end if;
  if v_kind is null then return true; end if;
  if coalesce((select delivery_paused from notification_policies where tenant_id=p_event.tenant_id),false) then return false; end if;
  if v_kind='due_today' then
    return (p_event.payload->>'_due_local_date')::date=(p_now at time zone 'Asia/Kolkata')::date;
  end if;
  select * into t from task_instances where id=p_event.source_record_id and tenant_id=p_event.tenant_id;
  if t.id is null or t.deleted_at is not null or t.status::text not in ('pending','in_progress','overdue') then return false; end if;
  select revision into v_rev from task_deadline_revisions where task_instance_id=t.id;
  if coalesce(v_rev,0)<>coalesce((p_event.payload->>'_deadline_revision')::integer,-1) then return false; end if;
  if v_kind='due_soon' and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now then return false; end if;
  if v_kind in ('due_soon','overdue') then
    return exists(select 1 from task_assignees a where a.task_instance_id=t.id and a.user_profile_id=p_recipient
      and a.is_active and a.role_at_task='doer' and a.completed_at is null);
  end if;
  -- Escalations: the doer named in the event must still hold the work.
  return exists(select 1 from task_assignees a where a.task_instance_id=t.id and a.user_profile_id=(p_event.payload->>'_doer_id')::uuid
    and a.is_active and a.role_at_task='doer' and a.completed_at is null);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Outbox fixes
-- ---------------------------------------------------------------------------------------------
-- 5a. Event processing: optional lower bound (the minute job never touches an older backlog) and
--     'expired' events are never picked up.
drop function process_notification_events(integer);
create function process_notification_events(p_limit integer default 50,p_not_before timestamptz default null)
returns table(events_processed integer,deliveries_created integer,events_failed integer)
language plpgsql security definer set search_path=public as $$
declare v_event notification_events; v_rule notification_rules; v_channel text; v_template notification_templates; v_recipient uuid; v_title text; v_body text; v_link text; v_created integer:=0; v_processed integer:=0; v_failed integer:=0; v_row_count integer;
begin
 if current_user not in ('postgres','service_role') or p_limit not between 1 and 200 then raise exception 'Event processing is not authorized' using errcode='42501'; end if;
 for v_event in
  select * from notification_events
  where status in ('pending','processing') and (status='pending' or processing_started_at<now()-interval '10 minutes')
    and (p_not_before is null or occurred_at>=p_not_before)
  order by occurred_at,id for update skip locked limit p_limit
 loop
  update notification_events set status='processing',processing_started_at=now(),error_category=null where id=v_event.id;
  begin
   for v_rule in select * from notification_rules where tenant_id=v_event.tenant_id and event_type=v_event.event_type and lifecycle='active' and is_active and notification_rule_matches(conditions,v_event.payload) order by id loop
    for v_channel in select jsonb_object_keys(v_rule.channel_templates) loop
     select * into v_template from notification_templates where id=(v_rule.channel_templates->>v_channel)::uuid and tenant_id=v_event.tenant_id and event_type=v_event.event_type and channel=v_channel and lifecycle='active' and is_active;
     if v_template.id is null then continue; end if;
     begin
      v_title:=render_notification_template(v_template.title_template,v_event.payload);
      v_body:=render_notification_template(v_template.body_template,v_event.payload);
      v_link:=coalesce(v_event.payload->>'_link_url',v_template.link_url);
      if not notification_link_is_safe(v_link) then raise exception 'Unsafe notification link' using errcode='22023'; end if;
      for v_recipient in select user_profile_id from resolve_notification_recipients(v_event,v_rule.recipient_rules) loop
       if v_rule.cooldown_minutes>0 and exists(select 1 from notification_deliveries where tenant_id=v_event.tenant_id and rule_id=v_rule.id and recipient_profile_id=v_recipient and channel=v_channel and state='delivered' and delivered_at>=now()-make_interval(mins=>v_rule.cooldown_minutes)) then continue; end if;
       insert into notification_deliveries(tenant_id,event_id,rule_id,template_id,recipient_profile_id,channel,state,priority,resolved_title,resolved_body,resolved_link_url,scheduled_at,next_attempt_at,max_attempts,backoff_minutes)
       values(v_event.tenant_id,v_event.id,v_rule.id,v_template.id,v_recipient,v_channel,case when v_event.occurred_at+make_interval(mins=>v_rule.delay_minutes)>now() then 'scheduled' else 'pending' end,v_rule.priority,left(v_title,200),left(v_body,4000),v_link,v_event.occurred_at+make_interval(mins=>v_rule.delay_minutes),v_event.occurred_at+make_interval(mins=>v_rule.delay_minutes),v_rule.max_attempts,v_rule.backoff_minutes)
       on conflict(event_id,rule_id,recipient_profile_id,channel) do nothing;
       get diagnostics v_row_count=row_count;
       v_created:=v_created+v_row_count;
      end loop;
     exception when others then
      update notification_events set error_category='template_rendering_failed' where id=v_event.id;
     end;
    end loop;
   end loop;
   update notification_events set status='processed',processed_at=now(),processing_started_at=null where id=v_event.id;
   v_processed:=v_processed+1;
  exception when others then
   update notification_events set status='failed',processed_at=now(),processing_started_at=null,error_category='event_processing_failed' where id=v_event.id;
   v_failed:=v_failed+1;
  end;
 end loop;
 return query select v_processed,v_created,v_failed;
end $$;

-- 5b. Claiming never re-claims a delivery that already used its last attempt (it is recovered as
--     failed instead), and an optional channel filter lets SQL deliver in-app while a provider
--     worker claims only its own channel.
drop function claim_notification_deliveries(integer,uuid,integer);
create function claim_notification_deliveries(p_limit integer default 25,p_worker_id uuid default gen_random_uuid(),p_lease_minutes integer default 5,p_channels text[] default null)
returns table(id uuid,channel text,attempt_number integer,max_attempts integer)
language plpgsql security definer set search_path=public as $$
begin
 if current_user not in ('postgres','service_role') or p_limit not between 1 and 100 or p_lease_minutes not between 1 and 30 or p_worker_id is null then raise exception 'Delivery claiming is not authorized' using errcode='42501'; end if;
 return query with candidates as (
  select d.id from notification_deliveries d
  where ((d.state in ('pending','scheduled','retry_wait') and d.scheduled_at<=now() and d.next_attempt_at<=now()) or (d.state='processing' and d.lease_expires_at<now()))
    and d.attempt_count<d.max_attempts and (p_channels is null or d.channel=any(p_channels))
  order by d.next_attempt_at,d.id for update skip locked limit p_limit
 ), claimed as (
  update notification_deliveries d set state='processing',attempt_count=d.attempt_count+1,processing_started_at=now(),lease_expires_at=now()+make_interval(mins=>p_lease_minutes),worker_id=p_worker_id,updated_at=now()
  from candidates c where d.id=c.id returning d.id,d.channel,d.attempt_count,d.max_attempts
 ) select claimed.id,claimed.channel,claimed.attempt_count,claimed.max_attempts from claimed;
end $$;

-- 5c. Finishing: lease fencing (a worker whose lease was taken over cannot finish the newer claim),
--     relevance revalidation, one inbox row per event and recipient, and success for any channel.
drop function finish_notification_delivery(uuid,text,text,text,boolean);
create function finish_notification_delivery(p_delivery_id uuid,p_outcome text,p_provider_identifier text default null,p_error_category text default null,p_retryable boolean default false,p_worker_id uuid default null)
returns text language plpgsql security definer set search_path=public as $$
declare v_delivery notification_deliveries; v_event notification_events; v_state text; v_next timestamptz; v_notification uuid; v_error text:=left(p_error_category,100);
begin
 if current_user not in ('postgres','service_role') then raise exception 'Delivery completion is not authorized' using errcode='42501'; end if;
 select * into v_delivery from notification_deliveries where id=p_delivery_id for update;
 if v_delivery.id is null or v_delivery.state<>'processing' then raise exception 'Delivery is not processing' using errcode='23514'; end if;
 if p_worker_id is not null and v_delivery.worker_id is distinct from p_worker_id then raise exception 'Delivery lease belongs to another worker' using errcode='40001'; end if;
 select * into v_event from notification_events where id=v_delivery.event_id;
 if p_outcome='delivered' and not notification_delivery_still_relevant(v_event,v_delivery.recipient_profile_id) then
  v_state:='cancelled'; v_error:='no_longer_actionable';
 elsif p_outcome='delivered' and v_delivery.channel='in_app' then
  insert into notifications(tenant_id,branch_id,department_id,user_profile_id,event_type,title,message,link_url,channel,delivered_status,priority,source_module,source_record_id,delivery_id,delivered_at,event_id)
  values(v_delivery.tenant_id,v_event.branch_id,v_event.department_id,v_delivery.recipient_profile_id,v_event.event_type,v_delivery.resolved_title,v_delivery.resolved_body,v_delivery.resolved_link_url,'in_app','delivered',v_delivery.priority,v_event.source_module,v_event.source_record_id,v_delivery.id,now(),v_event.id)
  on conflict (event_id,user_profile_id) where event_id is not null do nothing returning id into v_notification;
  if v_notification is null then
    select id into v_notification from notifications where event_id=v_event.id and user_profile_id=v_delivery.recipient_profile_id;
    v_error:='duplicate_suppressed';
  end if;
  v_state:='delivered';
 elsif p_outcome='delivered' then v_state:='delivered';
 elsif p_outcome='blocked_configuration' then v_state:='blocked_configuration';
 elsif p_retryable and v_delivery.attempt_count<v_delivery.max_attempts then
  v_state:='retry_wait';
  -- Exponential backoff with up to 20% jitter, capped at one day.
  v_next:=now()+make_interval(secs=>least(86400,v_delivery.backoff_minutes*60*power(2,v_delivery.attempt_count-1))*(1+random()*0.2));
 else v_state:='failed_terminal'; end if;
 update notification_deliveries set state=v_state,next_attempt_at=coalesce(v_next,next_attempt_at),processing_started_at=null,lease_expires_at=null,worker_id=null,
   provider_identifier=left(p_provider_identifier,64),error_category=v_error,
   delivered_at=case when v_state='delivered' then now() else delivered_at end,
   provider_accepted_at=case when v_state='delivered' and channel<>'in_app' then now() else provider_accepted_at end,
   updated_at=now() where id=p_delivery_id;
 insert into notification_logs(tenant_id,delivery_id,notification_id,channel,status,attempt_number,provider_identifier,error_category,finished_at)
 values(v_delivery.tenant_id,p_delivery_id,v_notification,v_delivery.channel,v_state,v_delivery.attempt_count,left(p_provider_identifier,64),v_error,now());
 return v_state;
end $$;

-- 5d. Recovery: abandoned leases with no attempts left, events stuck in processing.
create function recover_notification_work(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer:=0; v_rows integer;
begin
  if current_user not in ('postgres','service_role') then raise exception 'Recovery is not authorized' using errcode='42501'; end if;
  with stuck as (
    select id from notification_deliveries where state='processing' and lease_expires_at<p_now and attempt_count>=max_attempts
    order by lease_expires_at limit 500 for update skip locked
  ), done as (
    update notification_deliveries d set state='failed_terminal',error_category='lease_expired',processing_started_at=null,lease_expires_at=null,worker_id=null,updated_at=p_now
    from stuck where d.id=stuck.id returning d.id,d.tenant_id,d.channel,d.attempt_count
  ) insert into notification_logs(tenant_id,delivery_id,channel,status,attempt_number,error_category,finished_at)
    select tenant_id,id,channel,'failed_terminal',attempt_count,'lease_expired',p_now from done;
  get diagnostics v_rows=row_count; v_count:=v_count+v_rows;
  update notification_events set status='pending',processing_started_at=null,error_category='recovered_after_stall'
  where id in (select id from notification_events where status='processing' and processing_started_at<p_now-interval '10 minutes' limit 500 for update skip locked);
  get diagnostics v_rows=row_count; v_count:=v_count+v_rows;
  return v_count;
end $$;

-- 5e. In-app delivery entirely in SQL (no network call), bounded, one savepoint per delivery.
create function deliver_in_app_notifications(p_limit integer default 200)
returns integer language plpgsql security definer set search_path=public as $$
declare v_worker uuid:=gen_random_uuid(); v_id uuid; v_state text; v_done integer:=0;
begin
  if current_user not in ('postgres','service_role') or p_limit not between 1 and 1000 then raise exception 'Delivery is not authorized' using errcode='42501'; end if;
  for v_id in
    with candidates as (
      select d.id from notification_deliveries d
      where d.channel='in_app' and d.state in ('pending','scheduled','retry_wait') and d.scheduled_at<=now() and d.next_attempt_at<=now()
        and d.attempt_count<d.max_attempts
      order by d.next_attempt_at,d.id for update skip locked limit p_limit)
    update notification_deliveries d set state='processing',attempt_count=d.attempt_count+1,processing_started_at=now(),
      lease_expires_at=now()+interval '5 minutes',worker_id=v_worker,updated_at=now()
    from candidates c where d.id=c.id returning d.id
  loop
    begin
      v_state:=finish_notification_delivery(v_id,'delivered','jewelos_in_app',null,false,v_worker);
      if v_state='delivered' then v_done:=v_done+1; end if;
    exception when others then
      begin perform finish_notification_delivery(v_id,'failed','jewelos_in_app','in_app_delivery_failed',true,v_worker);
      exception when others then null; end;
    end;
  end loop;
  return v_done;
end $$;

-- 5f. Scheduled detection used by the existing Edge worker: tasks now come from the reminder engine
--     (policy-gated); FMS SLA rows already alerted are excluded BEFORE the limit, so a backlog of old
--     breaches can no longer occupy every batch.
create or replace function detect_scheduled_notification_events(p_limit integer default 100,p_now timestamptz default now())
returns table(task_overdue_events integer,fms_sla_events integer)
language plpgsql security definer set search_path=public as $$
declare v_stage record; v_count_fms integer:=0; v_reminders jsonb;
begin
  if current_user not in ('postgres','service_role') or p_limit not between 1 and 500 then raise exception 'Scheduled detection is not authorized' using errcode='42501'; end if;
  v_reminders:=detect_task_reminders(p_now,p_limit);
  for v_stage in
    select s.*,i.tenant_id,i.branch_id,i.department_id,i.started_by,i.reference_number,i.priority,f.name flow_name,d.name stage_name
    from public.fms_instance_stages s join public.fms_instances i on i.id=s.fms_instance_id join public.fms_stages d on d.id=s.fms_stage_id join public.fms_flows f on f.id=i.fms_flow_id
    where i.status in ('active','overdue') and s.status in ('pending','in_progress','in_review','overdue') and s.planned_datetime<p_now
      and not exists(select 1 from notification_events e where e.tenant_id=i.tenant_id
        and e.idempotency_key=lower('fms_sla_breached:'||s.id||':'||s.planned_datetime::text))
    order by s.planned_datetime,s.id limit p_limit
  loop
    update public.fms_instance_stages set sla_breached=true,status=case when status='pending' then 'overdue'::public.task_status else status end where id=v_stage.id;
    perform public.enqueue_notification_event(v_stage.tenant_id,v_stage.branch_id,v_stage.department_id,'fms_sla_breached','fms',v_stage.id,null,jsonb_build_object('flow_name',v_stage.flow_name,'stage_name',v_stage.stage_name,'reference',v_stage.reference_number,'planned_datetime',v_stage.planned_datetime,'priority',v_stage.priority,'_assigned_user_ids',to_jsonb(v_stage.assigned_to),'_instance_starter_id',v_stage.started_by,'_link_url','/tasks/fms?instance='||v_stage.fms_instance_id),'fms_sla_breached:'||v_stage.id||':'||v_stage.planned_datetime::text,p_now);
    v_count_fms:=v_count_fms+1;
  end loop;
  return query select coalesce((v_reminders->>'overdue')::integer,0),v_count_fms;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Task reminder engine
-- ---------------------------------------------------------------------------------------------
create function notification_ist_time_text(p_at timestamptz,p_now timestamptz)
returns text language sql stable set search_path=public as $$
  select case
    when (p_at at time zone 'Asia/Kolkata')::date=(p_now at time zone 'Asia/Kolkata')::date then 'today at '||to_char(p_at at time zone 'Asia/Kolkata','FMHH12:MI AM')
    when (p_at at time zone 'Asia/Kolkata')::date=(p_now at time zone 'Asia/Kolkata')::date+1 then 'tomorrow at '||to_char(p_at at time zone 'Asia/Kolkata','FMHH12:MI AM')
    else to_char(p_at at time zone 'Asia/Kolkata','DD Mon YYYY, FMHH12:MI AM') end
$$;

create function notification_duration_text(p_minutes integer)
returns text language sql immutable set search_path=public as $$
  select case
    when p_minutes<1 then 'less than a minute'
    when p_minutes=1 then '1 minute'
    when p_minutes<60 then p_minutes||' minutes'
    when p_minutes<120 then '1 hour'||case when p_minutes%60>0 then ' '||(p_minutes%60)||' min' else '' end
    when p_minutes<2880 then (p_minutes/60)||' hours'
    else (p_minutes/1440)||' days' end
$$;

-- Deadline = coalesce(revised_datetime,due_datetime,planned_datetime), the body of task_effective_due_datetime(),
-- written out because that function pins search_path and so is never inlined: only the literal expression
-- lets the planner range-scan idx_task_instances_effective_due / idx_tasks_live_tenant_deadline.
-- Open, employee-actionable task work: not completed/rejected/blocked/in review, not deleted, and
-- not a Tasks mirror of an FMS stage (FMS keeps its own SLA alerts, so a step never alerts twice).
create function detect_task_reminders(p_now timestamptz default now(),p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p notification_policies; r record; v_event uuid; v_key text;
  v_soon integer:=0; v_overdue integer:=0; v_today integer:=0; v_esc integer:=0; v_local_date date; v_batch integer;
begin
  if current_user not in ('postgres','service_role') or p_limit not between 1 and 2000 then raise exception 'Reminder detection is not authorized' using errcode='42501'; end if;
  v_local_date:=(p_now at time zone 'Asia/Kolkata')::date;
  for p in select * from notification_policies where task_reminders_enabled and not delivery_paused
      and reminders_active_from is not null and reminders_active_from<=p_now order by tenant_id loop

    -- Due soon: once per doer and deadline revision, with the real time left.
    if p.due_soon_enabled then
      for r in
        select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
          coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,coalesce(dr.revision,0) rev,a.user_profile_id doer,u.employee_name
        from task_instances t
        join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
        join user_profiles u on u.id=a.user_profile_id and u.tenant_id=t.tenant_id and u.is_login_enabled
          and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')
        left join task_deadline_revisions dr on dr.task_instance_id=t.id
        where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
          and t.deleted_at is null and t.task_type<>'fms'
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>p_now
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now+make_interval(mins=>p.due_soon_minutes)
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=p.reminders_active_from
          and not exists(select 1 from notification_reminder_occurrences o
            where o.occurrence_key='due_soon:'||t.id||':'||coalesce(dr.revision,0)||':'||a.user_profile_id)
          -- An assignment alert sent inside the window already told this person the deadline.
          and not exists(select 1 from notifications n where n.user_profile_id=a.user_profile_id and n.source_record_id=t.id
            and n.event_type in ('task_assigned','task_delegated') and n.created_at>p_now-make_interval(mins=>p.due_soon_minutes))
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

    -- Overdue: once per doer and deadline revision; a late scheduler catches up within a bounded window.
    if p.overdue_enabled then
      for r in
        select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
          coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,coalesce(dr.revision,0) rev,a.user_profile_id doer,u.employee_name
        from task_instances t
        join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
        join user_profiles u on u.id=a.user_profile_id and u.tenant_id=t.tenant_id and u.is_login_enabled
          and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')
        left join task_deadline_revisions dr on dr.task_instance_id=t.id
        where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
          and t.deleted_at is null and t.task_type<>'fms'
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<=p_now
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>greatest(p.reminders_active_from,p_now-make_interval(hours=>p.overdue_catch_up_hours))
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
          'task_overdue:'||v_key,least(p_now,now()));
        update notification_reminder_occurrences set event_id=v_event where occurrence_key=v_key;
        v_overdue:=v_overdue+1;
      end loop;
    end if;

    -- Due today: one morning summary per person per day (after the configured IST time).
    if p.due_today_enabled and (p_now at time zone 'Asia/Kolkata')::time>=p.due_today_local_time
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
          and t.deleted_at is null and t.task_type<>'fms'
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
    if p.escalations_enabled then
      for r in
        -- Late work first (a few hundred rows through the deadline index), materialized so the planner
        -- cannot re-run the task/assignee join once per candidate recipient (measured: 30 s -> ms).
        with late as materialized (
          select t.id,t.tenant_id,t.branch_id,t.department_id,t.title,t.priority,t.created_by,
            coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due
          from task_instances t
          where t.tenant_id=p.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
            and t.deleted_at is null and t.task_type<>'fms'
            and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>greatest(p.reminders_active_from,p_now-make_interval(hours=>p.overdue_catch_up_hours))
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
end $$;

-- Default in-app templates and rules for the new events (existing tenants and every new tenant).
create function seed_task_reminder_notification_rules(p_tenant_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_event text; v_title text; v_body text; v_priority task_priority; v_template uuid;
begin
  for v_event,v_title,v_body,v_priority in values
    ('task_due_today','You have {{task_count}} task(s) due today','{{high_priority_count}} high-priority and {{other_count}} other task(s) are due on {{due_date}}.','medium'::task_priority),
    ('task_due_soon','Task due in {{time_left}}','{{task_title}} is due {{due_at}}.','high'::task_priority),
    ('task_overdue_escalation','Overdue for {{overdue_by}}: {{task_title}}','{{assignee_name}} has not finished this {{priority}} task, due {{due_at}}.','high'::task_priority)
  loop
    if exists(select 1 from notification_rules where tenant_id=p_tenant_id and event_type=v_event) then continue; end if;
    insert into notification_templates(tenant_id,event_type,channel,title_template,body_template,is_active,name,lifecycle)
    values(p_tenant_id,v_event,'in_app',v_title,v_body,true,'Default '||replace(v_event,'_',' '),'active') returning id into v_template;
    insert into notification_rules(tenant_id,event_type,conditions,channels,is_active,name,recipient_rules,channel_templates,delay_minutes,cooldown_minutes,max_attempts,backoff_minutes,priority,lifecycle)
    values(p_tenant_id,v_event,'[]',array['in_app'],true,'Default '||replace(v_event,'_',' '),'[{"type":"assigned_users"}]',jsonb_build_object('in_app',v_template),0,0,3,5,v_priority,'active');
  end loop;
end $$;
do $seed$ declare v_tenant uuid; begin for v_tenant in select id from tenants loop perform seed_task_reminder_notification_rules(v_tenant); end loop; end $seed$;
create function seed_task_reminder_rules_for_new_tenant() returns trigger language plpgsql security definer set search_path=public as $$
begin perform seed_task_reminder_notification_rules(new.id); return new; end $$;
create trigger tenant_task_reminder_notification_rules after insert on tenants for each row execute function seed_task_reminder_rules_for_new_tenant();

-- The overdue template said "due at {{planned_datetime}}" with a raw timestamp; the engine now fills it
-- with readable IST text. Only the untouched default text is upgraded; edited templates are kept.
update notification_templates set body_template='{{assignee_name}}, this {{priority}} task was due {{planned_datetime}}.',updated_at=now()
where event_type='task_overdue' and channel='in_app' and body_template='{{assignee_name}}, this {{priority}} task was due at {{planned_datetime}}.';

-- Process Coordinator automatic reminders go to the doer too. Where the task reminder engine is on
-- for a tenant, it owns doer reminders for Tasks, so the PC job keeps only FMS steps (no double alert).
do $pc$
declare f text; n text;
begin
  f := pg_get_functiondef('public.pc_send_auto_reminders(timestamptz)'::regprocedure);
  n := replace(f, 'where r.coordinator_id is not null and r.due is not null',
    'where r.coordinator_id is not null and r.due is not null'
    || E'\n        and not (r.task_id is not null and public.notification_task_reminders_active(s.tenant_id,p_now))');
  if n = f then raise exception 'pc_send_auto_reminders upgrade failed'; end if;
  execute n;
end $pc$;

-- ---------------------------------------------------------------------------------------------
-- 7. One canonical assignment alert. Both emit_task_notification_event (task_assignment_notification_event)
--    and notify_task_assignment (trg_notify_task_assignment) inserted an inbox row for the same
--    assignment. The canonical trigger now covers both of their cases (new assignment, and an
--    assignment reactivated by UPDATE), re-reads the persisted row after coverage, keeps on-demand
--    self-assignment and bulk-reassignment suppression, links the exact task, and is recorded as a
--    processed canonical event so a later push channel can never add a second inbox row.
--    notify_task_assignment() is kept (unattached) for compatibility.
-- ---------------------------------------------------------------------------------------------
create or replace function emit_task_notification_event()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_task task_instances; v_event_type text; v_resolution record; v_persisted_active boolean;
  v_task_date date; v_today date:=(now() at time zone 'Asia/Kolkata')::date; v_due timestamptz; v_minutes integer;
  v_title text; v_key text; v_event uuid;
begin
  if current_setting('jewelos.bulk_task_reassignment', true) = 'on' then return new; end if;
  if tg_op='UPDATE' and old.is_active then return new; end if;
  select * into v_task from task_instances where id=new.task_instance_id;
  if v_task.id is null or v_task.deleted_at is not null then return new; end if;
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
end $$;

drop trigger if exists trg_notify_task_assignment on task_assignees;
drop trigger task_assignment_notification_event on task_assignees;
create trigger task_assignment_notification_event after insert or update of is_active on task_assignees
for each row when (new.is_active and new.role_at_task='doer') execute function emit_task_notification_event();

-- ---------------------------------------------------------------------------------------------
-- 8. Minute job, owner-run scheduling, and administrator controls
-- ---------------------------------------------------------------------------------------------
create function notification_minute_job()
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_run bigint; v_from timestamptz; v_started timestamptz:=clock_timestamp(); v_rem jsonb:='{}'::jsonb; v_rec integer:=0;
  v_events integer:=0; v_in_app integer:=0; v_batch record; v_n integer;
begin
  if current_user not in ('postgres','service_role') then raise exception 'Notification job is not authorized' using errcode='42501'; end if;
  select processing_from into v_from from notification_scheduler_config where singleton;
  if v_from is null then return jsonb_build_object('skipped','not_scheduled'); end if;
  insert into notification_worker_runs(started_at) values(v_started) returning id into v_run;
  begin
    v_rec:=recover_notification_work(now());
    v_rem:=detect_task_reminders(now(),500);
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
      reminders_created=coalesce((v_rem->>'due_soon')::integer,0)+coalesce((v_rem->>'overdue')::integer,0)+coalesce((v_rem->>'due_today')::integer,0)+coalesce((v_rem->>'escalations')::integer,0),
      events_processed=v_events,in_app_delivered=v_in_app,recovered=v_rec where id=v_run;
  exception when others then
    update notification_worker_runs set finished_at=clock_timestamp(),succeeded=false,error_category=left(sqlstate||' '||sqlerrm,200) where id=v_run;
  end;
  -- Bounded housekeeping: heartbeats for 7 days, reminder occurrences for 90 days.
  delete from notification_worker_runs where id in (select id from notification_worker_runs where started_at<now()-interval '7 days' order by id limit 2000);
  delete from notification_reminder_occurrences where occurrence_key in (select occurrence_key from notification_reminder_occurrences where created_at<now()-interval '90 days' order by created_at limit 2000);
  return jsonb_build_object('reminders',v_rem,'events_processed',v_events,'in_app_delivered',v_in_app,'recovered',v_rec);
end $$;

-- Owner-run (SQL editor, as postgres) after the readiness check. Same shape as schedule_kiara_jobs.
create function schedule_notification_jobs()
returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare v_cron name;
begin
  select n.nspname into v_cron from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.oid=to_regclass('cron.job');
  if v_cron is null then raise exception 'pg_cron is not installed' using errcode='23514'; end if;
  insert into notification_scheduler_config(singleton,processing_from,scheduled_at) values(true,now(),now())
  on conflict (singleton) do update set scheduled_at=now(),unscheduled_at=null;
  execute format('select %I.schedule($1, $2, $3)',v_cron) using 'notification-minute','* * * * *',
    'set statement_timeout = ''50s''; select public.notification_minute_job();';
  return jsonb_build_object('scheduled','notification-minute','processing_from',(select processing_from from notification_scheduler_config));
end $$;

-- Rollback switch: stops the job; tasks, notifications and history are untouched.
create function unschedule_notification_jobs()
returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare v_cron name;
begin
  select n.nspname into v_cron from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.oid=to_regclass('cron.job');
  if v_cron is not null then
    execute format('select %I.unschedule(jobid) from %I.job where jobname=$1',v_cron,v_cron) using 'notification-minute';
  end if;
  update notification_scheduler_config set unscheduled_at=now() where singleton;
  return jsonb_build_object('unscheduled','notification-minute');
end $$;

create function notification_policy_json(p notification_policies)
returns jsonb language sql stable set search_path=public as $$
  select jsonb_build_object('task_reminders_enabled',coalesce(p.task_reminders_enabled,false),'reminders_active_from',p.reminders_active_from,
    'due_today_enabled',coalesce(p.due_today_enabled,true),'due_today_local_time',to_char(coalesce(p.due_today_local_time,time '09:00'),'HH24:MI'),
    'due_soon_enabled',coalesce(p.due_soon_enabled,true),'due_soon_minutes',coalesce(p.due_soon_minutes,30),
    'overdue_enabled',coalesce(p.overdue_enabled,true),'overdue_catch_up_hours',coalesce(p.overdue_catch_up_hours,24),
    'escalations_enabled',coalesce(p.escalations_enabled,false),'escalate_to_coordinator_minutes',coalesce(p.escalate_to_coordinator_minutes,30),
    'escalate_to_creator_minutes',coalesce(p.escalate_to_creator_minutes,120),'native_push_enabled',coalesce(p.native_push_enabled,false),
    'browser_push_enabled',coalesce(p.browser_push_enabled,false),'delivery_paused',coalesce(p.delivery_paused,false),'updated_at',p.updated_at)
$$;

create function get_notification_policy_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); p notification_policies;
begin
  select * into p from notification_policies where tenant_id=a.tenant_id;
  return notification_policy_json(p);
end $$;

create function save_notification_policy_v1(p_policy jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); v_old notification_policies; v_new notification_policies; v_enabled boolean; v_from timestamptz;
begin
  if jsonb_typeof(p_policy)<>'object' then raise exception 'Notification policy is invalid' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_policy) k where k not in ('task_reminders_enabled','due_today_enabled','due_today_local_time',
      'due_soon_enabled','due_soon_minutes','overdue_enabled','overdue_catch_up_hours','escalations_enabled','escalate_to_coordinator_minutes',
      'escalate_to_creator_minutes','delivery_paused')) then
    raise exception 'Notification policy has an unknown setting' using errcode='22023';
  end if;
  select * into v_old from notification_policies where tenant_id=a.tenant_id for update;
  v_enabled:=coalesce((p_policy->>'task_reminders_enabled')::boolean,v_old.task_reminders_enabled,false);
  -- Switching reminders on sets the activation moment: earlier deadlines are never replayed.
  v_from:=case when v_enabled and not coalesce(v_old.task_reminders_enabled,false) then now() else v_old.reminders_active_from end;
  begin
    insert into notification_policies as np(tenant_id,task_reminders_enabled,reminders_active_from,due_today_enabled,due_today_local_time,due_soon_enabled,due_soon_minutes,
      overdue_enabled,overdue_catch_up_hours,escalations_enabled,escalate_to_coordinator_minutes,escalate_to_creator_minutes,delivery_paused,updated_by,updated_at)
    values(a.tenant_id,v_enabled,v_from,
      coalesce((p_policy->>'due_today_enabled')::boolean,v_old.due_today_enabled,true),
      coalesce((p_policy->>'due_today_local_time')::time,v_old.due_today_local_time,time '09:00'),
      coalesce((p_policy->>'due_soon_enabled')::boolean,v_old.due_soon_enabled,true),
      coalesce((p_policy->>'due_soon_minutes')::integer,v_old.due_soon_minutes,30),
      coalesce((p_policy->>'overdue_enabled')::boolean,v_old.overdue_enabled,true),
      coalesce((p_policy->>'overdue_catch_up_hours')::integer,v_old.overdue_catch_up_hours,24),
      coalesce((p_policy->>'escalations_enabled')::boolean,v_old.escalations_enabled,false),
      coalesce((p_policy->>'escalate_to_coordinator_minutes')::integer,v_old.escalate_to_coordinator_minutes,30),
      coalesce((p_policy->>'escalate_to_creator_minutes')::integer,v_old.escalate_to_creator_minutes,120),
      coalesce((p_policy->>'delivery_paused')::boolean,v_old.delivery_paused,false),a.id,now())
    on conflict (tenant_id) do update set task_reminders_enabled=excluded.task_reminders_enabled,reminders_active_from=excluded.reminders_active_from,
      due_today_enabled=excluded.due_today_enabled,due_today_local_time=excluded.due_today_local_time,due_soon_enabled=excluded.due_soon_enabled,
      due_soon_minutes=excluded.due_soon_minutes,overdue_enabled=excluded.overdue_enabled,overdue_catch_up_hours=excluded.overdue_catch_up_hours,
      escalations_enabled=excluded.escalations_enabled,escalate_to_coordinator_minutes=excluded.escalate_to_coordinator_minutes,
      escalate_to_creator_minutes=excluded.escalate_to_creator_minutes,delivery_paused=excluded.delivery_paused,updated_by=excluded.updated_by,updated_at=excluded.updated_at
    returning * into v_new;
  exception when invalid_text_representation or check_violation or datetime_field_overflow or invalid_datetime_format then
    raise exception 'Notification policy value is out of range' using errcode='22023';
  end;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'notification_policy_updated','notification_policies',a.tenant_id,notification_policy_json(v_old),notification_policy_json(v_new));
  return notification_policy_json(v_new);
end $$;

-- Dry run before switching reminders on: counts only, nothing is written.
create function preview_task_reminder_activation_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_actor user_profiles:=assert_notification_admin(); v_now timestamptz:=now(); v_today date:=(now() at time zone 'Asia/Kolkata')::date; v jsonb;
begin
  with open_work as (
    select t.id,t.priority,coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,a.user_profile_id doer,
      (u.is_login_enabled and coalesce(u.account_status,'active')='active' and u.working_status not in ('inactive','resigned')) reachable
    from task_instances t
    join task_assignees a on a.task_instance_id=t.id and a.is_active and a.role_at_task='doer' and a.completed_at is null
    join user_profiles u on u.id=a.user_profile_id
    where t.tenant_id=v_actor.tenant_id and t.status not in ('completed','rejected') and t.status in ('pending','in_progress','overdue')
      and t.deleted_at is null and t.task_type<>'fms')
  select jsonb_build_object(
    'open_assignments',count(*),
    'open_tasks',count(distinct id),
    'overdue_now',count(distinct id) filter (where due<v_now),
    'overdue_now_not_reminded',count(*) filter (where due<v_now),
    'due_later_today',count(*) filter (where due>=v_now and (due at time zone 'Asia/Kolkata')::date=v_today),
    'due_next_7_days',count(*) filter (where due>=v_now and due<v_now+interval '7 days'),
    'recipients',count(distinct doer) filter (where reachable),
    'unreachable_recipients',count(distinct doer) filter (where not reachable),
    'estimated_due_soon_today',count(*) filter (where reachable and due>=v_now and (due at time zone 'Asia/Kolkata')::date=v_today),
    'estimated_overdue_today',count(*) filter (where reachable and due>=v_now and (due at time zone 'Asia/Kolkata')::date=v_today),
    'estimated_daily_summaries',count(distinct doer) filter (where reachable and (due at time zone 'Asia/Kolkata')::date=v_today),
    'pending_events_before_scheduler',(select count(*) from notification_events e where e.tenant_id=v_actor.tenant_id and e.status='pending'
       and e.occurred_at<coalesce((select processing_from from notification_scheduler_config where singleton),'infinity'::timestamptz)))
  into v from open_work;
  return v;
end $$;

create function get_notification_health_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); c notification_scheduler_config; v_last notification_worker_runs; v_ok timestamptz;
begin
  select * into c from notification_scheduler_config where singleton;
  select * into v_last from notification_worker_runs order by id desc limit 1;
  select max(started_at) into v_ok from notification_worker_runs where succeeded and started_at>now()-interval '7 days';
  return jsonb_build_object(
    'scheduled',c.scheduled_at is not null and c.unscheduled_at is null,'processing_from',c.processing_from,
    'last_run_at',v_last.started_at,'last_run_succeeded',v_last.succeeded,'last_error',v_last.error_category,'last_success_at',v_ok,
    'stalled',c.scheduled_at is not null and c.unscheduled_at is null and coalesce(v_ok,'-infinity'::timestamptz)<now()-interval '5 minutes',
    'events_today',(select count(*) from notification_events where tenant_id=a.tenant_id and occurred_at>=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
    'pending_events',(select count(*) from notification_events where tenant_id=a.tenant_id and status in ('pending','processing')),
    'oldest_pending_event_at',(select min(occurred_at) from notification_events where tenant_id=a.tenant_id and status in ('pending','processing')
      and occurred_at>=coalesce(c.processing_from,'-infinity'::timestamptz)),
    'backlog_before_scheduler',(select count(*) from notification_events where tenant_id=a.tenant_id and status='pending' and c.processing_from is not null and occurred_at<c.processing_from),
    'failed_events',(select count(*) from notification_events where tenant_id=a.tenant_id and status='failed'),
    'deliveries',(select coalesce(jsonb_object_agg(channel||':'||state,n),'{}') from (select channel,state,count(*) n from notification_deliveries
      where tenant_id=a.tenant_id and (state not in ('delivered','cancelled') or updated_at>now()-interval '1 day') group by channel,state) d),
    'policy',(select notification_policy_json(p) from notification_policies p where p.tenant_id=a.tenant_id));
end $$;

-- Administrator recovery: retry one failed event, or expire a historic backlog (never delivered).
create function retry_notification_event_v1(p_event_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); v_old notification_events;
begin
  select * into v_old from notification_events where id=p_event_id and tenant_id=a.tenant_id for update;
  if v_old.id is null or v_old.status<>'failed' then raise exception 'Event is not eligible for retry' using errcode='23514'; end if;
  update notification_events set status='pending',processed_at=null,processing_started_at=null,error_category=null,
    occurred_at=greatest(occurred_at,coalesce((select processing_from from notification_scheduler_config where singleton),occurred_at)) where id=p_event_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'notification_event_manual_retry','notification_events',p_event_id,jsonb_build_object('status',v_old.status,'error_category',v_old.error_category),jsonb_build_object('status','pending'));
end $$;

create function expire_notification_backlog_v1(p_before timestamptz)
returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles:=assert_notification_admin(); v_count integer;
begin
  if p_before is null or p_before>now() then raise exception 'Backlog cut-off is invalid' using errcode='22023'; end if;
  update notification_events set status='expired',processed_at=now(),error_category='expired_before_activation'
  where tenant_id=a.tenant_id and status in ('pending','failed') and occurred_at<p_before;
  get diagnostics v_count=row_count;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'notification_backlog_expired','notification_events',a.tenant_id,jsonb_build_object('before',p_before,'events',v_count));
  return v_count;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 9. Grants: workers are server-only; administrator RPCs check notifications.manage inside.
-- ---------------------------------------------------------------------------------------------
revoke all on function notification_task_reminders_active(uuid,timestamptz),task_deadline_revision_bump(),
  notification_delivery_still_relevant(notification_events,uuid,timestamptz),
  process_notification_events(integer,timestamptz),claim_notification_deliveries(integer,uuid,integer,text[]),
  finish_notification_delivery(uuid,text,text,text,boolean,uuid),recover_notification_work(timestamptz),
  deliver_in_app_notifications(integer),detect_task_reminders(timestamptz,integer),notification_ist_time_text(timestamptz,timestamptz),
  notification_duration_text(integer),seed_task_reminder_notification_rules(uuid),seed_task_reminder_rules_for_new_tenant(),
  notification_minute_job(),schedule_notification_jobs(),unschedule_notification_jobs(),notification_policy_json(notification_policies),
  get_notification_policy_v1(),save_notification_policy_v1(jsonb),preview_task_reminder_activation_v1(),get_notification_health_v1(),
  retry_notification_event_v1(uuid),expire_notification_backlog_v1(timestamptz)
from public,anon,authenticated,service_role;
grant execute on function process_notification_events(integer,timestamptz),claim_notification_deliveries(integer,uuid,integer,text[]),
  finish_notification_delivery(uuid,text,text,text,boolean,uuid),recover_notification_work(timestamptz),detect_task_reminders(timestamptz,integer)
to service_role;
grant execute on function get_notification_policy_v1(),save_notification_policy_v1(jsonb),preview_task_reminder_activation_v1(),
  get_notification_health_v1(),retry_notification_event_v1(uuid),expire_notification_backlog_v1(timestamptz)
to authenticated;
alter function schedule_notification_jobs() owner to postgres;
alter function unschedule_notification_jobs() owner to postgres;

notify pgrst,'reload schema';
