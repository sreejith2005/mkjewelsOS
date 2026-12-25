-- 0620: Attendance safeguards (owner 2026-12-25).
--
--  * Every check-in and check-out says where it was made (the pin and coordinates were already kept, now they are read),
--    and which phone made it.
--  * A phone with a changed clock or a made-up location (Android's mock location, reported by the app) cannot check in.
--    The try, and other signs of misuse (a face that is not theirs, too far away, two people on one phone, two places
--    too far apart, the same position to the last digit day after day), are kept in attendance.alerts.
--  * Every change to attendance and leave, by anyone, is listed as history. Alerts and history are for Super Admins and
--    for people a Super Admin gives attendance.audit, also when audit_logs is read directly.
--  * Until a person who must check in has done so, only Attendance (with Leave) and Training Videos are open to them. The
--    database refuses the other sections too (module_accessible). Switched in Setup > Rules.
--  * Profile photos: a person's own picture beside their name. Apart from the registered face, which is now shown only to
--    the people who review it.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('attendance.audit', 'action', null, '{super_admin}', 1755);
-- permission-catalog:end

-- Developer Mode's list of parts, with Audit.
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
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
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

-- ---------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------
alter table attendance.punches add column device_id uuid, add column on_phone boolean, add column clock_off_seconds integer, add column location_checked boolean not null default false;
comment on column attendance.punches.location_checked is 'The Android app said the position is not a mock location. A browser cannot tell.';
create index punches_device_idx on attendance.punches (device_id, work_date) where device_id is not null;

create table attendance.alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  kind text not null check (kind in ('clock_changed', 'fake_location', 'face_refused', 'face_not_matched', 'too_far_apart', 'shared_phone', 'same_position', 'away')),
  severity text not null check (severity in ('critical', 'warning')),
  punch_kind text check (punch_kind in ('in', 'out')),
  at timestamptz not null default now(),
  tries integer not null default 1,
  punch_id uuid references attendance.punches (id),
  face_check_id uuid references attendance.face_checks (id),
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  accuracy_m integer,
  details jsonb not null default '{}',
  checked_at timestamptz,
  checked_by uuid references public.user_profiles (id),
  checked_note text check (checked_note is null or char_length(checked_note) <= 500)
);
create index alerts_tenant_idx on attendance.alerts (tenant_id, at desc);
create index alerts_person_idx on attendance.alerts (user_profile_id, at desc);
create index alerts_punch_idx on attendance.alerts (punch_id);
create index alerts_face_check_idx on attendance.alerts (face_check_id);

create table attendance.check_in_lock (
  tenant_id uuid primary key references public.tenants (id),
  is_on boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);

create table public.profile_photos (
  user_profile_id uuid primary key references public.user_profiles (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id),
  photo bytea not null,
  updated_at timestamptz not null default now()
);
create index profile_photos_tenant_idx on public.profile_photos (tenant_id);

