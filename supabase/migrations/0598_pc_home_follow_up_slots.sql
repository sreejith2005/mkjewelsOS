-- 0598: Process Coordinator Home and follow-up slots (owner brief 2026-12-22).
--
-- A Process Coordinator (PC) follows up the work of the departments they supervise. Home now
-- shows a PC their own work and the supervised work together, by type (Daily Checklist,
-- Delegation, FMS) and by tab (Today, Overdue, Pending, Overall), and asks for up to three
-- follow-ups a day per item: morning, afternoon and evening.
--
-- Follow-up slots (the same rule is in @jewelos/core `pcFollowUpSlots`, kept in step by the
-- shared cases in 0598's pgTAP test and pcHome.test.ts):
--   morning 09:00-13:00, afternoon 13:00-17:00, evening 17:00-21:00, in the company timezone.
--   On the due day only the slots that open before the due time apply (morning always:
--   due at 3 pm -> morning and afternoon). Every day the work stays overdue -> all three.
--   Before the due day nothing is required. A slot is not required when it closed before the
--   PC started supervising the work, or when the work was completed before the slot closed.
--   A slot counts once it has opened. It is done when the PC recorded a follow-up on that work
--   that day between the end of the previous slot and the end of this one (anything before
--   13:00 is morning, anything from 17:00 is evening).
--
-- Nothing here grants access to work or changes work. "Followed up" (follow_up) records that
-- the PC spoke to the doer; it sends no notification.
set search_path = public, extensions;

-- 1. "Followed up": a new follow-up action, recorded through pc_record_activity_v1.
alter table supervision_activities drop constraint supervision_activities_action_check;
alter table supervision_activities add constraint supervision_activities_action_check
  check (action in ('reminder','remark','progress_request','flag','escalate','resolve_escalation','schedule_follow_up','auto_reminder','follow_up'));

-- Same body as 0497 with 'follow_up' allowed.
create or replace function pc_record_activity_v1(p_task_id uuid,p_stage_id uuid,p_doer_id uuid,p_action text,p_remark text default null,p_next_follow_up_at timestamptz default null)
returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles; w record; v_key uuid:=coalesce(p_task_id,p_stage_id); v_manage boolean; v_doers uuid[]; v_doer uuid;
  v_remark text:=nullif(btrim(coalesce(p_remark,'')),''); v_event uuid; v_link text; v_recipients uuid[]; v_count integer:=0;
begin
  a:=assert_reporting_actor();
  select * into w from pc_work_access(p_task_id,p_stage_id);
  if p_action is null or p_action not in ('reminder','remark','progress_request','flag','escalate','resolve_escalation','schedule_follow_up','follow_up') then
    raise exception 'Follow-up action is invalid' using errcode='22023'; end if;
  if p_action in ('remark','flag','escalate') and v_remark is null then raise exception 'Enter a remark' using errcode='22023'; end if;
  if v_remark is not null and length(v_remark)>1000 then raise exception 'Remark is too long (1000 characters at most)' using errcode='22023'; end if;
  if p_action='schedule_follow_up' and (p_next_follow_up_at is null or p_next_follow_up_at<=now() or p_next_follow_up_at>now()+interval '90 days') then
    raise exception 'Choose a follow-up time in the next 90 days' using errcode='22023'; end if;
  v_manage:=has_permission('supervision.manage');
  -- The doers this actor may follow up: their own supervised doers; a manager, any active doer.
  v_doers:=array(select distinct s.doer_id from work_supervisions s where coalesce(s.task_instance_id,s.fms_instance_stage_id)=v_key
    and s.ended_at is null and (s.coordinator_id=a.id or (v_manage and (s.doer_id<>a.id))) and (p_doer_id is null or s.doer_id=p_doer_id));
  if cardinality(v_doers)=0 then raise exception 'You do not supervise this work' using errcode='42501'; end if;
  if p_action='resolve_escalation' and not coalesce((select x.action='escalate' from supervision_activities x
      where coalesce(x.task_instance_id,x.fms_instance_stage_id)=v_key and x.action in ('escalate','resolve_escalation') order by x.created_at desc limit 1),false) then
    raise exception 'There is no open escalation' using errcode='22023'; end if;
  if p_action in ('reminder','progress_request') and exists(select 1 from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=v_key
      and x.actor_id=a.id and x.action in ('reminder','progress_request') and x.doer_id=any(v_doers) and x.created_at>now()-interval '10 minutes') then
    raise exception 'A reminder was sent in the last 10 minutes' using errcode='22023'; end if;
  v_link:=case when p_task_id is not null then '/tasks?task_id='||p_task_id else '/tasks/fms?instance='||w.instance_id||'&stage='||p_stage_id end;
  foreach v_doer in array v_doers loop
    v_event:=null;
    if p_action in ('reminder','progress_request') then
      v_event:=pc_notify(w.tenant_id,array[v_doer],
        case when p_action='reminder' then 'Reminder from '||a.employee_name||': ' else 'Progress update requested: ' end||coalesce(w.title,'work'),
        coalesce(v_remark,case when p_action='reminder' then 'Please complete this work.' else 'Please add a progress update on this work.' end),
        v_link,v_key,'pc:'||p_action||':'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
    elsif p_action='escalate' then
      v_recipients:=array_remove(array[w.creator_id,(select d.head_id from user_profiles u join departments d on d.id=u.department_id where u.id=v_doer)]
        ||pc_supervision_managers(w.tenant_id),a.id);
      v_event:=pc_notify(w.tenant_id,v_recipients,'Escalated by '||a.employee_name||': '||coalesce(w.title,'work'),v_remark,v_link,v_key,
        'pc:escalate:'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
    end if;
    insert into supervision_activities(tenant_id,task_instance_id,fms_instance_stage_id,doer_id,actor_id,action,remark,next_follow_up_at,notification_event_id)
    values(w.tenant_id,p_task_id,p_stage_id,v_doer,a.id,p_action,v_remark,case when p_action='schedule_follow_up' then p_next_follow_up_at end,v_event);
    v_count:=v_count+1;
  end loop;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(w.tenant_id,a.id,'supervision_'||p_action,'process_coordinators',v_key,
    jsonb_build_object('doers',to_jsonb(v_doers),'remark',v_remark,'next_follow_up_at',p_next_follow_up_at,
      'work',case when p_task_id is not null then 'task' else 'fms_stage' end));
  perform emit_tenant_realtime_event(w.tenant_id,'tasks');
  return v_count;
end $$;

-- 2. The slot rule.
-- The actions that count as a PC follow-up for a slot (never automatic reminders, plans or resolutions).
create function pc_follow_up_counts(p_action text)
returns boolean language sql immutable as $$
  select p_action in ('follow_up','reminder','progress_request','remark','flag','escalate')
$$;

-- The slot a follow-up made at p_at counts for.
create function pc_follow_up_slot_of(p_at timestamptz,p_tz text)
returns text language sql stable as $$
  select case when (p_at at time zone p_tz)::time<time '13:00' then 'morning'
    when (p_at at time zone p_tz)::time<time '17:00' then 'afternoon' else 'evening' end
$$;

-- The slots required on p_day for work due at p_due (company timezone p_tz).
create function pc_follow_up_slots_due(p_due timestamptz,p_day date,p_tz text)
returns text[] language sql stable as $$
  select case
    when p_due is null or p_day is null then '{}'::text[]
    when p_day>(p_due at time zone p_tz)::date then array['morning','afternoon','evening']
    when p_day<(p_due at time zone p_tz)::date then '{}'::text[]
    else array_remove(array['morning',
      case when (p_due at time zone p_tz)::time>time '13:00' then 'afternoon' end,
      case when (p_due at time zone p_tz)::time>time '17:00' then 'evening' end],null) end
$$;

-- Every required slot from p_from to p_to (dates) that has opened by now, with the window in
-- which a follow-up counts for it.
create function pc_follow_up_slot_plan(p_due timestamptz,p_since timestamptz,p_done timestamptz,p_from date,p_to date,p_tz text)
returns table(slot_day date,slot text,opens_at timestamptz,closes_at timestamptz,window_from timestamptz,window_to timestamptz)
language sql stable as $$
  select x.slot_day,x.slot,x.opens_at,x.closes_at,x.window_from,x.window_to
  from (
    select d.slot_day,s.slot,s.ord,
      (d.slot_day+s.opens) at time zone p_tz opens_at,(d.slot_day+s.closes) at time zone p_tz closes_at,
      (d.slot_day+s.wfrom) at time zone p_tz window_from,(d.slot_day+s.wto) at time zone p_tz window_to
    from (select g::date as slot_day from generate_series(greatest(p_from,(p_due at time zone p_tz)::date),p_to,interval '1 day') g) d
    cross join (values
      ('morning',1,interval '9 hours',interval '13 hours',interval '0 hours',interval '13 hours'),
      ('afternoon',2,interval '13 hours',interval '17 hours',interval '13 hours',interval '17 hours'),
      ('evening',3,interval '17 hours',interval '21 hours',interval '17 hours',interval '24 hours')) s(slot,ord,opens,closes,wfrom,wto)
    where p_due is not null and s.slot=any(pc_follow_up_slots_due(p_due,d.slot_day,p_tz))
  ) x
  where x.opens_at<=now() and x.closes_at>coalesce(p_since,'-infinity'::timestamptz) and x.closes_at<=coalesce(p_done,'infinity'::timestamptz)
  order by x.slot_day,x.ord
$$;

-- 3. Home for a Process Coordinator: their own work and the work they supervise.
create function get_pc_home_work_v1(p_view text default 'today',p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; tz text; v_now timestamptz:=now(); v_today date; v_day_start timestamptz; v_day_end timestamptz;
  v_is_pc boolean; v_result jsonb;
begin
  perform assert_module_access('home');
  a:=assert_reporting_actor();
  if p_view is null or p_view not in ('today','overdue','pending','overall') or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  select coalesce(t.timezone,'Asia/Kolkata') into tz from tenants t where t.id=a.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode='42501'; end if;
  v_today:=(v_now at time zone tz)::date; v_day_start:=v_today::timestamp at time zone tz; v_day_end:=(v_today+1)::timestamp at time zone tz;
  v_is_pc:=pc_is_process_coordinator(a.id)
    or exists(select 1 from pc_responsibilities r where r.coordinator_id=a.id and r.revoked_at is null)
    or exists(select 1 from work_supervisions w where w.coordinator_id=a.id and w.ended_at is null);
  if not v_is_pc then
    return jsonb_build_object('isCoordinator',false,'view',p_view,'timezone',tz,'today',v_today);
  end if;

  with sup as materialized (
    select coalesce(w.task_instance_id,w.fms_instance_stage_id) wid,w.doer_id,w.department_id,w.assigned_at
    from work_supervisions w where w.tenant_id=a.tenant_id and w.coordinator_id=a.id and w.ended_at is null
  ), own as materialized (
    select ta.task_instance_id wid from task_assignees ta
    where ta.user_profile_id=a.id and ta.is_active and (ta.role_at_task='doer' or ta.role_at_task is null)
    union
    select v.id from fms_instance_stages v where a.id=any(v.assigned_to)
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or v.actual_datetime>=v_day_start)
  ), keys as materialized (select wid from sup union select wid from own),
  work as materialized (
    select t.id wid,'task'::text kind,
      case t.task_type::text when 'checklist' then 'checklist' when 'fms' then 'fms' else 'delegation' end category,
      t.id task_id,null::uuid stage_id,null::uuid instance_id,t.title,null::text reference_number,
      coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,t.status::text status,t.priority::text priority,t.actual_datetime done_at
    from task_instances t join keys k on k.wid=t.id
    where t.tenant_id=a.tenant_id and t.deleted_at is null
      and (t.status::text not in ('completed','rejected') or (t.status::text='completed' and t.actual_datetime>=v_day_start))
    union all
    select v.id,'fms','fms',null,v.id,fi.id,concat(ff.name,' · ',st.name),fi.reference_number,v.planned_datetime,v.status::text,fi.priority::text,v.actual_datetime
    from fms_instance_stages v join keys k on k.wid=v.id join fms_instances fi on fi.id=v.fms_instance_id
      join fms_stages st on st.id=v.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id
    where fi.tenant_id=a.tenant_id and fi.status::text<>'cancelled' and st.step_type in ('task','approval','form')
      and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or (v.status::text='completed' and v.actual_datetime>=v_day_start))
  ), shaped as materialized (
    select w.*,
      exists(select 1 from own o where o.wid=w.wid) mine,
      exists(select 1 from sup s where s.wid=w.wid) supervised,
      case when w.status='completed' then 'done' when w.due is null then 'no_date'
        when w.status='overdue' or w.due<v_now then 'overdue' when w.due<v_day_end then 'today' else 'upcoming' end bucket,
      case when w.status<>'completed' then null when w.done_at is null then 'untimed' when w.due is null or w.done_at<=w.due then 'on_time' else 'late' end result,
      case when w.due is not null and w.status<>'completed' then greatest(v_today-(w.due at time zone tz)::date,0) end days_late,
      (select min(s.assigned_at) from sup s where s.wid=w.wid) supervised_since,
      (select string_agg(distinct u.employee_name,', ') from sup s join user_profiles u on u.id=s.doer_id where s.wid=w.wid) doer_names,
      (select array_agg(distinct s.doer_id) from sup s where s.wid=w.wid) doer_ids,
      (select string_agg(distinct d.name,', ') from sup s join departments d on d.id=s.department_id where s.wid=w.wid) department_names,
      coalesce((select array_agg(distinct pc_follow_up_slot_of(x.created_at,tz)) from supervision_activities x
        where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid and x.actor_id=a.id and pc_follow_up_counts(x.action)
          and x.created_at>=v_day_start and x.created_at<v_day_end),'{}'::text[]) followed_slots,
      (select max(x.created_at) from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid
        and x.actor_id is not null and pc_follow_up_counts(x.action)) last_follow_up_at
    from work w
  ), planned as materialized (
    -- Today's required slots for supervised work, and whether each was followed up.
    select s.wid,p.slot,p.slot=any(s.followed_slots) done
    from shaped s cross join lateral pc_follow_up_slot_plan(s.due,s.supervised_since,s.done_at,v_today,v_today,tz) p
    where s.supervised
  ), viewed as (
    select s.* from shaped s
    where case p_view when 'today' then s.bucket in ('overdue','today','done') when 'overdue' then s.bucket='overdue'
      when 'pending' then s.bucket in ('today','upcoming','no_date') else true end
  ), numbered as (
    select v.*,row_number() over(partition by v.category order by
      case v.bucket when 'overdue' then 0 when 'today' then 1 when 'upcoming' then 2 when 'no_date' then 3 else 4 end,
      (v.priority='high') desc,v.due asc nulls last,v.wid) position
    from viewed v
  )
  select jsonb_build_object(
    'isCoordinator',true,'view',p_view,'timezone',tz,'today',v_today,'generatedAt',v_now,
    'tabs',(select jsonb_build_object(
      'today',count(*) filter(where bucket in ('overdue','today','done')),'overdue',count(*) filter(where bucket='overdue'),
      'pending',count(*) filter(where bucket in ('today','upcoming','no_date')),'overall',count(*)) from shaped),
    -- Today's EM figures: work due today or still open from before, and what was completed today.
    'summary',(select jsonb_build_object(
      'total',count(*),'done',count(*) filter(where bucket='done'),'on_time',count(*) filter(where result='on_time'),
      'late',count(*) filter(where result='late'),'untimed',count(*) filter(where result='untimed'),
      'pending',count(*) filter(where bucket='today'),'overdue',count(*) filter(where bucket='overdue'),
      'mine',count(*) filter(where mine),'supervised',count(*) filter(where supervised))
      from shaped where bucket in ('overdue','today','done')),
    'slots',(select jsonb_build_object('due',count(*),'done',count(*) filter(where done)) from planned),
    'categories',(select jsonb_object_agg(c.category,jsonb_build_object(
        'total',(select count(*) from viewed v where v.category=c.category),
        'overdue',(select count(*) from viewed v where v.category=c.category and v.bucket='overdue')))
      from (values ('checklist'),('delegation'),('fms')) c(category)),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('work_id',n.wid,'kind',n.kind,'category',n.category,'task_id',n.task_id,'stage_id',n.stage_id,
        'instance_id',n.instance_id,'title',n.title,'reference_number',n.reference_number,'due',n.due,'status',n.status,'priority',n.priority,
        'done_at',n.done_at,'bucket',n.bucket,'result',n.result,'days_late',n.days_late,'mine',n.mine,'supervised',n.supervised,
        'supervised_since',n.supervised_since,'doer_ids',coalesce(to_jsonb(n.doer_ids),'[]'::jsonb),'doer_names',n.doer_names,
        'department_names',n.department_names,'followed_slots',to_jsonb(n.followed_slots),'last_follow_up_at',n.last_follow_up_at)
        order by n.category,n.position)
      from numbered n where n.position<=p_limit),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- 4. Follow-up slots in the Supervision report: per Process Coordinator, for the supervised
--    work in the period (the same rows and attribution as get_supervision_dashboard_v1).
create function get_pc_follow_up_slots_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path=public set plan_cache_mode=force_custom_plan as $$
declare c jsonb; tz text; v_from date; v_to date; v_coord uuid; v_result jsonb;
begin
  c:=supervision_context_v1(p_context);
  tz:=c->>'timezone'; v_from:=(c->>'from')::date; v_to:=least((c->>'to')::date,(now() at time zone tz)::date);
  v_coord:=nullif(c->>'coordinator_id','')::uuid;
  with f as materialized (select * from supervision_assignments_v1(c,false) where bucket<>'excluded'),
  items as materialized (
    select f.work_id,x.coordinator_id,min(f.due) due,min(f.done_at) done_at,min(f.supervised_since) since
    from f cross join lateral unnest(f.coordinator_ids) x(coordinator_id)
    where v_coord is null or x.coordinator_id=v_coord
    group by f.work_id,x.coordinator_id
  ), plan as materialized (
    select i.work_id,i.coordinator_id,p.closes_at,
      exists(select 1 from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.work_id
        and x.actor_id=i.coordinator_id and pc_follow_up_counts(x.action) and x.created_at>=p.window_from and x.created_at<p.window_to) done
    from items i cross join lateral pc_follow_up_slot_plan(i.due,i.since,i.done_at,v_from,v_to,tz) p
    where v_to>=v_from
  ), pcs as (
    select p.coordinator_id,u.employee_name coordinator_name,count(*)::int due,count(*) filter(where p.done)::int done,
      count(*) filter(where not p.done and p.closes_at<=now())::int missed,count(*) filter(where not p.done and p.closes_at>now())::int open
    from plan p join user_profiles u on u.id=p.coordinator_id group by p.coordinator_id,u.employee_name
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object('due',count(*),'done',count(*) filter(where done),
      'missed',count(*) filter(where not done and closes_at<=now()),'open',count(*) filter(where not done and closes_at>now())) from plan),
    'coordinators',coalesce((select jsonb_agg(jsonb_build_object('coordinator_id',p.coordinator_id,'coordinator_name',p.coordinator_name,
      'due',p.due,'done',p.done,'missed',p.missed,'open',p.open) order by p.missed desc,p.coordinator_name) from pcs p),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

revoke all on function pc_follow_up_counts(text),pc_follow_up_slots_due(timestamptz,date,text),
  pc_follow_up_slot_plan(timestamptz,timestamptz,timestamptz,date,date,text),pc_follow_up_slot_of(timestamptz,text) from public,anon,authenticated,service_role;
revoke all on function get_pc_home_work_v1(text,integer),get_pc_follow_up_slots_v1(jsonb) from public,anon,service_role;
grant execute on function get_pc_home_work_v1(text,integer),get_pc_follow_up_slots_v1(jsonb) to authenticated;

notify pgrst, 'reload schema';
