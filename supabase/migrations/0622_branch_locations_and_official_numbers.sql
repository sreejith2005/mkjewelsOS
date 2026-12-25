-- 0622: Check-in places follow the branch in Users; Users shows every contact detail and keeps shared office numbers
-- (owner 2026-12-25).
--
--  * The five stores get their Google Maps position with a radius of 100 m. Everyone checks in at the locations of the
--    branch set in Users, so nobody is set up by hand; a person's own settings under Setup > People still win.
--  * People without own settings have to check in while Check in first is on, from the day it was switched on. Off, as
--    during the demo, nobody is counted as absent for it.
--  * Official and personal email can be changed in Users. New: official numbers that belong to a person (a second phone),
--    a department, a designation or a team, with who uses each one now and who had it before.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0622: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Store locations (Google Maps, read 2026-12-25)
-- ---------------------------------------------------------------------------------------------------------------
alter table attendance.settings alter column default_radius_m set default 100;
update attendance.settings set default_radius_m = 100 where default_radius_m = 150;

do $$
declare r record; l attendance.locations; v_new attendance.locations; n integer;
begin
  for r in
    select b.id as branch_id, b.tenant_id, s.* from (values
        ('BANDRA', 'Bandra', 19.059244, 72.832977),
        ('ANDHERI', 'Andheri', 19.138764, 72.831331),
        ('ZAVERI BAZAR', 'Zaveri Bazar', 18.951525, 72.830706),
        ('CG ROAD AHMEDABAD', 'CG Road Ahmedabad', 23.034049, 72.560143),
        ('SINDHU BHAVAN AHMEDABAD', 'Sindhu Bhavan Ahmedabad', 23.039874, 72.507641)) as s(store, label, latitude, longitude)
      join public.branches b on upper(btrim(b.name)) = s.store and b.is_active
  loop
    select count(*) into n from attendance.locations where branch_id = r.branch_id and is_active;
    if n = 0 then
      insert into attendance.locations (tenant_id, branch_id, name, latitude, longitude, radius_m)
      values (r.tenant_id, r.branch_id, r.label, r.latitude, r.longitude, 100) returning * into v_new;
      insert into public.audit_logs (tenant_id, action, module, record_id, new_value)
      values (r.tenant_id, 'attendance_location_created', 'attendance', v_new.id, to_jsonb(v_new));
    else
      -- The store's own place: the only one, or the one named after the store. Any other place of the store stays as it is.
      select * into l from attendance.locations where branch_id = r.branch_id and is_active and (n = 1 or upper(btrim(name)) = r.store) order by created_at limit 1;
      if l.id is not null then
        update attendance.locations set latitude = r.latitude, longitude = r.longitude, radius_m = 100, updated_at = now() where id = l.id returning * into v_new;
        insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
        values (r.tenant_id, 'attendance_location_updated', 'attendance', l.id, to_jsonb(l), to_jsonb(v_new));
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Nobody has to be set up to check in
-- ---------------------------------------------------------------------------------------------------------------
alter table attendance.check_in_lock add column on_since date;
update attendance.check_in_lock set on_since = (updated_at at time zone 'Asia/Kolkata')::date where is_on;

-- Is this person expected to check in on this day? Their own setting; without one, while Check in first is on and there is
-- a place for them to check in.
create function attendance.expected(p_user uuid, p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(pp.must_check_in, l.is_on and l.on_since <= p_day and u.user_role <> 'super_admin'
        and exists (select 1 from attendance.allowed_locations(u.id)), false)
      from public.user_profiles u left join attendance.people pp on pp.user_profile_id = u.id left join attendance.check_in_lock l on l.tenant_id = u.tenant_id
     where u.id = p_user), false) and not attendance.skips_check_in(p_user, p_day)
$$;
revoke all on function attendance.expected(uuid, date) from public, anon, authenticated;

