-- One counting rule for assigned work, the Today rule, and one-tap completion of a single-item checklist.
--
-- Before this migration five screens counted a person's work five ways (docs/TASK_COUNTS.md):
--   * Task Control's Overview tiles: tasks once each, FMS left out, by planned date.
--   * Task Control's People and branch tables: one row per person and task, FMS included, by effective deadline.
--   * The person report's Overall: a 366 day window. Home's Overall: no dates at all.
--   * An old 'fms' task row and the workflow visit it mirrors: counted twice.
-- performance_work_rows_v2 is now the only projection. Its grain is one assignment: one person (an active
-- doer) on one real piece of work. performance_work_rows_v1 keeps its signature and reads v2.
-- Nothing here changes, merges or removes a task, a workflow run, a form or a file.

create index if not exists idx_task_instances_completed_at on public.task_instances (tenant_id, actual_datetime) where deleted_at is null and actual_datetime is not null;
create index if not exists fms_instance_stages_completed_at on public.fms_instance_stages (actual_datetime) where actual_datetime is not null;

/** When task statistics were last reset for a company; null when they never were. */
create or replace function public.task_statistics_since_v1(p_tenant uuid)
returns timestamptz language sql stable set search_path to '' as $function$
  select nullif(public.task_statistics_start(p_tenant), '-infinity'::timestamptz)
$function$;
revoke all on function public.task_statistics_since_v1(uuid) from public, anon, authenticated;

create or replace function public.performance_work_rows_v2(p_tenant uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_branch uuid, p_department uuid, p_user uuid, p_flow uuid, p_kind text, p_open_only boolean, p_include_inactive boolean, p_cohort text, p_designation uuid, p_search text)
 RETURNS TABLE(person_id uuid, work_kind text, work_id uuid, task_id uuid, instance_id uuid, flow_family_id uuid, flow_name text, stage_key text, stage_name text, stage_order integer, reference_number text, title text, raw_status text, due timestamp with time zone, done_at timestamp with time zone, activated_at timestamp with time zone, excluded_reason text, bucket text)
 LANGUAGE sql
 STABLE
