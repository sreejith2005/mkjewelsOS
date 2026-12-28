-- 0655: Who can see each form (owner 2026-12-28).
--
-- A form in Forms Library, or an FMS workflow form, was offered to everybody whose role it names. Now it is for everyone, or only
-- for chosen departments and people:
--   form_audiences        one row per form (all its versions): whether everyone sees it. No row = everyone, as before.
--   form_audience_rules   a department or a person that is let in or left out.
-- What wins: the person's own rule, then their department's, then "everyone". The same rules are set from the form (Forms Library >
-- Versions & actions > Who can see it: a department, then the people in it) and from the person (Users > Form access).
--
-- - It is checked in the database: a form that is not for a person is not listed, cannot be opened from the library and cannot be
--   sent as a library form.
-- - Work is never blocked: a form on a task or an FMS step given to a person still opens for that work, and so do the forms
--   JewelOS opens after a call. The walk-in form has its own way in (CRM) and is not changed.
-- - People who manage forms (forms.manage) see every form: they build them. Nothing changes until a rule is saved.
set search_path = public, extensions;

create table form_audiences (
  tenant_id uuid not null references tenants(id) on delete cascade,
  family_id uuid not null,
  everyone boolean not null default true,
  updated_by uuid references user_profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, family_id)
);
create table form_audience_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  family_id uuid not null,
  department_id uuid references departments(id) on delete cascade,
  user_profile_id uuid references user_profiles(id) on delete cascade,
  visible boolean not null,
  foreign key (tenant_id, family_id) references form_audiences(tenant_id, family_id) on delete cascade,
  check (num_nonnulls(department_id, user_profile_id) = 1)
);
create unique index form_audience_rules_department on form_audience_rules(tenant_id, family_id, department_id) where department_id is not null;
create unique index form_audience_rules_person on form_audience_rules(tenant_id, family_id, user_profile_id) where user_profile_id is not null;
create index form_audience_rules_of_person on form_audience_rules(user_profile_id) where user_profile_id is not null;
alter table form_audiences enable row level security;
alter table form_audience_rules enable row level security;
revoke all on form_audiences, form_audience_rules from public, anon, authenticated, service_role;

-- The rule, in one place. p_without_own leaves the person's own rule out: what they would see by department.
create function form_seen_by(p_tenant uuid, p_family uuid, p_user uuid, p_department uuid, p_without_own boolean default false)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select r.visible from form_audience_rules r where not p_without_own and r.tenant_id = p_tenant and r.family_id = p_family and r.user_profile_id = p_user),
    (select r.visible from form_audience_rules r where r.tenant_id = p_tenant and r.family_id = p_family and r.department_id = p_department),
    (select a.everyone from form_audiences a where a.tenant_id = p_tenant and a.family_id = p_family), true)
