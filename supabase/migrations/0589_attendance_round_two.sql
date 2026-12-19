-- 0589: Attendance, second round (owner 2026-12-19, after the first live test).
-- - A start date: days before attendance started (company) or before a person was set up show as "Not started",
--   not absent, and are paid like before for monthly pay.
-- - Several stores per person (people.branch_ids): they may check in at every location of those stores.
-- - Approvers by store and department (attendance.approvers): a store manager approves their store's staff, HR the
--   back office, a CRM lead the CRM department, and so on. Approvers see and decide requests and the team register
--   of the people they cover, besides those with the permissions. Super Admin keeps everything.
-- - Tour / On duty requests (kind 'on_duty'): approved days count as "On duty" (paid as present) without a check-in.
-- - Holidays for everyone.
set search_path = public, extensions;

alter table attendance.settings add column started_on date not null default attendance.today();
insert into attendance.settings (tenant_id) select id from public.tenants on conflict (tenant_id) do nothing;

alter table attendance.people add column branch_ids uuid[] not null default '{}';
alter table attendance.people add column since date not null default attendance.today();

alter table attendance.requests add column kind text not null default 'correction' check (kind in ('correction', 'on_duty'));
alter table attendance.requests add column to_date date;
alter table attendance.requests add column place text check (place is null or char_length(btrim(place)) between 2 and 120);
alter table attendance.requests drop constraint requests_check;
drop index attendance.requests_one_pending_idx;
create unique index requests_one_pending_idx on attendance.requests (user_profile_id, work_date) where status = 'pending' and kind = 'correction';
alter table attendance.requests add constraint requests_times_check check (kind = 'on_duty' or check_in_at is not null or check_out_at is not null);
alter table attendance.requests add constraint requests_on_duty_check check (kind = 'correction' or (to_date is not null and to_date >= work_date and to_date - work_date <= 31 and place is not null));