AS $function$
  select w.person,w.kind,w.wid,w.tid,w.iid,w.fam,w.fname,w.skey,w.sname,w.sorder,w.ref,w.ttl,w.st,w.due_at,w.done,w.act,w.excl,
    case when w.excl is not null then 'excluded'
      when w.st='completed' then case when w.done is null or w.due_at is null then 'completed_untimed' when w.done<=w.due_at then 'on_time' else 'late' end
      when w.due_at<now() then 'overdue'
      when w.st in ('in_progress','in_review') then 'in_progress'
      else 'pending' end
  from (
    select a.user_profile_id person,
      case when t.task_type::text='fms' then 'fms_step' when t.source in ('crm','crm_walkin') then 'crm'
        when t.task_template_id is not null then 'recurring' else 'one_time' end kind,
      t.id wid,t.id tid,null::uuid iid,null::uuid fam,null::text fname,null::text skey,null::text sname,
      null::integer sorder,null::text ref,t.title ttl,t.status::text st,
      coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due_at,t.actual_datetime done,null::timestamptz act,
      case when t.status::text='rejected' then 'rejected' end excl
    from public.task_instances t
    join public.task_assignees a on a.task_instance_id=t.id and a.is_active and (a.role_at_task='doer' or a.role_at_task is null)
    join public.user_profiles u on u.id=a.user_profile_id and u.tenant_id=p_tenant
    where t.tenant_id=p_tenant and t.deleted_at is null and p_flow is null
      -- An old task row that mirrors a workflow visit is that visit, not a second piece of work.
      and not (t.task_type::text='fms' and exists(select 1 from public.fms_instance_stages m where m.id=any(array[t.id,t.source_ref_id])))
      and (coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=coalesce(p_start,'-infinity'::timestamptz)
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<p_end
        or p_cohort='today' and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<p_start and t.status not in ('completed','rejected') and t.status<>'blocked'
        or p_cohort='today' and t.status='completed' and t.actual_datetime>=p_start and t.actual_datetime<p_end)
      and (p_designation is null or u.designation_id=p_designation)
      and (p_search is null or strpos(lower(concat_ws(' ',t.title,t.description,u.employee_name,(select sd.name from public.departments sd where sd.id=u.department_id))),p_search)>0)
      and (not p_open_only or t.status not in ('completed','rejected'))
      and (p_kind='all'
        or p_kind='fms' and t.task_type::text='fms'
        or p_kind='tasks' and t.task_type::text<>'fms'
        or p_kind='crm' and t.task_type::text<>'fms' and t.source in ('crm','crm_walkin')
        or p_kind='recurring' and t.task_type::text<>'fms' and t.source not in ('crm','crm_walkin') and t.task_template_id is not null
        or p_kind='one_time' and t.task_type::text<>'fms' and t.source not in ('crm','crm_walkin') and t.task_template_id is null)
      and (p_branch is null or u.branch_id=p_branch) and (p_department is null or u.department_id=p_department) and (p_include_inactive is null or public.employee_in_roster(u,p_include_inactive)) and public.org_branch_visible(p_tenant,public.org_scope_actor(),u.branch_id)
      and (p_user is null or a.user_profile_id=p_user)
    union all
    select p.person,'fms_step',v.id,null::uuid,fi.id,fi.flow_family_id,ff.name,st.stage_key,st.name,st.sort_order,fi.reference_number,
      concat(ff.name,' · ',st.name),v.status::text,v.planned_datetime,v.actual_datetime,coalesce(v.activated_at,v.created_at),
      case when v.outcome='condition_skipped' then 'skipped' when v.outcome='workflow_closed' then 'stopped'
        when v.status::text='rejected' then 'rejected' when fi.status::text='cancelled' and v.status::text<>'completed' then 'cancelled_run' end
    from public.fms_instance_stages v
    join public.fms_instances fi on fi.id=v.fms_instance_id
    join public.fms_flows ff on ff.id=fi.fms_flow_id
    join public.fms_stages st on st.id=v.fms_stage_id
    cross join lateral (select distinct x person from unnest(v.assigned_to) x where x is not null) p
    join public.user_profiles u on u.id=p.person and u.tenant_id=p_tenant
    where fi.tenant_id=p_tenant and p_kind in ('all','fms') and (v.status <> 'completed' or coalesce(v.actual_datetime, '-infinity'::timestamptz) >= (select public.task_statistics_start(p_tenant)))
      and st.step_type in ('task','approval','form')
      and (v.planned_datetime>=coalesce(p_start,'-infinity'::timestamptz) and v.planned_datetime<p_end
        -- All time has no date cut-off, so a visit without a deadline belongs to it.
        or v.planned_datetime is null and p_start is null and p_end='infinity'::timestamptz
        or p_cohort='today' and v.planned_datetime<p_start and v.status in ('pending','in_progress','in_review','overdue')
        or p_cohort='today' and v.status='completed' and v.actual_datetime>=p_start and v.actual_datetime<p_end)
      and (p_designation is null or u.designation_id=p_designation)
      and (p_search is null or strpos(lower(concat_ws(' ',ff.name,st.name,fi.reference_number,fi.title,u.employee_name,(select sd.name from public.departments sd where sd.id=u.department_id))),p_search)>0)
      and (not p_open_only or v.status in ('pending','in_progress','in_review','overdue','blocked') and fi.status::text<>'cancelled'
        and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed'))
      and (p_flow is null or fi.flow_family_id=p_flow)
      and (p_branch is null or u.branch_id=p_branch) and (p_department is null or u.department_id=p_department) and (p_include_inactive is null or public.employee_in_roster(u,p_include_inactive)) and public.org_branch_visible(p_tenant,public.org_scope_actor(),u.branch_id)
      and (p_user is null or p.person=p_user)
  ) w
$function$;
revoke all on function public.performance_work_rows_v2(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean,boolean,text,uuid,text) from public, anon, authenticated;

create or replace function public.performance_work_rows_v1(p_tenant uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_branch uuid, p_department uuid, p_user uuid, p_flow uuid, p_kind text, p_open_only boolean, p_include_inactive boolean)
 RETURNS TABLE(person_id uuid, work_kind text, work_id uuid, task_id uuid, instance_id uuid, flow_family_id uuid, flow_name text, stage_key text, stage_name text, stage_order integer, reference_number text, title text, raw_status text, due timestamp with time zone, done_at timestamp with time zone, activated_at timestamp with time zone, excluded_reason text, bucket text)
 LANGUAGE sql
 STABLE
AS $function$
  select person_id,work_kind,work_id,task_id,instance_id,flow_family_id,flow_name,stage_key,stage_name,stage_order,reference_number,title,raw_status,due,done_at,activated_at,excluded_reason,bucket
  from public.performance_work_rows_v2(p_tenant,p_start,p_end,p_branch,p_department,p_user,p_flow,p_kind,p_open_only,p_include_inactive,'due',null::uuid,null::text)
$function$;

create or replace function public.performance_work_rows_v1(p_tenant uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_branch uuid DEFAULT NULL::uuid, p_department uuid DEFAULT NULL::uuid, p_user uuid DEFAULT NULL::uuid, p_flow uuid DEFAULT NULL::uuid, p_kind text DEFAULT 'all'::text, p_open_only boolean DEFAULT false)
 RETURNS TABLE(person_id uuid, work_kind text, work_id uuid, task_id uuid, instance_id uuid, flow_family_id uuid, flow_name text, stage_key text, stage_name text, stage_order integer, reference_number text, title text, raw_status text, due timestamp with time zone, done_at timestamp with time zone, activated_at timestamp with time zone, excluded_reason text, bucket text)
 LANGUAGE sql
 STABLE
AS $function$
  select person_id,work_kind,work_id,task_id,instance_id,flow_family_id,flow_name,stage_key,stage_name,stage_order,reference_number,title,raw_status,due,done_at,activated_at,excluded_reason,bucket
  from public.performance_work_rows_v2(p_tenant,p_start,p_end,p_branch,p_department,p_user,p_flow,p_kind,p_open_only,null::boolean,'due',null::uuid,null::text)
$function$;

/**
 * The Tasks page's date scopes (owner, 2026-12-24).
 * today: due today, open work from earlier days, and work finished today.
 * overdue: open work past its exact deadline, including earlier today.
 */
create or replace function public.task_work_in_scope(p_scope text, p_due timestamptz, p_status text, p_done timestamptz, p_now timestamptz default now())
returns boolean language sql stable set search_path to 'public' as $function$
  select coalesce(case coalesce(p_scope,'overall')
    when 'overall' then true
    when 'today' then
      p_due >= (p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata'
        and p_due < ((p_now at time zone 'Asia/Kolkata')::date+1)::timestamp at time zone 'Asia/Kolkata'
      or p_due < (p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata'
        and p_status not in ('completed','rejected','blocked','waiting')
      or p_status='completed' and p_done >= (p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata'
        and p_done < ((p_now at time zone 'Asia/Kolkata')::date+1)::timestamp at time zone 'Asia/Kolkata'
    when 'overdue' then p_due < p_now and p_status not in ('completed','rejected','blocked','waiting')
    else false end, false)
$function$;
revoke all on function public.task_work_in_scope(text,timestamptz,text,timestamptz,timestamptz) from public, anon, authenticated;

-- The older name stays for callers that do not know a completion time.
create or replace function public.task_calendar_scope_matches(p_scope text, p_due timestamptz, p_status text, p_now timestamptz default now())
returns boolean language sql stable set search_path to 'public' as $function$
  select public.task_work_in_scope(p_scope,p_due,p_status,null,p_now)
$function$;

create or replace function public.task_performance_context_v1(p_context jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a user_profiles; c jsonb:=coalesce(p_context,'{}'::jsonb); tz text; v_scope text; v_from date; v_to date; v_branch uuid; v_dept uuid;
  v_user uuid; v_flow uuid; v_kind text; v_gran text; v_team boolean; v_designation uuid; v_range text; v_search text;
begin
  perform assert_performance_section();
  a:=assert_reporting_actor();
  perform assert_json_keys(c,array['scope','from','to','branch_id','department_id','user_profile_id','flow_id','kind','granularity','designation_id','include_inactive','range','search'],'performance filter');
  select coalesce(t.timezone,'Asia/Kolkata') into tz from tenants t where t.id=a.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode='42501'; end if;
  v_scope:=coalesce(nullif(c->>'scope',''),'me');
  if v_scope not in ('me','team') then raise exception 'Performance scope is invalid' using errcode='22023'; end if;
  v_team:=has_permission('dashboard.view_team_performance');
  if v_scope='team' and not v_team then raise exception 'Team performance is not authorized' using errcode='42501'; end if;
  begin
    v_from:=coalesce(nullif(c->>'from','')::date,(now() at time zone tz)::date);
    v_to:=coalesce(nullif(c->>'to','')::date,v_from);
    v_branch:=nullif(c->>'branch_id','')::uuid; v_dept:=nullif(c->>'department_id','')::uuid;
    v_user:=nullif(c->>'user_profile_id','')::uuid; v_flow:=nullif(c->>'flow_id','')::uuid; v_designation:=nullif(c->>'designation_id','')::uuid;
  exception when others then raise exception 'Performance filter is invalid' using errcode='22023'; end;
  -- 'all_time' has no dates; 'today' is the working day (due today, still open from before, finished today).
  v_range:=nullif(c->>'range','');
  if v_range is not null and v_range not in ('all_time','today') then raise exception 'Performance range is invalid' using errcode='22023'; end if;
  if v_range is not null then v_from:=(now() at time zone tz)::date; v_to:=v_from; end if;
  v_search:=nullif(lower(btrim(coalesce(c->>'search',''))),'');
  if length(v_search)>200 then raise exception 'Search is too long' using errcode='22023'; end if;
  if v_to<v_from or v_to-v_from>365 then raise exception 'Choose 1 to 366 days' using errcode='22023'; end if;
  v_kind:=coalesce(nullif(c->>'kind',''),'all');
  if v_kind not in ('all','one_time','recurring','crm','fms') then raise exception 'Task source is invalid' using errcode='22023'; end if;
  v_gran:=coalesce(nullif(c->>'granularity',''),case when v_range='all_time' then 'month' when v_to-v_from<=31 then 'day' when v_to-v_from<=184 then 'week' else 'month' end);
  if v_gran not in ('day','week','month') then raise exception 'Trend interval is invalid' using errcode='22023'; end if;
  if v_scope='me' then
    -- Personal scope is the caller's own work; no other person, branch or department.
    if v_branch is not null or v_dept is not null or v_designation is not null or (v_user is not null and v_user<>a.id) then
      raise exception 'Personal performance shows your own work only' using errcode='42501'; end if;
    v_user:=a.id;
  else
    if v_branch is not null and not exists(select 1 from branches b where b.id=v_branch and b.tenant_id=a.tenant_id) then
      raise exception 'Branch filter denied' using errcode='42501'; end if;
    if v_dept is not null and not exists(select 1 from departments d where d.id=v_dept and d.tenant_id=a.tenant_id) then
      raise exception 'Department filter denied' using errcode='42501'; end if;
    if v_designation is not null and not exists(select 1 from dropdown_masters m where m.id=v_designation and m.tenant_id=a.tenant_id and m.master_type='designation') then
      raise exception 'Designation filter denied' using errcode='42501'; end if;
    if v_user is not null and not exists(select 1 from user_profiles u where u.id=v_user and u.tenant_id=a.tenant_id) then
      raise exception 'Employee filter denied' using errcode='42501'; end if;
    if v_branch is not null and not org_branch_visible(a.tenant_id,a.id,v_branch) then
      raise exception 'Branch filter denied' using errcode='42501'; end if;
    if v_user is not null and not org_branch_visible(a.tenant_id,a.id,(select u.branch_id from user_profiles u where u.id=v_user)) then
      raise exception 'Employee filter denied' using errcode='42501'; end if;
  end if;
  if v_flow is not null and not exists(select 1 from fms_flows f where f.family_id=v_flow and f.tenant_id=a.tenant_id) then
    raise exception 'Workflow filter denied' using errcode='42501'; end if;
  return jsonb_build_object('tenant_id',a.tenant_id,'actor_id',a.id,'scope',v_scope,'can_team',v_team,'timezone',tz,
    'range',v_range,'cohort',case when v_range='today' then 'today' else 'due' end,'search',v_search,
    'from',case when v_range is distinct from 'all_time' then v_from end,'to',case when v_range is distinct from 'all_time' then v_to end,
    'start_at',case when v_range is distinct from 'all_time' then v_from::timestamp at time zone tz end,
    'end_at',case when v_range='all_time' then 'infinity'::timestamptz else (v_to+1)::timestamp at time zone tz end,
    'branch_id',v_branch,'department_id',v_dept,'user_profile_id',v_user,'flow_id',v_flow,'designation_id',v_designation,'kind',v_kind,'granularity',v_gran,'include_inactive',case when v_scope='team' then coalesce(c->>'include_inactive' = 'true',false) end);
end $function$;

create or replace function public.get_task_performance_dashboard_v1(p_context jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare c jsonb; v_tenant uuid; s timestamptz; e timestamptz; v_branch uuid; v_dept uuid; v_user uuid; v_flow uuid; v_kind text;
  v_gran text; tz text; v_team boolean; v_result jsonb; v_backlog jsonb; v_starters integer;
begin
  c:=task_performance_context_v1(p_context);
  v_tenant:=(c->>'tenant_id')::uuid; s:=(c->>'start_at')::timestamptz; e:=(c->>'end_at')::timestamptz; tz:=c->>'timezone';
  v_branch:=(c->>'branch_id')::uuid; v_dept:=(c->>'department_id')::uuid; v_user:=(c->>'user_profile_id')::uuid;
  v_flow:=(c->>'flow_id')::uuid; v_kind:=c->>'kind'; v_gran:=c->>'granularity'; v_team:=c->>'scope'='team';

  with r as materialized (
    select person_id,work_kind,work_id,flow_family_id,due,excluded_reason,bucket
    from performance_work_rows_v2(v_tenant,s,e,v_branch,v_dept,v_user,v_flow,v_kind,false,(c->>'include_inactive')::boolean,c->>'cohort',(c->>'designation_id')::uuid,c->>'search')
  ), ok as materialized (select * from r where bucket<>'excluded'),
  counts as (
    select person_id,count(*)::int assigned,
      count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='late')::int late,
      count(*) filter(where bucket='completed_untimed')::int completed_untimed,count(*) filter(where bucket='pending')::int pending,
      count(*) filter(where bucket='in_progress')::int in_progress,count(*) filter(where bucket='overdue')::int overdue
    from ok group by person_id
  ), people as (
    -- Team scope lists every active employee in the filters, with or without work, plus anyone
    -- (for example a since-resigned employee) who holds work in the cohort.
    select u.id user_profile_id,u.employee_name,u.branch_id,b.name branch_name,u.department_id,d.name department_name,
      (select m.label from dropdown_masters m where m.id=u.designation_id) designation_name,
      public.employee_in_roster(u,false) active,
      coalesce(k.assigned,0) assigned,coalesce(k.on_time,0) on_time,coalesce(k.late,0) late,coalesce(k.completed_untimed,0) completed_untimed,
      coalesce(k.pending,0) pending,coalesce(k.in_progress,0) in_progress,coalesce(k.overdue,0) overdue
    from user_profiles u
    left join counts k on k.person_id=u.id
    left join branches b on b.id=u.branch_id left join departments d on d.id=u.department_id
    where u.tenant_id=v_tenant and (not v_team or public.employee_in_roster(u,(c->>'include_inactive')::boolean))
      and (v_team or k.person_id is not null or (u.account_status='active' and u.is_login_enabled
        and u.working_status not in ('inactive','resigned')))
      and (v_branch is null or u.branch_id=v_branch) and (v_dept is null or u.department_id=v_dept) and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id)
      and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid)
  ), families as (
    -- Every configured workflow (a published, active version) appears, with or without work.
    select distinct on (f.family_id) f.family_id,f.name from fms_flows f
    where f.tenant_id=v_tenant and (v_flow is null or f.family_id=v_flow)
      and (f.status='published' and coalesce(f.is_active,true) or exists(select 1 from ok where ok.flow_family_id=f.family_id))
    order by f.family_id,(f.status='published' and coalesce(f.is_active,true)) desc,f.version desc
  ), flows as (
    select fa.family_id flow_id,fa.name flow_name,count(o.work_id)::int assigned,count(distinct o.work_id)::int visits,
      count(o.work_id) filter(where o.bucket='on_time')::int on_time,count(o.work_id) filter(where o.bucket='late')::int late,
      count(o.work_id) filter(where o.bucket='completed_untimed')::int completed_untimed,count(o.work_id) filter(where o.bucket='pending')::int pending,
      count(o.work_id) filter(where o.bucket='in_progress')::int in_progress,count(o.work_id) filter(where o.bucket='overdue')::int overdue
    from families fa left join ok o on o.flow_family_id=fa.family_id
    where c->>'scope'='team' or o.work_id is not null
    group by fa.family_id,fa.name
  ), trend as (
    select date_trunc(v_gran,(due at time zone tz))::date bucket_start,count(*)::int due,
      count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='late')::int late,
      count(*) filter(where bucket='completed_untimed')::int completed_untimed,
      count(*) filter(where bucket in ('pending','in_progress','overdue'))::int remaining
    from ok where due is not null group by 1
  ), kinds as (
    select work_kind,count(*)::int assigned,count(*) filter(where bucket in ('on_time','late','completed_untimed'))::int completed,
      count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='overdue')::int overdue,
      count(*) filter(where bucket='late')::int late,count(*) filter(where bucket='completed_untimed')::int completed_untimed,
      count(*) filter(where bucket='pending')::int pending,count(*) filter(where bucket='in_progress')::int in_progress
    from ok group by work_kind
  ), rollup_branch as (
    select p.branch_id id,coalesce(p.branch_name,'No branch') name,sum(p.assigned)::int assigned,sum(p.on_time)::int on_time,sum(p.late)::int late,
      sum(p.completed_untimed)::int completed_untimed,sum(p.pending)::int pending,sum(p.in_progress)::int in_progress,sum(p.overdue)::int overdue
    from people p group by 1,2
  ), rollup_dept as (
    select p.department_id id,coalesce(p.department_name,'No department') name,sum(p.assigned)::int assigned,sum(p.on_time)::int on_time,sum(p.late)::int late,
      sum(p.completed_untimed)::int completed_untimed,sum(p.pending)::int pending,sum(p.in_progress)::int in_progress,sum(p.overdue)::int overdue
    from people p group by 1,2
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object(
        'assigned',count(*) filter(where bucket<>'excluded'),
        'on_time',count(*) filter(where bucket='on_time'),'late',count(*) filter(where bucket='late'),
        'completed_untimed',count(*) filter(where bucket='completed_untimed'),'pending',count(*) filter(where bucket='pending'),
        'in_progress',count(*) filter(where bucket='in_progress'),'overdue',count(*) filter(where bucket='overdue'),
        'excluded',count(*) filter(where bucket='excluded'),
        'excluded_rejected',count(*) filter(where excluded_reason='rejected'),'excluded_skipped',count(*) filter(where excluded_reason='skipped'),
        'excluded_stopped',count(*) filter(where excluded_reason='stopped'),'excluded_cancelled_run',count(*) filter(where excluded_reason='cancelled_run'),
        'work_items',count(distinct work_id) filter(where bucket<>'excluded')) from r),
    'employees',coalesce((select jsonb_agg(to_jsonb(p) order by p.overdue desc,(p.pending+p.in_progress+p.overdue) desc,p.employee_name) from people p),'[]'::jsonb),
    'flows',coalesce((select jsonb_agg(to_jsonb(f) order by f.overdue desc,(f.pending+f.in_progress+f.overdue) desc,f.flow_name) from flows f),'[]'::jsonb),
    'trend',coalesce((select jsonb_agg(to_jsonb(t) order by t.bucket_start) from trend t),'[]'::jsonb),
    'kinds',coalesce((select jsonb_agg(to_jsonb(k) order by k.work_kind) from kinds k),'[]'::jsonb),
    'branches',case when v_team then coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from rollup_branch x where x.assigned>0),'[]'::jsonb) else '[]'::jsonb end,
    'departments',case when v_team then coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from rollup_dept x where x.assigned>0),'[]'::jsonb) else '[]'::jsonb end
  ) into v_result;

  -- Current backlog: open work whose deadline passed BEFORE the period began. Reported beside
  -- the cohort, never added to it.
  select jsonb_build_object('overdue_before_period',count(*),'people',count(distinct person_id)) into v_backlog
  from performance_work_rows_v1(v_tenant,null,s,v_branch,v_dept,v_user,v_flow,v_kind,true,(c->>'include_inactive')::boolean) where bucket='overdue' and c->>'range' is null and (c->>'designation_id' is null or person_id in (select du.id from user_profiles du where du.designation_id=(c->>'designation_id')::uuid));

  -- FMS start forms: standing assignments, current count only.
  select count(*) into v_starters from fms_starter_assignments sa join user_profiles u on u.id=sa.user_profile_id
  join fms_flows f on f.id=sa.fms_flow_id
  where sa.tenant_id=v_tenant and sa.status='pending' and f.status='published' and coalesce(f.is_active,true)
    and v_kind in ('all','fms') and (v_flow is null or f.family_id=v_flow)
    and (v_branch is null or u.branch_id=v_branch) and (v_dept is null or u.department_id=v_dept) and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id)
    and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid)
    and (not v_team or public.employee_in_roster(u,(c->>'include_inactive')::boolean));

  return v_result||jsonb_build_object('version',1,'generatedAt',now(),'timezone',tz,'scope',c->>'scope','canTeam',(c->>'can_team')::boolean,
    'from',c->>'from','to',c->>'to','range',c->>'range','statisticsSince',public.task_statistics_since_v1(v_tenant),'granularity',v_gran,'backlog',v_backlog,'pendingStartForms',v_starters);
