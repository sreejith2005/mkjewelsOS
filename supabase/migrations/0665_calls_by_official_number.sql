-- 0665: calls only from official numbers, checked by the SIM (owner 2026-12-30, docs/CALLING.md "By official number").
--
-- Whose calls are taken went by person: chosen by department or designation (calls.phone_history), with an official number
-- in Users. CRM people also sign in on their own phones to check in, and from there their personal calls came too: the
-- server could not tell one phone from another. Now one rule per company, chosen in Calls > Settings:
--
--   * 'designation' (as before, and what stays until somebody changes it): the permission, and an official number in Users.
--   * 'official_number': a person's calls are taken only when they were made or received on a SIM that carries one of their
--     official numbers, whatever their department. Each number has its own switch (customer.call_numbers_off).
--
-- The SIM (customer.call_sims): Android app 7 says which SIMs a phone has, under a key that means nothing outside that phone,
-- and names the SIM of every call. Where the SIM tells its own number, that decides. Most Indian SIMs do not: then the person
-- is asked once which SIM is the official one. Calls of any other SIM never leave the phone, and the server refuses them too.
--   * customer.phone_history_state(profile): the one answer to "are this person's phone calls taken", for every reader.
--   * calls_phone_daily_alert_v1: the pop-up about phones that send no calls, once a day per person, on any device.
-- The published web app and apps before 7 keep working under 'designation'.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0665: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. What is kept -----------------------------------------------------------------------------------------------------------
create table customer.call_log_rules (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  rule text not null check (rule in ('designation', 'official_number')),
  updated_at timestamptz not null default now(), updated_by uuid references public.user_profiles(id)
);
create table customer.call_numbers_off (
  tenant_id uuid not null references public.tenants(id) on delete cascade, phone text not null,
  updated_at timestamptz not null default now(), updated_by uuid references public.user_profiles(id), primary key (tenant_id, phone)
);
create table customer.call_sims (
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  sim_key text not null check (sim_key ~ '^[0-9a-f]{24}$'),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  label text not null default '' check (length(label) <= 60),
  phone text,                      -- the official number the SIM itself told, 'other' for any other number (not kept), null when it tells none
  chosen text,                     -- the person's answer: one of their official numbers, or 'none'
  chosen_at timestamptz, seen_at timestamptz not null default now(),
  primary key (user_profile_id, sim_key)
);
create table customer.call_phone_alert_days (user_profile_id uuid primary key references public.user_profiles(id) on delete cascade, shown_on date not null);
alter table customer.call_log_rules enable row level security;
alter table customer.call_numbers_off enable row level security;
alter table customer.call_sims enable row level security;
alter table customer.call_phone_alert_days enable row level security;
revoke all on customer.call_log_rules, customer.call_numbers_off, customer.call_sims, customer.call_phone_alert_days from public, anon, authenticated, service_role;
-- What the phone's SIMs came to at its last word, and calls it could not match to a SIM.
alter table customer.call_phone_sync add column office_sim text check (office_sim in ('office', 'not_chosen', 'none')), add column unmatched_calls integer not null default 0;
alter table customer.call_phone_issues drop constraint call_phone_issues_kind_check;
alter table customer.call_phone_issues add constraint call_phone_issues_kind_check check (kind in ('no_office_number', 'signed_out', 'old_app', 'not_allowed', 'silent', 'refused', 'missing', 'sim_not_chosen'));

-- 2. The rule ---------------------------------------------------------------------------------------------------------------
create function customer.call_log_rule(p_tenant uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select r.rule from customer.call_log_rules r where r.tenant_id = p_tenant), 'designation') $$;

-- The official numbers of a person whose calls are taken under 'official_number': theirs for certain, switched on, and never
-- the number that is also their personal one.
create function customer.call_office_numbers(p_user uuid) returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct o.phone order by o.phone), '{}') from public.user_profiles u cross join lateral customer.office_phones(u.id) o
   where u.id = p_user and o.sure and o.phone is distinct from customer.normalize_phone(u.personal_mobile)
     and not exists (select 1 from customer.call_numbers_off x where x.tenant_id = u.tenant_id and x.phone = o.phone) $$;