create table attendance.approvers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  approver_profile_id uuid not null references public.user_profiles (id),
  branch_id uuid references public.branches (id),
  department_id uuid references public.departments (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id)
);
create unique index approvers_rule_idx on attendance.approvers (approver_profile_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index approvers_tenant_idx on attendance.approvers (tenant_id);

-- Does p_approver approve p_user (a rule covering the person's store and department, never themselves)?
create function attendance.approves(p_approver uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select p_approver <> p_user and exists (
    select 1 from attendance.approvers x join public.user_profiles u on u.id = p_user and u.tenant_id = x.tenant_id
     where x.approver_profile_id = p_approver and (x.branch_id is null or x.branch_id = u.branch_id) and (x.department_id is null or x.department_id = u.department_id))
$$;
create function attendance.is_approver(p_profile uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance.approvers where approver_profile_id = p_profile)
$$;

-- Tells the approvers who cover the person; with no rule for them, HR and Admin who may review.
create function attendance.notify_approvers(p_actor public.user_profiles, p_title text, p_message text) returns void language sql security definer set search_path = public as $$
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  select p_actor.tenant_id, u.id, 'attendance_request', p_title, p_message, '/attendance?tab=requests'
    from public.user_profiles u
   where u.tenant_id = p_actor.tenant_id and u.id <> p_actor.id and u.account_status = 'active' and u.is_login_enabled
     and (attendance.approves(u.id, p_actor.id)
       or (not exists (select 1 from attendance.approvers x where x.tenant_id = p_actor.tenant_id and attendance.approves(x.approver_profile_id, p_actor.id))
           and public.permission_effective_for(u.id, 'attendance.review') and u.user_role in ('hr', 'admin')))
   limit 20
$$;


create or replace function attendance.settings_for(p_tenant uuid) returns attendance.settings language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings;
begin
  select * into s from attendance.settings where tenant_id = p_tenant;
  if s.tenant_id is null then s := row(p_tenant, '10:00', '19:00', 15, 480, 240, 150, 200, false, '12:00', 'calendar', true, true, 0, now(), null, attendance.today())::attendance.settings; end if;
  return s;
end $$;

create or replace function attendance.can_see(p_actor public.user_profiles, p_user uuid, p_permission text default 'attendance.view_team')
returns boolean language plpgsql stable security definer set search_path = public as $$
declare f uuid[];
begin
  if p_user = p_actor.id and p_permission = 'attendance.view_team' then return true; end if;
  if p_permission in ('attendance.view_team', 'attendance.review') and attendance.approves(p_actor.id, p_user) then return true; end if;
  if not public.has_permission(p_permission) then return false; end if;
  f := public.org_my_branch_filter();
  return exists (select 1 from public.user_profiles u where u.id = p_user and u.tenant_id = p_actor.tenant_id and (f is null or u.branch_id = any (f)));
end $$;

create or replace function attendance.allowed_locations(p_user uuid) returns setof attendance.locations language sql stable security definer set search_path = public as $$
  select l.* from attendance.locations l
    join public.user_profiles u on u.id = p_user and u.tenant_id = l.tenant_id
    left join attendance.people pp on pp.user_profile_id = p_user
   where l.is_active and (
     exists (select 1 from attendance.person_locations pl where pl.user_profile_id = p_user and pl.location_id = l.id)
     or l.branch_id = any (coalesce(pp.branch_ids, '{}'))
     or (not exists (select 1 from attendance.person_locations pl where pl.user_profile_id = p_user)
         and coalesce(cardinality(pp.branch_ids), 0) = 0 and l.branch_id = u.branch_id))
$$;

create or replace function attendance.day_rows(p_tenant uuid, p_users uuid[], p_from date, p_to date)
returns table (user_profile_id uuid, day date, status text, off_kind text, first_in timestamptz, last_out timestamptz,
  worked_minutes integer, late boolean, place text, regularized boolean)
language plpgsql stable security definer set search_path = public set jit = off as $$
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
           (array_agg(p.place order by p.at) filter (where p.kind = 'in'))[1] as place
      from attendance.punches p
     where p.tenant_id = p_tenant and p.user_profile_id = any (p_users) and p.work_date between p_from and p_to and p.superseded_at is null
     group by 1, 2
  ), base as (
    select g.uid, g.day, g.created_at, g.shift_start, g.tracked, g.since, p.first_in, p.last_out, coalesce(p.reg, false) as reg, p.place,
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
        case when b.minutes is null then case when b.day = v_today then 'working' else 'missing_out' end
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
    coalesce(b.place, case when b.on_duty and b.first_in is null then 'tour' end), b.reg
  from base b order by b.uid, b.day;
end $$;

create or replace function attendance.mark_no_shows(p_at timestamptz default now()) returns integer language plpgsql security definer set search_path = public as $$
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
        perform attendance.record_availability(r.id, v_day, 'absent', 'No check-in by ' || to_char(s.absent_after, 'HH24:MI') || ' (attendance)');
        v_count := v_count + 1;
      exception when others then
        insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
        values (s.tenant_id, null, 'attendance_no_show_failed', 'attendance', r.id, jsonb_build_object('day', v_day, 'error', sqlerrm));
      end;
    end loop;
  end loop;
  return v_count;
end $$;

create or replace function public.attendance_home() returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); s attendance.settings := attendance.settings_for(a.tenant_id); pp attendance.people;
  v_day date := attendance.today(); v_today jsonb;
begin
  select * into pp from attendance.people where user_profile_id = a.id;
  select jsonb_build_object('day', r.day, 'status', r.status, 'off', r.off_kind, 'in', r.first_in, 'out', r.last_out, 'minutes', r.worked_minutes, 'late', r.late, 'place', r.place, 'regularized', r.regularized) into v_today from attendance.day_rows(a.tenant_id, array[a.id], v_day, v_day) r;
  return jsonb_build_object(
    'me', jsonb_build_object('id', a.id, 'name', a.employee_name, 'code', a.employee_code, 'branch', (select name from public.branches where id = a.branch_id),
      'designation', (select label from public.dropdown_masters where id = a.designation_id), 'week_off', a.week_off),
    'can', jsonb_build_object('check_in', public.has_permission('attendance.check_in'), 'view_team', public.has_permission('attendance.view_team') or attendance.is_approver(a.id),
      'review', public.has_permission('attendance.review') or attendance.is_approver(a.id), 'manage', public.has_permission('attendance.manage'), 'payroll', public.has_permission('attendance.payroll')),
    'settings', jsonb_build_object('shift_start', to_char(coalesce(pp.shift_start, s.shift_start), 'HH24:MI'), 'shift_end', to_char(coalesce(pp.shift_end, s.shift_end), 'HH24:MI'),
      'grace_minutes', s.grace_minutes, 'max_accuracy_m', s.max_accuracy_m, 'auto_absent', s.auto_absent, 'absent_after', to_char(s.absent_after, 'HH24:MI')),
    'rule', jsonb_build_object('check_mode', coalesce(pp.check_mode, 'assigned'), 'allow_outside', coalesce(pp.allow_outside, false), 'must_check_in', coalesce(pp.must_check_in, false)),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'latitude', l.latitude, 'longitude', l.longitude, 'radius_m', l.radius_m) order by l.name)
      from attendance.allowed_locations(a.id) l), '[]'::jsonb),
    'today', v_today,
    'punches', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'at', p.at, 'place', p.place, 'source', p.source, 'note', p.note,
      'location', (select name from attendance.locations where id = p.location_id)) order by p.at)
      from attendance.punches p where p.user_profile_id = a.id and p.work_date = v_day and p.superseded_at is null), '[]'::jsonb),
    'pending_mine', (select count(*) from attendance.requests where user_profile_id = a.id and status = 'pending'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) order by h.day) from attendance.holidays h
      where h.tenant_id = a.tenant_id and h.day >= v_day and h.day <= v_day + 120 and (h.branch_id is null or h.branch_id = a.branch_id)), '[]'::jsonb),
    'pending_review', case when public.has_permission('attendance.review') or attendance.is_approver(a.id) then
      (select count(*) from attendance.requests q where q.tenant_id = a.tenant_id and q.status = 'pending' and q.user_profile_id <> a.id
        and attendance.can_see(a, q.user_profile_id, 'attendance.review')) else 0 end);