end $function$;

create or replace function public.get_task_performance_records_v1(p_context jsonb, p_bucket text, p_stage_key text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare c jsonb; v_tenant uuid; s timestamptz; e timestamptz; v_result jsonb;
begin
  c:=task_performance_context_v1(p_context);
  if p_bucket is null or p_bucket not in ('assigned','completed','on_time','late','completed_untimed','remaining','pending','in_progress','overdue','excluded','backlog',
      'follow_ups_3','follow_ups_2','follow_ups_1','follow_ups_0','delayed_followed_up','delayed_not_followed_up') then
    raise exception 'Record selector is invalid' using errcode='22023'; end if;
  if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid pagination' using errcode='22023'; end if;
  if p_stage_key is not null and p_stage_key !~ '^[A-Za-z0-9_:-]{1,100}$' then raise exception 'Invalid stage filter' using errcode='22023'; end if;
  v_tenant:=(c->>'tenant_id')::uuid; s:=(c->>'start_at')::timestamptz; e:=(c->>'end_at')::timestamptz;
  with r as materialized (
    select x.person_id,x.work_kind,x.work_id,x.task_id,x.instance_id,x.raw_status,x.due,x.done_at,x.excluded_reason,x.bucket
    from performance_work_rows_v2(v_tenant,case when p_bucket='backlog' then null else s end,case when p_bucket='backlog' then s else e end,
      (c->>'branch_id')::uuid,(c->>'department_id')::uuid,(c->>'user_profile_id')::uuid,(c->>'flow_id')::uuid,c->>'kind',p_bucket='backlog',(c->>'include_inactive')::boolean,
      case when p_bucket='backlog' then 'due' else c->>'cohort' end,(c->>'designation_id')::uuid,c->>'search') x
    where (p_stage_key is null or x.stage_key=p_stage_key)
      and case p_bucket
        when 'assigned' then x.bucket<>'excluded'
        when 'completed' then x.bucket in ('on_time','late','completed_untimed')
        when 'remaining' then x.bucket in ('pending','in_progress','overdue')
        when 'backlog' then x.bucket='overdue'
        when 'follow_ups_3' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_2' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_1' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_0' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'delayed_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'delayed_not_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        else x.bucket=p_bucket end
  ), page as (
    select * from r order by (bucket='overdue') desc,case when bucket='overdue' then due end asc,due desc,work_id,person_id
    offset p_offset limit p_limit
  ), described as (
    -- Names and titles for the page only. FMS rows show workflow, stage and reference, never
    -- the run's free-text title (it can hold a customer name).
    select p.*,u.employee_name,coalesce(t.title,concat(ff.name,' · ',st.name)) title,fi.reference_number,ff.name flow_name,st.name stage_name
    from page p
    left join user_profiles u on u.id=p.person_id
    left join task_instances t on t.id=p.task_id
    left join fms_instance_stages v on p.work_kind='fms_step' and p.instance_id is not null and v.id=p.work_id
    left join fms_instances fi on fi.id=v.fms_instance_id
    left join fms_flows ff on ff.id=fi.fms_flow_id
    left join fms_stages st on st.id=v.fms_stage_id
  )
  select jsonb_build_object('total',(select count(*) from r),'offset',p_offset,'limit',p_limit,'as_of',now(),
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'work_id',d.work_id,'person_id',d.person_id,'employee_name',d.employee_name,'work_kind',d.work_kind,'title',d.title,
      'task_id',d.task_id,'instance_id',d.instance_id,'stage_id',case when d.work_kind='fms_step' and d.instance_id is not null then d.work_id end,
      'reference_number',d.reference_number,'flow_name',d.flow_name,'stage_name',d.stage_name,'status',d.raw_status,'bucket',d.bucket,
      'excluded_reason',d.excluded_reason,'follow_up_log',work_follow_up_log_v1(d.work_id,d.person_id,null),'due',d.due,'done_at',d.done_at,
      'overdue_minutes',case when d.bucket='overdue' then floor(extract(epoch from now()-d.due)/60)::int end,
      'delay_minutes',case when d.bucket='late' then floor(extract(epoch from d.done_at-d.due)/60)::int end)
      order by (d.bucket='overdue') desc,case when d.bucket='overdue' then d.due end asc,d.due desc,d.work_id,d.person_id)
      from described d),'[]'::jsonb)) into v_result;
  return v_result;
