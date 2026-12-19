-- 0587: Attendance (owner brief 2026-12-19). Daily check-in and check-out inside set locations (several per person,
-- or anywhere, or visits away from them), regularization requests decided by HR, week offs and holidays, daily,
-- weekly and monthly registers, pay basis (monthly, daily or hourly) and published salary slips.
--
-- Everything lives in the private schema `attendance`: no table is granted to a browser role, so the only way in is
-- the audited public.attendance_* functions below. Times come from the server clock, never the phone. Leave stays in
-- Availability (leave_requests, migrations 0174-0178) and is read here. A person who must check in and has not by the
-- company's cut-off is marked absent through a system copy of the existing availability contract, so their tasks go
-- to their buddy exactly as when HR marks them absent; a later check-in gives the work back. That job does nothing
-- until "Mark absent when nobody checks in" is switched on. docs/ATTENDANCE.md describes the module.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('attendance.view', 'module', 'attendance', '{super_admin,admin,manager,hr,crm,staff,doer,housekeeping}', 1700),
('attendance.check_in', 'action', null, '{super_admin,admin,manager,hr,crm,staff,doer,housekeeping}', 1710),
('attendance.view_team', 'action', null, '{super_admin,admin,manager,hr}', 1720),
('attendance.review', 'action', null, '{super_admin,admin,hr}', 1730),
('attendance.manage', 'action', null, '{super_admin,admin,hr}', 1740),
('attendance.payroll', 'action', null, '{super_admin,hr}', 1750);
-- permission-catalog:end

