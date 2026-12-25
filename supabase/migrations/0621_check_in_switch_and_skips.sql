-- 0621: "Check in first" is a switch that starts off, and people can be left out of check-in (owner 2026-12-25).
--
--  * The rule of 0620 closes nothing until someone switches it on in Setup > Rules. On, it covers everyone who checks in,
--    also people never set up under People, except those marked "Must check in: no" and those on the skip list.
--  * The skip list names people or whole designations (Directors, Managers). They see no check-in, are never marked absent
--    for one and are not waited for. Days are skipped from the day someone is added until the day they are removed, so
--    neither the past nor a published month changes.
set search_path = public, extensions;

alter table attendance.check_in_lock alter column is_on set default false;

create table attendance.check_in_skips (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid references public.user_profiles (id),
  designation_id uuid references public.dropdown_masters (id),
  from_day date not null,
  to_day date,
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id),
  check ((user_profile_id is null) <> (designation_id is null)),
  check (to_day is null or to_day >= from_day)
);
create unique index check_in_skips_person_idx on attendance.check_in_skips (user_profile_id) where to_day is null and user_profile_id is not null;
create unique index check_in_skips_designation_idx on attendance.check_in_skips (tenant_id, designation_id) where to_day is null and designation_id is not null;
create index check_in_skips_user_idx on attendance.check_in_skips (user_profile_id);
create index check_in_skips_designations_idx on attendance.check_in_skips (designation_id);
alter table attendance.check_in_skips enable row level security;
revoke all on attendance.check_in_skips from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Who is left out, and whom the switch covers
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.skips_check_in(p_user uuid, p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance.check_in_skips k join public.user_profiles u on u.id = p_user and u.tenant_id = k.tenant_id
    where (k.user_profile_id = u.id or k.designation_id = u.designation_id) and p_day >= k.from_day and (k.to_day is null or p_day <= k.to_day))
$$;

-- Checked in today and not out: someone added to the list during the day can still check out. A check-out forgotten yesterday does not count.
create function attendance.is_in(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select kind = 'in' and work_date = attendance.today() from attendance.punches where user_profile_id = p_user and superseded_at is null order by at desc limit 1), false)
$$;

-- Would the switch hold this person back on this day, had they not checked in?
create function attendance.check_in_covers(p_user uuid, p_day date) returns boolean language plpgsql stable security definer set search_path = public as $$
declare pp attendance.people; v_tenant uuid;
begin
  select tenant_id into v_tenant from public.user_profiles where id = p_user;
  select * into pp from attendance.people where user_profile_id = p_user;
  if v_tenant is null or not coalesce(pp.must_check_in, true) or attendance.skips_check_in(p_user, p_day) then return false; end if;
  if pp.since > p_day or (attendance.settings_for(v_tenant)).started_on > p_day then return false; end if;
  if attendance.is_week_off(p_user, p_day) or attendance.holiday_name(p_user, p_day) is not null then return false; end if;
  if exists (select 1 from public.leave_requests where applicant_id = p_user and status = 'approved' and p_day between leave_start and leave_end) then return false; end if;
  if exists (select 1 from attendance.requests where user_profile_id = p_user and kind = 'on_duty' and status = 'approved' and p_day between work_date and to_date) then return false; end if;
  -- Nobody is shut out by a missing setting: without a place to check in, everything stays open.
  if coalesce(pp.check_mode, 'assigned') <> 'anywhere' and not coalesce(pp.allow_outside, false) and not exists (select 1 from attendance.allowed_locations(p_user)) then return false; end if;
  return public.permission_effective_for(p_user, 'attendance.view') and public.permission_effective_for(p_user, 'attendance.check_in');
end $$;

