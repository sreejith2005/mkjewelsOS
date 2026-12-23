-- 0599: Delegation review by the person who delegated; Process Coordinator follow-ups with a note,
-- revised dates, and the "All" lists (owner brief 2026-12-22, second round).
--
-- 1. Review. Since 0439 the first In Loop person reviewed completed work, so a Process Coordinator put
--    In Loop to follow up was asked to approve it. The owner's rule: In Loop people (PCs included) only
--    watch and follow up. A completed delegated task waits for review by the person who delegated it
--    (task_instances.created_by), unless they are one of its doers. The work counts as completed as soon
--    as the doer completes it; the review only confirms it (or returns it for rework, as before).
--    Checklist tasks need no review. Admins keep the override with a note.
-- 2. Follow-ups. "Followed up" needs a note (what was done); its time is the time it is saved.
-- 3. Revise. A PC who supervises a delegated task can move its due date on the doer's request, with a
--    reason. The revision is counted, the delegator and the doers are notified, and it counts as a
--    follow-up for the current slot.
-- 4. Lists. One internal row source (pc_work_rows_v1) feeds Home (get_pc_home_work_v1) and the new
--    "All" list per type (get_pc_work_list_v1: FMS by workflow and step, everything by person).
-- 5. Report. get_pc_follow_up_slots_v1 also counts follow-ups, tasks followed up and revisions.
set search_path = public, extensions;

-- ------------------------------------------------------------------------------------- 1. review
create function task_review_status_for(p_task_id uuid,p_type task_type,p_creator uuid,p_current text,p_deleted timestamptz)
returns text language sql stable security definer set search_path=public as $$
  select case
    when p_current in ('verified','rejected') then p_current
    when p_deleted is null and p_type='delegation' and p_creator is not null
      and not exists(select 1 from task_assignees a where a.task_instance_id=p_task_id and a.user_profile_id=p_creator
        and a.is_active and coalesce(a.role_at_task,'doer')='doer') then 'pending'
    else 'not_required' end
$$;

create function normalize_task_review()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  -- Recorded history is left alone: work inserted already finished, and edits that do not touch the
  -- status, the review state, the type or the author.
  if tg_op='INSERT' and new.status in ('completed','rejected') then return new; end if;
  if tg_op='UPDATE' and old.status is not distinct from new.status and old.verification_status is not distinct from new.verification_status
    and old.task_type is not distinct from new.task_type and old.created_by is not distinct from new.created_by
    and old.deleted_at is not distinct from new.deleted_at then return new; end if;
  new.verification_status:=task_review_status_for(new.id,new.task_type,new.created_by,new.verification_status,new.deleted_at);
  return new;
end $$;
-- Named to run after the other BEFORE triggers, so guards see the change they were asked for.
create trigger task_instances_zz_review_by_delegator before insert or update on task_instances
  for each row execute function normalize_task_review();

