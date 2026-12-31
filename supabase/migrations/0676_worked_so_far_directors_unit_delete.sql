-- 0676: what each person worked so far, fixed shifts paid by hours, Directors as ordinary profiles with chosen
-- franchises, and deleting branches and departments (owner 2026-12-31).
--
-- 1. attendance.shifts.pay_by: a shift with fixed times can be paid by the hours worked. attendance.shift_unit is the one
--    place that says whether someone is counted in days or hours.
-- 2. attendance_worked: a person's month in days or hours, as the salary counts it, without any amount.
-- 3. A Director keeps their store, department, designation, buddies and managers, and sees exactly the franchises and stores
--    chosen for them. Choosing them needs the new permission users.franchise_access (Super Admin).
-- 4. Branches and departments can be deleted (hidden) and put back, as dropdown options since 0674.
-- Additive for the published web version.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('users.franchise_access', 'action', null, '{super_admin}', 1366);
-- permission-catalog:end

create function pg_temp.patch_0676(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0676: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Fixed times, paid by hours
-- ---------------------------------------------------------------------------------------------
alter table attendance.shifts add column pay_by text not null default 'days' check (pay_by in ('days', 'hours') and (pay_by = 'days' or kind = 'fixed'));

create function attendance.shift_unit(x attendance.shifts, p_own text) returns text language sql immutable set search_path = public as $$
  select case when x.id is null then coalesce(p_own, 'days') when x.kind = 'hours' or x.pay_by = 'hours' then 'hours' else 'days' end
$$;
revoke all on function attendance.shift_unit(attendance.shifts, text) from public, anon, authenticated;
select pg_temp.patch_0676('attendance.slip(uuid,uuid,date)', $o$case when sh.id is null then coalesce(pp.unit, 'days') when sh.kind = 'hours' then 'hours' else 'days' end$o$, 'attendance.shift_unit(sh, pp.unit)');
select pg_temp.patch_0676('attendance.slip_days(uuid,uuid,date,numeric)', $o$case when m.id is null then coalesce((select unit from pp), 'days') when m.kind = 'hours' then 'hours' else 'days' end as unit$o$,
  'attendance.shift_unit(m, (select unit from pp)) as unit');
select pg_temp.patch_0676('attendance.shift_json(attendance.shifts)', $o$'half_day_minutes', x.half_day_minutes)$o$, $n$'half_day_minutes', x.half_day_minutes, 'pay_by', case when attendance.shift_unit(x, null) = 'hours' then 'hours' else 'days' end)$n$);

-- A save from the web version before this one says nothing about pay_by and leaves it.
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$'half_day_minutes', 'version', 'from', 'add', 'remove']$o$, $n$'half_day_minutes', 'pay_by', 'version', 'from', 'add', 'remove']$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$v_moved integer := 0;$o$, $n$v_moved integer := 0; v_pay text;$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$  -- Their own hours decide what an hour$o$, $n$  if p ->> 'pay_by' is not null and p ->> 'pay_by' not in ('days', 'hours') then raise exception 'Choose days or hours' using errcode = '22023'; end if;
  v_pay := case when v_fixed then coalesce(p ->> 'pay_by', v_old.pay_by, 'days') else 'days' end;
  -- Their own hours decide what an hour$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$(v_old.kind, v_old.shift_start,$o$, $n$(v_old.pay_by, v_old.kind, v_old.shift_start,$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$        (p ->> 'kind', case when v_fixed$o$, $n$        (v_pay, p ->> 'kind', case when v_fixed$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$half_day_minutes = v_half,$o$, $n$half_day_minutes = v_half, pay_by = v_pay,$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$full_day_minutes, half_day_minutes, updated_by)$o$, $n$full_day_minutes, half_day_minutes, pay_by, updated_by)$n$);
select pg_temp.patch_0676('public.attendance_shift_save(jsonb)', $o$else 0 end, v_full, v_half, a.id)$o$, $n$else 0 end, v_full, v_half, v_pay, a.id)$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. Worked so far
-- ---------------------------------------------------------------------------------------------
/* One month in days or hours, as the salary counts it. No amount is ever in it, so everybody may see their own. */
create function public.attendance_worked(p_month date, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_user uuid := coalesce(p_user, a.id); v_month date := date_trunc('month', p_month)::date; s jsonb;
begin
  if v_month is null or v_month > date_trunc('month', attendance.today()) then raise exception 'Choose this month or an earlier one' using errcode = '22023'; end if;
  if not attendance.can_see(a, v_user) then raise exception 'This person''s attendance is not available to you' using errcode = '42501'; end if;
  s := attendance.slip(a.tenant_id, v_user, v_month);
  return jsonb_build_object('month', v_month, 'unit', s -> 'unit', 'shift', s -> 'shift', 'full_day_hours', s -> 'full_day_hours', 'units', s -> 'units', 'counts', s -> 'counts',
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'status', d.status, 'off', d.off_kind, 'in', d.first_in, 'out', d.last_out, 'minutes', d.worked_minutes, 'late', d.late,
        'paid', round(d.paid, 2), 'extra', round(d.extra, 2)) order by d.day)
      from attendance.slip_days(a.tenant_id, v_user, v_month, case when s ->> 'unit' = 'hours' then (s ->> 'full_day_hours')::numeric else 1 end) d), '[]'::jsonb));