select pg_temp.swap('attendance.day_rows(uuid,uuid[],date,date)', 'coalesce(pp.must_check_in, false) and not attendance.skips_check_in(u.id, d::date) as tracked', 'attendance.expected(u.id, d::date) as tracked');
select pg_temp.swap('public.attendance_presence(date)', 'coalesce(pp.must_check_in, false) and not attendance.skips_check_in(r.user_profile_id, v_day)', 'attendance.expected(r.user_profile_id, v_day)');
select pg_temp.swap('attendance.mark_no_shows(timestamptz)',
  'select u.id from attendance.people pp join public.user_profiles u on u.id = pp.user_profile_id',
  'select u.id from public.user_profiles u left join attendance.people pp on pp.user_profile_id = u.id');
select pg_temp.swap('attendance.mark_no_shows(timestamptz)', 'where pp.tenant_id = s.tenant_id and pp.must_check_in and not attendance.skips_check_in(u.id, v_day) and', 'where u.tenant_id = s.tenant_id and u.removed_at is null and');
select pg_temp.swap('attendance.mark_no_shows(timestamptz)', 'greatest(s.started_on, pp.since)', 'greatest(s.started_on, coalesce(pp.since, s.started_on)) and attendance.expected(u.id, v_day)');
select pg_temp.swap('public.attendance_lock_save(boolean)', 'insert into attendance.check_in_lock (tenant_id, is_on, updated_by) values (a.tenant_id, p_on, a.id)',
  'insert into attendance.check_in_lock as l (tenant_id, is_on, on_since, updated_by) values (a.tenant_id, p_on, case when p_on then attendance.today() end, a.id)');
select pg_temp.swap('public.attendance_lock_save(boolean)', 'set is_on = excluded.is_on,', 'set is_on = excluded.is_on, on_since = case when l.is_on and excluded.is_on then l.on_since else excluded.on_since end,');

-- People: where each one checks in by now, and whether they have to today.
select pg_temp.swap('public.attendance_people(uuid)', $o$'department_id', u.department_id,$o$,
  $n$'places', coalesce((select jsonb_agg(x.name order by x.name) from attendance.allowed_locations(u.id) x), '[]'::jsonb),
      'skipped', attendance.skips_check_in(u.id, attendance.today()), 'expected', attendance.expected(u.id, attendance.today()),
      'department_id', u.department_id,$n$);
