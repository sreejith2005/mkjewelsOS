-- 0563: a CRM V2 follow-up is also a task (owner, 2026-12-15).
--
-- A follow-up created in CRM V2 was only on the client's page. Now each pending CRM V2 follow-up with a
-- person on it has one task (source 'crm', so Tasks shows it under CRM): due when the follow-up is due, so it
-- is in Overall at once and in Today on its day, with the usual assignment alert and reminders.
--
--   * They are one piece of work. Closing the follow-up (Mark done, or a visit that answers it) completes the
--     task; completing the task marks the follow-up done. Cancelling the follow-up removes the task. A new
--     date, reason or person on the follow-up changes the task.
--   * The link is customer.follow_up_tasks. Deleting a task in Task Control leaves the follow-up open.
--   * The client's name and Client ID are in the task; their number is not.
--   * A task problem never stops a follow-up or a walk-in from being saved: it is written to audit_logs
--     (crm_follow_up_task_failed).
--   * Pending CRM V2 follow-ups that exist now get their task below, without an alert for each.
--   * crm_purchase_shifted also returns each client's next open follow-up, for the Home card.
--
-- Main-database follow-ups (book 'main') are history from the sheets and get no task.
set search_path = public, extensions;

create table customer.follow_up_tasks (
  follow_up_id uuid primary key references customer.follow_ups_all(id) on delete cascade,
  task_instance_id uuid not null unique references public.task_instances(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table customer.follow_up_tasks enable row level security;
revoke all on customer.follow_up_tasks from public, anon, authenticated;

create function customer.follow_up_task_title(f customer.follow_ups_all) returns text
language sql stable security definer set search_path = '' as $$
  select left((case f.kind when 'hot' then 'Hot follow-up' when 'cold' then 'Cold follow-up' when 'three_month' then '3-month follow-up'
                 when 'call_later' then 'Call back' when 'retry' then 'Try again' when 'no_show' then 'Missed appointment'
                 when 'not_bought' then 'Not-bought follow-up' else 'Follow-up' end)
              || ': ' || coalesce(nullif(btrim(c.primary_name), ''), 'Client') || ' (' || c.client_code || ')', 200)
    from customer.clients_all c where c.id = f.client_id;
$$;

-- One task for one follow-up. p_created_by: who made the follow-up, else the person it is for.
create function customer.create_follow_up_task(f customer.follow_ups_all, p_created_by uuid) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  u public.user_profiles; v_id uuid;
  v_self text := current_setting('jewelos.manual_self_assignment', true);
begin
  select * into u from public.user_profiles where id = f.assigned_to_user_id and tenant_id = f.tenant_id and account_status = 'active';
  if u.id is null then return null; end if;
  insert into public.task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority,
                                     planned_datetime, due_datetime, source, source_ref_id, created_by, updated_by)
  values (f.tenant_id, u.branch_id, u.department_id, 'checklist', customer.follow_up_task_title(f), f.reason,
          case when f.kind = 'hot' then 'high' else 'medium' end::public.task_priority,
          f.due_at, f.due_at, 'crm', f.id, coalesce(p_created_by, u.id), coalesce(p_created_by, u.id))
  returning id into v_id;
  insert into customer.follow_up_tasks (follow_up_id, task_instance_id) values (f.id, v_id);
  -- A person who takes their own follow-up keeps it, as for a task they give themselves; a colleague's goes
  -- through availability like any assigned task.
  if p_created_by = u.id then perform set_config('jewelos.manual_self_assignment', u.id::text, true); end if;
  insert into public.task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active)
  values (v_id, u.id, 'doer', true, true);
  perform set_config('jewelos.manual_self_assignment', coalesce(v_self, ''), true);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (f.tenant_id, p_created_by, 'crm_follow_up_task_created', 'tasks', v_id,
          jsonb_build_object('follow_up_code', f.follow_up_code, 'due_at', f.due_at, 'assigned_to', u.id));
  return v_id;
end $$;

