set search_path = public, extensions;

do $self_assignment$
declare
  definition text;
  amended text;
begin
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
end $self_assignment$;
