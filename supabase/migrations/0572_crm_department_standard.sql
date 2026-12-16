-- 0572: one place for the CRM team's access: its department, and for a closer choice the designation (owner, 2026-12-16).
--
--   * A CRM employee used to be set in three places: the role CRM, the CRM department and the designation. The role is
--     no longer chosen by anyone. An employee (Staff) of the CRM department gets the stored role `crm` by itself and
--     loses it on leaving, so forms, reports and notifications that name `crm` mean the CRM department.
--   * Every store's CRM department is one team (departments.is_crm): a permission saved for one is saved for all, and a
--     new store's CRM department starts with the same.
--   * A department can set every section and action, not only sections. A designation wins over the department, the
--     department over the role; a person's own choice still wins over all (before: department over designation).
--   * What the CRM role was given or refused moves to the CRM department. Nobody outside it loses or gains access by
--     that: their access is kept as a personal setting.
-- The CRM section (clients, walk-ins) is a section like any other: `crm.view` and the CRM permissions.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0572: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 0. What everyone may do before this ------------------------------------------------------------------------------------
create temp table crm_dept_before on commit drop as
select p.id, c.key, public.permission_effective_for(p.id, c.key) as allowed
  from public.user_profiles p cross join public.permission_catalog c
 where p.removed_at is null and c.kind in ('module', 'action')
   and (p.user_role = 'crm' or p.department_id in (select department_id from public.department_permission_overrides)
        or p.designation_id in (select designation_id from public.designation_permission_overrides));

-- 1. Which departments are the CRM team ------------------------------------------------------------------------------------
alter table public.departments add column is_crm boolean not null default false;
comment on column public.departments.is_crm is 'Migration 0572: a CRM team department (its name has CRM). All of a tenant''s share one set of permissions; its Staff have the role crm. Kept when the department is renamed.';
alter table public.departments disable trigger user;
update public.departments set is_crm = true where name ilike '%crm%';
alter table public.departments enable trigger user;

-- A permission a department may set: every section and action but the two given only person by person (0181, 0517).
create function public.department_permission_allowed(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from permission_catalog where key = p_key and kind in ('module', 'action')
                    and key not in ('availability.apply_leave_exception', 'tasks.quick_delegation'));
$$;

create or replace function public.assert_department_section_override() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from departments where id=new.department_id and tenant_id=new.tenant_id) then
    raise exception 'Department not found or not accessible' using errcode='42501';
  end if;
  if not department_permission_allowed(new.permission_key) then
    raise exception 'This permission cannot be set for a department' using errcode='22023';
  end if;
  return new;
end $$;

