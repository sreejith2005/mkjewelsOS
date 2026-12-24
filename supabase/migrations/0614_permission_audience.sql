-- 0614: Who has access, and "everyone except" (owner request 2026-12-24).
--
-- Permission management could set a permission for a role, department, designation or person, but not show who ends
-- up with it. These functions read and change one permission across everyone at once, on top of the existing rules:
--
-- * permission_access_overview(): for every permission, how many people have it now.
-- * permission_audience(key): the rules set for that permission (each role's default, every department, designation
--   and person with a setting) and every person with the result from permission_effective_for(), the one resolver.
--   The order stays as it is (owner decision 2026-12-24): the person's own setting, then designation, department, role.
-- * save_permission_audience_with_audit(key, ...): applies the changed rules in one transaction through the existing
--   audited savers (save_role_permissions_with_audit, save_department_permissions_with_audit,
--   save_designation_permissions_with_audit, save_user_access_with_audit), so every safeguard they have still applies:
--   Super Admin only, nobody changes their own access, person-only permissions, CRM departments together. It refuses a
--   save made from rules that have changed since they were read (PT409) and adds one summary row to audit_logs.
--
-- "Everyone except" and "Only these" are not new data: everyone except = every role allowed plus "not allowed" for the
-- chosen departments, designations or people; only these = no role allowed plus "allowed" for the chosen ones.

-- People counted: everyone in the company who has not left, as on the Users page.
create or replace function public.permission_people(p_tenant uuid)
returns table(id uuid)
language sql
stable security definer
set search_path to 'public'
as $$
  select p.id from user_profiles p
   where p.tenant_id = p_tenant and p.removed_at is null
     and p.account_status <> 'left' and coalesce(p.working_status::text, '') <> 'resigned';
$$;

-- What a permission's rules are now, as one text; a save made from another version is refused.
create or replace function public.permission_audience_revision(p_tenant uuid, p_key text)
returns text
language sql
stable security definer
set search_path to 'public'
as $$
  select md5(concat_ws('|',
    (select string_agg(user_role::text || '=' || is_allowed::text, ',' order by user_role) from role_permissions where tenant_id = p_tenant and permission_key = p_key),
    (select string_agg(department_id::text || '=' || effect, ',' order by department_id) from department_permission_overrides where tenant_id = p_tenant and permission_key = p_key),
    (select string_agg(designation_id::text || '=' || effect, ',' order by designation_id) from designation_permission_overrides where tenant_id = p_tenant and permission_key = p_key),
    (select string_agg(user_profile_id::text || '=' || effect, ',' order by user_profile_id) from user_permission_overrides where tenant_id = p_tenant and permission_key = p_key)
  ));
$$;

create or replace function public.permission_access_overview()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare a user_profiles; v_people uuid[];
begin
  a := assert_reporting_actor();
  if not has_permission('permissions.manage') then raise exception 'Permission management denied' using errcode = '42501'; end if;
  perform assert_module_access('settings');
  select array_agg(x.id) into v_people from permission_people(a.tenant_id) x;
  return jsonb_build_object('people', coalesce(cardinality(v_people), 0), 'permissions', coalesce((
    select jsonb_agg(jsonb_build_object('key', c.key, 'allowed',
      (select count(*) from unnest(coalesce(v_people, '{}')) u(id) where permission_effective_for(u.id, c.key))) order by c.sort_order)
      from permission_catalog c), '[]'::jsonb));
end $function$;

create or replace function public.permission_audience(p_key text)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare a user_profiles; c permission_catalog;
begin
  a := assert_reporting_actor();
  if not has_permission('permissions.manage') then raise exception 'Permission management denied' using errcode = '42501'; end if;
  perform assert_module_access('settings');
  select * into c from permission_catalog where key = p_key;
  if c.key is null then raise exception 'Unknown permission' using errcode = '22023'; end if;
  return jsonb_build_object(
    'key', c.key,
    'revision', permission_audience_revision(a.tenant_id, c.key),
    -- A section switched off in Developer Mode stays closed to everyone but Super Admins, whatever is set here.
    'section_enabled', case when c.page_id is null then null else module_enabled(c.page_id) end,
    'scope_enforced', org_scope_enforced(a.tenant_id),
    'roles', (select jsonb_agg(jsonb_build_object('role', r.role, 'configured', rp.is_allowed) order by r.ord)
      from unnest(enum_range(null::user_role)) with ordinality r(role, ord)
      left join role_permissions rp on rp.tenant_id = a.tenant_id and rp.user_role = r.role and rp.permission_key = c.key
      where r.role <> 'super_admin'),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'is_crm', d.is_crm, 'effect', o.effect,
        'members', (select count(*) from permission_people(a.tenant_id) x join user_profiles p on p.id = x.id where p.department_id = d.id)) order by d.name)
      from departments d left join department_permission_overrides o on o.tenant_id = a.tenant_id and o.department_id = d.id and o.permission_key = c.key
      where d.tenant_id = a.tenant_id and d.is_active), '[]'::jsonb),
    'designations', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.label, 'effect', o.effect,
        'members', (select count(*) from permission_people(a.tenant_id) x join user_profiles p on p.id = x.id where p.designation_id = m.id)) order by m.label)
      from dropdown_masters m left join designation_permission_overrides o on o.tenant_id = a.tenant_id and o.designation_id = m.id and o.permission_key = c.key
      where (m.tenant_id = a.tenant_id or m.tenant_id is null) and m.is_active and m.master_type = 'designation'), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.employee_name, 'code', p.employee_code, 'role', p.user_role, 'authority', ua.dashboard_authority,
        'branch_id', p.branch_id,
        'department_id', case when dep.is_active then p.department_id end,
        'designation_id', case when des.is_active then p.designation_id end,
        'effect', uo.effect,
        'scope_authorities', to_jsonb(org_scope_authorities(p.id)),
        'allowed', permission_effective_for(p.id, c.key)) order by p.employee_name)
      from permission_people(a.tenant_id) x join user_profiles p on p.id = x.id
      left join user_access_profiles ua on ua.user_profile_id = p.id
      left join departments dep on dep.id = p.department_id and dep.tenant_id = p.tenant_id
      left join dropdown_masters des on des.id = p.designation_id
      left join user_permission_overrides uo on uo.user_profile_id = p.id and uo.permission_key = c.key), '[]'::jsonb)
  );
