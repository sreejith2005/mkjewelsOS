-- 0674: deleting dropdown options and seeing where each is used; several week offs; several managers; holidays for some people;
-- Task Control without its Templates tab (owner 2026-12-30).
--
-- 1. Dropdown Master: dropdown_usage(list) says where each option is used and by whom. Deleting an option hides it everywhere
--    and keeps the row (removed_at), so answers and history still show its name; it can be put back. People who have a
--    designation are moved to another one first; a designation named in a setting is refused until it is taken out there.
-- 2. Week off: user_profiles.week_off holds any number of days. "saturday" is every Saturday, "saturday:1,3" the first and
--    third of the month. week_off_on() is the one rule and every reader asks it.
-- 3. Reports to: user_profiles.more_manager_ids beside reports_to_user_id, the main one. All of them count for who may see a
--    person as their manager; work that needs one manager (coverage, verification) still goes to the main one.
-- 4. Holidays: for everyone, one store, or chosen departments and people. A department without some of its people, and people
--    without their department, are both possible. New people of a department get its holidays.
-- 5. Task Control > Assigned replaces Templates: a person's list has their switched-off tasks, and people who are no longer
--    active but still have tasks are listed apart.
-- Additive for the published web version: functions keep their names and arguments, answers gain fields.
set search_path = public, extensions;

create function pg_temp.patch_0674(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0674: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Dropdown Master
-- ---------------------------------------------------------------------------------------------
alter table public.dropdown_masters add column removed_at timestamptz, add column removed_by uuid references public.user_profiles (id) on delete set null;

-- Switching an option on again puts a deleted one back.
select pg_temp.patch_0674('public.protect_dropdown_master_identity()', $o$begin
  if tg_op = 'UPDATE' and$o$, $n$begin
  if tg_op = 'UPDATE' and new.is_active and old.removed_at is not null then new.removed_at := null; new.removed_by := null; end if;
  if tg_op = 'UPDATE' and$n$);
-- Adding an option that was deleted earlier brings it back instead of refusing the code.
select pg_temp.patch_0674('public.change_dropdown_with_audit(text,uuid,text,text,text,integer,boolean)', $o$      p_sort_order, p_is_active, v_actor.id, v_actor.id
    ) returning * into v_new;$o$, $n$      p_sort_order, p_is_active, v_actor.id, v_actor.id
    ) on conflict (tenant_id, master_type, value) do update set label = excluded.label, sort_order = excluded.sort_order, is_active = excluded.is_active,
      removed_at = null, removed_by = null, updated_by = excluded.updated_by, updated_at = now() where dropdown_masters.removed_at is not null
    returning * into v_new;
    if v_new.id is null then raise exception 'duplicate key value violates unique constraint "dropdown_masters_tenant_id_master_type_value_key"' using errcode = '23505'; end if;$n$);
select pg_temp.patch_0674('public.create_dropdown_list_with_audit(text,jsonb)', 'where master_type = v_type and (tenant_id is null', 'where master_type = v_type and removed_at is null and (tenant_id is null');
select pg_temp.patch_0674('public.create_dropdown_list_with_audit(text,jsonb)', $o$v_option->>'value', v_index, true, v_actor.id, v_actor.id);$o$,
  $n$v_option->>'value', v_index, true, v_actor.id, v_actor.id)
    on conflict (tenant_id, master_type, value) do update set label = excluded.label, sort_order = excluded.sort_order, is_active = true, removed_at = null, removed_by = null, updated_by = excluded.updated_by, updated_at = now();$n$);

create function public.dropdown_manager() returns public.user_profiles language plpgsql stable security definer set search_path = public as $$
declare a user_profiles;
begin
  perform public.assert_module_enabled('dropdown_master');
  select * into a from current_profile() where auth_user_id = auth.uid();
  if a.id is null or not current_profile_is_active() or not has_permission('dropdowns.manage') then raise exception 'Dropdown Master is not available to you' using errcode = '42501'; end if;
  return a;
end $$;

-- Codes the app itself is written around.
create function public.dropdown_list_fixed(p_master_type text) returns boolean language sql immutable set search_path = '' as $$
  select p_master_type in ('task_priority', 'task_status', 'working_status', 'week_off')
$$;