alter table attendance.alerts enable row level security;
alter table attendance.check_in_lock enable row level security;
alter table public.profile_photos enable row level security;
revoke all on attendance.alerts, attendance.check_in_lock, public.profile_photos from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------------------------------------------
-- The same thing again within the hour adds to the open alert instead of filling the list.
create function attendance.raise_alert(p_actor public.user_profiles, p_kind text, p_severity text, p_punch_kind text, p_details jsonb,
  p_latitude numeric default null, p_longitude numeric default null, p_accuracy numeric default null, p_punch uuid default null, p_face_check uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
  v_lat numeric := case when p_latitude between -90 and 90 then round(p_latitude, 6) end;
  v_lng numeric := case when p_longitude between -180 and 180 then round(p_longitude, 6) end;
  v_accuracy integer := case when p_accuracy between 0 and 10000000 then round(p_accuracy)::integer end;
begin
  if p_punch is null then
    select id into v_id from attendance.alerts where user_profile_id = p_actor.id and kind = p_kind and punch_id is null and checked_at is null
      and at > now() - interval '1 hour' order by at desc limit 1 for update;
  end if;
  if v_id is not null then
    update attendance.alerts set at = clock_timestamp(), tries = tries + 1, details = p_details, punch_kind = p_punch_kind, latitude = v_lat, longitude = v_lng,
      accuracy_m = v_accuracy, face_check_id = coalesce(p_face_check, face_check_id) where id = v_id;
  else
    insert into attendance.alerts (tenant_id, user_profile_id, kind, severity, punch_kind, details, latitude, longitude, accuracy_m, punch_id, face_check_id)
    values (p_actor.tenant_id, p_actor.id, p_kind, p_severity, p_punch_kind, p_details, v_lat, v_lng, v_accuracy, p_punch, p_face_check);
  end if;
end $$;

-- What the phone says about itself: its clock, a random id for this browser or app, whether it is a phone, and, from the
-- Android app only, whether the position is a mock one.
create function attendance.device_facts(p jsonb) returns jsonb language plpgsql stable as $$
declare v_clock timestamptz; v_id uuid;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '{}'::jsonb; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'Refresh JewelOS and try again' using errcode = '22023'; end if;
  perform public.assert_json_keys(p, array['clock', 'id', 'phone', 'mock'], 'device');
  begin
    v_clock := (p ->> 'clock')::timestamptz; v_id := (p ->> 'id')::uuid;
  exception when others then raise exception 'Refresh JewelOS and try again' using errcode = '22023'; end;
  if v_clock is null then raise exception 'Refresh JewelOS and try again' using errcode = '22023'; end if;
  return jsonb_build_object('off', greatest(-2000000000, least(2000000000, round(extract(epoch from v_clock - clock_timestamp()))))::integer, 'id', v_id,
    'phone', coalesce(p -> 'phone' = 'true'::jsonb, false), 'mock', case when jsonb_typeof(p -> 'mock') = 'boolean' then p -> 'mock' end);
end $$;

alter function public.attendance_punch(text, numeric, numeric, numeric, text, jsonb) set schema attendance;
alter function attendance.attendance_punch(text, numeric, numeric, numeric, text, jsonb) rename to punch_with_face;

create function public.attendance_punch(p_kind text, p_latitude numeric, p_longitude numeric, p_accuracy numeric, p_note text default null, p_face jsonb default null, p_device jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); d jsonb := attendance.device_facts(p_device); v_done jsonb; v_text text; v_off integer := (d ->> 'off')::integer;
  v_kind text := case when p_kind = 'out' then 'out' else 'in' end; v_row attendance.punches; v_before attendance.punches; v_check uuid;
  v_metres integer; v_seconds numeric; v_other text; v_days integer;
begin
  if not public.has_permission('attendance.check_in') then raise exception 'Check-in is not turned on for your account' using errcode = '42501'; end if;
  -- An answer, not an error, so the try stays on record.
  if abs(v_off) > 180 then
    perform attendance.raise_alert(a, 'clock_changed', 'critical', v_kind, jsonb_build_object('off_seconds', v_off, 'phone_time', p_device ->> 'clock'), p_latitude, p_longitude, p_accuracy);
    return jsonb_build_object('refused', true, 'reason', 'clock', 'message', 'The date or time on this phone is wrong. Switch on automatic date and time in the phone''s settings, then try again.');
  end if;
  if d -> 'mock' = 'true'::jsonb then
    perform attendance.raise_alert(a, 'fake_location', 'critical', v_kind, '{}', p_latitude, p_longitude, p_accuracy);
    return jsonb_build_object('refused', true, 'reason', 'fake_location', 'message', 'This phone is using a fake location app. Switch it off, then try again.');
  end if;

  begin
    v_done := attendance.punch_with_face(p_kind, p_latitude, p_longitude, p_accuracy, p_note, p_face);
  exception when insufficient_privilege then
    v_text := sqlerrm;
    if v_text not like 'You are % m from %' then raise; end if;
  end;
  if v_text is not null then
    perform attendance.raise_alert(a, 'away', 'warning', v_kind, jsonb_build_object('message', v_text), p_latitude, p_longitude, p_accuracy);
    return jsonb_build_object('refused', true, 'reason', 'away', 'message', v_text);
  end if;
  if v_done -> 'refused' = 'true'::jsonb then
    select id into v_check from attendance.face_checks where user_profile_id = a.id and result = 'refused' order by at desc, id limit 1;
    perform attendance.raise_alert(a, 'face_refused', 'critical', v_kind, '{}', p_latitude, p_longitude, p_accuracy, null, v_check);
    return v_done || jsonb_build_object('reason', 'face');
  end if;

  select * into v_row from attendance.punches where user_profile_id = a.id and superseded_at is null order by at desc limit 1;
  update attendance.punches set device_id = (d ->> 'id')::uuid, on_phone = (d ->> 'phone')::boolean, clock_off_seconds = v_off, location_checked = coalesce(d -> 'mock' = 'false'::jsonb, false)
   where id = v_row.id;
  if v_done ->> 'face' = 'not_matched' then
    select id into v_check from attendance.face_checks where punch_id = v_row.id limit 1;
    perform attendance.raise_alert(a, 'face_not_matched', 'critical', v_kind, '{}', p_latitude, p_longitude, p_accuracy, v_row.id, v_check);
  end if;

  -- Further than anyone can travel since the last check-in or check-out on a phone.
  select * into v_before from attendance.punches p where p.user_profile_id = a.id and p.id <> v_row.id and p.source = 'device' and p.latitude is not null and p.at < v_row.at order by p.at desc limit 1;
  if v_before.id is not null then
    v_metres := attendance.distance_m(v_before.latitude, v_before.longitude, v_row.latitude, v_row.longitude) - coalesce(v_before.accuracy_m, 0) - coalesce(v_row.accuracy_m, 0);
    v_seconds := greatest(extract(epoch from v_row.at - v_before.at), 1);
    -- 150 km/h on the road; 900 km/h once the distance is one people fly.
    if v_metres > 5000 and v_metres / v_seconds * 3.6 > (case when v_metres > 200000 then 900 else 150 end) then
      perform attendance.raise_alert(a, 'too_far_apart', 'critical', v_kind, jsonb_build_object('metres', v_metres, 'minutes', ceil(v_seconds / 60), 'before', v_before.at), p_latitude, p_longitude, p_accuracy, v_row.id);
    end if;
  end if;

  if (d ->> 'phone')::boolean and d ->> 'id' is not null then
    select string_agg(distinct u.employee_name, ', ') into v_other from attendance.punches p join public.user_profiles u on u.id = p.user_profile_id
     where p.device_id = (d ->> 'id')::uuid and p.work_date = v_row.work_date and p.tenant_id = a.tenant_id and p.user_profile_id <> a.id;
    if v_other is not null then
      perform attendance.raise_alert(a, 'shared_phone', 'warning', v_kind, jsonb_build_object('with', v_other), p_latitude, p_longitude, p_accuracy, v_row.id);
    end if;
    -- A real phone never finds itself at the same spot to 10 cm, with the same precision, on four different days.
    select count(distinct p.work_date) into v_days from attendance.punches p where p.user_profile_id = a.id and p.source = 'device' and p.on_phone and p.work_date between v_row.work_date - 30 and v_row.work_date - 1
      and p.latitude = v_row.latitude and p.longitude = v_row.longitude and p.accuracy_m is not distinct from v_row.accuracy_m;
    if v_days >= 3 then
      perform attendance.raise_alert(a, 'same_position', 'warning', v_kind, jsonb_build_object('days', v_days + 1), p_latitude, p_longitude, p_accuracy, v_row.id);
    end if;
  end if;
  return v_done;
end $$;

-- Selfies that did not match and nobody has looked at yet move from Team to the alerts.
insert into attendance.alerts (tenant_id, user_profile_id, kind, severity, punch_kind, at, punch_id, face_check_id)
select tenant_id, user_profile_id, case result when 'refused' then 'face_refused' else 'face_not_matched' end, 'critical', kind, at, punch_id, id
  from attendance.face_checks where result in ('not_matched', 'refused') and reviewed_at is null and at > now() - interval '30 days';

-- May the actor audit this person? With attendance.audit, inside their stores.
create function attendance.audits(p_actor public.user_profiles, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.has_permission('attendance.audit') and exists (select 1 from public.user_profiles u where u.id = p_user and u.tenant_id = p_actor.tenant_id
    and (public.org_my_branch_filter() is null or u.branch_id = any (public.org_my_branch_filter())))
$$;

create function public.attendance_alerts(p_open boolean default true, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.audit'); f uuid[] := public.org_my_branch_filter();
begin
  perform public.assert_feature_enabled('attendance.audit');
  return jsonb_build_object(
    'open', (select count(*) from attendance.alerts x join public.user_profiles u on u.id = x.user_profile_id where x.tenant_id = a.tenant_id and x.checked_at is null and x.user_profile_id <> a.id and (f is null or u.branch_id = any (f))),
    'alerts', coalesce((select jsonb_agg(t.row order by t.critical desc, t.at desc) from (
      select x.at, p_open and x.severity = 'critical' as critical, jsonb_build_object('id', x.id, 'user_id', u.id, 'name', u.employee_name, 'branch', b.name, 'kind', x.kind, 'severity', x.severity, 'punch', x.punch_kind,
          'at', x.at, 'tries', x.tries, 'details', x.details, 'latitude', x.latitude, 'longitude', x.longitude, 'accuracy', x.accuracy_m, 'check', x.face_check_id,
          'accepted', x.punch_id is not null, 'mine', x.user_profile_id = a.id, 'checked_at', x.checked_at, 'checked_by', c.employee_name, 'note', x.checked_note) as row
        from attendance.alerts x join public.user_profiles u on u.id = x.user_profile_id left join public.branches b on b.id = u.branch_id left join public.user_profiles c on c.id = x.checked_by
       where x.tenant_id = a.tenant_id and (not p_open or x.checked_at is null) and (f is null or u.branch_id = any (f))
       order by 2 desc, x.at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) t), '[]'::jsonb));
end $$;

create function public.attendance_alert_check(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.audit'); x attendance.alerts;
begin
  perform public.assert_feature_enabled('attendance.audit');
  select * into x from attendance.alerts where id = p_id and tenant_id = a.tenant_id for update;
  if x.id is null or not attendance.audits(a, x.user_profile_id) then raise exception 'This is not available to you' using errcode = '42501'; end if;
  if x.user_profile_id = a.id then raise exception 'Someone else must check your own alert' using errcode = '42501'; end if;
  if x.checked_at is not null then return; end if;
  if char_length(btrim(coalesce(p_note, ''))) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  update attendance.alerts set checked_at = now(), checked_by = a.id, checked_note = nullif(btrim(p_note), '') where id = p_id;
  if x.face_check_id is not null then update attendance.face_checks set reviewed_at = now(), reviewed_by = a.id where id = x.face_check_id and reviewed_at is null; end if;
  perform attendance.audit(a, 'attendance_alert_checked', x.user_profile_id, null, jsonb_build_object('alert', x.kind, 'at', x.at, 'note', nullif(btrim(p_note), '')));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Where each check-in and check-out was made
-- ---------------------------------------------------------------------------------------------------------------
-- One person's (p_user), or with attendance.audit everyone's for up to a week. Times a correction replaced stay listed for reviewers.
create function public.attendance_punches(p_from date, p_to date, p_user uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); f uuid[];
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > (case when p_user is null then 6 else 62 end) then raise exception 'Choose fewer days' using errcode = '22023'; end if;
  if p_user is null then
    a := attendance.require('attendance.audit'); perform public.assert_feature_enabled('attendance.audit'); f := public.org_my_branch_filter();
  elsif not (attendance.can_see(a, p_user) or attendance.audits(a, p_user)) then raise exception 'This person''s attendance is not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'user_id', u.id, 'name', u.employee_name, 'branch', b.name, 'day', p.work_date, 'kind', p.kind, 'at', p.at, 'source', p.source, 'place', p.place,
      'location', case when l.id is not null then jsonb_build_object('name', l.name, 'latitude', l.latitude, 'longitude', l.longitude, 'radius_m', l.radius_m) end,
      'latitude', p.latitude, 'longitude', p.longitude, 'accuracy', p.accuracy_m, 'distance', p.distance_m, 'note', p.note, 'replaced', p.superseded_at is not null) order by p.at desc)
    from attendance.punches p join public.user_profiles u on u.id = p.user_profile_id left join public.branches b on b.id = u.branch_id left join attendance.locations l on l.id = p.location_id
   where p.tenant_id = a.tenant_id and p.work_date between p_from and p_to and (p_user is null or p.user_profile_id = p_user) and (f is null or u.branch_id = any (f))
     and (p.superseded_at is null or p.user_profile_id <> a.id)), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Change history
-- ---------------------------------------------------------------------------------------------------------------
-- Everything recorded under Attendance and Availability (leave, working status): who, when, whom, before and after.
create function public.attendance_history(p_from date, p_to date, p_user uuid default null, p_actor uuid default null, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.audit'); f uuid[] := public.org_my_branch_filter(); v_pay boolean := public.has_permission('attendance.payroll');
  v_hidden text[] := array['tenant_id', 'samples', 'photo', 'agreed_at']; c_page constant integer := 50;
begin
  perform public.assert_feature_enabled('attendance.audit');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose up to a year' using errcode = '22023'; end if;
  if not v_pay then v_hidden := v_hidden || array['pay_rate', 'pay_basis', 'slip', 'gross', 'net']; end if;
  return (with rows as (
    select l.id, l.created_at, l.action, l.module, l.actor_user_id, l.old_value, l.new_value, who.id as person_id, who.employee_name as person
      from public.audit_logs l
      -- The person the change is about: named in the record, or the record is the person.
      left join lateral (select u.id, u.employee_name, u.branch_id from public.user_profiles u where u.tenant_id = l.tenant_id and u.id::text = coalesce(l.new_value ->> 'user_profile_id', l.old_value ->> 'user_profile_id',
        l.new_value ->> 'applicant_id', l.old_value ->> 'applicant_id', l.record_id::text)) who on true
     where l.tenant_id = a.tenant_id and l.module in ('attendance', 'availability')
       -- A person's own check-in also records them as present; that is no change by anyone.
       and not (l.actor_user_id is null and l.action = 'availability_recorded' and coalesce(l.new_value ->> 'status', '') = 'present')
       and l.created_at >= p_from::timestamp at time zone 'Asia/Kolkata' and l.created_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and (p_user is null or who.id = p_user) and (p_actor is null or l.actor_user_id = p_actor)
       and (f is null or who.id is null or who.branch_id = any (f))
     order by l.created_at desc, l.id limit c_page + 1 offset greatest(coalesce(p_offset, 0), 0)
  ), page as (select * from rows order by created_at desc, id limit c_page)
  select jsonb_build_object('more', (select count(*) > c_page from rows), 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'at', p.created_at, 'action', p.action, 'module', p.module,
      'actor_id', p.actor_user_id, 'actor', (select employee_name from public.user_profiles where id = p.actor_user_id), 'person_id', p.person_id, 'person', p.person,
      -- An approved correction: the times it replaced, which only the check-ins themselves still hold.
      'old', case when p.action = 'attendance_request_approved' then (p.old_value - v_hidden) || (select jsonb_build_object('check_in_at', min(x.at) filter (where x.kind = 'in'), 'check_out_at', max(x.at) filter (where x.kind = 'out'))
          from attendance.punches x where x.user_profile_id::text = p.new_value ->> 'user_profile_id' and x.work_date::text = p.new_value ->> 'work_date' and x.superseded_at = (p.new_value ->> 'reviewed_at')::timestamptz)
        when jsonb_typeof(p.old_value) = 'object' then p.old_value - v_hidden end, 'new', case when jsonb_typeof(p.new_value) = 'object' then p.new_value - v_hidden end)
      order by p.created_at desc, p.id) from page p), '[]'::jsonb)));
