-- 0601: Attendance face check (owner 2026-12-23): a selfie at every check-in and check-out, compared with the face the
-- person registered.
--
-- The phone turns a face into 128 numbers (docs/ATTENDANCE.md, "Face check"); the comparison and the decision are made
-- here. Photos and numbers stay in the private schema `attendance`: no outside service sees them, and the only way to
-- read a photo is attendance_face_photo, for the person and the people who review them. Nothing changes until HR
-- switches it on in Setup > Rules:
--   off      as before;
--   record   the selfie is kept and a face that does not match is shown to the reviewer, the check-in is accepted;
--   require  a face that does not match is refused (the person can still ask for a correction).
-- A person registers their own face once, after agreeing; a reviewer approves it. Until then check-ins are accepted and
-- marked "waiting for approval". A reviewer can ask for a new registration or excuse a person from the face check.
-- Selfies are deleted after 30 days, and a registered face 30 days after the account is closed.
set search_path = public, extensions;

create table attendance.face_settings (
  tenant_id uuid primary key references public.tenants (id),
  mode text not null default 'off' check (mode in ('off', 'record', 'require')),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);

create table attendance.faces (
  user_profile_id uuid primary key references public.user_profiles (id),
  tenant_id uuid not null references public.tenants (id),
  status text not null check (status in ('pending', 'approved', 'excused')),
  samples jsonb,
  photo bytea,
  agreed_at timestamptz,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.user_profiles (id),
  check (status = 'excused' or (samples is not null and photo is not null and agreed_at is not null))
);
create index faces_tenant_idx on attendance.faces (tenant_id, status);

create table attendance.face_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid not null references public.user_profiles (id),
  punch_id uuid references attendance.punches (id),
  kind text not null check (kind in ('in', 'out')),
  at timestamptz not null default now(),
  result text not null check (result in ('matched', 'waiting', 'not_matched', 'refused')),
  distance numeric(6, 4) not null,
  photo bytea,
  reviewed_at timestamptz,
  reviewed_by uuid references public.user_profiles (id)
);
create index face_checks_person_idx on attendance.face_checks (user_profile_id, at desc);
create index face_checks_tenant_idx on attendance.face_checks (tenant_id, at desc);
create index face_checks_punch_idx on attendance.face_checks (punch_id);

alter table attendance.face_settings enable row level security;
alter table attendance.faces enable row level security;
alter table attendance.face_checks enable row level security;
revoke all on attendance.face_settings, attendance.faces, attendance.face_checks from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.face_mode(p_tenant uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select mode from attendance.face_settings where tenant_id = p_tenant), 'off')
$$;