end $$;

create or replace function public.attendance_register(p_from date, p_to date, p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); f uuid[]; v_users uuid[];
begin
  if not public.has_permission('attendance.view_team') and not attendance.is_approver(a.id) then raise exception 'Team attendance is not available to you' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to 62 days' using errcode = '22023'; end if;
  f := public.org_my_branch_filter();
  select array_agg(u.id) into v_users from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
     and ((public.has_permission('attendance.view_team') and (f is null or u.branch_id = any (f))) or attendance.approves(a.id, u.id))
     and (p_branch is null or u.branch_id = p_branch);
  return jsonb_build_object('from', p_from, 'to', p_to, 'people', coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'code', u.employee_code,
      'branch', (select name from public.branches where id = u.branch_id), 'days', d.days, 'totals', d.totals) order by u.employee_name)
      from public.user_profiles u
      join lateral (
        select jsonb_agg(jsonb_build_object('day', r.day, 'status', r.status, 'off', r.off_kind, 'in', r.first_in, 'out', r.last_out, 'minutes', r.worked_minutes, 'late', r.late, 'place', r.place, 'regularized', r.regularized) order by r.day) as days,
          jsonb_build_object(
            'present', count(*) filter (where r.status = 'present'), 'half_day', count(*) filter (where r.status = 'half_day'),
            'short', count(*) filter (where r.status = 'short'), 'missing_out', count(*) filter (where r.status = 'missing_out'),
            'absent', count(*) filter (where r.status = 'absent'), 'no_record', count(*) filter (where r.status = 'no_record'), 'leave', count(*) filter (where r.status = 'leave'),
            'half_leave', count(*) filter (where r.status = 'half_leave'), 'week_off', count(*) filter (where r.status = 'week_off'),
            'holiday', count(*) filter (where r.status = 'holiday'), 'late', count(*) filter (where r.late),
            'off_day_worked', count(*) filter (where r.off_kind is not null and r.first_in is not null),
            'outside', count(*) filter (where r.place in ('other_branch', 'outside', 'field')),
            'minutes', coalesce(sum(r.worked_minutes), 0)) as totals
          from attendance.day_rows(a.tenant_id, array[u.id], p_from, p_to) r) d on true
     where u.id = any (coalesce(v_users, '{}'))), '[]'::jsonb));
end $$;

