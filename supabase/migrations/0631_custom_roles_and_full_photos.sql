-- 0631: Roles the company makes itself, full profile photos (owner 2026-12-25).
--
--  * A custom role (MIS, HR Executive) has a name, the system role it works like, and its own answer for every section and
--    action. The system role still decides whose data a person sees (own work, a store, the company), because the stored
--    role is read throughout the database; the custom role takes the place of that role's permissions.
--  * Who wins stays the same (0572): the person's own setting, their designation, their department, then the role.
--  * Super Admins make and change roles and give them to people. Someone who may add users gives a role only to a person
--    they have just added, and only a role that allows nothing they may not do themselves.
--  * Salary can be given to a role: Attendance > Salary > Who sees salary has roles beside departments and designations.
--  * A profile photo is kept larger as well; only Super Admins open it.
--  * Assigned FMS work shows the remark each earlier step was finished with (it was saved, and shown nowhere).
set search_path = public, extensions;

create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0631: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------------------------
create table public.custom_roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 40),
  description text check (char_length(description) <= 200),
  -- Super Admin is never copied, and crm follows the CRM department (0572).
  base_role public.user_role not null check (base_role not in ('super_admin', 'crm')),
  version integer not null default 1,
  created_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create unique index custom_roles_name_idx on public.custom_roles (tenant_id, lower(btrim(name)));