-- 2. Person, then designation, then department, then role -------------------------------------------------------------------
create or replace function public.permission_effective_for(p_profile_id uuid, p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_profile user_profiles; v_catalog permission_catalog; v_role user_role; v_effect text; v_allowed boolean;
begin
  select * into v_profile from user_profiles where id=p_profile_id;
  select * into v_catalog from permission_catalog where key=p_key;
  if v_profile.id is null or v_catalog.key is null then return false; end if;
  if p_key in ('availability.apply_leave_exception','tasks.quick_delegation') then
    select o.effect into v_effect from user_permission_overrides o
    where o.user_profile_id=v_profile.id and o.tenant_id=v_profile.tenant_id and o.permission_key=p_key;
    return coalesce(v_effect='grant',false);
  end if;
  select coalesce((select a.dashboard_authority from user_access_profiles a where a.user_profile_id=v_profile.id),v_profile.user_role) into v_role;
  if v_role='super_admin' then return true; end if;
  if v_catalog.kind='protected' then return false; end if;
  if v_catalog.kind='authority' then return v_role=any(v_catalog.default_roles); end if;
  select o.effect into v_effect from user_permission_overrides o where o.user_profile_id=v_profile.id and o.permission_key=p_key;
  if v_effect is not null then return v_effect='grant'; end if;
  if v_profile.designation_id is not null then
    select o.effect into v_effect from designation_permission_overrides o
      join dropdown_masters d on d.id=o.designation_id and d.is_active
    where o.tenant_id=v_profile.tenant_id and o.designation_id=v_profile.designation_id and o.permission_key=p_key;
    if v_effect is not null then return v_effect='grant'; end if;
  end if;
  if v_profile.department_id is not null then
    select o.effect into v_effect from department_permission_overrides o
      join departments d on d.id=o.department_id and d.tenant_id=o.tenant_id and d.is_active
    where o.tenant_id=v_profile.tenant_id and o.department_id=v_profile.department_id and o.permission_key=p_key;
    if v_effect is not null then return v_effect='grant'; end if;
  end if;
  select r.is_allowed into v_allowed from role_permissions r
  where r.tenant_id=v_profile.tenant_id and r.user_role=v_role and r.permission_key=p_key;
  if coalesce(v_allowed,v_role=any(v_catalog.default_roles)) then return true; end if;
  -- Scope authority defaults apply only while franchise isolation is on (0385).
  return cardinality(v_catalog.default_scope_authorities) > 0
    and public.org_scope_enforced(v_profile.tenant_id)
    and public.org_profile_is_active(v_profile.id)
    and public.org_scope_authorities(v_profile.id) && v_catalog.default_scope_authorities;
end $$;

select pg_temp.swap('public.get_section_access_matrix()', $a$coalesce(case when dep.is_active then dept.effect end, case when des.is_active then dpo.effect end)$a$,
  $b$coalesce(case when des.is_active then dpo.effect end, case when dep.is_active then dept.effect end)$b$);
select pg_temp.swap('public.get_user_access_breakdown(uuid)', $a$(c.kind='module' or c.key in ('tasks.assign_others','tasks.assign_company_wide'))$a$, $b$department_permission_allowed(c.key)$b$);

-- 3. Saving: the CRM departments together; the role CRM not at all --------------------------------------------------------------
select pg_temp.swap('public.save_department_permissions_with_audit(uuid,jsonb)', $a$    if not exists(select 1 from permission_catalog where key=r.key and (kind='module' or key in ('tasks.assign_others','tasks.assign_company_wide'))) then
      raise exception 'Only section permissions can be configured' using errcode='22023';$a$, $b$    if not department_permission_allowed(r.key) then
      raise exception 'This permission cannot be set for a department' using errcode='22023';$b$);
select pg_temp.swap('public.save_department_permissions_with_audit(uuid,jsonb)', $a$      delete from department_permission_overrides where tenant_id=a.tenant_id and department_id=d.id and permission_key=r.key;$a$,
  $b$      delete from department_permission_overrides where tenant_id=a.tenant_id and permission_key=r.key
        and department_id in (select x.id from departments x where x.tenant_id=a.tenant_id and (x.id=d.id or (d.is_crm and x.is_crm)));$b$);
select pg_temp.swap('public.save_department_permissions_with_audit(uuid,jsonb)', $a$      values(a.tenant_id,d.id,r.key,v_new,a.id)$a$,
  $b$      select a.tenant_id,x.id,r.key,v_new,a.id from departments x where x.tenant_id=a.tenant_id and (x.id=d.id or (d.is_crm and x.is_crm))$b$);
select pg_temp.swap('public.save_department_permissions_with_audit(uuid,jsonb)', $a$jsonb_build_object('department_name',d.name,'permissions',v_new_map)$a$,
  $b$jsonb_build_object('department_name',d.name,'all_crm_departments',d.is_crm,'permissions',v_new_map)$b$);
select pg_temp.swap('public.save_role_permissions_with_audit(user_role,jsonb)', $a$  for r in select key, value from jsonb_each(p_permissions) loop$a$, $b$  if p_role = 'crm' then raise exception 'CRM access is set for the CRM department' using errcode = '22023'; end if;
  for r in select key, value from jsonb_each(p_permissions) loop$b$);
select pg_temp.swap('public.get_permission_admin_context()', $a$to_jsonb(enum_range(null::public.user_role))$a$, $b$to_jsonb(array_remove(enum_range(null::public.user_role), 'crm'))$b$);
select pg_temp.swap('public.get_permission_admin_context()', $a$'name', d.name, 'branch_name', b.name)$a$, $b$'name', d.name, 'branch_name', b.name, 'is_crm', d.is_crm)$b$);
select pg_temp.swap('public.get_permission_admin_context()', $a$'designation_id', p.designation_id, 'account_status'$a$, $b$'designation_id', p.designation_id, 'department_id', p.department_id, 'account_status'$b$);
select pg_temp.swap('customer.crm_branch_pool_users(uuid)', $a$d.name ilike '%crm%'$a$, $b$d.is_crm$b$);

