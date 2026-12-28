-- 0653: Which Process Coordinator follows up recurring tasks and delegations (owner 2026-12-28).
--
-- Users > Process Coordinators decided by the doer's department for every kind of task. Two kinds now have rules of their own,
-- each a tick list per coordinator like FMS workflows (0641), in pc_responsibilities:
--   recurring      the recurring tasks of a department
--   delegation_by  the one-time tasks a person gives (a Director's delegations, whoever does them)
--   delegation_to  the one-time tasks a person is given
-- 1. A rule here replaces the employee's or department's coordinator for that work, it is not added to it: with one coordinator
--    ticked for a Director, no other coordinator sees or follows up what that Director delegates. For the same task the person
--    who gave it decides before the person it was given to. An "Employee rule" (all work of one person) stays before the
--    department's recurring rule.
-- 2. When the ticked coordinator is away: their takeover or leave handover, then a ticked backup, then "Coverage required". Not
--    the department's coordinator, who may not be meant to see it. Only a coordinator's own recurring work goes by department.
-- 3. Recurring, CRM and one-time are told apart as in Task Control (0285, 0618). CRM tasks and FMS steps are as before.
-- 4. Additive for the published web version (0651): it shows and saves the rules it knows and leaves these alone.
--
-- No rule of these kinds exists yet, so nobody's work changes until a rule is saved. Who may complete a task and the task
-- counts do not change.
set search_path = public, extensions;

create function pg_temp.patch_0653(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0653: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. The rules
-- ---------------------------------------------------------------------------------------------
alter table pc_responsibilities
  drop constraint pc_responsibilities_scope_kind_check,
  add constraint pc_responsibilities_scope_kind_check check (scope_kind in ('department', 'workflow', 'employee', 'recurring', 'delegation_by', 'delegation_to')),
  add constraint pc_responsibilities_recurring_check check (scope_kind <> 'recurring' or (department_id is not null and flow_family_id is null and employee_id is null)),
  add constraint pc_responsibilities_delegation_check check (scope_kind not in ('delegation_by', 'delegation_to')
    or (employee_id is not null and department_id is null and flow_family_id is null)),
  -- A coordinator may follow up the tasks they give to others.
  drop constraint pc_responsibilities_check5,
  add constraint pc_responsibilities_check5 check (employee_id is null or employee_id <> coordinator_id or scope_kind = 'delegation_by');
alter table work_supervisions
  drop constraint work_supervisions_origin_check,
  add constraint work_supervisions_origin_check check (origin in ('department', 'workflow', 'employee', 'recurring', 'delegation_by', 'delegation_to',
    'backup', 'coverage', 'manual', 'uncovered'));

-- The type of a task, as Task Control shows it.
create function pc_task_work(p_type text, p_source text, p_template uuid)
returns text language sql immutable set search_path = public as $$
  select case when p_type = 'fms' then 'fms' when p_source in ('crm', 'crm_walkin') then 'crm' when p_template is not null then 'recurring' else 'one_time' end
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Who supervises (the only place the rule lives): the same as 0641, with the task's own rule first
-- ---------------------------------------------------------------------------------------------
drop function pc_resolve_supervisors(uuid, uuid, uuid, timestamptz);
create function pc_resolve_supervisors(p_tenant uuid, p_doer uuid, p_flow uuid, p_at timestamptz, p_work text default null, p_giver uuid default null)
returns table(coordinator_id uuid, origin text, responsibility_id uuid, coverage_id uuid, on_behalf_of_id uuid, gap_reason text)
language plpgsql stable security definer set search_path = public as $$
declare d user_profiles; v_day date:=(p_at at time zone 'Asia/Kolkata')::date; v_employee_level boolean; v_flow_level boolean; v_flow_done boolean; v_task_rule text;
  r record; v_cover_id uuid; v_cover_user uuid; v_found boolean:=false; v_mapped boolean:=false; v_seen uuid[]:='{}';
begin
  select * into d from user_profiles u where u.id=p_doer and u.tenant_id=p_tenant;
  if d.id is null then return; end if;
  v_employee_level:=exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='employee' and x.employee_id=p_doer and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  v_flow_level:=p_flow is not null and exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='workflow' and x.flow_family_id=p_flow and x.responsibility<>'backup' and x.coordinator_id<>p_doer
    and (x.branch_id is null or x.branch_id=d.branch_id) and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  -- 0653: the kind of rule that alone decides this task, if any. Who gave it comes before who does it ('_by' sorts before '_to').
  select x.scope_kind into v_task_rule from pc_responsibilities x
  where x.tenant_id=p_tenant and x.revoked_at is null and x.responsibility<>'backup' and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day)
    and (x.branch_id is null or x.branch_id=d.branch_id)
    and ((p_work='one_time' and x.scope_kind='delegation_by' and x.employee_id=p_giver)
      or (p_work='one_time' and x.scope_kind='delegation_to' and x.employee_id=p_doer)
      or (p_work='recurring' and not v_employee_level and x.scope_kind='recurring' and x.department_id=d.department_id and x.coordinator_id<>p_doer))
  order by x.scope_kind collate "C" limit 1;

  for r in
    select x.id,x.coordinator_id,x.scope_kind,x.responsibility,x.backup_rank from pc_responsibilities x
    where x.tenant_id=p_tenant and x.revoked_at is null and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day)
      and x.coordinator_id<>p_doer and (x.branch_id is null or x.branch_id=d.branch_id)
      and (v_task_rule is null or x.scope_kind=v_task_rule)
      and ((x.scope_kind='employee' and v_employee_level and x.employee_id=p_doer)
        or (x.scope_kind='department' and not v_employee_level and x.department_id=d.department_id)
        or (x.scope_kind='workflow' and p_flow is not null and x.flow_family_id=p_flow)
        -- Without a rule that decides, only backups are left of these: they are backups of the department's coordinator.
        or (x.scope_kind='recurring' and p_work='recurring' and not v_employee_level and x.department_id=d.department_id)
        or (x.scope_kind='delegation_by' and p_work='one_time' and x.employee_id=p_giver)
        or (x.scope_kind='delegation_to' and p_work='one_time' and x.employee_id=p_doer))
      and org_branch_visible(p_tenant,x.coordinator_id,d.branch_id)
    order by (v_flow_level and x.scope_kind<>'workflow'),(x.responsibility='backup'),x.backup_rank nulls first,(x.responsibility='primary') desc,x.created_at,x.id
  loop
    -- The workflow's own coordinators (or their cover) follow it up: the department rule is only for when none can.
    if v_flow_level and r.scope_kind<>'workflow' then
      v_flow_done:=coalesce(v_flow_done,v_found);
      if v_flow_done then continue; end if;
    end if;
    if r.responsibility='backup' then
      -- Backups step in only when no mapped PC (or their cover) is available.
      v_mapped:=true;
      if v_found or r.coordinator_id=any(v_seen) then continue; end if;
      if pc_coordinator_available(r.coordinator_id,p_at) then
        v_found:=true; v_seen:=v_seen||r.coordinator_id;
        return query select r.coordinator_id,'backup'::text,r.id,null::uuid,null::uuid,null::text;
      end if;
      continue;
    end if;
    v_mapped:=true;
    if pc_coordinator_available(r.coordinator_id,p_at) then
      if not r.coordinator_id=any(v_seen) then
        v_found:=true; v_seen:=v_seen||r.coordinator_id;
        return query select r.coordinator_id,r.scope_kind,r.id,null::uuid,null::uuid,null::text;
      end if;
      continue;
    end if;
    -- The mapped PC is away: an explicit takeover first (department-specific before full).
    v_cover_id:=null; v_cover_user:=null;
    select c.id,c.covering_coordinator_id into v_cover_id,v_cover_user from pc_coverages c
    where c.tenant_id=p_tenant and c.absent_coordinator_id=r.coordinator_id and c.revoked_at is null
      and c.starts_at<=p_at and c.ends_at>p_at and (c.department_id is null or c.department_id=d.department_id)
      and c.covering_coordinator_id<>p_doer and pc_coordinator_available(c.covering_coordinator_id,p_at)
      and org_branch_visible(p_tenant,c.covering_coordinator_id,d.branch_id)
    order by (c.department_id is not null) desc,c.created_at desc,c.id limit 1;
    if v_cover_user is null then
      -- Then the approved leave's handover person, when that person is a Process Coordinator.
      select lr.handover_to into v_cover_user from leave_requests lr
      where lr.tenant_id=p_tenant and lr.applicant_id=r.coordinator_id and lr.status='approved'
        and lr.handover_to is not null and lr.handover_to<>p_doer and v_day between lr.leave_start and lr.work_start_date
        and pc_is_process_coordinator(lr.handover_to) and pc_coordinator_available(lr.handover_to,p_at)
        and org_branch_visible(p_tenant,lr.handover_to,d.branch_id)
      order by lr.reviewed_at desc nulls last,lr.id limit 1;
    end if;
    if v_cover_user is not null and not v_cover_user=any(v_seen) then
      v_found:=true; v_seen:=v_seen||v_cover_user;
      return query select v_cover_user,'coverage'::text,r.id,v_cover_id,r.coordinator_id,null::text;
    end if;
  end loop;

  if not v_found then
    return query select null::uuid,'uncovered'::text,null::uuid,null::uuid,null::uuid,
      case when v_mapped then 'all_unavailable' else 'no_mapping' end;
  end if;
