-- Company-wide reset of Tasks and recurring schedules. Reuse the existing
-- soft-delete fields and import retirement protocol so history keeps its IDs.
create function public.reset_company_tasks_with_audit(
  p_snapshot text default null,
  p_confirmation text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor public.user_profiles := public.current_profile();
  v_preview boolean := p_snapshot is null and p_confirmation is null and p_reason is null;
  v_tasks integer;
  v_schedules integer;
  v_imports integer;
  v_snapshot text;
  v_task_ids text;
  v_schedule_ids text;
  v_import_ids text;
  v_deleted_at timestamptz;
  v_previous_actor text;
  v_result jsonb;
begin
  if v_actor.id is null or not public.current_profile_is_active()
    or public.current_role_level() is distinct from 'super_admin'
    or not public.has_permission('tasks.view_all')
    or not public.has_permission('tasks.delete') then
    raise exception 'Company task deletion denied' using errcode = '42501';
  end if;
  perform public.assert_module_access('task_templates');
  perform public.assert_module_enabled('tasks');

  if not v_preview then
    if p_confirmation is distinct from 'DELETE ALL TASKS'
      or nullif(btrim(p_reason), '') is null or length(p_reason) > 1000
      or p_snapshot is null then
      raise exception 'Type DELETE ALL TASKS and enter a reason.' using errcode = '22023';
    end if;
    -- Keep the confirmed membership stable through the update. Fail quickly
    -- when a task writer or import chunk is already running. Reads can proceed.
    lock table public.task_import_batches, public.task_templates, public.task_instances
      in exclusive mode nowait;
  end if;

  -- One statement gives the preview a consistent view of all three sets.
  select t.total, s.total, b.total, t.ids, s.ids, b.ids
    into v_tasks, v_schedules, v_imports, v_task_ids, v_schedule_ids, v_import_ids
  from (
    select count(*) as total, md5(string_agg(id::text, ',' order by id)) as ids
    from public.task_instances
    where tenant_id = v_actor.tenant_id and deleted_at is null and task_type <> 'fms'
  ) t cross join (
    select count(*) as total, md5(string_agg(id::text, ',' order by id)) as ids
    from public.task_templates
    where tenant_id = v_actor.tenant_id and deleted_at is null and task_type <> 'fms'
  ) s cross join (
    select count(*) as total, md5(string_agg(id::text, ',' order by id)) as ids
    from public.task_import_batches
    where tenant_id = v_actor.tenant_id and outcome in ('validated','in_progress','partial')
  ) b;
  v_snapshot := md5(concat_ws(':', v_actor.tenant_id, coalesce(v_task_ids, ''),
    coalesce(v_schedule_ids, ''), coalesce(v_import_ids, '')));
  v_result := jsonb_build_object('tasks', v_tasks, 'schedules', v_schedules, 'imports', v_imports);
  if v_preview then
    return v_result || jsonb_build_object('snapshot', v_snapshot);
  end if;
  if p_snapshot is distinct from v_snapshot then
    raise exception 'Tasks changed. Close this dialog and preview the deletion again.' using errcode = '40001';
  end if;
  if v_tasks = 0 and v_schedules = 0 and v_imports = 0 then
    return v_result;
  end if;

  v_deleted_at := clock_timestamp();
  update public.task_templates
    set is_active = false, deleted_at = v_deleted_at, updated_at = v_deleted_at, updated_by = v_actor.id
    where tenant_id = v_actor.tenant_id and deleted_at is null and task_type <> 'fms';

  v_previous_actor := current_setting('jewelos.admin_task_actor', true);
  perform set_config('jewelos.admin_task_actor', v_actor.id::text, true);
  update public.task_instances
    set deleted_at = v_deleted_at, updated_at = v_deleted_at, updated_by = v_actor.id
    where tenant_id = v_actor.tenant_id and deleted_at is null and task_type <> 'fms';
  perform set_config('jewelos.admin_task_actor', coalesce(v_previous_actor, ''), true);

  update public.notification_events e
    set status = 'processed', processed_at = v_deleted_at, error_category = 'source_deleted'
    from public.task_instances t
    where t.tenant_id = v_actor.tenant_id and t.deleted_at = v_deleted_at
      and e.tenant_id = t.tenant_id and e.source_module = 'tasks' and e.source_record_id = t.id
      and e.status in ('pending', 'failed');

  update public.notification_deliveries d
    set state = 'cancelled', updated_at = v_deleted_at, error_category = 'source_deleted'
    from public.notification_events e
    join public.task_instances t on t.tenant_id = e.tenant_id and t.id = e.source_record_id
    where t.tenant_id = v_actor.tenant_id and t.deleted_at = v_deleted_at
      and e.source_module = 'tasks' and d.tenant_id = e.tenant_id and d.event_id = e.id
      and d.state in ('pending', 'scheduled', 'retry_wait', 'blocked_configuration');

  update public.notifications n
    set is_read = true, read_at = coalesce(n.read_at, v_deleted_at)
    from public.task_instances t
    where t.tenant_id = v_actor.tenant_id and t.deleted_at = v_deleted_at
      and n.tenant_id = t.tenant_id and n.source_record_id = t.id
      and coalesce(n.source_module, 'tasks') = 'tasks' and not n.is_read;

  update public.task_import_row_registry r
    set retired_business_fingerprint = r.business_fingerprint,
      business_fingerprint = encode(digest(r.business_fingerprint || r.id::text, 'sha256'), 'hex')
    where r.tenant_id = v_actor.tenant_id and r.retired_business_fingerprint is null;

  -- Preserve the import audit trail, free deduplication keys and stop previously
  -- started batches from adding old rows after the reset has committed.
  update public.task_import_batches b
    set retired_import_hash = coalesce(b.retired_import_hash, b.import_hash),
      import_hash = case when b.retired_import_hash is null
        then encode(digest(b.import_hash || b.id::text, 'sha256'), 'hex') else b.import_hash end,
      completed_at = case when b.outcome in ('validated','in_progress','partial')
        then v_deleted_at else b.completed_at end,
      outcome = case when b.outcome in ('validated','in_progress','partial')
        then 'cancelled' else b.outcome end
    where b.tenant_id = v_actor.tenant_id
      and (b.retired_import_hash is null or b.outcome in ('validated','in_progress','partial'));

  insert into public.audit_logs(tenant_id, actor_user_id, action, module, new_value)
    values (v_actor.tenant_id, v_actor.id, 'company_tasks_deleted', 'tasks',
      v_result || jsonb_build_object('reason', btrim(p_reason), 'deleted_at', v_deleted_at));
  perform public.emit_tenant_realtime_event(v_actor.tenant_id, 'tasks');
  return v_result;
end;
$$;

revoke all on function public.reset_company_tasks_with_audit(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.reset_company_tasks_with_audit(text,text,text) to authenticated;
notify pgrst, 'reload schema';