-- 'ok', 'off' (not this person's calls), or under 'designation' what is wrong with their number (office_phone_status).
create function customer.phone_history_state(p_user uuid) returns text language sql stable security definer set search_path = '' as $$
  select case when customer.call_log_rule(u.tenant_id) = 'official_number' then case when cardinality(customer.call_office_numbers(u.id)) > 0 then 'ok' else 'off' end
              when not public.permission_effective_for(u.id, 'calls.phone_history') then 'off'
              else customer.office_phone_status(u.id) end
    from public.user_profiles u where u.id = p_user $$;

create or replace function customer.phone_history_allowed(p_staff uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select customer.phone_history_state(p_staff) = 'ok' $$;
create or replace function customer.phone_history_blocked(p_tenant uuid) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u.id), '{}'::uuid[]) from public.user_profiles u where u.tenant_id = p_tenant and customer.phone_history_state(u.id) is distinct from 'ok' $$;

-- 3. The SIMs of a phone ------------------------------------------------------------------------------------------------------
-- true: an official number of this person; false: not; null: the SIM does not tell and nobody has said yet.
create function customer.call_sim_office(p_user uuid, p_key text) returns boolean language sql stable security definer set search_path = '' as $$
  select case when s.phone is not null then s.phone = any (n.phones) when s.chosen = 'none' then false when s.chosen = any (n.phones) then true end
    from customer.call_sims s cross join (select customer.call_office_numbers(p_user) as phones) n where s.user_profile_id = p_user and s.sim_key = p_key $$;

-- p_sims: up to 6 of {key, label, number?}. Answers {key: true | false | null} for exactly these.
create function customer.call_sims_seen(p_user uuid, p_sims jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_out jsonb;
begin
  if jsonb_typeof(p_sims) is distinct from 'array' or jsonb_array_length(p_sims) > 6
     or exists (select 1 from jsonb_array_elements(p_sims) x where coalesce(x ->> 'key', '') !~ '^[0-9a-f]{24}$') then raise exception 'The phone sent an unreadable SIM list' using errcode = '22023'; end if;
  insert into customer.call_sims as s (user_profile_id, sim_key, tenant_id, label, phone)
  select distinct on (x ->> 'key') u.id, x ->> 'key', u.tenant_id, left(btrim(coalesce(x ->> 'label', '')), 60), case when customer.normalize_phone(x ->> 'number') is null then null when customer.normalize_phone(x ->> 'number') in (select o.phone from customer.office_phones(u.id) o) then customer.normalize_phone(x ->> 'number') else 'other' end
    from jsonb_array_elements(p_sims) x join public.user_profiles u on u.id = p_user
  on conflict (user_profile_id, sim_key) do update set label = excluded.label, phone = coalesce(excluded.phone, s.phone), seen_at = now()
    where s.label is distinct from excluded.label or s.phone is distinct from coalesce(excluded.phone, s.phone) or s.seen_at < now() - interval '1 hour';
  select coalesce(jsonb_object_agg(x ->> 'key', customer.call_sim_office(p_user, x ->> 'key')), '{}') into v_out from jsonb_array_elements(p_sims) x;
  return v_out;
end $$;

-- Why a call the phone found by itself is not taken, or null when it is.
create function customer.phone_call_refused(p_user public.user_profiles, p_entry jsonb) returns text language sql stable security definer set search_path = '' as $$
  select case when customer.call_log_rule(p_user.tenant_id) <> 'official_number' then null
              when customer.call_sim_office(p_user.id, p_entry ->> 'sim') is true then null else 'not_office_sim' end $$;

-- 4. Every place that asked the permission and the number now asks the one rule -------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.crm_call_report__v2(jsonb)', 'public.crm_call_report_whatsapp__v2(jsonb)'] loop
    perform pg_temp.swap(f, $a$customer.call_actor(case when public.has_permission('calls.phone_history') then null else 'crm.make_calls' end)$a$,
      $b$customer.call_actor(case when customer.phone_history_state((public.current_profile()).id) <> 'off' then null else 'crm.make_calls' end)$b$);
    perform pg_temp.swap(f, $a$  v_off text := case when not public.has_permission('calls.phone_history') then 'phone_history_off'
                      when customer.office_phone_status(v_me.id) <> 'ok' then 'no_office_number' end;$a$,
      $b$  v_off text := case customer.phone_history_state(v_me.id) when 'ok' then null when 'off' then 'phone_history_off' else 'no_office_number' end;$b$);
  end loop;
end $$;
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$    elsif not v_phone_ok then$a$, $b$    elsif customer.phone_call_refused(v_me, e) is not null and v_phone_ok then
      -- 0665: not made on a SIM with one of this person's official numbers.
      v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'not_office_sim');
      continue;
    elsif not v_phone_ok then$b$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)', $a$    if not v_phone_ok then$a$, $b$    if v_phone_ok and customer.phone_call_refused(v_me, e) is not null then
      v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'not_office_sim');
      continue;
    end if;
    if not v_phone_ok then$b$);