-- 4. The stored role follows the department -------------------------------------------------------------------------------------
-- `crm` is no rank above Staff any more. A change between the two alone does not touch the buddies.
select pg_temp.swap('public.user_role_hierarchy_rank(user_role)', $a$when 'crm' then 60$a$, $b$when 'crm' then 50$b$);
select pg_temp.swap('public.enforce_user_profile_buddy_scope()', $a$begin
  if new.buddy_id is not null$a$, $b$begin
  if tg_op = 'UPDATE' and old.user_role in ('crm', 'staff') and new.user_role in ('crm', 'staff') and old.user_role <> new.user_role
     and (new.buddy_id, new.secondary_buddy_id, new.branch_id, new.department_id, new.designation_id, new.account_status, new.working_status, new.is_login_enabled)
         is not distinct from (old.buddy_id, old.secondary_buddy_id, old.branch_id, old.department_id, old.designation_id, old.account_status, old.working_status, old.is_login_enabled) then
    return new;
  end if;
  if new.buddy_id is not null$b$);

create function public.crm_department_role() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_crm boolean;
begin
  if new.user_role not in ('crm', 'staff') then return new; end if;
  if tg_op = 'UPDATE' and new.department_id is not distinct from old.department_id and new.user_role = old.user_role then return new; end if;
  v_crm := exists (select 1 from departments d where d.id = new.department_id and d.tenant_id = new.tenant_id and d.is_crm);
  if v_crm then new.user_role := 'crm';
  elsif tg_op = 'UPDATE' and new.department_id is distinct from old.department_id then new.user_role := 'staff';
  end if;
  return new;
end $$;
-- Named to run before user_profiles_enforce_buddy_scope.
create trigger crm_department_role before insert or update of department_id, user_role on public.user_profiles
  for each row execute function public.crm_department_role();

create function public.mark_crm_department() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.is_crm := new.name ilike '%crm%' or (tg_op = 'UPDATE' and old.is_crm);
  return new;
end $$;
create trigger mark_crm_department before insert or update of name, is_crm on public.departments
  for each row execute function public.mark_crm_department();

-- A department that becomes a CRM department gets the team's permissions, and its Staff the role.
create function public.join_crm_department() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.is_crm or (tg_op = 'UPDATE' and old.is_crm) then return null; end if;
  insert into department_permission_overrides (tenant_id, department_id, permission_key, effect, updated_by)
  select o.tenant_id, new.id, o.permission_key, o.effect, o.updated_by from department_permission_overrides o
   where o.department_id = (select d.id from departments d where d.tenant_id = new.tenant_id and d.is_crm and d.id <> new.id order by d.created_at, d.id limit 1)
  on conflict (tenant_id, department_id, permission_key) do update set effect = excluded.effect, updated_at = now();
  update user_profiles set user_role = 'crm' where tenant_id = new.tenant_id and department_id = new.id and user_role = 'staff';
  return null;
end $$;
create trigger join_crm_department after insert or update of name, is_crm on public.departments
  for each row execute function public.join_crm_department();