create or replace function public.verify_recurring_task_with_audit(p_task_id uuid,p_decision text,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_actor public.user_profiles; v_task public.task_instances; named_reviewer boolean; prior text:=current_setting('jewelos.task_review_id',true);
begin
  perform public.assert_module_access('tasks');
  select * into v_actor from current_profile() where auth_user_id = auth.uid();
  select * into v_task from public.task_instances where id = p_task_id for update;
  -- The reviewer is the person who delegated the task (0599); In Loop people do not review.
  named_reviewer := v_task.created_by=v_actor.id and not exists(select 1 from task_assignees a
    where a.task_instance_id=p_task_id and a.user_profile_id=v_actor.id and a.is_active and coalesce(a.role_at_task,'doer')='doer');
  if not coalesce(named_reviewer,false) then perform public.org_assert_task_in_my_scope(p_task_id); end if;
  if v_actor.id is null or not public.current_profile_is_active() or v_task.id is null
    or v_task.tenant_id <> v_actor.tenant_id or v_task.deleted_at is not null or v_task.task_type not in ('delegation','checklist')
    or not (v_actor.user_role in ('super_admin','admin') or coalesce(named_reviewer,false)) then
    raise exception 'Recurring task verification denied' using errcode = '42501';
  end if;
  if v_task.status <> 'completed' or v_task.verification_status not in ('pending','rejected') then
    raise exception 'Only completed tasks awaiting verification can be reviewed' using errcode = '23514';
  end if;
  if p_decision is null or p_decision not in ('verified','rejected') then raise exception 'Verification decision is invalid' using errcode = '22023'; end if;
  if v_actor.user_role in ('super_admin','admin') and not coalesce(named_reviewer,false)
    and nullif(btrim(p_note),'') is null then raise exception 'An admin override note is required' using errcode = '22023'; end if;
  if p_decision = 'rejected' and nullif(btrim(p_note),'') is null then raise exception 'A rejection note is required' using errcode = '22023'; end if;

  perform set_config('jewelos.task_review_id',p_task_id::text,true);
  if p_decision = 'rejected' then
    update public.task_instances set verification_status='rejected',verified_by=v_actor.id,verified_at=now(),
      verification_note=nullif(btrim(p_note),''),status='rejected',actual_datetime=null,
      completed_by=null,completion_mode=null,completion_delay_minutes=null,on_time_status=null,
      updated_by=v_actor.id,updated_at=now() where id=p_task_id;
    update public.task_assignees set completed_at=null where task_instance_id=p_task_id and is_active;
    insert into public.notifications(tenant_id,user_profile_id,event_type,title,message,link_url)
    select v_actor.tenant_id,a.user_profile_id,'recurring_task_rejected','Task returned for rework',
      v_task.title||' was rejected: '||btrim(p_note),'/tasks?task_id='||p_task_id::text
    from public.task_assignees a where a.task_instance_id=p_task_id and a.is_active;
  else
    update public.task_instances set verification_status='verified',verified_by=v_actor.id,verified_at=now(),
      verification_note=nullif(btrim(p_note),''),updated_by=v_actor.id,updated_at=now() where id=p_task_id;
  end if;

  insert into public.audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(v_actor.tenant_id,v_actor.id,'recurring_task_'||p_decision,'recurring_todo',p_task_id,
    jsonb_build_object('verification_status',v_task.verification_status,'status',v_task.status),
    jsonb_build_object('verification_status',p_decision,'note',nullif(btrim(p_note),''),
      'admin_override',v_actor.user_role in ('super_admin','admin') and not coalesce(named_reviewer,false)));
  perform set_config('jewelos.task_review_id',coalesce(prior,''),true);
end;
$$;

-- Open work and completed work still waiting for review follow the new rule. Verified and returned
-- work keeps its history.
update task_instances t set verification_status=task_review_status_for(t.id,t.task_type,t.created_by,t.verification_status,t.deleted_at)
where t.deleted_at is null and t.task_type in ('delegation','checklist') and t.verification_status not in ('verified','rejected')
  and (t.status not in ('completed','rejected') or t.verification_status='pending')
  and t.verification_status is distinct from task_review_status_for(t.id,t.task_type,t.created_by,t.verification_status,t.deleted_at);

-- "Delegated by you": completed work waiting for your review, whatever its age.
create or replace function public.get_my_delegated_work(p_completed_days integer default 7,p_limit integer default 40)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  actor user_profiles := current_profile();
  v_days integer := least(greatest(coalesce(p_completed_days, 7), 1), 60);
  v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 200);
  v_result jsonb;
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active task author is required' using errcode = '42501';
  end if;

  with mine as (
    select t.id, t.title, t.status, t.priority, t.actual_datetime, t.verification_status,
      coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as due,
      (select string_agg(u.employee_name, ', ' order by u.employee_name)
         from task_assignees a join user_profiles u on u.id = a.user_profile_id
        where a.task_instance_id = t.id and a.is_active) as assignees
    from task_instances t
    where t.tenant_id = actor.tenant_id and t.created_by = actor.id
      and t.deleted_at is null and t.task_type <> 'fms'
      and exists (select 1 from task_assignees a
                   where a.task_instance_id = t.id and a.is_active and a.user_profile_id <> actor.id)
  ), shaped as (
    select m.*,
      m.status = 'completed' as done,
      m.status <> 'completed' and m.status <> 'rejected' and m.due is not null and m.due < now() as overdue,
      m.status = 'completed' and m.actual_datetime is not null and m.due is not null and m.actual_datetime > m.due as late,
      m.status = 'completed' and m.verification_status = 'pending' as review_pending
    from mine m
    where m.status <> 'completed' and m.status <> 'rejected'
       or (m.status = 'completed' and (m.actual_datetime >= now() - make_interval(days => v_days) or m.verification_status = 'pending'))
  ), listed as (
    select * from shaped
    order by done, review_pending desc, overdue desc, case when done then null else due end asc nulls last, actual_datetime desc nulls last, id
    limit v_limit
  )
  select jsonb_build_object(
    'open', (select count(*) from shaped where not done),
    'overdue', (select count(*) from shaped where overdue),
    'completed_recent', (select count(*) from shaped where done and actual_datetime >= now() - make_interval(days => v_days)),
    'completed_late', (select count(*) from shaped where late and actual_datetime >= now() - make_interval(days => v_days)),
    'review_pending', (select count(*) from shaped where review_pending),
    'completed_days', v_days,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'task_id', l.id, 'title', l.title, 'status', l.status, 'priority', l.priority,
        'due', l.due, 'completed_at', case when l.done then l.actual_datetime end,
        'overdue', l.overdue, 'late', l.late, 'assignees', l.assignees, 'review_pending', l.review_pending)
      order by l.done, l.review_pending desc, l.overdue desc, case when l.done then null else l.due end asc nulls last, l.actual_datetime desc nulls last, l.id)
      from listed l), '[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;

