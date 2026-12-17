-- Coordinators can attest to offline completion through one audited task mutation.
-- The same task transition is used for ordinary completion, keeping review and
-- deadline accounting consistent.
create function public.write_task_completion(
  p_task public.task_instances, p_actor_id uuid, p_mode text, p_remark text
)
returns public.task_instances language plpgsql set search_path=public as $$
declare
  v_new task_instances;
  v_delay integer := greatest(0, (round(extract(epoch from (now() - task_effective_due_datetime(p_task))) / 60))::integer);
begin
  update task_instances
  set status='completed', actual_datetime=now(), completion_remark=nullif(btrim(p_remark),''),
      completed_by=p_actor_id, completion_mode=p_mode, completion_delay_minutes=v_delay,
      on_time_status=case when v_delay>0 then 'delayed' else 'on_time' end,
      verification_status=case when verification_status='not_required' then verification_status else 'pending' end,
      verified_by=case when verification_status='not_required' then verified_by else null end,
      verified_at=case when verification_status='not_required' then verified_at else null end,
      updated_by=p_actor_id, updated_at=now()
  where id=p_task.id returning * into v_new;

  update task_assignees set completed_at=now()
  where task_instance_id=p_task.id and is_active
    and (role_at_task='doer' or (role_at_task is null and
      current_setting('jewelos.pc_attesting_task',true)=p_task.id::text));
  return v_new;
end $$;

revoke all on function public.write_task_completion(public.task_instances,uuid,text,text)
  from public,anon,authenticated,service_role;

-- An empty set means the coordinator cannot attest. Validate the active links
-- against live responsibility resolution because changes are reconciled in a queue.
create function public.pc_task_attestation_doers(p_task public.task_instances, p_actor uuid)
returns uuid[] language sql stable set search_path=public as $$
  select case when bool_and(
    d.user_profile_id<>p_actor and exists (
      select 1 from work_supervisions s
      where s.task_instance_id=p_task.id and s.tenant_id=p_task.tenant_id
        and s.doer_id=d.user_profile_id and s.coordinator_id=p_actor and s.ended_at is null
        and (s.origin='manual' or exists (
          select 1 from pc_resolve_supervisors(p_task.tenant_id,d.user_profile_id,null,now()) r
          where r.coordinator_id=p_actor
        ))
    )
  ) then array_agg(d.user_profile_id order by d.user_profile_id) else '{}'::uuid[] end
  from (
    select distinct ta.user_profile_id from task_assignees ta
    where ta.task_instance_id=p_task.id and ta.is_active
      and (ta.role_at_task='doer' or ta.role_at_task is null)
  ) d
$$;

revoke all on function public.pc_task_attestation_doers(public.task_instances,uuid)
  from public,anon,authenticated,service_role;

create function public.pc_complete_task_on_behalf_v1(
  p_task_id uuid, p_expected_doer_ids uuid[], p_confirmed boolean
)
returns void language plpgsql security definer set search_path=public as $$
declare
  v_actor user_profiles;
  v_old task_instances;
  v_new task_instances;
  v_doers uuid[];
  v_prior_context text;
begin
  perform assert_module_access('checklist_tasks');
  v_actor := assert_reporting_actor();
  if p_confirmed is distinct from true then
    raise exception 'Confirm that the assignee completed the work outside the app' using errcode='22023';
  end if;

  select * into v_old from task_instances
  where id=p_task_id and tenant_id=v_actor.tenant_id and deleted_at is null for update;
  if not found or not org_task_in_filter(org_my_branch_filter(),v_old.id,v_old.branch_id,v_old.created_by) then
    raise exception 'You cannot confirm completion for this task' using errcode='42501';
  end if;

  v_doers := pc_task_attestation_doers(v_old,v_actor.id);
  if cardinality(v_doers)=0 then
    raise exception 'You must supervise every active assignee to confirm completion' using errcode='42501';
  end if;
  if v_doers is distinct from (select array_agg(d order by d) from unnest(p_expected_doer_ids) d) then
    raise exception 'The task assignment changed. Refresh Supervising and check with the current assignees.' using errcode='22023';
  end if;
  if v_old.status='completed' then return; end if;
  if v_old.status not in ('pending','in_progress','overdue') then
    raise exception 'This task cannot be completed from Supervising in its current state' using errcode='22023';
  end if;

  -- Only the attested transition bypasses the imported proof requirement and
  -- the watcher restriction if this coordinator is also In Loop.
  v_prior_context := current_setting('jewelos.pc_attesting_task',true);
  perform set_config('jewelos.pc_attesting_task',p_task_id::text,true);
  v_new := write_task_completion(v_old,v_actor.id,'on_behalf',null);
  perform set_config('jewelos.pc_attesting_task',coalesce(v_prior_context,''),true);

  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(v_actor.tenant_id,v_actor.id,'task_complete_on_behalf','tasks',p_task_id,to_jsonb(v_old),
    to_jsonb(v_new)||jsonb_build_object('completion_source','coordinator_attestation','confirmed_doer_ids',v_doers));