end $function$;

create or replace function public.get_home_my_work(p_range text DEFAULT 'today'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  actor user_profiles;
  tz text;
  v_today date;
  v_from timestamptz;
  v_to timestamptz;
  result jsonb;
begin
  perform assert_module_access('home');
  actor := assert_reporting_actor();
  if p_range is null or p_range not in ('today', 'overall') then
    raise exception 'Unknown range' using errcode = '22023';
  end if;
  select coalesce(t.timezone, 'Asia/Kolkata') into tz from tenants t where t.id = actor.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode = '42501'; end if;
  v_today := (now() at time zone tz)::date;
  v_from := v_today::timestamp at time zone tz;
  v_to := (v_today + 1)::timestamp at time zone tz;
  select jsonb_build_object(
    'range', p_range,
    'total', count(*),
    'pending', count(*) filter (where r.bucket in ('pending', 'in_progress')),
    'done', count(*) filter (where r.bucket in ('on_time', 'late', 'completed_untimed')),
    'overdue', count(*) filter (where r.bucket = 'overdue'),
    'as_of', now(), 'statistics_since', public.task_statistics_since_v1(actor.tenant_id),
    'fms', count(*) filter (where r.work_kind like 'fms%'))
  into result
  from performance_work_rows_v2(actor.tenant_id, case when p_range = 'today' then v_from end,
      case when p_range = 'today' then v_to else 'infinity'::timestamptz end, null, null, actor.id, null, 'all', false, null,
      case when p_range = 'today' then 'today' else 'due' end, null, null) r
  where r.bucket <> 'excluded';
  return result;
end;
$function$;

create or replace function public.get_home_delegation_counts(p_range text DEFAULT 'overall'::text)
 RETURNS TABLE(user_profile_id uuid, assigned integer, pending integer, completed integer, on_time integer, late integer, overdue integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  actor user_profiles := home_quick_delegation_actor();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date;
  v_to date;
begin
  if p_range is null or p_range not in ('overall', 'today', 'week', 'month') then
    raise exception 'Unknown range' using errcode = '22023';
  end if;
  v_from := case p_range when 'today' then v_today
    when 'week' then v_today - (extract(isodow from v_today)::integer - 1)
    when 'month' then date_trunc('month', v_today)::date end;
  v_to := case p_range when 'today' then v_today + 1
    when 'week' then v_from + 7
    when 'month' then (date_trunc('month', v_today) + interval '1 month')::date end;
  return query
  with people as (
    select p.pinned_profile_id pid
    from home_pinned_employees p
    join user_profiles u on u.id = p.pinned_profile_id
    where p.owner_profile_id = actor.id and p.tenant_id = actor.tenant_id
      and task_author_recipient_eligible(u.id)
      and (actor.user_role in ('super_admin', 'admin', 'hr')
        or (actor.user_role = 'manager' and u.branch_id = actor.branch_id))
  ), work as (
    select pe.pid, r.bucket
    from people pe
    cross join lateral performance_work_rows_v1(actor.tenant_id, null, 'infinity'::timestamptz, null, null, pe.pid, null, 'all', false) r
    where r.bucket <> 'excluded'
      and (p_range = 'overall'
        or (r.due >= (v_from::timestamp at time zone 'Asia/Kolkata') and r.due < (v_to::timestamp at time zone 'Asia/Kolkata'))
        or r.bucket = 'overdue'
        -- Today is the same working day as the person's own Home: work finished today counts as done today.
        or p_range = 'today' and r.done_at >= (v_from::timestamp at time zone 'Asia/Kolkata') and r.done_at < (v_to::timestamp at time zone 'Asia/Kolkata'))
  )
  select pe.pid,
    count(w.bucket)::integer,
    (count(*) filter (where w.bucket in ('pending', 'in_progress', 'overdue')))::integer,
    (count(*) filter (where w.bucket in ('on_time', 'late', 'completed_untimed')))::integer,
    (count(*) filter (where w.bucket = 'on_time'))::integer,
    (count(*) filter (where w.bucket = 'late'))::integer,
    (count(*) filter (where w.bucket = 'overdue'))::integer
  from people pe
  left join work w on w.pid = pe.pid
  group by pe.pid;
end;
$function$;

create or replace function public.task_workspace_page(p_filter jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
 a user_profiles:=current_profile(); admin_view boolean:=has_permission('tasks.view_all'); manager_view boolean:=has_permission('tasks.manage_team'); scope_filter uuid[]:=org_my_branch_filter();
 fms_module_enabled boolean; q text; kind_filter text; status_filter text; priority_filter text; section_filter text; requirement_filter text; ordering text; mode text;
 day_from date; day_to date; day_start timestamptz:=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'; result jsonb;
begin
 perform assert_module_access('checklist_tasks');
 fms_module_enabled:=module_accessible('fms_builder',false);
 if a.id is null or not current_profile_is_active() then raise exception 'Task page access denied' using errcode='42501'; end if;
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid task page' using errcode='22023'; end if;
 if p_filter is null or jsonb_typeof(p_filter)<>'object' then raise exception 'Invalid task filters' using errcode='22023'; end if;
 if exists(select 1 from jsonb_each(p_filter) e where e.key not in ('query','kind','status','priority','from','to','subsection','requirement','sort','mode','scope') or jsonb_typeof(e.value)<>'string') then raise exception 'Invalid task filters' using errcode='22023'; end if;
 q:=btrim(coalesce(p_filter->>'query','')); kind_filter:=coalesce(p_filter->>'kind','all'); status_filter:=coalesce(p_filter->>'status','all');
 priority_filter:=coalesce(p_filter->>'priority','all'); section_filter:=coalesce(p_filter->>'subsection','any');
 requirement_filter:=coalesce(p_filter->>'requirement','all'); ordering:=coalesce(p_filter->>'sort','due'); mode:=coalesce(p_filter->>'mode','explore');
 if p_filter ? 'scope' and p_filter->>'scope' not in ('today','overall','overdue') then raise exception 'Invalid task scope' using errcode='22023'; end if;
 if length(q)>200 or kind_filter not in ('all','one_time','recurring','crm','fms') or status_filter not in ('all','pending','overdue','completed','todo','started')
 or priority_filter not in ('all','high','medium','low') or section_filter not in ('any','mine','delegated','inLoop','fms','all')
 or requirement_filter not in ('all','upload','form','remark') or ordering not in ('due','newest','priority') or mode not in ('board','explore') then
 raise exception 'Invalid task filters' using errcode='22023'; end if;
 if section_filter='all' and not admin_view then raise exception 'All tasks access denied' using errcode='42501'; end if;
 begin
  if nullif(p_filter->>'from','') is not null then
   if p_filter->>'from' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Invalid date'; end if;
   day_from:=(p_filter->>'from')::date;
  end if;
  if nullif(p_filter->>'to','') is not null then
   if p_filter->>'to' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Invalid date'; end if;
   day_to:=(p_filter->>'to')::date;
  end if;
  if day_from>day_to then raise exception 'Invalid date'; end if;
 exception when others then raise exception 'Invalid task dates' using errcode='22023'; end;
 with ordinary as (
  select t.id,t.status,t.task_type,t.task_template_id,t.created_by,
   coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) deadline,t.created_at,t.actual_datetime done_at,t.priority,
   t.requires_upload,t.requires_form,t.requires_remark,
   concat_ws(' ',t.title,t.description,t.core_task_label) searchable,
   case when t.source in ('crm','crm_walkin') then 'crm' when t.task_template_id is not null then 'recurring' else 'one_time' end kind,
   exists(select 1 from task_assignees x where x.task_instance_id=t.id and x.user_profile_id=a.id and x.is_active and x.role_at_task='doer') assigned,
   exists(select 1 from task_watchers x where x.task_instance_id=t.id and x.user_profile_id=a.id) watched,
   t.status='blocked' and not exists(select 1 from task_assignees x where x.task_instance_id=t.id and x.is_active and x.role_at_task='doer') coverage
  from task_instances t where t.tenant_id=a.tenant_id and t.deleted_at is null
   and not (t.task_type='fms' and exists(select 1 from fms_instance_stages m where m.id=any(array[t.id,t.source_ref_id])))
   and (((admin_view or manager_view) and org_task_in_filter(scope_filter,t.id,t.branch_id,t.created_by)) or t.created_by=a.id
    or exists(select 1 from task_assignees x where x.task_instance_id=t.id and x.user_profile_id=a.id and x.is_active)
    or exists(select 1 from task_watchers x where x.task_instance_id=t.id and x.user_profile_id=a.id))
 ), workflow as (
  select s.id,s.status,'fms'::task_type task_type,null::uuid task_template_id,i.started_by created_by,
   s.planned_datetime deadline,s.created_at,s.actual_datetime,i.priority,d.requires_upload,(d.form_template_id is not null) requires_form,d.requires_remark,
   concat_ws(' ',f.name,d.name,d.method,i.title,i.reference_number,null::text) searchable,'fms'::text kind,
   a.id=any(s.assigned_to) assigned,false watched,false coverage
  from fms_instance_stages s join fms_instances i on i.id=s.fms_instance_id
   join fms_stages d on d.id=s.fms_stage_id join fms_flows f on f.id=i.fms_flow_id
  where i.tenant_id=a.tenant_id and cardinality(s.assigned_to)>0
    and (i.status<>'cancelled' or s.status='completed') and (s.status <> 'completed' or coalesce(s.actual_datetime, '-infinity'::timestamptz) >= (select public.task_statistics_start(a.tenant_id))) and fms_module_enabled and can_read_fms_instance(i.id)
  union all
  select s.id,'pending'::task_status,'fms'::task_type,null::uuid,s.assigned_by,s.due_at,s.created_at,s.completed_at,'medium'::task_priority,
   false,true,false,concat_ws(' ',f.name,d.name,d.method),'fms',s.user_profile_id=a.id,false,false
  from fms_starter_assignments s join fms_flows f on f.id=s.fms_flow_id join fms_stages d on d.id=s.fms_stage_id
  where s.tenant_id=a.tenant_id and s.status='pending' and fms_module_enabled and ((admin_view and org_record_in_filter(scope_filter,null,array[s.user_profile_id,s.assigned_by])) or s.user_profile_id=a.id)
 ), membership as (
  select *,not (watched and not assigned) and (assigned or (manager_view and coverage))
    and task_type<>'fms' and (admin_view or task_template_id is not null or (assigned and created_by = a.id)) mine,
   task_type<>'fms' and not (watched and not assigned) and case when admin_view then created_by=a.id else assigned and task_template_id is null and task_type<>'fms' and created_by is distinct from a.id end delegated,
   watched and not assigned in_loop,
   case when status='completed' then 'completed' when status='overdue' or deadline<now() then 'overdue' else 'pending' end bucket
  from (select * from ordinary union all select * from workflow) t
 ), filtered_before_name as materialized (
  select *,case when section_filter in ('mine','delegated','inLoop','fms','all') then section_filter
   when in_loop then 'inLoop' when kind='fms' and assigned then 'fms' when mine then 'mine' when delegated then 'delegated' else 'all' end subsection
  from membership where (coalesce(p_filter->>'scope','overall')='overall' or task_work_in_scope(p_filter->>'scope',deadline,status::text,done_at))
   and (section_filter<>'fms' or id in (select id from fms_workspace_rows('{}') where (bucket='completed' and status_filter='completed' or bucket in ('pending','overdue') and status_filter<>'completed' or mode='explore' and status_filter='all' or p_filter ? 'scope' and (status_filter='all' or bucket=status_filter)))) and (case section_filter when 'all' then admin_view when 'mine' then mine when 'delegated' then delegated when 'inLoop' then in_loop when 'fms' then kind='fms' and assigned else mine or delegated or in_loop or kind='fms' and assigned or admin_view end)
   and (p_filter ? 'scope' or mode='explore' or section_filter='all' or section_filter='fms' and status_filter='completed' or
    (task_type='fms' and status in ('pending','in_progress','in_review','overdue')) or
    (task_type<>'fms' and (deadline>=day_start and deadline<day_start+interval '1 day'
      or (status not in ('completed','rejected','blocked') and (deadline<day_start or (deadline>=day_start+interval '1 day' and task_template_id is null))))))
   
   and (kind_filter='all' or kind=kind_filter) and (priority_filter='all' or priority::text=priority_filter)
   and (day_from is null or deadline>=day_from::timestamp at time zone 'Asia/Kolkata')
   and (day_to is null or deadline<(day_to+1)::timestamp at time zone 'Asia/Kolkata')
   and (requirement_filter='all' or requirement_filter='upload' and requires_upload or requirement_filter='form' and requires_form or requirement_filter='remark' and requires_remark)
 ), authorized_name_work as materialized (
  select work.id from filtered_before_name candidate join fms_instance_stages work on work.id=candidate.id
  where q<>'' and fms_module_enabled and candidate.kind='fms' and can_read_fms_work_context(work.id)
 ), record_names as materialized (
  select * from fms_work_record_names_authorized(array(select id from authorized_name_work))
 ), filtered as materialized (
  select candidate.* from filtered_before_name candidate left join record_names on record_names.work_id=candidate.id
  where q='' or strpos(lower(concat_ws(' ',candidate.searchable,record_names.record_name)),lower(q))>0
 ), numbered as (
  select *,row_number() over(order by
   case when mode='board' and status_filter='completed' then deadline end desc nulls last,case when mode='board' and status_filter<>'completed' then deadline end asc nulls last,case when mode='board' then case priority when 'high' then 3 when 'medium' then 2 else 1 end end desc nulls last,case when mode='board' then id end desc,
   case when mode='explore' and ordering='priority' then case priority when 'high' then 3 when 'medium' then 2 else 1 end end desc nulls last,
   case when mode='explore' and ordering='newest' then created_at end desc nulls last,
   case when mode='explore' and ordering<>'newest' then deadline end asc nulls last,case when mode='explore' and ordering='due' then case priority when 'high' then 3 when 'medium' then 2 else 1 end end desc nulls last,id asc) position
  from filtered where status_filter='all' or bucket=status_filter
   or status_filter='started' and bucket='pending' and status in ('in_progress','in_review')
   or status_filter='todo' and bucket='pending' and status not in ('in_progress','in_review')
 ), page as (select * from numbered order by position limit p_limit offset p_offset)
 select jsonb_build_object('ids',coalesce((select jsonb_agg(id order by position) from page),'[]'::jsonb),
  'sections',coalesce((select jsonb_object_agg(id,subsection) from page),'{}'::jsonb),
  'total',(select count(*) from numbered),
  'counts',jsonb_build_object('pending',count(*) filter(where bucket='pending'),'overdue',count(*) filter(where bucket='overdue'),
   'completed',count(*) filter(where bucket='completed'),'open',count(*) filter(where bucket<>'completed'),
   'started',count(*) filter(where bucket='pending' and status in ('in_progress','in_review'))))
 into result from filtered;
 return result;
end;
$function$;

create or replace function public.fms_workspace_rows(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(id uuid, family_id uuid, flow_id uuid, stage_id uuid, instance_id uuid, form_id uuid, starting boolean, workflow_name text, stage_name text, version integer, pipeline text, sort_order integer, visit_number integer, due_at timestamp with time zone, status text, bucket text, reference text, description text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 with actor as materialized (select profile.*,current_profile_is_active() workspace_actor_active,
   module_accessible('fms_builder',false) workspace_fms_enabled from current_profile() profile), work as materialized (
  select w.id,coalesce(f.family_id,f.id) family_id,f.id flow_id,d.id stage_id,i.id instance_id,d.form_template_id form_id,false starting,
   f.name workflow_name,d.name stage_name,f.version,coalesce(d.planned_time_rule->>'pipelineName','') pipeline,d.sort_order,w.visit_number,w.planned_datetime due_at,w.actual_datetime done_at,w.status::text,
   case when w.status='completed' then 'completed'
    when exists(select 1 from fms_instance_stage_assignees contributor where contributor.fms_instance_stage_id=w.id and contributor.user_profile_id=a.id and contributor.is_active and contributor.status='completed')
      or i.status in ('on_hold','completed') or w.status in ('blocked','rejected')
      or w.status='in_review' and (d.step_type<>'approval' or not has_permission('tasks.manage_team')) then 'waiting'
    when w.status='overdue' or w.planned_datetime<now() then 'overdue' else 'pending' end bucket,
   i.reference_number reference,coalesce(d.planned_time_rule#>>'{taskDisplay,shortDescription}',d.method,'') description
  from actor a join fms_instances i on i.tenant_id=a.tenant_id join fms_instance_stages w on w.fms_instance_id=i.id
   join fms_stages d on d.id=w.fms_stage_id join fms_flows f on f.id=i.fms_flow_id
  where a.workspace_actor_active and a.workspace_fms_enabled and (a.id=any(w.assigned_to) or p_filter->>'scope'='all' and w.status in ('pending','in_progress','in_review','overdue') and i.status in ('active','overdue') and cardinality(w.assigned_to)>0)
   and can_read_fms_work_context(w.id) and (w.status <> 'completed' or coalesce(w.actual_datetime, '-infinity'::timestamptz) >= (select public.task_statistics_start(a.tenant_id))) and (i.status<>'cancelled' or w.status='completed') and coalesce(w.outcome,'') not in ('condition_skipped','workflow_closed')
  union all
  select s.id,coalesce(f.family_id,f.id),f.id,d.id,null,s.form_template_id,true,f.name,'Starting Form',f.version,'',-1,0,s.due_at,s.completed_at,s.status,
   case when s.status='completed' then 'completed' when s.due_at<now() then 'overdue' else 'pending' end,'',coalesce(d.method,'')
  from actor a join fms_starter_assignments s on s.tenant_id=a.tenant_id and s.user_profile_id=a.id and (s.status <> 'completed' or coalesce(s.completed_at, '-infinity'::timestamptz) >= (select public.task_statistics_start(a.tenant_id)))
   join fms_flows f on f.id=s.fms_flow_id join fms_stages d on d.id=s.fms_stage_id
  where a.workspace_actor_active and a.workspace_fms_enabled and (s.status='pending' or s.status='completed' and not exists(
   select 1 from fms_instances started join fms_instance_stages visit on visit.fms_instance_id=started.id
   where started.tenant_id=s.tenant_id and started.fms_flow_id=s.fms_flow_id
    and started.context->>'starter_assignment_id'=s.id::text
    and visit.fms_stage_id=s.fms_stage_id and visit.status='completed' and visit.visit_number=1
    and a.id=any(visit.assigned_to) and visit.form_submission_id is not null
    and visit.form_submission_id::text=started.context->>'form_submission_id'
    and can_read_fms_work_context(visit.id)))
 )
 , selected as materialized (select * from work where (coalesce(p_filter->>'dateScope','overall')='overall' or task_work_in_scope(p_filter->>'dateScope',due_at,bucket,done_at)) and (nullif(p_filter->>'familyId','') is null or family_id=nullif(p_filter->>'familyId','')::uuid)
  and (nullif(p_filter->>'stageId','') is null or stage_id=nullif(p_filter->>'stageId','')::uuid)
  and (nullif(p_filter->>'from','') is null or due_at>=nullif(p_filter->>'from','')::date::timestamp at time zone 'Asia/Kolkata')
  and (nullif(p_filter->>'to','') is null or due_at<(nullif(p_filter->>'to','')::date+1)::timestamp at time zone 'Asia/Kolkata')
  ), record_names as materialized (
  select * from fms_work_record_names_authorized(array(select id from selected
   where not starting and btrim(coalesce(p_filter->>'query',''))<>''))
 ) select selected.id,selected.family_id,selected.flow_id,selected.stage_id,selected.instance_id,selected.form_id,selected.starting,selected.workflow_name,selected.stage_name,selected.version,selected.pipeline,selected.sort_order,selected.visit_number,selected.due_at,selected.status,selected.bucket,selected.reference,selected.description from selected left join record_names on record_names.work_id=selected.id
 where case when btrim(coalesce(p_filter->>'query',''))='' then true else
   strpos(lower(concat_ws(' ',workflow_name,stage_name,reference,case when not starting then record_names.record_name end)),lower(btrim(p_filter->>'query')))>0 end
$function$;

/**
 * Task Control's people, branch and department figures, and the same figures added up (`summary`),
 * read in one statement so a tile and a table can never come from two moments.
 * Accepts the shared filter: from/to or range ('today', 'all_time'), branch, department, person, kind, search.
 */
create or replace function public.get_employee_task_progress(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' set plan_cache_mode to 'force_custom_plan' as $function$
declare
  v_actor user_profiles;
  v_today date:=(now() at time zone 'Asia/Kolkata')::date;
  v_range text:=nullif(p_context->>'range','');
  v_from date:=nullif(p_context->>'from','')::date;
  v_to date:=nullif(p_context->>'to','')::date;
  v_branch uuid:=nullif(p_context->>'branch_id','')::uuid;
  v_department uuid:=nullif(p_context->>'department_id','')::uuid;
  v_user uuid:=nullif(p_context->>'user_profile_id','')::uuid;
  v_kind text:=coalesce(nullif(p_context->>'kind',''),'all');
  v_search text:=nullif(lower(btrim(coalesce(p_context->>'search',''))),'');
  v_result jsonb;
begin
  perform public.assert_module_enabled('task_templates');
  select * into v_actor from current_profile() p where p.account_status='active' and p.is_login_enabled;
  if v_actor.id is null or v_actor.user_role not in ('super_admin','admin','hr','manager') then raise exception 'Employee progress is not authorized' using errcode='42501'; end if;
  if v_range is not null and v_range not in ('all_time','today') then raise exception 'Date range is invalid' using errcode='22023'; end if;
  -- No dates at all means today, the working day Home shows leaders.
  if v_range is null and v_from is null and v_to is null then v_range:='today'; end if;
  v_from:=case when v_range='today' then v_today else coalesce(v_from,v_today) end;
  v_to:=case when v_range='today' then v_today else coalesce(v_to,v_from) end;
  if v_range is null and (v_to<v_from or v_to-v_from>366) then raise exception 'Date range is invalid' using errcode='22023'; end if;
  if v_kind not in ('all','one_time','recurring','crm','fms') then raise exception 'Task kind is invalid' using errcode='22023'; end if;
  if length(v_search)>200 then raise exception 'Search is too long' using errcode='22023'; end if;
  if v_actor.user_role='manager' and v_branch is not null and v_branch<>v_actor.branch_id then raise exception 'Branch is not authorized' using errcode='42501'; end if;
  if v_actor.user_role='manager' then v_branch:=v_actor.branch_id; end if;
  with work as materialized (
    select r.person_id,r.work_id,r.bucket
    from performance_work_rows_v2(v_actor.tenant_id,
      case when v_range='all_time' then null else v_from::timestamp at time zone 'Asia/Kolkata' end,
      case when v_range='all_time' then 'infinity'::timestamptz else (v_to+1)::timestamp at time zone 'Asia/Kolkata' end,
      v_branch,v_department,v_user,null,v_kind,false,false,case when v_range='today' then 'today' else 'due' end,null,v_search) r
    where r.bucket<>'excluded'
  ), employees as (
    select w.person_id user_profile_id,u.employee_name,u.branch_id,coalesce(b.name,'No branch') branch_name,u.department_id,d.name department_name,
      w.assigned,w.on_time+w.late+w.untimed completed,w.on_time on_time_completed,w.late,w.untimed completed_untimed,
      w.pending+w.in_progress+w.overdue remaining,w.pending,w.in_progress,w.overdue
    from (select person_id,count(*)::int assigned,
        (count(*) filter(where bucket='on_time'))::int on_time,(count(*) filter(where bucket='late'))::int late,
        (count(*) filter(where bucket='completed_untimed'))::int untimed,(count(*) filter(where bucket='pending'))::int pending,
        (count(*) filter(where bucket='in_progress'))::int in_progress,(count(*) filter(where bucket='overdue'))::int overdue
      from work group by person_id) w
    join user_profiles u on u.id=w.person_id
    left join branches b on b.id=u.branch_id
    left join departments d on d.id=u.department_id
  ), departments as (
    select department_id,department_name,sum(assigned)::int assigned,sum(completed)::int completed,
      sum(on_time_completed)::int on_time_completed,sum(remaining)::int remaining,sum(overdue)::int overdue from employees group by 1,2
  ), branches as (
    select branch_id,branch_name,sum(assigned)::int assigned,sum(completed)::int completed,
      sum(on_time_completed)::int on_time_completed,sum(remaining)::int remaining,sum(overdue)::int overdue from employees group by 1,2
  )
  select jsonb_build_object(
    'employees',coalesce((select jsonb_agg(to_jsonb(employees) order by employee_name,user_profile_id) from employees),'[]'::jsonb),
    'departments',coalesce((select jsonb_agg(to_jsonb(departments) order by department_name) from departments),'[]'::jsonb),
    'branches',coalesce((select jsonb_agg(to_jsonb(branches) order by branch_name) from branches),'[]'::jsonb),
    'summary',(select jsonb_build_object('assigned',count(*),'unique_tasks',count(distinct work_id),
      'on_time',count(*) filter(where bucket='on_time'),'late',count(*) filter(where bucket='late'),
      'completed_untimed',count(*) filter(where bucket='completed_untimed'),'pending',count(*) filter(where bucket='pending'),
      'in_progress',count(*) filter(where bucket='in_progress'),'overdue',count(*) filter(where bucket='overdue')) from work),
    'filters',jsonb_build_object('range',v_range,'from',case when v_range is distinct from 'all_time' then v_from end,
      'to',case when v_range is distinct from 'all_time' then v_to end,'branch_id',v_branch,'department_id',v_department,
      'user_profile_id',v_user,'kind',v_kind,'search',v_search),
    'as_of',now(),'statistics_since',public.task_statistics_since_v1(v_actor.tenant_id)
  ) into v_result;
  return v_result;
end $function$;

/**
 * Task Control's task list and evidence. One row per piece of work. Rows counted in the figures come from the
 * same projection as every figure (`counted`); a row an administrator still has to see, but that no figure
 * counts, says why in `not_counted_reason`: a start form, open FMS work outside the period, rejected work, or
 * work with no active doer.
 */
create or replace function public.get_task_evidence_workspace(p_filter jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path to 'public' set plan_cache_mode to 'force_custom_plan' as $function$
declare
  v_actor user_profiles; v_range text:=nullif(p_filter->>'range',''); v_from date; v_to date; v_branch uuid; v_department uuid;
  v_user uuid; v_search text; v_page integer; v_page_size integer; v_view text; v_kind text; v_result jsonb;
  v_today date:=(now() at time zone 'Asia/Kolkata')::date; v_start timestamptz; v_end timestamptz; v_cohort text;
begin
  perform public.assert_module_enabled('task_templates');
  select * into v_actor from current_profile() where auth_user_id=auth.uid();
  if v_actor.id is null or not current_profile_is_active()
     or v_actor.user_role not in ('super_admin','admin','manager','hr') then
    raise exception 'Task evidence workspace access denied' using errcode='42501';
  end if;
  if v_range is not null and v_range not in ('all_time','today') then raise exception 'Date range is invalid' using errcode='22023'; end if;
  v_from:=case when v_range='today' then v_today else coalesce(nullif(p_filter->>'from','')::date,v_today-29) end;
  v_to:=case when v_range='today' then v_today else coalesce(nullif(p_filter->>'to','')::date,v_today) end;
  if v_range is null and (v_to<v_from or v_to-v_from>366) then raise exception 'Date range is invalid' using errcode='22023'; end if;
  v_cohort:=case when v_range='today' then 'today' else 'due' end;
  v_start:=case when v_range='all_time' then null else v_from::timestamp at time zone 'Asia/Kolkata' end;
  v_end:=case when v_range='all_time' then 'infinity'::timestamptz else (v_to+1)::timestamp at time zone 'Asia/Kolkata' end;
  v_branch:=nullif(p_filter->>'branch_id','')::uuid;
  v_department:=nullif(p_filter->>'department_id','')::uuid;
  v_user:=nullif(p_filter->>'user_profile_id','')::uuid;
  v_search:=lower(btrim(coalesce(p_filter->>'search','')));
  if length(v_search)>200 then raise exception 'Search is too long' using errcode='22023'; end if;
  v_page:=greatest(1,coalesce(nullif(p_filter->>'page','')::integer,1));
  v_page_size:=least(100,greatest(10,coalesce(nullif(p_filter->>'page_size','')::integer,25)));
  v_view:=coalesce(nullif(p_filter->>'view',''),'all');
  if v_view not in ('all','checklist','upload','awaiting_evidence','overdue','completed','remaining') then
    raise exception 'Task view is invalid' using errcode='22023';
  end if;
  v_kind:=coalesce(nullif(p_filter->>'kind',''),'all');
  if v_kind not in ('all','one_time','recurring','crm','fms') then
    raise exception 'Task kind is invalid' using errcode='22023';
  end if;
  if v_actor.user_role='manager' then
    if v_branch is not null and v_branch<>v_actor.branch_id then
      raise exception 'Branch is not authorized' using errcode='42501';
    end if;
    v_branch:=v_actor.branch_id;
  end if;

  with canon as materialized (
    select r.work_id,r.task_id,r.instance_id,r.work_kind,max(r.due) due,bool_or(r.bucket='overdue') overdue,count(*)::int assignments
    from performance_work_rows_v2(v_actor.tenant_id,v_start,v_end,v_branch,v_department,v_user,null,'all',false,false,v_cohort,null,nullif(v_search,'')) r
    where r.bucket<>'excluded' group by r.work_id,r.task_id,r.instance_id,r.work_kind
  ), ordinary as (
    select t.id,c.assignments,null::text reason from canon c join task_instances t on t.id=c.task_id
    union all
    -- Work an administrator still has to see that no figure of this period counts: rejected, nobody active is
    -- doing it, or it was planned in the period and its deadline is outside it.
    select t.id,0,case when t.status='rejected' then 'rejected'
        when not exists(select 1 from task_assignees a join user_profiles u on u.id=a.user_profile_id
          where a.task_instance_id=t.id and a.is_active and (a.role_at_task='doer' or a.role_at_task is null) and employee_in_roster(u,false)) then 'no_active_doer'
        else 'outside_period' end
    from public.task_instances t
    where t.tenant_id=v_actor.tenant_id and t.deleted_at is null
      and not (t.task_type='fms' and exists(select 1 from fms_instance_stages m where m.id=any(array[t.id,t.source_ref_id])))
      and (coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)>=coalesce(v_start,'-infinity'::timestamptz)
          and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<v_end
        or t.planned_datetime>=coalesce(v_start,'-infinity'::timestamptz) and t.planned_datetime<v_end
        or v_cohort='today' and public.task_work_in_scope('today',coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime),t.status::text,t.actual_datetime))
      and not exists(select 1 from canon c where c.work_id=t.id)
      -- Someone else's branch keeps its own work: a doer decides the branch, the task's own branch only without one.
      and (v_branch is null or case when exists(select 1 from task_assignees a join user_profiles u on u.id=a.user_profile_id where a.task_instance_id=t.id and a.is_active and employee_in_roster(u,false))
        then exists(select 1 from task_assignees a join user_profiles u on u.id=a.user_profile_id where a.task_instance_id=t.id and a.is_active and employee_in_roster(u,false) and u.branch_id=v_branch)
        else t.branch_id=v_branch end) and org_task_in_filter((select org_my_branch_filter()),t.id,t.branch_id,t.created_by)
      and (v_department is null or t.department_id=v_department)
      and (v_user is null or exists(select 1 from task_assignees a
            where a.task_instance_id=t.id and a.is_active and a.user_profile_id=v_user))
      and (v_search='' or strpos(lower(concat_ws(' ',t.title,t.description)),v_search)>0)
  ), visits as (
    select v.id,c.assignments,null::text reason from canon c join fms_instance_stages v on v.id=c.work_id where c.instance_id is not null
    union all
    -- Open FMS work never disappears because of the period; it is listed, and says it is outside it.
    select v.id,0,case when v.status='rejected' then 'rejected'
        when not exists(select 1 from user_profiles u where u.id=any(v.assigned_to) and employee_in_roster(u,false)) then 'no_active_doer'
        else 'outside_period' end
    from public.fms_instance_stages v
    join public.fms_instances fi on fi.id=v.fms_instance_id
    join public.fms_stages st on st.id=v.fms_stage_id
    join public.fms_flows f on f.id=fi.fms_flow_id
    where fi.tenant_id=v_actor.tenant_id and cardinality(v.assigned_to)>0 and st.step_type in ('task','approval','form')
      and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
      and (fi.status<>'cancelled' and v.status in ('pending','in_progress','in_review','overdue')
        or v.status in ('rejected','blocked') and fi.status<>'cancelled' and v.planned_datetime>=coalesce(v_start,'-infinity'::timestamptz) and v.planned_datetime<v_end
        or v.status='completed' and v.planned_datetime>=coalesce(v_start,'-infinity'::timestamptz) and v.planned_datetime<v_end
          and coalesce(v.actual_datetime,'-infinity'::timestamptz)>=(select public.task_statistics_start(v_actor.tenant_id)))
      and exists(select 1 from user_profiles u where u.id=any(v.assigned_to) and (v_branch is null or u.branch_id=v_branch) and (v_department is null or u.department_id=v_department))
      and org_fms_instance_in_filter((select org_my_branch_filter()),fi.id,fi.branch_id,fi.started_by)
      and (v_user is null or v_user=any(v.assigned_to))
      and (v_search='' or strpos(lower(concat_ws(' ',st.name,f.name,fi.reference_number,fi.title)),v_search)>0)
      and not exists(select 1 from canon c where c.work_id=v.id)
  ), scope as materialized (
    select t.id as task_id,t.title,t.status,t.task_type,coalesce(t.requires_upload,false) as requires_upload,
      t.planned_datetime,t.actual_datetime,coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) as due_datetime,b.name as branch_name,d.name as department_name,
      (select string_agg(u.employee_name,', ' order by u.employee_name)
         from task_assignees a join user_profiles u on u.id=a.user_profile_id
        where a.task_instance_id=t.id and a.is_active) as assignee_names,
      exists(select 1 from task_attachments x where x.task_instance_id=t.id) as has_evidence,
      -- One task carries two independent facts the workspace filters on: the work type a doer sees (an upload
      -- task, or a checkbox one) and whether it is late. Both are derived once here so every branch agrees.
      (t.task_type='delegation' or coalesce(t.requires_upload,false)) as is_upload_work,
      (t.status not in ('completed','rejected') and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<now()) as is_overdue,
      case when t.task_type='fms' then 'fms_step'
           when t.source in ('crm','crm_walkin') then 'crm'
           when t.task_template_id is not null then 'recurring'
           else 'one_time' end as work_kind,
      case t.source when 'crm_walkin' then 'CRM walk-in' when 'crm' then 'CRM client' end as work_context,
      o.assignments,o.reason
    from ordinary o join public.task_instances t on t.id=o.id
    left join branches b on b.id=t.branch_id
    left join departments d on d.id=t.department_id
    union all
    -- FMS steps: one row per activated stage with named doers.
    select fis.id,st.name,fis.status,'fms'::task_type,false,
      coalesce(fis.planned_datetime,fis.activated_at,fis.created_at),fis.actual_datetime,null::timestamptz,
      b.name,d.name,
      (select string_agg(u.employee_name,', ' order by u.employee_name)
         from user_profiles u where u.id=any(fis.assigned_to)),
      false,false,
      coalesce(fis.status='overdue' or (fis.status not in ('completed','rejected') and fis.planned_datetime<now()),false),
      'fms_step',
      f.name||' · '||fi.reference_number,
      v.assignments,v.reason
    from visits v join public.fms_instance_stages fis on fis.id=v.id
    join public.fms_instances fi on fi.id=fis.fms_instance_id
    join public.fms_stages st on st.id=fis.fms_stage_id
    join public.fms_flows f on f.id=fi.fms_flow_id
    left join branches b on b.id=fi.branch_id
    left join departments d on d.id=fi.department_id
    union all
    -- FMS start forms still waiting for their assignee: standing open work, never part of a figure.
    select sa.id,f.name,'pending'::task_status,'fms'::task_type,false,
      sa.created_at,null::timestamptz,null::timestamptz,
      b.name,d.name,u.employee_name,
      false,false,false,
      'fms_start',
      'Start form · '||ft.name,
      0,'start_form'
    from public.fms_starter_assignments sa
    join public.fms_flows f on f.id=sa.fms_flow_id
    join public.form_templates ft on ft.id=sa.form_template_id
    join public.user_profiles u on u.id=sa.user_profile_id
    left join branches b on b.id=u.branch_id
    left join departments d on d.id=u.department_id
    where sa.tenant_id=v_actor.tenant_id
      and sa.status='pending'
      and f.status='published' and coalesce(f.is_active,true)
      and (v_branch is null or u.branch_id=v_branch) and org_record_in_filter((select org_my_branch_filter()),u.branch_id,null)
      and (v_department is null or u.department_id=v_department)
      and (v_user is null or sa.user_profile_id=v_user)
      and (v_search='' or strpos(lower(f.name||' '||ft.name),v_search)>0)
  ), task_scope as (
    -- Tasks-section work only: the evidence figures describe it, each task once.
    select * from scope where work_kind not like 'fms%'
  ), files as (
    select a.size_bytes from task_attachments a join task_scope s on s.task_id=a.task_instance_id
  ), selected as (
    select * from scope where (case v_view
      when 'checklist' then not is_upload_work and work_kind not like 'fms%'
      when 'upload' then is_upload_work
      when 'awaiting_evidence' then requires_upload and not has_evidence
      when 'overdue' then is_overdue
      when 'completed' then status='completed'
      when 'remaining' then status<>'completed'
      else true end)
      and (case v_kind
      when 'fms' then work_kind like 'fms%'
      when 'all' then true
      else work_kind=v_kind end)
  ), outstanding as (
    select * from task_scope where requires_upload and not has_evidence
  ), stats as (
    select jsonb_build_object(
      'tasks_total',count(*),
      'upload_tasks',count(*) filter(where requires_upload),
      'upload_tasks_with_evidence',count(*) filter(where requires_upload and has_evidence),
      'upload_tasks_awaiting_evidence',count(*) filter(where requires_upload and not has_evidence),
      'completed',count(*) filter(where status='completed'),
      'remaining',count(*) filter(where status<>'completed'),
      'overdue',count(*) filter(where is_overdue),
      'evidence_files',(select count(*) from files),
      'evidence_bytes',(select coalesce(sum(size_bytes),0) from files)
    ) as value from task_scope
  ), kind_counts as (
    select jsonb_build_object(
      'all',count(*),
      'one_time',count(*) filter(where work_kind='one_time'),
      'recurring',count(*) filter(where work_kind='recurring'),
      'crm',count(*) filter(where work_kind='crm'),
      'fms',count(*) filter(where work_kind like 'fms%')
    ) as value from scope
  ), membership as (
    -- How the rows of this list add up to the figures elsewhere.
    select jsonb_build_object('unique_tasks',count(*) filter(where reason is null),'assignments',coalesce(sum(assignments),0),
      'start_forms',count(*) filter(where reason='start_form'),'outside_period',count(*) filter(where reason='outside_period'),
      'rejected',count(*) filter(where reason='rejected'),'no_active_doer',count(*) filter(where reason='no_active_doer')) as value from selected
  ), task_page as (
    -- Late work first, then most recent: the reason to open this list is to see
    -- what is outstanding before what is merely old.
    select * from selected order by is_overdue desc,coalesce(due_datetime,planned_datetime) desc,task_id
    limit v_page_size offset (v_page-1)*v_page_size
  ), tasks as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'task_id',p.task_id,'task_title',p.title,'task_type',p.task_type,'task_status',p.status,
      'requires_upload',p.requires_upload,'is_upload_work',p.is_upload_work,'overdue',p.is_overdue,
      'branch_name',p.branch_name,'department_name',p.department_name,'assignee_names',p.assignee_names,
      'planned_datetime',p.planned_datetime,'due_datetime',p.due_datetime,'actual_datetime',p.actual_datetime,
      'work_kind',p.work_kind,'work_context',p.work_context,'counted',p.reason is null,'not_counted_reason',p.reason,
      'attachments',coalesce((
        select jsonb_agg(jsonb_build_object(
          'attachment_id',a.id,'original_filename',a.original_filename,'mime_type',a.mime_type,
          'size_bytes',a.size_bytes,'uploaded_at',a.created_at,'uploaded_by_name',u.employee_name
        ) order by a.created_at desc)
        from task_attachments a left join user_profiles u on u.id=a.uploaded_by
        where a.task_instance_id=p.task_id and p.work_kind not like 'fms%'),'[]'::jsonb)
    ) order by p.is_overdue desc,coalesce(p.due_datetime,p.planned_datetime) desc,p.task_id),'[]'::jsonb) as value
    from task_page p
  ), outstanding_page as (
    select * from outstanding order by coalesce(due_datetime,planned_datetime),task_id limit 100
  ), missing as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'task_id',task_id,'task_title',title,'task_status',status,'assignee_names',assignee_names,
      'branch_name',branch_name,'department_name',department_name,'planned_datetime',planned_datetime,
      'due_datetime',due_datetime,'overdue',is_overdue
    ) order by coalesce(due_datetime,planned_datetime),task_id),'[]'::jsonb) as value from outstanding_page
  )
  select jsonb_build_object(
    'filters',jsonb_build_object('from',case when v_range is distinct from 'all_time' then v_from end,
      'to',case when v_range is distinct from 'all_time' then v_to end,'range',v_range,'branch_id',v_branch,'department_id',v_department,
      'user_profile_id',v_user,'search',v_search,'page',v_page,'page_size',v_page_size,'view',v_view,'kind',v_kind),
    'stats',stats.value,
    'kind_counts',kind_counts.value,
    'membership',membership.value,
    'tasks',tasks.value,
    'tasks_total',(select count(*) from selected),
    'missing',missing.value,
    'missing_total',(select count(*) from outstanding),
    'as_of',now())
  into v_result from stats,kind_counts,membership,tasks,missing;
  return v_result;