do $$ declare d text; begin
  d := pg_get_functiondef('public.default_section_availability()'::regprocedure);
  if position('''attendance''' in d) = 0 then
    if position('''home'', true,' in d) = 0 then raise exception '0587: default_section_availability has changed'; end if;
    execute replace(d, '''home'', true,', '''attendance'', true, ''home'', true,');
  end if;
  d := pg_get_functiondef('public.validated_section_availability(jsonb)'::regprocedure);
  if position('''attendance''' in d) = 0 then
    if position('''marketing''' in d) = 0 then raise exception '0587: validated_section_availability has changed'; end if;
    execute replace(d, '''marketing''', '''marketing'',''attendance''');
  end if;
end $$;

-- Availability rows written by attendance are marked so a manual decision is never overwritten.
alter table public.user_availability drop constraint if exists user_availability_source_check;
alter table public.user_availability add constraint user_availability_source_check
  check (source = any (array['manual', 'weekly_off', 'attendance']));

create schema attendance;
revoke all on schema attendance from public, anon, authenticated;
comment on schema attendance is 'Migration 0587: attendance. Reached only through public.attendance_* functions.';

create table attendance.settings (
  tenant_id uuid primary key references public.tenants (id),
  shift_start time not null default '10:00',
  shift_end time not null default '19:00',
  grace_minutes integer not null default 15 check (grace_minutes between 0 and 240),
  full_day_minutes integer not null default 480 check (full_day_minutes between 60 and 1440),
  half_day_minutes integer not null default 240 check (half_day_minutes between 30 and 1440),
  default_radius_m integer not null default 150 check (default_radius_m between 25 and 5000),
  max_accuracy_m integer not null default 200 check (max_accuracy_m between 10 and 5000),
  auto_absent boolean not null default false,
  absent_after time not null default '12:00',
  month_days text not null default 'calendar' check (month_days in ('calendar', 'fixed_30')),
  paid_leave boolean not null default true,
  pay_off_day_work boolean not null default true,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  check (half_day_minutes <= full_day_minutes)
);

create table attendance.locations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  branch_id uuid references public.branches (id),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  latitude numeric(9, 6) not null check (latitude between -90 and 90),
  longitude numeric(9, 6) not null check (longitude between -180 and 180),
  radius_m integer not null check (radius_m between 25 and 5000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);
create index locations_tenant_idx on attendance.locations (tenant_id) where is_active;

-- One row per person who is set up. No row: may check in at their store's locations; never marked absent automatically.
create table attendance.people (
  user_profile_id uuid primary key references public.user_profiles (id),
  tenant_id uuid not null references public.tenants (id),
  check_mode text not null default 'assigned' check (check_mode in ('assigned', 'anywhere')),
  allow_outside boolean not null default false,
  must_check_in boolean not null default true,
  shift_start time,
  shift_end time,
  pay_basis text check (pay_basis in ('monthly', 'daily', 'hourly')),
  pay_rate numeric(12, 2) check (pay_rate >= 0 and pay_rate <= 10000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);

create table attendance.person_locations (
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  location_id uuid not null references attendance.locations (id),
  primary key (user_profile_id, location_id)
);

create table attendance.holidays (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  day date not null,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  branch_id uuid references public.branches (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id)
);
create unique index holidays_day_idx on attendance.holidays (tenant_id, day, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- A week off moved for one date: 'working_day' on the usual week off, 'week_off' on another day.
create table attendance.day_overrides (
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  day date not null,
  kind text not null check (kind in ('week_off', 'working_day')),
  note text check (note is null or char_length(note) <= 200),
  set_by uuid references public.user_profiles (id),
  set_at timestamptz not null default now(),
  primary key (user_profile_id, day)
);

create table attendance.requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  work_date date not null,
  check_in_at timestamptz,
  check_out_at timestamptz,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by uuid references public.user_profiles (id),
  reviewed_at timestamptz,
  review_note text check (review_note is null or char_length(review_note) <= 500),
  created_at timestamptz not null default now(),
  check (check_in_at is not null or check_out_at is not null),
  check (check_in_at is null or check_out_at is null or check_out_at > check_in_at)
);
create unique index requests_one_pending_idx on attendance.requests (user_profile_id, work_date) where status = 'pending';
create index requests_tenant_status_idx on attendance.requests (tenant_id, status, work_date);

create table attendance.punches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  work_date date not null,
  kind text not null check (kind in ('in', 'out')),
  at timestamptz not null default now(),
  source text not null default 'device' check (source in ('device', 'regularized')),
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  accuracy_m integer,
  location_id uuid references attendance.locations (id),
  distance_m integer,
  place text not null check (place in ('office', 'other_branch', 'outside', 'field', 'regularized')),
  note text check (note is null or char_length(note) <= 300),
  request_id uuid references attendance.requests (id),
  superseded_at timestamptz,
  created_at timestamptz not null default now()
);
create index punches_person_day_idx on attendance.punches (user_profile_id, work_date) where superseded_at is null;
create index punches_tenant_day_idx on attendance.punches (tenant_id, work_date) where superseded_at is null;

create table attendance.payslips (
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  month date not null check (extract(day from month) = 1),
  slip jsonb not null,
  gross numeric(14, 2) not null,
  net numeric(14, 2) not null,
  version integer not null default 1,
  published_at timestamptz not null default now(),
  published_by uuid references public.user_profiles (id),
  primary key (user_profile_id, month)
);

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create function attendance.distance_m(p_lat1 numeric, p_lng1 numeric, p_lat2 numeric, p_lng2 numeric)
returns integer language sql immutable as $$
  select round(2 * 6371000 * asin(sqrt(
    power(sin(radians((p_lat2 - p_lat1)::float8) / 2), 2)
    + cos(radians(p_lat1::float8)) * cos(radians(p_lat2::float8)) * power(sin(radians((p_lng2 - p_lng1)::float8) / 2), 2))))::integer
$$;

create function attendance.settings_for(p_tenant uuid) returns attendance.settings language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings;
begin
  select * into s from attendance.settings where tenant_id = p_tenant;
  if s.tenant_id is null then s := row(p_tenant, '10:00', '19:00', 15, 480, 240, 150, 200, false, '12:00', 'calendar', true, true, 0, now(), null)::attendance.settings; end if;
  return s;
end $$;

create function attendance.actor() returns public.user_profiles language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles;
begin
  perform public.assert_module_enabled('attendance');
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() or not public.has_permission('attendance.view') then
    raise exception 'Attendance is not available to you' using errcode = '42501';
  end if;
  return a;
end $$;

-- Self, or someone in the actor's store scope when the actor holds p_permission.
create function attendance.can_see(p_actor public.user_profiles, p_user uuid, p_permission text default 'attendance.view_team')
returns boolean language plpgsql stable security definer set search_path = public as $$
declare f uuid[];
begin
  if p_user = p_actor.id and p_permission = 'attendance.view_team' then return true; end if;
  if not public.has_permission(p_permission) then return false; end if;
  f := public.org_my_branch_filter();
  return exists (select 1 from public.user_profiles u where u.id = p_user and u.tenant_id = p_actor.tenant_id and (f is null or u.branch_id = any (f)));
end $$;

create function attendance.audit(p_actor public.user_profiles, p_action text, p_record uuid, p_old jsonb, p_new jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (p_actor.tenant_id, p_actor.id, p_action, 'attendance', p_record, p_old, p_new)
$$;

create function attendance.is_week_off(p_user uuid, p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select o.kind = 'week_off' from attendance.day_overrides o where o.user_profile_id = p_user and o.day = p_day),
    exists (select 1 from public.user_profiles u where u.id = p_user and lower(to_char(p_day, 'FMday')) = any (select lower(btrim(w)) from unnest(u.week_off) w)))
$$;

create function attendance.holiday_name(p_user uuid, p_day date) returns text language sql stable security definer set search_path = public as $$
  select h.name from attendance.holidays h join public.user_profiles u on u.id = p_user and u.tenant_id = h.tenant_id
   where h.day = p_day and (h.branch_id is null or h.branch_id = u.branch_id) order by h.branch_id nulls last limit 1
$$;

-- Locations where the person checks in as "office": their own list, else their store's locations.
create function attendance.allowed_locations(p_user uuid) returns setof attendance.locations language sql stable security definer set search_path = public as $$
  select l.* from attendance.locations l join public.user_profiles u on u.id = p_user and u.tenant_id = l.tenant_id
   where l.is_active and (
     exists (select 1 from attendance.person_locations pl where pl.user_profile_id = p_user and pl.location_id = l.id)
     or (not exists (select 1 from attendance.person_locations pl where pl.user_profile_id = p_user) and l.branch_id = u.branch_id))
$$;

-- One row per person and date: what the day was. Shared by the screens, the registers and salary.
create function attendance.day_rows(p_tenant uuid, p_users uuid[], p_from date, p_to date)
returns table (user_profile_id uuid, day date, status text, off_kind text, first_in timestamptz, last_out timestamptz,
  worked_minutes integer, late boolean, place text, regularized boolean)
language plpgsql stable security definer set search_path = public set jit = off as $$
#variable_conflict use_column
declare s attendance.settings := attendance.settings_for(p_tenant); v_today date := attendance.today();
  v_now_time time := (now() at time zone 'Asia/Kolkata')::time;
begin
  return query
  with grid as (
    select u.id as uid, u.created_at, d::date as day, coalesce(pp.shift_start, s.shift_start) as shift_start, coalesce(pp.must_check_in, false) as tracked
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
    select g.uid, g.day, g.created_at, g.shift_start, g.tracked, p.first_in, p.last_out, coalesce(p.reg, false) as reg, p.place,
           case when attendance.holiday_name(g.uid, g.day) is not null then 'holiday'
                when attendance.is_week_off(g.uid, g.day) then 'week_off' end as off_kind,
           case when p.first_in is not null and p.last_out > p.first_in
                then (extract(epoch from p.last_out - p.first_in) / 60)::integer end as minutes,
           exists (select 1 from public.leave_requests r where r.applicant_id = g.uid and r.status = 'approved' and g.day between r.leave_start and r.leave_end) as on_leave,
           exists (select 1 from public.user_availability a where a.user_profile_id = g.uid and a.date = g.day and a.status = 'half_day') as half_avail
      from grid g left join pun p on p.uid = g.uid and p.day = g.day
  )
  select b.uid, b.day,
    case
      when b.day > v_today then 'upcoming'
      when b.day < (b.created_at at time zone 'Asia/Kolkata')::date and b.first_in is null then 'not_joined'
      when b.first_in is not null then
        case when b.minutes is null then case when b.day = v_today then 'working' else 'missing_out' end
             when b.minutes >= s.full_day_minutes then 'present'
             when b.minutes >= s.half_day_minutes then 'half_day'
             else 'short' end
      when b.off_kind is not null then b.off_kind
      when b.on_leave then case when b.half_avail then 'half_leave' else 'leave' end
      when b.day = v_today and v_now_time < s.absent_after then 'not_yet'
      when not b.tracked then 'no_record'
      else 'absent'
    end,
    b.off_kind, b.first_in, b.last_out, b.minutes,
    b.first_in is not null and (b.first_in at time zone 'Asia/Kolkata')::time > b.shift_start + make_interval(mins => s.grace_minutes),
    b.place, b.reg
  from base b order by b.uid, b.day;
end $$;

-- System copies of the availability contract (no signed-in actor; audit rows carry actor null), derived from the
-- live definitions so buddy coverage and its restore stay exactly the existing behaviour.
do $$ declare d text; n text; begin
  d := pg_get_functiondef('public.reconcile_all_assignment_coverage_with_audit(uuid,date,text)'::regprocedure);
  n := replace(d, 'public.reconcile_all_assignment_coverage_with_audit(', 'attendance.reconcile_absence(');
  n := replace(n, 'select * into v_actor from current_profile() where auth_user_id=auth.uid();',
    'select * into v_actor from public.user_profiles where id=p_user_profile_id; v_actor.id:=null;');
  n := regexp_replace(n, '^\s*if v_actor\.id is null or not current_profile_is_active\(\)[^\n]*$', '  if v_target.id is null then return jsonb_build_object(''ignored'',true); end if;', 'n');
  if position('attendance.reconcile_absence(' in n) = 0 or position('v_actor.id:=null' in n) = 0 or position('current_profile_is_active' in n) > 0 or position('auth.uid' in n) > 0 then
    raise exception '0587: reconcile_all_assignment_coverage_with_audit has changed';
  end if;
  execute n;

  d := pg_get_functiondef('public.record_availability_with_audit(uuid,date,availability_status,text)'::regprocedure);
  n := replace(d, 'public.record_availability_with_audit(', 'attendance.record_availability(');
  n := replace(n, 'perform public.assert_module_enabled(''availability'');', '');
  n := replace(n, 'select * into v_actor from current_profile() where auth_user_id=auth.uid();',
    'select * into v_actor from public.user_profiles where id=p_user_profile_id; v_actor.id:=null;');
  n := regexp_replace(n, '^\s*if v_actor\.id is null or not current_profile_is_active\(\)[^\n]*$', '', 'n');
  n := regexp_replace(n, '^\s*if p_user_profile_id is distinct from v_actor\.id then perform org_assert_person_in_my_scope[^\n]*$', '', 'n');
  n := replace(n, 'v_actor.id,''manual'')', 'v_actor.id,''attendance'')');
  n := replace(n, 'source=''manual''', 'source=''attendance''');
  n := replace(n, 'perform reconcile_all_assignment_coverage_with_audit(', 'perform attendance.reconcile_absence(');
  if position('attendance.record_availability(' in n) = 0 or position('''manual''' in n) > 0 or position('attendance.reconcile_absence(' in n) = 0
     or position('auth.uid' in n) > 0 or position('has_permission' in n) > 0 then
    raise exception '0587: record_availability_with_audit has changed';
  end if;
  execute n;
end $$;
revoke all on function attendance.reconcile_absence(uuid, date, text) from public, anon, authenticated;
revoke all on function attendance.record_availability(uuid, date, availability_status, text) from public, anon, authenticated;

-- A check-in (device or approved request) on a day attendance marked absent gives the person their work back.
create function attendance.clear_auto_absence(p_user uuid, p_day date) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.user_availability a where a.user_profile_id = p_user and a.date = p_day and a.status = 'absent' and a.source = 'attendance') then
    perform attendance.record_availability(p_user, p_day, 'present', 'Checked in (attendance)');
  end if;