-- The follow-up is cancelled, deleted or has nobody on it: its open task leaves the lists, and its alerts close.
create function customer.retire_follow_up_task(p_follow_up uuid, p_code text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t public.task_instances; v_me uuid := (public.current_profile()).id;
begin
  select x.* into t from public.task_instances x join customer.follow_up_tasks l on l.task_instance_id = x.id
   where l.follow_up_id = p_follow_up for update of x;
  if t.id is null or t.deleted_at is not null or t.status = 'completed' then return; end if;
  update public.task_instances set deleted_at = now(), updated_by = coalesce(v_me, updated_by), updated_at = now() where id = t.id;
  update public.notifications set is_read = true, read_at = coalesce(read_at, now())
   where tenant_id = t.tenant_id and source_record_id = t.id and not is_read;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (t.tenant_id, v_me, 'crm_follow_up_task_removed', 'tasks', t.id, jsonb_build_object('follow_up_code', p_code));
end $$;

create function customer.sync_follow_up_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t public.task_instances; v_me uuid := (public.current_profile()).id; v_title text; v_late integer;
begin
  begin
    select x.* into t from public.task_instances x join customer.follow_up_tasks l on l.task_instance_id = x.id
     where l.follow_up_id = new.id for update of x;

    if new.status = 'pending' and new.assigned_to_user_id is not null then
      if t.id is null then
        perform customer.create_follow_up_task(new, v_me);
      elsif t.deleted_at is null and t.status <> 'completed' then
        v_title := customer.follow_up_task_title(new);
        if (t.title, t.description, t.due_datetime) is distinct from (v_title, new.reason, new.due_at) then
          update public.task_instances
             set title = v_title, description = new.reason, planned_datetime = new.due_at, due_datetime = new.due_at, revised_datetime = null,
                 updated_by = coalesce(v_me, updated_by), updated_at = now()
           where id = t.id;
        end if;
        if tg_op = 'UPDATE' and old.assigned_to_user_id is distinct from new.assigned_to_user_id then
          update public.task_assignees set is_active = false where task_instance_id = t.id and is_active;
          update public.task_instances i set branch_id = u.branch_id, department_id = u.department_id, updated_at = now()
            from public.user_profiles u where i.id = t.id and u.id = new.assigned_to_user_id;
          update public.task_assignees set is_active = true, completed_at = null where task_instance_id = t.id and user_profile_id = new.assigned_to_user_id;
          if not found then
            insert into public.task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active)
            values (t.id, new.assigned_to_user_id, 'doer', true, true);
          end if;
        end if;
      end if;

    elsif new.status = 'done' then
      if t.id is not null and t.deleted_at is null and t.status <> 'completed' then
        v_late := greatest(0, (round(extract(epoch from (coalesce(new.closed_at, now()) - public.task_effective_due_datetime(t))) / 60))::integer);
        update public.task_instances
           set status = 'completed', actual_datetime = coalesce(new.closed_at, now()), completion_remark = 'Follow-up closed in CRM V2',
               completed_by = coalesce(v_me, new.assigned_to_user_id),
               completion_mode = case when v_me is null or v_me = new.assigned_to_user_id then 'own' else 'on_behalf' end,
               completion_delay_minutes = v_late, on_time_status = case when v_late > 0 then 'delayed' else 'on_time' end,
               updated_by = coalesce(v_me, new.assigned_to_user_id, updated_by), updated_at = now()
         where id = t.id;
        update public.task_assignees set completed_at = now() where task_instance_id = t.id and role_at_task = 'doer' and is_active;
      end if;

    else
      perform customer.retire_follow_up_task(new.id, new.follow_up_code);
    end if;
  exception when others then
    -- The follow-up (or the walk-in that made it) is the work itself and must be saved.
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (new.tenant_id, v_me, 'crm_follow_up_task_failed', 'crm', new.id,
            jsonb_build_object('follow_up_code', new.follow_up_code, 'code', sqlstate, 'reason', sqlerrm));
  end;
  return null;
end $$;
create trigger follow_ups_task after insert or update of status, due_at, reason, kind, assigned_to_user_id, client_id, book on customer.follow_ups_all
  for each row when (new.book = 'v2') execute function customer.sync_follow_up_task();