create table public.custom_role_permissions (
  custom_role_id uuid not null references public.custom_roles (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  permission_key text not null references public.permission_catalog (key) on delete cascade,
  is_allowed boolean not null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (custom_role_id, permission_key)
);
create index custom_role_permissions_tenant_idx on public.custom_role_permissions (tenant_id, permission_key);

create table public.user_custom_roles (
  user_profile_id uuid primary key references public.user_profiles (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  custom_role_id uuid not null references public.custom_roles (id) on delete cascade,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index user_custom_roles_role_idx on public.user_custom_roles (custom_role_id);

-- Read and written only through the functions below.
alter table public.custom_roles enable row level security;
alter table public.custom_role_permissions enable row level security;
alter table public.user_custom_roles enable row level security;
revoke all on public.custom_roles, public.custom_role_permissions, public.user_custom_roles from public, anon, authenticated, service_role;
create trigger custom_role_permissions_configurable before insert or update on public.custom_role_permissions for each row execute function public.assert_configurable_permission();
create trigger tenant_realtime_settings_custom_roles after insert or update or delete on public.custom_roles for each row execute function public.emit_realtime_direct_event('settings');
create trigger tenant_realtime_settings_user_custom_roles after insert or update or delete on public.user_custom_roles for each row execute function public.emit_realtime_direct_event('settings');

-- A person given another system role leaves their custom role. Staff of a CRM department are stored as crm (0572).
create function public.leave_custom_role() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from user_custom_roles u using custom_roles r
   where u.user_profile_id = new.id and r.id = u.custom_role_id and r.base_role <> case when new.user_role = 'crm' then 'staff' else new.user_role end;
  return null;
end $$;
create trigger leave_custom_role after update of user_role on public.user_profiles for each row when (old.user_role is distinct from new.user_role) execute function public.leave_custom_role();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The one resolver, and the screens that show its parts
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.swap('public.permission_effective_for(uuid,text)', $a$  select r.is_allowed into v_allowed from role_permissions r$a$, $b$  -- The person's custom role answers in place of the system role, also with no.
  select x.is_allowed into v_allowed from user_custom_roles u join custom_role_permissions x on x.custom_role_id = u.custom_role_id and x.permission_key = p_key
  where u.user_profile_id = v_profile.id;
  if v_allowed is not null then return v_allowed; end if;
  select r.is_allowed into v_allowed from role_permissions r$b$);

select pg_temp.swap('public.get_my_access_context()', $a$    'permissions', (select$a$, $b$    'custom_role', (select r.name from user_custom_roles u join custom_roles r on r.id = u.custom_role_id where u.user_profile_id = v_profile.id),
    'permissions', (select$b$);

select pg_temp.swap('public.get_user_access_breakdown(uuid)', $a$else coalesce(rp.is_allowed, v_role$a$, $b$else coalesce(crp.is_allowed, rp.is_allowed, v_role$b$);
select pg_temp.swap('public.get_user_access_breakdown(uuid)', $a$and rp.is_allowed is not null$a$, $b$and coalesce(crp.is_allowed, rp.is_allowed) is not null$b$);
select pg_temp.swap('public.get_user_access_breakdown(uuid)', $a$      left join designation_permission_overrides dpo$a$, $b$      left join user_custom_roles ucr on ucr.user_profile_id = t.id
      left join custom_role_permissions crp on crp.custom_role_id = ucr.custom_role_id and crp.permission_key = c.key
      left join designation_permission_overrides dpo$b$);
select pg_temp.swap('public.get_user_access_breakdown(uuid)', $a$'account_status', t.account_status)$a$, $b$'account_status', t.account_status, 'custom_role_id', (select u.custom_role_id from user_custom_roles u where u.user_profile_id = t.id))$b$);

select pg_temp.swap('public.get_section_access_matrix()', $a$else coalesce(rp.is_allowed, coalesce(ua$a$, $b$else coalesce(crp.is_allowed, rp.is_allowed, coalesce(ua$b$);
select pg_temp.swap('public.get_section_access_matrix()', $a$          left join role_permissions rp on$a$, $b$          left join user_custom_roles ucr on ucr.user_profile_id = p.id
          left join custom_role_permissions crp on crp.custom_role_id = ucr.custom_role_id and crp.permission_key = c.key
          left join role_permissions rp on$b$);

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Salary for a role
-- ---------------------------------------------------------------------------------------------------------------
alter table attendance.salary_access add column custom_role_id uuid references public.custom_roles (id) on delete cascade;
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'attendance.salary_access'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%num_nonnulls%' loop
    execute format('alter table attendance.salary_access drop constraint %I', c.conname);
  end loop;
end $$;
alter table attendance.salary_access add constraint salary_access_one_who check (num_nonnulls(user_profile_id, department_id, designation_id, custom_role_id) = 1);
drop index attendance.salary_access_one_idx;
create unique index salary_access_one_idx on attendance.salary_access (tenant_id, coalesce(user_profile_id, department_id, designation_id, custom_role_id), coalesce(branch_id, '00000000-0000-0000-0000-000000000000'));

select pg_temp.swap('attendance.salary_level(uuid,uuid,boolean)', $a$or r.designation_id = a.designation_id)$a$, $b$or r.designation_id = a.designation_id
       or r.custom_role_id = (select u.custom_role_id from public.user_custom_roles u where u.user_profile_id = a.id))$b$);
select pg_temp.swap('public.salary_access_list()', $a$when r.department_id is not null then 'department' else 'designation' end$a$, $b$when r.department_id is not null then 'department' when r.custom_role_id is not null then 'role' else 'designation' end$b$);
select pg_temp.swap('public.salary_access_list()', $a$coalesce(u.employee_name, d.name, m.label)$a$, $b$coalesce(u.employee_name, d.name, m.label, cr.name)$b$, 2);
select pg_temp.swap('public.salary_access_list()', $a$or w.designation_id = r.designation_id))$a$, $b$or w.designation_id = r.designation_id
          or exists (select 1 from public.user_custom_roles x where x.user_profile_id = w.id and x.custom_role_id = r.custom_role_id)))$b$);
select pg_temp.swap('public.salary_access_list()', $a$left join public.branches b on b.id = r.branch_id where$a$, $b$left join public.branches b on b.id = r.branch_id left join public.custom_roles cr on cr.id = r.custom_role_id where$b$);
select pg_temp.swap('public.salary_access_list()', $a$    'branches', coalesce($a$, $b$    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name) from public.custom_roles c where c.tenant_id = a.tenant_id), '[]'::jsonb),
    'branches', coalesce($b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$('person', 'department', 'designation')$a$, $b$('person', 'department', 'designation', 'role')$b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$    or v_kind = 'designation' and$a$, $b$    or v_kind = 'role' and not exists (select 1 from public.custom_roles where id = v_id and tenant_id = a.tenant_id)
    or v_kind = 'designation' and$b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$'Choose an active person, department or designation'$a$, $b$'Choose an active person, role, department or designation'$b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$designation_id, branch_id, can_change$a$, $b$designation_id, custom_role_id, branch_id, can_change$b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$case when v_kind = 'designation' then v_id end, v_branch$a$, $b$case when v_kind = 'designation' then v_id end, case when v_kind = 'role' then v_id end, v_branch$b$);
select pg_temp.swap('public.salary_access_save(jsonb)', $a$coalesce(user_profile_id, department_id, designation_id)$a$, $b$coalesce(user_profile_id, department_id, designation_id, custom_role_id)$b$);

-- What a role gives on every store: none, see or change.
create function attendance.role_salary(p_role uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when can_change then 'change' else 'see' end from attendance.salary_access where custom_role_id = p_role and branch_id is null), 'none');
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Making, changing and removing roles (Super Admin)
-- ---------------------------------------------------------------------------------------------------------------
-- Writes some of a role's permissions; answers { key: new value or "default" } for what changed.
create function public.write_custom_role_permissions(p_role uuid, p_actor uuid, p_permissions jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tenant uuid; r record; v_old boolean; v_new boolean; v_changed jsonb := '{}';
begin
  select tenant_id into v_tenant from custom_roles where id = p_role;
  if jsonb_typeof(p_permissions) is distinct from 'object' then raise exception 'Permissions must be an object' using errcode = '22023'; end if;
  for r in select key, value from jsonb_each(p_permissions) loop
    if not department_permission_allowed(r.key) then raise exception 'Permission % cannot be set for a role', r.key using errcode = '22023'; end if;
    if jsonb_typeof(r.value) not in ('boolean', 'null') then raise exception 'Role permission values must be true, false, or null' using errcode = '22023'; end if;
    v_new := case when jsonb_typeof(r.value) = 'boolean' then r.value::boolean end;
    v_old := (select is_allowed from custom_role_permissions where custom_role_id = p_role and permission_key = r.key);
    continue when v_old is not distinct from v_new;
    if v_new is null then delete from custom_role_permissions where custom_role_id = p_role and permission_key = r.key;
    else
      insert into custom_role_permissions (custom_role_id, tenant_id, permission_key, is_allowed, updated_by) values (p_role, v_tenant, r.key, v_new, p_actor)
      on conflict (custom_role_id, permission_key) do update set is_allowed = excluded.is_allowed, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_changed := v_changed || jsonb_build_object(r.key, coalesce(to_jsonb(v_new), '"default"'));
  end loop;
  return v_changed;
end $$;

create function public.save_custom_role_with_audit(p_id uuid, p jsonb, p_expected_version integer default null) returns uuid language plpgsql security definer set search_path = public as $$
declare a user_profiles; o custom_roles; n custom_roles; v_name text := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')); v_base user_role; v_changed jsonb; v_old_salary text := 'none'; v_salary text; m record;
begin
  a := assert_reporting_actor();
  if not has_permission('permissions.manage') then raise exception 'Permission management denied' using errcode = '42501'; end if;
  perform assert_json_keys(p, array['name', 'description', 'base_role', 'permissions', 'salary'], 'role');
  if char_length(v_name) not between 2 and 40 then raise exception 'Give the role a name of 2 to 40 letters' using errcode = '22023'; end if;
  if lower(v_name) in ('super admin', 'admin', 'director', 'manager', 'hr', 'crm', 'staff', 'doer', 'housekeeping') then
    raise exception '% is already a system role. Change its access, or choose another name', v_name using errcode = '22023';
  end if;
  if coalesce(p ->> 'base_role', '') not in ('admin', 'manager', 'hr', 'staff', 'doer', 'housekeeping') then raise exception 'Choose the role it works like' using errcode = '22023'; end if;
  v_base := (p ->> 'base_role')::user_role;
  if exists (select 1 from custom_roles where tenant_id = a.tenant_id and lower(btrim(name)) = lower(v_name) and id is distinct from p_id) then
    raise exception 'A role named % exists already', v_name using errcode = '22023';
  end if;
  if p_id is null then
    insert into custom_roles (tenant_id, name, description, base_role, created_by, updated_by) values (a.tenant_id, v_name, nullif(btrim(p ->> 'description'), ''), v_base, a.id, a.id) returning * into n;
  else
    select * into o from custom_roles where id = p_id and tenant_id = a.tenant_id for update;
    if o.id is null then raise exception 'Role not found' using errcode = '42501'; end if;
    if p_expected_version is distinct from o.version then raise exception 'Someone changed this role; reload and try again' using errcode = 'PT409'; end if;
    v_old_salary := attendance.role_salary(o.id);
    update custom_roles set name = v_name, description = nullif(btrim(p ->> 'description'), ''), base_role = v_base, version = version + 1, updated_by = a.id, updated_at = now() where id = o.id returning * into n;
    -- Its people keep the custom role and take the system role it now works like.
    if o.base_role <> n.base_role then
      for m in select u.user_profile_id as id from user_custom_roles u join user_profiles w on w.id = u.user_profile_id where u.custom_role_id = n.id and w.removed_at is null loop
        perform update_user_profile_with_audit(m.id, jsonb_build_object('user_role', n.base_role));
      end loop;
    end if;
  end if;
  v_changed := write_custom_role_permissions(n.id, a.id, coalesce(p -> 'permissions', '{}'));
  v_salary := coalesce(p ->> 'salary', v_old_salary);
  if v_salary not in ('none', 'see', 'change') then raise exception 'Unknown salary access' using errcode = '22023'; end if;
  if v_salary <> v_old_salary then
    delete from attendance.salary_access where custom_role_id = n.id and branch_id is null;
    if v_salary <> 'none' then insert into attendance.salary_access (tenant_id, custom_role_id, can_change, created_by) values (a.tenant_id, n.id, v_salary = 'change', a.id); end if;
  end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, case when p_id is null then 'custom_role_created' else 'custom_role_saved' end, 'permission_management', n.id,
    case when o.id is not null then jsonb_build_object('name', o.name, 'base_role', o.base_role, 'salary', v_old_salary) end,
    jsonb_build_object('name', n.name, 'base_role', n.base_role, 'salary', v_salary, 'permissions', v_changed));
  return n.id;
end $$;

create function public.remove_custom_role_with_audit(p_id uuid) returns integer language plpgsql security definer set search_path = public as $$
declare a user_profiles; o custom_roles; v_people integer;
begin
  a := assert_reporting_actor();
  if not has_permission('permissions.manage') then raise exception 'Permission management denied' using errcode = '42501'; end if;
  select * into o from custom_roles where id = p_id and tenant_id = a.tenant_id for update;
  if o.id is null then raise exception 'Role not found' using errcode = '42501'; end if;
  -- Its people go back to the system role it worked like, which they already have.
  select count(*) into v_people from user_custom_roles where custom_role_id = o.id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
  values (a.tenant_id, a.id, 'custom_role_removed', 'permission_management', o.id, jsonb_build_object('name', o.name, 'base_role', o.base_role, 'salary', attendance.role_salary(o.id),
    'people', coalesce((select jsonb_agg(user_profile_id) from user_custom_roles where custom_role_id = o.id), '[]'),
    'permissions', coalesce((select jsonb_object_agg(permission_key, is_allowed) from custom_role_permissions where custom_role_id = o.id), '{}')));
  delete from custom_roles where id = o.id;
  return v_people;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Giving a role to a person
-- ---------------------------------------------------------------------------------------------------------------
-- Whether the signed-in person may give this role: a Super Admin any; someone who adds users only what they have themselves.
create function public.can_give_custom_role(p_role uuid) returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('permissions.manage') or ((has_permission('users.manage') or has_permission('users.manage_scoped'))
    and not exists (select 1 from custom_role_permissions x where x.custom_role_id = p_role and x.is_allowed and not has_permission(x.permission_key))
    and not exists (select 1 from attendance.salary_access s where s.custom_role_id = p_role
      and attendance.salary_level((select id from current_profile()), null, true) < case when s.can_change then 2 else 1 end)
    and (select r.base_role <> 'admin' or has_permission('tasks.view_all') from custom_roles r where r.id = p_role));
$$;

create function public.set_user_custom_role_with_audit(p_profile_id uuid, p_role_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a user_profiles; t user_profiles; r custom_roles; v_old custom_roles;
begin
  a := assert_reporting_actor();
  perform assert_module_enabled('users');
  if not (has_permission('users.manage') or has_permission('users.manage_scoped')) then raise exception 'User management denied' using errcode = '42501'; end if;
  select * into t from user_profiles where id = p_profile_id and tenant_id = a.tenant_id and removed_at is null for update;
  if t.id is null then raise exception 'Profile not found or not accessible' using errcode = '42501'; end if;
  if t.id = a.id then raise exception 'You cannot change your own access; ask another Super Admin' using errcode = '42501'; end if;
  select c.* into v_old from user_custom_roles u join custom_roles c on c.id = u.custom_role_id where u.user_profile_id = t.id;
  if v_old.id is not distinct from p_role_id then return; end if;
  if p_role_id is not null then
    select * into r from custom_roles where id = p_role_id and tenant_id = a.tenant_id;
    if r.id is null then raise exception 'Role not found' using errcode = '42501'; end if;
  end if;
  if not has_permission('permissions.manage') then
    perform assert_org_user_write(a.id, t.id, t.branch_id, null);
    if r.id is null or v_old.id is not null or t.created_by is distinct from a.id or t.created_at < now() - interval '1 hour'
       or (case when t.user_role = 'crm' then 'staff' else t.user_role end <> r.base_role) then
      raise exception 'Only a Super Admin can change this role' using errcode = '42501';
    end if;
    if not can_give_custom_role(r.id) then raise exception 'This role allows more than your own access; ask a Super Admin to give it' using errcode = '42501'; end if;
  end if;
  if r.id is null then delete from user_custom_roles where user_profile_id = t.id;
  else
    if (case when t.user_role = 'crm' then 'staff' else t.user_role end <> r.base_role) then
      perform update_user_profile_with_audit(t.id, jsonb_build_object('user_role', r.base_role));
    end if;
    insert into user_custom_roles (user_profile_id, tenant_id, custom_role_id, updated_by) values (t.id, t.tenant_id, r.id, a.id)
    on conflict (user_profile_id) do update set custom_role_id = excluded.custom_role_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (t.tenant_id, a.id, 'user_custom_role_saved', 'user_management', t.id, jsonb_build_object('role', v_old.name, 'role_id', v_old.id), jsonb_build_object('role', r.name, 'role_id', r.id));
end $$;

-- The company's roles and who has them, for Users. Names only; what a role allows is in Permission management.
create function public.custom_role_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles;
begin
  a := assert_reporting_actor();
  perform assert_module_enabled('users');
  if not (has_permission('users.view') or has_permission('users.manage') or has_permission('users.manage_scoped') or has_permission('permissions.manage')) then raise exception 'Users are not available to you' using errcode = '42501'; end if;
  return jsonb_build_object(
    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'base_role', r.base_role, 'can_give', can_give_custom_role(r.id)) order by r.name) from custom_roles r where r.tenant_id = a.tenant_id), '[]'::jsonb),
    'people', coalesce((select jsonb_object_agg(u.user_profile_id, u.custom_role_id) from user_custom_roles u where u.tenant_id = a.tenant_id), '{}'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Permission management: roles in Roles, Users and Who has access
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.swap('public.get_permission_admin_context()', $a$'account_status', p.account_status,$a$, $b$'account_status', p.account_status, 'custom_role_id', (select u.custom_role_id from user_custom_roles u where u.user_profile_id = p.id),$b$);
select pg_temp.swap('public.get_permission_admin_context()', $a$    'designations', coalesce($a$, $b$    'custom_roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'description', r.description, 'base_role', r.base_role, 'version', r.version, 'salary', attendance.role_salary(r.id),
        'permissions', coalesce((select jsonb_object_agg(x.permission_key, x.is_allowed) from custom_role_permissions x where x.custom_role_id = r.id), '{}'::jsonb)) order by r.name)
      from custom_roles r where r.tenant_id = a.tenant_id), '[]'::jsonb),
    'designations', coalesce($b$);