end $$;

-- Every few minutes: people who must check in and have not by the cut-off are marked absent (only when switched on).
create function attendance.mark_no_shows(p_at timestamptz default now()) returns integer language plpgsql security definer set search_path = public as $$
declare v_day date := (p_at at time zone 'Asia/Kolkata')::date; v_time time := (p_at at time zone 'Asia/Kolkata')::time;
  s attendance.settings; r record; v_count integer := 0;
begin
  for s in select * from attendance.settings where auto_absent and v_time >= absent_after loop
    for r in
      select u.id from attendance.people pp join public.user_profiles u on u.id = pp.user_profile_id
       where pp.tenant_id = s.tenant_id and pp.must_check_in and u.account_status = 'active' and u.is_login_enabled and u.working_status = 'active'
         and not attendance.is_week_off(u.id, v_day) and attendance.holiday_name(u.id, v_day) is null
         and not exists (select 1 from public.leave_requests lr where lr.applicant_id = u.id and lr.status = 'approved' and v_day between lr.leave_start and lr.leave_end)
         and not exists (select 1 from public.user_availability a where a.user_profile_id = u.id and a.date = v_day)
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
revoke all on function attendance.mark_no_shows(timestamptz) from public, anon, authenticated;

do $$ begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'attendance-no-shows';
    perform cron.schedule('attendance-no-shows', '*/10 * * * *', $j$set statement_timeout = '50s'; select attendance.mark_no_shows();$j$);
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Check in / check out
-- ---------------------------------------------------------------------------------------------------------------
create function public.attendance_punch(p_kind text, p_latitude numeric, p_longitude numeric, p_accuracy numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    perform attendance.clear_auto_absence(a.id, v_day);
    v_late := (v_row.at at time zone 'Asia/Kolkata')::time > coalesce(pp.shift_start, s.shift_start) + make_interval(mins => s.grace_minutes)
      and not exists (select 1 from attendance.punches p where p.user_profile_id = a.id and p.work_date = v_day and p.kind = 'in' and p.id <> v_row.id and p.superseded_at is null);
  end if;
  return jsonb_build_object('kind', p_kind, 'at', v_row.at, 'place', v_place, 'distance_m', v_distance, 'late', v_late,
    'location', (select name from attendance.locations where id = v_location));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------------------------------------------
create function public.attendance_home() returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); s attendance.settings := attendance.settings_for(a.tenant_id); pp attendance.people;
  v_day date := attendance.today(); v_today jsonb;