-- 5. What is there now ------------------------------------------------------------------------------------------------------------
-- The CRM departments' own settings become one: for each permission the latest choice.
insert into public.department_permission_overrides (tenant_id, department_id, permission_key, effect, updated_by)
select d.tenant_id, d.id, l.permission_key, l.effect, l.updated_by
  from public.departments d
  join (select distinct on (o.tenant_id, o.permission_key) o.* from public.department_permission_overrides o join public.departments x on x.id = o.department_id and x.is_crm
         order by o.tenant_id, o.permission_key, o.updated_at desc, o.department_id) l on l.tenant_id = d.tenant_id
 where d.is_crm
on conflict (tenant_id, department_id, permission_key) do update set effect = excluded.effect, updated_by = excluded.updated_by, updated_at = now()
 where department_permission_overrides.effect <> excluded.effect;

-- Then what the CRM role was given or refused beyond its defaults.
insert into public.department_permission_overrides (tenant_id, department_id, permission_key, effect, updated_by)
select r.tenant_id, d.id, r.permission_key, case when r.is_allowed then 'grant' else 'deny' end, r.updated_by
  from public.role_permissions r join public.permission_catalog c on c.key = r.permission_key join public.departments d on d.tenant_id = r.tenant_id and d.is_crm
 where r.user_role = 'crm' and r.is_allowed <> ('crm' = any (c.default_roles)) and public.department_permission_allowed(r.permission_key)
on conflict (tenant_id, department_id, permission_key) do nothing;
insert into public.audit_logs (tenant_id, action, module, old_value, new_value)
select r.tenant_id, 'crm_role_permissions_moved', 'permission_management', jsonb_build_object('role', 'crm', 'permissions', jsonb_object_agg(r.permission_key, r.is_allowed)), jsonb_build_object('to', 'CRM department')
  from public.role_permissions r where r.user_role = 'crm' group by r.tenant_id;
delete from public.role_permissions where user_role = 'crm';

-- Staff of a CRM department are CRM.
insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
select p.tenant_id, 'crm_department_role_set', 'user_management', p.id, jsonb_build_object('user_role', p.user_role), jsonb_build_object('user_role', 'crm', 'department_id', p.department_id)
  from public.user_profiles p join public.departments d on d.id = p.department_id and d.is_crm where p.user_role = 'staff';
update public.user_profiles p set user_role = 'crm' from public.departments d where d.id = p.department_id and d.is_crm and p.user_role = 'staff';

-- 6. Outside the CRM department nobody's access changes by this; what it was is kept as a personal setting -------------------------
do $$
declare v_kept integer; v_staff integer; v_outside integer;
begin
  with changed as (
    select p.tenant_id, b.id, b.key, b.allowed from crm_dept_before b join public.user_profiles p on p.id = b.id
     where not exists (select 1 from public.departments d where d.id = p.department_id and d.is_crm) and public.permission_effective_for(b.id, b.key) <> b.allowed),
  kept as (
    insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
    select id, tenant_id, key, case when allowed then 'grant' else 'deny' end from changed
    on conflict (user_profile_id, permission_key) do nothing returning user_profile_id, tenant_id, permission_key, effect),
  logged as (
    insert into public.audit_logs (tenant_id, action, module, record_id, new_value)
    select tenant_id, 'access_kept_as_personal_setting', 'permission_management', user_profile_id, jsonb_build_object('reason', 'migration 0572', 'permissions', jsonb_object_agg(permission_key, effect))
      from kept group by tenant_id, user_profile_id returning 1)
  select count(*) into v_kept from logged;
  select count(*) into v_staff from public.user_profiles p join public.departments d on d.id = p.department_id and d.is_crm where p.user_role = 'crm' and p.removed_at is null;
  select count(*) into v_outside from public.user_profiles p where p.user_role = 'crm' and p.removed_at is null and p.account_status = 'active'
     and not exists (select 1 from public.departments d where d.id = p.department_id and d.is_crm);
  raise notice '0572: % people in the CRM department; % active people outside it still have the old CRM role; % people kept their access as a personal setting', v_staff, v_outside, v_kept;
end $$;

revoke all on function public.department_permission_allowed(text), public.crm_department_role(), public.mark_crm_department(), public.join_crm_department() from public, anon, authenticated;
notify pgrst, 'reload schema';
