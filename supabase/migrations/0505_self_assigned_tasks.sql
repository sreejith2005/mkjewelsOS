set search_path = public, extensions
;
do $self_assignment$
declare
  definition text;
  amended text;
  writer_applied boolean;
  trigger_applied boolean;
  workspace_applied boolean;
begin
  -- Production received this same Tasks change under 0504, a number also
  -- used on main by the customer timeline. Fresh databases still need the fix.
  writer_applied := strpos(pg_get_functiondef('public.create_manual_task_with_mode_with_audit(jsonb,uuid[],uuid[],jsonb)'::regprocedure),
    'coalesce(prior_self_assignment, ''''), true);') > 0;
  trigger_applied := strpos(pg_get_functiondef('public.apply_task_assignment_coverage()'::regprocedure),
    'current_setting(''jewelos.manual_self_assignment'', true) = v_actor::text') > 0;
  definition := pg_get_functiondef('public.task_workspace_page(jsonb,integer,integer)'::regprocedure);
  workspace_applied := strpos(definition, '(assigned and created_by = a.id)) mine') > 0
    and strpos(definition, 'and created_by is distinct from a.id end delegated') > 0;
  if writer_applied and trigger_applied and workspace_applied then return; end if;
  if writer_applied or trigger_applied or workspace_applied then
    raise exception 'Self-assignment migration found a partially applied Tasks change';
  end if;

  -- The legacy writer is also used by imports. Set the exception only while
  -- the manual assignment RPC is saving its explicitly selected doers.
  definition := pg_get_functiondef('public.create_manual_task_with_mode_with_audit(jsonb,uuid[],uuid[],jsonb)'::regprocedure);
  amended := replace(definition, 'v_legacy_payload jsonb; v_watcher uuid;',
    'v_legacy_payload jsonb; v_watcher uuid; prior_self_assignment text := current_setting(''jewelos.manual_self_assignment'', true);');
  if amended = definition then raise exception 'Manual self-assignment context upgrade did not match'; end if;
  definition := amended;
  amended := replace(definition,
    $old$v_task_id:=create_delegation_task_with_audit(v_legacy_payload,p_doer_ids,'{}'::uuid[],case when v_mode='checklist' then p_checklist else '[]'::jsonb end);$old$,
    $patch$perform set_config('jewelos.manual_self_assignment', v_actor.id::text, true);
  v_task_id:=create_delegation_task_with_audit(v_legacy_payload,p_doer_ids,'{}'::uuid[],case when v_mode='checklist' then p_checklist else '[]'::jsonb end);
  perform set_config('jewelos.manual_self_assignment', coalesce(prior_self_assignment, ''), true);$patch$);
  if amended = definition then raise exception 'Manual self-assignment save upgrade did not match'; end if;
  execute amended;

  definition := pg_get_functiondef('public.apply_task_assignment_coverage()'::regprocedure);
  amended := replace(definition, 'select * into v_resolution from resolve_task_coverage(new.user_profile_id,v_date);',
    $patch$-- A signed-in author explicitly taking their own one-time work keeps it.
  -- Assignments for colleagues and generated work still use availability.
  if v_actor = new.user_profile_id and v_task.created_by = v_actor
    and current_setting('jewelos.manual_self_assignment', true) = v_actor::text then
    return new;
  end if;
  select * into v_resolution from resolve_task_coverage(new.user_profile_id,v_date);$patch$);
  if amended = definition then raise exception 'Self-assignment coverage upgrade did not match'; end if;
  execute amended;

  definition := pg_get_functiondef('public.task_workspace_page(jsonb,integer,integer)'::regprocedure);
  amended := replace(definition, '(admin_view or task_template_id is not null) mine',
    '(admin_view or task_template_id is not null or (assigned and created_by = a.id)) mine');
  if amended = definition then raise exception 'My Tasks membership upgrade did not match'; end if;
  definition := amended;
  amended := replace(definition, 'else assigned and task_template_id is null and task_type<>''fms'' end delegated',
    'else assigned and task_template_id is null and task_type<>''fms'' and created_by is distinct from a.id end delegated');
  if amended = definition then raise exception 'Delegated membership upgrade did not match'; end if;
  execute amended;
end $self_assignment$
;