$$;
create function form_seen_by_me(p_family uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('forms.manage') or form_seen_by(me.tenant_id, p_family, me.id, me.department_id) from current_profile() me
$$;
-- The forms JewelOS opens after a call (Calls > Settings, a calling list's own) are part of the caller's work.
create function form_opens_after_my_calls(p_template uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('crm.make_calls') and (
    exists (select 1 from customer.call_settings s where s.tenant_id = current_tenant_id() and s.interaction_form_id = p_template)
    or exists (select 1 from customer.call_lists_all l where l.tenant_id = current_tenant_id() and l.form_template_id = p_template))
$$;

create or replace function can_open_form_from_library(p_template_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select current_profile_is_active() and exists (
    select 1 from form_templates ft
    where ft.id=p_template_id and ft.tenant_id=current_tenant_id()
      and ft.lifecycle='published' and ft.is_active
      and (ft.library_visible or has_permission('forms.manage'))
      and current_role_level() in ('super_admin','admin','manager','crm','staff','doer','housekeeping')
      and (current_role_level() in ('super_admin','admin') or (ft.permissions->'roles') ? current_role_level()::text
           -- 0623: the CRM department's staff are Staff (0572 only renamed their stored role).
           or (current_role_level() = 'crm' and (ft.permissions->'roles') ? 'staff'))
      and org_definition_visible(ft.branch_id, ft.owner_franchise_group_id)
      -- 0655: for everyone, or for this person.
      and (form_seen_by_me(ft.family_id) or form_opens_after_my_calls(ft.id))
  );
$$;

-- The forms the signed-in person is not shown. A form they filled before stays readable under My submissions.
create function form_hidden_families()
returns uuid[] language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_module_enabled('forms_library');
  if not current_profile_is_active() or has_permission('forms.manage') then return '{}'::uuid[]; end if;
  return (select coalesce(array_agg(a.family_id order by a.family_id), '{}'::uuid[]) from form_audiences a
    where a.tenant_id = current_tenant_id() and not form_seen_by_me(a.family_id));
end $$;

-- ---------------------------------------------------------------------------------------------
-- From the form
-- ---------------------------------------------------------------------------------------------
create function form_audience_actor()
returns user_profiles language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := current_profile();
begin
  if a.id is null or not current_profile_is_active() or not has_permission('forms.manage') then
    raise exception 'Only people who manage forms can choose who sees them' using errcode = '42501'; end if;
  return a;
end $$;
-- The form's name; refused unless the person may manage it.
create function form_family_name(a user_profiles, p_family uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_name text;
begin
  select ft.name into v_name from form_templates ft where ft.tenant_id = a.tenant_id and ft.family_id = p_family
    and org_definition_manageable(ft.branch_id, ft.owner_franchise_group_id) order by (ft.lifecycle = 'published') desc, ft.version desc limit 1;
  if v_name is null then raise exception 'Form not found in your authorized scope' using errcode = '42501'; end if;
  return v_name;
end $$;
create function form_audience_json(p_tenant uuid, p_family uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('everyone', coalesce((select a.everyone from form_audiences a where a.tenant_id = p_tenant and a.family_id = p_family), true),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'visible', r.visible) order by d.name, d.id) from form_audience_rules r
      join departments d on d.id = r.department_id where r.tenant_id = p_tenant and r.family_id = p_family), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'visible', r.visible) order by u.employee_name, u.id) from form_audience_rules r
      join user_profiles u on u.id = r.user_profile_id where r.tenant_id = p_tenant and r.family_id = p_family), '[]'::jsonb))
$$;

create function form_audience_v1(p_family uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := form_audience_actor();
begin
  perform assert_module_enabled('forms_library');
  perform form_family_name(a, p_family);
  return form_audience_json(a.tenant_id, p_family) || jsonb_build_object('staff', (
    select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'people', g.people) order by g.name nulls last), '[]'::jsonb) from (
      select d.id, d.name, jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name, u.id) people
      from user_profiles u left join departments d on d.id = u.department_id
      where u.tenant_id = a.tenant_id and u.removed_at is null and u.account_status = 'active' and u.working_status not in ('inactive', 'resigned')
        and org_branch_visible(a.tenant_id, a.id, u.branch_id)
      group by d.id, d.name) g));
end $$;