-- Locations: everyone who can check in there, also through their branch.
select pg_temp.swap('public.attendance_setup()', $o$(select count(*) from attendance.person_locations pl where pl.location_id = l.id)$o$,
  $n$(select count(*) from public.user_profiles u left join attendance.people pp on pp.user_profile_id = u.id
        where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
          and (exists (select 1 from attendance.person_locations pl where pl.user_profile_id = u.id and pl.location_id = l.id)
            or l.branch_id = any (coalesce(pp.branch_ids, '{}'))
            or (l.branch_id = u.branch_id and coalesce(cardinality(pp.branch_ids), 0) = 0 and not exists (select 1 from attendance.person_locations pl where pl.user_profile_id = u.id))))$n$);

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Contact details in Users
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.swap('public.update_user_profile_with_audit(uuid,jsonb)', $o$'account_status','reports_to_user_id']<>$o$, $n$'account_status','reports_to_user_id','official_email','personal_email']<>$n$);
select pg_temp.swap('public.update_user_profile_with_audit(uuid,jsonb)', $o$  perform public.assert_org_user_write(v_actor.id,v_old.id$o$,
$n$  if p_changes?'official_mobile' and nullif(btrim(p_changes->>'official_mobile'),'') is not null and btrim(p_changes->>'official_mobile') is distinct from v_old.official_mobile
    and btrim(p_changes->>'official_mobile')!~E'^\\+?[0-9][0-9 ()-]{7,19}$' then raise exception 'Official mobile format is invalid' using errcode='22023'; end if;
  if exists(select 1 from unnest(array['official_email','personal_email']) k where nullif(btrim(p_changes->>k),'') is not null
    and btrim(p_changes->>k) !~* '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then raise exception 'Enter a valid email address or leave it empty' using errcode='22023'; end if;
  perform public.assert_org_user_write(v_actor.id,v_old.id$n$);
select pg_temp.swap('public.update_user_profile_with_audit(uuid,jsonb)', $o$    week_off=case when p_changes?'week_off'$o$,
$n$    official_email=case when p_changes?'official_email' then nullif(lower(btrim(p_changes->>'official_email')),'') else official_email end,
    personal_email=case when p_changes?'personal_email' then nullif(lower(btrim(p_changes->>'personal_email')),'') else personal_email end,
    week_off=case when p_changes?'week_off'$n$);

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Official numbers beyond the one in a person's profile
-- ---------------------------------------------------------------------------------------------------------------
create table public.official_numbers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  phone text not null check (phone ~ '^\+?[0-9][0-9 ()-]{7,19}$'),
  phone_key text generated always as (right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)) stored,
  belongs_to text not null check (belongs_to in ('person', 'department', 'designation', 'team')),
  user_profile_id uuid references public.user_profiles (id),
  department_id uuid references public.departments (id),
  designation_id uuid references public.dropdown_masters (id),
  label text check (char_length(label) <= 80),
  moves boolean not null default false,
  note text check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  removed_at timestamptz,
  check ((belongs_to = 'person') = (user_profile_id is not null)),
  check ((belongs_to = 'department') = (department_id is not null)),
  check ((belongs_to = 'designation') = (designation_id is not null)),
  check (belongs_to <> 'team' or char_length(btrim(coalesce(label, ''))) >= 2)
);
comment on column public.official_numbers.moves is 'The phone goes from person to person; official_number_users keeps who had it when.';
create unique index official_numbers_phone_idx on public.official_numbers (tenant_id, phone_key) where removed_at is null;
create index official_numbers_user_idx on public.official_numbers (user_profile_id);
create index official_numbers_department_idx on public.official_numbers (department_id);
create index official_numbers_designation_idx on public.official_numbers (designation_id);

create table public.official_number_users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  number_id uuid not null references public.official_numbers (id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles (id) on delete cascade,
  from_at timestamptz not null default now(),
  to_at timestamptz,
  created_by uuid references public.user_profiles (id)
);
create unique index official_number_users_now_idx on public.official_number_users (number_id, user_profile_id) where to_at is null;
create index official_number_users_number_idx on public.official_number_users (number_id, from_at desc);
create index official_number_users_user_idx on public.official_number_users (user_profile_id);
alter table public.official_numbers enable row level security;
alter table public.official_number_users enable row level security;
revoke all on public.official_numbers, public.official_number_users from public, anon, authenticated;

-- A phone stays with the company when its person leaves.
create function public.official_numbers_leaver() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.account_status = 'left' and old.account_status is distinct from 'left') or (new.removed_at is not null and old.removed_at is null) then
    update official_number_users set to_at = now() where user_profile_id = new.id and to_at is null;
    update official_numbers set belongs_to = 'team', user_profile_id = null, label = 'Not assigned', updated_at = now() where user_profile_id = new.id and removed_at is null;
  end if;
  return null;
end $$;
revoke all on function public.official_numbers_leaver() from public, anon, authenticated;
create trigger official_numbers_leaver after update of account_status, removed_at on public.user_profiles for each row execute function public.official_numbers_leaver();

-- May this person change a number that belongs there? Company scope: any. Others: people and departments of their own stores.
create function public.official_number_editable(a user_profiles, p_user uuid, p_department uuid) returns boolean language sql stable security definer set search_path = public as $$
  select (permission_effective_for(a.id, 'users.manage') or permission_effective_for(a.id, 'users.manage_scoped')) and (org_my_branch_filter() is null
    or exists (select 1 from user_profiles u where u.id = p_user and u.tenant_id = a.tenant_id and u.branch_id = any (org_scope_branch_ids(a.id, true)))
    or exists (select 1 from departments d where d.id = p_department and d.tenant_id = a.tenant_id and d.branch_id = any (org_scope_branch_ids(a.id, true))))
$$;
revoke all on function public.official_number_editable(user_profiles, uuid, uuid) from public, anon, authenticated;

