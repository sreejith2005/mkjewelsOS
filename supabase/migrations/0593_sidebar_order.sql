alter table public.user_preferences
  add column sidebar_order text[] not null default '{}';

-- Only the signed-in employee can change this preference. The existing table
-- policy already limits reads to that active employee and tenant.
create function public.save_sidebar_order(p_order text[])
returns text[]
language plpgsql security definer set search_path = public
as $$
declare
  actor user_profiles := current_profile();
  preference user_preferences;
  section_keys constant text[] := array[
    'home', 'dashboard', 'crm', 'crm_v2', 'checklist_tasks', 'task_templates',
    'fms_builder', 'fms_tasks', 'forms_library', 'users', 'availability',
    'reports', 'dropdown_master', 'ask_kiara', 'settings', 'sales_recording',
    'marketing', 'attendance', 'calls'
  ];
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active account required' using errcode = '42501';
  end if;

  if p_order is null or coalesce(array_ndims(p_order), 1) <> 1
     or cardinality(p_order) > cardinality(section_keys)
     or exists (select 1 from unnest(p_order) as entry(key) where key is null or key <> all(section_keys))
     or cardinality(p_order) <> (select count(distinct key) from unnest(p_order) as entry(key)) then
    raise exception 'Invalid sidebar order' using errcode = '22023';
  end if;

  insert into user_preferences (tenant_id, user_profile_id, updated_by)
  values (actor.tenant_id, actor.id, actor.id)
  on conflict (user_profile_id) do nothing;

  select * into strict preference from user_preferences
  where user_profile_id = actor.id and tenant_id = actor.tenant_id
  for update;

  if preference.sidebar_order = p_order then
    return preference.sidebar_order;
  end if;

  update user_preferences
  set sidebar_order = p_order, updated_by = actor.id, updated_at = now(),
      record_version = record_version + 1
  where id = preference.id;

  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'sidebar_order_saved', 'settings', preference.id,
    jsonb_build_object('sidebar_order', preference.sidebar_order),
    jsonb_build_object('sidebar_order', p_order));

  return p_order;
end;
$$;

revoke all on function public.save_sidebar_order(text[]) from public, anon, authenticated, service_role;
grant execute on function public.save_sidebar_order(text[]) to authenticated;