-- Replaces the form's rules. Rules about people and departments the person cannot see are kept.
create function form_audience_save_v1(p_family uuid, p_everyone boolean, p_departments jsonb, p_people jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a user_profiles := form_audience_actor(); v_name text; v_old jsonb; v_new jsonb; item jsonb; v_id uuid; v_visible boolean; v_list text; v_seen uuid[];
begin
  perform assert_module_enabled('forms_library');
  v_name := form_family_name(a, p_family);
  if p_everyone is null or jsonb_typeof(coalesce(p_departments, '[]')) <> 'array' or jsonb_typeof(coalesce(p_people, '[]')) <> 'array'
     or jsonb_array_length(coalesce(p_departments, '[]')) > 300 or jsonb_array_length(coalesce(p_people, '[]')) > 2000 then
    raise exception 'The list is invalid' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('form_audience:' || a.tenant_id || p_family, 0));
  v_old := form_audience_json(a.tenant_id, p_family);
  insert into form_audiences(tenant_id, family_id, everyone, updated_by) values (a.tenant_id, p_family, p_everyone, a.id)
  on conflict (tenant_id, family_id) do update set everyone = excluded.everyone, updated_by = excluded.updated_by, updated_at = now();
  delete from form_audience_rules r where r.tenant_id = a.tenant_id and r.family_id = p_family and coalesce(
    (select d.branch_id is null or org_branch_visible(a.tenant_id, a.id, d.branch_id) from departments d where d.id = r.department_id),
    (select org_branch_visible(a.tenant_id, a.id, u.branch_id) from user_profiles u where u.id = r.user_profile_id), true);
  foreach v_list in array array['department', 'person'] loop
    v_seen := '{}';
    for item in select value from jsonb_array_elements(coalesce(case v_list when 'department' then p_departments else p_people end, '[]')) loop
      begin v_id := (item ->> 'id')::uuid; v_visible := (item ->> 'visible')::boolean;
      exception when others then raise exception 'The list is invalid' using errcode = '22023'; end;
      if v_id is null or v_visible is null or v_id = any (v_seen) then raise exception 'The list is invalid' using errcode = '22023'; end if;
      v_seen := v_seen || v_id;
      if v_list = 'department' then
        if not exists (select 1 from departments d where d.id = v_id and d.tenant_id = a.tenant_id and (d.branch_id is null or org_branch_visible(a.tenant_id, a.id, d.branch_id))) then
          raise exception 'Department is outside this scope' using errcode = '42501'; end if;
        insert into form_audience_rules(tenant_id, family_id, department_id, visible) values (a.tenant_id, p_family, v_id, v_visible);
      else
        if not exists (select 1 from user_profiles u where u.id = v_id and u.tenant_id = a.tenant_id and org_branch_visible(a.tenant_id, a.id, u.branch_id)) then
          raise exception 'Employee is outside this scope' using errcode = '42501'; end if;
        insert into form_audience_rules(tenant_id, family_id, user_profile_id, visible) values (a.tenant_id, p_family, v_id, v_visible);
      end if;
    end loop;
  end loop;
  v_new := form_audience_json(a.tenant_id, p_family);
  if v_new is distinct from v_old then
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (a.tenant_id, a.id, 'form_audience_saved', 'forms', p_family, v_old || jsonb_build_object('form', v_name), v_new || jsonb_build_object('form', v_name));
    perform emit_tenant_realtime_event(a.tenant_id, 'forms');
  end if;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- From the person: Users > Form access
-- ---------------------------------------------------------------------------------------------
create function form_access_person(a user_profiles, p_user uuid)
returns user_profiles language plpgsql stable security definer set search_path = public as $$
declare u user_profiles;
begin
  perform assert_module_enabled('users');
  perform assert_feature_enabled('users.forms');
  select * into u from user_profiles x where x.id = p_user and x.tenant_id = a.tenant_id and x.removed_at is null and org_branch_visible(a.tenant_id, a.id, x.branch_id);
  if u.id is null then raise exception 'Employee is outside this scope' using errcode = '42501'; end if;
  return u;
end $$;

-- Every current form, whether the person sees it, and whether that is their own setting. `shown`: listed in a library at all.
create function form_access_of_person_v1(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := form_audience_actor(); u user_profiles;
begin
  u := form_access_person(a, p_user);
  return jsonb_build_object('manages', permission_effective_for(u.id, 'forms.manage'), 'forms', coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.family_id, 'name', f.name, 'fms', f.fms, 'visible', form_seen_by(a.tenant_id, f.family_id, u.id, u.department_id),
      'usual', form_seen_by(a.tenant_id, f.family_id, u.id, u.department_id, true),
      'own', (select r.visible from form_audience_rules r where r.tenant_id = a.tenant_id and r.family_id = f.family_id and r.user_profile_id = u.id)) order by f.fms, lower(f.name), f.family_id)
    from (select ft.family_id, ft.name, coalesce((select p.placement = 'fms' from form_family_placements p where p.tenant_id = a.tenant_id and p.family_id = ft.family_id),
            exists (select 1 from fms_stages s join fms_flows w on w.id = s.fms_flow_id and w.tenant_id = a.tenant_id join form_templates v on v.id = s.form_template_id
              where v.family_id = ft.family_id and coalesce(s.planned_time_rule #>> '{questionnaire,origin}' in ('stage', 'copied'), false))) fms
          from form_templates ft where ft.tenant_id = a.tenant_id and ft.lifecycle = 'published' and ft.is_active
            and org_definition_visible(ft.branch_id, ft.owner_franchise_group_id)) f), '[]'::jsonb));