end $$;

-- An Admin can read audit_logs directly; attendance and leave history needs attendance.audit there too.
create policy audit_logs_attendance_history on public.audit_logs as restrictive for select to authenticated
  using (module not in ('attendance', 'availability') or (select public.has_permission('attendance.audit')));

-- ---------------------------------------------------------------------------------------------------------------
-- Faces: approval only where one is waiting; the registered photo is for reviewers
-- ---------------------------------------------------------------------------------------------------------------
do $$ declare d text; n text; begin
  d := pg_get_functiondef('public.attendance_face_state()'::regprocedure);
  n := regexp_replace(d, E'\\s*\\+ \\(select count\\(\\*\\) from attendance\\.face_checks c.*?attendance\\.reviews_face\\(a, c\\.user_profile_id\\)\\)', '');
  if n = d or position('face_checks' in n) > 0 then raise exception '0620: attendance_face_state has changed'; end if;
  execute n;

  d := pg_get_functiondef('public.attendance_face_review(uuid)'::regprocedure);
  n := replace(d, 'case when p_user is null then c.result in (''not_matched'', ''refused'') and c.reviewed_at is null else c.user_profile_id = p_user end', 'c.user_profile_id = p_user');
  if n = d then raise exception '0620: attendance_face_review has changed'; end if;
  execute n;

  d := pg_get_functiondef('public.attendance_face_photo(uuid,uuid)'::regprocedure);
  n := replace(d, '(v_user = a.id or attendance.reviews_face(a, v_user))', '(attendance.reviews_face(a, v_user) or attendance.audits(a, v_user))');
  if n = d then raise exception '0620: attendance_face_photo has changed'; end if;
  execute n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Nothing else before the check-in
