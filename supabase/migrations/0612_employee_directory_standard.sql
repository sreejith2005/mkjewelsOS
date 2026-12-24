-- Retain the accounts and historical foreign keys. Only retire profiles that
-- the earlier audited identity repair explicitly identified as duplicates.
with retired as (
  update public.user_profiles u
  set removed_at = now(), updated_at = now()
  where u.removed_at is null and not u.is_login_enabled
    and u.account_status <> 'active'
    and exists (
      select 1 from public.audit_logs l
      where l.tenant_id = u.tenant_id and l.record_id = u.id
        and l.action = 'production_duplicate_account_retired'
    )
  returning u.id, u.tenant_id
)
insert into public.audit_logs (tenant_id, action, module, record_id, new_value)
select tenant_id, 'duplicate_profile_archived', 'user_management', id,
  jsonb_build_object('removed_from_directory', true)
from retired;

create function public.standard_employee_name(p_name text)
returns text language sql immutable strict set search_path = '' as $$
  select coalesce(upper(case when cardinality(parts) > 1 then parts[1] || ' ' || parts[cardinality(parts)]
    else parts[1] end), p_name)
  from (select string_to_array(btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g')), ' ') parts) n
$$;

-- Preserve existing first_name and last_name and audit the original label.
with changed as materialized (
  select id, tenant_id, employee_name as old_name, public.standard_employee_name(employee_name) as new_name
  from public.user_profiles where removed_at is null
    and employee_name is distinct from public.standard_employee_name(employee_name)
), saved as (
  update public.user_profiles u set employee_name = c.new_name, updated_at = now()
  from changed c where u.id = c.id and u.employee_name = c.old_name
  returning u.id, u.tenant_id, c.old_name, u.employee_name
)
insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
select tenant_id, 'employee_name_standardized', 'user_management', id,
  jsonb_build_object('employee_name', old_name), jsonb_build_object('employee_name', employee_name)
from saved;

create function public.set_standard_employee_name()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.removed_at is null then
    new.employee_name := public.standard_employee_name(new.employee_name);
  end if;
  return new;
end $$;

create trigger user_profiles_standard_employee_name
before insert or update of employee_name on public.user_profiles
for each row execute function public.set_standard_employee_name();

-- The shared Super Admin login is an administrative account. A named employee
-- with the same role continues to count as an employee.
create function public.employee_in_roster(p_profile public.user_profiles, p_include_inactive boolean)
returns boolean language sql immutable set search_path = '' as $$
  select p_profile.removed_at is null
    and not (p_profile.user_role = 'super_admin' and upper(btrim(p_profile.employee_name)) = 'SUPER ADMIN')
    and (p_include_inactive is true or (
      p_profile.account_status = 'active' and p_profile.is_login_enabled
      and p_profile.working_status not in ('inactive', 'resigned')
    ))
$$;

revoke all on function public.standard_employee_name(text), public.set_standard_employee_name(),
  public.employee_in_roster(public.user_profiles, boolean) from public, anon, authenticated, service_role;
-- Profile inserts also run from audited onboarding through the service role.
-- The trigger only formats the incoming label and exposes no data.
alter function public.set_standard_employee_name() security definer;

create function pg_temp.patch_0612(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then
    raise exception '0612: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 100);
  end if;
  execute replace(body, old_text, new_text);
end $$;

-- The row source is also used by Home and Process Coordinator supervision.
-- Give the meeting report its own filter argument and keep those callers intact.
do $migration$
declare body text;
  signature constant regprocedure := 'public.performance_work_rows_v1(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean)'::regprocedure;
  anchor constant text := 'and (p_branch is null or u.branch_id=p_branch) and (p_department is null or u.department_id=p_department)';
begin
  body := pg_get_functiondef(signature);
  if (length(body) - length(replace(body, anchor, ''))) / length(anchor) <> 2
    or strpos(body, pg_get_function_arguments(signature)) = 0 then
    raise exception '0612: unexpected performance row contract';
  end if;
  body := replace(body, pg_get_function_arguments(signature),
    pg_get_function_identity_arguments(signature) || ', p_include_inactive boolean');
  execute replace(body, anchor, anchor ||
    ' and (p_include_inactive is null or public.employee_in_roster(u,p_include_inactive))');
end $migration$;
revoke all on function public.performance_work_rows_v1(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean,boolean)
  from public, anon, authenticated, service_role;

select pg_temp.patch_0612('public.task_performance_context_v1(jsonb)',
  $o$'granularity','designation_id'],$o$, $n$'granularity','designation_id','include_inactive'],$n$);
select pg_temp.patch_0612('public.task_performance_context_v1(jsonb)',
  $o$'granularity',v_gran);$o$,
  $n$'granularity',v_gran,'include_inactive',case when v_scope='team' then coalesce(c->>'include_inactive' = 'true',false) end);$n$);

