-- 0522: Home "Today's Completion" counts the person's own day (owner, 2026-12-09).
--
-- get_home_summary lists only unfinished tasks, so Home showed "0 done" and 0%
-- to people who had finished their work. get_home_my_day counts the caller's
-- own assignments (tasks and FMS work, the Employee performance rows) that are
-- due today, still open from an earlier day, or completed today, and how many
-- are done, overdue and still open. Home section access only; the caller's own
-- work only, so no dashboard permission is needed.
set search_path = public, extensions;

create function public.get_home_my_day()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles;
  tz text;
  v_today date;
  v_from timestamptz;
  v_to timestamptz;
  result jsonb;
begin
  perform assert_module_access('home');
  actor := assert_reporting_actor();
  select coalesce(t.timezone, 'Asia/Kolkata') into tz from tenants t where t.id = actor.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode = '42501'; end if;
  v_today := (now() at time zone tz)::date;
  v_from := v_today::timestamp at time zone tz;
  v_to := (v_today + 1)::timestamp at time zone tz;
  select jsonb_build_object(
    'date', v_today,
    'assigned', count(*),
    'done', count(*) filter (where r.bucket in ('on_time', 'late', 'completed_untimed')),
    'on_time', count(*) filter (where r.bucket = 'on_time'),
    'late', count(*) filter (where r.bucket = 'late'),
    'overdue', count(*) filter (where r.bucket = 'overdue'),
    'open', count(*) filter (where r.bucket in ('pending', 'in_progress', 'overdue')))
  into result
  from performance_work_rows_v1(actor.tenant_id, null, 'infinity'::timestamptz, null, null, actor.id, null, 'all', false) r
  where r.bucket <> 'excluded'
    and ((r.due >= v_from and r.due < v_to)
      or r.bucket = 'overdue'
      or (r.done_at >= v_from and r.done_at < v_to));
  return result;
end;
$$;

revoke all on function public.get_home_my_day() from public, anon, authenticated, service_role;
grant execute on function public.get_home_my_day() to authenticated;