create or replace function public.calls_phone_history_status() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); v_state text; v_rule text;
begin
  if v_me.id is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_state := customer.phone_history_state(v_me.id); v_rule := customer.call_log_rule(v_me.tenant_id);
  return case when v_rule = 'official_number' then jsonb_build_object('rule', v_rule) else '{}'::jsonb end || jsonb_build_object(
    'status', case v_state when 'ok' then 'on' when 'off' then 'off' when 'same_as_personal' then 'same_as_personal' else 'no_office_number' end,
    -- Only the last four digits of each: enough for the person to know which phone is meant.
    'office_number', case when v_state <> 'ok' then null
      when v_rule = 'official_number' then (select string_agg('••••••' || right(x, 4), ' or ') from unnest(customer.call_office_numbers(v_me.id)) x)
      else (select string_agg(distinct '••••••' || right(o.phone, 4), ' or ') from customer.office_phones(v_me.id) o where o.sure and o.phone is distinct from customer.normalize_phone(v_me.personal_mobile)) end);
end $$;

-- The phone by itself.
select pg_temp.swap('public.calls_phone_sync_v1(uuid,text,jsonb,jsonb,jsonb)', $a$v_newest timestamptz; v_phone text;$a$, $b$v_newest timestamptz; v_phone text; v_rule text; v_sims jsonb; v_sim text;$b$);
select pg_temp.swap('public.calls_phone_sync_v1(uuid,text,jsonb,jsonb,jsonb)', $a$                   when not public.has_permission('calls.phone_history') then 'phone_history_off' when customer.office_phone_status(u.id) <> 'ok' then 'no_office_number' end;
$a$, $b$                   else case customer.phone_history_state(u.id) when 'ok' then null when 'off' then 'phone_history_off' else 'no_office_number' end end;
  v_rule := customer.call_log_rule(u.tenant_id);
  if v_rule = 'official_number' and v_reason is null then
    -- An app before 7 cannot say which SIM a call was on.
    if v_app < 7 or not p_status ? 'sims' then v_reason := 'old_app';
    else
      v_sims := customer.call_sims_seen(u.id, p_status -> 'sims');
      v_sim := case when exists (select 1 from jsonb_each(v_sims) x where x.value = 'true'::jsonb) then 'office' when exists (select 1 from jsonb_each(v_sims) x where x.value = 'null'::jsonb) then 'not_chosen' else 'none' end;
      if v_sim <> 'office' then v_reason := 'no_office_sim'; end if;
    end if;
  end if;
$b$);
select pg_temp.swap('public.calls_phone_sync_v1(uuid,text,jsonb,jsonb,jsonb)', $a$  -- A problem that started or ended with this report$a$, $b$  update customer.call_phone_sync set office_sim = v_sim, unmatched_calls = case when p_status ->> 'unmatched' ~ '^[0-9]{1,6}$' then (p_status ->> 'unmatched')::integer else 0 end where device_id = d.id;
  -- A problem that started or ended with this report$b$);
select pg_temp.swap('public.calls_phone_sync_v1(uuid,text,jsonb,jsonb,jsonb)', $a$'reason', v_reason, 'results', v_results, 'need', v_need)$a$,
  $b$'reason', v_reason, 'results', v_results, 'need', v_need) || case when v_rule = 'official_number' then jsonb_build_object('rule', v_rule, 'sims', coalesce(v_sims, '{}'::jsonb)) else '{}'::jsonb end$b$);

-- What stops a phone's calls.
select pg_temp.swap('customer.call_phone_problem(uuid)', $a$v_now timestamp := now() at time zone 'Asia/Kolkata'; v_seen timestamptz;$a$, $b$v_now timestamp := now() at time zone 'Asia/Kolkata'; v_seen timestamptz; v_official boolean;$b$);
select pg_temp.swap('customer.call_phone_problem(uuid)', $a$or not public.permission_effective_for(u.id, 'calls.phone_history') or$a$, $b$or customer.phone_history_state(u.id) = 'off' or$b$);
select pg_temp.swap('customer.call_phone_problem(uuid)', $a$  v_office := customer.office_phone_status(u.id);$a$, $b$  v_official := customer.call_log_rule(u.tenant_id) = 'official_number';
  v_office := customer.phone_history_state(u.id);$b$);