select pg_temp.patch_0612('public.get_task_performance_dashboard_v1(jsonb)',
  $o$v_flow,v_kind,false)$o$, $n$v_flow,v_kind,false,(c->>'include_inactive')::boolean)$n$);
select pg_temp.patch_0612('public.get_task_performance_dashboard_v1(jsonb)',
  $o$v_flow,v_kind,true)$o$, $n$v_flow,v_kind,true,(c->>'include_inactive')::boolean)$n$);
select pg_temp.patch_0612('public.get_task_performance_dashboard_v1(jsonb)',
  $o$(u.working_status not in ('inactive','resigned') and u.is_login_enabled) active$o$,
  $n$public.employee_in_roster(u,false) active$n$);
select pg_temp.patch_0612('public.get_task_performance_dashboard_v1(jsonb)',
  $o$and (k.person_id is not null or (u.working_status not in ('inactive','resigned') and u.is_login_enabled and u.account_status='active'))$o$,
  $n$and (not v_team or public.employee_in_roster(u,(c->>'include_inactive')::boolean))
      and (v_team or k.person_id is not null or (u.account_status='active' and u.is_login_enabled
        and u.working_status not in ('inactive','resigned')))$n$);
select pg_temp.patch_0612('public.get_task_performance_dashboard_v1(jsonb)',
  $o$and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid);$o$,
  $n$and (c->>'designation_id' is null or u.designation_id=(c->>'designation_id')::uuid)
    and (not v_team or public.employee_in_roster(u,(c->>'include_inactive')::boolean));$n$);

select pg_temp.patch_0612('public.get_task_performance_records_v1(jsonb,text,text,integer,integer)',
  $o$c->>'kind',p_bucket='backlog')$o$, $n$c->>'kind',p_bucket='backlog',(c->>'include_inactive')::boolean)$n$);
select pg_temp.patch_0612('public.get_task_performance_fms_stages_v1(jsonb)',
  $o$'fms',false) where$o$, $n$'fms',false,(c->>'include_inactive')::boolean) where$n$);
select pg_temp.patch_0612('public.get_performance_walkins_v1(jsonb)',
  $o$and (c->>'designation_id' is null or u.designation_id = (c->>'designation_id')::uuid)$o$,
  $n$and (c->>'designation_id' is null or u.designation_id = (c->>'designation_id')::uuid)
        and (c->>'scope'='me' or public.employee_in_roster(u,(c->>'include_inactive')::boolean))$n$);

-- Retain the existing signatures for clients already deployed.
do $migration$
declare body text;
begin
  body := pg_get_functiondef('public.get_task_performance_options_v1()'::regprocedure);
  body := replace(body, 'get_task_performance_options_v1()', 'get_task_performance_options_v1(p_include_inactive boolean)');
  if strpos(body, 'p_include_inactive boolean') = 0 then raise exception '0612: performance options signature changed'; end if;
  execute body;
end $migration$;
select pg_temp.patch_0612('public.get_task_performance_options_v1(boolean)',
  $o$u.working_status not in ('inactive','resigned') and u.is_login_enabled and u.account_status='active'$o$,
  $n$public.employee_in_roster(u,p_include_inactive)$n$, 2);
create or replace function public.get_task_performance_options_v1()
returns jsonb language sql stable security definer set search_path = public as $$
  select public.get_task_performance_options_v1(false)