end $function$;

/**
 * One tap on a task whose checklist has exactly one item: the item is ticked and, when nothing else is owed,
 * the task is completed, in one transaction and through update_task_with_audit, so the checklist gate (0342),
 * the completion writer, the audit rows and the notifications are the ones every other completion uses.
 * When a file or a form is still owed the tick is kept and `gates` says what is left. Only an active doer of
 * the task may call it. A repeated tap, or a second device, gets the state that is already there.
 */
create or replace function public.complete_single_checklist_task_with_audit(p_task_id uuid, p_checklist_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_actor user_profiles; v_task task_instances; v_items uuid[]; v_ticked boolean; v_gates text[]:='{}';
begin
  perform public.assert_module_enabled('checklist_tasks');
  select * into v_actor from current_profile() where auth_user_id=auth.uid();
  if v_actor.id is null or not current_profile_is_active() then raise exception 'Task is not accessible to an active doer' using errcode='42501'; end if;
  select * into v_task from task_instances where id=p_task_id and tenant_id=v_actor.tenant_id and deleted_at is null for update;
  if v_task.id is null or not exists(select 1 from task_assignees where task_instance_id=p_task_id and user_profile_id=v_actor.id and role_at_task='doer' and is_active) then
    raise exception 'Task is not accessible to an active doer' using errcode='42501';
  end if;
  if v_task.status='completed' then
    return jsonb_build_object('outcome','already_completed','gates','[]'::jsonb,'status','completed','completed_at',v_task.actual_datetime,'review',v_task.verification_status='pending');
  end if;
  if v_task.task_type='fms' or v_task.status='blocked' then raise exception 'This task cannot be completed from its card' using errcode='22023'; end if;
  perform 1 from task_checklists where task_instance_id=p_task_id order by id for update;
  select array_agg(id),bool_and(coalesce(is_completed,false)) into v_items,v_ticked from task_checklists where task_instance_id=p_task_id and deleted_at is null;
  if v_items is distinct from array[p_checklist_id] then
    raise exception 'The checklist of this task changed. Refresh and try again.' using errcode='PT409';
  end if;
  if not v_ticked then perform update_task_with_audit(p_task_id,'checklist',p_checklist_id,true); end if;
  if v_task.requires_upload and not exists(select 1 from task_attachments where task_instance_id=p_task_id) then v_gates:=v_gates||'upload'::text; end if;
  if v_task.requires_form and not exists(select 1 from form_submissions fs where fs.tenant_id=v_task.tenant_id and fs.linked_record_id=p_task_id
      and task_form_submission_module_matches(v_task,fs.linked_module) and fs.form_template_id=v_task.form_template_id) then v_gates:=v_gates||'form'::text; end if;
  if cardinality(v_gates)=0 then perform update_task_with_audit(p_task_id,'complete'); end if;
  select * into v_task from task_instances where id=p_task_id;
  return jsonb_build_object('outcome',case when v_task.status='completed' then 'completed' else 'checked' end,'gates',to_jsonb(v_gates),
    'status',v_task.status,'completed_at',v_task.actual_datetime,'review',v_task.status='completed' and v_task.verification_status='pending');
end $function$;
revoke all on function public.complete_single_checklist_task_with_audit(uuid,uuid) from public, anon;
grant execute on function public.complete_single_checklist_task_with_audit(uuid,uuid) to authenticated;
