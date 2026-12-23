-- 0608: Developer Mode switches every part of the app, not only its sections (owner request 2026-12-23).
--
-- Developer Mode could switch only whole sections (section_availability). Each part below a section now has its
-- own switch: CRM V1 and CRM V2 apart, each CRM page, each tab of a section, each Settings page. The parts and
-- their parents are packages/core/src/settings/featureRegistry.ts; feature_registry() below is the same list,
-- checked by featureRegistry.migration.test.ts.
--
-- * A part is open only when it, every part above it and its section are on (feature_enabled). Switching a section
--   or a CRM off closes everything in it and keeps the parts' own choices for when it comes back.
-- * The switches never grant or remove a permission, and Developer Mode's strip (developer_mode_enabled) does not
--   change them. People with developer_mode.manage keep every part open, as they keep every section, so the owner
--   can always reach Developer Mode and Permission management; neither is a part with a switch.
-- * The database refuses a part's own requests while it is off (assert_feature_enabled), for the functions in the
--   list at the end. A function that another open part also reads (the CRM dashboard for Reports, the call log for
--   the Calls home, Attendance's register for Reports) is not on it: only that part's screens close.
-- * get_section_availability() also returns feature_availability; older apps ignore it. The new
--   save_section_controls_with_audit() saves sections and parts together under the same version (PT409 when stale,
--   0605); the old save keeps working and leaves the parts as they are.

alter table public.tenant_section_controls
  add column if not exists feature_availability jsonb not null default '{}'::jsonb;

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
    ('attendance.salary', 'attendance'),
    ('attendance.setup', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.overview', 'marketing'),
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
    ('users.coordinators', 'users'),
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

comment on function public.feature_registry() is
  'Developer Mode parts and their parents; the same list as packages/core/src/settings/featureRegistry.ts (0608).';

-- Every part on, then the stored choices for parts that still exist.
create or replace function public.effective_feature_availability(p_stored jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(r.id, coalesce((coalesce(p_stored, '{}'::jsonb) ->> r.id)::boolean, true)), '{}'::jsonb)
    from public.feature_registry() r;
$$;

create or replace function public.validated_feature_availability(p_availability jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare v_key text;
begin
  if p_availability is null or jsonb_typeof(p_availability) <> 'object' then
    raise exception 'Feature availability must be an object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_availability) loop
    if not exists (select 1 from public.feature_registry() r where r.id = v_key) then
      raise exception 'Unknown feature: %', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(p_availability -> v_key) <> 'boolean' then
      raise exception 'Feature availability values must be boolean' using errcode = '22023';
    end if;
  end loop;
  return public.effective_feature_availability(p_availability);
end $$;

-- Whether a part is open for the caller's company: its own switch, every part above it and its section.
-- A name that is not a part is treated as a section (module_enabled), so an unknown name is open.
create or replace function public.feature_enabled(p_feature text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_avail jsonb; v_id text := p_feature; v_parent text; v_depth integer := 0;
begin
  select c.feature_availability into v_avail from tenant_section_controls c where c.tenant_id = current_tenant_id();
  v_avail := coalesce(v_avail, '{}'::jsonb);
  loop
    select r.parent into v_parent from feature_registry() r where r.id = v_id;
    if not found then return module_enabled(v_id); end if;
    if coalesce((v_avail ->> v_id)::boolean, true) = false then return false; end if;
    v_id := v_parent;
    v_depth := v_depth + 1;
    if v_depth > 8 then return module_enabled(v_id); end if;
  end loop;
end $$;

-- The same rules as assert_module_enabled: no signed-in person (service work, cron) and inactive profiles are left
-- to the function's own checks, and developer_mode.manage keeps every part open.
create or replace function public.assert_feature_enabled(p_feature text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_profile user_profiles;
begin
  if auth.uid() is null then return; end if;
  v_profile := current_profile();
  if v_profile.id is null or not current_profile_is_active() then return; end if;
  if feature_enabled(p_feature) or permission_effective_for(v_profile.id, 'developer_mode.manage') then return; end if;
  raise exception 'This part of the app is currently unavailable' using errcode = '42501',
    hint = 'It has been switched off in Developer Mode.';
end $$;

create or replace function public.get_section_availability()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare a user_profiles; c tenant_section_controls;
begin
  a := assert_reporting_actor();
  select * into c from tenant_section_controls where tenant_id = a.tenant_id;
  return jsonb_build_object(
    'developer_mode_enabled', coalesce(c.developer_mode_enabled, false),
    'settings_version', coalesce(c.settings_version, 0),
    'section_availability', default_section_availability() || coalesce(c.section_availability, '{}'::jsonb),
    'feature_availability', effective_feature_availability(c.feature_availability)
  );
end $$;

create or replace function public.save_section_controls_with_audit(
  p_developer_mode_enabled boolean,
  p_section_availability jsonb,
  p_feature_availability jsonb,
  p_expected_version integer,
  p_request_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare a user_profiles; c tenant_section_controls; v_old jsonb; v_sections jsonb; v_features jsonb; v_replay jsonb;
begin
  a := assert_reporting_actor();
  if not has_permission('developer_mode.manage') then
    raise exception 'Section controls denied' using errcode = '42501';
  end if;
  if p_developer_mode_enabled is null or p_expected_version is null or p_expected_version < 0 or p_request_key is null then
    raise exception 'Developer mode, version, and request key are required' using errcode = '22023';
  end if;
  v_sections := validated_section_availability(p_section_availability);
  v_features := validated_feature_availability(p_feature_availability);

  select result into v_replay from settings_mutation_keys
    where tenant_id = a.tenant_id and actor_id = a.id and operation = 'section_controls' and request_key = p_request_key;
  if v_replay is not null then return v_replay; end if;

  select * into c from tenant_section_controls where tenant_id = a.tenant_id for update;
  if c.tenant_id is null then
    if p_expected_version <> 0 then raise exception 'Section controls changed; refresh and retry' using errcode = 'PT409'; end if;
    insert into tenant_section_controls(tenant_id, developer_mode_enabled, section_availability, feature_availability, settings_version, updated_by)
    values(a.tenant_id, p_developer_mode_enabled, v_sections, v_features, 1, a.id)
    returning * into c;
    v_old := jsonb_build_object('developer_mode_enabled', false, 'section_availability', default_section_availability(),
      'feature_availability', effective_feature_availability('{}'::jsonb), 'settings_version', 0);
  else
    if c.settings_version <> p_expected_version then raise exception 'Section controls changed; refresh and retry' using errcode = 'PT409'; end if;
    v_old := jsonb_build_object('developer_mode_enabled', c.developer_mode_enabled, 'section_availability', c.section_availability,
      'feature_availability', effective_feature_availability(c.feature_availability), 'settings_version', c.settings_version);
    update tenant_section_controls set developer_mode_enabled = p_developer_mode_enabled, section_availability = v_sections,
      feature_availability = v_features, settings_version = settings_version + 1, updated_at = now(), updated_by = a.id
      where tenant_id = a.tenant_id returning * into c;
  end if;

  v_replay := jsonb_build_object('developer_mode_enabled', c.developer_mode_enabled,
    'section_availability', default_section_availability() || c.section_availability,
    'feature_availability', effective_feature_availability(c.feature_availability), 'settings_version', c.settings_version);
  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values(a.tenant_id, a.id, 'section_availability_saved', 'developer_controls', a.tenant_id, v_old, v_replay || jsonb_build_object('request_key', p_request_key));
  insert into settings_mutation_keys(tenant_id, actor_id, operation, request_key, result)
    values(a.tenant_id, a.id, 'section_controls', p_request_key, v_replay);
  return v_replay;
end $$;

revoke all on function public.feature_registry() from public, anon;
revoke all on function public.effective_feature_availability(jsonb) from public, anon;
revoke all on function public.validated_feature_availability(jsonb) from public, anon;
revoke all on function public.feature_enabled(text) from public, anon;
revoke all on function public.assert_feature_enabled(text) from public, anon;
revoke all on function public.save_section_controls_with_audit(boolean, jsonb, jsonb, integer, uuid) from public, anon;
grant execute on function public.feature_registry() to authenticated, service_role;
grant execute on function public.effective_feature_availability(jsonb) to authenticated, service_role;
grant execute on function public.validated_feature_availability(jsonb) to authenticated, service_role;
grant execute on function public.feature_enabled(text) to authenticated, service_role;
grant execute on function public.assert_feature_enabled(text) to authenticated, service_role;
grant execute on function public.save_section_controls_with_audit(boolean, jsonb, jsonb, integer, uuid) to authenticated;

-- The functions a part owns alone: each first checks its part. CRM pages apply to both CRMs' wrappers (crm_v1_ in
-- CRM V1; crm_v2_ and crm_ in CRM V2, 0566) and Calls' to every CRM's call_ wrappers. The check goes in at the top
-- of the body, before a CRM wrapper's refusal handler, so a closed part is not logged as a security event (0558).
-- A later migration that regenerates one of these functions must keep its check (supabase/tests/0608).
create table if not exists public.feature_gated_functions (
  function_name text primary key,
  feature_id text not null
);
comment on table public.feature_gated_functions is
  'Functions that refuse requests while their Developer Mode part is off (0608); checked by pgTAP 0608.';
alter table public.feature_gated_functions enable row level security;
revoke all on public.feature_gated_functions from public, anon, authenticated;

do $migration$
declare
  g record;
  f record;
  v_src text;
  v_new text;
  v_store text;
  v_prefix text;
  v_feature text;
  v_count integer := 0;
begin
  delete from public.feature_gated_functions;
  for g in
    select * from (values
      ('crm', 'walkin_cancel', 'walkin'), ('crm', 'walkin_entry', 'walkin'), ('crm', 'walkin_queue', 'walkin'),
      ('crm', 'walkin_reassign', 'walkin'), ('crm', 'walkin_register', 'walkin'), ('crm', 'walkin_save_draft', 'walkin'),
      ('crm', 'walkin_submit', 'walkin'), ('crm', 'walkin_take_over', 'walkin'), ('crm', 'form_binding_save', 'walkin'),
      ('crm', 'referrals', 'referrals'), ('crm', 'add_referrals', 'referrals'),
      ('crm', 'clients', 'clients'),
      ('crm', 'gifts', 'gifts'), ('crm', 'gift_lookup', 'gifts'), ('crm', 'gift_resolve', 'gifts'), ('crm', 'gift_save', 'gifts'),
      ('calls', 'call_follow_ups', 'calls.follow_ups'),
      ('calls', 'call_performance', 'calls.team'),
      ('calls', 'call_lists', 'calls.lists'), ('calls', 'call_list_items', 'calls.lists'), ('calls', 'call_list_save', 'calls.lists'),
      ('calls', 'call_list_add', 'calls.lists'), ('calls', 'call_list_assign', 'calls.lists'), ('calls', 'call_upload', 'calls.lists'),
      ('calls', 'call_insights', 'calls.insights'), ('calls', 'call_insights_setup', 'calls.insights'),
      ('plain', 'save_notification_policy_v1', 'notifications.reminders'),
      ('plain', 'save_notification_template', 'notifications.templates'),
      ('plain', 'save_notification_rule', 'notifications.rules'),
      ('plain', 'set_notification_rule_enabled', 'notifications.rules'),
      ('plain', 'list_notification_delivery_logs', 'notifications.logs'),
      ('plain', 'query_studio_run', 'reports.query_studio'),
      ('plain', 'query_studio_save_with_audit', 'reports.query_studio'),
      ('plain', 'query_studio_delete_with_audit', 'reports.query_studio'),
      ('plain', 'attendance_setup', 'attendance.setup'), ('plain', 'attendance_settings_save', 'attendance.setup'),
      ('plain', 'attendance_location_save', 'attendance.setup'), ('plain', 'attendance_location_remove', 'attendance.setup'),
      ('plain', 'attendance_holiday_save', 'attendance.setup'), ('plain', 'attendance_holiday_remove', 'attendance.setup'),
      ('plain', 'attendance_approver_save', 'attendance.setup'), ('plain', 'attendance_approver_remove', 'attendance.setup'),
      ('plain', 'attendance_start_save', 'attendance.setup'), ('plain', 'attendance_face_mode_save', 'attendance.setup'),
      ('plain', 'attendance_people_enrol', 'attendance.setup'), ('plain', 'attendance_person_save', 'attendance.setup'),
      ('plain', 'attendance_people', 'attendance.setup'),
      ('plain', 'attendance_salary', 'attendance.salary'), ('plain', 'attendance_salary_publish', 'attendance.salary'),
      ('plain', 'attendance_payslips', 'attendance.salary'),
      ('plain', 'save_tenant_settings_with_audit', 'settings.organization')
    ) as t(kind, name, part)
  loop
    for v_store, v_prefix in
      select * from (values ('v1', 'crm_v1_'), ('v2', 'crm_v2_'), ('v2', 'crm_'), ('-', '')) as s(store, prefix)
       where (g.kind = 'plain' and s.store = '-') or (g.kind <> 'plain' and s.store <> '-')
    loop
      v_feature := case g.kind when 'crm' then 'crm.' || v_store || '.' || g.part else g.part end;
      if not exists (select 1 from public.feature_registry() r where r.id = v_feature) then
        raise exception '0608: % is not a Developer Mode part', v_feature;
      end if;
      for f in
        select p.oid, l.lanname from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
         where n.nspname = 'public' and p.proname = v_prefix || g.name
      loop
        if f.lanname <> 'plpgsql' then raise exception '0608: % is not plpgsql', f.oid::regprocedure; end if;
        insert into public.feature_gated_functions(function_name, feature_id) values (v_prefix || g.name, v_feature)
          on conflict (function_name) do update set feature_id = excluded.feature_id;
        if (select p.prosrc from pg_proc p where p.oid = f.oid) ~ 'assert_feature_enabled\(' then continue; end if;
        v_src := pg_get_functiondef(f.oid);
        v_new := regexp_replace(v_src, '(\$function\$.*?\mbegin\M)',
          '\1' || E'\n  perform public.assert_feature_enabled(''' || v_feature || ''');', 'i');
        if v_new = v_src then raise exception '0608: no body start found in %', f.oid::regprocedure; end if;
        execute v_new;
        v_count := v_count + 1;
      end loop;
    end loop;
  end loop;
  if exists (select 1 from public.feature_gated_functions where function_name like 'crm_v1_%') is not true then
    raise exception '0608: no CRM V1 function was found';
  end if;
  raise notice '0608: % functions check their Developer Mode part', v_count;
end
$migration$;

notify pgrst, 'reload schema';
