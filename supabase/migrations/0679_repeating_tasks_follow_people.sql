-- 0679: a person's repeating tasks follow them, and nobody is late for work that reached them too late (owner 2026-12-31).
--
-- 1. A repeating task given to a named person is made whatever department that person is in. The generator compared the
--    schedule's department with the person's, so everyone moved to another department on 2026-12-30 silently got no tasks.
--    The store still has to match: that work belongs to a place. Task Control > Assigned now marks those.
-- 2. When a person changes department, their own schedules and duties that carried the old department move with them.
-- 3. A daily task is not made automatically after its deadline has passed that day: it would be overdue, with penalty
--    points, the moment it appears.
-- 4. A repeating task whose deadline has already passed is not handed to a buddy either (0678 decides who the buddy is).
--    One-time work still goes to them: no other day brings it back.
-- 5. Work that was left with a buddy who was absent too, before 0678, is passed on once.
-- Additive for the published web version: no name, argument or answer shape changes.
set search_path = public, extensions;

create function pg_temp.patch_0679(sig text, old_text text, new_text text)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> 1 then raise exception '0679: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1 and 3. Making repeating tasks
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0679('public.create_recurring_todo_instance(uuid,date,uuid[])',
  $o$and (v_template.department_id is null or u.department_id = v_template.department_id)$o$,
  $n$and (v_template.department_id is null or v_template.default_assignee_type = 'specific_user' or u.department_id = v_template.department_id)$n$);
select pg_temp.patch_0679('public.run_recurring_todo_template_now_with_audit(uuid,date)',
  $o$and (v_template.department_id is null or u.department_id=v_template.department_id)$o$,
  $n$and (v_template.department_id is null or v_template.default_assignee_type='specific_user' or u.department_id=v_template.department_id)$n$);
select pg_temp.patch_0679('public.create_recurring_todo_instance(uuid,date,uuid[])',
  $o$  perform set_config('jewelos.in_loop_generation',v_template.id::text,true);$o$,
  $n$  -- Daily only: the next one comes tomorrow. A weekly, monthly or one-time task is still made, or it would be lost.
  if auth.role() = 'service_role' and v_template.schedule_kind = 'daily' and p_target_date = (now() at time zone 'Asia/Kolkata')::date
     and (p_target_date + coalesce(v_template.due_time, v_template.planned_time, '23:59'::time)) at time zone 'Asia/Kolkata' <= now() then
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(v_template.tenant_id,null,'recurring_task_skipped','tasks',p_template_id,
      jsonb_build_object('scheduled_date',p_target_date,'reason','deadline_already_passed'))
    on conflict (record_id, (new_value->>'scheduled_date'))
      where action = 'recurring_task_skipped' and module = 'tasks' do nothing;
    return null;
  end if;

  perform set_config('jewelos.in_loop_generation',v_template.id::text,true);$n$);
