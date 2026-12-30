-- 0668: shifts in Attendance (owner 2026-12-30).
--
-- 1. Attendance > Setup > Shifts: a shift has a name, its hours and its people. Three kinds:
--      fixed  from a start to an end time; someone who comes after it (plus grace) is late; paid by days
--      days   no fixed times, never late; a day is full after the shift's hours; paid by days
--      hours  no fixed times, never late; paid by the hours worked, a day being the shift's hours
--    Somebody in no shift is counted exactly as before: own times under People, else Setup > Rules, paid as in Monthly salary.
-- 2. A person joins a shift from a day. Each day is counted by the shift the person had that day, so a change never moves the
--    days before it. Published slips are copies and do not change.
-- 3. Setup is attendance.manage, as for Rules. Nobody without the salary master level changes the shift they are in themselves:
--    its hours decide what an hour is worth.
-- 4. Additive for the published web version: functions keep their names and arguments, answers gain fields.
set search_path = public, extensions;

create function pg_temp.patch_0668(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0668: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Shifts and who is in them
-- ---------------------------------------------------------------------------------------------
create table attendance.shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  name text not null check (char_length(name) between 2 and 60),
  kind text not null check (kind in ('fixed', 'hours', 'days')),
  shift_start time,
  shift_end time,
  grace_minutes integer not null default 0 check (grace_minutes between 0 and 240),
  full_day_minutes integer not null check (full_day_minutes between 60 and 1440),
  half_day_minutes integer not null check (half_day_minutes between 30 and 1440),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  removed_at timestamptz,
  check (half_day_minutes <= full_day_minutes),
  check ((kind = 'fixed') = (shift_start is not null and shift_end is not null)),
  check (kind = 'fixed' or (shift_start is null and shift_end is null)),
  check (shift_start is distinct from shift_end or shift_start is null)
);
create unique index attendance_shifts_name on attendance.shifts (tenant_id, lower(name)) where removed_at is null;

-- The shift a person has from a day on, until their next row. No shift: back to the company's rules.
create table attendance.shift_people (
  user_profile_id uuid not null references public.user_profiles (id) on delete cascade,
  from_day date not null,
  shift_id uuid references attendance.shifts (id),
  tenant_id uuid not null references public.tenants (id),
  set_at timestamptz not null default now(),
  set_by uuid references public.user_profiles (id),
  primary key (user_profile_id, from_day)
);
create index attendance_shift_people_shift on attendance.shift_people (shift_id);
create index attendance_shift_people_tenant on attendance.shift_people (tenant_id);
alter table attendance.shifts enable row level security;
alter table attendance.shift_people enable row level security;
revoke all on attendance.shifts, attendance.shift_people from public, anon, authenticated;

-- The shift of a person on a day; all null without one. A removed shift still answers for the days it was worked.
create function attendance.shift_on(p_user uuid, p_day date) returns attendance.shifts language sql stable security definer set search_path = public as $$
  select x.* from attendance.shift_people m left join attendance.shifts x on x.id = m.shift_id
   where m.user_profile_id = p_user and m.from_day <= p_day order by m.from_day desc limit 1
$$;

-- "Mark absent after" is set for the company's start. A shift that starts later gets the same time to come; none gets less.
create function attendance.absent_from(p_start time, p_absent_after time, p_shift_start time) returns time language sql immutable set search_path = public as $$
  select case when p_shift_start is null then p_absent_after
    else greatest(p_absent_after, time '00:00' + least(p_shift_start - time '00:00' + greatest(p_absent_after - p_start, interval '0'), interval '23 hours 40 minutes')) end