create or replace function public.attendance_request_save(p_date date, p_check_in time, p_check_out time, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_row attendance.requests;
  v_in timestamptz := case when p_check_in is not null then (p_date + p_check_in) at time zone 'Asia/Kolkata' end;
  v_out timestamptz := case when p_check_out is not null then (p_date + p_check_out) at time zone 'Asia/Kolkata' end;
begin
  if p_date is null or p_date > attendance.today() or p_date < attendance.today() - 31 then raise exception 'Choose a day in the last 31 days' using errcode = '22023'; end if;
  if v_in is null and v_out is null then raise exception 'Give the check-in time, the check-out time, or both' using errcode = '22023'; end if;
  if v_in is not null and v_out is not null and v_out <= v_in then raise exception 'Check-out must be after check-in' using errcode = '22023'; end if;
  if v_out is not null and v_out > now() then raise exception 'That time has not come yet' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason' using errcode = '22023'; end if;
  if exists (select 1 from attendance.requests where user_profile_id = a.id and work_date = p_date and status = 'pending') then
    raise exception 'You already asked for this day. Cancel that request first.' using errcode = '23505';
  end if;
  insert into attendance.requests (tenant_id, user_profile_id, work_date, check_in_at, check_out_at, reason)
  values (a.tenant_id, a.id, p_date, v_in, v_out, btrim(p_reason)) returning * into v_row;
  perform attendance.audit(a, 'attendance_request_created', v_row.id, null, to_jsonb(v_row));
  perform attendance.notify_approvers(a, 'Attendance correction to review', a.employee_name || ' asked to correct ' || to_char(p_date, 'DD Mon'));
  return v_row.id;
end $$;

create function public.attendance_on_duty_save(p_from date, p_to date, p_place text, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_row attendance.requests;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose up to 31 days' using errcode = '22023'; end if;
  if p_from < attendance.today() - 31 then raise exception 'Choose days from the last 31 days or later' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_place, ''))) < 2 then raise exception 'Write where you will be' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the purpose' using errcode = '22023'; end if;
  if exists (select 1 from attendance.requests where user_profile_id = a.id and kind = 'on_duty' and status in ('pending', 'approved')
               and daterange(work_date, to_date, '[]') && daterange(p_from, p_to, '[]')) then
    raise exception 'You already have a tour / on duty request for these days' using errcode = '23505';
  end if;
  insert into attendance.requests (tenant_id, user_profile_id, kind, work_date, to_date, place, reason)
  values (a.tenant_id, a.id, 'on_duty', p_from, p_to, btrim(p_place), btrim(p_reason)) returning * into v_row;
  perform attendance.audit(a, 'attendance_on_duty_requested', v_row.id, null, to_jsonb(v_row));
  perform attendance.notify_approvers(a, 'Tour / on duty to review', a.employee_name || ': ' || btrim(p_place) || ', ' || to_char(p_from, 'DD Mon')
    || case when p_to > p_from then ' – ' || to_char(p_to, 'DD Mon') else '' end);
  return v_row.id;
end $$;

create or replace function public.attendance_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_old attendance.requests; v_new attendance.requests;
begin
  select * into v_old from attendance.requests where id = p_id and tenant_id = a.tenant_id for update;
  if v_old.id is null or not attendance.can_see(a, v_old.user_profile_id, 'attendance.review') then raise exception 'This request is not available to you' using errcode = '42501'; end if;
  if v_old.user_profile_id = a.id then raise exception 'Someone else must decide your own request' using errcode = '42501'; end if;
  if v_old.status <> 'pending' then raise exception 'This request was already decided' using errcode = '22023'; end if;
  if not p_approve and char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write why it is rejected' using errcode = '22023'; end if;
  update attendance.requests set status = case when p_approve then 'approved' else 'rejected' end, reviewed_by = a.id, reviewed_at = now(),
    review_note = nullif(btrim(p_note), '') where id = p_id returning * into v_new;
  if p_approve and v_old.kind = 'on_duty' then
    perform attendance.clear_auto_absence(v_old.user_profile_id, d::date) from generate_series(v_old.work_date, least(v_old.to_date, attendance.today()), interval '1 day') d;
  elsif p_approve then
    if v_old.check_in_at is not null then
      update attendance.punches set superseded_at = now() where user_profile_id = v_old.user_profile_id and work_date = v_old.work_date and kind = 'in' and superseded_at is null;
      insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place, request_id, note)
      values (v_old.tenant_id, v_old.user_profile_id, v_old.work_date, 'in', v_old.check_in_at, 'regularized', 'regularized', p_id, left(v_old.reason, 300));
    end if;
    if v_old.check_out_at is not null then
      update attendance.punches set superseded_at = now() where user_profile_id = v_old.user_profile_id and work_date = v_old.work_date and kind = 'out' and superseded_at is null;
      insert into attendance.punches (tenant_id, user_profile_id, work_date, kind, at, source, place, request_id, note)
      values (v_old.tenant_id, v_old.user_profile_id, v_old.work_date, 'out', v_old.check_out_at, 'regularized', 'regularized', p_id, left(v_old.reason, 300));
    end if;
    perform attendance.clear_auto_absence(v_old.user_profile_id, v_old.work_date);
  end if;
  perform attendance.audit(a, case when p_approve then 'attendance_request_approved' else 'attendance_request_rejected' end, p_id, to_jsonb(v_old), to_jsonb(v_new));
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  values (a.tenant_id, v_old.user_profile_id, 'attendance_decision', case when v_old.kind = 'on_duty' then case when p_approve then 'Tour / on duty approved' else 'Tour / on duty rejected' end when p_approve then 'Attendance correction approved' else 'Attendance correction rejected' end,
    to_char(v_old.work_date, 'DD Mon') || coalesce(': ' || nullif(btrim(p_note), ''), ''), '/attendance?tab=requests');
