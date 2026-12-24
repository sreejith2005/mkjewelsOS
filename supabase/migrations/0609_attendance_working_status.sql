-- 0609: Availability inside Attendance; a check-in sets the day's working status (owner request 2026-12-23).
--
-- Owner decisions (2026-12-23):
-- * The check-in wins: a verified check-in makes the person Present for that day in user_availability, whatever was
--   recorded before (an automatic absence, a manager's Absent, Half day or Remote), except approved leave, which is
--   kept. The previous row is kept in audit_logs. Task coverage given away for an absence comes back
--   (attendance.record_availability, unchanged). Approved corrections keep clearing only automatic absences.
-- * Worked time stays first check-in to last check-out (0589). Nothing here changes durations, day statuses from
--   past punches, salary or published slips.
--
-- Changes:
-- * attendance.mark_present(): the rule above, called by attendance.record_punch() on every successful check-in, in
--   the same transaction. A rejected punch raises before it, so it records nothing.
-- * record_punch() and mark_no_shows() take the same lock per person and day, so a check-in and the no-show job
--   cannot both win: whichever runs second sees the other's work (no absence after a check-in, no duplicate rows).
-- * day_rows() also says whether the person is in now (their latest punch of the day is a check-in, within the 20-hour
--   window) and shows today as Working while they are, also after an earlier check-out. The register, My days and
--   Home return it as "open".
-- * attendance_presence(day): who checked in, who is in now and who has not checked in yet, for Attendance's Working
--   status board (Availability's board moved into Attendance > Team). Only people the caller may manage availability
--   for or see in the team register, and only times and day statuses: no places, coordinates or faces.
-- * Developer Mode: the Working status part (attendance.team.status), under Team. The Availability section switch
--   and every availability.* permission keep working as before.

create or replace function attendance.lock_day(p_user uuid, p_day date)
returns void
language sql
set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended('attendance-day:' || p_user::text || ':' || p_day::text, 0)); $$;

create or replace function attendance.mark_present(p_user uuid, p_day date)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_row user_availability;
begin
  select * into v_row from public.user_availability where user_profile_id = p_user and date = p_day for update;
  if v_row.id is not null and v_row.status = 'present' then return; end if;
  -- Approved leave stands; the check-in is still kept and shown beside it.
  if v_row.id is not null and v_row.reason like 'Approved leave %' and exists (
    select 1 from public.leave_requests l where l.applicant_id = p_user and l.status = 'approved' and v_row.reason = 'Approved leave ' || l.id::text
  ) then return; end if;
  perform attendance.record_availability(p_user, p_day, 'present', 'Checked in (attendance)');
end $function$;

-- 0601's record_punch, with the day lock before the punch and mark_present in place of clear_auto_absence.
create or replace function attendance.record_punch(p_kind text, p_latitude numeric, p_longitude numeric, p_accuracy numeric, p_note text default null::text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare a public.user_profiles := attendance.actor(); s attendance.settings; pp attendance.people; v_day date := attendance.today();
  v_last attendance.punches; v_loc record; v_mine record; v_place text; v_location uuid; v_distance integer; v_note text := nullif(btrim(p_note), '');
  v_row attendance.punches; v_late boolean := false;
begin
  if not public.has_permission('attendance.check_in') then raise exception 'Check-in is not turned on for your account' using errcode = '42501'; end if;
  if p_kind not in ('in', 'out') then raise exception 'Choose check in or check out' using errcode = '22023'; end if;
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Your location is needed. Allow location for JewelOS and try again.' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'Keep the note under 300 characters' using errcode = '22023'; end if;
  s := attendance.settings_for(a.tenant_id);
  select * into pp from attendance.people where user_profile_id = a.id;
  if pp.user_profile_id is null then pp.check_mode := 'assigned'; pp.allow_outside := false; end if;

  select * into v_last from attendance.punches where user_profile_id = a.id and superseded_at is null order by at desc limit 1;
  if p_kind = 'out' and v_last.id is not null and v_last.kind = 'in' then v_day := v_last.work_date; end if;
  -- One check-in, check-out or no-show decision at a time per person and day; read the latest punch again after it.
  perform attendance.lock_day(a.id, v_day);
  select * into v_last from attendance.punches where user_profile_id = a.id and superseded_at is null order by at desc limit 1;
  if v_last.id is not null and v_last.at > now() - interval '1 minute' then raise exception 'Already recorded a minute ago' using errcode = '22023'; end if;
  if p_kind = 'in' and v_last.kind = 'in' and v_last.work_date = v_day then raise exception 'You are already checked in. Check out first.' using errcode = '22023'; end if;
  if p_kind = 'out' then
    if v_last.id is null or v_last.kind <> 'in' or v_last.at < now() - interval '20 hours' then raise exception 'Check in first' using errcode = '22023'; end if;
    v_day := v_last.work_date; -- a shift that runs past midnight closes on its own day
  end if;

  if p_accuracy is not null and p_accuracy > s.max_accuracy_m and pp.check_mode <> 'anywhere' then
    raise exception 'Your location is not precise enough (about % m). Turn on GPS, step outside if you can, and try again.', round(p_accuracy) using errcode = '22023';
  end if;

  select l.id, l.name, attendance.distance_m(p_latitude, p_longitude, l.latitude, l.longitude) as d, l.radius_m into v_mine
    from attendance.allowed_locations(a.id) l order by 3 limit 1;
  select l.id, l.name, attendance.distance_m(p_latitude, p_longitude, l.latitude, l.longitude) as d, l.radius_m into v_loc
    from attendance.locations l where l.tenant_id = a.tenant_id and l.is_active
     and attendance.distance_m(p_latitude, p_longitude, l.latitude, l.longitude) <= l.radius_m order by 3 limit 1;

  if v_mine.id is not null and v_mine.d <= v_mine.radius_m then
    v_place := 'office'; v_location := v_mine.id; v_distance := v_mine.d;
  elsif pp.check_mode = 'anywhere' then
    v_place := case when v_loc.id is not null then 'other_branch' else 'field' end; v_location := v_loc.id; v_distance := v_loc.d;
  elsif pp.allow_outside then
    if v_note is null then raise exception 'You are away from your location. Write where you are and why.' using errcode = '22023'; end if;
    v_place := case when v_loc.id is not null then 'other_branch' else 'outside' end; v_location := v_loc.id; v_distance := v_loc.d;
  elsif v_mine.id is null then
    raise exception 'No check-in location is set for you yet. Ask HR to add one.' using errcode = '42501';
  else
    raise exception 'You are % m from %. Check in there, or ask HR to allow visits.', v_mine.d, v_mine.name using errcode = '42501';
  end if;

  insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, latitude, longitude, accuracy_m, location_id, distance_m, place, note)
  values (a.tenant_id, a.id, v_day, p_kind, round(p_latitude, 6), round(p_longitude, 6), round(p_accuracy)::integer, v_location, v_distance, v_place, v_note)
  returning * into v_row;
  if p_kind = 'in' then
    perform attendance.mark_present(a.id, v_day);
    v_late := (v_row.at at time zone 'Asia/Kolkata')::time > coalesce(pp.shift_start, s.shift_start) + make_interval(mins => s.grace_minutes)
      and not exists (select 1 from attendance.punches p where p.user_profile_id = a.id and p.work_date = v_day and p.kind = 'in' and p.id <> v_row.id and p.superseded_at is null);
  end if;
  return jsonb_build_object('kind', p_kind, 'at', v_row.at, 'place', v_place, 'distance_m', v_distance, 'late', v_late,
    'location', (select name from attendance.locations where id = v_location));
end $function$;

-- 0589's no-show job, deciding each person under the day lock and checking again after it.
create or replace function attendance.mark_no_shows(p_at timestamp with time zone default now())
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_day date := (p_at at time zone 'Asia/Kolkata')::date; v_time time := (p_at at time zone 'Asia/Kolkata')::time;
  s attendance.settings; r record; v_count integer := 0;
begin
  for s in select * from attendance.settings where auto_absent and v_time >= absent_after loop
    for r in
      select u.id from attendance.people pp join public.user_profiles u on u.id = pp.user_profile_id
       where pp.tenant_id = s.tenant_id and pp.must_check_in and u.account_status = 'active' and u.is_login_enabled and u.working_status = 'active'
         and v_day >= greatest(s.started_on, pp.since)
         and not attendance.is_week_off(u.id, v_day) and attendance.holiday_name(u.id, v_day) is null
         and not exists (select 1 from public.leave_requests lr where lr.applicant_id = u.id and lr.status = 'approved' and v_day between lr.leave_start and lr.leave_end)
         and not exists (select 1 from public.user_availability a where a.user_profile_id = u.id and a.date = v_day)
         and not exists (select 1 from attendance.requests q where q.user_profile_id = u.id and q.kind = 'on_duty' and q.status = 'approved' and v_day between q.work_date and q.to_date)
         and not exists (select 1 from attendance.punches p where p.user_profile_id = u.id and p.work_date = v_day and p.superseded_at is null)
    loop
      begin
        perform attendance.lock_day(r.id, v_day);
        if exists (select 1 from attendance.punches p where p.user_profile_id = r.id and p.work_date = v_day and p.superseded_at is null)
          or exists (select 1 from public.user_availability a where a.user_profile_id = r.id and a.date = v_day) then
          continue;
        end if;
        perform attendance.record_availability(r.id, v_day, 'absent', 'No check-in by ' || to_char(s.absent_after, 'HH24:MI') || ' (attendance)');
        v_count := v_count + 1;
      exception when others then
        insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
        values (s.tenant_id, null, 'attendance_no_show_failed', 'attendance', r.id, jsonb_build_object('day', v_day, 'error', sqlerrm));
      end;
    end loop;
  end loop;
  return v_count;
end $function$;

-- 0589's day rows plus is_in. Durations and the other statuses are unchanged.
drop function attendance.day_rows(uuid, uuid[], date, date);
create function attendance.day_rows(p_tenant uuid, p_users uuid[], p_from date, p_to date)
returns table(user_profile_id uuid, day date, status text, off_kind text, first_in timestamp with time zone, last_out timestamp with time zone, worked_minutes integer, late boolean, place text, regularized boolean, is_in boolean)
language plpgsql
stable security definer
set search_path to 'public'
set jit to 'off'
as $function$
#variable_conflict use_column
declare s attendance.settings := attendance.settings_for(p_tenant); v_today date := attendance.today();
  v_now_time time := (now() at time zone 'Asia/Kolkata')::time;
begin
  return query
  with grid as (
    select u.id as uid, u.created_at, d::date as day, coalesce(pp.shift_start, s.shift_start) as shift_start, coalesce(pp.must_check_in, false) as tracked,
           greatest(s.started_on, coalesce(pp.since, s.started_on)) as since
      from public.user_profiles u
      left join attendance.people pp on pp.user_profile_id = u.id
      cross join generate_series(p_from, p_to, interval '1 day') d
     where u.tenant_id = p_tenant and u.id = any (p_users)
  ), pun as (
    select p.user_profile_id as uid, p.work_date as day,
           min(p.at) filter (where p.kind = 'in') as first_in,
           max(p.at) filter (where p.kind = 'out') as last_out,
           bool_or(p.source = 'regularized') as reg,
           (array_agg(p.place order by p.at) filter (where p.kind = 'in'))[1] as place,
           (array_agg(p.kind order by p.at desc))[1] = 'in' and max(p.at) > now() - interval '20 hours' as open_in
      from attendance.punches p
     where p.tenant_id = p_tenant and p.user_profile_id = any (p_users) and p.work_date between p_from and p_to and p.superseded_at is null
     group by 1, 2
  ), base as (
    select g.uid, g.day, g.created_at, g.shift_start, g.tracked, g.since, p.first_in, p.last_out, coalesce(p.reg, false) as reg, p.place,
           coalesce(p.open_in, false) as open_in,
           case when attendance.holiday_name(g.uid, g.day) is not null then 'holiday'
                when attendance.is_week_off(g.uid, g.day) then 'week_off' end as off_kind,
           case when p.first_in is not null and p.last_out > p.first_in
                then (extract(epoch from p.last_out - p.first_in) / 60)::integer end as minutes,
           exists (select 1 from public.leave_requests r where r.applicant_id = g.uid and r.status = 'approved' and g.day between r.leave_start and r.leave_end) as on_leave,
           exists (select 1 from public.user_availability a where a.user_profile_id = g.uid and a.date = g.day and a.status = 'half_day') as half_avail,
           exists (select 1 from attendance.requests q where q.user_profile_id = g.uid and q.kind = 'on_duty' and q.status = 'approved' and g.day between q.work_date and q.to_date) as on_duty
      from grid g left join pun p on p.uid = g.uid and p.day = g.day
  )
  select b.uid, b.day,
    case
      when b.day > v_today then 'upcoming'
      when b.day < (b.created_at at time zone 'Asia/Kolkata')::date and b.first_in is null then 'not_joined'
      when b.day < b.since and b.first_in is null then 'before_start'
      when b.first_in is not null then
        case when b.day = v_today and b.open_in then 'working'
             when b.minutes is null then case when b.day = v_today then 'working' else 'missing_out' end
             when b.minutes >= s.full_day_minutes then 'present'
             when b.minutes >= s.half_day_minutes then 'half_day'
             else 'short' end
      when b.off_kind is not null then b.off_kind
      when b.on_duty then 'on_duty'
      when b.on_leave then case when b.half_avail then 'half_leave' else 'leave' end
      when b.day = v_today and v_now_time < s.absent_after then 'not_yet'
      when not b.tracked then 'no_record'
      else 'absent'
    end,
    b.off_kind, b.first_in, b.last_out, b.minutes,
    b.first_in is not null and (b.first_in at time zone 'Asia/Kolkata')::time > b.shift_start + make_interval(mins => s.grace_minutes),
    coalesce(b.place, case when b.on_duty and b.first_in is null then 'tour' end), b.reg, b.open_in
  from base b order by b.uid, b.day;
end $function$;
revoke all on function attendance.day_rows(uuid, uuid[], date, date) from public;

-- The register, My days and Home also return whether the person is in now.
do $migration$
declare f record; v_src text; v_new text;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('attendance_register', 'attendance_days', 'attendance_home') loop
    v_src := pg_get_functiondef(f.oid);
    if v_src ~ '''open'', r\.is_in' then continue; end if;
    v_new := replace(v_src, '''regularized'', r.regularized', '''regularized'', r.regularized, ''open'', r.is_in');
    if v_new = v_src then raise exception '0609: % has no day object to extend', f.oid::regprocedure; end if;
    execute v_new;
  end loop;
end
$migration$;

-- Who checked in today, for Attendance's Working status board. The same people the board may show: everyone in the
-- caller's stores for people who manage availability or see team attendance, the people they approve for, and
-- themselves. Times and day statuses only.
create or replace function public.attendance_presence(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare a public.user_profiles := public.current_profile(); v_day date := coalesce(p_day, attendance.today()); f uuid[]; v_wide boolean; v_users uuid[];
begin
  if a.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  perform public.assert_module_enabled('availability');
  if not public.has_permission('availability.view') and not public.has_permission('attendance.view') then
    raise exception 'Working status is not available to you' using errcode = '42501';
  end if;
  if v_day > attendance.today() or v_day < attendance.today() - 62 then raise exception 'Choose a day in the last two months' using errcode = '22023'; end if;
  -- Attendance switched off in Developer Mode: no check-in facts to show.
  if not public.module_enabled('attendance') then return '[]'::jsonb; end if;
  f := public.org_my_branch_filter();
  v_wide := public.has_permission('availability.manage_others') or public.has_permission('attendance.view_team');
  select array_agg(u.id) into v_users from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.account_status in ('active', 'invited') and u.working_status = 'active' and u.removed_at is null
     and (u.id = a.id or (v_wide and (f is null or u.branch_id = any (f))) or attendance.approves(a.id, u.id));
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.user_profile_id, 'tracked', coalesce(pp.must_check_in, false), 'status', r.status,
      'in', r.first_in, 'out', r.last_out, 'open', r.is_in))
      from attendance.day_rows(a.tenant_id, coalesce(v_users, '{}'), v_day, v_day) r
      left join attendance.people pp on pp.user_profile_id = r.user_profile_id), '[]'::jsonb);
