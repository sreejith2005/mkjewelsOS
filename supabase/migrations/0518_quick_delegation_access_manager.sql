-- 0518: choose who has Quick delegation from the Dashboard (owner, 2026-12-08).
--
-- tasks.quick_delegation (0517) is granted only by a user override. The
-- general access writer (save_user_access_with_audit) refuses changes to your
-- own access, so a Super Admin could not turn Quick delegation on for
-- themselves. These two narrow RPCs manage only that one key:
--   get_quick_delegation_access()  everyone active in the company, with on/off
--   save_quick_delegation_access() turn it on or off for one person, audited
-- Both need permissions.manage (Super Admin by default). Turning it on for
-- yourself is allowed: it widens nothing beyond what a permission manager can
-- already grant to anyone else, and turning it off only hides a convenience.
set search_path = public, extensions;

create function public.get_quick_delegation_access()
returns table(
  user_profile_id uuid,
  employee_name text,
  employee_code text,
  user_role text,
  branch_name text,
  department_name text,
  designation text,
  enabled boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() or not has_permission('permissions.manage') then
    raise exception 'Permission management denied' using errcode = '42501';
  end if;
  return query
  select u.id,
    coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.employee_name)::text,
    u.employee_code::text, u.user_role::text, b.name::text, d.name::text, des.label::text,
    exists (select 1 from user_permission_overrides o
             where o.user_profile_id = u.id and o.permission_key = 'tasks.quick_delegation' and o.effect = 'grant')
  from user_profiles u
  left join branches b on b.id = u.branch_id
  left join departments d on d.id = u.department_id
  left join dropdown_masters des on des.id = u.designation_id and des.master_type = 'designation'
  where u.tenant_id = actor.tenant_id
    and u.account_status = 'active' and u.working_status = 'active'
  order by 8 desc, 2;
end;
$$;

create function public.save_quick_delegation_access(p_profile_id uuid, p_enabled boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles;
  was_enabled boolean;
begin
  if actor.id is null or not current_profile_is_active() or not has_permission('permissions.manage') then
    raise exception 'Permission management denied' using errcode = '42501';
  end if;
  if p_profile_id is null or p_enabled is null then
    raise exception 'A person and on or off are required' using errcode = '22023';
  end if;
  select * into target from user_profiles where id = p_profile_id for update;
  if target.id is null or target.tenant_id <> actor.tenant_id then
    raise exception 'Profile not found or not accessible' using errcode = '42501';
  end if;
  if p_enabled and (target.account_status <> 'active' or target.working_status <> 'active') then
    raise exception 'Quick delegation can only be given to an active person' using errcode = '22023';
  end if;

  select exists (select 1 from user_permission_overrides
                  where user_profile_id = target.id and permission_key = 'tasks.quick_delegation' and effect = 'grant')
    into was_enabled;
  if was_enabled = p_enabled then return; end if;

  if p_enabled then
    insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect, updated_by)
    values (target.id, target.tenant_id, 'tasks.quick_delegation', 'grant', actor.id)
    on conflict (user_profile_id, permission_key) do update
      set effect = 'grant', updated_by = excluded.updated_by, updated_at = now();
  else
    delete from user_permission_overrides where user_profile_id = target.id and permission_key = 'tasks.quick_delegation';
  end if;

  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'quick_delegation_access_saved', 'permission_management', target.id,
    jsonb_build_object('employee_name', target.employee_name, 'tasks.quick_delegation', case when was_enabled then 'grant' else 'inherit' end),
    jsonb_build_object('employee_name', target.employee_name, 'tasks.quick_delegation', case when p_enabled then 'grant' else 'inherit' end));
end;
$$;

revoke all on function public.get_quick_delegation_access(), public.save_quick_delegation_access(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.get_quick_delegation_access(), public.save_quick_delegation_access(uuid, boolean) to authenticated;