end $$;

create or replace function public.attendance_requests(p_view text, p_status text default 'pending') returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  if p_view not in ('mine', 'review') or coalesce(p_status, 'all') not in ('pending', 'approved', 'rejected', 'cancelled', 'all') then raise exception 'Unknown list' using errcode = '22023'; end if;
  if p_view = 'review' and not public.has_permission('attendance.review') and not attendance.is_approver(a.id) then raise exception 'Reviewing is not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'to_day', q.to_date, 'place', q.place, 'user_id', q.user_profile_id, 'name', u.employee_name,
      'branch', (select name from public.branches where id = u.branch_id), 'day', q.work_date, 'check_in', q.check_in_at, 'check_out', q.check_out_at,
      'reason', q.reason, 'status', q.status, 'created_at', q.created_at, 'reviewed_at', q.reviewed_at, 'review_note', q.review_note,
      'reviewer', (select employee_name from public.user_profiles where id = q.reviewed_by),
      'recorded', (select jsonb_build_object('in', min(p.at) filter (where p.kind = 'in'), 'out', max(p.at) filter (where p.kind = 'out'))
        from attendance.punches p where p.user_profile_id = q.user_profile_id and p.work_date = q.work_date and p.source = 'device'))
      order by q.work_date desc, q.created_at desc)
    from attendance.requests q join public.user_profiles u on u.id = q.user_profile_id
   where q.tenant_id = a.tenant_id and (p_status = 'all' or q.status = p_status)
     and case when p_view = 'mine' then q.user_profile_id = a.id
              else q.user_profile_id <> a.id and attendance.can_see(a, q.user_profile_id, 'attendance.review') end
   limit 300), '[]'::jsonb);
end $$;

create or replace function public.attendance_people(p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); f uuid[] := public.org_my_branch_filter(); v_pay boolean := public.has_permission('attendance.payroll');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'code', u.employee_code, 'role', u.user_role,
      'branch_id', u.branch_id, 'branch', b.name, 'week_off', u.week_off, 'set_up', pp.user_profile_id is not null,
      'check_mode', coalesce(pp.check_mode, 'assigned'), 'allow_outside', coalesce(pp.allow_outside, false), 'must_check_in', coalesce(pp.must_check_in, false),
      'shift_start', to_char(pp.shift_start, 'HH24:MI'), 'shift_end', to_char(pp.shift_end, 'HH24:MI'),
      'department_id', u.department_id, 'department', (select name from public.departments where id = u.department_id),
      'branch_ids', coalesce(to_jsonb(pp.branch_ids), '[]'::jsonb), 'since', pp.since,
      'location_ids', coalesce((select jsonb_agg(pl.location_id) from attendance.person_locations pl where pl.user_profile_id = u.id), '[]'::jsonb),
      'pay_basis', case when v_pay then pp.pay_basis end, 'pay_rate', case when v_pay then pp.pay_rate end) order by u.employee_name)
    from public.user_profiles u left join public.branches b on b.id = u.branch_id left join attendance.people pp on pp.user_profile_id = u.id
   where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
     and (f is null or u.branch_id = any (f)) and (p_branch is null or u.branch_id = p_branch)), '[]'::jsonb);
