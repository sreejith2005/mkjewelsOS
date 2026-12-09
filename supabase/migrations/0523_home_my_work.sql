-- 0523: Home's own-work card, Today or Overall (owner, 2026-12-09).
--
-- One count for everything a person is given, tasks and FMS steps together,
-- from the same assignment rows as Quick delegation and Employee performance
-- (performance_work_rows_v1), so Home, Quick delegation and the reports agree.
--   today:   due today, still open from an earlier day, or completed today
--   overall: every assignment of the person, any date
-- total = pending + done + overdue, where pending is open and not yet past its
-- deadline (pending or in progress). The caller's own work only; Home section
-- access is enough.
set search_path = public, extensions;

create function public.get_home_my_work(p_range text default 'today')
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
  if p_range is null or p_range not in ('today', 'overall') then
    raise exception 'Unknown range' using errcode = '22023';
  end if;
  select coalesce(t.timezone, 'Asia/Kolkata') into tz from tenants t where t.id = actor.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode = '42501'; end if;
  v_today := (now() at time zone tz)::date;
  v_from := v_today::timestamp at time zone tz;
  v_to := (v_today + 1)::timestamp at time zone tz;
  select jsonb_build_object(
    'range', p_range,
    'total', count(*),
    'pending', count(*) filter (where r.bucket in ('pending', 'in_progress')),
    'done', count(*) filter (where r.bucket in ('on_time', 'late', 'completed_untimed')),
    'overdue', count(*) filter (where r.bucket = 'overdue'),
    'fms', count(*) filter (where r.work_kind like 'fms%'))
  into result
  from performance_work_rows_v1(actor.tenant_id, null, 'infinity'::timestamptz, null, null, actor.id, null, 'all', false) r
  where r.bucket <> 'excluded'
    and (p_range = 'overall'
      or (r.due >= v_from and r.due < v_to)
      or r.bucket = 'overdue'
      or (r.done_at >= v_from and r.done_at < v_to));
  return result;
end;
$$;

revoke all on function public.get_home_my_work(text) from public, anon, authenticated, service_role;
grant execute on function public.get_home_my_work(text) to authenticated;
