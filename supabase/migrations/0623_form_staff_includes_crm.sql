-- 0623: a form for "Staff" includes the CRM department again (owner incident 2026-12-25, INSTAGRAM ASSIGNEE FORM).
--
-- Root cause (checked on production): migration 0572 (2026-12-16) moved every Staff member of a CRM department to the
-- stored role `crm` ("show it as Staff"), but a form's "Who can use this form" list kept naming only `staff`. So a CRM
-- employee could still see INSTAGRAM ASSIGNEE FORM (roles ["staff"]) and was offered its workflow (can_start_fms_flow
-- treats `crm` as Staff), yet submitting failed with "The form is outside the caller Forms Library scope": all 8 CRM
-- people were refused, 0 allowed. The same applies to every form saved as "Staff" only.
--
--   * can_open_form_from_library: a form for Staff is also for the CRM department's staff (role `crm`), as before 0572.
--     A form for "CRM department" alone stays CRM-only. Nothing else changes: tenant, published and active version,
--     library visibility, franchise/branch scope and Super Admin/Admin rules are as they were.
--   * list_fms_form_starters offers a workflow only when the caller may also fill its first form from the Library, so
--     the workflow choice, the preview and the save always agree (no workflow is shown that the save then refuses).
--   * form_library_fillable_ids(): the forms the caller may fill from the Library, so the Forms page shows "Fill form"
--     only where the save will accept it (a form readable through history or assigned work is not offered).
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0623: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

select pg_temp.swap('public.can_open_form_from_library(uuid)',
$o$      and (current_role_level() in ('super_admin','admin') or (ft.permissions->'roles') ? current_role_level()::text)$o$,
$n$      and (current_role_level() in ('super_admin','admin') or (ft.permissions->'roles') ? current_role_level()::text
           -- 0623: the CRM department's staff are Staff (0572 only renamed their stored role).
           or (current_role_level() = 'crm' and (ft.permissions->'roles') ? 'staff'))$n$);

select pg_temp.swap('public.list_fms_form_starters(uuid)',
$o$    and can_start_fms_flow(f.id,coalesce(f.branch_id,a.branch_id),coalesce(f.department_id,a.department_id));$o$,
$n$    and can_start_fms_flow(f.id,coalesce(f.branch_id,a.branch_id),coalesce(f.department_id,a.department_id))
    -- 0623: offered only when the save will also accept the form from the Library.
    and can_open_form_from_library(p_form_template_id);$n$);

create function public.form_library_fillable_ids() returns uuid[]
language plpgsql stable security definer set search_path = public as $$
begin
  perform assert_module_enabled('forms_library');
  if not current_profile_is_active() then return '{}'::uuid[]; end if;
  return (select coalesce(array_agg(ft.id order by ft.id), '{}'::uuid[]) from form_templates ft
           where ft.tenant_id = current_tenant_id() and ft.lifecycle = 'published' and ft.is_active
             and can_open_form_from_library(ft.id));
end $$;
revoke all on function public.form_library_fillable_ids() from public, anon;
grant execute on function public.form_library_fillable_ids() to authenticated;
comment on function public.form_library_fillable_ids() is 'Migration 0623: forms the caller may fill from the Forms Library (the same check the save uses).';
