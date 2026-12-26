-- 0641: The Process Coordinator of each FMS workflow, and a coordinator's own FMS steps on Home (owner 2026-12-26).
--
-- 1. A workflow has its own Process Coordinators, chosen in Users > Process Coordinators (tick workflows per coordinator) or
--    from the workflow in FMS (tick coordinators per workflow). Both save the same rows (pc_responsibilities, 'workflow').
--    The named coordinators follow up every step of that workflow INSTEAD of the doer's department coordinator, so the work
--    is not in two lists. When none of them can (away with nobody covering, or the step is their own work), the department
--    rule applies as before. No workflow rule existed on production before this migration.
-- 2. A coordinator also does FMS steps. Their own open steps were in Today only once due, so work due next week was nowhere
--    on Home. Own open FMS steps are now always in Today, first in the FMS card, and counted as "Your own".
-- 3. The FMS list names every workflow the coordinator has open work in or is the coordinator of, on every tab.
-- 4. FMS rows start with the run's own name (an uploaded order's ID), so many orders at one step can be told apart.
-- 5. Home's list of a person's FMS steps left in steps their run had moved past or that belong to a finished run.
--
-- Nothing here changes who may complete work or the task count rule (0618).
set search_path = public, extensions;

create function pg_temp.patch_0641(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0641: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Who supervises: the workflow's coordinators first
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0641('public.pc_resolve_supervisors(uuid,uuid,uuid,timestamptz)',
  $o$v_employee_level boolean;$o$, $n$v_employee_level boolean; v_flow_level boolean; v_flow_done boolean;$n$);
select pg_temp.patch_0641('public.pc_resolve_supervisors(uuid,uuid,uuid,timestamptz)',
  $o$  for r in
    select x.id,$o$,
  $n$  v_flow_level:=p_flow is not null and exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='workflow' and x.flow_family_id=p_flow and x.responsibility<>'backup' and x.coordinator_id<>p_doer
    and (x.branch_id is null or x.branch_id=d.branch_id) and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  for r in
    select x.id,$n$);
select pg_temp.patch_0641('public.pc_resolve_supervisors(uuid,uuid,uuid,timestamptz)',
  $o$order by (x.responsibility='backup')$o$, $n$order by (v_flow_level and x.scope_kind<>'workflow'),(x.responsibility='backup')$n$);
select pg_temp.patch_0641('public.pc_resolve_supervisors(uuid,uuid,uuid,timestamptz)',
  $o$  loop
    if r.responsibility='backup' then$o$,
  $n$  loop
    -- The workflow's own coordinators (or their cover) follow it up: the department rule is only for when none can.
    if v_flow_level and r.scope_kind<>'workflow' then
      v_flow_done:=coalesce(v_flow_done,v_found);
      if v_flow_done then continue; end if;
    end if;
    if r.responsibility='backup' then$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. Saving workflow coordinators, from either side
-- ---------------------------------------------------------------------------------------------
-- One list entry each: {p_key: uuid, responsibility, backup_rank}.
create function pc_workflow_items(p_items jsonb, p_key text)
returns table(id uuid, responsibility text, backup_rank smallint) language plpgsql immutable set search_path = public as $$
declare item jsonb; v_seen uuid[] := '{}';
begin
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 200 then
    raise exception 'The list is invalid' using errcode = '22023'; end if;
  for item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    begin
      id := (item->>p_key)::uuid; responsibility := coalesce(nullif(item->>'responsibility', ''), 'primary'); backup_rank := nullif(item->>'backup_rank', '')::smallint;
    exception when others then raise exception 'The list is invalid' using errcode = '22023'; end;
    if id is null or id = any (v_seen) or responsibility not in ('primary', 'shared', 'backup') then
      raise exception 'The list is invalid' using errcode = '22023'; end if;
    backup_rank := case when responsibility = 'backup' then coalesce(backup_rank, 1) end;
    if backup_rank not between 1 and 9 then raise exception 'Backup order is 1 to 9' using errcode = '22023'; end if;
    v_seen := v_seen || id;
    return next;
  end loop;
end $$;

-- Sets (or with a null responsibility ends) one coordinator on one workflow, for every branch. True when it changed.
create function pc_set_workflow_rule(a user_profiles, p_coordinator uuid, p_flow uuid, p_responsibility text, p_rank smallint)
returns boolean language plpgsql security definer set search_path = public as $$
declare r pc_responsibilities; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into r from pc_responsibilities x where x.tenant_id = a.tenant_id and x.coordinator_id = p_coordinator and x.scope_kind = 'workflow'
    and x.flow_family_id = p_flow and x.branch_id is null and x.revoked_at is null for update;
  if p_responsibility is null and r.id is null then return false; end if;
  if r.id is not null and r.responsibility = p_responsibility and r.backup_rank is not distinct from p_rank and (r.ends_on is null or r.ends_on >= v_today) then
    return false; end if;
  if p_responsibility is not null then perform pc_assert_coordinator(a, p_coordinator);
  elsif not exists (select 1 from user_profiles u where u.id = p_coordinator and org_branch_visible(a.tenant_id, a.id, u.branch_id)) then
    raise exception 'Coordinator is not available' using errcode = '42501'; end if;
  if r.id is not null then
    update pc_responsibilities set revoked_at = now(), revoked_by = a.id, revoke_reason = case when p_responsibility is null then 'Removed from workflow list' else 'Replaced' end,
      updated_at = now() where id = r.id;
  end if;
  if p_responsibility is not null then
    insert into pc_responsibilities(tenant_id, coordinator_id, scope_kind, flow_family_id, responsibility, backup_rank, starts_on, created_by)
    values (a.tenant_id, p_coordinator, 'workflow', p_flow, p_responsibility, p_rank, v_today, a.id);
  end if;
  return true;
end $$;

-- Open steps of the changed workflows get their coordinators again: some now, the rest by the minute job.
create function pc_after_workflow_change(a user_profiles, p_flows uuid[], p_coordinators uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare v_queued integer; v_id uuid;
begin
  insert into pc_sync_queue(tenant_id, fms_instance_stage_id, reason)
  select fi.tenant_id, v.id, 'responsibility_changed' from fms_instances fi join fms_instance_stages v on v.fms_instance_id = fi.id
  where fi.tenant_id = a.tenant_id and fi.flow_family_id = any (p_flows) and fi.status::text not in ('cancelled', 'completed')
    and v.status::text in ('pending', 'in_progress', 'in_review', 'overdue', 'blocked') and coalesce(v.outcome, '') not in ('condition_skipped', 'workflow_closed')
  on conflict ((coalesce(task_instance_id, fms_instance_stage_id))) do nothing;
  get diagnostics v_queued = row_count;
  perform pc_process_sync_queue(200);
  foreach v_id in array p_coordinators loop
    perform pc_notify(a.tenant_id, array[v_id], 'Your Process Coordinator responsibilities changed', 'Open Home to see the workflows you now follow up.',
      '/', v_id, 'pc:responsibility:' || v_id || ':' || floor(extract(epoch from clock_timestamp()))::bigint, a.id);
  end loop;
  perform emit_tenant_realtime_event(a.tenant_id, 'organization');
  perform emit_tenant_realtime_event(a.tenant_id, 'tasks');
  return v_queued;
end $$;

create function pc_workflow_rules_json(p_tenant uuid, p_coordinator uuid, p_flow uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('coordinator', u.employee_name, 'coordinator_id', x.coordinator_id, 'flow_family_id', x.flow_family_id,
    'responsibility', x.responsibility, 'backup_rank', x.backup_rank) order by u.employee_name, x.flow_family_id), '[]'::jsonb)
  from pc_responsibilities x join user_profiles u on u.id = x.coordinator_id
  where x.tenant_id = p_tenant and x.scope_kind = 'workflow' and x.revoked_at is null and x.branch_id is null
    and (p_coordinator is null or x.coordinator_id = p_coordinator) and (p_flow is null or x.flow_family_id = p_flow)
$$;

-- Users > Process Coordinators: all the workflows of one coordinator.
create function pc_save_workflow_responsibilities_v1(p_coordinator uuid, p_assignments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a user_profiles; c user_profiles; x record; v_old jsonb; v_changed uuid[] := '{}'; v_keep uuid[] := '{}'; v_queued integer := 0;
begin
  a := pc_assert_viewer(true);
  c := pc_assert_coordinator(a, p_coordinator);
  v_old := pc_workflow_rules_json(a.tenant_id, c.id, null);
  for x in select * from pc_workflow_items(p_assignments, 'flow_family_id') loop
    if not exists (select 1 from fms_flows f where f.family_id = x.id and f.tenant_id = a.tenant_id and org_definition_visible(f.branch_id, f.owner_franchise_group_id)) then
      raise exception 'Workflow is not available' using errcode = '42501'; end if;
    v_keep := v_keep || x.id;
    if pc_set_workflow_rule(a, c.id, x.id, x.responsibility, x.backup_rank) then v_changed := v_changed || x.id; end if;
  end loop;
  for x in select r.flow_family_id id from pc_responsibilities r where r.tenant_id = a.tenant_id and r.coordinator_id = c.id and r.scope_kind = 'workflow'
      and r.branch_id is null and r.revoked_at is null and not r.flow_family_id = any (v_keep) loop
    if pc_set_workflow_rule(a, c.id, x.id, null, null) then v_changed := v_changed || x.id; end if;
  end loop;
  if cardinality(v_changed) > 0 then
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (a.tenant_id, a.id, 'pc_workflow_responsibilities_saved', 'process_coordinators', c.id,
      jsonb_build_object('coordinator', c.employee_name, 'workflows', v_old),
      jsonb_build_object('coordinator', c.employee_name, 'workflows', pc_workflow_rules_json(a.tenant_id, c.id, null)));
    v_queued := pc_after_workflow_change(a, v_changed, array[c.id]);
  end if;
  return jsonb_build_object('changed', cardinality(v_changed), 'queued', v_queued);
end $$;

-- FMS: the coordinators of one workflow. Seen by people who build workflows or see supervision, changed with supervision.manage.
create function pc_assert_workflow(p_flow_family uuid, p_manage boolean)
returns user_profiles language plpgsql stable security definer set search_path = public as $$
declare a user_profiles;
begin
  a := assert_reporting_actor();
  perform assert_module_access('fms_builder');
  if not has_permission('supervision.manage') and (p_manage or not (has_permission('supervision.view_all') or has_permission('fms.manage'))) then
    raise exception 'Process Coordinator management is not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from fms_flows f where f.family_id = p_flow_family and f.tenant_id = a.tenant_id and org_definition_visible(f.branch_id, f.owner_franchise_group_id)) then
    raise exception 'Workflow is not available' using errcode = '42501'; end if;
  return a;
end $$;

create function pc_get_flow_coordinators_v1(p_flow_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  a := pc_assert_workflow(p_flow_family, false);
  return jsonb_build_object('canManage', has_permission('supervision.manage'),
    'coordinators', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch_name', b.name,
        'available_now', pc_coordinator_available(u.id, now()), 'responsibility', r.responsibility, 'backup_rank', r.backup_rank) order by u.employee_name, u.id)
      from user_profiles u left join branches b on b.id = u.branch_id
      left join pc_responsibilities r on r.coordinator_id = u.id and r.scope_kind = 'workflow' and r.flow_family_id = p_flow_family and r.branch_id is null
        and r.revoked_at is null and (r.ends_on is null or r.ends_on >= v_today)
      where u.tenant_id = a.tenant_id and org_branch_visible(a.tenant_id, a.id, u.branch_id)
        and (r.id is not null or (pc_is_process_coordinator(u.id) and u.account_status = 'active' and u.is_login_enabled
          and u.working_status not in ('inactive', 'resigned')))), '[]'::jsonb));
