-- 0530: Home's calendar card shows delegated work too, and a delegated task
-- invites its doers to the Google Calendar event by work email (owner,
-- 2026-12-10).
--
-- Part 1 (get_home_calendar):
-- The card under "Needs attention now" listed only the first ten open tasks
-- assigned to the person (get_home_summary), so a task they gave someone else
-- never appeared there, although it does go to their Google Calendar. This
-- reads the same tasks the Google Calendar sync writes
-- (google_calendar_sync_work, 0519): open, non-FMS tasks the person is assigned
-- to, plus tasks they created for other people, due inside the shown range.
-- The caller's own and own-authored work only; Home section access is enough.
--
-- Numbered 0527 when merged (PR #218), alongside 0527_customer_verification
-- (PR #217). Supabase keys migrations by number, so production recorded only
-- one 0527 and skipped this file. Renumbered 0530 (owner, 2026-12-10) and
-- written to be safe whether or not any part of it already exists.
set search_path = public, extensions;

create or replace function public.get_home_calendar(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles;
  tz text;
  v_from timestamptz;
  v_to timestamptz;
  result jsonb;
begin
  perform assert_module_access('home');
  actor := assert_reporting_actor();
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 62 then
    raise exception 'Choose a range of 1 to 62 days' using errcode = '22023';
  end if;
  select coalesce(t.timezone, 'Asia/Kolkata') into tz from tenants t where t.id = actor.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode = '42501'; end if;
  v_from := p_from::timestamp at time zone tz;
  v_to := p_to::timestamp at time zone tz;

  select coalesce(jsonb_agg(jsonb_build_object(
      'task_id', q.id, 'title', q.title, 'due', q.due, 'status', q.status, 'priority', q.priority,
      'overdue', q.due < now(), 'delegated', q.delegated, 'assignees', q.assignees)
    order by q.due, q.id), '[]'::jsonb)
  into result
  from (
    select t.id, t.title, t.status::text as status, t.priority::text as priority,
      coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as due,
      not mine.assigned as delegated,
      (select string_agg(u.employee_name, ', ' order by u.employee_name)
         from task_assignees a join user_profiles u on u.id = a.user_profile_id
        where a.task_instance_id = t.id and a.is_active) as assignees
    from task_instances t
    cross join lateral (
      select exists (select 1 from task_assignees a
        where a.task_instance_id = t.id and a.is_active and a.user_profile_id = actor.id) as assigned
    ) mine
    where t.tenant_id = actor.tenant_id
      and t.deleted_at is null
      and t.task_type::text <> 'fms'
      and t.status::text not in ('completed', 'rejected')
      and (mine.assigned or t.created_by = actor.id)
      and coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) >= v_from
      and coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) < v_to
    order by due, t.id
    limit 300
  ) q;

  return jsonb_build_object('timezone', tz, 'from', p_from, 'to', p_to, 'tasks', result);
end;
$$;

revoke all on function public.get_home_calendar(date, date) from public, anon, authenticated, service_role;
grant execute on function public.get_home_calendar(date, date) to authenticated;

-- Part 2: guests by work email. When the person who delegated a task has
-- Google Calendar connected, the event on their calendar lists each doer as a
-- guest, using the doer's work email from Users (Official email, else the
-- sign-in email), so the task reaches the doer's Google Calendar without the
-- doer connecting anything. A doer who has connected their own calendar gets
-- the task there already and is not invited, so nobody sees it twice. Only
-- active accounts with a real address are invited; synthetic addresses
-- (.invalid, .local, .test, example domains) are never used.
alter table public.task_calendar_events
  add column if not exists guest_emails text[] not null default '{}';

create or replace function public.google_calendar_guest_email(p_profile uuid)
returns text
language sql stable security definer set search_path = public as $$
  select e.address
  from user_profiles u
  cross join lateral (select lower(btrim(coalesce(nullif(btrim(u.official_email), ''), u.email))) as address) e
  where u.id = p_profile
    and u.account_status = 'active'
    and e.address ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and e.address !~ '[.](invalid|local|localhost|test|example)$'
    and e.address !~ '@example[.]';