-- Settings that name a designation: it cannot go while one of them does.
create function public.designation_settings(p_designation uuid) returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when exists (select 1 from official_numbers where designation_id = p_designation and removed_at is null) then 'Users > Official numbers' end,
    case when exists (select 1 from attendance.check_in_skips where designation_id = p_designation and (to_day is null or to_day >= attendance.today())) then 'Attendance > Setup > Rules > Does not check in' end,
    case when exists (select 1 from attendance.salary_access where designation_id = p_designation) then 'Attendance > Salary > Who sees salary' end,
    case when exists (select 1 from designation_daily_checklists where designation_id = p_designation and is_active) then 'Settings > Daily checklists' end], null)
$$;
revoke all on function public.dropdown_manager(), public.dropdown_list_fixed(text), public.designation_settings(uuid) from public, anon, authenticated;

-- Where each option of a list is used: people, tasks, leave, and answers in forms (a number, never the answers).
create function public.dropdown_usage(p_master_type text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := public.dropdown_manager(); v_answers jsonb := '{}';
begin
  select coalesce(jsonb_object_agg(q.answer, q.uses), '{}') into v_answers from (
    select x.answer, jsonb_agg(jsonb_build_object('area', 'Answers in ' || x.form, 'count', x.n) order by x.form) as uses from (
      select v.answer, t.name as form, count(distinct s.id) as n
        from form_fields f join form_templates t on t.id = f.form_template_id and t.tenant_id = a.tenant_id
        join form_submissions s on s.form_template_id = t.id
        cross join lateral (select jsonb_array_elements_text(case jsonb_typeof(s.data -> f.field_key) when 'array' then s.data -> f.field_key when 'string' then jsonb_build_array(s.data -> f.field_key) else '[]'::jsonb end) as answer) v
       where f.option_source = 'dropdown_master' and f.dropdown_master_type = p_master_type
       group by 1, 2) x group by 1) q;
  return jsonb_build_object('fixed', public.dropdown_list_fixed(p_master_type), 'options', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id,
        'people', case when p_master_type = 'designation' then coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'place', concat_ws(' · ', d.name, b.name), 'active', u.account_status = 'active') order by u.employee_name)
            from user_profiles u left join departments d on d.id = u.department_id left join branches b on b.id = u.branch_id
           where u.designation_id = m.id and u.tenant_id = a.tenant_id and u.removed_at is null and u.account_status <> 'left' and org_branch_visible(a.tenant_id, a.id, u.branch_id)), '[]'::jsonb) end,
        'settings', case when p_master_type = 'designation' then to_jsonb(public.designation_settings(m.id)
            || case when exists (select 1 from designation_permission_overrides o where o.designation_id = m.id) then array['Permission management'] else '{}'::text[] end) else '[]'::jsonb end,
        'uses', coalesce(v_answers -> m.value, '[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object('area', y.area, 'count', y.n)) from (
            select 'Repeating tasks and duties' as area, count(*) as n from task_templates where p_master_type = 'task_category' and category_id = m.id
            union all select 'Tasks', count(*) from task_instances where p_master_type = 'task_category' and category_id = m.id and deleted_at is null
            union all select 'Resignations', count(*) from resignations where p_master_type = 'resignation_reason' and resignation_reason_id = m.id
            union all select 'Leave requests', count(*) from leave_requests where p_master_type = 'leave_type' and tenant_id = a.tenant_id and leave_type in (m.value, m.label)
            union all select 'Users', count(*) from user_profiles u where p_master_type = 'week_off' and u.tenant_id = a.tenant_id and u.removed_at is null and u.account_status <> 'left'
              and exists (select 1 from unnest(u.week_off) w where lower(split_part(w, ':', 1)) = lower(m.value))) y where y.n > 0), '[]'::jsonb)))
      from dropdown_masters m where m.master_type = p_master_type and (m.tenant_id = a.tenant_id or m.tenant_id is null)), '[]'::jsonb));
end $$;