-- ----------------------------------------------------------------- 2-3. follow-up notes and revise
alter table supervision_activities add column revised_from timestamptz, add column revised_to timestamptz;
alter table supervision_activities drop constraint supervision_activities_action_check;
alter table supervision_activities add constraint supervision_activities_action_check
  check (action in ('reminder','remark','progress_request','flag','escalate','resolve_escalation','schedule_follow_up','auto_reminder','follow_up','revise'));
alter table supervision_activities add constraint supervision_activities_revise_check
  check ((action='revise')=(revised_to is not null));

create or replace function pc_follow_up_counts(p_action text)
returns boolean language sql immutable as $$
  select p_action in ('follow_up','reminder','progress_request','remark','flag','escalate','revise')
$$;

-- Same body as 0598 with a note required for "Followed up".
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
  if p_action='follow_up' and v_remark is null then raise exception 'Write what you did in this follow-up' using errcode='22023'; end if;
  if v_remark is not null and length(v_remark)>1000 then raise exception 'Remark is too long (1000 characters at most)' using errcode='22023'; end if;
  if p_action='schedule_follow_up' and (p_next_follow_up_at is null or p_next_follow_up_at<=now() or p_next_follow_up_at>now()+interval '90 days') then
    raise exception 'Choose a follow-up time in the next 90 days' using errcode='22023'; end if;
  v_manage:=has_permission('supervision.manage');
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

-- The watcher guard lets a PC's revision through: only the revised date (and the bookkeeping) changes.
create function pg_temp.patch_0599(sig text,old_text text,new_text text)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body:=replace(pg_get_functiondef(sig::regprocedure),E'\r','');
  matches:=(length(body)-length(replace(body,old_text,'')))/length(old_text);
  if matches<>1 then raise exception '0599: unexpected contract in % (% matches)',sig,matches; end if;
  execute replace(body,old_text,new_text);