$$;

create or replace function public.google_calendar_sync_work_v2(p_profile uuid, p_limit integer default 50)
returns table(task_instance_id uuid, title text, description text, due timestamptz, status text, priority text, assignees text,
  created_by_name text, delegated boolean, google_event_id text, fingerprint text, guest_emails text[], previous_guest_emails text[])
language sql stable security definer set search_path = public as $$
  with mine as (
    select t.*, coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as eff_due,
      (select string_agg(u.employee_name, ', ' order by u.employee_name) from task_assignees a join user_profiles u on u.id = a.user_profile_id
        where a.task_instance_id = t.id and a.is_active) as doer_names,
      t.created_by = p_profile and not exists (select 1 from task_assignees a where a.task_instance_id = t.id and a.is_active and a.user_profile_id = p_profile) as is_delegated,
      -- Guests only on the creator's own event, and only doers without their own connection.
      case when t.created_by = p_profile then coalesce((
        select array_agg(distinct g.address order by g.address)
        from task_assignees a
        cross join lateral (select public.google_calendar_guest_email(a.user_profile_id) as address) g
        where a.task_instance_id = t.id and a.is_active and a.user_profile_id <> p_profile and g.address is not null
          and not exists (select 1 from google_calendar_connections c where c.user_profile_id = a.user_profile_id and c.status = 'active')
      ), '{}'::text[]) else '{}'::text[] end as guests
    from task_instances t
    where t.tenant_id = (select tenant_id from user_profiles where id = p_profile)
      and t.deleted_at is null and t.task_type::text <> 'fms' and t.status::text <> 'rejected'
      and (t.created_by = p_profile or exists (select 1 from task_assignees a where a.task_instance_id = t.id and a.is_active and a.user_profile_id = p_profile))
  ), shaped as (
    select m.id, m.title, m.description, m.eff_due, m.status::text st, m.priority::text pr, m.doer_names,
      (select employee_name from user_profiles where id = m.created_by) creator, m.is_delegated, m.guests,
      md5(concat_ws('|', 'v2', m.title, coalesce(m.description, ''), m.eff_due::text, m.status::text, coalesce(m.doer_names, ''), array_to_string(m.guests, ','))) fp
    from mine m
    where m.eff_due is not null and m.eff_due > now() - interval '60 days'
      and (m.status::text <> 'completed' or coalesce(m.actual_datetime, m.updated_at) > now() - interval '7 days')
  )
  select s.id, s.title, s.description, s.eff_due, s.st, s.pr, s.doer_names, s.creator, s.is_delegated, e.google_event_id, s.fp,
    s.guests, coalesce(e.guest_emails, '{}'::text[])
  from shaped s
  left join task_calendar_events e on e.task_instance_id = s.id and e.user_profile_id = p_profile
  where e.fingerprint is distinct from s.fp
  order by s.eff_due
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

create or replace function public.record_task_calendar_event_v2(p_task uuid, p_profile uuid, p_event_id text, p_fingerprint text, p_guests text[])
returns void
language sql security definer set search_path = public as $$
  insert into task_calendar_events (task_instance_id, user_profile_id, google_event_id, fingerprint, synced_at, guest_emails)
  values (p_task, p_profile, p_event_id, p_fingerprint, now(), coalesce(p_guests, '{}'::text[]))
  on conflict (task_instance_id, user_profile_id) do update
    set google_event_id = excluded.google_event_id, fingerprint = excluded.fingerprint,
        synced_at = excluded.synced_at, guest_emails = excluded.guest_emails;
$$;

revoke all on function public.google_calendar_guest_email(uuid),
  public.google_calendar_sync_work_v2(uuid, integer),
  public.record_task_calendar_event_v2(uuid, uuid, text, text, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.google_calendar_sync_work_v2(uuid, integer),
  public.record_task_calendar_event_v2(uuid, uuid, text, text, text[])
  to service_role;

notify pgrst, 'reload schema';
