-- 0521: Home "Customise" also orders the sections (owner, 2026-12-09).
--
-- The order a person chose is kept beside the sections they hide, in the same
-- home_layout_preferences row (0519), read and written for oneself or, by a
-- permission manager, for someone else (home_layout_target). "Delegated by
-- you" and "Follow-ups for you" are now one Home card: the order uses
-- follow_ups for it; 'delegated' stays a valid hidden value so older saves
-- still read back. 0519's get_home_layout / save_home_layout stay unchanged
-- for clients that have not reloaded.
set search_path = public, extensions;

alter table public.home_layout_preferences
  add column section_order text[] not null default '{}';

create function public.get_home_layout_v2(p_profile uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  target user_profiles := home_layout_target(p_profile);
  row_value home_layout_preferences;
begin
  select * into row_value from home_layout_preferences where user_profile_id = target.id;
  return jsonb_build_object(
    'hidden', to_jsonb(coalesce(row_value.hidden_sections, '{}'::text[])),
    'order', to_jsonb(coalesce(row_value.section_order, '{}'::text[])));
end;
$$;

create function public.save_home_layout_v2(p_profile uuid, p_hidden text[], p_order text[])
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles := home_layout_target(p_profile);
  hidden text[] := coalesce(p_hidden, '{}'::text[]);
  section_order text[] := coalesce(p_order, '{}'::text[]);
  sections constant text[] := array['quick_delegation', 'my_tasks', 'attention', 'follow_ups', 'delegated', 'work', 'reports'];
  previous home_layout_preferences;
begin
  if array_position(hidden, null) is not null
     or exists (select 1 from unnest(hidden) k where k <> all (sections))
     or cardinality(hidden) <> (select count(distinct k) from unnest(hidden) k)
     or array_position(section_order, null) is not null
     or exists (select 1 from unnest(section_order) k where k <> all (sections))
     or cardinality(section_order) <> (select count(distinct k) from unnest(section_order) k) then
    raise exception 'Unknown or repeated Home section' using errcode = '22023';
  end if;
  select * into previous from home_layout_preferences where user_profile_id = target.id for update;
  if previous.user_profile_id is not null
     and (select array_agg(k order by k) from unnest(previous.hidden_sections) k) is not distinct from (select array_agg(k order by k) from unnest(hidden) k)
     and previous.section_order is not distinct from section_order then
    return;
  end if;
  insert into home_layout_preferences (user_profile_id, tenant_id, hidden_sections, section_order, updated_by, updated_at)
  values (target.id, target.tenant_id, hidden, section_order, actor.id, now())
  on conflict (user_profile_id) do update set hidden_sections = excluded.hidden_sections, section_order = excluded.section_order,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (target.tenant_id, actor.id, 'home_layout_saved', 'home', target.id,
    jsonb_build_object('hidden_sections', coalesce(previous.hidden_sections, '{}'::text[]), 'section_order', coalesce(previous.section_order, '{}'::text[])),
    jsonb_build_object('hidden_sections', hidden, 'section_order', section_order, 'employee_name', target.employee_name));
end;
$$;

revoke all on function public.get_home_layout_v2(uuid), public.save_home_layout_v2(uuid, text[], text[])
  from public, anon, authenticated, service_role;
grant execute on function public.get_home_layout_v2(uuid), public.save_home_layout_v2(uuid, text[], text[])
  to authenticated;