create function public.delete_dropdown_option_with_audit(p_id uuid, p_move_to uuid default null) returns integer language plpgsql security definer set search_path = public as $$
declare a user_profiles := public.dropdown_manager(); m dropdown_masters; n dropdown_masters; v_settings text[]; u user_profiles; v_new user_profiles; v_moved integer := 0;
begin
  perform org_assert_company_config_write();
  select * into m from dropdown_masters where id = p_id and tenant_id = a.tenant_id for update;
  if m.id is null then raise exception 'Dropdown item not found' using errcode = 'P0002'; end if;
  if m.removed_at is not null then return 0; end if;
  if public.dropdown_list_fixed(m.master_type) then raise exception 'JewelOS needs this option, so it cannot be deleted' using errcode = '23514'; end if;
  if m.master_type = 'designation' then
    v_settings := public.designation_settings(m.id);
    if cardinality(v_settings) > 0 then raise exception '% is still named in: %. Take it out there first.', m.label, array_to_string(v_settings, ', ') using errcode = '23503'; end if;
    if exists (select 1 from user_profiles x where x.designation_id = m.id and x.removed_at is null and x.account_status <> 'left') then
      if p_move_to is null then raise exception 'People still have this designation. Choose another one for them.' using errcode = '23503'; end if;
      -- A designation carries permissions, so moving people is for whoever decides those.
      if not (has_permission('users.manage') and has_permission('permissions.manage')) then raise exception 'Only a Super Admin can give these people another designation' using errcode = '42501'; end if;
      select * into n from dropdown_masters where id = p_move_to and master_type = 'designation' and tenant_id = a.tenant_id and is_active and removed_at is null and id <> m.id;
      if n.id is null then raise exception 'Choose an active designation' using errcode = '22023'; end if;
      for u in select * from user_profiles x where x.designation_id = m.id and x.removed_at is null and x.account_status <> 'left' order by x.employee_name for update loop
        begin
          update user_profiles set designation_id = n.id, updated_by = a.id, updated_at = now() where id = u.id returning * into v_new;
        exception when others then raise exception '% could not be moved: %', u.employee_name, sqlerrm using errcode = '22023';
        end;
        insert into user_organization_history(tenant_id, user_profile_id, old_branch_id, new_branch_id, old_department_id, new_department_id, old_designation_id, new_designation_id, old_reports_to_user_id, new_reports_to_user_id, changed_by)
        values (u.tenant_id, u.id, u.branch_id, v_new.branch_id, u.department_id, v_new.department_id, u.designation_id, v_new.designation_id, u.reports_to_user_id, v_new.reports_to_user_id, a.id);
        insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
        values (u.tenant_id, a.id, 'user_updated', 'user_management', u.id, jsonb_build_object('designation_id', u.designation_id, 'designation', m.label), jsonb_build_object('designation_id', n.id, 'designation', n.label));
        v_moved := v_moved + 1;
      end loop;
    end if;
  end if;
  update dropdown_masters set is_active = false, removed_at = now(), removed_by = a.id, updated_by = a.id, updated_at = now() where id = m.id;
  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'dropdown_deleted', 'dropdown_master', m.id, to_jsonb(m), jsonb_build_object('people_moved', v_moved, 'moved_to', n.label));
  return v_moved;
end $$;

-- A whole list, only when neither the app nor a form in use needs it.
create function public.delete_dropdown_list_with_audit(p_master_type text) returns integer language plpgsql security definer set search_path = public as $$
declare a user_profiles := public.dropdown_manager(); v_forms text; v_count integer;
begin
  perform org_assert_company_config_write();
  if public.dropdown_list_fixed(p_master_type) or exists (select 1 from dropdown_master_categories c where c.category_key = p_master_type and c.is_system) then
    raise exception 'This list is part of JewelOS. Delete its options instead.' using errcode = '23514';
  end if;
  select string_agg(distinct t.name, ', ') into v_forms from form_fields f join form_templates t on t.id = f.form_template_id
   where t.tenant_id = a.tenant_id and f.option_source = 'dropdown_master' and f.dropdown_master_type = p_master_type and t.lifecycle::text <> 'archived';
  if v_forms is not null then raise exception 'These forms still use this list: %', v_forms using errcode = '23503'; end if;
  update dropdown_masters set is_active = false, removed_at = now(), removed_by = a.id, updated_by = a.id, updated_at = now() where tenant_id = a.tenant_id and master_type = p_master_type and removed_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'List not found' using errcode = 'P0002'; end if;
  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value) values (a.tenant_id, a.id, 'dropdown_list_deleted', 'dropdown_master', null, jsonb_build_object('master_type', p_master_type, 'options', v_count));
  return v_count;