end $$;

create or replace function public.attendance_person_save(p_user uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.people; v_new attendance.people; v_locs uuid[];
begin
  perform public.assert_json_keys(p, array['check_mode', 'allow_outside', 'must_check_in', 'shift_start', 'shift_end', 'location_ids', 'branch_ids', 'pay_basis', 'pay_rate'], 'person');
  if not attendance.can_see(a, p_user, 'attendance.manage') then raise exception 'This person is outside your scope' using errcode = '42501'; end if;
  select * into v_old from attendance.people where user_profile_id = p_user for update;
  if (p ? 'pay_basis' or p ? 'pay_rate') and not public.has_permission('attendance.payroll') then raise exception 'Pay is set by payroll' using errcode = '42501'; end if;
  insert into attendance.people as t (user_profile_id, tenant_id, check_mode, allow_outside, must_check_in, shift_start, shift_end, pay_basis, pay_rate, updated_by)
  values (p_user, a.tenant_id, coalesce(p ->> 'check_mode', 'assigned'), coalesce((p ->> 'allow_outside')::boolean, false), coalesce((p ->> 'must_check_in')::boolean, true),
    nullif(p ->> 'shift_start', '')::time, nullif(p ->> 'shift_end', '')::time,
    case when p ? 'pay_basis' then nullif(p ->> 'pay_basis', '') else v_old.pay_basis end,
    case when p ? 'pay_rate' then nullif(p ->> 'pay_rate', '')::numeric else v_old.pay_rate end, a.id)
  on conflict (user_profile_id) do update set check_mode = excluded.check_mode, allow_outside = excluded.allow_outside, must_check_in = excluded.must_check_in,
    shift_start = excluded.shift_start, shift_end = excluded.shift_end, pay_basis = excluded.pay_basis, pay_rate = excluded.pay_rate, updated_at = now(), updated_by = a.id
  returning * into v_new;
  if p ? 'location_ids' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_locs from jsonb_array_elements_text(p -> 'location_ids') x;
    if exists (select 1 from unnest(v_locs) l where not exists (select 1 from attendance.locations x where x.id = l and x.tenant_id = a.tenant_id and x.is_active)) then
      raise exception 'Unknown location' using errcode = '22023';
    end if;
    delete from attendance.person_locations where user_profile_id = p_user;
    insert into attendance.person_locations (tenant_id, user_profile_id, location_id) select a.tenant_id, p_user, l from unnest(v_locs) l;
  end if;
  if p ? 'branch_ids' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_locs from jsonb_array_elements_text(p -> 'branch_ids') x;
    if exists (select 1 from unnest(v_locs) l where not exists (select 1 from public.branches b where b.id = l and b.tenant_id = a.tenant_id)) then
      raise exception 'Unknown store' using errcode = '22023';
    end if;
    update attendance.people set branch_ids = v_locs where user_profile_id = p_user returning * into v_new;
  end if;
  perform attendance.audit(a, 'attendance_person_saved', p_user, to_jsonb(v_old), to_jsonb(v_new) || jsonb_build_object('location_ids', p -> 'location_ids', 'branch_ids', p -> 'branch_ids'));
end $$;

create or replace function attendance.slip(p_tenant uuid, p_user uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings := attendance.settings_for(p_tenant); pp attendance.people; v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; c record; v_days integer; v_divisor numeric; v_rate numeric;
  v_paid numeric := 0; v_extra numeric := 0; v_hours numeric := 0; v_gross numeric := 0; v_lines jsonb := '[]'; v_notes jsonb := '[]';
begin
  select * into pp from attendance.people where user_profile_id = p_user;
  select count(*) filter (where status in ('present', 'on_duty') and off_kind is null) as present,
         count(*) filter (where status in ('half_day', 'missing_out') and off_kind is null) as half,
         count(*) filter (where status = 'short' and off_kind is null) as short,
         count(*) filter (where status = 'missing_out') as missing_out,
         count(*) filter (where status = 'week_off') as week_off, count(*) filter (where status = 'holiday') as holiday,
         count(*) filter (where status = 'leave') as leave, count(*) filter (where status = 'half_leave') as half_leave,
         count(*) filter (where status = 'absent') as absent, count(*) filter (where status = 'not_joined') as not_joined,
         count(*) filter (where status in ('no_record', 'before_start')) as no_record,
         count(*) filter (where status in ('upcoming', 'not_yet', 'working')) as open_days,
         count(*) filter (where off_kind is not null and status = 'present') as off_full,
         count(*) filter (where off_kind is not null and status in ('half_day', 'missing_out')) as off_half,
         count(*) filter (where late) as late,
         coalesce(sum(worked_minutes), 0) as minutes
    into c from attendance.day_rows(p_tenant, array[p_user], v_from, v_to);
  v_days := v_to - v_from + 1;
  v_rate := coalesce(pp.pay_rate, 0);
  v_hours := round(c.minutes / 60.0, 2);
  if pp.pay_basis is null or pp.pay_rate is null then v_notes := v_notes || to_jsonb('Pay basis and rate are not set yet.'::text); end if;
  if c.open_days > 0 then v_notes := v_notes || to_jsonb('The month is not over: ' || c.open_days || ' day(s) still open.'); end if;
  if c.no_record > 0 and pp.pay_basis = 'monthly' then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) without a check-in record are paid (before attendance started, or the person does not have to check in).'); end if;
  if c.missing_out > 0 then v_notes := v_notes || to_jsonb(c.missing_out || ' day(s) without check-out count as half days until corrected.'); end if;
  if pp.pay_basis = 'monthly' then
    v_divisor := case when s.month_days = 'fixed_30' then 30 else v_days end;
    v_paid := c.present + 0.5 * c.half + c.week_off + c.holiday + c.no_record + case when s.paid_leave then c.leave + 0.5 * c.half_leave else 0 end;
    v_extra := case when s.pay_off_day_work then c.off_full + 0.5 * c.off_half else 0 end;
    v_gross := round(v_rate / v_divisor * (v_paid + v_extra), 2);
    v_lines := jsonb_build_array(jsonb_build_object('label', 'Salary for ' || v_paid || ' paid day(s) of ' || v_divisor, 'amount', round(v_rate / v_divisor * v_paid, 2)));
    if v_extra > 0 then v_lines := v_lines || jsonb_build_object('label', 'Worked on ' || v_extra || ' week off / holiday day(s)', 'amount', round(v_rate / v_divisor * v_extra, 2)); end if;
  elsif pp.pay_basis = 'daily' then
    v_paid := c.present + 0.5 * c.half + c.off_full + 0.5 * c.off_half;
    v_gross := round(v_rate * v_paid, 2);
    v_lines := jsonb_build_array(jsonb_build_object('label', v_paid || ' day(s) at ' || v_rate || ' a day', 'amount', v_gross));
  elsif pp.pay_basis = 'hourly' then
    v_paid := v_hours;
    v_gross := round(v_rate * v_hours, 2);
    v_lines := jsonb_build_array(jsonb_build_object('label', v_hours || ' hour(s) at ' || v_rate || ' an hour', 'amount', v_gross));
  end if;
  return jsonb_build_object('user_id', p_user, 'name', (select employee_name from public.user_profiles where id = p_user),
    'code', (select employee_code from public.user_profiles where id = p_user), 'month', v_from, 'basis', pp.pay_basis, 'rate', pp.pay_rate,
    'month_days', v_days, 'paid_days', v_paid + v_extra, 'hours', v_hours,
    'counts', jsonb_build_object('present', c.present, 'half_day', c.half, 'short', c.short, 'missing_out', c.missing_out, 'week_off', c.week_off,
      'holiday', c.holiday, 'leave', c.leave, 'half_leave', c.half_leave, 'absent', c.absent, 'off_day_worked', c.off_full + c.off_half, 'late', c.late,
      'not_joined', c.not_joined, 'no_record', c.no_record),
    'earnings', v_lines, 'deductions', '[]'::jsonb, 'gross', v_gross, 'total_deductions', 0, 'net', round(v_gross), 'notes', v_notes, 'complete', c.open_days = 0);
end $$;

create or replace function public.attendance_setup() returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); s attendance.settings := attendance.settings_for(a.tenant_id);
begin
  return jsonb_build_object(
    'settings', jsonb_build_object('shift_start', to_char(s.shift_start, 'HH24:MI'), 'shift_end', to_char(s.shift_end, 'HH24:MI'), 'grace_minutes', s.grace_minutes,
      'full_day_minutes', s.full_day_minutes, 'half_day_minutes', s.half_day_minutes, 'default_radius_m', s.default_radius_m, 'max_accuracy_m', s.max_accuracy_m,
      'auto_absent', s.auto_absent, 'absent_after', to_char(s.absent_after, 'HH24:MI'), 'month_days', s.month_days, 'paid_leave', s.paid_leave,
      'pay_off_day_work', s.pay_off_day_work, 'version', s.version),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'branch_id', l.branch_id, 'branch', b.name, 'latitude', l.latitude,
      'longitude', l.longitude, 'radius_m', l.radius_m, 'people', (select count(*) from attendance.person_locations pl where pl.location_id = l.id)) order by l.name)
      from attendance.locations l left join public.branches b on b.id = l.branch_id where l.tenant_id = a.tenant_id and l.is_active), '[]'::jsonb),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'day', h.day, 'name', h.name, 'branch_id', h.branch_id, 'branch', b.name) order by h.day)
      from attendance.holidays h left join public.branches b on b.id = h.branch_id where h.tenant_id = a.tenant_id and h.day >= attendance.today() - 400), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'branch', b.name) order by d.name, b.name) from public.departments d left join public.branches b on b.id = d.branch_id
      where d.tenant_id = a.tenant_id), '[]'::jsonb),
    'approvers', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'approver_id', x.approver_profile_id, 'approver', u.employee_name, 'branch_id', x.branch_id, 'branch', b.name,
      'department_id', x.department_id, 'department', d.name) order by u.employee_name, b.name, d.name)
      from attendance.approvers x join public.user_profiles u on u.id = x.approver_profile_id left join public.branches b on b.id = x.branch_id left join public.departments d on d.id = x.department_id
      where x.tenant_id = a.tenant_id), '[]'::jsonb),
    'started_on', s.started_on,
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name) from public.branches b
      where b.tenant_id = a.tenant_id and b.is_active and public.org_branch_visible(a.tenant_id, a.id, b.id)), '[]'::jsonb));