end $$;

revoke all on function public.pc_complete_task_on_behalf_v1(uuid,uuid[],boolean) from public,anon,authenticated,service_role;
grant execute on function public.pc_complete_task_on_behalf_v1(uuid,uuid[],boolean) to authenticated;

do $upgrade$
declare
  definition text;
  anchor text;
  replacement text;
begin
  definition := pg_get_functiondef('public.update_task_with_audit(uuid,text,uuid,boolean,text)'::regprocedure);
  anchor := $pattern$    v_due := task_effective_due_datetime\(v_old\);.*?where task_instance_id = p_task_id and role_at_task = 'doer' and is_active;$pattern$;
  if (select count(*) from regexp_matches(definition,anchor,'g'))<>1 then
    raise exception 'Expected one existing task completion transition';
  end if;
  definition := regexp_replace(definition,anchor,
    '    v_new := write_task_completion(v_old,v_actor.id,case when v_own then ''own'' else ''on_behalf'' end,p_remark);');
  execute regexp_replace(definition,$pattern$  v_due timestamptz;\s+v_delay integer;\s*$pattern$,E'\n');

  definition := pg_get_functiondef('public.guard_task_lifecycle_and_import_proof()'::regprocedure);
  anchor := 'and not exists(';
  -- Anchor specifically to the completion guard, not the import detection.
  anchor := 'and (tg_op=''INSERT'' or old.status<>''completed'') '||anchor;
  if position(anchor in definition)=0 then raise exception 'Imported proof guard missing'; end if;
  replacement := 'and (tg_op=''INSERT'' or old.status<>''completed'')
    and not (tg_op=''UPDATE'' and coalesce(current_setting(''jewelos.pc_attesting_task'',true),'''')=new.id::text
      and new.completion_mode=''on_behalf'' and new.completed_by=(current_profile()).id) and not exists(';
  execute replace(definition,anchor,replacement);

  definition := pg_get_functiondef('public.reject_watcher_task_mutation()'::regprocedure);
  anchor := '  if v_actor_id is not null';
  if position(anchor in definition)=0 then raise exception 'In Loop mutation guard missing'; end if;
  replacement := $watcher$  if tg_op='UPDATE' and current_setting('jewelos.pc_attesting_task',true)=v_task_id::text then
    if tg_table_name='task_instances' and to_jsonb(new)->>'status'='completed'
      and to_jsonb(new)->>'completion_mode'='on_behalf' and to_jsonb(new)->>'completed_by'=v_actor_id::text
      and to_jsonb(old)-array['status','actual_datetime','completion_remark','completed_by','completion_mode','completion_delay_minutes','on_time_status','verification_status','verified_by','verified_at','updated_by','updated_at']
        =to_jsonb(new)-array['status','actual_datetime','completion_remark','completed_by','completion_mode','completion_delay_minutes','on_time_status','verification_status','verified_by','verified_at','updated_by','updated_at']
      then return new; end if;
    if tg_table_name='task_assignees' and to_jsonb(new)->>'completed_at' is not null
      and to_jsonb(old)-'completed_at'=to_jsonb(new)-'completed_at'
      then return new; end if;
  end if;
$watcher$;
  execute replace(definition,anchor,replacement||anchor);

  definition := pg_get_functiondef('public.get_supervised_work_v1(jsonb,integer,integer)'::regprocedure);
  anchor := '''details'',jsonb_build_object(';
  if position(anchor in definition)=0 then raise exception 'Supervising task details missing'; end if;
  replacement := $page$'canCompleteOnBehalf',case
          when v_coord=a.id and t.status in ('pending','in_progress','overdue')
            and org_task_in_filter(org_my_branch_filter(),t.id,t.branch_id,t.created_by)
          then pc_task_attestation_doers(t,a.id) = array(select unnest(n.doer_ids) order by 1)
          else false end,
        $page$;
  execute replace(definition,anchor,replacement||anchor);
end $upgrade$;
