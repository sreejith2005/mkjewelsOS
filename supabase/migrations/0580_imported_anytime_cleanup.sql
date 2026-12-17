-- Target only records with recorded bulk-import provenance. Replay items did
-- not create work and must never give a later batch ownership of earlier work.
create or replace function public.delete_imported_tasks_with_audit(
  p_action text,
  p_filter jsonb,
  p_snapshot text default null,
  p_confirmation text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
-- The confirmed batch runs atomically, including notifications and import fingerprints.
set statement_timeout = '45s'
as $$
declare
  v_actor public.user_profiles := public.current_profile();
  v_preview boolean := p_snapshot is null and p_confirmation is null and p_reason is null;
  v_from date;
  v_to date;
  v_batch_id uuid;
  v_branch_id uuid;
  v_department_id uuid;
  v_user_id uuid;
  v_include_anytime boolean := false;
  v_kind text;
  v_status text;
  v_task_ids uuid[];
  v_schedule_ids uuid[];
  v_batch_ids uuid[];
  v_completed integer;
  v_snapshot text;
  v_result jsonb;
  v_previous_actor text;
  v_deleted_at timestamptz;
begin
  if v_actor.id is null or not public.current_profile_is_active()
    or public.current_role_level() is distinct from 'super_admin'
    or not public.has_permission('tasks.view_all') or not public.has_permission('tasks.delete') then
    raise exception 'Imported task deletion denied' using errcode = '42501';
  end if;
  perform public.assert_module_access('task_templates');
  perform public.assert_module_enabled('tasks');

  if p_action is null or p_action not in ('batches','batch','dates')
    or jsonb_typeof(p_filter) is distinct from 'object' then
    raise exception 'Choose a valid cleanup scope.' using errcode = '22023';
  end if;

  -- Existing clients continue to preview and delete recurring schedules only.
  if p_action in ('batches','batch') and p_filter ? 'include_anytime' then
    if jsonb_typeof(p_filter->'include_anytime') is distinct from 'boolean' then
      raise exception 'Choose a valid import scope.' using errcode = '22023';
    end if;
    v_include_anytime := (p_filter->>'include_anytime')::boolean;
  end if;

  if p_action in ('batches','dates') then
    v_from := (p_filter->>'from')::date;
    v_to := (p_filter->>'to')::date;
    if v_from is null or v_to is null or not isfinite(v_from) or not isfinite(v_to)
      or v_to < v_from or v_to - v_from > 365 then
      raise exception 'Choose up to 366 calendar days.' using errcode = '22023';
    end if;
  end if;

  if p_action = 'batches' then
    if not v_preview or p_filter - array['from','to','include_anytime'] <> '{}'::jsonb then
      raise exception 'Choose a valid import date range.' using errcode = '22023';
    end if;
    select jsonb_build_object('batches', coalesce(jsonb_agg(
      jsonb_build_object('id', b.id, 'file', b.safe_file_label, 'imported_at', b.created_at)
      order by b.created_at desc, b.id), '[]'::jsonb))
      into v_result
    from public.task_import_batches b
    where b.tenant_id = v_actor.tenant_id and b.completed_at is not null
      and b.outcome in ('completed','partial')
      and b.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata')
      and b.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata')
      and exists (
        select 1 from public.task_import_items i
        join public.task_templates s on s.id = i.task_template_id and s.tenant_id = i.tenant_id
        where i.batch_id = b.id and i.tenant_id = b.tenant_id and i.outcome = 'created'
          and s.task_type <> 'fms' and (v_include_anytime or s.schedule_kind is distinct from 'as_required')
          and (s.deleted_at is null or exists (
            select 1 from public.task_instances t where t.task_template_id = s.id
              and t.tenant_id = s.tenant_id and t.deleted_at is null and t.task_type <> 'fms' and (v_include_anytime or not t.on_demand)
          ))
      );
    return v_result;
  end if;

  if p_action = 'batch' then
    if p_filter - array['batch_id','include_anytime'] <> '{}'::jsonb then
      raise exception 'Select one import batch.' using errcode = '22023';
    end if;
    v_batch_id := (p_filter->>'batch_id')::uuid;
  else
    if p_filter - array['from','to','kind','status','branch_id','department_id','user_id'] <> '{}'::jsonb then
      raise exception 'Choose valid task filters.' using errcode = '22023';
    end if;
    v_kind := coalesce(p_filter->>'kind', 'all');
    v_status := coalesce(p_filter->>'status', 'all');
    v_branch_id := (p_filter->>'branch_id')::uuid;
    v_department_id := (p_filter->>'department_id')::uuid;
    v_user_id := (p_filter->>'user_id')::uuid;
    if v_kind not in ('all','recurring','one_time') or v_status not in ('all','completed','unfinished') then
      raise exception 'Choose a valid work type and completion status.' using errcode = '22023';
    end if;
  end if;

  if not v_preview then
    if p_snapshot is null or p_confirmation is distinct from 'DELETE IMPORTED TASKS'
      or nullif(btrim(p_reason), '') is null or length(p_reason) > 1000 then
      raise exception 'Type DELETE IMPORTED TASKS and enter a reason.' using errcode = '22023';
    end if;
    -- Match the company reset lock order. Readers can continue while writers
    -- and recurrence cannot change the reviewed selection during confirmation.
    lock table public.task_import_batches, public.task_templates, public.task_instances,
      public.task_assignees in exclusive mode nowait;
  end if;

  if p_action = 'batch' and not exists (
    select 1 from public.task_import_batches where id = v_batch_id
      and tenant_id = v_actor.tenant_id and outcome in ('completed','partial') and completed_at is not null
  ) then
    raise exception 'Completed import batch is unavailable.' using errcode = '22023';
  end if;

  with batch_schedules as materialized (
    select distinct s.id, s.deleted_at
    from public.task_import_items i
    join public.task_templates s on s.id = i.task_template_id and s.tenant_id = i.tenant_id
    where p_action = 'batch' and i.batch_id = v_batch_id and i.tenant_id = v_actor.tenant_id
      and i.outcome = 'created' and s.task_type <> 'fms' and (v_include_anytime or s.schedule_kind is distinct from 'as_required')
  ), selected_tasks as (
    select t.id, t.status
    from public.task_instances t
    where t.tenant_id = v_actor.tenant_id and t.deleted_at is null and t.task_type <> 'fms'
      and (
        (p_action = 'batch' and (v_include_anytime or not t.on_demand)
          and t.task_template_id in (select id from batch_schedules))
        or (
          p_action = 'dates' and not t.on_demand
          and public.task_effective_due_datetime(t) >= (v_from::timestamp at time zone 'Asia/Kolkata')
          and public.task_effective_due_datetime(t) < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata')
          and (v_branch_id is null or t.branch_id = v_branch_id)
          and (v_department_id is null or t.department_id = v_department_id)
          and (v_user_id is null or exists (
            select 1 from public.task_assignees a where a.task_instance_id = t.id
              and a.user_profile_id = v_user_id and a.role_at_task = 'doer' and a.is_active
          ))
          and (v_status = 'all' or (t.status = 'completed') = (v_status = 'completed'))
          and (
            (v_kind <> 'recurring' and t.task_template_id is null and (
              t.source = 'bulk_import' or exists (
                select 1 from public.task_import_items i where i.task_instance_id = t.id
                  and i.tenant_id = t.tenant_id and i.outcome = 'created' and i.task_template_id is null
              )
            ))
            or (v_kind <> 'one_time' and exists (
              select 1 from public.task_import_items i
              join public.task_templates s on s.id = i.task_template_id and s.tenant_id = i.tenant_id
              where i.task_template_id = t.task_template_id and i.tenant_id = t.tenant_id
                and i.outcome = 'created' and s.schedule_kind is distinct from 'as_required'
            ))
          )
        )
      )
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[]), count(*) filter (where status = 'completed'),
    array(select id from batch_schedules where deleted_at is null order by id)
  into v_task_ids, v_completed, v_schedule_ids
  from selected_tasks;

  -- Retire only identities belonging to removed one-time work or schedules.
  -- Keeping recurring fingerprints in date mode prevents duplicate schedules.
  select array(
    select i.batch_id from public.task_import_items i
      where i.tenant_id = v_actor.tenant_id and i.outcome = 'created'
        and (i.task_template_id = any(v_schedule_ids)
          or (i.task_template_id is null and i.task_instance_id = any(v_task_ids)))
    union
    select t.source_ref_id from public.task_instances t
      where t.tenant_id = v_actor.tenant_id and t.id = any(v_task_ids)
        and t.task_template_id is null and t.source = 'bulk_import' and t.source_ref_id is not null
  ) into v_batch_ids;
  if exists (
    select 1 from public.task_import_batches b where b.tenant_id = v_actor.tenant_id
      and b.id = any(v_batch_ids) and b.outcome in ('validated','in_progress','partial') and b.completed_at is null
  ) then
    raise exception 'A matching import is still in progress. Finish or cancel it before deleting.' using errcode = '22023';
  end if;

  v_result := jsonb_build_object('tasks', cardinality(v_task_ids), 'completed', v_completed,
    'schedules', cardinality(v_schedule_ids));
  v_snapshot := encode(digest(jsonb_build_array(v_actor.tenant_id, p_action, p_filter,
    v_task_ids, v_schedule_ids, v_completed)::text, 'sha256'), 'hex');
  if v_preview then
    return v_result || jsonb_build_object('snapshot', v_snapshot);
  end if;
  if p_snapshot is distinct from v_snapshot then
    raise exception 'The selection changed. Preview it again.' using errcode = '40001';
  end if;
  if cardinality(v_task_ids) + cardinality(v_schedule_ids) = 0 then
    return v_result;
  end if;

  v_deleted_at := clock_timestamp();
  v_previous_actor := current_setting('jewelos.admin_task_actor', true);
  perform set_config('jewelos.admin_task_actor', v_actor.id::text, true);
  update public.task_instances set deleted_at = v_deleted_at, updated_at = v_deleted_at, updated_by = v_actor.id
    where tenant_id = v_actor.tenant_id and id = any(v_task_ids);
  perform set_config('jewelos.admin_task_actor', coalesce(v_previous_actor, ''), true);
  update public.task_templates set is_active = false, deleted_at = v_deleted_at, updated_at = v_deleted_at, updated_by = v_actor.id
    where tenant_id = v_actor.tenant_id and id = any(v_schedule_ids);

  update public.notification_events e
    set status = 'processed', processed_at = v_deleted_at, error_category = 'source_deleted'
    where e.tenant_id = v_actor.tenant_id and e.source_module = 'tasks'
      and e.source_record_id = any(v_task_ids) and e.status in ('pending','failed');
  update public.notification_deliveries d
    set state = 'cancelled', updated_at = v_deleted_at, error_category = 'source_deleted'
    from public.notification_events e
    where e.tenant_id = v_actor.tenant_id and e.source_module = 'tasks' and e.source_record_id = any(v_task_ids)
      and d.tenant_id = e.tenant_id and d.event_id = e.id
      and d.state in ('pending','scheduled','retry_wait','blocked_configuration');
  update public.notifications n set is_read = true, read_at = coalesce(n.read_at, v_deleted_at)
    where n.tenant_id = v_actor.tenant_id and coalesce(n.source_module, 'tasks') = 'tasks'
      and n.source_record_id = any(v_task_ids) and not n.is_read;

  update public.task_import_row_registry r
    set retired_business_fingerprint = r.business_fingerprint,
      business_fingerprint = encode(digest(r.business_fingerprint || r.id::text, 'sha256'), 'hex')
    where r.tenant_id = v_actor.tenant_id and r.retired_business_fingerprint is null
      and (r.task_template_id = any(v_schedule_ids)
        or (r.task_template_id is null and r.task_instance_id = any(v_task_ids)));
  update public.task_import_batches b
    set retired_import_hash = b.import_hash,
      import_hash = encode(digest(b.import_hash || b.id::text, 'sha256'), 'hex')
    where b.tenant_id = v_actor.tenant_id and b.id = any(v_batch_ids) and b.retired_import_hash is null;

  insert into public.audit_logs(tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_actor.tenant_id, v_actor.id, 'imported_tasks_deleted', 'tasks', v_batch_id,
      v_result || jsonb_build_object('mode', p_action, 'filter', p_filter, 'reason', btrim(p_reason),
        'deleted_at', v_deleted_at, 'task_ids', v_task_ids, 'schedule_ids', v_schedule_ids, 'batch_ids', v_batch_ids));
  perform public.emit_tenant_realtime_event(v_actor.tenant_id, 'tasks');
  return v_result;
end;
$$;

revoke all on function public.delete_imported_tasks_with_audit(text,jsonb,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.delete_imported_tasks_with_audit(text,jsonb,text,text,text) to authenticated;
notify pgrst, 'reload schema';
