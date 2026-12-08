-- 0517: Quick delegation only for people the owner chooses, "Delegated by you",
-- and delay penalty points (owner, 2026-12-08).
--
-- 1. New permission tasks.quick_delegation. Like availability.apply_leave_exception
--    it is granted only by an explicit user override in Settings > Permissions:
--    no role default, and Super Admin does not get it automatically. Home's and
--    the Dashboard's Quick delegation (0515) now require it instead of
--    tasks.voice_assign. Recording a note still needs tasks.voice_assign, which
--    the interpret-task-voice function checks itself.
-- 2. get_my_delegated_work(): the tasks the caller created for other people,
--    open ones and those completed recently, so an author can follow up and see
--    when the work is done.
-- 3. task_penalty_settings: points per delayed task. The Dashboard multiplies
--    each person's delayed work by these points (packages/core taskPenalty).
--    Display only: nothing here touches salary or payroll.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('tasks.quick_delegation', 'action', null, '{}', 46);
-- permission-catalog:end

-- --------------------------------------------------------------------------
-- 1. Explicit grant only
-- --------------------------------------------------------------------------
do $explicit_grant$
declare
  definition text := pg_get_functiondef('public.permission_effective_for(uuid,text)'::regprocedure);
  amended text;
begin
  if strpos(definition, '''tasks.quick_delegation''') > 0 then return; end if;
  amended := replace(definition,
    'if p_key=''availability.apply_leave_exception'' then',
    'if p_key in (''availability.apply_leave_exception'',''tasks.quick_delegation'') then');
  if amended = definition then
    raise exception 'permission_effective_for explicit-grant upgrade did not match';
  end if;
  execute amended;
end $explicit_grant$;

create or replace function public.home_quick_delegation_actor()
returns public.user_profiles
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() or not has_permission('tasks.quick_delegation') then
    raise exception 'Quick delegation is not authorized' using errcode = '42501';
  end if;
  return actor;
end;
$$;
revoke all on function public.home_quick_delegation_actor() from public, anon, authenticated, service_role;

-- --------------------------------------------------------------------------
-- 2. Delegated by you
-- --------------------------------------------------------------------------
-- Only tasks the caller created, assigned to at least one other active person;
-- FMS mirrors are excluded (they are followed in FMS). Open work is returned in
-- full up to p_limit, overdue first; completed work only from the last
-- p_completed_days days.
create function public.get_my_delegated_work(p_completed_days integer default 7, p_limit integer default 40)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  v_days integer := least(greatest(coalesce(p_completed_days, 7), 1), 60);
  v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 200);
  v_result jsonb;
begin
  perform assert_module_access('tasks');
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active task author is required' using errcode = '42501';
  end if;

  with mine as (
    select t.id, t.title, t.status, t.priority, t.actual_datetime,
      coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as due,
      (select string_agg(u.employee_name, ', ' order by u.employee_name)
         from task_assignees a join user_profiles u on u.id = a.user_profile_id
        where a.task_instance_id = t.id and a.is_active) as assignees
    from task_instances t
    where t.tenant_id = actor.tenant_id and t.created_by = actor.id
      and t.deleted_at is null and t.task_type <> 'fms'
      and exists (select 1 from task_assignees a
                   where a.task_instance_id = t.id and a.is_active and a.user_profile_id <> actor.id)
  ), shaped as (
    select m.*,
      m.status = 'completed' as done,
      m.status <> 'completed' and m.status <> 'rejected' and m.due is not null and m.due < now() as overdue,
      m.status = 'completed' and m.actual_datetime is not null and m.due is not null and m.actual_datetime > m.due as late
    from mine m
    where m.status <> 'completed' and m.status <> 'rejected'
       or (m.status = 'completed' and m.actual_datetime >= now() - make_interval(days => v_days))
  ), listed as (
    select * from shaped
    order by done, overdue desc, case when done then null else due end asc nulls last, actual_datetime desc nulls last, id
    limit v_limit
  )
  select jsonb_build_object(
    'open', (select count(*) from shaped where not done),
    'overdue', (select count(*) from shaped where overdue),
    'completed_recent', (select count(*) from shaped where done),
    'completed_late', (select count(*) from shaped where late),
    'completed_days', v_days,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'task_id', l.id, 'title', l.title, 'status', l.status, 'priority', l.priority,
        'due', l.due, 'completed_at', case when l.done then l.actual_datetime end,
        'overdue', l.overdue, 'late', l.late, 'assignees', l.assignees)
      order by l.done, l.overdue desc, case when l.done then null else l.due end asc nulls last, l.actual_datetime desc nulls last, l.id)
      from listed l), '[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;

-- --------------------------------------------------------------------------
-- 3. Delay penalty points
-- --------------------------------------------------------------------------
create table public.task_penalty_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  points_per_late_task integer not null default 1 check (points_per_late_task between 0 and 100),
  points_per_overdue_task integer not null default 1 check (points_per_overdue_task between 0 and 100),
  updated_by uuid references public.user_profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.task_penalty_settings enable row level security;
revoke all on public.task_penalty_settings from public, anon, authenticated;
grant all on public.task_penalty_settings to service_role;

-- Any active person may read the rule: it is shown beside performance figures.
create function public.get_task_penalty_settings()
returns table(points_per_late_task integer, points_per_overdue_task integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active user is required' using errcode = '42501';
  end if;
  return query
  select coalesce(s.points_per_late_task, 1), coalesce(s.points_per_overdue_task, 1), s.updated_at
  from (select 1) one
  left join task_penalty_settings s on s.tenant_id = actor.tenant_id;
end;
$$;

create function public.save_task_penalty_settings(p_points_per_late_task integer, p_points_per_overdue_task integer)
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  previous task_penalty_settings;
begin
  if actor.id is null or not current_profile_is_active() or not has_permission('settings.manage_organization') then
    raise exception 'Organization settings permission is required' using errcode = '42501';
  end if;
  if p_points_per_late_task is null or p_points_per_overdue_task is null
     or p_points_per_late_task not between 0 and 100 or p_points_per_overdue_task not between 0 and 100 then
    raise exception 'Points must be whole numbers from 0 to 100' using errcode = '22023';
  end if;

  select * into previous from task_penalty_settings where tenant_id = actor.tenant_id for update;
  if previous.tenant_id is not null
     and previous.points_per_late_task = p_points_per_late_task
     and previous.points_per_overdue_task = p_points_per_overdue_task then
    return;
  end if;

  insert into task_penalty_settings (tenant_id, points_per_late_task, points_per_overdue_task, updated_by, updated_at)
  values (actor.tenant_id, p_points_per_late_task, p_points_per_overdue_task, actor.id, now())
  on conflict (tenant_id) do update
    set points_per_late_task = excluded.points_per_late_task,
        points_per_overdue_task = excluded.points_per_overdue_task,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (actor.tenant_id, actor.id, 'task_penalty_settings_saved', 'settings', actor.tenant_id,
    case when previous.tenant_id is null then null else jsonb_build_object(
      'points_per_late_task', previous.points_per_late_task, 'points_per_overdue_task', previous.points_per_overdue_task) end,
    jsonb_build_object('points_per_late_task', p_points_per_late_task, 'points_per_overdue_task', p_points_per_overdue_task));
end;
$$;

revoke all on function public.get_my_delegated_work(integer, integer),
  public.get_task_penalty_settings(),
  public.save_task_penalty_settings(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_my_delegated_work(integer, integer),
  public.get_task_penalty_settings(),
  public.save_task_penalty_settings(integer, integer) to authenticated;
