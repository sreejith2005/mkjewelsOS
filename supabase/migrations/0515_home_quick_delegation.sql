-- Home quick delegation (feat/executive-task-command-center).
--
-- Each leader keeps their own ordered list of up to 20 people on Home, with a
-- microphone beside each name. Recording and task creation reuse what exists:
-- the interpret-task-voice Edge Function produces a draft and the author
-- confirms it through create_delegation_task_with_audit. This migration only
-- stores the pinned list.
--
-- Authorization: the list is offered on the same terms as voice assignment
-- (tasks.voice_assign, default Super Admin/Admin/Manager/HR) inside the Tasks
-- section. Every pinned person must be a valid task recipient for the actor
-- (assert_task_assignment_targets). A person who later leaves or becomes
-- inactive stays in the table but is never returned.
--
-- The table has no client grants. It is read and written only through the two
-- SECURITY DEFINER functions below, which resolve the actor with
-- current_profile() and write an audit_logs row in the same transaction.
--
-- Separate from user_preferences.task_pinned_assignee_id (0495/0499), which is
-- the single pinned person inside the Director task picker and is unchanged.
set search_path = public, extensions;

create table public.home_pinned_employees (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  owner_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  pinned_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  position smallint not null check (position between 0 and 19),
  created_at timestamptz not null default now(),
  constraint home_pinned_employees_owner_person_key unique (owner_profile_id, pinned_profile_id),
  constraint home_pinned_employees_owner_position_key unique (owner_profile_id, position)
);

create index home_pinned_employees_pinned_idx on public.home_pinned_employees(pinned_profile_id);
create index home_pinned_employees_tenant_idx on public.home_pinned_employees(tenant_id);

alter table public.home_pinned_employees enable row level security;
revoke all on public.home_pinned_employees from public, anon, authenticated;
grant all on public.home_pinned_employees to service_role;

-- One rule for "may use Home quick delegation", shared by both functions.
create function public.home_quick_delegation_actor()
returns public.user_profiles
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() or not has_permission('tasks.voice_assign') then
    raise exception 'Quick delegation is not authorized' using errcode = '42501';
  end if;
  return actor;
end;
$$;
revoke all on function public.home_quick_delegation_actor() from public, anon, authenticated, service_role;

-- The caller's pinned people in their saved order, with the labels Home shows.
-- in_progress_scope mirrors get_employee_task_progress (0382): Super Admin,
-- Admin and HR see the whole company, a Manager only their own branch. Home
-- shows counts only where it is true, so a pinned person outside that scope is
-- never shown as having zero work.
create function public.get_home_pinned_employees()
returns table(
  user_profile_id uuid,
  employee_name text,
  branch_id uuid,
  branch_name text,
  department_id uuid,
  department_name text,
  designation text,
  "position" integer,
  in_progress_scope boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := home_quick_delegation_actor();
begin
  return query
  select u.id,
    coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.employee_name)::text,
    u.branch_id, b.name::text, u.department_id, d.name::text, des.label::text,
    p.position::integer,
    (actor.user_role in ('super_admin', 'admin', 'hr')
      or (actor.user_role = 'manager' and u.branch_id = actor.branch_id))
  from home_pinned_employees p
  join user_profiles u on u.id = p.pinned_profile_id
  join branches b on b.id = u.branch_id
  left join departments d on d.id = u.department_id
  left join dropdown_masters des on des.id = u.designation_id and des.master_type = 'designation'
  where p.owner_profile_id = actor.id and p.tenant_id = actor.tenant_id
    and task_author_recipient_eligible(u.id)
  order by p.position;
end;
$$;

-- Replaces the caller's whole list in one call, so pin, unpin and reorder are
-- one audited contract. An unchanged list writes nothing.
create function public.save_home_pinned_employees(p_user_ids uuid[])
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := home_quick_delegation_actor();
  requested uuid[] := coalesce(p_user_ids, '{}'::uuid[]);
  previous uuid[];
begin
  if cardinality(requested) > 20 then
    raise exception 'Pin at most 20 people' using errcode = '22023';
  end if;
  if array_position(requested, null) is not null then
    raise exception 'A pinned person is missing' using errcode = '22023';
  end if;
  if (select count(distinct id) from unnest(requested) r(id)) <> cardinality(requested) then
    raise exception 'A person can be pinned only once' using errcode = '22023';
  end if;
  if cardinality(requested) > 0 then
    perform assert_task_assignment_targets(requested);
  end if;

  -- Two saves from the same person (two tabs) apply one after the other.
  perform pg_advisory_xact_lock(hashtextextended('home_pinned_employees:' || actor.id::text, 0));

  select coalesce(array_agg(p.pinned_profile_id order by p.position), '{}'::uuid[]) into previous
  from home_pinned_employees p
  where p.owner_profile_id = actor.id and p.tenant_id = actor.tenant_id;

  if previous = requested then
    return;
  end if;

  delete from home_pinned_employees where owner_profile_id = actor.id;
  insert into home_pinned_employees (tenant_id, owner_profile_id, pinned_profile_id, position)
  select actor.tenant_id, actor.id, r.id, (r.ordinality - 1)::smallint
  from unnest(requested) with ordinality r(id, ordinality);

  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'home_pinned_employees_saved', 'tasks', actor.id,
    jsonb_build_object('pinned_user_ids', to_jsonb(previous)),
    jsonb_build_object('pinned_user_ids', to_jsonb(requested)));
end;
$$;

revoke all on function public.get_home_pinned_employees(),
  public.save_home_pinned_employees(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.get_home_pinned_employees(),
  public.save_home_pinned_employees(uuid[]) to authenticated;