select pg_temp.swap('public.permission_audience_revision(uuid,text)', $a$    (select string_agg(user_profile_id::text$a$, $b$    (select string_agg(custom_role_id::text || '=' || is_allowed::text, ',' order by custom_role_id) from custom_role_permissions where tenant_id = p_tenant and permission_key = p_key),
    (select string_agg(user_profile_id::text$b$);
select pg_temp.swap('public.permission_audience(text)', $a$    'departments', coalesce($a$, $b$    'custom_roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'base_role', r.base_role, 'configured', x.is_allowed) order by r.name)
      from custom_roles r left join custom_role_permissions x on x.custom_role_id = r.id and x.permission_key = c.key where r.tenant_id = a.tenant_id), '[]'::jsonb),
    'departments', coalesce($b$);
select pg_temp.swap('public.permission_audience(text)', $a$        'branch_id', p.branch_id,$a$, $b$        'branch_id', p.branch_id, 'custom_role_id', (select u.custom_role_id from user_custom_roles u where u.user_profile_id = p.id),$b$);

-- One more argument, with a default, so an app from before this still saves.
do $$ declare d text := replace(pg_get_functiondef('public.save_permission_audience_with_audit(text,jsonb,jsonb,jsonb,jsonb,text)'::regprocedure), E'\r', ''); n text;
begin
  drop function public.save_permission_audience_with_audit(text, jsonb, jsonb, jsonb, jsonb, text);
  n := replace(d, 'p_expected_revision text)', $x$p_expected_revision text, p_custom_roles jsonb default '{}'::jsonb)$x$);
  n := replace(n, $x$  for r in select key, value from jsonb_each(coalesce(p_departments, '{}')) loop$x$, $x$  for r in select x.key, x.value from jsonb_each(coalesce(p_custom_roles, '{}')) x loop
    if not exists (select 1 from custom_roles k where k.id = r.key::uuid and k.tenant_id = a.tenant_id) then raise exception 'Role not found' using errcode = '42501'; end if;
    perform write_custom_role_permissions(r.key::uuid, a.id, jsonb_build_object(c.key, r.value));
    update custom_roles set version = version + 1, updated_by = a.id, updated_at = now() where id = r.key::uuid;
  end loop;
  for r in select key, value from jsonb_each(coalesce(p_departments, '{}')) loop$x$);
  n := replace(n, $x$'roles', coalesce(p_roles, '{}'),$x$, $x$'roles', coalesce(p_roles, '{}'), 'custom_roles', coalesce(p_custom_roles, '{}'),$x$);
  if position('p_custom_roles jsonb' in n) = 0 or position('write_custom_role_permissions' in n) = 0 or position($x$'custom_roles',$x$ in n) = 0 then raise exception '0631: save_permission_audience_with_audit has changed'; end if;
  execute n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Profile photos: a larger copy beside the small one
-- ---------------------------------------------------------------------------------------------------------------
alter table public.profile_photos add column full_photo bytea;
comment on column public.profile_photos.full_photo is 'The same picture at up to 720 px (0631), for Super Admins. Null for photos saved before; the small one is shown then.';
drop function public.save_profile_photo(text);
create function public.save_profile_photo(p_photo text, p_full text default null) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles; v_had boolean; v_full bytea;
begin
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  v_had := exists (select 1 from public.profile_photos where user_profile_id = a.id);
  if p_photo is null then delete from public.profile_photos where user_profile_id = a.id;
  else
    if p_full is not null then
      if char_length(p_full) > 600000 then raise exception 'This picture is too large' using errcode = '22023'; end if;
      begin v_full := decode(p_full, 'base64'); exception when others then raise exception 'Choose the photo again' using errcode = '22023'; end;
      if substring(v_full from 1 for 3) <> '\xffd8ff'::bytea then raise exception 'Choose the photo again' using errcode = '22023'; end if;
    end if;
    insert into public.profile_photos (user_profile_id, tenant_id, photo, full_photo) values (a.id, a.tenant_id, attendance.face_photo(p_photo), v_full)
    on conflict (user_profile_id) do update set photo = excluded.photo, full_photo = excluded.full_photo, updated_at = now();
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'profile_photo_changed', 'users', a.id, jsonb_build_object('photo', v_had), jsonb_build_object('photo', p_photo is not null));
end $$;

-- One person's photo in full, for Super Admins only (owner 2026-12-25).
create function public.profile_photo_full(p_user uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles;
begin
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() or a.user_role <> 'super_admin' then raise exception 'Only a Super Admin opens profile photos' using errcode = '42501'; end if;
  return (select translate(encode(coalesce(p.full_photo, p.photo), 'base64'), E'\n', '') from public.profile_photos p where p.tenant_id = a.tenant_id and p.user_profile_id = p_user);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Remarks of the earlier steps
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.swap('public.fms_work_context_before_record_name(uuid,uuid,text,integer)', $a$prior.visit_number as "visitNumber",$a$, $b$prior.visit_number as "visitNumber",nullif(btrim(prior.remark),'') as "remark",$b$);

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Developer Mode: Users > Roles
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.feature_registry()
returns table(id text, parent text)
language sql
immutable
set search_path = ''
as $$
  values
    ('home.check_in', 'home'),
    ('home.your_work', 'home'),
    ('home.follow_ups', 'home'),
    ('home.shifted_clients', 'home'),
    ('crm.v1', 'crm'),
    ('crm.v1.walkin', 'crm.v1'),
    ('crm.v1.dashboard', 'crm.v1'),
    ('crm.v1.follow_ups', 'crm.v1'),
    ('crm.v1.purchase_shifted', 'crm.v1'),
    ('crm.v1.not_bought', 'crm.v1'),
    ('crm.v1.referrals', 'crm.v1'),
    ('crm.v1.clients', 'crm.v1'),
    ('crm.v1.gifts', 'crm.v1'),
    ('crm.v2', 'crm'),
    ('crm.v2.walkin', 'crm.v2'),
    ('crm.v2.dashboard', 'crm.v2'),
    ('crm.v2.follow_ups', 'crm.v2'),
    ('crm.v2.purchase_shifted', 'crm.v2'),
    ('crm.v2.not_bought', 'crm.v2'),
    ('crm.v2.referrals', 'crm.v2'),
    ('crm.v2.clients', 'crm.v2'),
    ('crm.v2.gifts', 'crm.v2'),
    ('checklist_tasks.mine', 'checklist_tasks'),
    ('checklist_tasks.delegated', 'checklist_tasks'),
    ('checklist_tasks.inLoop', 'checklist_tasks'),
    ('checklist_tasks.fms', 'checklist_tasks'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('task_templates.templates', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('notifications.inbox', 'notifications'),
    ('notifications.reminders', 'notifications'),
    ('notifications.templates', 'notifications'),
    ('notifications.rules', 'notifications'),
    ('notifications.logs', 'notifications'),
    ('reports.overview', 'reports'),
    ('reports.em', 'reports'),
    ('reports.insights', 'reports'),
    ('reports.supervision', 'reports'),
    ('reports.tasks', 'reports'),
    ('reports.attendance', 'reports'),
    ('reports.crm', 'reports'),
    ('reports.calls', 'reports'),
    ('reports.fms', 'reports'),
    ('reports.forms', 'reports'),
    ('reports.query_studio', 'reports'),
    ('attendance.today', 'attendance'),
    ('attendance.days', 'attendance'),
    ('attendance.requests', 'attendance'),
    ('attendance.leave', 'attendance'),
    ('attendance.team', 'attendance'),
    ('attendance.team.status', 'attendance.team'),
    ('attendance.salary', 'attendance'),
    ('attendance.setup', 'attendance'),
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
    ('settings.calendar', 'settings'),
    ('settings.interface', 'settings'),
    ('settings.organization', 'settings'),
    ('settings.branch', 'settings'),
    ('settings.task-penalties', 'settings'),
    ('settings.daily-checklists', 'settings'),
    ('settings.customer-security', 'settings'),
    ('settings.crm-v2', 'settings'),
    ('settings.data-maintenance', 'settings'),
    ('settings.diagnostics', 'settings')
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 10. Who may call what
-- ---------------------------------------------------------------------------------------------------------------
revoke all on function public.leave_custom_role(), public.write_custom_role_permissions(uuid, uuid, jsonb), public.can_give_custom_role(uuid), attendance.role_salary(uuid) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['public.save_custom_role_with_audit(uuid,jsonb,integer)', 'public.remove_custom_role_with_audit(uuid)', 'public.set_user_custom_role_with_audit(uuid,uuid)', 'public.custom_role_list()',
      'public.save_permission_audience_with_audit(text,jsonb,jsonb,jsonb,jsonb,text,jsonb)', 'public.save_profile_photo(text,text)', 'public.profile_photo_full(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
