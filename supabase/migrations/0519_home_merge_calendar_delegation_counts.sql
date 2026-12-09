-- 0519: owner requests of 2026-12-09.
--
-- 1. Tasks "Today" also lists unfinished work from earlier days, every day until
--    it is done (task_calendar_scope_matches).
-- 2. Quick delegation counts for the caller's pinned people with an "Overall"
--    range that includes work due later (get_home_delegation_counts).
-- 3. Home layout: the sections a person hides, saved for that person; a
--    permission manager can set it for someone else (home_layout_preferences).
-- 4. Google Calendar: per-person connection (the person, or a permission
--    manager on their behalf), task sync bookkeeping and the link handshake.
--    Tokens are encrypted by the google-calendar Edge Function before they are
--    stored here, and no client role can read these tables.
set search_path = public, extensions;

-- --------------------------------------------------------------------------
-- 1. Today includes unfinished overdue work
-- --------------------------------------------------------------------------
create or replace function public.task_calendar_scope_matches(p_scope text, p_due timestamp with time zone, p_status text, p_now timestamp with time zone default now())
returns boolean
language sql stable set search_path to 'public' as $function$
 select case coalesce(p_scope,'overall') when 'overall' then true
 when 'today' then (p_due >= (p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata'
   and p_due < (((p_now at time zone 'Asia/Kolkata')::date+1)::timestamp at time zone 'Asia/Kolkata'))
  or (p_due < ((p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata')
   and p_status not in ('completed','rejected','blocked','waiting'))
 when 'overdue' then p_due < ((p_now at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata')
  and p_status not in ('completed','rejected','blocked','waiting') else false end
$function$;

-- --------------------------------------------------------------------------
-- 2. Quick delegation counts
-- --------------------------------------------------------------------------
-- overall: every assignment of the person (any due date, later ones included);
-- today / week (Monday-Sunday) / month: work due in that window, plus any
-- still-open overdue work from before it. Counts are shown only for people in
-- the caller's progress scope, exactly as get_home_pinned_employees reports it.
create function public.get_home_delegation_counts(p_range text default 'overall')
returns table(user_profile_id uuid, assigned integer, pending integer, completed integer, on_time integer, late integer, overdue integer)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := home_quick_delegation_actor();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date;
  v_to date;
begin
  if p_range is null or p_range not in ('overall', 'today', 'week', 'month') then
    raise exception 'Unknown range' using errcode = '22023';
  end if;
  v_from := case p_range when 'today' then v_today
    when 'week' then v_today - (extract(isodow from v_today)::integer - 1)
    when 'month' then date_trunc('month', v_today)::date end;
  v_to := case p_range when 'today' then v_today + 1
    when 'week' then v_from + 7
    when 'month' then (date_trunc('month', v_today) + interval '1 month')::date end;
  return query
  with people as (
    select p.pinned_profile_id pid
    from home_pinned_employees p
    join user_profiles u on u.id = p.pinned_profile_id
    where p.owner_profile_id = actor.id and p.tenant_id = actor.tenant_id
      and task_author_recipient_eligible(u.id)
      and (actor.user_role in ('super_admin', 'admin', 'hr')
        or (actor.user_role = 'manager' and u.branch_id = actor.branch_id))
  ), work as (
    select pe.pid, r.bucket
    from people pe
    cross join lateral performance_work_rows_v1(actor.tenant_id, null, 'infinity'::timestamptz, null, null, pe.pid, null, 'all', false) r
    where r.bucket <> 'excluded'
      and (p_range = 'overall'
        or (r.due >= (v_from::timestamp at time zone 'Asia/Kolkata') and r.due < (v_to::timestamp at time zone 'Asia/Kolkata'))
        or r.bucket = 'overdue')
  )
  select pe.pid,
    count(w.bucket)::integer,
    (count(*) filter (where w.bucket in ('pending', 'in_progress', 'overdue')))::integer,
    (count(*) filter (where w.bucket in ('on_time', 'late', 'completed_untimed')))::integer,
    (count(*) filter (where w.bucket = 'on_time'))::integer,
    (count(*) filter (where w.bucket = 'late'))::integer,
    (count(*) filter (where w.bucket = 'overdue'))::integer
  from people pe
  left join work w on w.pid = pe.pid
  group by pe.pid;
end;
$$;

-- --------------------------------------------------------------------------
-- 3. Home layout per person
-- --------------------------------------------------------------------------
create table public.home_layout_preferences (
  user_profile_id uuid primary key references public.user_profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  hidden_sections text[] not null default '{}',
  updated_by uuid references public.user_profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.home_layout_preferences enable row level security;
revoke all on public.home_layout_preferences from public, anon, authenticated;
grant all on public.home_layout_preferences to service_role;

create function public.home_layout_target(p_profile uuid)
returns public.user_profiles
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles;
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active user is required' using errcode = '42501';
  end if;
  if p_profile is null or p_profile = actor.id then return actor; end if;
  if not has_permission('permissions.manage') then
    raise exception 'Only a permission manager can set Home for someone else' using errcode = '42501';
  end if;
  select * into target from user_profiles where id = p_profile;
  if target.id is null or target.tenant_id <> actor.tenant_id then
    raise exception 'Profile not found or not accessible' using errcode = '42501';
  end if;
  return target;
end;
$$;
revoke all on function public.home_layout_target(uuid) from public, anon, authenticated, service_role;

create function public.get_home_layout(p_profile uuid default null)
returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  target user_profiles := home_layout_target(p_profile);
begin
  return coalesce((select hidden_sections from home_layout_preferences where user_profile_id = target.id), '{}'::text[]);
end;
$$;

create function public.save_home_layout(p_profile uuid, p_hidden text[])
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles := home_layout_target(p_profile);
  hidden text[] := coalesce(p_hidden, '{}'::text[]);
  previous text[];
begin
  if array_position(hidden, null) is not null
     or exists (select 1 from unnest(hidden) k where k not in ('quick_delegation', 'my_tasks', 'attention', 'follow_ups', 'delegated', 'work', 'reports'))
     or cardinality(hidden) <> (select count(distinct k) from unnest(hidden) k) then
    raise exception 'Unknown or repeated Home section' using errcode = '22023';
  end if;
  select hidden_sections into previous from home_layout_preferences where user_profile_id = target.id for update;
  if previous is not null and (select array_agg(k order by k) from unnest(previous) k) is not distinct from (select array_agg(k order by k) from unnest(hidden) k) then
    return;
  end if;
  insert into home_layout_preferences (user_profile_id, tenant_id, hidden_sections, updated_by, updated_at)
  values (target.id, target.tenant_id, hidden, actor.id, now())
  on conflict (user_profile_id) do update set hidden_sections = excluded.hidden_sections, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (target.tenant_id, actor.id, 'home_layout_saved', 'home', target.id,
    jsonb_build_object('hidden_sections', coalesce(previous, '{}'::text[])),
    jsonb_build_object('hidden_sections', hidden, 'employee_name', target.employee_name));
end;
$$;

-- --------------------------------------------------------------------------
-- 4. Google Calendar
-- --------------------------------------------------------------------------
create table public.google_calendar_connections (
  user_profile_id uuid primary key references public.user_profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  google_email text not null check (length(google_email) between 3 and 320),
  refresh_token_enc text not null check (refresh_token_enc like 'v1:%'),
  connected_by uuid references public.user_profiles(id) on delete set null,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 300)
);
create table public.google_calendar_link_states (
  state text primary key check (state ~ '^[0-9a-f]{48}$'),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  target_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  created_by uuid not null references public.user_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index google_calendar_link_states_target on public.google_calendar_link_states(target_profile_id, created_at desc);
create table public.task_calendar_events (
  task_instance_id uuid not null references public.task_instances(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  google_event_id text not null check (length(google_event_id) between 1 and 1024),
  fingerprint text not null,
  synced_at timestamptz not null default now(),
  primary key (task_instance_id, user_profile_id)
);
create index task_calendar_events_profile on public.task_calendar_events(user_profile_id);
alter table public.google_calendar_connections enable row level security;
alter table public.google_calendar_link_states enable row level security;
alter table public.task_calendar_events enable row level security;
revoke all on public.google_calendar_connections, public.google_calendar_link_states, public.task_calendar_events from public, anon, authenticated;
grant all on public.google_calendar_connections, public.google_calendar_link_states, public.task_calendar_events to service_role;

-- The person whose calendar is being managed: yourself, or anyone in your
-- company when you can manage permissions.
create function public.google_calendar_target(p_profile uuid)
returns public.user_profiles
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles;
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active user is required' using errcode = '42501';
  end if;
  if p_profile is null or p_profile = actor.id then return actor; end if;
  if not has_permission('permissions.manage') then
    raise exception 'Only a permission manager can manage someone else''s calendar' using errcode = '42501';
  end if;
  select * into target from user_profiles where id = p_profile;
  if target.id is null or target.tenant_id <> actor.tenant_id then
    raise exception 'Profile not found or not accessible' using errcode = '42501';
  end if;
  return target;
end;
$$;
revoke all on function public.google_calendar_target(uuid) from public, anon, authenticated, service_role;

create function public.get_google_calendar_status()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  target user_profiles := google_calendar_target(null);
  c google_calendar_connections;
begin
  select * into c from google_calendar_connections where user_profile_id = target.id;
  return jsonb_build_object(
    'profile_id', target.id,
    'connected', c.user_profile_id is not null,
    'google_email', c.google_email,
    'connected_at', c.connected_at,
    'last_synced_at', c.last_synced_at,
    'last_error', c.last_error,
    'connected_by_name', (select employee_name from user_profiles where id = c.connected_by));
end;
$$;

create function public.get_google_calendar_people()
returns table(user_profile_id uuid, employee_name text, department_name text, branch_name text, connected boolean, google_email text, connected_at timestamptz, last_error text)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() or not has_permission('permissions.manage') then
    raise exception 'Permission management denied' using errcode = '42501';
  end if;
  return query
  select u.id, coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.employee_name)::text,
    d.name::text, b.name::text, c.user_profile_id is not null, c.google_email, c.connected_at, c.last_error
  from user_profiles u
  left join departments d on d.id = u.department_id
  left join branches b on b.id = u.branch_id
  left join google_calendar_connections c on c.user_profile_id = u.id
  where u.tenant_id = actor.tenant_id and u.account_status = 'active' and u.working_status = 'active'
  order by 5 desc, 2;
end;
$$;

-- Starts the Google sign-in for a person. The returned state goes into the
-- Google consent link; whoever completes it with a Google account connects that
-- account's calendar to the target person. Single use, valid for 24 hours.
create function public.create_google_calendar_link(p_profile uuid default null)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  actor user_profiles := current_profile();
  target user_profiles := google_calendar_target(p_profile);
  v_state text := encode(gen_random_bytes(24), 'hex');
begin
  if target.account_status <> 'active' or target.working_status <> 'active' then
    raise exception 'Calendars can only be connected for an active person' using errcode = '22023';
  end if;
  if (select count(*) from google_calendar_link_states where created_by = actor.id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many calendar links; try again later' using errcode = '54000';
  end if;
  insert into google_calendar_link_states (state, tenant_id, target_profile_id, created_by, expires_at)
  values (v_state, target.tenant_id, target.id, actor.id, now() + interval '24 hours');
  if target.id <> actor.id then
    insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (target.tenant_id, actor.id, 'google_calendar_link_created', 'settings', target.id, jsonb_build_object('employee_name', target.employee_name));
  end if;
  return v_state;
end;
$$;

create function public.disconnect_google_calendar(p_profile uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
  target user_profiles := google_calendar_target(p_profile);
  previous google_calendar_connections;
begin
  delete from google_calendar_connections where user_profile_id = target.id returning * into previous;
  if previous.user_profile_id is null then return; end if;
  delete from task_calendar_events where user_profile_id = target.id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
  values (target.tenant_id, actor.id, 'google_calendar_disconnected', 'settings', target.id,
    jsonb_build_object('employee_name', target.employee_name, 'google_email', previous.google_email));
end;
$$;

-- Whose calendars the google-calendar function should bring up to date now:
-- the caller's own, plus the connected doers of tasks the caller created in the
-- last 15 minutes, so a delegated task reaches their calendar at once.
create function public.google_calendar_sync_targets()
returns table(user_profile_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active user is required' using errcode = '42501';
  end if;
  return query
  select c.user_profile_id from google_calendar_connections c where c.user_profile_id = actor.id
  union
  select distinct c.user_profile_id
  from task_instances t
  join task_assignees a on a.task_instance_id = t.id and a.is_active
  join google_calendar_connections c on c.user_profile_id = a.user_profile_id
  where t.tenant_id = actor.tenant_id and t.created_by = actor.id and t.deleted_at is null
    and t.created_at > now() - interval '15 minutes';
end;
$$;

-- Service only: the Edge Function's side of the handshake and the sync.
create function public.consume_google_calendar_link(p_state text)
returns table(target_profile_id uuid, tenant_id uuid, created_by uuid)
language plpgsql security definer set search_path = public as $$
begin
  return query
  update google_calendar_link_states s set used_at = now()
  where s.state = p_state and s.used_at is null and s.expires_at > now()
  returning s.target_profile_id, s.tenant_id, s.created_by;
end;
$$;

create function public.save_google_calendar_connection(p_profile uuid, p_email text, p_token_enc text, p_connected_by uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  target user_profiles;
begin
  select * into target from user_profiles where id = p_profile;
  if target.id is null then raise exception 'Profile not found' using errcode = '22023'; end if;
  insert into google_calendar_connections (user_profile_id, tenant_id, google_email, refresh_token_enc, connected_by, connected_at, last_synced_at, last_error)
  values (target.id, target.tenant_id, p_email, p_token_enc, p_connected_by, now(), null, null)
  on conflict (user_profile_id) do update set google_email = excluded.google_email, refresh_token_enc = excluded.refresh_token_enc,
    connected_by = excluded.connected_by, connected_at = excluded.connected_at, last_error = null;
  -- Events written to a previously linked account are not reused.
  delete from task_calendar_events where user_profile_id = target.id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (target.tenant_id, p_connected_by, 'google_calendar_connected', 'settings', target.id,
    jsonb_build_object('employee_name', target.employee_name, 'google_email', p_email));
end;
$$;

-- Tasks this person should see in their calendar: ones they created for others
-- and ones assigned to them, open or completed in the last 7 days, with a due
-- time, from the last 60 days onward. The fingerprint changes when the title,
-- due time, status or doers change, so the function updates the event.
create function public.google_calendar_sync_work(p_profile uuid, p_limit integer default 50)
returns table(task_instance_id uuid, title text, description text, due timestamptz, status text, priority text, assignees text, created_by_name text, delegated boolean, google_event_id text, fingerprint text)
language sql stable security definer set search_path = public as $$
  with mine as (
    select t.*, coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as eff_due,
      (select string_agg(u.employee_name, ', ' order by u.employee_name) from task_assignees a join user_profiles u on u.id = a.user_profile_id
        where a.task_instance_id = t.id and a.is_active) as doer_names,
      t.created_by = p_profile and not exists (select 1 from task_assignees a where a.task_instance_id = t.id and a.is_active and a.user_profile_id = p_profile) as is_delegated
    from task_instances t
    where t.tenant_id = (select tenant_id from user_profiles where id = p_profile)
      and t.deleted_at is null and t.task_type::text <> 'fms' and t.status::text <> 'rejected'
      and (t.created_by = p_profile or exists (select 1 from task_assignees a where a.task_instance_id = t.id and a.is_active and a.user_profile_id = p_profile))
  ), shaped as (
    select m.id, m.title, m.description, m.eff_due, m.status::text st, m.priority::text pr, m.doer_names,
      (select employee_name from user_profiles where id = m.created_by) creator, m.is_delegated,
      md5(concat_ws('|', m.title, coalesce(m.description, ''), m.eff_due::text, m.status::text, coalesce(m.doer_names, ''))) fp
    from mine m
    where m.eff_due is not null and m.eff_due > now() - interval '60 days'
      and (m.status::text <> 'completed' or coalesce(m.actual_datetime, m.updated_at) > now() - interval '7 days')
  )
  select s.id, s.title, s.description, s.eff_due, s.st, s.pr, s.doer_names, s.creator, s.is_delegated, e.google_event_id, s.fp
  from shaped s
  left join task_calendar_events e on e.task_instance_id = s.id and e.user_profile_id = p_profile
  where e.fingerprint is distinct from s.fp
  order by s.eff_due
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

create function public.record_task_calendar_event(p_task uuid, p_profile uuid, p_event_id text, p_fingerprint text)
returns void
language sql security definer set search_path = public as $$
  insert into task_calendar_events (task_instance_id, user_profile_id, google_event_id, fingerprint, synced_at)
  values (p_task, p_profile, p_event_id, p_fingerprint, now())
  on conflict (task_instance_id, user_profile_id) do update
    set google_event_id = excluded.google_event_id, fingerprint = excluded.fingerprint, synced_at = excluded.synced_at;
$$;

create function public.finish_google_calendar_sync(p_profile uuid, p_error text)
returns void
language sql security definer set search_path = public as $$
  update google_calendar_connections
  set last_synced_at = case when p_error is null then now() else last_synced_at end,
      last_error = left(p_error, 300)
  where user_profile_id = p_profile;
$$;

revoke all on function public.get_home_delegation_counts(text),
  public.get_home_layout(uuid), public.save_home_layout(uuid, text[]),
  public.get_google_calendar_status(), public.get_google_calendar_people(),
  public.create_google_calendar_link(uuid), public.disconnect_google_calendar(uuid),
  public.google_calendar_sync_targets(),
  public.consume_google_calendar_link(text), public.save_google_calendar_connection(uuid, text, text, uuid),
  public.google_calendar_sync_work(uuid, integer), public.record_task_calendar_event(uuid, uuid, text, text),
  public.finish_google_calendar_sync(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_home_delegation_counts(text),
  public.get_home_layout(uuid), public.save_home_layout(uuid, text[]),
  public.get_google_calendar_status(), public.get_google_calendar_people(),
  public.create_google_calendar_link(uuid), public.disconnect_google_calendar(uuid),
  public.google_calendar_sync_targets()
  to authenticated;
grant execute on function public.consume_google_calendar_link(text), public.save_google_calendar_connection(uuid, text, text, uuid),
  public.google_calendar_sync_work(uuid, integer), public.record_task_calendar_event(uuid, uuid, text, text),
  public.finish_google_calendar_sync(uuid, text)
  to service_role;