end $$;
revoke all on function public.dropdown_usage(text), public.delete_dropdown_option_with_audit(uuid, uuid), public.delete_dropdown_list_with_audit(text) from public, anon;
grant execute on function public.dropdown_usage(text), public.delete_dropdown_option_with_audit(uuid, uuid), public.delete_dropdown_list_with_audit(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Week off
-- ---------------------------------------------------------------------------------------------
create function public.week_off_on(p_week_off text[], p_day date) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from unnest(p_week_off) w
    where lower(btrim(split_part(w, ':', 1))) = lower(to_char(p_day, 'FMday'))
      and (position(':' in w) = 0 or ((extract(day from p_day)::integer + 6) / 7)::text = any (string_to_array(split_part(w, ':', 2), ','))))
$$;
grant execute on function public.week_off_on(text[], date) to authenticated, service_role;

create or replace function public.is_user_week_off_on_date(p_user_profile_id uuid, p_target_date date) returns boolean language sql stable set search_path = public as $$
  select coalesce((select public.week_off_on(up.week_off, p_target_date) from public.user_profiles up where up.id = p_user_profile_id), false)
$$;
select pg_temp.patch_0674('public.is_user_available_for_task(uuid,date)', $o$and not exists (
        select 1
        from unnest(up.week_off) day_name
        where lower(btrim(day_name)) = lower(btrim(to_char(p_target_date, 'Day')))
      )$o$, 'and not public.week_off_on(up.week_off, p_target_date)');
select pg_temp.patch_0674('attendance.is_week_off(uuid,date)', $o$lower(to_char(p_day, 'FMday')) = any (select lower(btrim(w)) from unnest(u.week_off) w)$o$, 'public.week_off_on(u.week_off, p_day)');
select pg_temp.patch_0674('public.reconcile_changed_week_off()', $o$lower(to_char(v_date,'FMDay'))<>all(new.week_off)$o$, 'not public.week_off_on(new.week_off, v_date)');
select pg_temp.patch_0674('public.reconcile_changed_week_off()', $o$lower(to_char(v_date,'FMDay'))=any(new.week_off)$o$, 'public.week_off_on(new.week_off, v_date)');
select pg_temp.patch_0674('public.get_my_daily_checklist_status()', $o$v_weekday = any(coalesce(a.week_off, '{}'::text[]))$o$, 'public.week_off_on(a.week_off, v_date)');
select pg_temp.patch_0674('public.acknowledge_daily_checklist_with_audit(uuid,integer,uuid[])', $o$v_weekday = any(coalesce(a.week_off, '{}'::text[]))$o$, 'public.week_off_on(a.week_off, v_date)');
-- A leaver keeps the week off they had, whatever it is.
do $$ declare s regprocedure;
begin
  select p.oid::regprocedure into strict s from pg_proc p where p.proname = 'submit_resignation_with_audit' and p.pronamespace = 'public'::regnamespace;
  perform pg_temp.patch_0674(s::text, 'dm.value = requested.value', $n$lower(dm.value) = lower(split_part(requested.value, ':', 1))$n$);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Reports to several people
-- ---------------------------------------------------------------------------------------------
alter table public.user_profiles add column more_manager_ids uuid[] not null default '{}';
alter table public.user_profiles add constraint user_profiles_more_managers check (cardinality(more_manager_ids) <= 5 and not (id = any (more_manager_ids)));