end $$;
select pg_temp.patch_0599('public.reject_watcher_task_mutation()',
$o$  if v_actor_id is not null
     and exists ($o$,
$n$  if tg_table_name='task_instances' and tg_op='UPDATE'
    and current_setting('jewelos.pc_revising_task',true)=v_task_id::text
    and to_jsonb(old)-array['revised_datetime','updated_by','updated_at']=to_jsonb(new)-array['revised_datetime','updated_by','updated_at'] then return new; end if;
  if v_actor_id is not null
     and exists ($n$);

-- In Loop lists: completed work is completed. Waiting for the delegator's review no longer keeps it
-- in In Loop's Pending.
select pg_temp.patch_0599('public.task_workspace_page(jsonb,integer,integer)',
$o$   case when status='completed' and watched and not assigned and exists (
  select 1 from task_instances review_task where review_task.id=t.id
    and review_task.verification_status in ('pending','rejected')) then 'pending'
  when status='completed' then 'completed'$o$,
$n$   case when status='completed' then 'completed'$n$);

-- A PC moves a delegated task's due date on the doer's request.
create function pc_revise_task_v1(p_task_id uuid,p_revised_to timestamptz,p_remark text)
returns timestamptz language plpgsql security definer set search_path=public as $$
declare a user_profiles; t task_instances; tz text; v_old timestamptz; v_remark text:=nullif(btrim(coalesce(p_remark,'')),'');
  v_doers uuid[]; v_doer uuid; v_when text; v_link text;
begin
  perform assert_module_access('checklist_tasks');
  a:=assert_reporting_actor();
  select * into t from task_instances where id=p_task_id and tenant_id=a.tenant_id and deleted_at is null for update;
  if t.id is null then raise exception 'Task not found' using errcode='42501'; end if;
  v_doers:=array(select distinct s.doer_id from work_supervisions s where s.task_instance_id=p_task_id and s.ended_at is null
    and (s.coordinator_id=a.id or (has_permission('supervision.manage') and s.doer_id<>a.id)));
  if cardinality(v_doers)=0 then raise exception 'You do not supervise this work' using errcode='42501'; end if;
  if t.task_type<>'delegation' then raise exception 'Only delegated tasks can be revised here' using errcode='22023'; end if;
  if t.status in ('completed','rejected') then raise exception 'This task is already closed' using errcode='22023'; end if;
  if v_remark is null then raise exception 'Write why the date is revised' using errcode='22023'; end if;
  if length(v_remark)>1000 then raise exception 'Remark is too long (1000 characters at most)' using errcode='22023'; end if;
  if p_revised_to is null or p_revised_to<=now() or p_revised_to>now()+interval '365 days' then
    raise exception 'Choose a new date and time in the next year' using errcode='22023'; end if;
  select coalesce(x.timezone,'Asia/Kolkata') into tz from tenants x where x.id=a.tenant_id;
  v_old:=coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime);
  perform set_config('jewelos.pc_revising_task',p_task_id::text,true);
  update task_instances set revised_datetime=p_revised_to,updated_by=a.id,updated_at=now() where id=p_task_id;
  perform set_config('jewelos.pc_revising_task','',true);
  foreach v_doer in array v_doers loop
    insert into supervision_activities(tenant_id,task_instance_id,doer_id,actor_id,action,remark,revised_from,revised_to)
    values(a.tenant_id,p_task_id,v_doer,a.id,'revise',v_remark,v_old,p_revised_to);
  end loop;
  v_when:=to_char(p_revised_to at time zone tz,'DD Mon, HH12:MI am');
  v_link:='/tasks?task_id='||p_task_id;
  -- The person who delegated it and the doers hear about it.
  perform pc_notify(a.tenant_id,array_remove(array[t.created_by]||v_doers,a.id),'Due date revised: '||coalesce(t.title,'task'),
    'New due date '||v_when||' (revised by '||a.employee_name||'). Reason: '||v_remark,v_link,p_task_id,
    'pc:revise:'||p_task_id||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'supervision_revise','process_coordinators',p_task_id,jsonb_build_object('due',v_old),
    jsonb_build_object('due',p_revised_to,'remark',v_remark,'doers',to_jsonb(v_doers)));
  perform emit_tenant_realtime_event(a.tenant_id,'tasks');
  return p_revised_to;
end $$;

-- --------------------------------------------------------------------------- 4. the row source
-- Every piece of work a coordinator sees: their own open work and the work they supervise, plus what
-- was completed today. Internal; callers check access first.
create function pc_work_rows_v1(p_actor uuid,p_tenant uuid,p_tz text)
returns table(work_id uuid,kind text,category text,task_id uuid,stage_id uuid,instance_id uuid,flow_id uuid,flow_name text,
  stage_key text,stage_name text,stage_order integer,title text,reference_number text,due timestamptz,status text,priority text,
  done_at timestamptz,created_by uuid,mine boolean,supervised boolean,bucket text,result text,days_late integer,
  supervised_since timestamptz,doer_ids uuid[],doer_names text,department_names text,assigner_name text,
  follow_ups_today jsonb,followed_slots text[],last_follow_up_at timestamptz,follow_ups_total integer,revisions integer)
language sql stable security definer set search_path=public as $$
  with clock as (
    select now() t_now,((now() at time zone p_tz)::date) today,
      ((now() at time zone p_tz)::date)::timestamp at time zone p_tz day_start,
      (((now() at time zone p_tz)::date)+1)::timestamp at time zone p_tz day_end
  ), sup as materialized (
    select coalesce(w.task_instance_id,w.fms_instance_stage_id) wid,w.doer_id,w.department_id,w.assigned_at
    from work_supervisions w where w.tenant_id=p_tenant and w.coordinator_id=p_actor and w.ended_at is null
  ), own as materialized (
    select ta.task_instance_id wid from task_assignees ta
    where ta.user_profile_id=p_actor and ta.is_active and (ta.role_at_task='doer' or ta.role_at_task is null)
    union
    select v.id from fms_instance_stages v,clock c where p_actor=any(v.assigned_to)
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or v.actual_datetime>=c.day_start)
  ), keys as materialized (select wid from sup union select wid from own),
  work as materialized (
    select t.id wid,'task'::text kind,
      case t.task_type::text when 'checklist' then 'checklist' when 'fms' then 'fms' else 'delegation' end category,
      t.id task_id,null::uuid stage_id,null::uuid instance_id,null::uuid flow_id,null::text flow_name,null::text stage_key,
      null::text stage_name,null::integer stage_order,t.title,null::text reference_number,
      coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,t.status::text status,t.priority::text priority,
      t.actual_datetime done_at,t.created_by
    from task_instances t join keys k on k.wid=t.id cross join clock c
    where t.tenant_id=p_tenant and t.deleted_at is null
      and (t.status::text not in ('completed','rejected') or (t.status::text='completed' and t.actual_datetime>=c.day_start))
    union all
    select v.id,'fms','fms',null,v.id,fi.id,fi.flow_family_id,ff.name,st.stage_key,st.name,st.sort_order,
      concat(ff.name,' · ',st.name),fi.reference_number,v.planned_datetime,v.status::text,fi.priority::text,v.actual_datetime,fi.started_by
    from fms_instance_stages v join keys k on k.wid=v.id join fms_instances fi on fi.id=v.fms_instance_id
      join fms_stages st on st.id=v.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id cross join clock c
    where fi.tenant_id=p_tenant and fi.status::text<>'cancelled' and st.step_type in ('task','approval','form')
      and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or (v.status::text='completed' and v.actual_datetime>=c.day_start))
  )
  select w.wid,w.kind,w.category,w.task_id,w.stage_id,w.instance_id,w.flow_id,w.flow_name,w.stage_key,w.stage_name,w.stage_order,
    w.title,w.reference_number,w.due,w.status,w.priority,w.done_at,w.created_by,
    exists(select 1 from own o where o.wid=w.wid),exists(select 1 from sup s where s.wid=w.wid),
    case when w.status='completed' then 'done' when w.due is null then 'no_date'
      when w.status='overdue' or w.due<c.t_now then 'overdue' when w.due<c.day_end then 'today' else 'upcoming' end,
    case when w.status<>'completed' then null when w.done_at is null then 'untimed' when w.due is null or w.done_at<=w.due then 'on_time' else 'late' end,
    case when w.due is not null and w.status<>'completed' then greatest(c.today-(w.due at time zone p_tz)::date,0) end,
    (select min(s.assigned_at) from sup s where s.wid=w.wid),
    coalesce((select array_agg(distinct s.doer_id) from sup s where s.wid=w.wid),array[p_actor]),
    coalesce((select string_agg(distinct u.employee_name,', ') from sup s join user_profiles u on u.id=s.doer_id where s.wid=w.wid),
      (select u.employee_name from user_profiles u where u.id=p_actor)),
    (select string_agg(distinct d.name,', ') from sup s join departments d on d.id=s.department_id where s.wid=w.wid),
    (select u.employee_name from user_profiles u where u.id=w.created_by),
    coalesce((select jsonb_agg(jsonb_build_object('slot',pc_follow_up_slot_of(x.created_at,p_tz),'at',x.created_at,'action',x.action,
        'remark',x.remark,'revised_to',x.revised_to) order by x.created_at)
      from (select distinct on (x.created_at,x.action) x.* from supervision_activities x
        where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid and x.actor_id=p_actor and pc_follow_up_counts(x.action)
          and x.created_at>=c.day_start and x.created_at<c.day_end) x),'[]'::jsonb),
    coalesce((select array_agg(distinct pc_follow_up_slot_of(x.created_at,p_tz)) from supervision_activities x
      where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid and x.actor_id=p_actor and pc_follow_up_counts(x.action)
        and x.created_at>=c.day_start and x.created_at<c.day_end),'{}'::text[]),
    (select max(x.created_at) from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid
      and x.actor_id is not null and pc_follow_up_counts(x.action)),
    (select count(distinct (x.created_at,x.action))::int from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid
      and x.actor_id is not null and pc_follow_up_counts(x.action)),
    (select count(distinct x.created_at)::int from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=w.wid and x.action='revise')
  from work w cross join clock c