begin
  select * into pp from attendance.people where user_profile_id = a.id;
  select jsonb_build_object('day', r.day, 'status', r.status, 'off', r.off_kind, 'in', r.first_in, 'out', r.last_out, 'minutes', r.worked_minutes, 'late', r.late, 'place', r.place, 'regularized', r.regularized) into v_today from attendance.day_rows(a.tenant_id, array[a.id], v_day, v_day) r;
  return jsonb_build_object(
    'me', jsonb_build_object('id', a.id, 'name', a.employee_name, 'branch', (select name from public.branches where id = a.branch_id)),
    'can', jsonb_build_object('check_in', public.has_permission('attendance.check_in'), 'view_team', public.has_permission('attendance.view_team'),
      'review', public.has_permission('attendance.review'), 'manage', public.has_permission('attendance.manage'), 'payroll', public.has_permission('attendance.payroll')),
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
    'pending_review', case when public.has_permission('attendance.review') then
      (select count(*) from attendance.requests q where q.tenant_id = a.tenant_id and q.status = 'pending' and q.user_profile_id <> a.id
        and attendance.can_see(a, q.user_profile_id, 'attendance.review')) else 0 end);
end $$;

create function public.attendance_days(p_user uuid, p_from date, p_to date) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_user uuid := coalesce(p_user, a.id);
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to 62 days' using errcode = '22023'; end if;
  if not attendance.can_see(a, v_user) then raise exception 'This person''s attendance is not available to you' using errcode = '42501'; end if;
  return (select jsonb_build_object('user', jsonb_build_object('id', u.id, 'name', u.employee_name), 'days',
    coalesce((select jsonb_agg(jsonb_build_object('day', r.day, 'status', r.status, 'off', r.off_kind, 'in', r.first_in, 'out', r.last_out, 'minutes', r.worked_minutes, 'late', r.late, 'place', r.place, 'regularized', r.regularized) order by r.day) from attendance.day_rows(a.tenant_id, array[v_user], p_from, p_to) r), '[]'::jsonb))
    from public.user_profiles u where u.id = v_user);