-- ---------------------------------------------------------------------------------------------------------------
-- True for someone who must check in today, can, and has not. Never on a week off, holiday, approved leave or tour, and
-- never for someone with nowhere to check in, so no one is shut out by a missing setting.
create function attendance.check_in_first(p_user uuid) returns boolean language plpgsql stable security definer set search_path = public as $$
declare pp attendance.people; v_day date;
begin
  select * into pp from attendance.people where user_profile_id = p_user;
  if pp.user_profile_id is null or not pp.must_check_in then return false; end if;
  v_day := attendance.today();
  if exists (select 1 from attendance.punches where user_profile_id = p_user and work_date = v_day and kind = 'in' and superseded_at is null) then return false; end if;
  if not coalesce((select is_on from attendance.check_in_lock where tenant_id = pp.tenant_id), true) then return false; end if;
  if pp.since > v_day or (attendance.settings_for(pp.tenant_id)).started_on > v_day then return false; end if;
  -- Still in from a night shift; shorter than the 20 hours a check-out may wait, so a forgotten check-out does not open the next morning.
  if exists (select 1 from (select kind, at from attendance.punches where user_profile_id = p_user and superseded_at is null order by at desc limit 1) l where l.kind = 'in' and l.at > now() - interval '14 hours') then return false; end if;
  if attendance.is_week_off(p_user, v_day) or attendance.holiday_name(p_user, v_day) is not null then return false; end if;
  if exists (select 1 from public.leave_requests where applicant_id = p_user and status = 'approved' and v_day between leave_start and leave_end) then return false; end if;
  if exists (select 1 from attendance.requests where user_profile_id = p_user and kind = 'on_duty' and status = 'approved' and v_day between work_date and to_date) then return false; end if;
  if pp.check_mode <> 'anywhere' and not pp.allow_outside and not exists (select 1 from attendance.allowed_locations(p_user)) then return false; end if;
  return public.module_enabled('attendance') and public.permission_effective_for(p_user, 'attendance.view') and public.permission_effective_for(p_user, 'attendance.check_in');
