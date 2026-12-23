-- 0607: Reports in one place, and the EM report (Executive Performance Meeting; owner request 2026-12-23).
--
-- The EM report is the existing employee performance (0382) with what the meeting needs added: a Designation filter,
-- every count for each kind of work, and the walk-ins each person handled. No second calculation: the rows still come
-- from performance_work_rows_v1, and the scores and penalty points are worked out by the same functions in @jewelos/core.
--
-- Permissions: none added. dashboard.view_team_performance ("Open the EM report") already governs everyone's performance
-- (Super Admin and Admin by default; granted per role, designation, department or person). Without it a person gets only
-- their own work. The Employee Task Performance report, open until now to every Manager and HR by role, follows it too.
set search_path = public, extensions;

create function pg_temp.patch_0607(sig text, old_text text, new_text text)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> 1 then raise exception '0607: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. The filter: Designation, and Reports (not only the Dashboard) opens it
-- ---------------------------------------------------------------------------------------------
create function assert_performance_section()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- Home shows a person their own performance (dashboard); Reports holds the EM report.
  if not module_accessible('dashboard', true) then perform assert_module_access('reports'); end if;
end $$;

select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$perform assert_module_access('dashboard');$o$, $n$perform assert_performance_section();$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$'flow_id','kind','granularity'],'performance filter');$o$, $n$'flow_id','kind','granularity','designation_id'],'performance filter');$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$v_kind text; v_gran text; v_team boolean;$o$, $n$v_kind text; v_gran text; v_team boolean; v_designation uuid;$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$v_flow:=nullif(c->>'flow_id','')::uuid;$o$, $n$v_flow:=nullif(c->>'flow_id','')::uuid; v_designation:=nullif(c->>'designation_id','')::uuid;$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$if v_branch is not null or v_dept is not null or (v_user$o$, $n$if v_branch is not null or v_dept is not null or v_designation is not null or (v_user$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$      raise exception 'Department filter denied' using errcode='42501'; end if;$o$,
  $n$      raise exception 'Department filter denied' using errcode='42501'; end if;
    if v_designation is not null and not exists(select 1 from dropdown_masters m where m.id=v_designation and m.tenant_id=a.tenant_id and m.master_type='designation') then
      raise exception 'Designation filter denied' using errcode='42501'; end if;$n$);
select pg_temp.patch_0607('public.task_performance_context_v1(jsonb)',
  $o$'flow_id',v_flow,'kind',v_kind,$o$, $n$'flow_id',v_flow,'designation_id',v_designation,'kind',v_kind,$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. The figures: same rows, narrowed by designation; every bucket for each kind of work
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$performance_work_rows_v1(v_tenant,s,e,v_branch,v_dept,v_user,v_flow,v_kind,false)$o$,
  $n$performance_work_rows_v1(v_tenant,s,e,v_branch,v_dept,v_user,v_flow,v_kind,false)
    where c->>'designation_id' is null or person_id in (select du.id from user_profiles du where du.designation_id=(c->>'designation_id')::uuid)$n$);
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id)
  )$o$,
  $n$and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id)
      and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid)
  )$n$);
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$u.department_id,d.name department_name,$o$,
  $n$u.department_id,d.name department_name,
      (select m.label from dropdown_masters m where m.id=u.designation_id) designation_name,$n$);
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='overdue')::int overdue
    from ok group by work_kind$o$,
  $n$count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='overdue')::int overdue,
      count(*) filter(where bucket='late')::int late,count(*) filter(where bucket='completed_untimed')::int completed_untimed,
      count(*) filter(where bucket='pending')::int pending,count(*) filter(where bucket='in_progress')::int in_progress
    from ok group by work_kind$n$);
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$v_flow,v_kind,true) where bucket='overdue';$o$,
  $n$v_flow,v_kind,true) where bucket='overdue' and (c->>'designation_id' is null or person_id in (select du.id from user_profiles du where du.designation_id=(c->>'designation_id')::uuid));$n$);
select pg_temp.patch_0607('public.get_task_performance_dashboard_v1(jsonb)',
  $o$and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id);$o$,
  $n$and (v_user is null or u.id=v_user) and org_branch_visible(v_tenant,org_scope_actor(),u.branch_id)
    and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid);$n$);

-- The lists behind the counts, and an FMS workflow's stages.
select pg_temp.patch_0607('public.get_task_performance_records_v1(jsonb,text,text,integer,integer)',
  $o$where (p_stage_key is null or x.stage_key=p_stage_key)$o$,
  $n$where (p_stage_key is null or x.stage_key=p_stage_key) and (c->>'designation_id' is null or x.person_id in (select du.id from user_profiles du where du.designation_id=(c->>'designation_id')::uuid))$n$);