create or replace function public.is_reporting_descendant(p_manager_id uuid, p_candidate_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  with recursive tree(id) as (
    select id from user_profiles where reports_to_user_id = p_manager_id or p_manager_id = any (more_manager_ids)
    union
    select child.id from user_profiles child join tree parent on child.reports_to_user_id = parent.id or parent.id = any (child.more_manager_ids)
  ) select exists (select 1 from tree where id = p_candidate_id);
$$;

-- The main manager is never listed twice; when they go, the next one becomes the main one. Someone who left has none.
create function public.keep_managers() returns trigger language plpgsql set search_path = public as $$
begin
  if new.removed_at is not null or new.account_status = 'left' then new.more_manager_ids := '{}'; return new; end if;
  if new.reports_to_user_id is null and cardinality(new.more_manager_ids) > 0 then
    new.reports_to_user_id := new.more_manager_ids[1];
  end if;
  new.more_manager_ids := array_remove(new.more_manager_ids, new.reports_to_user_id);
  return new;
end $$;
create trigger user_profiles_keep_managers before insert or update of reports_to_user_id, more_manager_ids, removed_at, account_status on public.user_profiles for each row execute function public.keep_managers();
create function public.forget_manager() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update user_profiles set more_manager_ids = array_remove(more_manager_ids, old.id) where old.id = any (more_manager_ids);
  return null;
end $$;
create trigger user_profiles_manager_left after update of removed_at, account_status on public.user_profiles for each row
  when ((new.removed_at is not null and old.removed_at is null) or (new.account_status = 'left' and old.account_status <> 'left')) execute function public.forget_manager();
create trigger user_profiles_manager_deleted after delete on public.user_profiles for each row execute function public.forget_manager();
revoke all on function public.keep_managers(), public.forget_manager() from public, anon, authenticated;

select pg_temp.patch_0674('public.update_user_profile_with_audit(uuid,jsonb)', $o$v_week_off text[]; v_username text;$o$, $n$v_week_off text[]; v_username text; v_more uuid[];$n$);
select pg_temp.patch_0674('public.update_user_profile_with_audit(uuid,jsonb)', $o$'first_name','last_name','username']<>'{}'::jsonb$o$, $n$'first_name','last_name','username','more_manager_ids']<>'{}'::jsonb$n$);
select pg_temp.patch_0674('public.update_user_profile_with_audit(uuid,jsonb)', $o$jsonb_array_length(p_changes->'week_off')>1
      or exists(select 1 from jsonb_array_elements(p_changes->'week_off') day(value)
        where jsonb_typeof(day.value)<>'string' or lower(btrim(day.value#>>'{}')) not in
        ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')) then
      raise exception 'Week off must be one weekday or no week off' using errcode='22023';$o$, $n$jsonb_array_length(p_changes->'week_off')>7
      or exists(select 1 from jsonb_array_elements(p_changes->'week_off') day(value)
        where jsonb_typeof(day.value)<>'string' or lower(btrim(day.value#>>'{}')) !~ '^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(:[1-5](,[1-5]){0,4})?$')
      or (select count(*)<>count(distinct lower(split_part(btrim(day.value#>>'{}'),':',1))) from jsonb_array_elements(p_changes->'week_off') day(value)) then
      raise exception 'Choose each week off day once, every week or in chosen weeks of the month' using errcode='22023';$n$);
select pg_temp.patch_0674('public.update_user_profile_with_audit(uuid,jsonb)', $o$else v_old.reports_to_user_id end;
$o$, $n$else v_old.reports_to_user_id end;
  if p_changes?'more_manager_ids' then
    if jsonb_typeof(p_changes->'more_manager_ids')<>'array' then raise exception 'Reports-to list is invalid' using errcode='22023'; end if;
    select coalesce(array_agg(x.id order by x.n),'{}') into v_more from (select value::uuid as id, min(ordinality) as n from jsonb_array_elements_text(p_changes->'more_manager_ids') with ordinality group by 1) x where x.id is distinct from v_manager;
    if cardinality(v_more)>5 then raise exception 'Choose at most six people' using errcode='22023'; end if;
    if exists(select 1 from unnest(v_more) m where m=v_old.id or is_reporting_descendant(v_old.id,m)) then raise exception 'Reporting hierarchy cannot contain a cycle' using errcode='23514'; end if;
    if exists(select 1 from unnest(v_more) m where not m=any(v_old.more_manager_ids) and not exists(select 1 from user_profiles where id=m and tenant_id=v_old.tenant_id and account_status='active')) then raise exception 'Reports-to user is invalid or inactive' using errcode='23503'; end if;
  else v_more:=v_old.more_manager_ids; end if;
$n$);
select pg_temp.patch_0674('public.update_user_profile_with_audit(uuid,jsonb)', 'reports_to_user_id=v_manager,is_login_enabled=case', 'reports_to_user_id=v_manager,more_manager_ids=v_more,is_login_enabled=case');
select pg_temp.patch_0674('public.save_director_with_audit(uuid,uuid[],uuid[],uuid,text)', 'reports_to_user_id = null, updated_by', $n$reports_to_user_id = null, more_manager_ids = '{}', updated_by$n$);
select pg_temp.patch_0674('public.create_kiara_escalation(uuid)', 'select v_actor.reports_to_user_id as id', 'select v_actor.reports_to_user_id as id
    union all select unnest(v_actor.more_manager_ids)');

-- ---------------------------------------------------------------------------------------------
-- 4. Holidays for some
-- ---------------------------------------------------------------------------------------------
alter table attendance.holidays add column department_ids uuid[] not null default '{}', add column person_ids uuid[] not null default '{}', add column except_ids uuid[] not null default '{}',
  add constraint holidays_one_scope check (branch_id is null or (department_ids = '{}' and person_ids = '{}')), add constraint holidays_except check (except_ids = '{}' or department_ids <> '{}');
drop index attendance.holidays_day_idx;
create unique index holidays_day_idx on attendance.holidays (tenant_id, day, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)) where department_ids = '{}' and person_ids = '{}';

create function attendance.holiday_applies(h attendance.holidays, u public.user_profiles) returns boolean language sql immutable set search_path = '' as $$
  select case when h.department_ids = '{}' and h.person_ids = '{}' then h.branch_id is null or h.branch_id = u.branch_id
    else u.id = any (h.person_ids) or (coalesce(u.department_id = any (h.department_ids), false) and not u.id = any (h.except_ids)) end
$$;
revoke all on function attendance.holiday_applies(attendance.holidays, public.user_profiles) from public, anon, authenticated;
select pg_temp.patch_0674('attendance.holiday_name(uuid,date)', '(h.branch_id is null or h.branch_id = u.branch_id)', 'attendance.holiday_applies(h, u)');
select pg_temp.patch_0674('public.attendance_home()', '(h.branch_id is null or h.branch_id = a.branch_id)', 'attendance.holiday_applies(h, a)');
select pg_temp.patch_0674('public.attendance_setup()', $o$'branch_id', h.branch_id, 'branch', b.name) order by h.day)$o$, $n$'branch_id', h.branch_id, 'branch', b.name, 'department_ids', to_jsonb(h.department_ids), 'person_ids', to_jsonb(h.person_ids), 'except_ids', to_jsonb(h.except_ids)) order by h.day)$n$);

create function public.attendance_holiday_set(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_id uuid := nullif(p ->> 'id', '')::uuid; v_old attendance.holidays; v_new attendance.holidays; v_filter uuid[] := public.org_my_branch_filter();
  v_branch uuid := nullif(p ->> 'branch_id', '')::uuid; v_departments uuid[]; v_people uuid[]; v_except uuid[]; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  perform public.assert_feature_enabled('attendance.setup');
  perform public.assert_json_keys(p, array['id', 'day', 'name', 'branch_id', 'department_ids', 'person_ids', 'except_ids', 'some'], 'holiday');
  if char_length(v_name) not between 2 and 80 then raise exception 'Give the holiday a name' using errcode = '22023'; end if;
  if nullif(p ->> 'day', '') is null then raise exception 'Choose a day' using errcode = '22023'; end if;
  if v_branch is not null and not exists (select 1 from public.branches b where b.id = v_branch and b.tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_departments from jsonb_array_elements_text(coalesce(p -> 'department_ids', '[]')) x;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_people from jsonb_array_elements_text(coalesce(p -> 'person_ids', '[]')) x;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_except from jsonb_array_elements_text(coalesce(p -> 'except_ids', '[]')) x where v_departments <> '{}';
  -- "Some people" with nobody chosen must never become a holiday for everyone.
  if coalesce((p ->> 'some')::boolean, false) and v_departments = '{}' and v_people = '{}' then raise exception 'Choose at least one department or person' using errcode = '22023'; end if;
  if v_id is not null then
    select * into v_old from attendance.holidays where id = v_id and tenant_id = a.tenant_id for update;
    if v_old.id is null then raise exception 'Holiday not found' using errcode = 'P0002'; end if;
  end if;
  if exists (select 1 from unnest(v_departments) d where not d = any (coalesce(v_old.department_ids, '{}')) and not exists (select 1 from public.departments x where x.id = d and x.tenant_id = a.tenant_id and (v_filter is null or x.branch_id = any (v_filter)))) then
    raise exception 'This department is outside your scope' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_people || v_except) u where not u = any (coalesce(v_old.person_ids || v_old.except_ids, '{}')) and not attendance.can_see(a, u, 'attendance.manage')) then
    raise exception 'This person is outside your scope' using errcode = '42501';
  end if;
  if v_id is null then
    insert into attendance.holidays (tenant_id, day, name, branch_id, department_ids, person_ids, except_ids, created_by) values (a.tenant_id, (p ->> 'day')::date, v_name, v_branch, v_departments, v_people, v_except, a.id) returning * into v_new;
  else
    update attendance.holidays set day = (p ->> 'day')::date, name = v_name, branch_id = v_branch, department_ids = v_departments, person_ids = v_people, except_ids = v_except where id = v_id returning * into v_new;
  end if;
  perform attendance.audit(a, case when v_id is null then 'attendance_holiday_added' else 'attendance_holiday_changed' end, v_new.id, case when v_id is not null then to_jsonb(v_old) end, to_jsonb(v_new));
  return v_new.id;
exception when unique_violation then raise exception 'There is already a holiday on that day' using errcode = '23505';
end $$;
revoke all on function public.attendance_holiday_set(jsonb) from public, anon;
grant execute on function public.attendance_holiday_set(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Task Control > Assigned
-- ---------------------------------------------------------------------------------------------
-- Switched off, or over: repeating tasks of a person that no longer make work but can be switched on, changed or deleted.
create function public.task_assignment_off_v1(p_tenant uuid, p_person uuid default null)
returns table(person_id uuid, item_id uuid, title text, schedule_kind text, recurrence_rule text, starts_on date, planned_time time, due_time time, is_active boolean)
language sql stable security definer set search_path = public as $$
  select t.default_assignee_user_id, t.id, t.title, t.schedule_kind, t.recurrence_rule, t.starts_on, t.planned_time, t.due_time, coalesce(t.is_active, false)
    from task_templates_live t
   where t.tenant_id = p_tenant and t.default_assignee_type = 'specific_user' and t.default_assignee_user_id is not null and (p_person is null or t.default_assignee_user_id = p_person)
     and t.assignment_status = 'assigned' and t.task_type in ('checklist', 'delegation') and t.schedule_kind <> 'as_required'
     and (not coalesce(t.is_active, false) or coalesce(to_date(substring(t.recurrence_rule from 'UNTIL=([0-9]{8})'), 'YYYYMMDD') < (now() at time zone 'Asia/Kolkata')::date, false))
     and (t.schedule_kind <> 'one_time' or not exists (select 1 from task_instances i where i.task_template_id = t.id))
$$;
revoke all on function public.task_assignment_off_v1(uuid, uuid) from public, anon, authenticated;
select pg_temp.patch_0674('public.get_person_task_list_v1(uuid)', $o$where r.shown or not v_own), '[]'::jsonb));$o$, $n$where r.shown or not v_own), '[]'::jsonb),
    'off', case when p_user is not null and a.user_role in ('super_admin', 'admin') then coalesce((
      select jsonb_agg(to_jsonb(r) - 'person_id' order by r.title, r.item_id) from task_assignment_off_v1(a.tenant_id, u.id) r), '[]'::jsonb) else '[]'::jsonb end);$n$);
select pg_temp.patch_0674('public.get_task_assignments_v1()', $o$and (a.user_role <> 'manager' or u.branch_id = a.branch_id)), '[]'::jsonb));$o$, $n$and (a.user_role <> 'manager' or u.branch_id = a.branch_id)), '[]'::jsonb),
    -- People who are switched off or have left and still have tasks: their work is waiting to be given to somebody.
    'former', coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch_id', u.branch_id, 'branch', b.name, 'department_id', u.department_id, 'department', d.name,
        'recurring', c.recurring, 'one_time', c.one_time, 'as_needed', c.as_needed, 'can_receive', false) order by u.employee_name, u.id)
      from user_profiles u left join branches b on b.id = u.branch_id left join departments d on d.id = u.department_id
      join (select r.person_id, count(*) filter (where r.kind = 'recurring') recurring, count(*) filter (where r.kind = 'one_time') one_time, count(*) filter (where r.kind = 'as_needed') as_needed
        from task_assignment_rows_v1(a.tenant_id) r group by 1) c on c.person_id = u.id
     where u.tenant_id = a.tenant_id and u.removed_at is null and not employee_in_roster(u, false) and org_branch_visible(a.tenant_id, a.id, u.branch_id)
       and (a.user_role <> 'manager' or u.branch_id = a.branch_id)), '[]'::jsonb));$n$);
-- The parts of Developer Mode, without Task Control > Templates.
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
  values
    ('home.check_in', 'home'),
    ('home.team_check_in', 'home'),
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
    ('checklist_tasks.fms.handed_over', 'checklist_tasks.fms'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.assigned', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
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
    ('calls.diagnostics', 'calls'),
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
    ('sales_recording.actions', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
    ('users.forms', 'users'),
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