end $$;

-- Open before the check-in: Attendance with Leave, Training Videos, and what the app's own frame reads.
create function attendance.open_before_check_in(p_page text) returns boolean language sql immutable as $$
  select p_page in ('attendance', 'availability', 'training', 'settings', 'notifications')
$$;

do $$ declare d text; n text; begin
  d := pg_get_functiondef('public.module_accessible(text,boolean)'::regprocedure);
  n := replace(d, '  if p_require_permission then', E'  if not attendance.open_before_check_in(p_page) and attendance.check_in_first(v_profile_id) then return false; end if;\n  if p_require_permission then');
  if n = d then raise exception '0620: module_accessible has changed'; end if;
  execute n;
  d := pg_get_functiondef('public.assert_module_enabled(text)'::regprocedure);
  n := replace(d, '    raise exception ''This section is currently unavailable''', E'    if not attendance.open_before_check_in(p_page) and attendance.check_in_first((select id from user_profiles where auth_user_id = auth.uid() limit 1)) then\n      raise exception ''Check in first. JewelOS opens after your check-in in Attendance.'' using errcode = ''42501'';\n    end if;\n    raise exception ''This section is currently unavailable''');
  if n = d then raise exception '0620: assert_module_enabled has changed'; end if;
  execute n;
end $$;