$$;
revoke all on function attendance.shift_on(uuid, date), attendance.absent_from(time, time, time) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. How a day is counted
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', $o$coalesce(pp.shift_start, s.shift_start) as shift_start, attendance.expected(u.id, d::date) as tracked,$o$,
  $n$case when sh.id is null then coalesce(pp.shift_start, s.shift_start) else sh.shift_start end as shift_start, attendance.expected(u.id, d::date) as tracked,
           coalesce(sh.grace_minutes, s.grace_minutes) as grace, coalesce(sh.full_day_minutes, s.full_day_minutes) as full_day, coalesce(sh.half_day_minutes, s.half_day_minutes) as half_day,
           attendance.absent_from(s.shift_start, s.absent_after, sh.shift_start) as absent_after,$n$);
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', $o$cross join generate_series(p_from, p_to, interval '1 day') d
$o$, $n$cross join generate_series(p_from, p_to, interval '1 day') d
      left join lateral (select x.* from attendance.shift_people m left join attendance.shifts x on x.id = m.shift_id
        where m.user_profile_id = u.id and m.from_day <= d::date order by m.from_day desc limit 1) sh on true
$n$);
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', 'select g.uid, g.day, g.created_at, g.shift_start, g.tracked, g.since,',
  'select g.uid, g.day, g.created_at, g.shift_start, g.grace, g.full_day, g.half_day, g.absent_after, g.tracked, g.since,');
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', 'b.minutes >= s.full_day_minutes', 'b.minutes >= b.full_day');
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', 'b.minutes >= s.half_day_minutes', 'b.minutes >= b.half_day');
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', 'v_now_time < s.absent_after', 'v_now_time < b.absent_after');
-- Without a start time nobody is late.
select pg_temp.patch_0668('attendance.day_rows(uuid,uuid[],date,date)', $o$b.first_in is not null and (b.first_in at time zone 'Asia/Kolkata')::time > b.shift_start + make_interval(mins => s.grace_minutes),$o$,
  $n$coalesce((b.first_in at time zone 'Asia/Kolkata')::time > b.shift_start + make_interval(mins => b.grace), false),$n$);

select pg_temp.patch_0668('attendance.record_punch(text,numeric,numeric,numeric,text)', $o$v_row attendance.punches; v_late boolean := false;$o$, $n$v_row attendance.punches; v_late boolean := false; sh attendance.shifts;$n$);
select pg_temp.patch_0668('attendance.record_punch(text,numeric,numeric,numeric,text)', $o$    v_late := (v_row.at at time zone 'Asia/Kolkata')::time > coalesce(pp.shift_start, s.shift_start) + make_interval(mins => s.grace_minutes)$o$,
  $n$    sh := attendance.shift_on(a.id, v_day);
    v_late := coalesce((v_row.at at time zone 'Asia/Kolkata')::time > case when sh.id is null then coalesce(pp.shift_start, s.shift_start) else sh.shift_start end
        + make_interval(mins => coalesce(sh.grace_minutes, s.grace_minutes)), false)$n$);

-- Somebody whose shift starts in the afternoon is not absent at noon.
select pg_temp.patch_0668('attendance.mark_no_shows(timestamp with time zone)', 'select u.id from public.user_profiles u left join attendance.people pp on pp.user_profile_id = u.id
', 'select u.id, attendance.absent_from(s.shift_start, s.absent_after, (attendance.shift_on(u.id, v_day)).shift_start) as absent_after from public.user_profiles u left join attendance.people pp on pp.user_profile_id = u.id
');
select pg_temp.patch_0668('attendance.mark_no_shows(timestamp with time zone)', $o$         and not attendance.is_week_off(u.id, v_day)$o$,
  $n$         and v_time >= attendance.absent_from(s.shift_start, s.absent_after, (attendance.shift_on(u.id, v_day)).shift_start)
         and not attendance.is_week_off(u.id, v_day)$n$);
select pg_temp.patch_0668('attendance.mark_no_shows(timestamp with time zone)', $o$to_char(s.absent_after, 'HH24:MI')$o$, $n$to_char(r.absent_after, 'HH24:MI')$n$);

-- When a phone that says nothing is a problem follows the shift too (0657).
select pg_temp.patch_0668('customer.call_phone_problem(uuid)', $o$coalesce((select p.shift_start from attendance.people p where p.user_profile_id = u.id), '11:00')$o$,
  $n$coalesce((attendance.shift_on(u.id, v_now::date)).shift_start, (select p.shift_start from attendance.people p where p.user_profile_id = u.id), '11:00')$n$);
select pg_temp.patch_0668('customer.call_phone_problem(uuid)', $o$coalesce((select p.shift_end from attendance.people p where p.user_profile_id = u.id), '20:00')$o$,
  $n$coalesce((attendance.shift_on(u.id, v_now::date)).shift_end, (select p.shift_end from attendance.people p where p.user_profile_id = u.id), '20:00')$n$);

-- ---------------------------------------------------------------------------------------------
-- 3. What the person sees on Attendance > Overview, and HR under People and Monthly salary
-- ---------------------------------------------------------------------------------------------
create function attendance.shift_json(x attendance.shifts) returns jsonb language sql stable set search_path = public as $$
  select case when x.id is not null then jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind, 'shift_start', to_char(x.shift_start, 'HH24:MI'), 'shift_end', to_char(x.shift_end, 'HH24:MI'),
    'grace_minutes', x.grace_minutes, 'full_day_minutes', x.full_day_minutes, 'half_day_minutes', x.half_day_minutes) end