end $$;

-- Every task says what it is and who gave it.
select pg_temp.patch_0653('public.pc_sync_work(uuid,uuid)', $o$declare v_tenant uuid;$o$, $n$declare v_tenant uuid; v_work text; v_giver uuid;$n$);
select pg_temp.patch_0653('public.pc_sync_work(uuid,uuid)',
  $o$t.deleted_at is not null,t.title,'/tasks?task_id='||t.id
      into v_tenant,v_open,v_deleted,v_title,v_link from$o$,
  $n$t.deleted_at is not null,t.title,'/tasks?task_id='||t.id,
        pc_task_work(t.task_type::text,t.source,t.task_template_id),t.created_by
      into v_tenant,v_open,v_deleted,v_title,v_link,v_work,v_giver from$n$);
select pg_temp.patch_0653('public.pc_sync_work(uuid,uuid)',
  $o$pc_resolve_supervisors(v_tenant,dr.doer,v_flow,v_at)$o$, $n$pc_resolve_supervisors(v_tenant,dr.doer,v_flow,v_at,v_work,v_giver)$n$);
select pg_temp.patch_0653('public.pc_task_attestation_doers(task_instances,uuid)',
  $o$pc_resolve_supervisors(p_task.tenant_id,d.user_profile_id,null,now())$o$,
  $n$pc_resolve_supervisors(p_task.tenant_id,d.user_profile_id,null,now(),
            pc_task_work(p_task.task_type::text,p_task.source,p_task.task_template_id),p_task.created_by)$n$);