end $$;

create function pc_save_flow_coordinators_v1(p_flow_family uuid, p_assignments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a user_profiles; x record; v_old jsonb; v_changed uuid[] := '{}'; v_keep uuid[] := '{}'; v_queued integer := 0; v_name text;
begin
  a := pc_assert_workflow(p_flow_family, true);
  v_old := pc_workflow_rules_json(a.tenant_id, null, p_flow_family);
  for x in select * from pc_workflow_items(p_assignments, 'coordinator_id') loop
    v_keep := v_keep || x.id;
    if pc_set_workflow_rule(a, x.id, p_flow_family, x.responsibility, x.backup_rank) then v_changed := v_changed || x.id; end if;
  end loop;
  -- Coordinators outside this person's franchises are not in their list, so they are left as they are.
  for x in select r.coordinator_id id from pc_responsibilities r join user_profiles u on u.id = r.coordinator_id
      where r.tenant_id = a.tenant_id and r.flow_family_id = p_flow_family and r.scope_kind = 'workflow' and r.branch_id is null and r.revoked_at is null
        and not r.coordinator_id = any (v_keep) and org_branch_visible(a.tenant_id, a.id, u.branch_id) loop
    if pc_set_workflow_rule(a, x.id, p_flow_family, null, null) then v_changed := v_changed || x.id; end if;
  end loop;
  if cardinality(v_changed) > 0 then
    select f.name into v_name from fms_flows f where f.family_id = p_flow_family and f.tenant_id = a.tenant_id order by (f.status = 'published') desc, f.version desc limit 1;
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (a.tenant_id, a.id, 'pc_flow_coordinators_saved', 'process_coordinators', p_flow_family,
      jsonb_build_object('workflow', v_name, 'coordinators', v_old),
      jsonb_build_object('workflow', v_name, 'coordinators', pc_workflow_rules_json(a.tenant_id, null, p_flow_family)));
    v_queued := pc_after_workflow_change(a, array[p_flow_family], v_changed);
  end if;
  return jsonb_build_object('changed', cardinality(v_changed), 'queued', v_queued);
end $$;

-- The workflows to choose from: live or being drafted, still running, or already given to someone. With their open steps.
select pg_temp.patch_0641('public.pc_get_management_v1()',
  $o$jsonb_build_object('id',x.family_id,'name',x.name) order by x.name)$o$,
  $n$jsonb_build_object('id',x.family_id,'name',x.name,'live',x.live,'open_steps',x.open_steps) order by x.name)$n$);
