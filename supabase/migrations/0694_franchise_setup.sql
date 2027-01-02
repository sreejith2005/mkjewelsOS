-- 0694: each franchise can have its own setup (owner, 2027-01-02).
--
--   * Super Admin decides section by section: the same for every franchise (as until now), or different by franchise.
--     Switched to different, every franchise starts with a copy of today's setup, so nothing changes until one is edited.
--   * Sections: the walk-in form of CRM V1 and of CRM V2, attendance rules (times, automatic absence, start date, face
--     check, check in first), and salary slip details (percentages, late cut, letterhead).
--   * A person follows the franchise of their own store; a walk-in follows the store it was registered at. A store without
--     a franchise keeps the common setup, and so does a franchise added later, until it gets its own.
--   * Switched back, everyone follows the common setup again; what each franchise had is kept for the next time.
--   * Forms and workflows: for everyone, or for one franchise with the other franchise's version linked to it. Until now an
--     owner franchise was kept but only counted while franchise isolation was on. No form or workflow has one yet.
--   * A holiday can be for a franchise.
--   * Everything is additive: the published web version keeps working, on the common setup.
set search_path = public, extensions;

-- Change one part of a function's body, or stop if it is not the body this was written for.
create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0694: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Which sections differ by franchise ----------------------------------------------------------------------------------
create table public.franchise_sections (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  section text not null check (section in ('crm.v1.walkin_form', 'crm.v2.walkin_form', 'attendance.rules', 'attendance.salary')),
  is_separate boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id) on delete set null,
  primary key (tenant_id, section));
comment on table public.franchise_sections is 'Sections whose setup differs by franchise (0694). No row: the same for every franchise.';
alter table public.franchise_sections enable row level security;
revoke all on public.franchise_sections from public, anon, authenticated;

create function public.franchise_separate(p_tenant uuid, p_section text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_separate from franchise_sections where tenant_id = p_tenant and section = p_section), false)
$$;

-- May this person set up the franchise: someone of the whole company, or whoever covers every store of it.
create function public.franchise_mine(p_franchise uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from franchise_groups f where f.id = p_franchise and f.tenant_id = current_tenant_id() and f.is_active)
    and (org_i_have_company_scope()
      or (exists (select 1 from branches b where b.franchise_group_id = p_franchise and b.is_active and b.removed_at is null)
        and not exists (select 1 from branches b where b.franchise_group_id = p_franchise and b.is_active and b.removed_at is null
          and not b.id = any (org_scope_branch_ids((current_profile()).id, false)))))