$$;
revoke all on function attendance.shift_json(attendance.shifts) from public, anon, authenticated;

select pg_temp.patch_0668('public.attendance_home()', 'v_day date := attendance.today(); v_today jsonb;', 'v_day date := attendance.today(); v_today jsonb; sh attendance.shifts := attendance.shift_on(a.id, attendance.today());');
select pg_temp.patch_0668('public.attendance_home()', $o$to_char(coalesce(pp.shift_start, s.shift_start), 'HH24:MI')$o$, $n$to_char(coalesce(sh.shift_start, pp.shift_start, s.shift_start), 'HH24:MI')$n$);
select pg_temp.patch_0668('public.attendance_home()', $o$to_char(coalesce(pp.shift_end, s.shift_end), 'HH24:MI')$o$, $n$to_char(coalesce(sh.shift_end, pp.shift_end, s.shift_end), 'HH24:MI')$n$);
select pg_temp.patch_0668('public.attendance_home()', $o$'grace_minutes', s.grace_minutes,$o$, $n$'grace_minutes', coalesce(sh.grace_minutes, s.grace_minutes), 'shift', attendance.shift_json(sh),$n$);
select pg_temp.patch_0668('public.attendance_home()', $o$to_char(s.absent_after, 'HH24:MI')$o$, $n$to_char(attendance.absent_from(s.shift_start, s.absent_after, sh.shift_start), 'HH24:MI')$n$);