create function public.official_numbers_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := current_profile(); f uuid[] := org_my_branch_filter();
begin
  perform assert_module_enabled('users'); perform assert_feature_enabled('users.numbers');
  if a.id is null or not current_profile_is_active() or not has_permission('users.view') then raise exception 'Official numbers are not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'phone', n.phone, 'belongs_to', n.belongs_to, 'user_id', n.user_profile_id, 'department_id', n.department_id,
      'designation_id', n.designation_id, 'label', n.label, 'moves', n.moves, 'note', n.note, 'name', coalesce(p.employee_name, d.name, m.label, n.label), 'branch', b.name,
      'can_edit', official_number_editable(a, n.user_profile_id, n.department_id),
      'users', coalesce((select jsonb_agg(jsonb_build_object('id', x.user_profile_id, 'name', y.employee_name, 'since', x.from_at) order by y.employee_name)
        from official_number_users x join user_profiles y on y.id = x.user_profile_id where x.number_id = n.id and x.to_at is null), '[]'::jsonb),
      'before', coalesce((select jsonb_agg(jsonb_build_object('name', z.employee_name, 'from', z.from_at, 'to', z.to_at) order by z.to_at desc)
        from (select y.employee_name, x.from_at, x.to_at from official_number_users x join user_profiles y on y.id = x.user_profile_id
               where x.number_id = n.id and x.to_at is not null order by x.to_at desc limit 10) z), '[]'::jsonb))
      order by coalesce(p.employee_name, d.name, m.label, n.label), n.phone)
    from official_numbers n left join user_profiles p on p.id = n.user_profile_id left join departments d on d.id = n.department_id
      left join dropdown_masters m on m.id = n.designation_id left join branches b on b.id = coalesce(p.branch_id, d.branch_id)
   where n.tenant_id = a.tenant_id and n.removed_at is null and (f is null or coalesce(p.branch_id, d.branch_id) is null or coalesce(p.branch_id, d.branch_id) = any (f)
     or exists (select 1 from official_number_users x join user_profiles y on y.id = x.user_profile_id where x.number_id = n.id and x.to_at is null and y.branch_id = any (f)))), '[]'::jsonb);
end $$;