create or replace function attendance.check_in_first(p_user uuid) returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_day date := attendance.today();
begin
  -- Off, the usual case, is one small read.
  if not exists (select 1 from attendance.check_in_lock l join public.user_profiles u on u.id = p_user and u.tenant_id = l.tenant_id where l.is_on) then return false; end if;
  if exists (select 1 from attendance.punches where user_profile_id = p_user and work_date = v_day and kind = 'in' and superseded_at is null) then return false; end if;
  -- Still in from a night shift; shorter than the 20 hours a check-out may wait, so a forgotten check-out does not open the next morning.
  if exists (select 1 from (select kind, at from attendance.punches where user_profile_id = p_user and superseded_at is null order by at desc limit 1) l where l.kind = 'in' and l.at > now() - interval '14 hours') then return false; end if;
  return public.module_enabled('attendance') and attendance.check_in_covers(p_user, v_day);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Everything that waits for a check-in leaves them out
-- ---------------------------------------------------------------------------------------------------------------
do $$ declare d text; n text; r record; begin
  for r in select * from (values
    ('public.attendance_gate()', 'where tenant_id = a.tenant_id), true)', 'where tenant_id = a.tenant_id), false)'),
    ('public.attendance_lock_save(boolean)', 'where tenant_id = a.tenant_id), true)', 'where tenant_id = a.tenant_id), false)'),
    ('attendance.day_rows(uuid,uuid[],date,date)', 'coalesce(pp.must_check_in, false) as tracked', 'coalesce(pp.must_check_in, false) and not attendance.skips_check_in(u.id, d::date) as tracked'),
    ('attendance.day_rows(uuid,uuid[],date,date)', 'when b.day = v_today and v_now_time < s.absent_after then ''not_yet''', 'when b.day = v_today and v_now_time < s.absent_after and not attendance.skips_check_in(b.uid, b.day) then ''not_yet'''),
    ('attendance.mark_no_shows(timestamptz)', 'pp.must_check_in and u.account_status', 'pp.must_check_in and not attendance.skips_check_in(u.id, v_day) and u.account_status'),
    ('public.attendance_presence(date)', '''tracked'', coalesce(pp.must_check_in, false),', '''tracked'', coalesce(pp.must_check_in, false) and not attendance.skips_check_in(r.user_profile_id, v_day),'),
    ('public.attendance_home()', '''check_in'', public.has_permission(''attendance.check_in''),', '''check_in'', public.has_permission(''attendance.check_in'') and (not attendance.skips_check_in(a.id, v_day) or attendance.is_in(a.id)),'),
    ('public.attendance_home()', '''must_check_in'', coalesce(pp.must_check_in, false))', '''must_check_in'', coalesce(pp.must_check_in, false) and not attendance.skips_check_in(a.id, v_day), ''skipped'', attendance.skips_check_in(a.id, v_day))'),
    ('public.attendance_punch(text,numeric,numeric,numeric,text,jsonb,jsonb)', E'using errcode = ''42501''; end if;\n  -- An answer', E'using errcode = ''42501''; end if;\n  if attendance.skips_check_in(a.id, attendance.today()) and not attendance.is_in(a.id) then raise exception ''You do not need to check in'' using errcode = ''22023''; end if;\n  -- An answer')
  ) x(fn, was, now) loop
    d := pg_get_functiondef(r.fn::regprocedure);
    n := replace(d, r.was, r.now);
    if n = d then raise exception '0621: % has changed', r.fn; end if;
    execute n;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Setup > Rules
-- ---------------------------------------------------------------------------------------------------------------
create function public.attendance_check_in_rule() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); f uuid[] := public.org_my_branch_filter();
begin
  perform public.assert_feature_enabled('attendance.setup');
  return jsonb_build_object(
    'on', coalesce((select is_on from attendance.check_in_lock where tenant_id = a.tenant_id), false),
    'covers', (select count(*) from public.user_profiles u where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.is_login_enabled and u.working_status = 'active' and u.removed_at is null
      and (f is null or u.branch_id = any (f)) and attendance.check_in_covers(u.id, attendance.today())),
    'all_stores', f is null,
    'skips', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', case when k.user_profile_id is null then 'designation' else 'person' end, 'name', coalesce(u.employee_name, m.label), 'branch', b.name,
        'people', case when k.designation_id is not null then (select count(*) from public.user_profiles x where x.tenant_id = a.tenant_id and x.designation_id = k.designation_id and x.account_status = 'active' and x.removed_at is null) end,
        'from', k.from_day) order by k.user_profile_id is not null, coalesce(u.employee_name, m.label))
      from attendance.check_in_skips k left join public.user_profiles u on u.id = k.user_profile_id left join public.branches b on b.id = u.branch_id left join public.dropdown_masters m on m.id = k.designation_id
     where k.tenant_id = a.tenant_id and k.to_day is null and (k.user_profile_id is null or f is null or u.branch_id = any (f))), '[]'::jsonb),
    'designations', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.label) order by m.label) from public.dropdown_masters m
      where exists (select 1 from public.user_profiles x where x.tenant_id = a.tenant_id and x.designation_id = m.id and x.account_status = 'active' and x.removed_at is null)), '[]'::jsonb));
