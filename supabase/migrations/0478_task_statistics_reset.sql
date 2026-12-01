-- A company can start task-facing statistics from a new date while the FMS
-- run, original step, evidence and submission keep their durable identity.
create table public.task_statistics_resets (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  reset_at timestamptz not null
);
alter table public.task_statistics_resets enable row level security;
revoke all on public.task_statistics_resets from public, anon, authenticated, service_role;
create policy task_statistics_resets_section on public.task_statistics_resets
  as restrictive for select to authenticated using (public.module_accessible('task_templates'));

-- Called only by already authorized readers with their resolved tenant.
create function public.task_statistics_start(p_tenant_id uuid)
returns timestamptz language sql stable set search_path = ''
as $$
  select coalesce(
    (select r.reset_at from public.task_statistics_resets r where r.tenant_id = p_tenant_id),
    '-infinity'::timestamptz
  )
$$;
revoke all on function public.task_statistics_start(uuid) from public, anon, authenticated, service_role;

create function public.reset_task_statistics_with_audit(p_confirmation text, p_reason text)
returns timestamptz language plpgsql security definer set search_path = public
as $$
declare
  v_actor public.user_profiles := public.current_profile();
  v_reset_at timestamptz;
begin
  if v_actor.id is null or not public.current_profile_is_active()
    or public.current_role_level() is distinct from 'super_admin'
    or not public.has_permission('tasks.view_all')
    or not public.has_permission('tasks.delete') then
    raise exception 'Company task statistics reset denied' using errcode = '42501';
  end if;
  perform public.assert_module_access('task_templates');
  perform public.assert_module_enabled('tasks');
  if p_confirmation is distinct from 'RESET TASK STATISTICS'
    or p_reason is null or p_reason !~ '[^[:space:]]' or length(p_reason) > 1000 then
    raise exception 'Type RESET TASK STATISTICS and enter a reason.' using errcode = '22023';
  end if;

  insert into public.task_statistics_resets as existing (tenant_id, reset_at)
    values (v_actor.tenant_id, clock_timestamp())
    on conflict (tenant_id) do update set reset_at = greatest(existing.reset_at, excluded.reset_at)
    returning reset_at into v_reset_at;

  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    values (v_actor.tenant_id, v_actor.id, 'task_statistics_reset', 'tasks',
      jsonb_build_object('cutoff', v_reset_at, 'reason', btrim(p_reason)));
  perform public.emit_tenant_realtime_event(v_actor.tenant_id, 'tasks');
  perform public.emit_tenant_realtime_event(v_actor.tenant_id, 'fms');
  return v_reset_at;
end;
$$;
revoke all on function public.reset_task_statistics_with_audit(text,text) from public, anon, authenticated, service_role;
grant execute on function public.reset_task_statistics_with_audit(text,text) to authenticated;

-- Add the cutoff at each task-facing FMS row source. The predicate keeps open
-- work and excludes completed rows with no recorded completion time only once
-- a reset exists. Workflow run/detail RPCs continue reading the original rows.
create function pg_temp.apply_task_statistics_cutoff(
  p_function regprocedure, p_marker text, p_tenant text, p_status text, p_completed_at text
) returns void language plpgsql as $$
declare
  v_definition text := pg_get_functiondef(p_function);
  v_predicate text := format(
    ' and (%s <> ''completed'' or coalesce(%s, ''-infinity''::timestamptz) >= (select public.task_statistics_start(%s)))',
    p_status, p_completed_at, p_tenant
  );
begin
  if length(v_definition) - length(replace(v_definition, p_marker, '')) <> length(p_marker) then
    raise exception 'Expected one reset cutoff insertion point in %', p_function;
  end if;
  execute replace(v_definition, p_marker, p_marker || v_predicate);
end;
$$;

select pg_temp.apply_task_statistics_cutoff('public.fms_workspace_rows(jsonb)',
  $marker$and can_read_fms_work_context(w.id)$marker$, 'a.tenant_id', 'w.status', 'w.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.fms_workspace_rows(jsonb)',
  $marker$from actor a join fms_starter_assignments s on s.tenant_id=a.tenant_id and s.user_profile_id=a.id$marker$,
  'a.tenant_id', 's.status', 's.completed_at');
select pg_temp.apply_task_statistics_cutoff('public.task_workspace_page(jsonb,integer,integer)',
  $marker$where i.tenant_id=a.tenant_id and cardinality(s.assigned_to)>0$marker$,
  'a.tenant_id', 's.status', 's.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.get_task_evidence_workspace(jsonb)',
  $marker$where fi.tenant_id=v_actor.tenant_id$marker$, 'v_actor.tenant_id', 'fis.status', 'fis.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.performance_work_rows_v1(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean)',
  $marker$where fi.tenant_id=p_tenant and p_kind in ('all','fms')$marker$,
  'p_tenant', 'v.status', 'v.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.report_fms_visit_rows(public.user_profiles,jsonb,uuid,text,text,text)',
  $marker$where fi.tenant_id=p_actor.tenant_id and st.step_type<>'end'$marker$,
  'p_actor.tenant_id', 'w.status', 'w.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.management_insights_rows_v1(jsonb)',
  $marker$where fms_stage_in_reporting_scope(a,s.id,c)$marker$, 'a.tenant_id', 's.status', 's.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.management_insights_rows_v1(jsonb)',
  $marker$where (c->>'stage_id' is null or s.fms_stage_id=(c->>'stage_id')::uuid) and s.tenant_id=a.tenant_id$marker$,
  'a.tenant_id', 's.status', 's.completed_at');
select pg_temp.apply_task_statistics_cutoff('public.get_dashboard_metrics(jsonb)',
  $marker$where fis.actual_datetime>=v_start and fis.actual_datetime<v_end and fis.status='completed'$marker$,
  'v_actor.tenant_id', 'fis.status', 'fis.actual_datetime');
select pg_temp.apply_task_statistics_cutoff('public.get_dashboard_metrics(jsonb)',
  $marker$where (fis.sla_breached or fis.delay_minutes>0)$marker$,
  'v_actor.tenant_id', 'fis.status', 'fis.actual_datetime');

notify pgrst, 'reload schema';
