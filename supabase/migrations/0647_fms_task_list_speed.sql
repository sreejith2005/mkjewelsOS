-- 0647: Tasks > FMS answers within the time limit again (production 2026-12-26).
--
-- After 417 orders were uploaded, the FMS list ran past the 8 second limit: fms_workspace_rows asked
-- can_read_fms_work_context() for every step, and that works out the person's profile and two permissions from the start
-- each time. The permissions are now read once per request. Who may see a step is exactly as before: the condition below is
-- the one in can_read_fms_work_context (the person's own step, one they handed over, all work in their scope, or their
-- branch's work). A change to one must be made in both; 0647's pgTAP test compares them for each kind of person.
set search_path = public, extensions;

do $patch$
declare v text := replace(pg_get_functiondef('public.fms_workspace_rows(jsonb)'::regprocedure), E'\r', ''); p record;
begin
  for p in select * from (values
    ($o$module_accessible('fms_builder',false) workspace_fms_enabled from current_profile() profile)$o$,
     $n$module_accessible('fms_builder',false) workspace_fms_enabled,
   has_permission('tasks.view_all') workspace_view_all,has_permission('tasks.manage_team') workspace_team from current_profile() profile)$n$),
    ($o$(d.step_type<>'approval' or not has_permission('tasks.manage_team'))$o$, $n$(d.step_type<>'approval' or not a.workspace_team)$n$),
    ($o$and can_read_fms_work_context(w.id) and (w.status <> 'completed'$o$,
     $n$and (a.id=any(w.assigned_to) or a.workspace_team and i.branch_id=a.branch_id
     or a.workspace_view_all and org_fms_instance_in_my_scope(i.id,i.branch_id,i.started_by) or fms_handed_over_by_me(w.id)) and (w.status <> 'completed'$n$)
  ) x(old_text, new_text) loop
    if (length(v) - length(replace(v, p.old_text, ''))) <> length(p.old_text) then raise exception '0647: fms_workspace_rows changed at %', left(p.old_text, 60); end if;
    v := replace(v, p.old_text, p.new_text);
  end loop;
  execute v;
end $patch$;

notify pgrst, 'reload schema';