end $$;

create function public.attendance_register(p_from date, p_to date, p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); f uuid[]; v_users uuid[];
begin
  if not public.has_permission('attendance.view_team') then raise exception 'Team attendance is not available to you' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to 62 days' using errcode = '22023'; end if;
  f := public.org_my_branch_filter();
  select array_agg(u.id) into v_users from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
     and (f is null or u.branch_id = any (f)) and (p_branch is null or u.branch_id = p_branch);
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

-- ---------------------------------------------------------------------------------------------------------------
-- Regularization
-- ---------------------------------------------------------------------------------------------------------------
create function public.attendance_request_save(p_date date, p_check_in time, p_check_out time, p_reason text) returns uuid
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
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  select a.tenant_id, u.id, 'attendance_request', 'Attendance correction to review', a.employee_name || ' asked to correct ' || to_char(p_date, 'DD Mon'), '/attendance?tab=requests'
    from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.id <> a.id and u.account_status = 'active' and u.is_login_enabled
     and public.permission_effective_for(u.id, 'attendance.review') and u.user_role in ('hr', 'admin')
   limit 20;
  return v_row.id;
end $$;

create function public.attendance_request_cancel(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_old attendance.requests;
begin
  select * into v_old from attendance.requests where id = p_id and user_profile_id = a.id and status = 'pending' for update;
  if v_old.id is null then raise exception 'Only your own pending request can be cancelled' using errcode = 'P0002'; end if;
  update attendance.requests set status = 'cancelled', reviewed_at = now() where id = p_id;
  perform attendance.audit(a, 'attendance_request_cancelled', p_id, to_jsonb(v_old), null);
end $$;

create function public.attendance_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns void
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
  if p_approve then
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
  values (a.tenant_id, v_old.user_profile_id, 'attendance_decision', case when p_approve then 'Attendance correction approved' else 'Attendance correction rejected' end,
    to_char(v_old.work_date, 'DD Mon') || coalesce(': ' || nullif(btrim(p_note), ''), ''), '/attendance?tab=requests');
end $$;

create function public.attendance_requests(p_view text, p_status text default 'pending') returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  if p_view not in ('mine', 'review') or coalesce(p_status, 'all') not in ('pending', 'approved', 'rejected', 'cancelled', 'all') then raise exception 'Unknown list' using errcode = '22023'; end if;
  if p_view = 'review' and not public.has_permission('attendance.review') then raise exception 'Reviewing is not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'user_id', q.user_profile_id, 'name', u.employee_name,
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

-- ---------------------------------------------------------------------------------------------------------------
-- Setup (attendance.manage) and pay (attendance.payroll)
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.require(p_permission text) returns public.user_profiles language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  if not public.has_permission(p_permission) then raise exception 'This is not available to you' using errcode = '42501'; end if;
  return a;
end $$;

create function public.attendance_setup() returns jsonb language plpgsql security definer set search_path = public as $$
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
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name) from public.branches b
      where b.tenant_id = a.tenant_id and b.is_active and public.org_branch_visible(a.tenant_id, a.id, b.id)), '[]'::jsonb));
