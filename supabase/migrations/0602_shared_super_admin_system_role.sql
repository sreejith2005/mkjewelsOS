-- Keep the assigned Super Admin role in user_profiles. An explicit promotion
-- from Permission management uses the same audited write as Users.
do $migration$
declare
  body text;
  anchor text;
begin
  body := pg_get_functiondef('public.update_user_profile_with_audit(uuid,jsonb)'::regprocedure);
  anchor := '  if v_actor.user_role<>''super_admin'' and v_role<>v_old.user_role then';
  if strpos(body, anchor) = 0 then raise exception 'User editor role contract changed'; end if;
  body := replace(body, anchor, $guard$
  if p_changes ? 'user_role' and (v_role = 'super_admin' or v_old.user_role = 'super_admin')
     and (v_role is distinct from v_old.user_role or exists (
       select 1 from user_access_profiles where user_profile_id = v_old.id
     )) then
    select * into v_actor from user_profiles where id = v_actor.id for no key update;
    if v_actor.user_role <> 'super_admin' or current_role_level() <> 'super_admin'
       or v_actor.account_status <> 'active' or v_actor.is_login_enabled is not true
       or v_actor.working_status in ('inactive','resigned') or v_actor.removed_at is not null
       or v_old.id = v_actor.id then
      raise exception 'Another active Super Admin must change this System role' using errcode = '42501';
    end if;
  end if;
$guard$ || anchor);
  anchor := 'is_login_enabled=(v_account=''active'' and v_status<>''resigned'')';
  if strpos(body, anchor) = 0 then raise exception 'User editor login contract changed'; end if;
  body := replace(body, anchor, $login$is_login_enabled=case
      when p_changes ?| array['account_status','working_status'] then (v_account='active' and v_status<>'resigned')
      else is_login_enabled end$login$);

  anchor := '  return v_new;';
  if strpos(body, anchor) = 0 then raise exception 'User editor result contract changed'; end if;
  body := replace(body, anchor, $audit$
  if p_changes ? 'user_role' and (v_new.user_role = 'super_admin' or v_old.user_role = 'super_admin') then
    with cleared as (
      delete from user_access_profiles where user_profile_id = v_new.id returning dashboard_authority
    )
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    select v_new.tenant_id, v_actor.id, 'user_access_saved', 'permission_management', v_new.id,
      jsonb_build_object('dashboard_authority', dashboard_authority),
      jsonb_build_object('dashboard_authority', 'inherit', 'reason', 'system_role')
    from cleared;
  end if;
$audit$ || anchor);
  execute body;

  body := pg_get_functiondef('public.save_user_access_with_audit(uuid,jsonb,text)'::regprocedure);
  anchor := 'not in (''staff'', ''manager'', ''admin'', ''super_admin'')';
  if strpos(body, anchor) = 0 then raise exception 'Access writer input contract changed'; end if;
  body := replace(body, anchor, 'not in (''staff'', ''manager'', ''admin'', ''super_admin'', ''system_super_admin'', ''unchanged'')');
  anchor := '  v_new_authority := p_dashboard_authority::user_role;';
  if strpos(body, anchor) = 0 then raise exception 'Access writer authority contract changed'; end if;
  body := replace(body, anchor, $authority$
  if p_dashboard_authority = 'system_super_admin' then
    if t.removed_at is not null then
      raise exception 'Profile not found or not accessible' using errcode = '42501';
    end if;
    t := update_user_profile_with_audit(t.id, '{"user_role":"super_admin"}'::jsonb);
    -- The role writer also clears and audits the previous authority.
    v_old_authority := null;
    v_new_authority := null;
  elsif p_dashboard_authority = 'unchanged'
     or (p_dashboard_authority = 'super_admin' and v_old_authority = 'super_admin') then
    v_new_authority := v_old_authority;
  elsif p_dashboard_authority = 'super_admin'
     or (t.user_role = 'super_admin' and p_dashboard_authority is not null) then
    raise exception 'Super Admin access must be assigned through the System role' using errcode = '22023';
  else
    v_new_authority := p_dashboard_authority::user_role;
  end if;
$authority$);
  anchor := '  if v_new_authority is null then';
  if strpos(body, anchor) = 0 then raise exception 'Access writer persistence contract changed'; end if;
  body := replace(body, anchor, '  if v_new_authority is not distinct from v_old_authority then
    null;
  elsif v_new_authority is null then');
  execute body;

  body := pg_get_functiondef('public.save_user_section_access_with_audit(uuid,jsonb)'::regprocedure);
  anchor := '  select dashboard_authority::text into v_authority from user_access_profiles where user_profile_id=t.id;';
  if strpos(body, anchor) = 0 then raise exception 'Section access writer contract changed'; end if;
  body := replace(body, anchor, '  v_authority := ''unchanged'';');
  execute body;
end;
$migration$;
