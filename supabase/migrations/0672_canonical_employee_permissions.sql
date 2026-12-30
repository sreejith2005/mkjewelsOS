-- The audience view already excludes archived profiles. Apply the same
-- archival boundary to the Users tab and direct permission reads and writes.
do $migration$
declare
  spec record;
  body text;
begin
  for spec in select * from (values
    ('public.get_permission_admin_context()', $old$where p.tenant_id = a.tenant_id), '[]'::jsonb)$old$,
      $new$where p.tenant_id = a.tenant_id and p.removed_at is null), '[]'::jsonb)$new$),
    ('public.get_user_access_breakdown(uuid)', $old$if t.id is null or t.tenant_id <> a.tenant_id then$old$,
      $new$if t.id is null or t.tenant_id <> a.tenant_id or t.removed_at is not null then$new$),
    ('public.save_user_access_with_audit(uuid,jsonb,text)', $old$if t.id is null or t.tenant_id <> a.tenant_id then$old$,
      $new$if t.id is null or t.tenant_id <> a.tenant_id or t.removed_at is not null then$new$)
  ) as patches(signature, old_text, new_text)
  loop
    body := pg_get_functiondef(spec.signature::regprocedure);
    if (length(body) - length(replace(body, spec.old_text, ''))) / length(spec.old_text) <> 1 then
      raise exception 'Employee permission contract changed: %', spec.signature;
    end if;
    execute replace(body, spec.old_text, spec.new_text);
  end loop;
end
$migration$;

-- Both pairs were verified against the roster and their dependent records.
-- The older profiles have only reporting-history links. Preserve the archived
-- UUIDs and original audit records; point the reporting history at the
-- canonical identity. Suganiya's duplicate is already archived and merged.
with pairs as (
  select source.id as source_id, canonical.id as canonical_id, source.tenant_id
  from (values ('MK0022', 'MK0077'), ('MK0024', 'MK0078')) as mapping(source_code, canonical_code)
  join public.user_profiles source on source.employee_code = mapping.source_code
  join public.user_profiles canonical on canonical.employee_code = mapping.canonical_code
  where source.tenant_id = canonical.tenant_id and source.branch_id = canonical.branch_id
    and source.department_id = canonical.department_id and source.employee_name = canonical.employee_name
    and source.first_name is not null and source.last_name is not null
    and (source.first_name, source.last_name) = (canonical.first_name, canonical.last_name)
    and source.removed_at is null and canonical.removed_at is null
    and source.account_status = 'inactive' and canonical.account_status = 'inactive'
    and source.working_status = 'resigned' and canonical.working_status = 'resigned'
    and not source.is_login_enabled and not canonical.is_login_enabled
    and source.personal_mobile is null and source.personal_email is null
    and not exists (select 1 from public.task_assignees t where t.user_profile_id = source.id)
    and not exists (select 1 from public.pc_responsibilities r where r.coordinator_id = source.id)
    and not exists (select 1 from public.user_permission_overrides r where r.user_profile_id = source.id)
), archived as (
  update public.user_profiles p set removed_at = now(), updated_at = now()
  from pairs where p.id = pairs.source_id
  returning p.id as source_id, pairs.canonical_id, p.tenant_id
), history as (
  select h.id, h.old_reports_to_user_id, h.new_reports_to_user_id, old_manager.source_id as old_source,
    new_manager.source_id as new_source, old_manager.canonical_id as old_canonical, new_manager.canonical_id as new_canonical
  from public.user_organization_history h
  left join archived old_manager on old_manager.source_id = h.old_reports_to_user_id
  left join archived new_manager on new_manager.source_id = h.new_reports_to_user_id
  where old_manager.source_id is not null or new_manager.source_id is not null
), moved as (
  update public.user_organization_history h
  set old_reports_to_user_id = coalesce(history.old_canonical, h.old_reports_to_user_id),
      new_reports_to_user_id = coalesce(history.new_canonical, h.new_reports_to_user_id)
  from history where h.id = history.id
  returning h.id, history.old_source, history.new_source
)
insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
select a.tenant_id, 'employee_duplicate_merged', 'user_management', a.source_id,
  jsonb_build_object('source_profile_id', a.source_id,
    'old_manager_history_ids', coalesce((select jsonb_agg(m.id order by m.id) from moved m where m.old_source = a.source_id), '[]'::jsonb),
    'new_manager_history_ids', coalesce((select jsonb_agg(m.id order by m.id) from moved m where m.new_source = a.source_id), '[]'::jsonb)),
  jsonb_build_object('canonical_profile_id', a.canonical_id)
from archived a;