-- While a task is written: who will follow it up when the person writing it gives it.
drop function pc_preview_supervisors_v1(uuid[]);
create function pc_preview_supervisors_v1(p_doer_ids uuid[], p_recurring boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles; v_work text:=case when p_recurring then 'recurring' else 'one_time' end;
begin
  a:=assert_reporting_actor();
  perform assert_module_access('checklist_tasks');
  if cardinality(coalesce(p_doer_ids,'{}'))>100 then raise exception 'Too many people' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('doer_id',d.id,'doer_name',d.employee_name,
      'gap_reason',(select r.gap_reason from pc_resolve_supervisors(a.tenant_id,d.id,null,now(),v_work,a.id) r where r.coordinator_id is null limit 1),
      'coordinators',coalesce((select jsonb_agg(jsonb_build_object('id',r.coordinator_id,'name',cu.employee_name,'origin',r.origin,
          'on_behalf_of_name',ob.employee_name) order by (r.origin='coverage'),cu.employee_name)
        from pc_resolve_supervisors(a.tenant_id,d.id,null,now(),v_work,a.id) r join user_profiles cu on cu.id=r.coordinator_id
        left join user_profiles ob on ob.id=r.on_behalf_of_id),'[]'::jsonb)) order by d.employee_name)
    from user_profiles d where d.id=any(coalesce(p_doer_ids,'{}')) and d.tenant_id=a.tenant_id),'[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Open work gets its coordinators again
-- ---------------------------------------------------------------------------------------------
create function pc_enqueue_task_rule(p_tenant uuid, p_kind text, p_targets uuid[], p_reason text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_rows integer;
begin
  insert into pc_sync_queue(tenant_id, task_instance_id, reason)
  select t.tenant_id, t.id, p_reason from task_instances t
  where t.tenant_id = p_tenant and t.deleted_at is null and t.status::text not in ('completed', 'rejected')
    and pc_task_work(t.task_type::text, t.source, t.task_template_id) = case when p_kind = 'recurring' then 'recurring' else 'one_time' end
    and case when p_kind = 'delegation_by' then t.created_by = any (p_targets)
      else exists (select 1 from task_assignees x join user_profiles u on u.id = x.user_profile_id where x.task_instance_id = t.id and x.is_active
        and (x.role_at_task = 'doer' or x.role_at_task is null) and case when p_kind = 'recurring' then u.department_id else u.id end = any (p_targets)) end
  on conflict ((coalesce(task_instance_id, fms_instance_stage_id))) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- A coordinator who goes away or comes back: their departments and people were queued already, what those people give was not.
select pg_temp.patch_0653('public.pc_enqueue_coordinator(uuid,uuid,text)', $o$      ||p_coordinator,p_reason);$o$,
  $n$      ||p_coordinator,p_reason);
  v_count:=v_count+pc_enqueue_task_rule(p_tenant,'delegation_by',array(select r.employee_id from pc_responsibilities r
    where r.coordinator_id=p_coordinator and r.revoked_at is null and r.scope_kind='delegation_by'),p_reason);$n$);