$$;
revoke all on function public.get_task_performance_options_v1(boolean) from public, anon, authenticated, service_role;
grant execute on function public.get_task_performance_options_v1(boolean) to authenticated;

-- The catalogue uses this same server predicate for page totals and CSV jobs.
-- The export request validates the same filters it saves for the worker.
select pg_temp.patch_0612('public.reporting_context_for_actor(uuid,jsonb)',
  $o$'stage_key','work_kind','search'],'report filter'$o$,
  $n$'stage_key','work_kind','search','include_inactive'],'report filter'$n$);
select pg_temp.patch_0612('public.report_rows_for_profile(uuid,text,jsonb,integer,integer)',
  $o$and (w.wid is not null or up.working_status not in ('inactive','resigned'))$o$,
  $n$and public.employee_in_roster(up, f->>'include_inactive' = 'true')$n$);
select pg_temp.patch_0612('public.report_rows_for_profile_v1(uuid,text,jsonb,integer,integer)',
  $o$where up.tenant_id=a.tenant_id and (a.user_role in ('super_admin','admin','hr') or up.branch_id=a.branch_id)$o$,
  $n$where up.tenant_id=a.tenant_id and (a.user_role in ('super_admin','admin','hr') or up.branch_id=a.branch_id)
        and public.employee_in_roster(up,p_filters->>'include_inactive' = 'true')$n$, 2);

do $migration$
declare body text;
begin
  body := pg_get_functiondef('public.get_report_filter_options(uuid)'::regprocedure);
  body := replace(body, 'p_flow_family_id uuid DEFAULT NULL::uuid)', 'p_flow_family_id uuid, p_include_inactive boolean)');
  if strpos(body, 'p_include_inactive boolean') = 0 then raise exception '0612: report options signature changed'; end if;
  execute body;
end $migration$;
select pg_temp.patch_0612('public.get_report_filter_options(uuid,boolean)',
  $o$where tenant_id=a.tenant_id and working_status not in ('inactive','resigned')$o$,
  $n$where tenant_id=a.tenant_id and public.employee_in_roster(user_profiles,p_include_inactive)$n$);
create or replace function public.get_report_filter_options(p_flow_family_id uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.get_report_filter_options(p_flow_family_id,false)
$$;
revoke all on function public.get_report_filter_options(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.get_report_filter_options(uuid,boolean) to authenticated;

-- Keep existing assignees and the shared login's own work resolvable. The
-- assignment picker no longer lists the shared login as another employee.
select pg_temp.patch_0612('public.list_task_assignment_users()',
  $o$and task_author_recipient_eligible(u.id)$o$,
  $n$and task_author_recipient_eligible(u.id) and (u.id=a.id or public.employee_in_roster(u,false))$n$);

-- Management insights keeps historical work in its organization totals, but
-- the employee picker is for the current roster.
select pg_temp.patch_0612('public.get_management_insights_options_v1(jsonb)',
  $o$from (select id,employee_name from user_profiles where tenant_id=a.tenant_id$o$,
  $n$from (select id,employee_name from user_profiles where tenant_id=a.tenant_id and public.employee_in_roster(user_profiles,false)$n$);

-- A former coordinator may still have supervision history. Archived duplicate
-- profiles are excluded from the coordinator picker even if the old designation
-- still recognizes them as a coordinator.
select pg_temp.patch_0612('public.get_supervision_options_v1()',
  $o$and (pc_is_process_coordinator(u.id) or exists(select 1 from pc_responsibilities x where x.coordinator_id=u.id and x.revoked_at is null))$o$,
  $n$and public.employee_in_roster(u,true)
        and (pc_is_process_coordinator(u.id) or exists(select 1 from pc_responsibilities x where x.coordinator_id=u.id and x.revoked_at is null))$n$);
select pg_temp.patch_0612('public.get_supervision_options_v1()',
  $o$u.account_status='active' and u.working_status not in ('inactive','resigned')$o$,
  $n$public.employee_in_roster(u,false)$n$);

notify pgrst, 'reload schema';