select pg_temp.patch_0641('public.pc_get_management_v1()',
  $o$select distinct on (f.family_id) f.family_id,f.name from fms_flows f where f.tenant_id=a.tenant_id and f.status in ('published','archived')
      order by f.family_id,(f.status='published') desc,f.version desc) x)$o$,
  $n$select distinct on (f.family_id) f.family_id,f.name,f.status='published' live,(select count(*) from fms_instances fi join fms_instance_stages v on v.fms_instance_id=fi.id
          join fms_stages st on st.id=v.fms_stage_id and st.step_type::text in ('task','approval','form')
        where fi.tenant_id=a.tenant_id and fi.flow_family_id=f.family_id and fi.status::text not in ('cancelled','completed')
          and v.status::text in ('pending','in_progress','in_review','overdue','blocked') and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')) open_steps
      from fms_flows f where f.tenant_id=a.tenant_id and org_definition_visible(f.branch_id,f.owner_franchise_group_id)
      order by f.family_id,(f.status='published') desc,f.version desc) x
      where x.live or x.open_steps>0
        or exists(select 1 from fms_flows g where g.family_id=x.family_id and g.tenant_id=a.tenant_id and g.status='draft')
        or exists(select 1 from pc_responsibilities r where r.tenant_id=a.tenant_id and r.flow_family_id=x.family_id and r.revoked_at is null))$n$);

