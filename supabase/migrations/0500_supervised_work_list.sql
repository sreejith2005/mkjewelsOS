-- 0500: Tasks › Supervising (owner feedback 2026-12-03).
--
-- 0497 links Process Coordinators to work, but no Tasks list showed it: the task feed lists only
-- work you do, gave, or are In Loop on. This adds one read-only list of the work a coordinator
-- supervises, kept apart from their own work. Nothing here grants access or changes work: it
-- reads work_supervisions and the work rows, scoped to the caller (or, with
-- supervision.view_all, to a coordinator they can see).

create function get_supervised_work_v1(p_filter jsonb default '{}'::jsonb,p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
  a user_profiles; f jsonb:=coalesce(p_filter,'{}'::jsonb); v_all boolean; v_coord uuid; v_view text; v_kind text; v_follow text;
  v_doer uuid; v_dept uuid; q text; v_now timestamptz:=now();
  v_day_start timestamptz:=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_done_since timestamptz:=now()-interval '30 days'; v_result jsonb;
begin
  perform assert_module_access('checklist_tasks');
  a:=assert_reporting_actor();
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid page' using errcode='22023'; end if;
  if jsonb_typeof(f)<>'object' or f-array['view','kind','follow','doer_id','department_id','query','coordinator_id']<>'{}'::jsonb
     or exists(select 1 from jsonb_each(f) e where jsonb_typeof(e.value)<>'string') then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  v_view:=coalesce(nullif(f->>'view',''),'open'); v_kind:=coalesce(nullif(f->>'kind',''),'all'); v_follow:=coalesce(nullif(f->>'follow',''),'all');
  q:=btrim(coalesce(f->>'query',''));
  if v_view not in ('open','overdue','today','upcoming','no_date','completed') or v_kind not in ('all','task','fms')
     or v_follow not in ('all','needs','followed','escalated') or length(q)>200 then
    raise exception 'Invalid filters' using errcode='22023'; end if;
  begin
    v_doer:=nullif(f->>'doer_id','')::uuid; v_dept:=nullif(f->>'department_id','')::uuid; v_coord:=nullif(f->>'coordinator_id','')::uuid;
  exception when others then raise exception 'Invalid filters' using errcode='22023'; end;
  v_all:=has_permission('supervision.view_all');
  if v_coord is null or v_coord=a.id then v_coord:=a.id;
  elsif not v_all then raise exception 'You can see only the work you supervise' using errcode='42501';
  elsif not exists(select 1 from user_profiles u where u.id=v_coord and u.tenant_id=a.tenant_id and org_branch_visible(a.tenant_id,a.id,u.branch_id)) then
    raise exception 'Coordinator filter denied' using errcode='42501';
  end if;

  with links as materialized (
    -- Open work: active links. Completed work: links still in place when it finished (frozen).
    select w.*,t.id wid,'task'::text kind,t.title,null::text reference_number,coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,
      t.status::text status,t.priority::text priority,t.actual_datetime done_at,null::uuid instance_id
    from work_supervisions w join task_instances t on t.id=w.task_instance_id
    where w.tenant_id=a.tenant_id and w.coordinator_id=v_coord and w.ended_at is null and t.deleted_at is null
      and (t.status::text not in ('completed','rejected') or (t.status::text='completed' and t.actual_datetime>=v_done_since))
    union all
    select w.*,v.id,'fms',concat(ff.name,' · ',st.name),fi.reference_number,v.planned_datetime,v.status::text,fi.priority::text,v.actual_datetime,fi.id
    from work_supervisions w join fms_instance_stages v on v.id=w.fms_instance_stage_id join fms_instances fi on fi.id=v.fms_instance_id
      join fms_stages st on st.id=v.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id
    where w.tenant_id=a.tenant_id and w.coordinator_id=v_coord and w.ended_at is null and fi.status::text<>'cancelled'
      and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or (v.status::text='completed' and v.actual_datetime>=v_done_since))
  ), items as materialized (
    select l.wid,l.kind,min(l.task_instance_id::text)::uuid task_id,min(l.fms_instance_stage_id::text)::uuid stage_id,min(l.instance_id::text)::uuid instance_id,
      min(l.title) title,min(l.reference_number) reference_number,min(l.due) due,min(l.status) status,min(l.priority) priority,min(l.done_at) done_at,
      array_agg(distinct l.doer_id) doer_ids,bool_or(l.origin in ('coverage','backup')) temporary,
      array_agg(distinct l.department_id) filter(where l.department_id is not null) department_ids,
      min(l.assigned_at) supervised_since
    from links l group by l.wid,l.kind
  ), shaped as materialized (
    select i.*,
      case when i.status='completed' then 'completed' when i.due is null then 'no_date'
        when i.status='overdue' or i.due<v_now then 'overdue'
        when i.due<v_day_start+interval '1 day' then 'today' else 'upcoming' end bucket,
      (select count(*) from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.wid and x.action<>'auto_reminder')::int follow_ups,
      (select max(x.created_at) from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.wid and x.action<>'auto_reminder') last_follow_up_at,
      (select x.action from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.wid and x.action<>'auto_reminder' order by x.created_at desc limit 1) last_action,
      coalesce((select x.action='escalate' from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.wid
        and x.action in ('escalate','resolve_escalation') order by x.created_at desc limit 1),false) escalated,
      (select max(x.next_follow_up_at) from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=i.wid and x.next_follow_up_at>=v_now) next_follow_up_at,
      (select string_agg(u.employee_name,', ' order by u.employee_name) from user_profiles u where u.id=any(i.doer_ids)) doer_names,
      (select string_agg(d.name,', ' order by d.name) from departments d where d.id=any(i.department_ids)) department_names
    from items i
  ), scoped as materialized (
    select * from shaped s
    where (v_kind='all' or s.kind=v_kind) and (v_doer is null or v_doer=any(s.doer_ids)) and (v_dept is null or v_dept=any(s.department_ids))
      and (q='' or strpos(lower(concat_ws(' ',s.title,s.reference_number,s.doer_names)),lower(q))>0)
  ), listed as (
    select * from scoped s
    where (v_view='open' and s.bucket<>'completed' or s.bucket=v_view)
      and (v_follow='all' or v_follow='needs' and s.follow_ups=0 and s.bucket<>'completed' or v_follow='followed' and s.follow_ups>0
        or v_follow='escalated' and s.escalated and s.bucket<>'completed')
  ), numbered as (
    select l.*,row_number() over(order by
      case when v_view='completed' then l.done_at end desc nulls last,
      case l.bucket when 'overdue' then 0 when 'today' then 1 when 'upcoming' then 2 when 'no_date' then 3 else 4 end,
      l.escalated desc,l.due asc nulls last,l.wid) position
    from listed l
  )
  select jsonb_build_object(
    'coordinatorId',v_coord,'canAll',v_all,
    'isCoordinator',pc_is_process_coordinator(v_coord) or exists(select 1 from pc_responsibilities r where r.coordinator_id=v_coord and r.revoked_at is null)
      or exists(select 1 from work_supervisions w where w.coordinator_id=v_coord and w.ended_at is null),
    'total',(select count(*) from numbered),
    'counts',(select jsonb_build_object(
      'open',count(*) filter(where bucket<>'completed'),'overdue',count(*) filter(where bucket='overdue'),'today',count(*) filter(where bucket='today'),
      'upcoming',count(*) filter(where bucket='upcoming'),'no_date',count(*) filter(where bucket='no_date'),'completed',count(*) filter(where bucket='completed'),
      'needs_follow_up',count(*) filter(where bucket<>'completed' and follow_ups=0),'escalated',count(*) filter(where bucket<>'completed' and escalated)) from scoped),
    'doers',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name) order by u.employee_name) from user_profiles u
      where u.id in (select unnest(doer_ids) from shaped)),'[]'::jsonb),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('work_id',n.wid,'kind',n.kind,'task_id',n.task_id,'stage_id',n.stage_id,'instance_id',n.instance_id,
        'title',n.title,'reference_number',n.reference_number,'due',n.due,'status',n.status,'priority',n.priority,'done_at',n.done_at,'bucket',n.bucket,
        'doer_ids',to_jsonb(n.doer_ids),'doer_names',n.doer_names,'department_names',n.department_names,'temporary',n.temporary,
        'follow_ups',n.follow_ups,'last_follow_up_at',n.last_follow_up_at,'last_action',n.last_action,'escalated',n.escalated,
        'next_follow_up_at',n.next_follow_up_at,'supervised_since',n.supervised_since) order by n.position)
      from (select * from numbered order by position offset p_offset limit p_limit) n),'[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

revoke all on function get_supervised_work_v1(jsonb,integer,integer) from public,anon,service_role;
grant execute on function get_supervised_work_v1(jsonb,integer,integer) to authenticated;
