-- 0678 (owner 2026-12-31): whoever has not checked in by "Mark absent after" is absent, and their tasks go to a buddy who is there.
--   1. Also people whose shift starts up to an hour before that time (11:00 with 12:00). A later shift keeps its time to come.
--   2. A task given to a buddy moves on when that buddy is absent too: the other buddy, else coverage required.
--   3. A buddy who comes in after all gets the tasks that were waiting for one.
-- Functions and one trigger only; no table changes. Works with the published web version.

create or replace function attendance.absent_from(p_start time, p_absent_after time, p_shift_start time) returns time language sql immutable set search_path = public as $$
  select case when p_shift_start is null or p_shift_start - time '00:00' + interval '1 hour' <= p_absent_after - time '00:00' then p_absent_after
    else greatest(p_absent_after, time '00:00' + least(p_shift_start - time '00:00' + greatest(p_absent_after - p_start, interval '0'), interval '23 hours 40 minutes')) end
$$;

-- Tasks of others on a day that this person covers (absent), or could cover (back). The person's own tasks stay with attendance.reconcile_absence.
create function attendance.pass_on_cover(p_user uuid, p_day date, p_absent boolean) returns integer language plpgsql security definer set search_path = public as $$
declare v_tenant uuid; v_task record; v_next record; v_count integer := 0;
begin
  select tenant_id into v_tenant from public.user_profiles where id = p_user;
  for v_task in
    select ti.id, ti.coverage_original_assignee_id as original, ti.coverage_resolution as resolution
      from public.task_instances ti join public.user_profiles o on o.id = ti.coverage_original_assignee_id
     where ti.tenant_id = v_tenant and ti.deleted_at is null and ti.status = 'pending' and ti.coverage_resolved_for_date = p_day and o.id <> p_user
       and case when p_absent then ti.coverage_status = 'covered' and exists (select 1 from public.task_assignees a
                  where a.task_instance_id = ti.id and a.user_profile_id = p_user and a.role_at_task = 'doer' and a.is_active and not a.is_original and a.completed_at is null)
                else ti.coverage_status = 'coverage_required' and p_user in (o.buddy_id, o.secondary_buddy_id) end
     order by ti.id for update of ti
  loop
    select * into v_next from public.resolve_task_coverage(v_task.original, p_day);
    -- Back at work after all: the person's own check-in returns their tasks.
    if v_next.resolution = 'original' or (not p_absent and v_next.effective_assignee_id is null) then continue; end if;
    if p_absent then
      update public.task_assignees set is_active = false where task_instance_id = v_task.id and user_profile_id = p_user and role_at_task = 'doer' and is_active and not is_original;
    end if;
    if v_next.effective_assignee_id is not null then
      insert into public.task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active)
      values (v_task.id, v_next.effective_assignee_id, 'doer', false, true) on conflict do nothing;
    end if;
    update public.task_instances set coverage_status = case when v_next.effective_assignee_id is null then 'coverage_required' else 'covered' end,
      coverage_resolution = v_next.resolution, updated_at = now() where id = v_task.id;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (v_tenant, null, case when v_next.effective_assignee_id is null then 'coverage_required' else 'absence_coverage_assigned' end, 'tasks', v_task.id,
      jsonb_build_object('original_assignee_id', v_task.original, 'effective_assignee_id', case when p_absent then p_user end, 'resolution', v_task.resolution, 'date', p_day),
      jsonb_build_object('original_assignee_id', v_task.original, 'effective_assignee_id', v_next.effective_assignee_id, 'resolution', v_next.resolution, 'date', p_day,
        'reason', case when p_absent then 'The buddy is absent too' else 'The buddy is back' end));
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- However the day was recorded: no check-in, HR, or leave. A check-in or an absence never fails because of somebody else's task.
create function attendance.cover_follows_availability() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.date < attendance.today() then return null; end if;
  begin
    if new.status = 'absent' then
      if tg_op = 'INSERT' or old.status <> 'absent' then perform attendance.pass_on_cover(new.user_profile_id, new.date, true); end if;
    elsif tg_op = 'UPDATE' and old.status = 'absent' then
      perform attendance.pass_on_cover(new.user_profile_id, new.date, false);
    end if;
  exception when others then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (new.tenant_id, null, 'coverage_pass_on_failed', 'attendance', new.user_profile_id, jsonb_build_object('day', new.date, 'error', sqlerrm));
  end;
  return null;
end $$;
revoke all on function attendance.pass_on_cover(uuid, date, boolean), attendance.cover_follows_availability() from public, anon, authenticated;
create trigger user_availability_cover_follows after insert or update of status on public.user_availability
  for each row execute function attendance.cover_follows_availability();

-- Buddies first, so that a task is not given to somebody who is marked absent a moment later.
do $$
declare v_def text := pg_get_functiondef('attendance.mark_no_shows(timestamp with time zone)'::regprocedure);
  v_old constant text := 'and p.work_date = v_day and p.superseded_at is null)
    loop';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0678: attendance.mark_no_shows is not as expected'; end if;
  execute replace(v_def, v_old, 'and p.work_date = v_day and p.superseded_at is null)
       order by exists (select 1 from public.user_profiles o where u.id in (o.buddy_id, o.secondary_buddy_id) and o.tenant_id = u.tenant_id and o.removed_at is null) desc, u.id
    loop');
end $$;
