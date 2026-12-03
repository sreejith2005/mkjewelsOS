-- Opt in company owners who use the Director task picker while retaining their
-- existing Super Admin role and organization scope.
alter table public.user_preferences
  add column task_director_picker_enabled boolean not null default false;

create function public.task_uses_director_assignee_picker(p_actor public.user_profiles)
returns boolean
language sql stable set search_path = public as $$
  select org_is_director(p_actor.id) or (
    p_actor.user_role = 'super_admin' and exists (
      select 1 from user_preferences pref
      where pref.user_profile_id = p_actor.id and pref.tenant_id = p_actor.tenant_id
        and pref.task_director_picker_enabled
    )
  );
$$;

revoke all on function public.task_uses_director_assignee_picker(public.user_profiles)
  from public, anon, authenticated, service_role;

create or replace function public.get_task_assignee_preferences()
returns table(is_director boolean, pinned_user_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  pinned uuid;
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active task author is required' using errcode = '42501';
  end if;

  -- Keep the existing RPC field name for installed clients.
  is_director := task_uses_director_assignee_picker(actor);
  if is_director then
    select pref.task_pinned_assignee_id into pinned
    from user_preferences pref
    where pref.user_profile_id = actor.id and pref.tenant_id = actor.tenant_id;

    if pinned is not null and task_author_recipient_eligible(pinned) then
      pinned_user_id := pinned;
    end if;
  end if;
  return next;
end;
$$;

create or replace function public.save_task_assignee_pin(p_user_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  pref user_preferences;
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() or not task_uses_director_assignee_picker(actor) then
    raise exception 'Active director is required to pin an assignee' using errcode = '42501';
  end if;
  if p_user_id is not null then
    perform assert_task_assignment_targets(array[p_user_id]);
    insert into user_preferences (tenant_id, user_profile_id, updated_by)
    values (actor.tenant_id, actor.id, actor.id)
    on conflict (user_profile_id) do nothing;
  end if;

  select * into pref from user_preferences
  where tenant_id = actor.tenant_id and user_profile_id = actor.id
  for update;
  if pref.id is null or pref.task_pinned_assignee_id is not distinct from p_user_id then
    return;
  end if;

  update user_preferences
  set task_pinned_assignee_id = p_user_id, updated_by = actor.id,
      updated_at = now(), record_version = record_version + 1
  where id = pref.id;

  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'task_assignee_pin_saved', 'tasks', pref.id,
    jsonb_build_object('pinned_user_id', pref.task_pinned_assignee_id),
    jsonb_build_object('pinned_user_id', p_user_id));
end;
$$;