select pg_temp.patch_0668('public.attendance_people(uuid)', $o$'places', coalesce($o$, $n$'shift', attendance.shift_json(attendance.shift_on(u.id, attendance.today())),
      'places', coalesce($n$);

-- 'unit' stays what was chosen under Monthly salary: it counts again when the person leaves the shift.
select pg_temp.patch_0668('public.salary_people()', $o$'unit', coalesce(pp.unit, 'days'),$o$, $n$'unit', coalesce(pp.unit, 'days'), 'shift', attendance.shift_json(attendance.shift_on(u.id, attendance.today())),$n$);

-- ---------------------------------------------------------------------------------------------
-- 4. The salary slip. The sheet is in the units of the shift on the last day of the month; a day under another shift or
--    before it counts as its share of a full day, so a change in the middle of a month is paid right.
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$v_basic_percent numeric; v_notes jsonb := '[]';$o$, $n$v_basic_percent numeric; v_notes jsonb := '[]'; sh attendance.shifts := attendance.shift_on(p_user, (date_trunc('month', p_month) + interval '1 month - 1 day')::date); v_unit text;$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$  h := round(s.full_day_minutes / 60.0, 4);$o$, $n$  h := round(coalesce(sh.full_day_minutes, s.full_day_minutes) / 60.0, 4);
  v_unit := case when sh.id is null then coalesce(pp.unit, 'days') when sh.kind = 'hours' then 'hours' else 'days' end;$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$k := case when pp.unit = 'hours' then h else 1 end;$o$, $n$k := case when v_unit = 'hours' then h else 1 end;$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$when pp.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0
      when r.status = 'present' then 1 when r.status = 'half_day' then 0.5 else 0 end)$o$, $n$when r.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0 * k / r.day_hours
      when r.status = 'present' then k when r.status = 'half_day' then k / 2 else 0 end)$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$sum(case when pp.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0 when r.status = 'present' then 1 when r.status in ('half_day', 'missing_out') then 0.5 else 0 end)$o$,
  $n$sum(case when r.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0 * k / r.day_hours when r.status = 'present' then k when r.status in ('half_day', 'missing_out') then k / 2 else 0 end)$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$into c from (select d.day, d.off_kind,$o$, $n$into c from (select case when m.id is null then coalesce(pp.unit, 'days') when m.kind = 'hours' then 'hours' else 'days' end as unit,
        round(coalesce(m.full_day_minutes, s.full_day_minutes) / 60.0, 4) as day_hours, d.day, d.off_kind,$n$);
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', 'from attendance.day_rows(p_tenant, array[p_user], v_from, v_to) d) r;', 'from attendance.day_rows(p_tenant, array[p_user], v_from, v_to) d left join lateral attendance.shift_on(p_user, d.day) m on true) r;');
select pg_temp.patch_0668('attendance.slip(uuid,uuid,date)', $o$'unit', coalesce(pp.unit, 'days'),$o$, $n$'unit', v_unit, 'shift', sh.name,$n$);

-- ---------------------------------------------------------------------------------------------
-- 5. Reading and changing shifts
-- ---------------------------------------------------------------------------------------------
-- The shift a person ends up in: their newest row, also one that starts later.
create function attendance.latest_shift(p_user uuid) returns uuid language sql stable security definer set search_path = public as $$
  select m.shift_id from attendance.shift_people m where m.user_profile_id = p_user order by m.from_day desc limit 1
$$;

create function attendance.set_shift(a public.user_profiles, p_user uuid, p_shift uuid, p_from date) returns void language plpgsql security definer set search_path = public as $$
declare v_before uuid := attendance.latest_shift(p_user); v_was uuid;
begin
  delete from attendance.shift_people where user_profile_id = p_user and from_day >= p_from;
  select m.shift_id into v_was from attendance.shift_people m where m.user_profile_id = p_user order by m.from_day desc limit 1;
  if v_was is distinct from p_shift then
    insert into attendance.shift_people (user_profile_id, from_day, shift_id, tenant_id, set_by) values (p_user, p_from, p_shift, a.tenant_id, a.id);
  end if;
  -- Salary history of the person: a shift can change how they are paid.
  perform attendance.salary_log_add(a, p_user, 'pay_changed', jsonb_build_object('shift', (select name from attendance.shifts where id = v_before)),
    jsonb_build_object('shift', (select name from attendance.shifts where id = p_shift), 'shift_from', p_from));
end $$;
revoke all on function attendance.latest_shift(uuid), attendance.set_shift(public.user_profiles, uuid, uuid, date) from public, anon, authenticated;

create function public.attendance_shifts() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage');
begin
  perform public.assert_feature_enabled('attendance.setup');
  return coalesce((select jsonb_agg(attendance.shift_json(x) || jsonb_build_object('version', x.version,
      'members', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'from', m.from_day, 'can_change', attendance.can_see(a, u.id, 'attendance.manage')) order by u.employee_name)
        from attendance.shift_people m join public.user_profiles u on u.id = m.user_profile_id
       where m.shift_id = x.id and u.removed_at is null and u.account_status = 'active' and u.working_status = 'active'
         and not exists (select 1 from attendance.shift_people n where n.user_profile_id = m.user_profile_id and n.from_day > m.from_day)), '[]'::jsonb)) order by x.name)
    from attendance.shifts x where x.tenant_id = a.tenant_id and x.removed_at is null), '[]'::jsonb);