end $$;

create function public.attendance_approver_save(p_approver uuid, p_branch uuid default null, p_department uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_new attendance.approvers;
begin
  if not exists (select 1 from public.user_profiles u where u.id = p_approver and u.tenant_id = a.tenant_id and u.account_status = 'active') then raise exception 'Choose an active person' using errcode = '22023'; end if;
  if p_branch is not null and not exists (select 1 from public.branches b where b.id = p_branch and b.tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  if p_department is not null and not exists (select 1 from public.departments d where d.id = p_department and d.tenant_id = a.tenant_id) then raise exception 'Unknown department' using errcode = '22023'; end if;
  insert into attendance.approvers (tenant_id, approver_profile_id, branch_id, department_id, created_by) values (a.tenant_id, p_approver, p_branch, p_department, a.id) returning * into v_new;
  perform attendance.audit(a, 'attendance_approver_added', v_new.id, null, to_jsonb(v_new));
  return v_new.id;
exception when unique_violation then raise exception 'This person already approves for that store and department' using errcode = '23505';
end $$;

create function public.attendance_approver_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.approvers;
begin
  delete from attendance.approvers where id = p_id and tenant_id = a.tenant_id returning * into v_old;
  if v_old.id is null then raise exception 'Not found' using errcode = 'P0002'; end if;
  perform attendance.audit(a, 'attendance_approver_removed', p_id, to_jsonb(v_old), null);
end $$;

-- The start date (attendance.manage): days before it are not counted as absent.
create function public.attendance_start_save(p_day date) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old date := (attendance.settings_for(a.tenant_id)).started_on;
begin
  if p_day is null or p_day > attendance.today() + 60 then raise exception 'Choose a date' using errcode = '22023'; end if;
  insert into attendance.settings (tenant_id, started_on, updated_by) values (a.tenant_id, p_day, a.id)
  on conflict (tenant_id) do update set started_on = excluded.started_on, updated_at = now(), updated_by = a.id, version = attendance.settings.version + 1;
  perform attendance.audit(a, 'attendance_start_changed', null, jsonb_build_object('started_on', v_old), jsonb_build_object('started_on', p_day));
end $$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'attendance\_%' loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'attendance'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