-- ---------------------------------------------------------------------------------------------
-- 4. Users > Process Coordinators > Recurring tasks, Delegations
-- ---------------------------------------------------------------------------------------------
create function pc_task_rules_json(p_coordinator uuid, p_kind text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', coalesce(x.department_id, x.employee_id), 'name', coalesce(d.name, e.employee_name),
    'responsibility', x.responsibility, 'backup_rank', x.backup_rank) order by coalesce(d.name, e.employee_name), x.id), '[]'::jsonb)
  from pc_responsibilities x left join departments d on d.id = x.department_id left join user_profiles e on e.id = x.employee_id
  where x.coordinator_id = p_coordinator and x.scope_kind = p_kind and x.revoked_at is null and x.branch_id is null
$$;

-- The whole list of one coordinator: ticked departments (recurring) or people (delegation_by, delegation_to), for every branch.
-- What did not change is not checked again, so a list with a closed department, a person who left or a coordinator who left can
-- still be saved and shortened. Departments and people the caller cannot see are left as they are.
create function pc_save_task_rules_v1(p_coordinator uuid, p_kind text, p_assignments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a user_profiles; c user_profiles; e user_profiles; r pc_responsibilities; x record; v_old jsonb; v_changed uuid[] := '{}'; v_keep uuid[] := '{}';
  v_queued integer := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  a := pc_assert_viewer(true);
  if p_kind is null or p_kind not in ('recurring', 'delegation_by', 'delegation_to') then raise exception 'The list is invalid' using errcode = '22023'; end if;
  select * into c from user_profiles u where u.id = p_coordinator and u.tenant_id = a.tenant_id and org_branch_visible(a.tenant_id, a.id, u.branch_id);
  if c.id is null then raise exception 'Coordinator is not available' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('pc_task_rules:' || c.id || p_kind, 0));
  v_old := pc_task_rules_json(c.id, p_kind);

  for x in select * from pc_workflow_items(p_assignments, 'id') loop
    v_keep := v_keep || x.id;
    r := null;
    select * into r from pc_responsibilities y where y.tenant_id = a.tenant_id and y.coordinator_id = c.id and y.scope_kind = p_kind
      and coalesce(y.department_id, y.employee_id) = x.id and y.branch_id is null and y.revoked_at is null for update;
    if r.id is not null and r.responsibility = x.responsibility and r.backup_rank is not distinct from x.backup_rank then continue; end if;
    perform pc_assert_coordinator(a, c.id);
    if p_kind = 'recurring' then
      if not exists (select 1 from departments d where d.id = x.id and d.tenant_id = a.tenant_id and coalesce(d.is_active, true)
          and (d.branch_id is null or (org_branch_visible(a.tenant_id, a.id, d.branch_id) and org_branch_visible(a.tenant_id, c.id, d.branch_id)))) then
        raise exception 'Department is outside this scope' using errcode = '42501'; end if;
    else
      select * into e from user_profiles u where u.id = x.id and u.tenant_id = a.tenant_id and org_branch_visible(a.tenant_id, a.id, u.branch_id);
      if e.id is null or (p_kind = 'delegation_to' and not org_branch_visible(a.tenant_id, c.id, e.branch_id)) then
        raise exception 'Employee is outside this scope' using errcode = '42501'; end if;
      if p_kind = 'delegation_to' and e.id = c.id then raise exception 'A Process Coordinator cannot supervise their own work' using errcode = '22023'; end if;
    end if;
    if r.id is not null then
      update pc_responsibilities set revoked_at = now(), revoked_by = a.id, revoke_reason = 'Replaced', updated_at = now() where id = r.id;
    end if;
    insert into pc_responsibilities(tenant_id, coordinator_id, scope_kind, department_id, employee_id, responsibility, backup_rank, starts_on, created_by)
    values (a.tenant_id, c.id, p_kind, case when p_kind = 'recurring' then x.id end, case when p_kind <> 'recurring' then x.id end, x.responsibility, x.backup_rank, v_today, a.id);
    v_changed := v_changed || x.id;
  end loop;

  with gone as (
    update pc_responsibilities y set revoked_at = now(), revoked_by = a.id, revoke_reason = 'Removed from the list', updated_at = now()
    where y.tenant_id = a.tenant_id and y.coordinator_id = c.id and y.scope_kind = p_kind and y.branch_id is null and y.revoked_at is null
      and not coalesce(y.department_id, y.employee_id) = any (v_keep)
      and coalesce((select d.branch_id is null or org_branch_visible(a.tenant_id, a.id, d.branch_id) from departments d where d.id = y.department_id),
        (select org_branch_visible(a.tenant_id, a.id, u.branch_id) from user_profiles u where u.id = y.employee_id))
    returning coalesce(y.department_id, y.employee_id) id)
  select v_changed || coalesce(array_agg(id), '{}') into v_changed from gone;

  if cardinality(v_changed) > 0 then
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (a.tenant_id, a.id, case when p_kind = 'recurring' then 'pc_recurring_rules_saved' else 'pc_delegation_rules_saved' end, 'process_coordinators', c.id,
      jsonb_build_object('coordinator', c.employee_name, 'kind', p_kind, 'rules', v_old),
      jsonb_build_object('coordinator', c.employee_name, 'kind', p_kind, 'rules', pc_task_rules_json(c.id, p_kind)));
    v_queued := pc_enqueue_task_rule(a.tenant_id, p_kind, v_changed, 'responsibility_changed');
    perform pc_process_sync_queue(200);
    perform pc_notify(a.tenant_id, array[c.id], 'Your Process Coordinator responsibilities changed', 'Open Home to see the work you now follow up.',
      '/', c.id, 'pc:responsibility:' || c.id || ':' || floor(extract(epoch from clock_timestamp()))::bigint, a.id);
    perform emit_tenant_realtime_event(a.tenant_id, 'organization');
    perform emit_tenant_realtime_event(a.tenant_id, 'tasks');
  end if;
  return jsonb_build_object('changed', cardinality(v_changed), 'queued', v_queued);