end $$;

-- Only the forms named are changed: visible true or false sets the person's own rule, null removes it (the form's own setting again).
create function form_access_save_v1(p_user uuid, p_choices jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare a user_profiles := form_audience_actor(); u user_profiles; item jsonb; v_family uuid; v_visible boolean; v_was boolean; v_changes jsonb := '[]'; v_name text;
begin
  u := form_access_person(a, p_user);
  if jsonb_typeof(coalesce(p_choices, 'null')) <> 'array' or jsonb_array_length(p_choices) > 500 then raise exception 'The list is invalid' using errcode = '22023'; end if;
  for item in select value from jsonb_array_elements(p_choices) loop
    begin v_family := (item ->> 'id')::uuid; v_visible := (item ->> 'visible')::boolean;
    exception when others then raise exception 'The list is invalid' using errcode = '22023'; end;
    v_name := form_family_name(a, v_family);
    perform pg_advisory_xact_lock(hashtextextended('form_audience:' || a.tenant_id || v_family, 0));
    v_was := null;
    select r.visible into v_was from form_audience_rules r where r.tenant_id = a.tenant_id and r.family_id = v_family and r.user_profile_id = u.id;
    if v_was is not distinct from v_visible then continue; end if;
    delete from form_audience_rules r where r.tenant_id = a.tenant_id and r.family_id = v_family and r.user_profile_id = u.id;
    if v_visible is not null then
      insert into form_audiences(tenant_id, family_id, everyone, updated_by) values (a.tenant_id, v_family, true, a.id) on conflict (tenant_id, family_id) do nothing;
      insert into form_audience_rules(tenant_id, family_id, user_profile_id, visible) values (a.tenant_id, v_family, u.id, v_visible);
    end if;
    v_changes := v_changes || jsonb_build_object('form', v_name, 'was', v_was, 'now', v_visible);
  end loop;
  if jsonb_array_length(v_changes) > 0 then
    insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, new_value)
    values (a.tenant_id, a.id, 'form_access_saved', 'forms', u.id, jsonb_build_object('employee', u.employee_name, 'changes', v_changes));
    perform emit_tenant_realtime_event(a.tenant_id, 'forms');
  end if;
  return jsonb_array_length(v_changes);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Developer Mode: Users > Form access is a part of its own (the whole list again, one row more)
-- ---------------------------------------------------------------------------------------------
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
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
    ('checklist_tasks.fms.handed_over', 'checklist_tasks.fms'),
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

revoke all on function form_seen_by(uuid, uuid, uuid, uuid, boolean), form_seen_by_me(uuid), form_opens_after_my_calls(uuid), form_audience_actor(),
  form_family_name(user_profiles, uuid), form_audience_json(uuid, uuid), form_access_person(user_profiles, uuid) from public, anon, authenticated, service_role;
revoke all on function form_hidden_families(), form_audience_v1(uuid), form_audience_save_v1(uuid, boolean, jsonb, jsonb), form_access_of_person_v1(uuid),
  form_access_save_v1(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function form_hidden_families(), form_audience_v1(uuid), form_audience_save_v1(uuid, boolean, jsonb, jsonb), form_access_of_person_v1(uuid),
  form_access_save_v1(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