end $$;

create function public.attendance_settings_save(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.settings := attendance.settings_for(a.tenant_id); v_new attendance.settings;
begin
  perform public.assert_json_keys(p, array['shift_start', 'shift_end', 'grace_minutes', 'full_day_minutes', 'half_day_minutes', 'default_radius_m', 'max_accuracy_m',
    'auto_absent', 'absent_after', 'month_days', 'paid_leave', 'pay_off_day_work', 'version'], 'attendance settings');
  if coalesce((p ->> 'version')::integer, -1) <> v_old.version then raise exception 'Someone else changed these settings. Refresh and try again.' using errcode = '40001'; end if;
  insert into attendance.settings as t (tenant_id, shift_start, shift_end, grace_minutes, full_day_minutes, half_day_minutes, default_radius_m, max_accuracy_m,
    auto_absent, absent_after, month_days, paid_leave, pay_off_day_work, version, updated_at, updated_by)
  values (a.tenant_id, (p ->> 'shift_start')::time, (p ->> 'shift_end')::time, (p ->> 'grace_minutes')::integer, (p ->> 'full_day_minutes')::integer,
    (p ->> 'half_day_minutes')::integer, (p ->> 'default_radius_m')::integer, (p ->> 'max_accuracy_m')::integer, (p ->> 'auto_absent')::boolean,
    (p ->> 'absent_after')::time, p ->> 'month_days', (p ->> 'paid_leave')::boolean, (p ->> 'pay_off_day_work')::boolean, v_old.version + 1, now(), a.id)
  on conflict (tenant_id) do update set shift_start = excluded.shift_start, shift_end = excluded.shift_end, grace_minutes = excluded.grace_minutes,
    full_day_minutes = excluded.full_day_minutes, half_day_minutes = excluded.half_day_minutes, default_radius_m = excluded.default_radius_m,
    max_accuracy_m = excluded.max_accuracy_m, auto_absent = excluded.auto_absent, absent_after = excluded.absent_after, month_days = excluded.month_days,
    paid_leave = excluded.paid_leave, pay_off_day_work = excluded.pay_off_day_work, version = excluded.version, updated_at = now(), updated_by = a.id
  returning * into v_new;
  perform attendance.audit(a, 'attendance_settings_saved', null, to_jsonb(v_old), to_jsonb(v_new));
end $$;

create function public.attendance_location_save(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.locations; v_new attendance.locations; v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_branch uuid := nullif(p ->> 'branch_id', '')::uuid;
begin
  perform public.assert_json_keys(p, array['id', 'name', 'branch_id', 'latitude', 'longitude', 'radius_m'], 'location');
  if v_branch is not null and not exists (select 1 from public.branches b where b.id = v_branch and b.tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  if v_id is null then
    insert into attendance.locations (tenant_id, branch_id, name, latitude, longitude, radius_m, created_by, updated_by)
    values (a.tenant_id, v_branch, btrim(p ->> 'name'), (p ->> 'latitude')::numeric, (p ->> 'longitude')::numeric,
      coalesce((p ->> 'radius_m')::integer, (attendance.settings_for(a.tenant_id)).default_radius_m), a.id, a.id) returning * into v_new;
  else
    select * into v_old from attendance.locations where id = v_id and tenant_id = a.tenant_id and is_active for update;
    if v_old.id is null then raise exception 'Location not found' using errcode = 'P0002'; end if;
    update attendance.locations set branch_id = v_branch, name = btrim(p ->> 'name'), latitude = (p ->> 'latitude')::numeric, longitude = (p ->> 'longitude')::numeric,
      radius_m = (p ->> 'radius_m')::integer, updated_at = now(), updated_by = a.id where id = v_id returning * into v_new;
  end if;
  perform attendance.audit(a, case when v_old.id is null then 'attendance_location_created' else 'attendance_location_updated' end, v_new.id, to_jsonb(v_old), to_jsonb(v_new));
  return v_new.id;
end $$;

create function public.attendance_location_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.locations;
begin
  select * into v_old from attendance.locations where id = p_id and tenant_id = a.tenant_id and is_active for update;
  if v_old.id is null then raise exception 'Location not found' using errcode = 'P0002'; end if;
  update attendance.locations set is_active = false, updated_at = now(), updated_by = a.id where id = p_id;
  delete from attendance.person_locations where location_id = p_id;
  perform attendance.audit(a, 'attendance_location_removed', p_id, to_jsonb(v_old), null);
end $$;

create function public.attendance_holiday_save(p_day date, p_name text, p_branch uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_new attendance.holidays;
begin
  if p_branch is not null and not exists (select 1 from public.branches b where b.id = p_branch and b.tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  insert into attendance.holidays (tenant_id, day, name, branch_id, created_by) values (a.tenant_id, p_day, btrim(p_name), p_branch, a.id) returning * into v_new;
  perform attendance.audit(a, 'attendance_holiday_added', v_new.id, null, to_jsonb(v_new));
  return v_new.id;
exception when unique_violation then raise exception 'There is already a holiday on that day' using errcode = '23505';
end $$;

create function public.attendance_holiday_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.holidays;
begin
  delete from attendance.holidays where id = p_id and tenant_id = a.tenant_id returning * into v_old;
  if v_old.id is null then raise exception 'Holiday not found' using errcode = 'P0002'; end if;
  perform attendance.audit(a, 'attendance_holiday_removed', p_id, to_jsonb(v_old), null);
end $$;

create function public.attendance_people(p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); f uuid[] := public.org_my_branch_filter(); v_pay boolean := public.has_permission('attendance.payroll');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'code', u.employee_code, 'role', u.user_role,
      'branch_id', u.branch_id, 'branch', b.name, 'week_off', u.week_off, 'set_up', pp.user_profile_id is not null,
      'check_mode', coalesce(pp.check_mode, 'assigned'), 'allow_outside', coalesce(pp.allow_outside, false), 'must_check_in', coalesce(pp.must_check_in, false),
      'shift_start', to_char(pp.shift_start, 'HH24:MI'), 'shift_end', to_char(pp.shift_end, 'HH24:MI'),
      'location_ids', coalesce((select jsonb_agg(pl.location_id) from attendance.person_locations pl where pl.user_profile_id = u.id), '[]'::jsonb),
      'pay_basis', case when v_pay then pp.pay_basis end, 'pay_rate', case when v_pay then pp.pay_rate end) order by u.employee_name)
    from public.user_profiles u left join public.branches b on b.id = u.branch_id left join attendance.people pp on pp.user_profile_id = u.id
   where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
     and (f is null or u.branch_id = any (f)) and (p_branch is null or u.branch_id = p_branch)), '[]'::jsonb);
end $$;

create function public.attendance_person_save(p_user uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.people; v_new attendance.people; v_locs uuid[];
begin
  perform public.assert_json_keys(p, array['check_mode', 'allow_outside', 'must_check_in', 'shift_start', 'shift_end', 'location_ids', 'pay_basis', 'pay_rate'], 'person');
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
  perform attendance.audit(a, 'attendance_person_saved', p_user, to_jsonb(v_old), to_jsonb(v_new) || jsonb_build_object('location_ids', p -> 'location_ids'));
end $$;

-- Sets up everyone in a store at once (they must check in, at the store's locations).
create function public.attendance_people_enrol(p_branch uuid) returns integer language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_count integer;
begin
  if not exists (select 1 from public.branches b where b.id = p_branch and b.tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  if public.org_my_branch_filter() is not null and not p_branch = any (public.org_my_branch_filter()) then raise exception 'This store is outside your scope' using errcode = '42501'; end if;
  insert into attendance.people (user_profile_id, tenant_id, updated_by)
  select u.id, a.tenant_id, a.id from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.branch_id = p_branch and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
     and u.user_role <> 'super_admin'
  on conflict (user_profile_id) do nothing;
  get diagnostics v_count = row_count;
  perform attendance.audit(a, 'attendance_people_enrolled', p_branch, null, jsonb_build_object('added', v_count));
  return v_count;
end $$;

create function public.attendance_day_override(p_user uuid, p_day date, p_kind text, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.day_overrides;
begin
  if not attendance.can_see(a, p_user, 'attendance.manage') then raise exception 'This person is outside your scope' using errcode = '42501'; end if;
  if p_kind is not null and p_kind not in ('week_off', 'working_day') then raise exception 'Choose week off or working day' using errcode = '22023'; end if;
  select * into v_old from attendance.day_overrides where user_profile_id = p_user and day = p_day;
  if p_kind is null then delete from attendance.day_overrides where user_profile_id = p_user and day = p_day;
  else
    insert into attendance.day_overrides (tenant_id, user_profile_id, day, kind, note, set_by) values (a.tenant_id, p_user, p_day, p_kind, nullif(btrim(p_note), ''), a.id)
    on conflict (user_profile_id, day) do update set kind = excluded.kind, note = excluded.note, set_by = a.id, set_at = now();
  end if;
  perform attendance.audit(a, 'attendance_day_changed', p_user, to_jsonb(v_old), jsonb_build_object('day', p_day, 'kind', p_kind, 'note', p_note));
end $$;

-- Salary for one person and month, from the day rows. Deductions (PT and the like) are added later.
create function attendance.slip(p_tenant uuid, p_user uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings := attendance.settings_for(p_tenant); pp attendance.people; v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; c record; v_days integer; v_divisor numeric; v_rate numeric;
  v_paid numeric := 0; v_extra numeric := 0; v_hours numeric := 0; v_gross numeric := 0; v_lines jsonb := '[]'; v_notes jsonb := '[]';
begin
  select * into pp from attendance.people where user_profile_id = p_user;
  select count(*) filter (where status = 'present' and off_kind is null) as present,
         count(*) filter (where status in ('half_day', 'missing_out') and off_kind is null) as half,
         count(*) filter (where status = 'short' and off_kind is null) as short,
         count(*) filter (where status = 'missing_out') as missing_out,
         count(*) filter (where status = 'week_off') as week_off, count(*) filter (where status = 'holiday') as holiday,
         count(*) filter (where status = 'leave') as leave, count(*) filter (where status = 'half_leave') as half_leave,
         count(*) filter (where status = 'absent') as absent, count(*) filter (where status = 'not_joined') as not_joined,
         count(*) filter (where status = 'no_record') as no_record,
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
  if c.no_record > 0 and pp.pay_basis = 'monthly' then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) without check-in are paid: this person does not have to check in.'); end if;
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

create function public.attendance_salary(p_month date, p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.payroll'); f uuid[] := public.org_my_branch_filter(); v_month date := date_trunc('month', p_month)::date;
begin
  if v_month > date_trunc('month', attendance.today()) then raise exception 'Choose this month or an earlier one' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(attendance.slip(a.tenant_id, u.id, v_month) || jsonb_build_object('branch', b.name,
      'published', (select jsonb_build_object('at', ps.published_at, 'net', ps.net, 'version', ps.version) from attendance.payslips ps where ps.user_profile_id = u.id and ps.month = v_month))
      order by u.employee_name)
    from public.user_profiles u join attendance.people pp on pp.user_profile_id = u.id left join public.branches b on b.id = u.branch_id
   where u.tenant_id = a.tenant_id and u.removed_at is null and (f is null or u.branch_id = any (f)) and (p_branch is null or u.branch_id = p_branch)), '[]'::jsonb);
end $$;

create function public.attendance_salary_publish(p_month date, p_users uuid[]) returns integer language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.payroll'); v_month date := date_trunc('month', p_month)::date; v_user uuid; v_slip jsonb; v_count integer := 0;
begin
  if v_month >= date_trunc('month', attendance.today()) then raise exception 'Slips are published after the month ends' using errcode = '22023'; end if;
  if coalesce(array_length(p_users, 1), 0) = 0 or array_length(p_users, 1) > 2000 then raise exception 'Choose who to publish for' using errcode = '22023'; end if;
  foreach v_user in array p_users loop
    if not attendance.can_see(a, v_user, 'attendance.payroll') or not exists (select 1 from attendance.people where user_profile_id = v_user and pay_basis is not null) then
      raise exception 'A chosen person has no pay set or is outside your scope' using errcode = '42501';
    end if;
    v_slip := attendance.slip(a.tenant_id, v_user, v_month);
    insert into attendance.payslips as t (tenant_id, user_profile_id, month, slip, gross, net, published_by)
    values (a.tenant_id, v_user, v_month, v_slip, (v_slip ->> 'gross')::numeric, (v_slip ->> 'net')::numeric, a.id)
    on conflict (user_profile_id, month) do update set slip = excluded.slip, gross = excluded.gross, net = excluded.net, version = t.version + 1,
      published_at = now(), published_by = a.id;
    v_count := v_count + 1;
  end loop;
  perform attendance.audit(a, 'attendance_salary_published', null, null, jsonb_build_object('month', v_month, 'people', v_count));
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  select a.tenant_id, x, 'attendance_payslip', 'Salary slip ready', 'Your salary slip for ' || to_char(v_month, 'Mon YYYY') || ' is ready.', '/attendance?tab=salary'
    from unnest(p_users) x;
  return v_count;
end $$;

create function public.attendance_payslips(p_user uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_user uuid := coalesce(p_user, a.id);
begin
  if v_user <> a.id and not attendance.can_see(a, v_user, 'attendance.payroll') then raise exception 'These slips are not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(ps.slip || jsonb_build_object('published_at', ps.published_at, 'version', ps.version) order by ps.month desc)
    from attendance.payslips ps where ps.user_profile_id = v_user and ps.tenant_id = a.tenant_id), '[]'::jsonb);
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