$$;
create function public.assert_franchise_mine(p_franchise uuid, p_section text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_franchise is null or not franchise_mine(p_franchise) then raise exception 'This franchise is outside your scope' using errcode = '42501'; end if;
  if not franchise_separate(current_tenant_id(), p_section) then
    raise exception 'This is the same for every franchise now. Refresh and try again.' using errcode = 'PT409';
  end if;
end $$;
revoke all on function public.franchise_separate(uuid, text), public.franchise_mine(uuid), public.assert_franchise_mine(uuid, text) from public, anon, authenticated;

-- 2. Attendance rules ----------------------------------------------------------------------------------------------------
create table attendance.franchise_rules (
  like attendance.settings including defaults including constraints,
  franchise_group_id uuid primary key references public.franchise_groups (id) on delete cascade,
  face_mode text not null default 'off' check (face_mode in ('off', 'record', 'require')),
  lock_on boolean not null default false,
  lock_since date);
create table attendance.franchise_pay_settings (
  like attendance.pay_settings including defaults including constraints,
  franchise_group_id uuid primary key references public.franchise_groups (id) on delete cascade);
alter table attendance.franchise_rules enable row level security;
alter table attendance.franchise_pay_settings enable row level security;
revoke all on attendance.franchise_rules, attendance.franchise_pay_settings from public, anon, authenticated;

-- The franchise whose own rules this person follows; null for the common ones.
create function attendance.rules_franchise(p_user uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select r.franchise_group_id from public.user_profiles u join public.franchise_sections s on s.tenant_id = u.tenant_id and s.section = 'attendance.rules' and s.is_separate
    join public.branches b on b.id = u.branch_id join attendance.franchise_rules r on r.franchise_group_id = b.franchise_group_id
   where u.id = p_user
$$;
create function attendance.settings_in(p_tenant uuid, p_franchise uuid) returns attendance.settings
language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings;
begin
  if p_franchise is not null then
    select (jsonb_populate_record(null::attendance.settings, to_jsonb(r))).* into s from attendance.franchise_rules r
     where r.franchise_group_id = p_franchise and r.tenant_id = p_tenant and public.franchise_separate(p_tenant, 'attendance.rules');
    if s.tenant_id is not null then return s; end if;
  end if;
  return attendance.settings_for(p_tenant);
end $$;
create function attendance.settings_of(p_user uuid) returns attendance.settings
language sql stable security definer set search_path = public as $$
  select attendance.settings_in((select tenant_id from public.user_profiles where id = p_user), attendance.rules_franchise(p_user))
$$;
create function attendance.face_mode_of(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select r.face_mode from attendance.franchise_rules r where r.franchise_group_id = attendance.rules_franchise(p_user)),
    attendance.face_mode((select tenant_id from public.user_profiles where id = p_user)))
$$;
-- Check in first, for this person.
create function attendance.lock_of(p_user uuid) returns table (is_on boolean, on_since date)
language plpgsql stable security definer set search_path = public as $$
declare v_franchise uuid := attendance.rules_franchise(p_user);
begin
  if v_franchise is not null then return query select r.lock_on, r.lock_since from attendance.franchise_rules r where r.franchise_group_id = v_franchise;
  else return query select l.is_on, l.on_since from attendance.check_in_lock l join public.user_profiles u on u.tenant_id = l.tenant_id where u.id = p_user; end if;
end $$;

select pg_temp.swap('attendance.check_in_covers(uuid,date)', '(attendance.settings_for(v_tenant)).started_on', '(attendance.settings_of(p_user)).started_on');
select pg_temp.swap('attendance.check_in_first(uuid)', 'from attendance.check_in_lock l join public.user_profiles u on u.id = p_user and u.tenant_id = l.tenant_id where l.is_on', 'from attendance.lock_of(p_user) l where l.is_on');
select pg_temp.swap('attendance.expected(uuid,date)', 'left join attendance.check_in_lock l on l.tenant_id = u.tenant_id', 'left join lateral attendance.lock_of(u.id) l on true');
select pg_temp.swap('public.attendance_gate()', '(select is_on from attendance.check_in_lock where tenant_id = a.tenant_id)', '(select l.is_on from attendance.lock_of(a.id) l)');
select pg_temp.swap('attendance.record_punch(text,numeric,numeric,numeric,text)', 's := attendance.settings_for(a.tenant_id);', 's := attendance.settings_of(a.id);');
select pg_temp.swap('public.attendance_home()', 's attendance.settings := attendance.settings_for(a.tenant_id)', 's attendance.settings := attendance.settings_of(a.id)');
select pg_temp.swap(f, 'attendance.face_mode(a.tenant_id)', 'attendance.face_mode_of(a.id)')
  from unnest(array['public.attendance_face_state()', 'public.attendance_face_register(jsonb,text,boolean)', 'attendance.punch_with_face(text,numeric,numeric,numeric,text,jsonb)']) f;

-- One set of rules per person, read once per person and not once per day.
select pg_temp.swap('attendance.day_rows(uuid,uuid[],date,date)', 'declare s attendance.settings := attendance.settings_for(p_tenant); v_today', 'declare v_today');
select pg_temp.swap('attendance.day_rows(uuid,uuid[],date,date)', $a$  with grid as (
    select u.id as uid,$a$, $b$  with rules as materialized (
    select u.id as rule_uid, x.* from public.user_profiles u cross join lateral attendance.settings_of(u.id) x where u.tenant_id = p_tenant and u.id = any (p_users)
  ), grid as (
    select u.id as uid,$b$);
select pg_temp.swap('attendance.day_rows(uuid,uuid[],date,date)', $a$      from public.user_profiles u
      left join attendance.people pp$a$, $b$      from public.user_profiles u
      join rules s on s.rule_uid = u.id
      left join attendance.people pp$b$);

-- Automatic absence: the common rules for whoever follows them, then each franchise's own.
create function attendance.rule_sets() returns table (franchise_group_id uuid, rules attendance.settings)
language sql stable security definer set search_path = public as $$
  select null::uuid, s from attendance.settings s
  union all
  select r.franchise_group_id, jsonb_populate_record(null::attendance.settings, to_jsonb(r)) from attendance.franchise_rules r
   where public.franchise_separate(r.tenant_id, 'attendance.rules')
$$;
select pg_temp.swap('attendance.mark_no_shows(timestamptz)', 's attendance.settings; r record;', 's attendance.settings; v_set record; r record;');
select pg_temp.swap('attendance.mark_no_shows(timestamptz)', 'for s in select * from attendance.settings where auto_absent and v_time >= absent_after loop',
  $b$for v_set in select x.* from attendance.rule_sets() x where (x.rules).auto_absent and v_time >= (x.rules).absent_after loop
    s := v_set.rules;$b$);
select pg_temp.swap('attendance.mark_no_shows(timestamptz)', 'where u.tenant_id = s.tenant_id and u.removed_at is null',
  'where u.tenant_id = s.tenant_id and attendance.rules_franchise(u.id) is not distinct from v_set.franchise_group_id and u.removed_at is null');

create function public.attendance_franchise_rules(p_franchise uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require_rules(); r attendance.franchise_rules;
begin
  perform public.assert_feature_enabled('attendance.setup');
  perform public.assert_franchise_mine(p_franchise, 'attendance.rules');
  select * into r from attendance.franchise_rules where franchise_group_id = p_franchise and tenant_id = a.tenant_id;
  if r.tenant_id is null then raise exception 'This franchise has no rules of its own yet' using errcode = 'P0002'; end if;
  return jsonb_build_object('settings', jsonb_build_object('shift_start', to_char(r.shift_start, 'HH24:MI'), 'shift_end', to_char(r.shift_end, 'HH24:MI'), 'grace_minutes', r.grace_minutes,
      'full_day_minutes', r.full_day_minutes, 'half_day_minutes', r.half_day_minutes, 'default_radius_m', r.default_radius_m, 'max_accuracy_m', r.max_accuracy_m,
      'auto_absent', r.auto_absent, 'absent_after', to_char(r.absent_after, 'HH24:MI'), 'month_days', r.month_days, 'paid_leave', r.paid_leave, 'pay_off_day_work', r.pay_off_day_work, 'version', r.version),
    'started_on', r.started_on, 'face_mode', r.face_mode, 'check_in_first', r.lock_on);
end $$;

-- Any of: the rules (with their version), started_on, face_mode, check_in_first.
create function public.attendance_franchise_rules_save(p_franchise uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require_rules(); v_old attendance.franchise_rules; v_new attendance.franchise_rules;
begin
  perform public.assert_feature_enabled('attendance.setup');
  perform public.assert_franchise_mine(p_franchise, 'attendance.rules');
  perform public.assert_json_keys(p, array['shift_start', 'shift_end', 'grace_minutes', 'full_day_minutes', 'half_day_minutes', 'default_radius_m', 'max_accuracy_m',
    'auto_absent', 'absent_after', 'month_days', 'paid_leave', 'pay_off_day_work', 'version', 'started_on', 'face_mode', 'check_in_first'], 'attendance rules');
  select * into v_old from attendance.franchise_rules where franchise_group_id = p_franchise and tenant_id = a.tenant_id for update;
  if v_old.tenant_id is null then raise exception 'This franchise has no rules of its own yet' using errcode = 'P0002'; end if;
  if p ? 'shift_start' and coalesce((p ->> 'version')::integer, -1) <> v_old.version then raise exception 'Someone else changed these settings. Refresh and try again.' using errcode = 'PT409'; end if;
  if (p ->> 'started_on')::date > attendance.today() + 60 then raise exception 'Choose a date' using errcode = '22023'; end if;
  v_new := jsonb_populate_record(v_old, jsonb_strip_nulls(p) - 'version' - 'check_in_first');
  v_new.lock_on := coalesce((p ->> 'check_in_first')::boolean, v_old.lock_on);
  update attendance.franchise_rules set shift_start = v_new.shift_start, shift_end = v_new.shift_end, grace_minutes = v_new.grace_minutes, full_day_minutes = v_new.full_day_minutes,
      half_day_minutes = v_new.half_day_minutes, default_radius_m = v_new.default_radius_m, max_accuracy_m = v_new.max_accuracy_m, auto_absent = v_new.auto_absent, absent_after = v_new.absent_after,
      month_days = v_new.month_days, paid_leave = v_new.paid_leave, pay_off_day_work = v_new.pay_off_day_work, started_on = v_new.started_on, face_mode = v_new.face_mode,
      lock_on = v_new.lock_on, lock_since = case when not v_new.lock_on then null when v_old.lock_on then v_old.lock_since else attendance.today() end,
      version = version + 1, updated_at = now(), updated_by = a.id
   where franchise_group_id = p_franchise returning * into v_new;
  perform attendance.audit(a, 'attendance_franchise_rules_saved', p_franchise, to_jsonb(v_old), to_jsonb(v_new));
end $$;

-- 3. Salary slip details -------------------------------------------------------------------------------------------------
create function attendance.pay_franchise(p_user uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select r.franchise_group_id from public.user_profiles u join public.franchise_sections s on s.tenant_id = u.tenant_id and s.section = 'attendance.salary' and s.is_separate
    join public.branches b on b.id = u.branch_id join attendance.franchise_pay_settings r on r.franchise_group_id = b.franchise_group_id
   where u.id = p_user
$$;
create function attendance.pay_settings_of(p_user uuid) returns attendance.pay_settings
language plpgsql stable security definer set search_path = public as $$
declare x attendance.pay_settings;
begin
  select (jsonb_populate_record(null::attendance.pay_settings, to_jsonb(r))).* into x from attendance.franchise_pay_settings r where r.franchise_group_id = attendance.pay_franchise(p_user);
  if x.tenant_id is null then select * into x from attendance.pay_settings where tenant_id = (select tenant_id from public.user_profiles where id = p_user); end if;
  return x;
end $$;
select pg_temp.swap('attendance.slip(uuid,uuid,date)', 's attendance.settings := attendance.settings_for(p_tenant)', 's attendance.settings := attendance.settings_of(p_user)');
select pg_temp.swap('attendance.slip(uuid,uuid,date)', 'select * into x from attendance.pay_settings where tenant_id = p_tenant;', 'x := attendance.pay_settings_of(p_user);');
-- The slip says whose letterhead it is on, so a published one keeps it after the person moves.
select pg_temp.swap('attendance.slip(uuid,uuid,date)', $a$jsonb_build_object('sheet', 2, 'user_id'$a$, $b$jsonb_build_object('sheet', 2, 'franchise_id', attendance.pay_franchise(p_user), 'user_id'$b$);
select pg_temp.swap('attendance.slip_days(uuid,uuid,date,numeric)', 'attendance.settings_for(p_tenant)', 'attendance.settings_of(p_user)');
select pg_temp.swap('attendance.slip_days(uuid,uuid,date,numeric)', '(select leave_credit from attendance.pay_settings where tenant_id = p_tenant)', '(select leave_credit from attendance.pay_settings_of(p_user))');
select pg_temp.swap('public.attendance_salary_publish(date,uuid[])', 'from attendance.pay_settings where tenant_id = a.tenant_id', 'from attendance.pay_settings_of(v_user)');
-- Hours of a full day and the rate per day, as the person's franchise counts them.
select pg_temp.swap('public.salary_people()', $a$'shift', attendance.shift_json($a$, $b$'full_day_hours', round((r.rules).full_day_minutes / 60.0, 4), 'month_days', (r.rules).month_days, 'shift', attendance.shift_json($b$);
select pg_temp.swap('public.salary_people()', 'left join attendance.pay pp on pp.user_profile_id = u.id', 'cross join lateral (select attendance.settings_of(u.id) as rules offset 0) r left join attendance.pay pp on pp.user_profile_id = u.id');

create function public.salary_franchise_settings(p_franchise uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); x attendance.franchise_pay_settings;
begin
  perform public.assert_franchise_mine(p_franchise, 'attendance.salary');
  select * into x from attendance.franchise_pay_settings where franchise_group_id = p_franchise and tenant_id = a.tenant_id;
  if x.tenant_id is null then raise exception 'This franchise has no slip details of its own yet' using errcode = 'P0002'; end if;
  return jsonb_build_object('basic_percent', x.basic_percent, 'hra_percent', x.hra_percent, 'leave_credit', x.leave_credit, 'late_count', x.late_count, 'late_days', x.late_days,
    'letterhead', x.letterhead, 'month_days', (attendance.settings_in(a.tenant_id, p_franchise)).month_days);
end $$;
create function public.salary_franchise_settings_save(p_franchise uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); v_old attendance.franchise_pay_settings; v_new attendance.franchise_pay_settings;
begin
  perform public.assert_franchise_mine(p_franchise, 'attendance.salary');
  perform attendance.assert_slip_details(p);
  select * into v_old from attendance.franchise_pay_settings where franchise_group_id = p_franchise and tenant_id = a.tenant_id for update;
  if v_old.tenant_id is null then raise exception 'This franchise has no slip details of its own yet' using errcode = 'P0002'; end if;
  update attendance.franchise_pay_settings set basic_percent = (p ->> 'basic_percent')::numeric, hra_percent = (p ->> 'hra_percent')::numeric, leave_credit = (p ->> 'leave_credit')::numeric,
      late_count = (p ->> 'late_count')::integer, late_days = (p ->> 'late_days')::numeric, letterhead = p -> 'letterhead', updated_at = now(), updated_by = a.id
   where franchise_group_id = p_franchise returning * into v_new;
  perform attendance.salary_log_add(a, null, 'settings_changed', to_jsonb(v_old) #- '{letterhead,logo}', to_jsonb(v_new) #- '{letterhead,logo}');
end $$;
-- What slip details may hold: one check for the common ones and a franchise's.
create function attendance.assert_slip_details(p jsonb) returns void
language plpgsql immutable set search_path = public as $$
begin
  perform public.assert_json_keys(p, array['basic_percent', 'hra_percent', 'leave_credit', 'late_count', 'late_days', 'letterhead'], 'salary settings');
  perform public.assert_json_keys(p -> 'letterhead', array['company', 'cin', 'address', 'phone', 'email', 'website', 'instagram', 'facebook', 'approved_by', 'logo'], 'letterhead');
  if octet_length((p -> 'letterhead')::text) > 300000 then raise exception 'The logo is too large' using errcode = '22023'; end if;
  if nullif(p #>> '{letterhead,logo}', '') is not null and p #>> '{letterhead,logo}' !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' then raise exception 'Choose a PNG or JPG logo' using errcode = '22023'; end if;
end $$;
select pg_temp.swap('public.salary_settings_save(jsonb)', $a$  perform public.assert_json_keys(p, array['basic_percent', 'hra_percent', 'leave_credit', 'late_count', 'late_days', 'letterhead'], 'salary settings');
  perform public.assert_json_keys(p -> 'letterhead', array['company', 'cin', 'address', 'phone', 'email', 'website', 'instagram', 'facebook', 'approved_by', 'logo'], 'letterhead');
  if octet_length((p -> 'letterhead')::text) > 300000 then raise exception 'The logo is too large' using errcode = '22023'; end if;
  if nullif(p #>> '{letterhead,logo}', '') is not null and p #>> '{letterhead,logo}' !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' then raise exception 'Choose a PNG or JPG logo' using errcode = '22023'; end if;
$a$, $b$  perform attendance.assert_slip_details(p);
$b$);
-- The common letterhead under "common", and each franchise's own under its id.
create function public.salary_letterheads() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  return jsonb_build_object('common', coalesce((select letterhead from attendance.pay_settings where tenant_id = a.tenant_id), '{}'::jsonb))
    || coalesce((select jsonb_object_agg(r.franchise_group_id::text, r.letterhead) from attendance.franchise_pay_settings r
      where r.tenant_id = a.tenant_id and public.franchise_separate(a.tenant_id, 'attendance.salary')), '{}'::jsonb);
end $$;
revoke all on function attendance.rules_franchise(uuid), attendance.settings_in(uuid, uuid), attendance.settings_of(uuid), attendance.face_mode_of(uuid), attendance.lock_of(uuid), attendance.rule_sets(),
  attendance.pay_franchise(uuid), attendance.pay_settings_of(uuid), attendance.assert_slip_details(jsonb) from public, anon, authenticated;

-- 4. Holidays of a franchise ---------------------------------------------------------------------------------------------
alter table attendance.holidays add column franchise_group_id uuid references public.franchise_groups (id);
alter table attendance.holidays add constraint holidays_franchise_alone check (franchise_group_id is null or (branch_id is null and department_ids = '{}' and person_ids = '{}'));
drop index attendance.holidays_day_idx;
create unique index holidays_day_idx on attendance.holidays (tenant_id, day, coalesce(branch_id, franchise_group_id, '00000000-0000-0000-0000-000000000000'::uuid)) where department_ids = '{}' and person_ids = '{}';
create or replace function attendance.holiday_applies(h attendance.holidays, u public.user_profiles) returns boolean
language sql stable set search_path = '' as $$
  select case when h.franchise_group_id is not null then exists (select 1 from public.branches b where b.id = u.branch_id and b.franchise_group_id = h.franchise_group_id)
    when h.department_ids = '{}' and h.person_ids = '{}' then h.branch_id is null or h.branch_id = u.branch_id
    else u.id = any (h.person_ids) or (coalesce(u.department_id = any (h.department_ids), false) and not u.id = any (h.except_ids)) end
$$;
select pg_temp.swap('public.attendance_holiday_set(jsonb)', $a$v_branch uuid := nullif(p ->> 'branch_id', '')::uuid;$a$, $b$v_branch uuid := nullif(p ->> 'branch_id', '')::uuid; v_franchise uuid := nullif(p ->> 'franchise_id', '')::uuid;$b$);
select pg_temp.swap('public.attendance_holiday_set(jsonb)', $a$'branch_id', 'department_ids'$a$, $b$'branch_id', 'franchise_id', 'department_ids'$b$);
select pg_temp.swap('public.attendance_holiday_set(jsonb)', $a$then raise exception 'Unknown store' using errcode = '22023'; end if;$a$, $b$then raise exception 'Unknown store' using errcode = '22023'; end if;
  if v_franchise is not null and not exists (select 1 from public.franchise_groups g where g.id = v_franchise and g.tenant_id = a.tenant_id) then raise exception 'Unknown franchise' using errcode = '22023'; end if;$b$);
-- The web version before this one does not know franchises: changing the name of such a holiday there keeps its franchise.
select pg_temp.swap('public.attendance_holiday_set(jsonb)', $a$    if v_old.id is null then raise exception 'Holiday not found' using errcode = 'P0002'; end if;$a$, $b$    if v_old.id is null then raise exception 'Holiday not found' using errcode = 'P0002'; end if;
    if not p ? 'franchise_id' and v_branch is null and v_departments = '{}' and v_people = '{}' then v_franchise := v_old.franchise_group_id; end if;$b$);
select pg_temp.swap('public.attendance_holiday_set(jsonb)', $a$(tenant_id, day, name, branch_id, department_ids, person_ids, except_ids, created_by) values (a.tenant_id, (p ->> 'day')::date, v_name, v_branch,$a$,
  $b$(tenant_id, day, name, branch_id, franchise_group_id, department_ids, person_ids, except_ids, created_by) values (a.tenant_id, (p ->> 'day')::date, v_name, v_branch, v_franchise,$b$);
select pg_temp.swap('public.attendance_holiday_set(jsonb)', 'branch_id = v_branch, department_ids', 'branch_id = v_branch, franchise_group_id = v_franchise, department_ids');
select pg_temp.swap('public.attendance_setup()', $a$'branch_id', h.branch_id, 'branch', b.name, 'department_ids'$a$,
  $b$'branch_id', h.branch_id, 'branch', b.name, 'franchise_id', h.franchise_group_id, 'franchise', (select g.name from public.franchise_groups g where g.id = h.franchise_group_id), 'department_ids'$b$);
select pg_temp.swap('public.attendance_setup()', $a$    'started_on', s.started_on,$a$, $b$    'started_on', s.started_on,
    'franchises', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name) from public.franchise_groups g where g.tenant_id = a.tenant_id and g.is_active), '[]'::jsonb),$b$);

-- 5. The walk-in form of CRM V1 and CRM V2 ---------------------------------------------------------------------------------
create table customer.crm_franchise_forms (
  like customer.crm_form_bindings including defaults including constraints,
  franchise_group_id uuid not null references public.franchise_groups (id) on delete cascade,
  primary key (franchise_group_id, purpose, store));
alter table customer.crm_franchise_forms enable row level security;
revoke all on customer.crm_franchise_forms from public, anon, authenticated;

create function customer.walkin_section(p_store text) returns text language sql immutable set search_path = '' as $$
  select case p_store when 'main' then 'crm.v1.walkin_form' else 'crm.v2.walkin_form' end $$;
-- The walk-in form of a CRM at a franchise: its own when the section differs by franchise, else the common one.
create function customer.walkin_form_of(p_tenant uuid, p_store text, p_franchise uuid) returns customer.crm_form_bindings
language plpgsql stable security definer set search_path = '' as $$
declare b customer.crm_form_bindings;
begin
  if p_franchise is not null and public.franchise_separate(p_tenant, customer.walkin_section(p_store)) then
    select (jsonb_populate_record(null::customer.crm_form_bindings, to_jsonb(f))).* into b from customer.crm_franchise_forms f
     where f.franchise_group_id = p_franchise and f.tenant_id = p_tenant and f.purpose = 'walkin' and f.store = p_store;
    if b.tenant_id is not null then return b; end if;
  end if;
  select * into b from customer.crm_form_bindings where tenant_id = p_tenant and purpose = 'walkin' and store = p_store;
  return b;
end $$;
revoke all on function customer.walkin_section(text), customer.walkin_form_of(uuid, text, uuid) from public, anon, authenticated;

-- One body for the common form and a franchise's: without a franchise it is what it was.
create function public.crm_form_binding__v2(p_franchise uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin return null; end $$;
do $$
declare v text := replace(pg_get_functiondef('public.crm_form_binding__v2()'::regprocedure), E'\r', ''); w text;
begin
  w := replace(v, 'public.crm_form_binding__v2()', 'public.crm_form_binding__v2(p_franchise uuid)');
  w := replace(w, $a$select * into b from customer.crm_form_bindings where tenant_id = v_tenant and purpose = 'walkin' and store = customer.current_book();$a$, 'b := customer.walkin_form_of(v_tenant, customer.current_book(), p_franchise);');
  if position('walkin_form_of' in w) = 0 or position('(p_franchise uuid)' in w) = 0 then raise exception '0694: crm_form_binding__v2() has changed'; end if;
  execute w;
end $$;
create or replace function public.crm_form_binding__v2() returns jsonb language sql stable security definer set search_path = '' as $$ select public.crm_form_binding__v2(null::uuid) $$;
do $$
declare v text := replace(pg_get_functiondef('public.crm_form_binding_save__v2(uuid,jsonb)'::regprocedure), E'\r', ''); w text;
begin
  w := replace(v, '(p_form_family_id uuid, p_field_map jsonb)', '(p_form_family_id uuid, p_field_map jsonb, p_franchise uuid)');
  w := replace(w, $a$  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store)$a$, $b$  if p_franchise is not null then
    perform public.assert_franchise_mine(p_franchise, customer.walkin_section(customer.current_book()));
    if not public.form_for_franchise(v_tenant, p_form_family_id, p_franchise) then raise exception 'This form is for another franchise' using errcode = '22023'; end if;
    insert into customer.crm_franchise_forms (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store, franchise_group_id)
    values (v_tenant, 'walkin', p_form_family_id, p_field_map, v_actor, now(), customer.current_book(), p_franchise)
    on conflict (franchise_group_id, purpose, store) do update set form_family_id = excluded.form_family_id, field_map = excluded.field_map, updated_by = excluded.updated_by, updated_at = now();
  else
  if not public.franchise_separate(v_tenant, customer.walkin_section(customer.current_book())) and not public.form_for_franchise(v_tenant, p_form_family_id, null) then
    raise exception 'This form is for one franchise only' using errcode = '22023'; end if;
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store)$b$);
  w := replace(w, $a$updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs$a$, $b$updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into public.audit_logs$b$);
  w := replace(w, $a$jsonb_build_object('purpose', 'walkin',$a$, $b$jsonb_build_object('purpose', 'walkin', 'franchise_id', p_franchise,$b$);
  w := replace(w, 'return public.crm_form_binding__v2();', 'return public.crm_form_binding__v2(p_franchise);');
  if position('crm_franchise_forms' in w) = 0 or position(E'end if;\n  insert into public.audit_logs' in w) = 0 or position('__v2(p_franchise);' in w) = 0 or position('p_franchise uuid)' in w) = 0 then
    raise exception '0694: crm_form_binding_save__v2 has changed'; end if;
  execute w;
end $$;
create or replace function public.crm_form_binding_save__v2(p_form_family_id uuid, p_field_map jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select public.crm_form_binding_save__v2(p_form_family_id, p_field_map, null::uuid) $$;

-- The app's entries, made from the existing ones so that they count, mask and choose the CRM the same way.
do $$
declare r record; v text;
begin
  for r in select * from (values ('crm_form_binding', 'crm_franchise_form'), ('crm_v1_form_binding', 'crm_v1_franchise_form')) x(old, new) loop
    v := replace(pg_get_functiondef(format('public.%s()', r.old)::regprocedure), E'\r', '');
    v := replace(v, format('FUNCTION public.%s()', r.old), format('FUNCTION public.%s(p_franchise uuid)', r.new));
    v := replace(replace(v, 'public.crm_form_binding__v2()', 'public.crm_form_binding__v2($1)'), format('''%s''', r.old), format('''%s''', r.new));
    if position('__v2($1)' in v) = 0 or position(format('public.%s(p_franchise uuid)', r.new) in v) = 0 then raise exception '0694: % has changed', r.old; end if;
    execute v;
  end loop;
  for r in select * from (values ('crm_form_binding_save', 'crm_franchise_form_save'), ('crm_v1_form_binding_save', 'crm_v1_franchise_form_save')) x(old, new) loop
    v := replace(pg_get_functiondef(format('public.%s(uuid,jsonb)', r.old)::regprocedure), E'\r', '');
    v := replace(v, format('FUNCTION public.%s(p_form_family_id uuid, p_field_map jsonb)', r.old), format('FUNCTION public.%s(p_form_family_id uuid, p_field_map jsonb, p_franchise uuid)', r.new));
    v := replace(replace(v, 'public.crm_form_binding_save__v2($1, $2)', 'public.crm_form_binding_save__v2($1, $2, $3)'), format('''%s''', r.old), format('''%s''', r.new));
    if position('__v2($1, $2, $3)' in v) = 0 or position(format('public.%s(p_form_family_id', r.new) in v) = 0 then raise exception '0694: % has changed', r.old; end if;
    execute v;
  end loop;
end $$;
revoke all on function public.crm_form_binding__v2(uuid), public.crm_form_binding_save__v2(uuid, jsonb, uuid), public.crm_form_binding__v2(), public.crm_form_binding_save__v2(uuid, jsonb) from public, anon, authenticated;

-- A walk-in uses the form of the franchise it was registered in, when it is opened, sent and copied to CRM V1.
select pg_temp.swap('public.crm_walkin_entry__v2(uuid)', $a$(select form_family_id from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin' and store = customer.current_book())$a$,
  $b$(customer.walkin_form_of(v_actor.tenant_id, customer.current_book(), q.franchise_group_id)).form_family_id$b$);
select pg_temp.swap('public.crm_walkin_entry__v2(uuid)', 'public.crm_form_binding__v2()', 'public.crm_form_binding__v2(q.franchise_group_id)');
select pg_temp.swap('public.crm_walkin_submit__v2(uuid,uuid,jsonb,uuid)', $a$select * into b from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin' and store = customer.current_book();$a$,
  $b$b := customer.walkin_form_of(v_actor.tenant_id, customer.current_book(), q.franchise_group_id);$b$);
select pg_temp.swap('customer.copy_walkin_to_v1(uuid,uuid)', $a$select field_map into strict v_map from customer.crm_form_bindings where tenant_id = q.tenant_id and purpose = 'walkin' and store = 'v2';$a$,
  $b$select field_map into strict v_map from customer.walkin_form_of(q.tenant_id, 'v2', q.franchise_group_id);$b$);
-- A visit is read with the links of the form it was filled in on, whichever franchise's it is.
select pg_temp.swap('customer.build_visit_facts(uuid)', $a$select b.field_map into m from customer.crm_form_bindings b where$a$,
  $b$select b.field_map into m from (select tenant_id, purpose, form_family_id, field_map, store, false as own from customer.crm_form_bindings
      union all select tenant_id, purpose, form_family_id, field_map, store, franchise_group_id = q.franchise_group_id and public.franchise_separate(tenant_id, customer.walkin_section(store)) from customer.crm_franchise_forms) b where$b$);
select pg_temp.swap('customer.build_visit_facts(uuid)', $a$then 'main' else 'v2' end) desc limit 1;$a$, $b$then 'main' else 'v2' end) desc, b.own desc limit 1;$b$);

-- 6. Forms and workflows of one franchise ----------------------------------------------------------------------------------
create table public.franchise_definition_links (
  tenant_id uuid not null,
  kind text not null check (kind in ('form', 'fms')),
  link_id uuid not null,
  franchise_group_id uuid not null,
  family_id uuid not null,
  primary key (tenant_id, kind, family_id),
  unique (tenant_id, kind, link_id, franchise_group_id),
  foreign key (tenant_id, franchise_group_id) references public.franchise_groups (tenant_id, id) on delete cascade);
comment on table public.franchise_definition_links is 'The same form or workflow as each franchise has it (0694). Who may use one is its owner_franchise_group_id.';
alter table public.franchise_definition_links enable row level security;
revoke all on public.franchise_definition_links from public, anon, authenticated;

-- A form or workflow of a franchise is for that franchise, also while isolation is off. Shared ones are for everyone as before.
create or replace function public.org_definition_visible(p_branch_id uuid, p_owner_franchise_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when (current_profile()).id is null then not org_my_scope_enforced()
    else org_i_have_company_scope()
      or ((p_owner_franchise_id is null or p_owner_franchise_id = any (org_profile_franchise_ids((current_profile()).id)))
        and (not org_my_scope_enforced() or p_branch_id is null or p_branch_id = any (org_my_readable_branch_ids()))) end
$$;
create function public.form_for_franchise(p_tenant uuid, p_family uuid, p_franchise uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from form_templates where tenant_id = p_tenant and family_id = p_family and owner_franchise_group_id is not null and owner_franchise_group_id is distinct from p_franchise)
$$;
revoke all on function public.form_for_franchise(uuid, uuid, uuid) from public, anon, authenticated;
-- A workflow that starts by itself starts only for what happened in its franchise.
select pg_temp.swap('public.fms_trigger_process_event(uuid)', $a$v_outcome:='out_of_scope'; v_detail:='The event belongs to a branch outside this workflow';$a$, $b$v_outcome:='out_of_scope'; v_detail:='The event belongs to a branch outside this workflow';
      elsif f.owner_franchise_group_id is not null and franchise_of_branch(coalesce(e.branch_id,(select u.branch_id from user_profiles u where u.id=e.staff_profile_id))) is distinct from f.owner_franchise_group_id then
        v_outcome:='out_of_scope'; v_detail:='The event belongs to another franchise';$b$);

-- A form that a CRM or Calls uses for everyone, or for another franchise, cannot become one franchise's: the others could not open it.
create function public.assert_form_can_be_of(p_tenant uuid, p_family uuid, p_franchise uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_crm text;
begin
  select case b.store when 'main' then 'CRM V1' else 'CRM V2' end into v_crm from customer.crm_form_bindings b
   where b.tenant_id = p_tenant and b.form_family_id = p_family and not franchise_separate(p_tenant, customer.walkin_section(b.store)) order by b.store limit 1;
  if v_crm is not null then raise exception '% uses this form for every franchise. First choose "Different by franchise" in its Form Setup.', v_crm using errcode = '22023'; end if;
  select case f.store when 'main' then 'CRM V1' else 'CRM V2' end || ' in ' || g.name into v_crm from customer.crm_franchise_forms f join franchise_groups g on g.id = f.franchise_group_id
   where f.tenant_id = p_tenant and f.form_family_id = p_family and f.franchise_group_id <> p_franchise and franchise_separate(p_tenant, customer.walkin_section(f.store)) order by 1 limit 1;
  if v_crm is not null then raise exception '% uses this form. Choose another form there first.', v_crm using errcode = '22023'; end if;
  if exists (select 1 from customer.call_settings c join form_templates t on t.id = c.interaction_form_id where c.tenant_id = p_tenant and t.family_id = p_family) then
    raise exception 'Calls uses this form for every franchise' using errcode = '22023'; end if;
end $$;
revoke all on function public.assert_form_can_be_of(uuid, uuid, uuid) from public, anon, authenticated;

create function public.franchise_definitions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := assert_franchise_admin();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.family_id, 'name', d.name, 'published', d.published, 'franchise_id', d.owner, 'link_id', l.link_id) order by d.kind, lower(d.name), d.family_id)
    from (select 'form' as kind, t.family_id, (array_agg(t.name order by t.lifecycle = 'published' desc, t.version desc))[1] as name, bool_or(t.lifecycle = 'published') as published,
            (array_agg(t.owner_franchise_group_id order by t.version desc))[1] as owner from form_templates t where t.tenant_id = a.tenant_id and t.lifecycle <> 'archived' group by t.family_id
      union all
      select 'fms', f.family_id, (array_agg(f.name order by f.status = 'published' desc, f.version desc))[1], bool_or(f.status = 'published'),
            (array_agg(f.owner_franchise_group_id order by f.version desc))[1] from fms_flows f where f.tenant_id = a.tenant_id and f.status <> 'archived' group by f.family_id) d
    left join franchise_definition_links l on l.tenant_id = a.tenant_id and l.kind = d.kind and l.family_id = d.family_id), '[]'::jsonb);
end $$;

-- p_families: {franchise id: family id}, the version of each franchise. One family under "everyone" is shared again.
create function public.franchise_definition_save(p_kind text, p_families jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a user_profiles := assert_franchise_admin(); e record; v_link uuid; v_dropped uuid;
begin
  if p_kind is null or p_kind not in ('form', 'fms') or jsonb_typeof(p_families) is distinct from 'object' or p_families = '{}'::jsonb then raise exception 'Choose a form or workflow' using errcode = '22023'; end if;
  if (select count(*) <> count(distinct value) from jsonb_each_text(p_families)) then raise exception 'Each franchise needs its own version. For the same one, choose the same for every franchise.' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_each_text(p_families) x where not exists (select 1 from form_templates t where p_kind = 'form' and t.tenant_id = a.tenant_id and t.family_id = x.value::uuid)
      and not exists (select 1 from fms_flows f where p_kind = 'fms' and f.tenant_id = a.tenant_id and f.family_id = x.value::uuid)) then
    raise exception 'Definition not found' using errcode = '42501'; end if;
  if p_families ? 'everyone' then
    if (select count(*) from jsonb_object_keys(p_families)) <> 1 then raise exception 'Choose one for everyone' using errcode = '22023'; end if;
    perform set_definition_owner_franchise_with_audit(p_kind, (p_families ->> 'everyone')::uuid, null, 'The same for every franchise');
    delete from franchise_definition_links where tenant_id = a.tenant_id and kind = p_kind and family_id = (p_families ->> 'everyone')::uuid;
    return;
  end if;
  select l.link_id into v_link from franchise_definition_links l where l.tenant_id = a.tenant_id and l.kind = p_kind
     and l.family_id in (select value::uuid from jsonb_each_text(p_families)) limit 1;
  v_link := coalesce(v_link, gen_random_uuid());
  delete from franchise_definition_links l where l.tenant_id = a.tenant_id and l.kind = p_kind
     and (l.link_id = v_link and p_families ? l.franchise_group_id::text or l.family_id in (select value::uuid from jsonb_each_text(p_families)));
  for e in select key::uuid as franchise, value::uuid as family from jsonb_each_text(p_families) loop
    if p_kind = 'form' then perform assert_form_can_be_of(a.tenant_id, e.family, e.franchise); end if;
    perform set_definition_owner_franchise_with_audit(p_kind, e.family, e.franchise, 'Different by franchise');
    insert into franchise_definition_links (tenant_id, kind, link_id, franchise_group_id, family_id) values (a.tenant_id, p_kind, v_link, e.franchise, e.family);
  end loop;
end $$;

-- A copy for another franchise. The original is then p_keep's; without p_keep it stays as it is. A form's copy can be used at once, a workflow's is a draft:
-- its steps name people of the other franchise.
create function public.franchise_definition_copy(p_kind text, p_family uuid, p_keep uuid, p_franchise uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a user_profiles := assert_franchise_admin(); v_to franchise_groups; v_source form_templates; f fms_flows; v_new uuid; v_family uuid := gen_random_uuid(); v_name text;
begin
  select * into v_to from franchise_groups where id = p_franchise and tenant_id = a.tenant_id and is_active;
  if v_to.id is null or p_keep = p_franchise then raise exception 'Choose two different franchises' using errcode = '22023'; end if;
  if exists (select 1 from franchise_definition_links l join franchise_definition_links o on o.tenant_id = l.tenant_id and o.kind = l.kind and o.link_id = l.link_id
      where l.tenant_id = a.tenant_id and l.kind = p_kind and l.family_id = p_family and o.franchise_group_id = p_franchise) then
    raise exception '% already has its own version', v_to.name using errcode = '23505'; end if;
  if p_kind = 'form' then
    select * into v_source from form_templates where tenant_id = a.tenant_id and family_id = p_family and lifecycle = 'published' order by version desc limit 1;
    if v_source.id is null then raise exception 'Publish the form in Forms Library first' using errcode = '22023'; end if;
    v_name := left(v_source.name, 149 - char_length(v_to.name)) || ' ' || v_to.name;
    v_new := duplicate_form_with_audit(v_source.id, v_name);
    select family_id into v_family from form_templates where id = v_new;
    -- Only some people, or kept with the workflows: the copy is too.
    insert into form_audiences (tenant_id, family_id, everyone, updated_by) select tenant_id, v_family, everyone, a.id from form_audiences where tenant_id = a.tenant_id and family_id = p_family;
    insert into form_audience_rules (tenant_id, family_id, department_id, user_profile_id, visible) select tenant_id, v_family, department_id, user_profile_id, visible from form_audience_rules where tenant_id = a.tenant_id and family_id = p_family;
    insert into form_family_placements (tenant_id, family_id, placement, updated_by) select tenant_id, v_family, placement, a.id from form_family_placements where tenant_id = a.tenant_id and family_id = p_family;
    perform set_definition_owner_franchise_with_audit('form', v_family, p_franchise, 'Copied for ' || v_to.name);
    perform publish_form_with_audit(v_new);
  elsif p_kind = 'fms' then
    select * into f from fms_flows where tenant_id = a.tenant_id and family_id = p_family and status = 'published' order by version desc limit 1;
    if f.id is null then raise exception 'Publish the workflow first' using errcode = '22023'; end if;
    v_name := left(f.name, 149 - char_length(v_to.name)) || ' ' || v_to.name;
    if exists (select 1 from fms_flows where tenant_id = a.tenant_id and family_id = p_family and status = 'draft') then
      raise exception 'This workflow has a draft. Publish or delete the draft first.' using errcode = '22023'; end if;
    v_new := create_fms_revision_with_audit(f.id);
    update fms_flows set family_id = v_family, version = 1, name = v_name, owner_franchise_group_id = p_franchise where id = v_new;
    insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (a.tenant_id, a.id, 'fms_flow_copied_for_franchise', 'fms_flows', v_new, jsonb_build_object('source_flow_id', f.id, 'family_id', v_family, 'franchise_group_id', p_franchise));
  else raise exception 'Definition kind is invalid' using errcode = '22023'; end if;
  if p_keep is not null then perform franchise_definition_save(p_kind, jsonb_build_object(p_keep::text, p_family, p_franchise::text, v_family)); end if;
  return jsonb_build_object('id', v_family, 'template_id', v_new, 'name', v_name);
end $$;

-- 7. The switch, and copying one franchise's setup to another ----------------------------------------------------------------
create function public.franchise_section_copy_rows(p_tenant uuid, p_actor uuid, p_section text, p_from uuid, p_to uuid, p_replace boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare r attendance.franchise_rules; x attendance.franchise_pay_settings; c attendance.pay_settings; b customer.crm_form_bindings; v_store text; n integer := 0; v_version integer;
begin
  if p_section = 'attendance.rules' then
    select version into v_version from attendance.franchise_rules where franchise_group_id = p_to;
    if v_version is not null and not p_replace then return false; end if;
    if p_from is null then
      r := jsonb_populate_record(null::attendance.franchise_rules, to_jsonb(attendance.settings_for(p_tenant)));
      r.face_mode := attendance.face_mode(p_tenant); r.lock_on := false;
      select l.is_on, l.on_since into r.lock_on, r.lock_since from attendance.check_in_lock l where l.tenant_id = p_tenant;
      r.lock_on := coalesce(r.lock_on, false);
    else select * into r from attendance.franchise_rules where franchise_group_id = p_from; end if;
    r.franchise_group_id := p_to; r.version := coalesce(v_version, 0) + 1; r.updated_at := now(); r.updated_by := p_actor;
    delete from attendance.franchise_rules where franchise_group_id = p_to;
    insert into attendance.franchise_rules select r.*;
  elsif p_section = 'attendance.salary' then
    if exists (select 1 from attendance.franchise_pay_settings where franchise_group_id = p_to) and not p_replace then return false; end if;
    if p_from is null then
      insert into attendance.pay_settings (tenant_id) values (p_tenant) on conflict do nothing;
      select * into c from attendance.pay_settings where tenant_id = p_tenant;
      x := jsonb_populate_record(null::attendance.franchise_pay_settings, to_jsonb(c));
    else select * into x from attendance.franchise_pay_settings where franchise_group_id = p_from; end if;
    x.franchise_group_id := p_to; x.updated_at := now(); x.updated_by := p_actor;
    delete from attendance.franchise_pay_settings where franchise_group_id = p_to;
    insert into attendance.franchise_pay_settings select x.*;
  else
    v_store := case p_section when 'crm.v1.walkin_form' then 'main' else 'v2' end;
    if exists (select 1 from customer.crm_franchise_forms where franchise_group_id = p_to and purpose = 'walkin' and store = v_store) and not p_replace then return false; end if;
    if p_from is null then select * into b from customer.crm_form_bindings where tenant_id = p_tenant and purpose = 'walkin' and store = v_store;
    else select tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store into b from customer.crm_franchise_forms where franchise_group_id = p_from and purpose = 'walkin' and store = v_store; end if;
    if b.tenant_id is null then return false; end if;
    insert into customer.crm_franchise_forms (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at, store, franchise_group_id)
    values (p_tenant, 'walkin', b.form_family_id, b.field_map, p_actor, now(), v_store, p_to)
    on conflict (franchise_group_id, purpose, store) do update set form_family_id = excluded.form_family_id, field_map = excluded.field_map, updated_by = excluded.updated_by, updated_at = now();
  end if;
  return true;
end $$;
revoke all on function public.franchise_section_copy_rows(uuid, uuid, text, uuid, uuid, boolean) from public, anon, authenticated;

create function public.franchise_section_save(p_section text, p_separate boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a user_profiles := assert_franchise_admin(); g record; v_old boolean := franchise_separate(a.tenant_id, p_section);
begin
  perform assert_feature_enabled('users.franchise_setup');
  if p_separate is null then raise exception 'Choose the same or different' using errcode = '22023'; end if;
  if p_separate and (select count(*) from franchise_groups where tenant_id = a.tenant_id and is_active) < 2 then raise exception 'Add a second franchise first' using errcode = '22023'; end if;
  if not p_separate and p_section like 'crm.%' and exists (select 1 from customer.crm_form_bindings b where b.tenant_id = a.tenant_id and customer.walkin_section(b.store) = p_section
      and not form_for_franchise(a.tenant_id, b.form_family_id, null)) then
    raise exception 'The common walk-in form is now one franchise''s. Make that form the same for every franchise first.' using errcode = '22023'; end if;
  insert into franchise_sections (tenant_id, section, is_separate, updated_by) values (a.tenant_id, p_section, p_separate, a.id)
  on conflict (tenant_id, section) do update set is_separate = excluded.is_separate, updated_at = now(), updated_by = a.id;
  if p_separate then
    for g in select id from franchise_groups where tenant_id = a.tenant_id and is_active loop
      perform franchise_section_copy_rows(a.tenant_id, a.id, p_section, null, g.id, false);
    end loop;
  end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'franchise_section_changed', 'user_management', a.tenant_id, jsonb_build_object('section', p_section, 'separate', v_old), jsonb_build_object('section', p_section, 'separate', p_separate));
end $$;

-- p_from null: the common setup.
create function public.franchise_section_copy(p_section text, p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a user_profiles := assert_franchise_admin();
begin
  perform assert_feature_enabled('users.franchise_setup');
  perform assert_franchise_mine(p_to, p_section);
  if p_from is not null then perform assert_franchise_mine(p_from, p_section); end if;
  if p_from = p_to then raise exception 'Choose two different franchises' using errcode = '22023'; end if;
  if not franchise_section_copy_rows(a.tenant_id, a.id, p_section, p_from, p_to, true) then raise exception 'There is nothing to copy yet' using errcode = '22023'; end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (a.tenant_id, a.id, 'franchise_section_copied', 'user_management', p_to, jsonb_build_object('section', p_section, 'from', p_from, 'to', p_to));
end $$;

-- What a setup screen needs: which sections differ, the franchises this person may set up, and whether they may switch.
create function public.franchise_setup() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := current_profile();
begin
  if a.id is null or not current_profile_is_active() then raise exception 'An active profile is required' using errcode = '42501'; end if;
  return jsonb_build_object('can_switch', has_permission('franchise.manage') and module_enabled('users') and feature_enabled('users.franchise_setup'),
    'separate', coalesce((select jsonb_agg(section order by section) from franchise_sections where tenant_id = a.tenant_id and is_separate), '[]'::jsonb),
    'franchises', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name) order by f.created_at, f.name) from franchise_groups f where f.tenant_id = a.tenant_id and f.is_active and franchise_mine(f.id)), '[]'::jsonb));
end $$;

select pg_temp.swap('public.get_franchise_audit_history(integer)', $a$'definition_owner_franchise_set')$a$, $b$'definition_owner_franchise_set', 'franchise_section_changed', 'franchise_section_copied', 'attendance_franchise_rules_saved')$b$);
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
  values
    ('home.check_in', 'home'),
    ('home.team_check_in', 'home'),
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
    ('checklist_tasks.fms.handed_over', 'checklist_tasks.fms'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.assigned', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('fms_builder.data_migration', 'fms_builder'),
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
    ('attendance.salary.calculation', 'attendance.salary'),
    ('attendance.setup', 'attendance'),
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.diagnostics', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.live', 'sales_recording'),
    ('sales_recording.people', 'sales_recording'),
    ('sales_recording.actions', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.sop', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
    ('users.forms', 'users'),
    ('users.franchise_setup', 'users'),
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

do $$
declare f text;
begin
  foreach f in array array['franchise_setup()', 'franchise_section_save(text,boolean)', 'franchise_section_copy(text,uuid,uuid)', 'franchise_definitions()', 'franchise_definition_save(text,jsonb)',
      'franchise_definition_copy(text,uuid,uuid,uuid)', 'attendance_franchise_rules(uuid)', 'attendance_franchise_rules_save(uuid,jsonb)', 'salary_franchise_settings(uuid)', 'salary_franchise_settings_save(uuid,jsonb)',
      'salary_letterheads()', 'crm_franchise_form(uuid)', 'crm_v1_franchise_form(uuid)', 'crm_franchise_form_save(uuid,jsonb,uuid)', 'crm_v1_franchise_form_save(uuid,jsonb,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