end $$;

create function public.attendance_skip_save(p_user uuid default null, p_designation uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); k attendance.check_in_skips; v_name text;
begin
  perform public.assert_feature_enabled('attendance.setup');
  if (p_user is null) = (p_designation is null) then raise exception 'Choose a person or a designation' using errcode = '22023'; end if;
  if p_user is not null then
    if not attendance.can_see(a, p_user, 'attendance.manage') then raise exception 'This person is outside your scope' using errcode = '42501'; end if;
    select employee_name into v_name from public.user_profiles where id = p_user;
  else
    if public.org_my_branch_filter() is not null then raise exception 'Only someone who sets up every store can skip a designation' using errcode = '42501'; end if;
    select m.label into v_name from public.dropdown_masters m where m.id = p_designation and exists (select 1 from public.user_profiles x where x.tenant_id = a.tenant_id and x.designation_id = m.id);
    if v_name is null then raise exception 'Unknown designation' using errcode = '22023'; end if;
  end if;
  -- Nobody but a Super Admin takes themselves out of check-in.
  if a.user_role <> 'super_admin' and (p_user = a.id or p_designation = a.designation_id) then raise exception 'Someone else must decide this for you' using errcode = '42501'; end if;
  if exists (select 1 from attendance.check_in_skips x where x.tenant_id = a.tenant_id and x.to_day is null and (x.user_profile_id = p_user or x.designation_id = p_designation)) then
    raise exception '% is already on the list', v_name using errcode = '23505';
  end if;
  insert into attendance.check_in_skips (tenant_id, user_profile_id, designation_id, from_day, created_by) values (a.tenant_id, p_user, p_designation, attendance.today(), a.id) returning * into k;
  perform attendance.audit(a, 'attendance_skip_added', k.id, null, jsonb_build_object('user_profile_id', p_user, 'designation', case when p_designation is not null then v_name end, 'from', k.from_day));
  return k.id;
end $$;

create function public.attendance_skip_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); k attendance.check_in_skips; v_today date := attendance.today();
begin
  perform public.assert_feature_enabled('attendance.setup');
  select * into k from attendance.check_in_skips where id = p_id and tenant_id = a.tenant_id and to_day is null for update;
  if k.id is null then raise exception 'This is no longer on the list' using errcode = 'P0002'; end if;
  if k.user_profile_id is not null and not attendance.can_see(a, k.user_profile_id, 'attendance.manage') or k.user_profile_id is null and public.org_my_branch_filter() is not null then
    raise exception 'This is outside your scope' using errcode = '42501';
  end if;
  if k.from_day = v_today then delete from attendance.check_in_skips where id = p_id; else update attendance.check_in_skips set to_day = v_today - 1 where id = p_id; end if;
  perform attendance.audit(a, 'attendance_skip_removed', k.id, jsonb_build_object('user_profile_id', k.user_profile_id, 'designation', (select label from public.dropdown_masters where id = k.designation_id), 'from', k.from_day), null);
end $$;

do $$ declare f text; begin
  foreach f in array array['public.attendance_check_in_rule()', 'public.attendance_skip_save(uuid,uuid)', 'public.attendance_skip_remove(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'attendance'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
