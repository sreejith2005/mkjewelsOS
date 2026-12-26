-- Task deletion closes supervision and refreshes clients once per statement.
-- A company reset updates thousands of tasks, and needs neither assignee
-- resolution nor a separate realtime row for every task that was removed.
create function public.task_instances_after_update()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.work_supervisions w
     set ended_at = now(), end_reason = 'work_deleted'
    from updated_tasks n join previous_tasks o using (id)
   where o.deleted_at is null and n.deleted_at is not null
     and w.task_instance_id = n.id and w.ended_at is null;

  perform public.emit_tenant_realtime_event(t.tenant_id, 'tasks')
    from (select distinct tenant_id from updated_tasks) t;
  return null;
end;
$$;

revoke all on function public.task_instances_after_update() from public, anon, authenticated, service_role;

drop trigger tenant_realtime_tasks_direct on public.task_instances;
create trigger tenant_realtime_tasks_direct
after insert or delete on public.task_instances
for each row execute function public.emit_realtime_direct_event('tasks');

create trigger task_instances_after_update
after update on public.task_instances
referencing old table as previous_tasks new table as updated_tasks
for each statement execute function public.task_instances_after_update();

-- Open work still takes the normal supervisor resolution path. The statement
-- trigger closes deleted work using the same end timestamp and reason.
drop trigger task_instances_pc_supervision on public.task_instances;
create trigger task_instances_pc_supervision
after update of status, deleted_at on public.task_instances
for each row when (
  new.deleted_at is null
  and (old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at)
)
execute function public.pc_task_state_changed();

-- Task occurrence deletion and FMS preview/removal find alerts by the work
-- record, independently of which employees received them.
create index notifications_tenant_source_record_idx
  on public.notifications (tenant_id, source_record_id)
  where source_record_id is not null;

-- Repeated lookups and FK actions as a workflow's versions, runs and stages
-- are removed. Nullable references do not need an index entry for nulls.
create index fms_instances_flow_lookup_idx on public.fms_instances (fms_flow_id);
create index fms_instance_stages_definition_lookup_idx on public.fms_instance_stages (fms_stage_id);
create index fms_instance_stages_revision_lookup_idx on public.fms_instance_stages (revision_of_id)
  where revision_of_id is not null;
create index fms_instance_stages_branch_lookup_idx on public.fms_instance_stages (parallel_branch_id)
  where parallel_branch_id is not null;
create index fms_upload_rows_instance_lookup_idx on fms_upload_private.rows (instance_id)
  where instance_id is not null;
create index fms_visit_transitions_target_visit_lookup_idx on public.fms_visit_transitions (target_instance_stage_id)
  where target_instance_stage_id is not null;

-- The run preview counts preserved customer history across both CRM stores.
-- Index only rows linked to FMS so this does not index the whole client ledger.
create index interactions_fms_instance_lookup_idx on customer.interactions_all (fms_instance_id)
  where fms_instance_id is not null;