-- ---------------------------------------------------------------------------------------------
-- 3. A coordinator's own FMS steps
-- ---------------------------------------------------------------------------------------------
-- Today: due today, late, finished today, and the coordinator's own open FMS steps whatever their date.
create function pc_in_today(p_bucket text, p_mine boolean, p_category text)
returns boolean language sql immutable as $$ select p_bucket in ('overdue', 'today', 'done') or (p_mine and p_category = 'fms') $$;

select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$s.bucket in ('overdue','today','done')$o$, $n$pc_in_today(s.bucket,s.mine,s.category)$n$);
select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$'today',count(*) filter(where bucket in ('overdue','today','done')),$o$, $n$'today',count(*) filter(where pc_in_today(bucket,mine,category)),$n$);
select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$from shaped where bucket in ('overdue','today','done'))$o$, $n$from shaped where pc_in_today(bucket,mine,category))$n$);
select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$'pending',count(*) filter(where bucket='today'),$o$, $n$'pending',count(*) filter(where bucket in ('today','upcoming','no_date')),$n$);
select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$over(partition by v.category order by$o$, $n$over(partition by v.category order by
      (v.category='fms' and v.mine and v.bucket<>'done') desc,$n$);
select pg_temp.patch_0641('public.get_pc_home_work_v1(text,integer)',
  $o$'follow',(select jsonb_build_object($o$,
  $n$'mine',(select count(*) from viewed v where v.category=c.category and v.follow='mine'),
        'follow',(select jsonb_build_object($n$);

select pg_temp.patch_0641('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$s.bucket in ('overdue','today','done')$o$, $n$pc_in_today(s.bucket,s.mine,s.category)$n$);
select pg_temp.patch_0641('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$'today',count(*) filter(where bucket in ('overdue','today','done')),$o$, $n$'today',count(*) filter(where pc_in_today(bucket,mine,category)),$n$);
-- Every workflow with open work for this person, or that they are the coordinator of; the numbers are those of the tab.
select pg_temp.patch_0641('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$      from (select v.flow_id,min(v.flow_name) name,count(*)::int total,count(*) filter(where v.bucket='overdue')::int overdue
        from viewed v where v.flow_id is not null group by v.flow_id) x)$o$,
  $n$      from (select k.flow_id,k.name,(select count(*)::int from viewed v where v.flow_id=k.flow_id) total,
          (select count(*)::int from viewed v where v.flow_id=k.flow_id and v.bucket='overdue') overdue
        from (select n.flow_id,min(n.name) name from (
            select t.flow_id,t.flow_name name from typed t where t.flow_id is not null
            union all
            select r.flow_family_id,(select f.name from fms_flows f where f.family_id=r.flow_family_id and f.tenant_id=a.tenant_id
              order by (f.status='published') desc,f.version desc limit 1)
            from pc_responsibilities r where v_category='fms' and r.tenant_id=a.tenant_id and r.coordinator_id=a.id and r.scope_kind='workflow'
              and r.revoked_at is null and r.starts_on<=v_today and (r.ends_on is null or r.ends_on>=v_today)) n
          where n.name is not null group by n.flow_id) k) x)$n$);

select pg_temp.patch_0641('public.pc_work_rows_v1(uuid,uuid,text)',
  $o$concat(ff.name,' · ',st.name),fi.reference_number$o$,
  $n$concat_ws(' · ',case when strpos(lower(fi.title),lower(ff.name))=0 then nullif(btrim(fi.title),'') end,ff.name,st.name),fi.reference_number$n$);

-- ---------------------------------------------------------------------------------------------
-- 4. Home's FMS steps: only steps that still wait
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0641('public.get_home_summary(jsonb)',
  $o$    where fis.status in ('pending','in_progress','in_review','blocked','overdue')
      and fi.tenant_id=v_actor.tenant_id$o$,
  $n$    where fis.status in ('pending','in_progress','in_review','blocked','overdue')
      and fi.status not in ('cancelled','completed') and coalesce(fis.outcome,'') not in ('condition_skipped','workflow_closed')
      and fi.tenant_id=v_actor.tenant_id$n$);

revoke all on function pc_workflow_items(jsonb,text),pc_set_workflow_rule(user_profiles,uuid,uuid,text,smallint),
  pc_after_workflow_change(user_profiles,uuid[],uuid[]),pc_workflow_rules_json(uuid,uuid,uuid),pc_assert_workflow(uuid,boolean),
  pc_in_today(text,boolean,text) from public, anon, authenticated, service_role;
revoke all on function pc_save_workflow_responsibilities_v1(uuid,jsonb),pc_get_flow_coordinators_v1(uuid),pc_save_flow_coordinators_v1(uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function pc_save_workflow_responsibilities_v1(uuid,jsonb),pc_get_flow_coordinators_v1(uuid),pc_save_flow_coordinators_v1(uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';