create function public.official_number_save(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a user_profiles := current_profile(); v_old official_numbers; v_new official_numbers; v_before uuid[]; v_users uuid[]; v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_kind text := p ->> 'belongs_to'; v_user uuid; v_department uuid; v_designation uuid; v_phone text := btrim(coalesce(p ->> 'phone', ''));
begin
  perform assert_module_enabled('users'); perform assert_feature_enabled('users.numbers');
  if a.id is null or not current_profile_is_active() or not (has_permission('users.manage') or has_permission('users.manage_scoped')) then raise exception 'You cannot change official numbers' using errcode = '42501'; end if;
  perform assert_json_keys(p, array['id', 'phone', 'belongs_to', 'user_id', 'department_id', 'designation_id', 'label', 'moves', 'note', 'users'], 'number');
  if v_phone !~ '^\+?[0-9][0-9 ()-]{7,19}$' then raise exception 'Enter a valid phone number' using errcode = '22023'; end if;
  if v_kind is null or v_kind not in ('person', 'department', 'designation', 'team') then raise exception 'Choose who the number belongs to' using errcode = '22023'; end if;
  if v_kind = 'person' then v_user := nullif(p ->> 'user_id', '')::uuid; elsif v_kind = 'department' then v_department := nullif(p ->> 'department_id', '')::uuid;
  elsif v_kind = 'designation' then v_designation := nullif(p ->> 'designation_id', '')::uuid; end if;
  if v_kind = 'person' and not exists (select 1 from user_profiles where id = v_user and tenant_id = a.tenant_id and account_status <> 'left' and removed_at is null)
    or v_kind = 'department' and not exists (select 1 from departments where id = v_department and tenant_id = a.tenant_id)
    or v_kind = 'designation' and not exists (select 1 from dropdown_masters where id = v_designation and master_type = 'designation' and (tenant_id = a.tenant_id or tenant_id is null))
    or v_kind = 'team' and char_length(btrim(coalesce(p ->> 'label', ''))) < 2 then
    raise exception 'Choose who the number belongs to' using errcode = '22023';
  end if;
  if not official_number_editable(a, v_user, v_department) then raise exception 'This is outside your franchise or store scope' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from official_numbers where id = v_id and tenant_id = a.tenant_id and removed_at is null for update;
    if v_old.id is null then raise exception 'This number was removed' using errcode = 'P0002'; end if;
    if not official_number_editable(a, v_old.user_profile_id, v_old.department_id) then raise exception 'This is outside your franchise or store scope' using errcode = '42501'; end if;
  end if;
  if exists (select 1 from official_numbers n where n.tenant_id = a.tenant_id and n.removed_at is null and n.id is distinct from v_id and n.phone_key = right(regexp_replace(v_phone, '[^0-9]', '', 'g'), 10)) then
    raise exception 'This number is already in the list' using errcode = '23505';
  end if;
  if v_user is not null and exists (select 1 from user_profiles u where u.id = v_user and right(regexp_replace(u.official_mobile, '[^0-9]', '', 'g'), 10) = right(regexp_replace(v_phone, '[^0-9]', '', 'g'), 10)) then
    raise exception 'This is already their official mobile' using errcode = '23505';
  end if;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_users from jsonb_array_elements_text(coalesce(p -> 'users', '[]'::jsonb)) x;
  select coalesce(array_agg(user_profile_id), '{}') into v_before from official_number_users where number_id = v_id and to_at is null;
  if exists (select 1 from unnest(v_users) x where not x = any (v_before) and not exists (select 1 from user_profiles u where u.id = x and u.tenant_id = a.tenant_id and u.account_status <> 'left' and u.removed_at is null
      and (org_my_branch_filter() is null or u.branch_id = any (org_my_branch_filter())))) then
    raise exception 'Choose active people of your stores' using errcode = '42501';
  end if;
  if v_id is null then
    insert into official_numbers (tenant_id, phone, belongs_to, user_profile_id, department_id, designation_id, label, moves, note, created_by, updated_by)
    values (a.tenant_id, v_phone, v_kind, v_user, v_department, v_designation, nullif(btrim(p ->> 'label'), ''), coalesce((p ->> 'moves')::boolean, false), nullif(btrim(p ->> 'note'), ''), a.id, a.id) returning * into v_new;
  else
    update official_numbers set phone = v_phone, belongs_to = v_kind, user_profile_id = v_user, department_id = v_department, designation_id = v_designation, label = nullif(btrim(p ->> 'label'), ''),
      moves = coalesce((p ->> 'moves')::boolean, false), note = nullif(btrim(p ->> 'note'), ''), updated_at = now(), updated_by = a.id where id = v_id returning * into v_new;
  end if;
  update official_number_users set to_at = now() where number_id = v_new.id and to_at is null and not user_profile_id = any (v_users);
  insert into official_number_users (tenant_id, number_id, user_profile_id, created_by) select a.tenant_id, v_new.id, x, a.id from unnest(v_users) x where not x = any (v_before);
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, case when v_id is null then 'official_number_added' else 'official_number_changed' end, 'user_management', v_new.id,
    case when v_id is not null then to_jsonb(v_old) || jsonb_build_object('users', to_jsonb(v_before)) end, to_jsonb(v_new) || jsonb_build_object('users', to_jsonb(v_users)));
  return v_new.id;
end $$;

create function public.official_number_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a user_profiles := current_profile(); v_old official_numbers;
begin
  perform assert_module_enabled('users'); perform assert_feature_enabled('users.numbers');
  if a.id is null or not current_profile_is_active() or not (has_permission('users.manage') or has_permission('users.manage_scoped')) then raise exception 'You cannot change official numbers' using errcode = '42501'; end if;
  select * into v_old from official_numbers where id = p_id and tenant_id = a.tenant_id and removed_at is null for update;
  if v_old.id is null then raise exception 'This number was removed' using errcode = 'P0002'; end if;
  if not official_number_editable(a, v_old.user_profile_id, v_old.department_id) then raise exception 'This is outside your franchise or store scope' using errcode = '42501'; end if;
  update official_number_users set to_at = now() where number_id = p_id and to_at is null;
  update official_numbers set removed_at = now(), updated_at = now(), updated_by = a.id where id = p_id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value) values (a.tenant_id, a.id, 'official_number_removed', 'user_management', p_id, to_jsonb(v_old));
end $$;

do $$ declare f text; begin
  foreach f in array array['public.official_numbers_list()', 'public.official_number_save(jsonb)', 'public.official_number_remove(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Developer Mode: the new part of Users.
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
    ('users.numbers', 'users'),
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