-- Assigned says when a repeating task of another store is not made for the person.
select pg_temp.patch_0679('public.task_assignment_rows_v1(uuid,uuid)',
  $o$t.schedule_kind <> 'as_required' or ((t.branch_id is null or t.branch_id = p.branch_id) and (t.department_id is null or t.department_id = p.department_id))$o$,
  $n$(t.branch_id is null or t.branch_id = p.branch_id) and (t.schedule_kind <> 'as_required' or t.department_id is null or t.department_id = p.department_id)$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. Schedules move with the person
-- ---------------------------------------------------------------------------------------------
create function public.move_schedules_with_person(p_person uuid, p_from uuid, p_to uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_person user_profiles;
begin
  select * into v_person from user_profiles where id = p_person;
  if v_person.id is null or p_from is null or p_to is null or p_from = p_to then return 0; end if;
  with moved as (
    update task_templates t set department_id = p_to, updated_at = now()
     where t.tenant_id = v_person.tenant_id and t.deleted_at is null and t.default_assignee_type = 'specific_user'
       and t.default_assignee_user_id = v_person.id and t.department_id = p_from
       and (t.branch_id is null or t.branch_id = v_person.branch_id)
    returning t.id)
  select array_agg(id) into v_ids from moved;
  if v_ids is null then return 0; end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_person.tenant_id, (select id from current_profile() where auth_user_id = auth.uid()), 'task_schedules_moved_with_person', 'tasks', v_person.id,
    jsonb_build_object('department_id', p_from), jsonb_build_object('department_id', p_to, 'template_ids', to_jsonb(v_ids)));
  return cardinality(v_ids);
end $$;
revoke all on function public.move_schedules_with_person(uuid, uuid, uuid) from public, anon, authenticated, service_role;

create function public.user_department_moves_schedules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.move_schedules_with_person(new.id, old.department_id, new.department_id);
  return null;
end $$;
revoke all on function public.user_department_moves_schedules() from public, anon, authenticated, service_role;
create trigger user_profiles_move_schedules after update of department_id on public.user_profiles
  for each row when (old.department_id is distinct from new.department_id) execute function public.user_department_moves_schedules();

-- ---------------------------------------------------------------------------------------------
-- 4. Handing over only what is still in time (both copies of the absence contract, and passing on)
-- ---------------------------------------------------------------------------------------------
do $$
declare f text; late constant text := $x$(v_task.task_template_id is not null and coalesce(v_task.revised_datetime,v_task.due_datetime,v_task.planned_datetime)<=now())$x$;
begin
  foreach f in array array['attendance.reconcile_absence(uuid,date,text)', 'public.reconcile_all_assignment_coverage_with_audit(uuid,date,text)'] loop
    perform pg_temp.patch_0679(f, 'elsif v_resolution.effective_assignee_id is null then update task_assignees',
      'elsif v_resolution.effective_assignee_id is null or ' || late || ' then update task_assignees');
    perform pg_temp.patch_0679(f, $o$case when v_task.status<>'pending' then 'coverage_manager_review' when v_resolution.effective_assignee_id is null then$o$,
      $n$case when v_task.status<>'pending' then 'coverage_manager_review' when v_resolution.effective_assignee_id is null or $n$ || late || ' then');
    perform pg_temp.patch_0679(f, $o$'tasks',v_task.id,jsonb_build_object('original_assignee_id',p_user_profile_id,'effective_assignee_id',v_resolution.effective_assignee_id,'resolution',case when v_task.status<>'pending' then 'manager_review' else$o$,
      $n$'tasks',v_task.id,jsonb_build_object('original_assignee_id',p_user_profile_id,'effective_assignee_id',case when not ($n$ || late || $n$) then v_resolution.effective_assignee_id end,'resolution',case when v_task.status<>'pending' then 'manager_review' when $n$ || late || $n$ then 'coverage_required' else$n$);
  end loop;
end $$;

select pg_temp.patch_0679('attendance.pass_on_cover(uuid,date,boolean)', 'ti.coverage_resolution as resolution',
  $n$ti.coverage_resolution as resolution,
           ti.task_template_id is not null and coalesce(ti.revised_datetime, ti.due_datetime, ti.planned_datetime) <= now() as too_late$n$);
select pg_temp.patch_0679('attendance.pass_on_cover(uuid,date,boolean)', $o$    -- Back at work after all: the person's own check-in returns their tasks.$o$,
  $n$    if v_task.too_late and v_next.resolution <> 'original' then v_next.effective_assignee_id := null; v_next.resolution := 'coverage_required'; end if;
    -- Back at work after all: the person's own check-in returns their tasks.$n$);

-- ---------------------------------------------------------------------------------------------
-- 5. Putting right what is there now
-- ---------------------------------------------------------------------------------------------
-- Schedules still carrying a department their person has left (the moves of 2026-12-30).
do $$
declare r record;
begin
  for r in select distinct u.id, t.department_id old_department, u.department_id
      from task_templates t join user_profiles u on u.id = t.default_assignee_user_id and u.tenant_id = t.tenant_id
     where t.deleted_at is null and t.default_assignee_type = 'specific_user' and t.department_id <> u.department_id
       and (t.branch_id is null or t.branch_id = u.branch_id)
       and exists (select 1 from user_organization_history h where h.user_profile_id = u.id and h.old_department_id = t.department_id)
  loop
    perform public.move_schedules_with_person(r.id, r.old_department, r.department_id);
  end loop;
  -- Open work left with a buddy who was absent that day.
  for r in select distinct a.user_profile_id, i.coverage_resolved_for_date as day
      from task_instances i join task_assignees a on a.task_instance_id = i.id and a.is_active and not a.is_original and a.role_at_task = 'doer'
      join user_availability v on v.user_profile_id = a.user_profile_id and v.date = i.coverage_resolved_for_date and v.status = 'absent'
     where i.deleted_at is null and i.status = 'pending' and i.coverage_status = 'covered'
  loop
    perform attendance.pass_on_cover(r.user_profile_id, r.day, true);
  end loop;
end $$;