end $$;

-- What each department and person has open, beside their name; recurring departments count towards a coordinator's employees.
select pg_temp.patch_0653('public.pc_get_management_v1()', $o$(select * from pc_active_open_rows(a.tenant_id))$o$,
  $n$(select * from pc_active_open_rows(a.tenant_id)),
  task_rows as materialized (select t.id,t.created_by,u.id doer_id,u.department_id,pc_task_work(t.task_type::text,t.source,t.task_template_id) work
    from task_instances t join task_assignees x on x.task_instance_id=t.id and x.is_active and (x.role_at_task='doer' or x.role_at_task is null)
    join user_profiles u on u.id=x.user_profile_id where t.tenant_id=a.tenant_id and t.deleted_at is null and t.status::text not in ('completed','rejected'))$n$);
select pg_temp.patch_0653('public.pc_get_management_v1()', $o$'name',d.name,'branch_id',d.branch_id,'branch_name',b.name,$o$,
  $n$'name',d.name,'branch_id',d.branch_id,'branch_name',b.name,
        'open_recurring',(select count(distinct w.id) from task_rows w where w.work='recurring' and w.department_id=d.id),$n$);
select pg_temp.patch_0653('public.pc_get_management_v1()', $o$'department_id',e.department_id,'branch_id',e.branch_id) order by e.employee_name)$o$,
  $n$'department_id',e.department_id,'branch_id',e.branch_id,
        'given',(select count(distinct w.id) from task_rows w where w.work='one_time' and w.created_by=e.id),
        'received',(select count(distinct w.id) from task_rows w where w.work='one_time' and w.doer_id=e.id)) order by e.employee_name)$n$);
select pg_temp.patch_0653('public.pc_get_management_v1()', $o$(x.scope_kind='department' and x.department_id=e.department_id$o$,
  $n$(x.scope_kind in ('department','recurring') and x.department_id=e.department_id$n$);

revoke all on function pc_task_work(text, text, uuid), pc_resolve_supervisors(uuid, uuid, uuid, timestamptz, text, uuid),
  pc_enqueue_task_rule(uuid, text, uuid[], text), pc_task_rules_json(uuid, text) from public, anon, authenticated, service_role;
revoke all on function pc_preview_supervisors_v1(uuid[], boolean), pc_save_task_rules_v1(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function pc_preview_supervisors_v1(uuid[], boolean), pc_save_task_rules_v1(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