-- Two faces are taken as the same person up to this distance (0 is identical; the engine's own limit is 0.6).
create function attendance.face_limit() returns numeric language sql immutable as $$ select 0.5 $$;

create function attendance.valid_descriptor(p jsonb) returns boolean language plpgsql immutable as $$
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 128 then return false; end if;
  if exists (select 1 from jsonb_array_elements(p) x where jsonb_typeof(x) <> 'number') then return false; end if;
  return not exists (select 1 from jsonb_array_elements_text(p) x where abs(x::numeric) > 2)
    and exists (select 1 from jsonb_array_elements_text(p) x where x::numeric <> 0);
end $$;

create function attendance.face_distance(p_a jsonb, p_b jsonb) returns numeric language sql immutable as $$
  select sqrt(sum(power(x.v::float8 - y.v::float8, 2)))::numeric
    from jsonb_array_elements_text(p_a) with ordinality x(v, i) join jsonb_array_elements_text(p_b) with ordinality y(v, i) using (i)
$$;

-- A small JPEG only.
create function attendance.face_photo(p text) returns bytea language plpgsql immutable as $$
declare v bytea;
begin
  if p is null or char_length(p) not between 1000 and 120000 then raise exception 'Take the photo again' using errcode = '22023'; end if;
  begin v := decode(p, 'base64'); exception when others then raise exception 'Take the photo again' using errcode = '22023'; end;
  if substring(v from 1 for 3) <> '\xffd8ff'::bytea then raise exception 'Take the photo again' using errcode = '22023'; end if;
  return v;
end $$;

-- May the actor look at and decide this person's faces? Never their own.
create function attendance.reviews_face(p_actor public.user_profiles, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select p_user <> p_actor.id and attendance.can_see(p_actor, p_user, 'attendance.review')
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Check in and out
-- ---------------------------------------------------------------------------------------------------------------
-- The body of 0587 moves out of reach of the app; the public function keeps its name and adds the face.
alter function public.attendance_punch(text, numeric, numeric, numeric, text) set schema attendance;
alter function attendance.attendance_punch(text, numeric, numeric, numeric, text) rename to record_punch;

create function public.attendance_punch(p_kind text, p_latitude numeric, p_longitude numeric, p_accuracy numeric, p_note text default null, p_face jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_mode text := attendance.face_mode(a.tenant_id); v_face attendance.faces; v_photo bytea;
  v_distance numeric; v_result text; v_done jsonb; v_punch uuid; v_tries integer;
begin
  select * into v_face from attendance.faces where user_profile_id = a.id;
  if v_mode = 'off' or v_face.status = 'excused' then return attendance.record_punch(p_kind, p_latitude, p_longitude, p_accuracy, p_note); end if;

  if v_face.user_profile_id is null then raise exception 'Register your face first' using errcode = '22023'; end if;
  if p_face is null then raise exception 'A selfie is needed. Refresh JewelOS and try again.' using errcode = '22023'; end if;
  perform public.assert_json_keys(p_face, array['descriptor', 'photo'], 'face');
  if not attendance.valid_descriptor(p_face -> 'descriptor') then raise exception 'Take the photo again' using errcode = '22023'; end if;
  v_photo := attendance.face_photo(p_face ->> 'photo');
  select count(*) into v_tries from attendance.face_checks where user_profile_id = a.id and result = 'refused' and at > now() - interval '1 hour';
  if v_tries >= 10 then raise exception 'Too many tries. Wait an hour, or ask for a correction under My days.' using errcode = '22023'; end if;

  select min(attendance.face_distance(p_face -> 'descriptor', s.value)) into v_distance from jsonb_array_elements(v_face.samples) s;
  v_result := case when v_distance > attendance.face_limit() then case when v_mode = 'require' then 'refused' else 'not_matched' end
    when v_face.status = 'pending' then 'waiting' else 'matched' end;

  if v_result = 'refused' then
    -- An answer, not an error, so the try stays on record.
    insert into attendance.face_checks (tenant_id, user_profile_id, kind, result, distance, photo)
    values (a.tenant_id, a.id, case when p_kind = 'out' then 'out' else 'in' end, 'refused', v_distance, v_photo);
    return jsonb_build_object('refused', true, 'tries_left', 9 - v_tries);
  end if;

  v_done := attendance.record_punch(p_kind, p_latitude, p_longitude, p_accuracy, p_note);
  select id into v_punch from attendance.punches where user_profile_id = a.id and superseded_at is null order by at desc limit 1;
  insert into attendance.face_checks (tenant_id, user_profile_id, punch_id, kind, result, distance, photo)
  values (a.tenant_id, a.id, v_punch, p_kind, v_result, v_distance, v_photo);
  return v_done || jsonb_build_object('face', v_result);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Registering and reviewing faces
-- ---------------------------------------------------------------------------------------------------------------
create function public.attendance_face_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_reviewer boolean := public.has_permission('attendance.review') or attendance.is_approver(a.id);
begin
  return jsonb_build_object('mode', attendance.face_mode(a.tenant_id),
    'mine', coalesce((select status from attendance.faces where user_profile_id = a.id), 'none'),
    'reviewer', v_reviewer,
    'to_review', case when v_reviewer then
      (select count(*) from attendance.faces f where f.tenant_id = a.tenant_id and f.status = 'pending' and attendance.reviews_face(a, f.user_profile_id))
      + (select count(*) from attendance.face_checks c where c.tenant_id = a.tenant_id and c.result in ('not_matched', 'refused') and c.reviewed_at is null
          and c.at > now() - interval '30 days' and attendance.reviews_face(a, c.user_profile_id)) else 0 end);
end $$;

create function public.attendance_face_mode_save(p_mode text) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old text := attendance.face_mode(a.tenant_id);
begin
  if p_mode is null or p_mode not in ('off', 'record', 'require') then raise exception 'Choose how the face check works' using errcode = '22023'; end if;
  insert into attendance.face_settings (tenant_id, mode, updated_by) values (a.tenant_id, p_mode, a.id)
  on conflict (tenant_id) do update set mode = excluded.mode, updated_at = now(), updated_by = a.id;
  perform attendance.audit(a, 'attendance_face_mode_changed', null, jsonb_build_object('mode', v_old), jsonb_build_object('mode', p_mode));
end $$;

-- The person registers their own face, once. Only a reviewer can clear it for a new one.
create function public.attendance_face_register(p_samples jsonb, p_photo text, p_agreed boolean) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_photo bytea;
begin
  if not public.has_permission('attendance.check_in') then raise exception 'Check-in is not turned on for your account' using errcode = '42501'; end if;
  if attendance.face_mode(a.tenant_id) = 'off' then raise exception 'The face check is not switched on' using errcode = '22023'; end if;
  if p_agreed is not true then raise exception 'Agree to the face check first' using errcode = '22023'; end if;
  if exists (select 1 from attendance.faces where user_profile_id = a.id) then raise exception 'Your face is already registered. Ask HR for a new registration.' using errcode = '22023'; end if;
  if p_samples is null or jsonb_typeof(p_samples) <> 'array' or jsonb_array_length(p_samples) not between 1 and 5
     or exists (select 1 from jsonb_array_elements(p_samples) s where not attendance.valid_descriptor(s.value))
     or exists (select 1 from jsonb_array_elements(p_samples) s where attendance.face_distance(p_samples -> 0, s.value) > attendance.face_limit()) then
    raise exception 'Take the photo again' using errcode = '22023';
  end if;
  v_photo := attendance.face_photo(p_photo);
  insert into attendance.faces (user_profile_id, tenant_id, status, samples, photo, agreed_at) values (a.id, a.tenant_id, 'pending', p_samples, v_photo, now());
  perform attendance.audit(a, 'attendance_face_registered', a.id, null, jsonb_build_object('status', 'pending', 'agreed', true));
end $$;

-- approve: accept the registered face. renew: delete it, so the person registers again. excuse: no face check.
create function public.attendance_face_decide(p_user uuid, p_action text) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_old text;
begin
  if not attendance.reviews_face(a, p_user) then raise exception 'You cannot decide this person''s face check' using errcode = '42501'; end if;
  select status into v_old from attendance.faces where user_profile_id = p_user for update;
  if p_action = 'approve' then
    if v_old is distinct from 'pending' then raise exception 'Nothing is waiting for approval' using errcode = '22023'; end if;
    update attendance.faces set status = 'approved', decided_at = now(), decided_by = a.id where user_profile_id = p_user;
    update attendance.face_checks set result = 'matched' where user_profile_id = p_user and result = 'waiting';
  elsif p_action = 'renew' then
    if v_old is null then raise exception 'No face is registered' using errcode = '22023'; end if;
    delete from attendance.faces where user_profile_id = p_user;
    insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
    values (a.tenant_id, p_user, 'attendance_request', 'Register your face again', 'Take a new photo at your next check-in.', '/attendance');
  elsif p_action = 'excuse' then
    insert into attendance.faces (user_profile_id, tenant_id, status, decided_at, decided_by) values (p_user, a.tenant_id, 'excused', now(), a.id)
    on conflict (user_profile_id) do update set status = 'excused', samples = null, photo = null, agreed_at = null, decided_at = now(), decided_by = a.id;
  else raise exception 'Choose what to do' using errcode = '22023'; end if;
  perform attendance.audit(a, 'attendance_face_' || p_action, p_user, jsonb_build_object('status', v_old), jsonb_build_object('action', p_action));
end $$;

-- Faces waiting for approval and check-ins that did not match, of the people this person reviews; or one person's.
create function public.attendance_face_review(p_user uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  if p_user is not null and not attendance.reviews_face(a, p_user) then raise exception 'This is not available to you' using errcode = '42501'; end if;
  return jsonb_build_object(
    'status', case when p_user is not null then coalesce((select status from attendance.faces where user_profile_id = p_user), 'none') end,
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.id, 'name', u.employee_name, 'branch', b.name, 'at', f.created_at) order by f.created_at)
      from attendance.faces f join public.user_profiles u on u.id = f.user_profile_id left join public.branches b on b.id = u.branch_id
      where f.tenant_id = a.tenant_id and f.status = 'pending' and (p_user is null or f.user_profile_id = p_user) and attendance.reviews_face(a, f.user_profile_id)), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(x.row order by x.at desc) from (
      select c.at, jsonb_build_object('id', c.id, 'user_id', u.id, 'name', u.employee_name, 'branch', b.name, 'at', c.at, 'kind', c.kind, 'result', c.result, 'photo', c.photo is not null,
          'reviewed', c.reviewed_at is not null) as row
        from attendance.face_checks c join public.user_profiles u on u.id = c.user_profile_id left join public.branches b on b.id = u.branch_id
       where c.tenant_id = a.tenant_id and c.at > now() - interval '30 days'
         and case when p_user is null then c.result in ('not_matched', 'refused') and c.reviewed_at is null else c.user_profile_id = p_user end
         and attendance.reviews_face(a, c.user_profile_id)
       order by c.at desc limit 40) x), '[]'::jsonb));