end $$;
revoke all on function public.attendance_worked(date, uuid) from public, anon;
grant execute on function public.attendance_worked(date, uuid) to authenticated;

-- Which person, department, designation or role a salary right is for, so it can be changed beside the other rights.
select pg_temp.patch_0676('public.salary_access_list()', $o$jsonb_build_object('id', r.id, 'kind',$o$, $n$jsonb_build_object('id', r.id, 'target', coalesce(r.user_profile_id, r.department_id, r.designation_id, r.custom_role_id), 'branch_id', r.branch_id, 'kind',$n$);

-- ---------------------------------------------------------------------------------------------
-- 3. Directors
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0676('public.org_assert_director_writer(uuid)', $o$  if not org_has_company_scope(a.id) then$o$, $n$  if not permission_effective_for(a.id, 'users.franchise_access') then
    raise exception 'Choosing franchises and stores for a Director is not available to you' using errcode = '42501';
  end if;
  if not org_has_company_scope(a.id) then$n$);
select pg_temp.patch_0676('public.save_director_with_audit(uuid,uuid[],uuid[],uuid,text)', $o$  v_home := org_director_home_branch(a.tenant_id, p_home_branch_id, v_old.branch_id, p_franchise_ids, p_branch_ids);$o$,
  $n$  -- Where they work is their own profile's business; what they see is what is chosen here.
  select b.id into v_home from branches b where b.id = coalesce(p_home_branch_id, v_old.branch_id) and b.tenant_id = a.tenant_id and b.is_active;
  if v_home is null then v_home := org_director_home_branch(a.tenant_id, p_home_branch_id, v_old.branch_id, p_franchise_ids, p_branch_ids); end if;$n$);
select pg_temp.patch_0676('public.save_director_with_audit(uuid,uuid[],uuid[],uuid,text)', $o$  v_department := org_leadership_department(a.tenant_id, a.id);$o$,
  $n$  select d.id into v_department from departments d where d.id = v_old.department_id and d.is_active and (d.branch_id is null or d.branch_id = v_home);
  if v_department is null then v_department := org_leadership_department(a.tenant_id, a.id); end if;$n$);
select pg_temp.patch_0676('public.save_director_with_audit(uuid,uuid[],uuid[],uuid,text)', $o$department_id = v_department, designation_id = null,
    buddy_id = null, secondary_buddy_id = null, reports_to_user_id = null, more_manager_ids = '{}', updated_by$o$, 'department_id = v_department, updated_by');
-- Exactly what was chosen: a Director's own store counts only when it is among it.
select pg_temp.patch_0676('public.org_scope_branch_ids(uuid,boolean)', $o$v_company boolean;$o$, 'v_company boolean; v_director boolean;');
select pg_temp.patch_0676('public.org_scope_branch_ids(uuid,boolean)', $o$  v_company := org_has_company_scope(p_profile_id);$o$, $n$  v_company := org_has_company_scope(p_profile_id);
  v_director := not v_company and org_is_director(p_profile_id);$n$);
select pg_temp.patch_0676('public.org_scope_branch_ids(uuid,boolean)', $o$(not p_manage and b.id = a.branch_id)$o$, '(not p_manage and not v_director and b.id = a.branch_id)');

-- ---------------------------------------------------------------------------------------------
-- 4. Deleting branches and departments
-- ---------------------------------------------------------------------------------------------
alter table public.departments add column removed_at timestamptz, add column removed_by uuid references public.user_profiles(id), add constraint departments_removed_inactive check (removed_at is null or not is_active);
alter table public.branches add column removed_at timestamptz, add column removed_by uuid references public.user_profiles(id), add constraint branches_removed_inactive check (removed_at is null or not is_active);
select pg_temp.patch_0676('public.save_department_with_audit_impl(uuid,jsonb)', $o$raise exception 'Department not accessible' using errcode='42501'; end if;$o$,
  $n$raise exception 'Department not accessible' using errcode='42501'; end if;
    if old_row.removed_at is not null then raise exception 'This department was deleted. Put it back first.' using errcode='P0002'; end if;$n$);
select pg_temp.patch_0676('public.save_department_with_audit_impl(uuid,jsonb)', $o$raise exception 'Department code already exists' using errcode='23505';$o$,
  $n$raise exception 'Department code already exists%', case when exists(select 1 from departments d where d.tenant_id=a.tenant_id and lower(d.code)=lower(v_code) and d.removed_at is not null) then ' on a deleted department. Put that one back, or use another code.' else '' end using errcode='23505';$n$);
select pg_temp.patch_0676('public.save_branch_with_audit_impl(uuid,jsonb)', $o$raise exception 'Branch not accessible' using errcode='42501'; end if;$o$,
  $n$raise exception 'Branch not accessible' using errcode='42501'; end if;
    if old_row.removed_at is not null then raise exception 'This branch was deleted. Put it back first.' using errcode='P0002'; end if;$n$);
select pg_temp.patch_0676('public.save_branch_with_audit_impl(uuid,jsonb)', $o$raise exception 'Branch code already exists' using errcode='23505';$o$,
  $n$raise exception 'Branch code already exists%', case when exists(select 1 from branches b where b.tenant_id=a.tenant_id and lower(b.code)=lower(v_code) and b.removed_at is not null) then ' on a deleted branch. Put that one back, or use another code.' else '' end using errcode='23505';$n$);

create function public.org_unit_manager() returns public.user_profiles language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := current_profile();
begin
  perform assert_module_enabled('users');
  if a.id is null or not current_profile_is_active() or not has_permission('organization.manage') then raise exception 'Organization management denied' using errcode = '42501'; end if;
  perform org_assert_company_config_write();
  return a;
end $$;
revoke all on function public.org_unit_manager() from public, anon, authenticated;

/* Hides a branch or department everywhere it can be chosen. Records keep it and its name. The people of a department get
   p_move_to first; the people of a branch are moved in Users, because their department and managers go with the branch. */
create function public.delete_org_unit_with_audit(p_kind text, p_id uuid, p_move_to uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare a user_profiles := public.org_unit_manager(); d departments; n departments; b branches; u user_profiles; v_new user_profiles; v_moved integer := 0; v_names text;
begin
  if p_kind = 'department' then
    select * into d from departments where id = p_id and tenant_id = a.tenant_id for update;
    if d.id is null then raise exception 'Department not found' using errcode = 'P0002'; end if;
    if d.removed_at is not null then return 0; end if;
    if exists (select 1 from user_profiles x where x.department_id = d.id and x.removed_at is null and x.account_status <> 'left') then
      if p_move_to is null then raise exception 'People are still in this department. Choose another one for them.' using errcode = '23503'; end if;
      -- A department carries permissions, so moving people is for whoever decides those.
      if not (has_permission('users.manage') and has_permission('permissions.manage')) then raise exception 'Only a Super Admin can move these people to another department' using errcode = '42501'; end if;
      select * into n from departments where id = p_move_to and tenant_id = a.tenant_id and is_active and removed_at is null and id <> d.id;
      if n.id is null then raise exception 'Choose an active department' using errcode = '22023'; end if;
      for u in select * from user_profiles x where x.department_id = d.id and x.removed_at is null and x.account_status <> 'left' order by x.employee_name for update loop
        if n.branch_id is not null and n.branch_id <> u.branch_id then raise exception '% works at another store than %', u.employee_name, n.name using errcode = '22023'; end if;
        begin
          update user_profiles set department_id = n.id, updated_by = a.id, updated_at = now() where id = u.id returning * into v_new;
        exception when others then raise exception '% could not be moved: %', u.employee_name, sqlerrm using errcode = '22023';
        end;
        insert into user_organization_history(tenant_id, user_profile_id, old_branch_id, new_branch_id, old_department_id, new_department_id, old_designation_id, new_designation_id, old_reports_to_user_id, new_reports_to_user_id, changed_by)
        values (u.tenant_id, u.id, u.branch_id, v_new.branch_id, u.department_id, v_new.department_id, u.designation_id, v_new.designation_id, u.reports_to_user_id, v_new.reports_to_user_id, a.id);
        insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
        values (u.tenant_id, a.id, 'user_updated', 'user_management', u.id, jsonb_build_object('department_id', u.department_id, 'department', d.name), jsonb_build_object('department_id', n.id, 'department', n.name));
        v_moved := v_moved + 1;
      end loop;
    end if;
    update departments set is_active = false, head_id = null, removed_at = now(), removed_by = a.id, updated_by = a.id, updated_at = now() where id = d.id;
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (a.tenant_id, a.id, 'department_deleted', 'user_management', d.id, to_jsonb(d), jsonb_build_object('people_moved', v_moved, 'moved_to', n.name));
    return v_moved;
  elsif p_kind = 'branch' then
    select * into b from branches where id = p_id and tenant_id = a.tenant_id for update;
    if b.id is null then raise exception 'Branch not found' using errcode = 'P0002'; end if;
    if b.removed_at is not null then return 0; end if;
    select string_agg(x.employee_name, ', ' order by x.employee_name) into v_names from user_profiles x where x.branch_id = b.id and x.removed_at is null and x.account_status <> 'left';
    if v_names is not null then raise exception 'Move its people to another branch in Users first: %', left(v_names, 300) using errcode = '23503'; end if;
    select string_agg(x.name, ', ' order by x.name) into v_names from departments x where x.branch_id = b.id and x.is_active;
    if v_names is not null then raise exception 'Delete its own departments first: %', left(v_names, 300) using errcode = '23503'; end if;
    update branches set is_active = false, manager_id = null, removed_at = now(), removed_by = a.id, updated_by = a.id, updated_at = now() where id = b.id;
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value) values (a.tenant_id, a.id, 'branch_deleted', 'user_management', b.id, to_jsonb(b), null);
    return 0;
  end if;
  raise exception 'Choose a branch or a department' using errcode = '22023';
end $$;

create function public.restore_org_unit_with_audit(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a user_profiles := public.org_unit_manager(); v_row jsonb;
begin
  if p_kind = 'department' then
    if exists (select 1 from departments d join branches b on b.id = d.branch_id where d.id = p_id and d.tenant_id = a.tenant_id and not b.is_active) then raise exception 'Put its branch back first' using errcode = '23503'; end if;
    update departments d set is_active = true, removed_at = null, removed_by = null, updated_by = a.id, updated_at = now() where id = p_id and tenant_id = a.tenant_id and removed_at is not null returning to_jsonb(d) into v_row;
  elsif p_kind = 'branch' then
    update branches b set is_active = true, removed_at = null, removed_by = null, updated_by = a.id, updated_at = now() where id = p_id and tenant_id = a.tenant_id and removed_at is not null returning to_jsonb(b) into v_row;
  end if;
  if v_row is null then raise exception 'This is not deleted' using errcode = 'P0002'; end if;
  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value) values (a.tenant_id, a.id, p_kind || '_restored', 'user_management', p_id, null, v_row);
end $$;
revoke all on function public.delete_org_unit_with_audit(text, uuid, uuid), public.restore_org_unit_with_audit(text, uuid) from public, anon;
grant execute on function public.delete_org_unit_with_audit(text, uuid, uuid), public.restore_org_unit_with_audit(text, uuid) to authenticated;