select pg_temp.patch_0607('public.get_task_performance_fms_stages_v1(jsonb)',
  $o$'fms',false) where bucket<>'excluded'$o$,
  $n$'fms',false) where bucket<>'excluded' and (c->>'designation_id' is null or person_id in (select du.id from user_profiles du where du.designation_id=(c->>'designation_id')::uuid))$n$);

-- The filter choices: designations that someone active holds.
select pg_temp.patch_0607('public.get_task_performance_options_v1()',
  $o$perform assert_module_access('dashboard');$o$, $n$perform assert_performance_section();$n$);
select pg_temp.patch_0607('public.get_task_performance_options_v1()',
  $o$'department_id',u.department_id) order by u.employee_name)$o$,
  $n$'department_id',u.department_id,'designation_id',u.designation_id) order by u.employee_name)$n$);
select pg_temp.patch_0607('public.get_task_performance_options_v1()',
  $o$    'flows',coalesce($o$,
  $n$    'designations',case when v_team then coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.label) order by m.label) from dropdown_masters m
      where m.tenant_id=a.tenant_id and m.master_type='designation' and exists(select 1 from user_profiles u where u.tenant_id=a.tenant_id and u.designation_id=m.id
        and u.working_status not in ('inactive','resigned') and u.is_login_enabled and u.account_status='active' and org_branch_visible(a.tenant_id,a.id,u.branch_id))),'[]'::jsonb) else '[]'::jsonb end,
    'flows',coalesce($n$);

-- ---------------------------------------------------------------------------------------------
-- 3. Walk-ins each person handled, as the CRM's own Walk-in list counts them (customer.crm_visits)
-- ---------------------------------------------------------------------------------------------
-- CRM V1 (the default client store) also receives every walk-in completed in CRM V2 (0567), so one store counts each
-- visit once. A visit counts for its CRM and for its salesperson; once for a person who was both. Counts only: no
-- customer is returned.
create function get_performance_walkins_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb;
begin
  c := task_performance_context_v1(p_context);
  return (
    with people as (
      select u.id from user_profiles u
      where u.tenant_id = (c->>'tenant_id')::uuid and org_branch_visible(u.tenant_id, org_scope_actor(), u.branch_id)
        and (c->>'user_profile_id' is null or u.id = (c->>'user_profile_id')::uuid)
        and (c->>'branch_id' is null or u.branch_id = (c->>'branch_id')::uuid)
        and (c->>'department_id' is null or u.department_id = (c->>'department_id')::uuid)
        and (c->>'designation_id' is null or u.designation_id = (c->>'designation_id')::uuid)
    ), visits as materialized (
      select v.interaction_id, v.crm_key, v.sales_key, 'bought' = any (v.classes) as bought, 'not_bought' = any (v.classes) as not_bought
      from customer.crm_visits((c->>'tenant_id')::uuid, null, (c->>'from')::date, (c->>'to')::date, null, null, null) v
    ), mine as (
      select distinct p.id, v.interaction_id, v.bought, v.not_bought
      from visits v cross join lateral (values (v.crm_key), (v.sales_key)) k(person) join people p on p.id::text = k.person
    )
    select jsonb_build_object(
      'total', (select count(distinct interaction_id) from mine),
      'bought', (select count(distinct interaction_id) from mine where bought),
      'not_bought', (select count(distinct interaction_id) from mine where not_bought),
      'people', coalesce((select jsonb_agg(jsonb_build_object('user_profile_id', x.id, 'total', x.total, 'bought', x.bought, 'not_bought', x.not_bought))
        from (select id, count(*)::int total, count(*) filter (where bought)::int bought, count(*) filter (where not_bought)::int not_bought from mine group by id) x), '[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. The Employee Task Performance report (and its older form) shows everyone: the same permission
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0607('public.report_rows_for_profile(uuid,text,jsonb,integer,integer)',
  $o$  if p_report_key not in ('form_answers',$o$,
  $n$  if p_report_key in ('employee_task_performance','people_task_performance') and not permission_effective_for(a.id,'dashboard.view_team_performance') then
    raise exception 'Report access denied' using errcode='42501'; end if;
  if p_report_key not in ('form_answers',$n$);

revoke all on function assert_performance_section(), get_performance_walkins_v1(jsonb)
from public, anon, authenticated, service_role;
grant execute on function get_performance_walkins_v1(jsonb) to authenticated;

notify pgrst, 'reload schema';