end $$;

create function public.attendance_shift_save(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_id uuid := nullif(p ->> 'id', '')::uuid; v_old attendance.shifts; x attendance.shifts; v_fixed boolean := p ->> 'kind' = 'fixed';
  v_from date := coalesce((p ->> 'from')::date, attendance.today()); v_add uuid[]; v_remove uuid[]; v_user uuid; v_name text := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')); v_moved integer := 0;
  v_full integer := (p ->> 'full_day_minutes')::integer; v_half integer := (p ->> 'half_day_minutes')::integer;
begin
  perform public.assert_feature_enabled('attendance.setup');
  perform public.assert_json_keys(p, array['id', 'name', 'kind', 'shift_start', 'shift_end', 'grace_minutes', 'full_day_minutes', 'half_day_minutes', 'version', 'from', 'add', 'remove'], 'shift');
  if char_length(v_name) not between 2 and 60 then raise exception 'Give the shift a name' using errcode = '22023'; end if;
  if coalesce(p ->> 'kind', '') not in ('fixed', 'hours', 'days') then raise exception 'Choose how the shift is counted' using errcode = '22023'; end if;
  if v_fixed and (nullif(p ->> 'shift_start', '') is null or nullif(p ->> 'shift_end', '') is null or (p ->> 'shift_start')::time = (p ->> 'shift_end')::time) then
    raise exception 'Give the shift a start and an end time' using errcode = '22023';
  end if;
  if v_full is null or v_full not between 60 and 1440 then raise exception 'A full day is between 1 and 24 hours' using errcode = '22023'; end if;
  if v_half is null or v_half < 30 or v_half > v_full then raise exception 'A half day is at least half an hour and not longer than the full day' using errcode = '22023'; end if;
  if v_fixed and coalesce((p ->> 'grace_minutes')::integer, 0) not between 0 and 240 then raise exception 'Late after: between 0 and 240 minutes' using errcode = '22023'; end if;
  if v_from not between attendance.today() - 92 and attendance.today() + 92 then raise exception 'Choose a day within three months' using errcode = '22023'; end if;
  -- One change of shifts at a time per company, so two people cannot put somebody into two shifts.
  perform pg_advisory_xact_lock(hashtextextended('attendance.shifts:' || a.tenant_id, 0));
  if exists (select 1 from attendance.shifts o where o.tenant_id = a.tenant_id and o.removed_at is null and lower(o.name) = lower(v_name) and o.id is distinct from v_id) then
    raise exception 'There is already a shift called %', v_name using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct e::uuid), '{}') into v_add from jsonb_array_elements_text(coalesce(p -> 'add', '[]')) e;
  select coalesce(array_agg(distinct e::uuid), '{}') into v_remove from jsonb_array_elements_text(coalesce(p -> 'remove', '[]')) e;
  if exists (select 1 from unnest(v_add || v_remove) m where not attendance.can_see(a, m, 'attendance.manage')) then raise exception 'This person is outside your scope' using errcode = '42501'; end if;
  if exists (select 1 from unnest(v_add) m join public.user_profiles u on u.id = m where u.removed_at is not null) then raise exception 'This person was removed' using errcode = '22023'; end if;

  if v_id is not null then
    select * into v_old from attendance.shifts where id = v_id and tenant_id = a.tenant_id and removed_at is null for update;
    if v_old.id is null then raise exception 'This shift was removed' using errcode = 'P0002'; end if;
    if v_old.version <> coalesce((p ->> 'version')::integer, -1) then raise exception 'Someone else changed this shift. Refresh and try again.' using errcode = 'PT409'; end if;
  end if;
  -- Their own hours decide what an hour of theirs is worth, so somebody else changes them (as with their own salary).
  if attendance.salary_level(a.id, null, true) < 3 and (a.id = any (v_add || v_remove) or v_old.id is not null
      and exists (select 1 from attendance.shift_people m where m.user_profile_id = a.id and m.shift_id = v_old.id)
      and (v_old.kind, v_old.shift_start, v_old.shift_end, v_old.grace_minutes, v_old.full_day_minutes, v_old.half_day_minutes) is distinct from
        (p ->> 'kind', case when v_fixed then (p ->> 'shift_start')::time end, case when v_fixed then (p ->> 'shift_end')::time end, case when v_fixed then coalesce((p ->> 'grace_minutes')::integer, 0) else 0 end, v_full, v_half)) then
    raise exception 'Someone else has to change the shift you are in' using errcode = '42501';
  end if;

  if v_id is not null then
    update attendance.shifts set name = v_name, kind = p ->> 'kind', shift_start = case when v_fixed then (p ->> 'shift_start')::time end, shift_end = case when v_fixed then (p ->> 'shift_end')::time end,
      grace_minutes = case when v_fixed then coalesce((p ->> 'grace_minutes')::integer, 0) else 0 end, full_day_minutes = v_full, half_day_minutes = v_half,
      version = version + 1, updated_at = now(), updated_by = a.id where id = v_id returning * into x;
  else
    insert into attendance.shifts (tenant_id, name, kind, shift_start, shift_end, grace_minutes, full_day_minutes, half_day_minutes, updated_by)
    values (a.tenant_id, v_name, p ->> 'kind', case when v_fixed then (p ->> 'shift_start')::time end, case when v_fixed then (p ->> 'shift_end')::time end,
      case when v_fixed then coalesce((p ->> 'grace_minutes')::integer, 0) else 0 end, v_full, v_half, a.id) returning * into x;
  end if;
  foreach v_user in array v_remove loop
    if attendance.latest_shift(v_user) = x.id and v_user <> all (v_add) then perform attendance.set_shift(a, v_user, null, v_from); v_moved := v_moved + 1; end if;
  end loop;
  foreach v_user in array v_add loop
    if attendance.latest_shift(v_user) is distinct from x.id then perform attendance.set_shift(a, v_user, x.id, v_from); v_moved := v_moved + 1; end if;
  end loop;
  perform attendance.audit(a, 'attendance_shift_saved', x.id, case when v_old.id is not null then to_jsonb(v_old) end, to_jsonb(x) || jsonb_build_object('people_changed', v_moved));
  return x.id;