end $$;

create function public.attendance_face_check_seen(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); c attendance.face_checks;
begin
  select * into c from attendance.face_checks where id = p_id and tenant_id = a.tenant_id;
  if c.id is null or not attendance.reviews_face(a, c.user_profile_id) then raise exception 'This is not available to you' using errcode = '42501'; end if;
  update attendance.face_checks set reviewed_at = now(), reviewed_by = a.id where id = p_id and reviewed_at is null;
  if found then perform attendance.audit(a, 'attendance_face_check_seen', c.user_profile_id, null, jsonb_build_object('check', p_id, 'result', c.result)); end if;
end $$;

-- One photo at a time, as base64: a person's registered face (p_user) or one selfie (p_check).
create function public.attendance_face_photo(p_user uuid default null, p_check uuid default null) returns text language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); v_user uuid; v_photo bytea;
begin
  if (p_user is null) = (p_check is null) then raise exception 'Choose one photo' using errcode = '22023'; end if;
  if p_check is not null then select user_profile_id, photo into v_user, v_photo from attendance.face_checks where id = p_check and tenant_id = a.tenant_id;
  else select user_profile_id, photo into v_user, v_photo from attendance.faces where user_profile_id = p_user and tenant_id = a.tenant_id; end if;
  if v_user is null or not (v_user = a.id or attendance.reviews_face(a, v_user)) then raise exception 'This is not available to you' using errcode = '42501'; end if;
  return translate(encode(v_photo, 'base64'), E'\n', '');
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Deleting photos
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.clear_old_faces() returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  update attendance.face_checks set photo = null where photo is not null and at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  delete from attendance.faces f using public.user_profiles u
   where u.id = f.user_profile_id and (u.account_status <> 'active' or u.removed_at is not null) and u.updated_at < now() - interval '30 days';
  return v_count;
end $$;

do $$ begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'attendance-clear-faces';
    perform cron.schedule('attendance-clear-faces', '20 20 * * *', 'select attendance.clear_old_faces();');
  end if;
end $$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname = 'attendance_punch' or p.proname like 'attendance\_face\_%') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'attendance'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
