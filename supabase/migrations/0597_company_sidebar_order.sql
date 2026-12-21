-- Sidebar order is now a company setting. Keep existing personal preference
-- data for history and retire its write endpoint.
alter table public.tenant_section_controls
  add column sidebar_order text[] not null default '{}';

create function public.get_company_sidebar_order()
returns text[]
language plpgsql stable security definer set search_path = public
as $$
declare
  actor user_profiles := company_interface_actor();
begin
  return coalesce(
    (select sidebar_order from tenant_section_controls where tenant_id = actor.tenant_id),
    '{}'::text[]
  );
end;
$$;

create function public.save_company_sidebar_order(p_order text[], p_expected_order text[])
returns text[]
language plpgsql security definer set search_path = public
as $$
declare
  actor user_profiles := company_interface_actor();
  previous text[];
  section_keys constant text[] := array[
    'home', 'dashboard', 'crm', 'crm_v2', 'checklist_tasks', 'task_templates',
    'fms_builder', 'fms_tasks', 'forms_library', 'users', 'availability',
    'reports', 'dropdown_master', 'ask_kiara', 'settings', 'sales_recording',
    'marketing', 'attendance', 'calls'
  ];
begin
  if actor.user_role <> 'super_admin'::user_role then
    raise exception 'Only the Super Admin can change the company sidebar' using errcode = '42501';
  end if;

  if p_order is null or p_expected_order is null or coalesce(array_ndims(p_order), 1) <> 1
     or cardinality(p_order) > cardinality(section_keys)
     or exists (select 1 from unnest(p_order) as entry(key) where key is null or key <> all(section_keys))
     or cardinality(p_order) <> (select count(distinct key) from unnest(p_order) as entry(key)) then
    raise exception 'Invalid sidebar order' using errcode = '22023';
  end if;

  insert into tenant_section_controls (tenant_id) values (actor.tenant_id)
  on conflict (tenant_id) do nothing;

  select sidebar_order into strict previous from tenant_section_controls
  where tenant_id = actor.tenant_id for update;

  if previous = p_order then
    return previous;
  end if;
  if previous <> p_expected_order then
    raise exception 'The company sidebar changed. Reopen it and try again.' using errcode = '40001';
  end if;

  update tenant_section_controls set sidebar_order = p_order where tenant_id = actor.tenant_id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'company_sidebar_order_saved', 'settings', actor.tenant_id,
    jsonb_build_object('sidebar_order', previous), jsonb_build_object('sidebar_order', p_order));

  return p_order;
end;
$$;

revoke execute on function public.save_sidebar_order(text[]) from authenticated;
revoke all on function public.get_company_sidebar_order(), public.save_company_sidebar_order(text[], text[])
  from public, anon, authenticated, service_role;
grant execute on function public.get_company_sidebar_order(), public.save_company_sidebar_order(text[], text[]) to authenticated;

notify pgrst, 'reload schema';