-- Under 'official_number' the phone with the official SIM counts, not the person's own phone they only check in with.
select pg_temp.swap('customer.call_phone_problem(uuid)', $a$   where y.user_profile_id = u.id order by y.last_sync_at desc limit 1;$a$, $b$   where y.user_profile_id = u.id order by (v_official and y.office_sim is not distinct from 'office') desc, y.last_sync_at desc limit 1;$b$);
select pg_temp.swap('customer.call_phone_problem(uuid)', $a$  if not s.call_log or not s.logging then$a$, $b$  if v_official then
    if s.app_version < 7 then kind := 'old_app'; return; end if;
    if s.office_sim = 'not_chosen' then kind := 'sim_not_chosen'; return; end if;
    if s.office_sim is distinct from 'office' then return; end if;
  end if;
  if not s.call_log or not s.logging then$b$);
select pg_temp.swap('customer.call_phone_issue_text(text,jsonb)', $a$when 'silent' then$a$, $b$when 'sim_not_chosen' then 'the official SIM is not chosen on the phone' when 'silent' then$b$);

-- Team > Phones.
select pg_temp.swap('public.calls_team_phones()', $a$declare v_me public.user_profiles;$a$, $b$declare v_me public.user_profiles; v_official boolean;$b$);
select pg_temp.swap('public.calls_team_phones()', $a$  return (with people as ($a$, $b$  v_official := customer.call_log_rule(v_me.tenant_id) = 'official_number';
  return (with people as ($b$);
select pg_temp.swap('public.calls_team_phones()', $a$             (public.permission_effective_for(u.id, 'crm.make_calls') or public.permission_effective_for(u.id, 'calls.phone_history')) and$a$,
  $b$             (public.permission_effective_for(u.id, 'crm.make_calls') or h.state <> 'off') and$b$);
select pg_temp.swap('public.calls_team_phones()', $a$             public.permission_effective_for(u.id, 'calls.phone_history') as chosen, customer.office_phone_status(u.id) as office,$a$, $b$             h.state <> 'off' as chosen, h.state as office,$b$);
select pg_temp.swap('public.calls_team_phones()', $a$        from public.user_profiles u left join public.departments d on d.id = u.department_id
       where$a$, $b$        from public.user_profiles u left join public.departments d on d.id = u.department_id cross join lateral (select customer.phone_history_state(u.id) as state offset 0) h
       where$b$);
select pg_temp.swap('public.calls_team_phones()', $a$y.missing_calls, i.kind as issue,$a$, $b$y.missing_calls, y.office_sim, i.kind as issue,$b$);
select pg_temp.swap('public.calls_team_phones()', $a$where x.user_profile_id = p.id order by x.last_sync_at desc limit 1) y on true$a$, $b$where x.user_profile_id = p.id order by (v_official and x.office_sim is not distinct from 'office') desc, x.last_sync_at desc limit 1) y on true$b$);
select pg_temp.swap('public.calls_team_phones()', $a$          when p.app_version < 3 then 'old_app'$a$, $b$          when p.app_version < case when v_official then 7 else 3 end then 'old_app'
          when v_official and p.office_sim = 'not_chosen' then 'sim_not_chosen'
          when v_official and p.office_sim = 'none' then 'no_office_sim'$b$);

-- 5. The person says which SIM is the official one --------------------------------------------------------------------------------
-- p_sims: the phone's SIMs, as above. p_choices: {key: id of one of `numbers`, or null for "not an official number"}.
create function public.calls_sims_v1(p_sims jsonb, p_choices jsonb default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.user_profiles; v_numbers text[]; v_sims jsonb; c record; v_phone text;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor(null);
  if customer.call_log_rule(v_me.tenant_id) <> 'official_number' then return jsonb_build_object('sims', '{}'::jsonb, 'numbers', '[]'::jsonb); end if;
  v_numbers := customer.call_office_numbers(v_me.id);
  v_sims := customer.call_sims_seen(v_me.id, p_sims);
  if jsonb_typeof(p_choices) = 'object' then
    for c in select key, value #>> '{}' as id from jsonb_each(p_choices) loop
      if not v_sims ? c.key then raise exception 'That SIM is not in this phone' using errcode = '22023'; end if;
      v_phone := (select n from unnest(v_numbers) n where md5(n) = c.id);
      if c.id is not null and v_phone is null then raise exception 'Choose one of your official numbers' using errcode = '22023'; end if;
      -- A SIM that tells its own number is not up for choosing.
      update customer.call_sims s set chosen = coalesce(v_phone, 'none'), chosen_at = now() where s.user_profile_id = v_me.id and s.sim_key = c.key and s.phone is null;
    end loop;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    select v_me.tenant_id, v_me.id, 'calls_office_sim_chosen', 'calls', v_me.id, coalesce(jsonb_agg(jsonb_build_object('sim', s.label, 'number', case when s.chosen <> 'none' then right(s.chosen, 4) end)), '[]')
      from customer.call_sims s where s.user_profile_id = v_me.id and p_choices ? s.sim_key;
    v_sims := customer.call_sims_seen(v_me.id, p_sims);
  end if;
  return jsonb_build_object('sims', v_sims, 'numbers', (select coalesce(jsonb_agg(jsonb_build_object('id', md5(n), 'number', '••••••' || right(n, 4)) order by n), '[]') from unnest(v_numbers) n));
end $$;

-- 6. Calls > Settings ---------------------------------------------------------------------------------------------------------------
-- Whose calls are taken is decided by the people who manage permissions, as before.
create function customer.call_rule_actor() returns public.user_profiles language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  v_me := customer.call_actor(null);
  perform public.assert_feature_enabled('calls.settings');
  if not public.has_permission('permissions.manage') then raise exception 'You cannot choose whose calls are taken' using errcode = '42501'; end if;
  return v_me;
end $$;

create function public.calls_log_rule_v1() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  v_me := customer.call_rule_actor();
  return (with numbers as (
      select customer.normalize_phone(u.official_mobile) as phone, u.employee_name as owner, u.id as user_id from public.user_profiles u
       where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and u.removed_at is null and customer.normalize_phone(u.official_mobile) is not null
      union
      select customer.normalize_phone(n.phone), coalesce(p.employee_name, d.name, m.label, n.label), null from public.official_numbers n
        left join public.user_profiles p on p.id = n.user_profile_id left join public.departments d on d.id = n.department_id left join public.dropdown_masters m on m.id = n.designation_id
       where n.tenant_id = v_me.tenant_id and n.removed_at is null and customer.normalize_phone(n.phone) is not null),
    people as (select u.id, u.employee_name as name, o.phone, o.phone is not distinct from customer.normalize_phone(u.personal_mobile) as personal, public.permission_effective_for(u.id, 'calls.view') as calls
        from public.user_profiles u cross join lateral customer.office_phones(u.id) o
       where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and u.is_login_enabled and u.removed_at is null and u.working_status::text not in ('inactive', 'resigned') and o.sure),
    listed as (select n.phone, string_agg(distinct n.owner, ', ' order by n.owner) as owner from numbers n group by n.phone),
    users as (select l.phone, l.owner, x.off, p.id, p.name, case when p.personal then 'personal' when not p.calls then 'no_access'
          when exists (select 1 from customer.call_sims s where s.user_profile_id = p.id and s.phone = l.phone) then 'sim'
          when exists (select 1 from customer.call_sims s where s.user_profile_id = p.id and s.phone is null and s.chosen = l.phone) then 'chosen' else 'waiting' end as state
        from listed l left join people p on p.phone = l.phone cross join lateral (select exists (select 1 from customer.call_numbers_off o where o.tenant_id = v_me.tenant_id and o.phone = l.phone) as off) x)
    select jsonb_build_object('rule', customer.call_log_rule(v_me.tenant_id),
      'old_apps', (select count(distinct s.user_profile_id) from customer.call_phone_sync s join public.push_devices w on w.id = s.device_id and w.revoked_at is null
          join people p on p.id = s.user_profile_id and not p.personal where s.tenant_id = v_me.tenant_id and s.app_version < 7
          and not exists (select 1 from customer.call_phone_sync y join public.push_devices z on z.id = y.device_id and z.revoked_at is null where y.user_profile_id = s.user_profile_id and y.app_version >= 7)),
      'unmatched', (select count(distinct s.user_profile_id) from customer.call_phone_sync s join public.push_devices w on w.id = s.device_id and w.revoked_at is null where s.tenant_id = v_me.tenant_id and s.unmatched_calls > 0 and s.office_sim = 'office'),
      'numbers', coalesce((select jsonb_agg(jsonb_build_object('phone', g.phone, 'owner', g.owner, 'on', not g.off, 'users', g.users) order by g.owner, g.phone)
        from (select phone, owner, off, coalesce(jsonb_agg(jsonb_build_object('name', name, 'state', state) order by name) filter (where id is not null), '[]') as users from users group by phone, owner, off) g), '[]')));
end $$;

create function public.calls_log_rule_save_v1(p_rule text) returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_rule_actor(); v_old text;
begin
  if p_rule is null or p_rule not in ('designation', 'official_number') then raise exception 'Choose designation or official number' using errcode = '22023'; end if;
  v_old := customer.call_log_rule(v_me.tenant_id);
  if v_old = p_rule then return; end if;
  insert into customer.call_log_rules (tenant_id, rule, updated_by) values (v_me.tenant_id, p_rule, v_me.id)
  on conflict (tenant_id) do update set rule = excluded.rule, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_me.tenant_id, v_me.id, 'calls_log_rule_changed', 'calls', v_me.tenant_id, jsonb_build_object('rule', v_old), jsonb_build_object('rule', p_rule));
end $$;

-- p_on: take this number's calls and recordings. p_ask_again: forget which SIM people chose for it, so they are asked again.
create function public.calls_log_number_save_v1(p_phone text, p_on boolean default null, p_ask_again boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_rule_actor(); v_phone text := customer.normalize_phone(p_phone);
begin
  if v_phone is null or not exists (select 1 from public.official_numbers n where n.tenant_id = v_me.tenant_id and n.removed_at is null and customer.normalize_phone(n.phone) = v_phone)
     and not exists (select 1 from public.user_profiles u where u.tenant_id = v_me.tenant_id and u.removed_at is null and customer.normalize_phone(u.official_mobile) = v_phone) then
    raise exception 'This is not an official number' using errcode = '22023'; end if;
  if p_on then delete from customer.call_numbers_off x where x.tenant_id = v_me.tenant_id and x.phone = v_phone;
  elsif not p_on then insert into customer.call_numbers_off (tenant_id, phone, updated_by) values (v_me.tenant_id, v_phone, v_me.id) on conflict do nothing; end if;
  -- Everybody who could have this number is asked again, also who said it is not in their phone.
  if p_ask_again then
    update customer.call_sims s set chosen = null, chosen_at = null where s.tenant_id = v_me.tenant_id and s.phone is null and s.chosen is not null
      and (s.chosen = v_phone or s.chosen = 'none') and exists (select 1 from customer.office_phones(s.user_profile_id) o where o.phone = v_phone and o.sure);
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'calls_log_number_changed', 'calls', v_me.tenant_id, jsonb_build_object('number', right(v_phone, 4), 'on', p_on, 'ask_again', p_ask_again));
end $$;

-- 7. The pop-up about phones that send no calls: once a day ----------------------------------------------------------------------------
create function public.calls_phone_daily_alert_v1() returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_list jsonb := public.calls_phone_problems_v1(); v_me uuid := (public.current_profile()).id; v_day date := (now() at time zone 'Asia/Kolkata')::date; v_first uuid;
begin
  if v_list = '[]'::jsonb then return v_list; end if;
  insert into customer.call_phone_alert_days as x (user_profile_id, shown_on) values (v_me, v_day)
  on conflict (user_profile_id) do update set shown_on = excluded.shown_on where x.shown_on <> excluded.shown_on returning user_profile_id into v_first;
  return case when v_first is null then '[]'::jsonb else v_list end;
end $$;

revoke all on function customer.call_log_rule(uuid), customer.call_office_numbers(uuid), customer.phone_history_state(uuid), customer.phone_history_allowed(uuid), customer.phone_history_blocked(uuid),
  customer.call_sim_office(uuid, text), customer.call_sims_seen(uuid, jsonb), customer.phone_call_refused(public.user_profiles, jsonb), customer.call_rule_actor() from public, anon, authenticated, service_role;
revoke all on function public.calls_sims_v1(jsonb, jsonb), public.calls_log_rule_v1(), public.calls_log_rule_save_v1(text), public.calls_log_number_save_v1(text, boolean, boolean),
  public.calls_phone_daily_alert_v1(), public.calls_phone_history_status() from public, anon, authenticated, service_role;
grant execute on function public.calls_sims_v1(jsonb, jsonb), public.calls_log_rule_v1(), public.calls_log_rule_save_v1(text), public.calls_log_number_save_v1(text, boolean, boolean),
  public.calls_phone_daily_alert_v1(), public.calls_phone_history_status() to authenticated;

notify pgrst, 'reload schema';