end $function$;

create or replace function public.save_permission_audience_with_audit(
  p_key text, p_roles jsonb, p_departments jsonb, p_designations jsonb, p_people jsonb, p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare a user_profiles; c permission_catalog; r record; v_before integer; v_after integer;
begin
  a := assert_reporting_actor();
  if not has_permission('permissions.manage') then raise exception 'Permission management denied' using errcode = '42501'; end if;
  perform assert_module_access('settings');
  select * into c from permission_catalog where key = p_key;
  if c.key is null then raise exception 'Unknown permission' using errcode = '22023'; end if;
  if c.kind not in ('module', 'action') then raise exception 'This permission follows Super Admin or dashboard authority' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_roles, '{}')) <> 'object' or jsonb_typeof(coalesce(p_departments, '{}')) <> 'object'
     or jsonb_typeof(coalesce(p_designations, '{}')) <> 'object' or jsonb_typeof(coalesce(p_people, '{}')) <> 'object' then
    raise exception 'Changes must be objects' using errcode = '22023';
  end if;
  -- One save at a time per company and permission, against the rules that were read.
  perform pg_advisory_xact_lock(hashtextextended('permission-audience:' || a.tenant_id::text || ':' || c.key, 0));
  if p_expected_revision is distinct from permission_audience_revision(a.tenant_id, c.key) then
    raise exception 'Someone changed this permission; reload and try again' using errcode = 'PT409';
  end if;
  select count(*) into v_before from permission_people(a.tenant_id) x where permission_effective_for(x.id, c.key);

  for r in select key, value from jsonb_each(coalesce(p_roles, '{}')) loop
    perform save_role_permissions_with_audit(r.key::user_role, jsonb_build_object(c.key, r.value));
  end loop;
  for r in select key, value from jsonb_each(coalesce(p_departments, '{}')) loop
    perform save_department_permissions_with_audit(r.key::uuid, jsonb_build_object(c.key, r.value));
  end loop;
  for r in select key, value from jsonb_each(coalesce(p_designations, '{}')) loop
    perform save_designation_permissions_with_audit(r.key::uuid, jsonb_build_object(c.key, r.value));
  end loop;
  for r in select key, value from jsonb_each(coalesce(p_people, '{}')) loop
    perform save_user_access_with_audit(r.key::uuid, jsonb_build_object(c.key, r.value), 'unchanged');
  end loop;

  select count(*) into v_after from permission_people(a.tenant_id) x where permission_effective_for(x.id, c.key);
  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'permission_audience_saved', 'permission_management', null,
    jsonb_build_object('permission', c.key, 'people_with_access', v_before),
    jsonb_build_object('permission', c.key, 'people_with_access', v_after, 'roles', coalesce(p_roles, '{}'),
      'departments', coalesce(p_departments, '{}'), 'designations', coalesce(p_designations, '{}'), 'people', coalesce(p_people, '{}')));
  return permission_audience(c.key);
end $function$;

revoke all on function public.permission_people(uuid) from public, anon, authenticated;
revoke all on function public.permission_audience_revision(uuid, text) from public, anon, authenticated;
revoke all on function public.permission_access_overview() from public, anon;
revoke all on function public.permission_audience(text) from public, anon;
revoke all on function public.save_permission_audience_with_audit(text, jsonb, jsonb, jsonb, jsonb, text) from public, anon;
grant execute on function public.permission_access_overview() to authenticated;
grant execute on function public.permission_audience(text) to authenticated;
grant execute on function public.save_permission_audience_with_audit(text, jsonb, jsonb, jsonb, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