-- For the app: is the person waiting to check in, and is the rule on.
create function public.attendance_gate() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles;
begin
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() then return jsonb_build_object('waiting', false, 'on', false, 'day', attendance.today()); end if;
  return jsonb_build_object('waiting', attendance.check_in_first(a.id), 'on', coalesce((select is_on from attendance.check_in_lock where tenant_id = a.tenant_id), true), 'day', attendance.today());
end $$;

create function public.attendance_lock_save(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old boolean;
begin
  perform public.assert_feature_enabled('attendance.setup');
  if p_on is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  v_old := coalesce((select is_on from attendance.check_in_lock where tenant_id = a.tenant_id), true);
  insert into attendance.check_in_lock (tenant_id, is_on, updated_by) values (a.tenant_id, p_on, a.id)
  on conflict (tenant_id) do update set is_on = excluded.is_on, updated_at = now(), updated_by = a.id;
  perform attendance.audit(a, 'attendance_lock_changed', null, jsonb_build_object('check_in_first', v_old), jsonb_build_object('check_in_first', p_on));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Profile photos
-- ---------------------------------------------------------------------------------------------------------------
create function public.save_profile_photo(p_photo text) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles; v_had boolean;
begin
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  v_had := exists (select 1 from public.profile_photos where user_profile_id = a.id);
  if p_photo is null then delete from public.profile_photos where user_profile_id = a.id;
  else
    insert into public.profile_photos (user_profile_id, tenant_id, photo) values (a.id, a.tenant_id, attendance.face_photo(p_photo))
    on conflict (user_profile_id) do update set photo = excluded.photo, updated_at = now();
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'profile_photo_changed', 'users', a.id, jsonb_build_object('photo', v_had), jsonb_build_object('photo', p_photo is not null));
end $$;

-- Photos of people in the same company, by person, as base64; people without one are left out.
create function public.profile_photos(p_users uuid[]) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles;
begin
  select * into a from public.current_profile();
  if a.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  if coalesce(cardinality(p_users), 0) > 200 then raise exception 'Ask for fewer people' using errcode = '22023'; end if;
  return coalesce((select jsonb_object_agg(p.user_profile_id, translate(encode(p.photo, 'base64'), E'\n', '')) from public.profile_photos p where p.tenant_id = a.tenant_id and p.user_profile_id = any (p_users)), '{}'::jsonb);
end $$;

do $$ declare f text; begin
  foreach f in array array['public.attendance_punch(text,numeric,numeric,numeric,text,jsonb,jsonb)', 'public.attendance_alerts(boolean,integer)', 'public.attendance_alert_check(uuid,text)',
      'public.attendance_punches(date,date,uuid)', 'public.attendance_history(date,date,uuid,uuid,integer)', 'public.attendance_gate()', 'public.attendance_lock_save(boolean)',
      'public.save_profile_photo(text)', 'public.profile_photos(uuid[])'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'attendance'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