$$;

create or replace function get_pc_home_work_v1(p_view text default 'today',p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; tz text; v_now timestamptz:=now(); v_today date; v_is_pc boolean; v_result jsonb;
begin
  perform assert_module_access('home');
  a:=assert_reporting_actor();
  if p_view is null or p_view not in ('today','overdue','pending','overall') or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  select coalesce(t.timezone,'Asia/Kolkata') into tz from tenants t where t.id=a.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode='42501'; end if;
  v_today:=(v_now at time zone tz)::date;
  v_is_pc:=pc_is_process_coordinator(a.id)
    or exists(select 1 from pc_responsibilities r where r.coordinator_id=a.id and r.revoked_at is null)
    or exists(select 1 from work_supervisions w where w.coordinator_id=a.id and w.ended_at is null);
  if not v_is_pc then
    return jsonb_build_object('isCoordinator',false,'view',p_view,'timezone',tz,'today',v_today);
  end if;

  with shaped as materialized (select * from pc_work_rows_v1(a.id,a.tenant_id,tz)),
  planned as materialized (
    select s.work_id,p.slot,p.slot=any(s.followed_slots) done
    from shaped s cross join lateral pc_follow_up_slot_plan(s.due,s.supervised_since,s.done_at,v_today,v_today,tz) p
    where s.supervised
  ), viewed as (
    select s.* from shaped s
    where case p_view when 'today' then s.bucket in ('overdue','today','done') when 'overdue' then s.bucket='overdue'
      when 'pending' then s.bucket in ('today','upcoming','no_date') else true end
  ), numbered as (
    select v.*,row_number() over(partition by v.category order by
      case v.bucket when 'overdue' then 0 when 'today' then 1 when 'upcoming' then 2 when 'no_date' then 3 else 4 end,
      (v.priority='high') desc,v.due asc nulls last,v.work_id) position
    from viewed v
  )
  select jsonb_build_object(
    'isCoordinator',true,'view',p_view,'timezone',tz,'today',v_today,'generatedAt',v_now,
    'tabs',(select jsonb_build_object(
      'today',count(*) filter(where bucket in ('overdue','today','done')),'overdue',count(*) filter(where bucket='overdue'),
      'pending',count(*) filter(where bucket in ('today','upcoming','no_date')),'overall',count(*)) from shaped),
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
    'rows',coalesce((select jsonb_agg((to_jsonb(n)-array['position','created_by','stage_order']) order by n.category,n.position) from numbered n where n.position<=p_limit),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- The "All" list for one type: tabs, FMS workflows and steps, people, and a page of rows.
create function get_pc_work_list_v1(p_filter jsonb default '{}'::jsonb,p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; tz text; f jsonb:=coalesce(p_filter,'{}'::jsonb); v_category text; v_view text; v_flow uuid; v_stage text;
  v_doer uuid; q text; v_today date; v_is_pc boolean; v_result jsonb;
begin
  perform assert_module_access('checklist_tasks');
  a:=assert_reporting_actor();
  if jsonb_typeof(f)<>'object' or f-array['category','view','flow_id','stage_key','doer_id','query']<>'{}'::jsonb
     or exists(select 1 from jsonb_each(f) e where jsonb_typeof(e.value)<>'string')
     or p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  v_category:=f->>'category'; v_view:=coalesce(nullif(f->>'view',''),'today'); v_stage:=nullif(f->>'stage_key',''); q:=btrim(coalesce(f->>'query',''));
  if v_category is null or v_category not in ('checklist','delegation','fms') or v_view not in ('today','overdue','pending','overall') or length(q)>200 then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  begin v_flow:=nullif(f->>'flow_id','')::uuid; v_doer:=nullif(f->>'doer_id','')::uuid;
  exception when others then raise exception 'Invalid filters' using errcode='22023'; end;
  select coalesce(t.timezone,'Asia/Kolkata') into tz from tenants t where t.id=a.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode='42501'; end if;
  v_today:=(now() at time zone tz)::date;
  v_is_pc:=pc_is_process_coordinator(a.id)
    or exists(select 1 from pc_responsibilities r where r.coordinator_id=a.id and r.revoked_at is null)
    or exists(select 1 from work_supervisions w where w.coordinator_id=a.id and w.ended_at is null);
  if not v_is_pc then
    return jsonb_build_object('isCoordinator',false,'category',v_category,'view',v_view,'timezone',tz,'today',v_today);
  end if;

  with typed as materialized (select * from pc_work_rows_v1(a.id,a.tenant_id,tz) r where r.category=v_category),
  viewed as materialized (
    select s.* from typed s
    where case v_view when 'today' then s.bucket in ('overdue','today','done') when 'overdue' then s.bucket='overdue'
      when 'pending' then s.bucket in ('today','upcoming','no_date') else true end
  ), in_flow as materialized (select * from viewed v where v_flow is null or v.flow_id=v_flow),
  in_stage as materialized (select * from in_flow v where v_stage is null or v.stage_key=v_stage),
  listed as materialized (
    select * from in_stage v where (v_doer is null or v_doer=any(v.doer_ids))
      and (q='' or strpos(lower(concat_ws(' ',v.title,v.reference_number,v.doer_names)),lower(q))>0)
  ), numbered as (
    select l.*,row_number() over(order by
      case l.bucket when 'overdue' then 0 when 'today' then 1 when 'upcoming' then 2 when 'no_date' then 3 else 4 end,
      (l.priority='high') desc,l.due asc nulls last,l.work_id) position
    from listed l
  )
  select jsonb_build_object(
    'isCoordinator',true,'category',v_category,'view',v_view,'timezone',tz,'today',v_today,
    'tabs',(select jsonb_build_object(
      'today',count(*) filter(where bucket in ('overdue','today','done')),'overdue',count(*) filter(where bucket='overdue'),
      'pending',count(*) filter(where bucket in ('today','upcoming','no_date')),'overall',count(*)) from typed),
    'flows',coalesce((select jsonb_agg(jsonb_build_object('id',x.flow_id,'name',x.name,'total',x.total,'overdue',x.overdue) order by x.name)
      from (select v.flow_id,min(v.flow_name) name,count(*)::int total,count(*) filter(where v.bucket='overdue')::int overdue
        from viewed v where v.flow_id is not null group by v.flow_id) x),'[]'::jsonb),
    'stages',coalesce((select jsonb_agg(jsonb_build_object('key',x.stage_key,'name',x.name,'total',x.total,'overdue',x.overdue) order by x.ord,x.name)
      from (select v.stage_key,min(v.stage_name) name,min(v.stage_order) ord,count(*)::int total,count(*) filter(where v.bucket='overdue')::int overdue
        from in_flow v where v_flow is not null and v.stage_key is not null group by v.stage_key) x),'[]'::jsonb),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',u.employee_name,'total',x.total,'overdue',x.overdue,
        'followed_today',x.followed) order by x.overdue desc,x.total desc,u.employee_name)
      from (select d.id,count(*)::int total,count(*) filter(where v.bucket='overdue')::int overdue,
          count(*) filter(where cardinality(v.followed_slots)>0)::int followed
        from in_stage v cross join lateral unnest(v.doer_ids) d(id) group by d.id) x join user_profiles u on u.id=x.id),'[]'::jsonb),
    'total',(select count(*) from listed),
    'rows',coalesce((select jsonb_agg((to_jsonb(n)-array['position','created_by','stage_order']) order by n.position)
      from (select * from numbered order by position offset p_offset limit p_limit) n),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- ------------------------------------------------------------------------------------ 5. report
create or replace function get_pc_follow_up_slots_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path=public set plan_cache_mode=force_custom_plan as $$
declare c jsonb; tz text; v_from date; v_to date; v_coord uuid; v_start timestamptz; v_end timestamptz; v_result jsonb;
begin
  c:=supervision_context_v1(p_context);
  tz:=c->>'timezone'; v_from:=(c->>'from')::date; v_to:=least((c->>'to')::date,(now() at time zone tz)::date);
  v_coord:=nullif(c->>'coordinator_id','')::uuid; v_start:=(c->>'start_at')::timestamptz; v_end:=(c->>'end_at')::timestamptz;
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
  ), coords as (select distinct coordinator_id from items),
  -- Follow-ups recorded in the period by these coordinators; one per save (a save covers every doer of the work).
  acts as materialized (
    select distinct x.actor_id,coalesce(x.task_instance_id,x.fms_instance_stage_id) work_id,x.action,x.created_at
    from supervision_activities x join coords k on k.coordinator_id=x.actor_id
    where x.tenant_id=(c->>'tenant_id')::uuid and pc_follow_up_counts(x.action) and x.created_at>=v_start and x.created_at<v_end
  ), pcs as (
    select k.coordinator_id,u.employee_name coordinator_name,
      (select count(*) from plan p where p.coordinator_id=k.coordinator_id)::int due,
      (select count(*) from plan p where p.coordinator_id=k.coordinator_id and p.done)::int done,
      (select count(*) from plan p where p.coordinator_id=k.coordinator_id and not p.done and p.closes_at<=now())::int missed,
      (select count(*) from plan p where p.coordinator_id=k.coordinator_id and not p.done and p.closes_at>now())::int open,
      (select count(*) from acts x where x.actor_id=k.coordinator_id)::int follow_ups,
      (select count(distinct x.work_id) from acts x where x.actor_id=k.coordinator_id)::int tasks_followed,
      (select count(*) from acts x where x.actor_id=k.coordinator_id and x.action='revise')::int revisions
    from coords k join user_profiles u on u.id=k.coordinator_id
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object('due',count(*),'done',count(*) filter(where done),
      'missed',count(*) filter(where not done and closes_at<=now()),'open',count(*) filter(where not done and closes_at>now()),
      'follow_ups',(select count(*) from acts),'tasks_followed',(select count(distinct (actor_id,work_id)) from acts),
      'revisions',(select count(*) from acts where action='revise')) from plan),
    'coordinators',coalesce((select jsonb_agg(jsonb_build_object('coordinator_id',p.coordinator_id,'coordinator_name',p.coordinator_name,
      'due',p.due,'done',p.done,'missed',p.missed,'open',p.open,'follow_ups',p.follow_ups,'tasks_followed',p.tasks_followed,
      'revisions',p.revisions) order by p.missed desc,p.coordinator_name) from pcs p),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

revoke all on function task_review_status_for(uuid,task_type,uuid,text,timestamptz),normalize_task_review(),
  pc_work_rows_v1(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function pc_revise_task_v1(uuid,timestamptz,text),get_pc_work_list_v1(jsonb,integer,integer) from public,anon,service_role;
grant execute on function pc_revise_task_v1(uuid,timestamptz,text),get_pc_work_list_v1(jsonb,integer,integer) to authenticated;

notify pgrst, 'reload schema';