end $function$;
revoke all on function public.attendance_presence(date) from public, anon;
grant execute on function public.attendance_presence(date) to authenticated;
revoke all on function attendance.mark_present(uuid, date) from public;
revoke all on function attendance.lock_day(uuid, date) from public;

create or replace function public.feature_registry()
returns table(id text, parent text)
language sql
immutable
set search_path = ''
as $$
  values
    ('home.check_in', 'home'),
    ('home.your_work', 'home'),
    ('home.follow_ups', 'home'),
    ('home.shifted_clients', 'home'),
    ('crm.v1', 'crm'),
    ('crm.v1.walkin', 'crm.v1'),
    ('crm.v1.dashboard', 'crm.v1'),
    ('crm.v1.follow_ups', 'crm.v1'),
    ('crm.v1.purchase_shifted', 'crm.v1'),
    ('crm.v1.not_bought', 'crm.v1'),
    ('crm.v1.referrals', 'crm.v1'),
    ('crm.v1.clients', 'crm.v1'),
    ('crm.v1.gifts', 'crm.v1'),
    ('crm.v2', 'crm'),
    ('crm.v2.walkin', 'crm.v2'),
    ('crm.v2.dashboard', 'crm.v2'),
    ('crm.v2.follow_ups', 'crm.v2'),
    ('crm.v2.purchase_shifted', 'crm.v2'),
    ('crm.v2.not_bought', 'crm.v2'),
    ('crm.v2.referrals', 'crm.v2'),
    ('crm.v2.clients', 'crm.v2'),
    ('crm.v2.gifts', 'crm.v2'),
    ('checklist_tasks.mine', 'checklist_tasks'),
    ('checklist_tasks.delegated', 'checklist_tasks'),
    ('checklist_tasks.inLoop', 'checklist_tasks'),
    ('checklist_tasks.fms', 'checklist_tasks'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('task_templates.templates', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('notifications.inbox', 'notifications'),
    ('notifications.reminders', 'notifications'),
    ('notifications.templates', 'notifications'),
    ('notifications.rules', 'notifications'),
    ('notifications.logs', 'notifications'),
    ('reports.overview', 'reports'),
    ('reports.em', 'reports'),
    ('reports.insights', 'reports'),
    ('reports.supervision', 'reports'),
    ('reports.tasks', 'reports'),
    ('reports.attendance', 'reports'),
    ('reports.crm', 'reports'),
    ('reports.calls', 'reports'),
    ('reports.fms', 'reports'),
    ('reports.forms', 'reports'),
    ('reports.query_studio', 'reports'),
    ('attendance.today', 'attendance'),
    ('attendance.days', 'attendance'),
    ('attendance.requests', 'attendance'),
    ('attendance.leave', 'attendance'),
    ('attendance.team', 'attendance'),
    ('attendance.team.status', 'attendance.team'),
    ('attendance.salary', 'attendance'),
    ('attendance.setup', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.overview', 'marketing'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.coordinators', 'users'),
    ('settings.calendar', 'settings'),
    ('settings.interface', 'settings'),
    ('settings.organization', 'settings'),
    ('settings.branch', 'settings'),
    ('settings.task-penalties', 'settings'),
    ('settings.daily-checklists', 'settings'),
    ('settings.customer-security', 'settings'),
    ('settings.crm-v2', 'settings'),
    ('settings.data-maintenance', 'settings'),
    ('settings.diagnostics', 'settings')
$$;

notify pgrst, 'reload schema';