create function customer.remove_follow_up_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform customer.retire_follow_up_task(old.id, old.follow_up_code);
  return old;
end $$;
create trigger follow_ups_task_removed before delete on customer.follow_ups_all
  for each row when (old.book = 'v2') execute function customer.remove_follow_up_task();

-- The task was completed in Tasks: the follow-up is done. Who may complete it was checked by the task's own function.
create function customer.close_follow_up_of_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f customer.follow_ups_all;
begin
  update customer.follow_ups_all x set status = 'done', closed_at = coalesce(new.actual_datetime, now()), updated_at = now()
    from customer.follow_up_tasks l
   where l.task_instance_id = new.id and x.id = l.follow_up_id and x.status = 'pending'
  returning x.* into f;
  if f.id is not null then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (f.tenant_id, coalesce(new.completed_by, (public.current_profile()).id), 'crm_v2_follow_up_closed', 'customer', f.client_id,
            jsonb_build_object('follow_up_code', f.follow_up_code, 'status', 'pending'),
            jsonb_build_object('status', 'done', 'from', 'task', 'task_id', new.id));
  end if;
  return null;
end $$;
create trigger task_instances_follow_up_done after update of status on public.task_instances
  for each row when (new.source = 'crm' and new.status = 'completed' and old.status is distinct from new.status)
  execute function customer.close_follow_up_of_task();

revoke all on function customer.follow_up_task_title(customer.follow_ups_all), customer.create_follow_up_task(customer.follow_ups_all, uuid),
  customer.retire_follow_up_task(uuid, text), customer.sync_follow_up_task(), customer.remove_follow_up_task(), customer.close_follow_up_of_task()
  from public, anon, authenticated, service_role;

-- Purchase Shifted: who already has an open follow-up, so two people do not call the same client.
do $$
declare v_def text; v_old text; v_new text; v_old2 text; v_new2 text;
begin
  v_def := replace(pg_get_functiondef('public.crm_purchase_shifted__v2(jsonb,integer,integer)'::regprocedure), E'\r', '');
  v_old := $o$'queue_id', q.id, 'queue_status', q.status)$o$;
  v_new := $n$'queue_id', q.id, 'queue_status', q.status, 'follow_up', fu.next)$n$;
  v_old2 := $o$      -- Attended: a later walk-in$o$;
  v_new2 := $n$      left join lateral (select jsonb_build_object('due_at', x.due_at, 'kind', x.kind, 'assigned_to', (select u.employee_name from public.user_profiles u where u.id = x.assigned_to_user_id)) as next
                           from customer.follow_ups_all x where x.client_id = r.client_id and x.status = 'pending' order by x.due_at limit 1) fu on true
      -- Attended: a later walk-in$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 or (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0563: crm_purchase_shifted has changed';
  end if;
  execute replace(replace(v_def, v_old, v_new), v_old2, v_new2);
end $$;

-- Follow-ups already open. 'on' keeps the assignment alert quiet: these are not new work.
do $$
declare f customer.follow_ups_all; v_n integer := 0; v_failed integer := 0;
begin
  perform set_config('jewelos.bulk_task_reassignment', 'on', true);
  for f in select * from customer.follow_ups_all where book = 'v2' and status = 'pending' and assigned_to_user_id is not null order by due_at loop
    begin
      if customer.create_follow_up_task(f, (select a.actor_user_id from public.audit_logs a
           where a.tenant_id = f.tenant_id and a.action = 'crm_v2_follow_up_created' and a.record_id = f.client_id
             and a.new_value ->> 'follow_up_code' = f.follow_up_code order by a.created_at limit 1)) is not null then v_n := v_n + 1; end if;
    exception when others then v_failed := v_failed + 1;
    end;
  end loop;
  perform set_config('jewelos.bulk_task_reassignment', '', true);
  raise notice '0563: % open CRM V2 follow-ups now have a task, % could not', v_n, v_failed;
end $$;

notify pgrst, 'reload schema';