end $$;

-- Its people go back to the company's rules from today; the days they worked in it keep their hours.
create function public.attendance_shift_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old attendance.shifts; v_user uuid;
begin
  perform public.assert_feature_enabled('attendance.setup');
  perform pg_advisory_xact_lock(hashtextextended('attendance.shifts:' || a.tenant_id, 0));
  select * into v_old from attendance.shifts where id = p_id and tenant_id = a.tenant_id and removed_at is null for update;
  if v_old.id is null then raise exception 'This shift was removed' using errcode = 'P0002'; end if;
  for v_user in select distinct m.user_profile_id from attendance.shift_people m where m.shift_id = p_id and attendance.latest_shift(m.user_profile_id) = p_id loop
    if not attendance.can_see(a, v_user, 'attendance.manage') then raise exception 'People of other stores are in this shift. Someone who sets up every store has to remove it.' using errcode = '42501'; end if;
    if v_user = a.id and attendance.salary_level(a.id, null, true) < 3 then raise exception 'Someone else has to change the shift you are in' using errcode = '42501'; end if;
    perform attendance.set_shift(a, v_user, null, attendance.today());
  end loop;
  update attendance.shifts set removed_at = now(), updated_at = now(), updated_by = a.id where id = p_id;
  perform attendance.audit(a, 'attendance_shift_removed', p_id, to_jsonb(v_old), null);
end $$;

revoke all on function public.attendance_shifts(), public.attendance_shift_save(jsonb), public.attendance_shift_remove(uuid) from public, anon;
grant execute on function public.attendance_shifts(), public.attendance_shift_save(jsonb), public.attendance_shift_remove(uuid) to authenticated;
