-- Delegate upload schema configuration through the existing FMS builder permission.
-- Keep the existing publish check for all modes and require scoped workflow
-- management when changing data-upload settings.
do $$
declare
  definition text := replace(pg_get_functiondef('public.set_fms_flow_start_with_audit(uuid,text,jsonb)'::regprocedure), E'\r', '');
  old_guard constant text := $old$and v_actor.user_role<>'super_admin'
      and (v_flow.start_mode is distinct from p_start_mode or v_flow.start_trigger is distinct from p_start_trigger) then
    raise exception 'Only a Super Admin may change data upload settings'$old$;
  new_guard constant text := $new$and not can_manage_fms_flow(p_flow_id)
      and (v_flow.start_mode is distinct from p_start_mode or v_flow.start_trigger is distinct from p_start_trigger) then
    raise exception 'FMS workflow management access is required to change data upload settings'$new$;
begin
  if position(old_guard in definition) = 0 then
    raise exception 'FMS start settings authorization contract changed';
  end if;
  execute replace(definition, old_guard, new_guard);
end $$;
