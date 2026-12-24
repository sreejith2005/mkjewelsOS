-- 0610: Attendance is one section for everyone, and Developer Mode shows it once (owner 2026-12-24).
--
-- After 0609 Availability's screens were inside Attendance, but its section kept its own Developer Mode switch and
-- some people were still kept out of Attendance. The owner's decisions: "attendance will be for all", and Developer
-- Mode must follow the app, so a merged section shows only once.
--
-- * Availability is a part of Attendance: module_enabled('availability') also needs Attendance on, like the legacy
--   ids (fms_tasks, task_evidence, delegation_tasks). The client keeps the same pairs in SECTION_PARENT
--   (packages/core/src/permissions/catalog.ts; sectionParents.migration.test.ts compares them). Availability's own
--   switch, no longer shown in Developer Mode, is set back on so a hidden "off" cannot close Working status or Leave;
--   Developer Mode's Attendance switch and its parts (Working status, Leave) decide now.
-- * Attendance is switched on for every company where it was off.
-- * Opening Attendance (attendance.view) is allowed for everyone: denials for a person, designation or department and
--   role settings that turned it off are removed. Each removed or changed setting is kept in audit_logs
--   (action attendance_opened_for_everyone) so it can be read back. Checking in (attendance.check_in), the team
--   register, review, setup and payroll keep their own settings: seeing Attendance does not let anyone check in or see
--   others.

create or replace function public.module_enabled(p_page text)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select coalesce((f.a ->> p_page)::boolean, true)
    and coalesce((f.a ->> case p_page
      when 'fms_tasks' then 'fms_builder'
      when 'task_evidence' then 'task_templates'
      when 'delegation_tasks' then 'checklist_tasks'
      when 'availability' then 'attendance'
      else p_page end)::boolean, true)
  from (select default_section_availability()
    || coalesce((select c.section_availability from tenant_section_controls c where c.tenant_id = current_tenant_id()), '{}'::jsonb) as a) f;
$function$;

-- Developer Mode: Attendance on, Availability's hidden switch back on; a new version so open Developer Mode pages
-- reload instead of saving over it (PT409).
with changed as (
  select c.tenant_id, c.section_availability as old_value
    from public.tenant_section_controls c
   where coalesce((c.section_availability ->> 'attendance')::boolean, true) = false
      or coalesce((c.section_availability ->> 'availability')::boolean, true) = false
     for update
), updated as (
  update public.tenant_section_controls c
     set section_availability = c.section_availability || '{"attendance": true, "availability": true}'::jsonb,
         settings_version = c.settings_version + 1, updated_at = now()
    from changed
   where c.tenant_id = changed.tenant_id
  returning c.tenant_id, c.section_availability
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select u.tenant_id, null, 'attendance_opened_for_everyone', 'developer_controls', u.tenant_id,
       jsonb_build_object('section_availability', ch.old_value), jsonb_build_object('section_availability', u.section_availability)
  from updated u join changed ch on ch.tenant_id = u.tenant_id;

-- Permissions: nobody is kept out of Attendance.
with removed as (
  delete from public.user_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'person', 'user_profile_id', user_profile_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with removed as (
  delete from public.designation_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'designation', 'designation_id', designation_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with removed as (
  delete from public.department_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'department', 'department_id', department_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with changed as (
  update public.role_permissions set is_allowed = true
   where permission_key = 'attendance.view' and not is_allowed
  returning tenant_id, jsonb_build_object('level', 'role', 'user_role', user_role, 'is_allowed', false) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": true}'::jsonb from changed;

update public.permission_catalog
   set default_roles = array['super_admin', 'admin', 'manager', 'hr', 'crm', 'staff', 'doer', 'housekeeping']::user_role[]
 where key = 'attendance.view';

notify pgrst, 'reload schema';
