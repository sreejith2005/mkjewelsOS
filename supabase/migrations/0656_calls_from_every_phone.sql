-- 0656: Calls from every phone, without opening JewelOS (owner 2026-12-28, docs/CALLING.md "Calls in the background").
--
-- Until now the phone wrote down every call but handed it over only while a JewelOS page was open, so calls came hours or
-- days late, or not at all from a person who did not open the app. The Sales department was chosen for call history but
-- refused, because reporting also asked for "Make calls".
--
--   * calls_phone_sync_v1: the Android app (6) hands its calls over by itself, from the service that already asks for alerts
--     every minute. It proves itself with the device id and secret of register_push_device_v1 (0600), exactly like
--     pull_push_notifications_v1; the calls are saved as that person, by the same function the page uses.
--   * Nothing is skipped silently: about once an hour the phone lists its call history of the last three days and the server
--     answers which calls it does not have; the phone sends those again. A deleted call is remembered, so it does not return.
--   * Two calls to the same number within two minutes (busy, dialled again) were taken for one, and a new phone, which numbers
--     its history from the start again, was taken for the old one. Each row of the phone's history is now one call.
--   * customer.call_phone_issues: what stops a phone's calls (signed out, call history not allowed, phone not answering,
--     calls missing or refused, no office number, old app). People with the new permission calls.phone_alerts (Super Admin)
--     get an alert on their phone and a pop-up in JewelOS the moment one starts.
--   * Whoever's phone history is taken (calls.phone_history) may hand it over; "Make calls" is only for calling from JewelOS.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('calls.phone_alerts', 'action', null, '{super_admin}', 1696);
-- permission-catalog:end

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0656: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Who may hand calls over --------------------------------------------------------------------------------------------
-- The phone sends calls also before the person's check-in; the section switch still counts.
select pg_temp.swap('customer.call_actor(text)', $a$    perform public.assert_module_enabled('calls');$a$, $b$    if coalesce(current_setting('customer.phone_sync', true), '') <> 'on' then perform public.assert_module_enabled('calls');
    elsif not public.module_enabled('calls') then raise exception 'This section is currently unavailable' using errcode = '42501'; end if;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$customer.call_actor('crm.make_calls')$a$, $b$customer.call_actor(case when public.has_permission('calls.phone_history') then null else 'crm.make_calls' end)$b$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)', $a$customer.call_actor('crm.make_calls')$a$, $b$customer.call_actor(case when public.has_permission('calls.phone_history') then null else 'crm.make_calls' end)$b$);

-- One row of the phone's history is one call. A call handed over by itself (dialled from JewelOS, or seen ringing) keeps the
-- history row that turned out to be the same call; any other row, also seconds later to the same number, is another call.
alter table customer.calls_all add column phone_log_id text check (phone_log_id ~ '^[A-Za-z0-9_-]{1,100}$');
create index calls_phone_log_idx on customer.calls_all (staff_user_id, phone_log_id) where phone_log_id is not null;
create or replace view customer.calls as select * from customer.calls_all where book = (select customer.current_book()) with local check option;
-- Calls that already know their row first, so no other row is taken for theirs.
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$for e in select value from jsonb_array_elements(p_entries) loop$a$, $b$for e in select x.value from jsonb_array_elements(p_entries) with ordinality x(value, n) order by (x.value ->> 'log_id') is null, x.n loop$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$v_later boolean; v_known boolean;$a$, $b$v_later boolean; v_known boolean; v_key text;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$      select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and device_entry_id = v_entry;
$a$, $b$      v_key := v_entry;
      select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and (device_entry_id = v_key or phone_log_id = v_key)
       order by device_entry_id = v_key desc nulls last limit 1;
      -- A new phone counts its history from 1 again: the same row number at another time is another call.
      if c.id is not null and v_started is not null and abs(extract(epoch from coalesce(c.started_at, c.dialed_at) - v_started)) > 600 then
        v_key := left(v_entry, 80) || '-' || extract(epoch from v_started)::bigint;
        select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and (device_entry_id = v_key or phone_log_id = v_key) limit 1;
      end if;
$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$between v_started - interval '2 minutes' and v_started + interval '2 minutes'
$a$, $b$between v_started - interval '2 minutes' and v_started + interval '2 minutes'
             and x.phone_log_id is null and (v_entry not like 'l-%' or x.device_entry_id is null or x.device_entry_id not like 'l-%')
$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$v_me.branch_id, v_entry, 'ended',$a$, $b$v_me.branch_id, v_key, 'ended',$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$          update customer.calls_all set device_entry_id = v_entry, status = 'ended',$a$, $b$          update customer.calls_all set device_entry_id = v_key, status = 'ended',$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$          v_later := true; v_known := not coalesce$a$, $b$          if v_entry like 'l-%' then update customer.calls_all set phone_log_id = v_key where id = c.id returning * into c; end if;
          v_later := true; v_known := not coalesce$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $a$    if coalesce((e ->> 'rejected')::boolean, false) and c.direction = 'inbound' and not c.rejected then$a$, $b$    -- The phone found the call's own history row itself.
    if e ->> 'log_id' ~ '^l-[0-9]{1,20}$' and c.phone_log_id is null and c.device_entry_id not like 'l-%' then
      update customer.calls_all set phone_log_id = e ->> 'log_id' where id = c.id returning * into c;
    end if;
    if coalesce((e ->> 'rejected')::boolean, false) and c.direction = 'inbound' and not c.rejected then$b$);

-- 2. What each phone last said, and deleted calls ------------------------------------------------------------------------
create table customer.call_phone_sync (
  device_id uuid primary key references public.push_devices(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  app_version integer not null check (app_version between 1 and 1000),
  call_log boolean not null, logging boolean not null, battery boolean not null,
  waiting integer not null default 0,
  first_sync_at timestamptz not null default now(), last_sync_at timestamptz not null default now(), last_call_at timestamptz,
  checked_at timestamptz, calls_on_phone integer, missing_calls integer not null default 0, missing_since timestamptz,
  failed_calls integer not null default 0, failing_since timestamptz, last_error text
);
create index call_phone_sync_person on customer.call_phone_sync (user_profile_id, last_sync_at desc);
create index call_phone_sync_tenant on customer.call_phone_sync (tenant_id, first_sync_at);

create table customer.call_deletions (
  id bigint generated always as identity primary key, tenant_id uuid not null, staff_user_id uuid not null, device_entry_id text, phone_log_id text,
  phone text not null, direction text not null, started_at timestamptz not null, deleted_at timestamptz not null default now()
);
create index call_deletions_person on customer.call_deletions (staff_user_id, started_at desc);
create function customer.remember_deleted_call() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.dialed_at > now() - interval '40 days' then
    insert into customer.call_deletions (tenant_id, staff_user_id, device_entry_id, phone_log_id, phone, direction, started_at)
    values (old.tenant_id, old.staff_user_id, old.device_entry_id, old.phone_log_id, old.phone, old.direction, coalesce(old.started_at, old.dialed_at));
  end if;
  return null;
end $$;
create trigger remember_deleted_call after delete on customer.calls_all for each row execute function customer.remember_deleted_call();

create table customer.call_phone_issues (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  kind text not null check (kind in ('no_office_number', 'signed_out', 'old_app', 'not_allowed', 'silent', 'refused', 'missing')),
  detail jsonb not null default '{}', opened_at timestamptz not null default now(), closed_at timestamptz, alerted_at timestamptz
);
create unique index call_phone_issues_open on customer.call_phone_issues (user_profile_id) where closed_at is null;
create index call_phone_issues_tenant on customer.call_phone_issues (tenant_id) where closed_at is null;
alter table customer.call_phone_sync enable row level security;
alter table customer.call_deletions enable row level security;
alter table customer.call_phone_issues enable row level security;
revoke all on customer.call_phone_sync, customer.call_deletions, customer.call_phone_issues from public, anon, authenticated, service_role;

-- 3. What stops a person's calls now: one thing, the first to put right ----------------------------------------------------
create function customer.call_phone_problem(p_user uuid, out kind text, out detail jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare u public.user_profiles; s customer.call_phone_sync; v_active boolean; v_pulled timestamptz; v_revoked timestamptz; v_office text;
  v_now timestamp := now() at time zone 'Asia/Kolkata'; v_seen timestamptz;
begin
  detail := '{}';
  select * into u from public.user_profiles x where x.id = p_user;
  if u.id is null or u.removed_at is not null or u.account_status::text <> 'active' or not u.is_login_enabled or u.working_status::text in ('inactive', 'resigned')
     or coalesce((select (c.section_availability ->> 'calls')::boolean from public.tenant_section_controls c where c.tenant_id = u.tenant_id), true) = false
     or not public.permission_effective_for(u.id, 'calls.phone_history') or not public.permission_effective_for(u.id, 'calls.view') then return; end if;
  select bool_or(d.revoked_at is null), max(d.last_pulled_at) filter (where d.revoked_at is null) into v_active, v_pulled
    from public.push_devices d where d.user_profile_id = u.id;
  if v_active is null then return; end if; -- never used the app: Team > Phones says so
  if not v_active then
    -- Signed out, or another person signed in on the phone. A new sign-in on the same phone takes a moment.
    select max(d.revoked_at) into v_revoked from public.push_devices d join customer.call_phone_sync y on y.device_id = d.id where d.user_profile_id = u.id;
    if v_revoked between now() - interval '14 days' and now() - interval '2 minutes' then kind := 'signed_out'; detail := jsonb_build_object('since', v_revoked); end if;
    return;
  end if;
  v_office := customer.office_phone_status(u.id);
  if v_office <> 'ok' then kind := 'no_office_number'; detail := jsonb_build_object('office', v_office); return; end if;
  select y.* into s from customer.call_phone_sync y join public.push_devices d on d.id = y.device_id and d.revoked_at is null
   where y.user_profile_id = u.id order by y.last_sync_at desc limit 1;
  if s.device_id is null then
    -- An app before 6 asks for alerts but cannot hand calls over; said only once the new app has been out for a day.
    if v_pulled > now() - interval '1 day' and exists (select 1 from customer.call_phone_sync y where y.tenant_id = u.tenant_id and y.first_sync_at < now() - interval '24 hours') then kind := 'old_app'; end if;
    return;
  end if;
  if not s.call_log or not s.logging then kind := 'not_allowed'; return; end if;
  if s.failing_since < now() - interval '10 minutes' then kind := 'refused'; detail := jsonb_build_object('calls', s.failed_calls, 'error', s.last_error, 'since', s.failing_since); return; end if;
  if s.missing_calls > 0 and s.missing_since < now() - interval '20 minutes' then kind := 'missing'; detail := jsonb_build_object('calls', s.missing_calls, 'since', s.missing_since); return; end if;
  -- Not a word for an hour while the person is at work (a phone that is off after work or on a day off is no problem).
  v_seen := greatest(s.last_sync_at, v_pulled);
  if v_seen < now() - interval '60 minutes' and public.is_user_available_for_task(u.id, v_now::date) and attendance.holiday_name(u.id, v_now::date) is null
     and v_now::time between coalesce((select p.shift_start from attendance.people p where p.user_profile_id = u.id), '11:00') + interval '1 hour'
                         and coalesce((select p.shift_end from attendance.people p where p.user_profile_id = u.id), '20:00')
     and coalesce((select p.kind from attendance.punches p where p.user_profile_id = u.id and p.work_date = v_now::date and p.superseded_at is null order by p.at desc limit 1), 'in') <> 'out' then
    kind := 'silent'; detail := jsonb_build_object('since', v_seen);
  end if;
end $$;

create function customer.watch_call_phone(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_detail jsonb;
begin
  select x.kind, x.detail into v_kind, v_detail from customer.call_phone_problem(p_user) x;
  update customer.call_phone_issues i set closed_at = now() where i.user_profile_id = p_user and i.closed_at is null and i.kind is distinct from v_kind;
  if v_kind is not null then
    insert into customer.call_phone_issues (tenant_id, user_profile_id, kind, detail) select u.tenant_id, u.id, v_kind, v_detail from public.user_profiles u where u.id = p_user
    on conflict (user_profile_id) where closed_at is null do update set detail = excluded.detail;
  end if;
end $$;

create function customer.call_phone_issue_text(p_kind text, p_detail jsonb) returns text language sql immutable set search_path = '' as $$
  select case p_kind when 'no_office_number' then case p_detail ->> 'office' when 'same_as_personal' then 'the office number is the personal number'
                                                    when 'shared' then 'the office number is shared and nobody is named for it' else 'no office phone number in Users' end
    when 'signed_out' then 'signed out of the app' when 'old_app' then 'the app needs its update' when 'not_allowed' then 'call history is not allowed on the phone'
    when 'silent' then 'the phone has not answered for an hour' when 'refused' then 'calls could not be saved' when 'missing' then 'some calls are missing' end $$;

-- One alert for everything that started since the last one, to everybody who may see it.
create function customer.alert_call_phones(p_tenant uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_issues uuid[]; v_count integer; v_text text; v_first text; v_to uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('call_phone_alerts:' || p_tenant, 0));
  select array_agg(i.id order by i.opened_at, i.id), count(*), string_agg(u.employee_name || ': ' || customer.call_phone_issue_text(i.kind, i.detail), E'\n' order by u.employee_name), min(u.employee_name)
    into v_issues, v_count, v_text, v_first
    from customer.call_phone_issues i join public.user_profiles u on u.id = i.user_profile_id where i.tenant_id = p_tenant and i.closed_at is null and i.alerted_at is null;
  if v_count = 0 then return; end if;
  update customer.call_phone_issues set alerted_at = now() where id = any (v_issues);
  select array_agg(u.id) into v_to from public.user_profiles u where u.tenant_id = p_tenant and u.account_status::text = 'active' and u.is_login_enabled and u.removed_at is null
    and u.working_status::text not in ('inactive', 'resigned') and public.permission_effective_for(u.id, 'calls.phone_alerts') and public.permission_effective_for(u.id, 'calls.view');
  if v_to is null then return; end if;
  perform public.enqueue_notification_event(p_tenant, null, null, 'system_alert', 'system', v_issues[1], null, jsonb_build_object(
    'alert_title', case when v_count = 1 then format('Calls are not coming from %s''s phone', v_first) else format('Calls are not coming from %s phones', v_count) end,
    'alert_message', left(v_text, 500), 'priority', 'high', '_assigned_user_ids', to_jsonb(v_to), '_link_url', '/calls?tab=team'), 'call_phones:' || v_issues[1], now());
end $$;

create function customer.watch_call_phones() returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_tenant uuid;
begin
  for v_user in select distinct d.user_profile_id from public.push_devices d where d.revoked_at is null or d.revoked_at > now() - interval '15 days'
      union select i.user_profile_id from customer.call_phone_issues i where i.closed_at is null loop
    perform customer.watch_call_phone(v_user);
  end loop;
  for v_tenant in select distinct i.tenant_id from customer.call_phone_issues i where i.closed_at is null and i.alerted_at is null loop perform customer.alert_call_phones(v_tenant); end loop;
  delete from customer.call_deletions where started_at < now() - interval '45 days';
  delete from customer.call_phone_issues where closed_at < now() - interval '90 days';
end $$;

-- 4. The phone hands its calls over ----------------------------------------------------------------------------------------
create function customer.deleted_on_purpose(p_staff uuid, p_entry text, p_phone text, p_direction text, p_started timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.call_deletions x where x.staff_user_id = p_staff and x.phone = p_phone and x.direction = p_direction
    and x.started_at between p_started - interval '3 minutes' and p_started + interval '3 minutes'
    and (p_entry in (x.device_entry_id, x.phone_log_id) or (x.phone_log_id is null and coalesce(x.device_entry_id, '') not like 'l-%'))) $$;

-- A phone's history also holds the calls of whoever used JewelOS on it at the time: they are not the next person's.
create function customer.phone_was_anothers(p_installation text, p_user uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select x.user_profile_id from public.push_devices x where x.installation_id = p_installation and x.created_at <= p_at order by x.created_at desc, x.revoked_at desc nulls first limit 1),
    (select x.user_profile_id from public.push_devices x where x.installation_id = p_installation order by x.created_at, x.revoked_at nulls last limit 1)) <> p_user $$;
create index if not exists push_devices_installation on public.push_devices (installation_id, created_at);

-- p_status: app, call_log, logging, battery, waiting. p_entries: up to 25 ended calls, as the page reports them.
-- p_check: the phone's own call history of the last days ({id, phone, direction, started_at}, up to 500).
-- Answers whether the phone's calls are taken (`take`), what happened to each call and the ids of calls to send again.
create function public.calls_phone_sync_v1(p_device_id uuid, p_secret text, p_status jsonb, p_entries jsonb default '[]'::jsonb, p_check jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '25s' as $$
declare
  d public.push_devices; u public.user_profiles; e jsonb; r jsonb; v_reason text; v_results jsonb := '[]'; v_need jsonb := '[]'; v_failed integer := 0; v_saved integer := 0; v_error text;
  v_was text[] := array[current_setting('request.jwt.claims', true), current_setting('request.jwt.claim.sub', true), current_setting('request.jwt.claim.role', true), current_setting('customer.book', true), current_setting('customer.crm', true)];
  v_app integer; v_waiting integer; v_missing integer; v_newest timestamptz; v_phone text; v_started timestamptz;
begin
  p_entries := case when coalesce(jsonb_typeof(p_entries), 'null') = 'null' then '[]'::jsonb else p_entries end;
  p_check := case when jsonb_typeof(p_check) = 'null' then null else p_check end;
  if p_device_id is null or p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then raise exception 'Phone is not recognised' using errcode = '28000'; end if;
  select * into d from public.push_devices x where x.id = p_device_id and x.revoked_at is null for update;
  if d.id is not null and d.secret_hash = extensions.digest(p_secret, 'sha256') then
    select * into u from public.user_profiles x where x.id = d.user_profile_id and x.tenant_id = d.tenant_id and x.removed_at is null and x.account_status::text = 'active'
      and x.is_login_enabled and x.working_status::text = 'active' and x.auth_user_id is not null;
  end if;
  if u.id is null then raise exception 'Phone is not recognised' using errcode = '28000'; end if;
  begin
    v_app := (p_status ->> 'app')::integer; v_waiting := least(greatest(coalesce((p_status ->> 'waiting')::integer, 0), 0), 100000);
    if v_app is null or v_app not between 1 and 1000 or jsonb_typeof(p_status -> 'call_log') is distinct from 'boolean' or jsonb_typeof(p_status -> 'logging') is distinct from 'boolean'
       or jsonb_typeof(p_status -> 'battery') is distinct from 'boolean' then raise exception 'unreadable'; end if;
  exception when others then raise exception 'The phone sent an unreadable status' using errcode = '22023'; end;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 25 then raise exception 'Send up to 25 calls at a time' using errcode = '22023'; end if;
  if p_check is not null and (jsonb_typeof(p_check) <> 'array' or jsonb_array_length(p_check) > 500) then raise exception 'Send up to 500 calls to compare' using errcode = '22023'; end if;

  -- From here on as the person whose phone it is: the same rules as their page.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u.auth_user_id::text, true),
          set_config('request.jwt.claim.role', 'authenticated', true), set_config('customer.crm', 'v1', true), set_config('customer.book', 'main', true), set_config('customer.phone_sync', 'on', true);
  v_reason := case when not public.module_enabled('calls') then 'calls_off' when not public.has_permission('calls.view') then 'no_access'
                   when not public.has_permission('calls.phone_history') then 'phone_history_off' when customer.office_phone_status(u.id) <> 'ok' then 'no_office_number' end;

  if v_reason is null then
    for e in select x.value from jsonb_array_elements(p_entries) with ordinality x(value, n) order by (x.value ->> 'log_id') is null, x.n loop
      -- One bad call never holds the others back.
      begin
        v_phone := customer.normalize_phone(e ->> 'phone'); v_started := (e ->> 'started_at')::timestamptz;
        if customer.deleted_on_purpose(u.id, e ->> 'entry_id', v_phone, e ->> 'direction', v_started) then r := jsonb_build_object('action', 'dropped', 'reason', 'deleted');
        elsif customer.phone_was_anothers(d.installation_id, u.id, v_started) then r := jsonb_build_object('action', 'dropped', 'reason', 'other_person');
        elsif e ->> 'channel' = 'whatsapp' then r := public.crm_call_report_whatsapp__v2(jsonb_build_array(e)) #> '{results,0}';
        else r := public.crm_call_report__v2(jsonb_build_array(e - 'recording' - 'channel')) #> '{results,0}'; end if;
        v_results := v_results || jsonb_build_object('entry_id', e ->> 'entry_id', 'ok', true, 'action', r ->> 'action', 'reason', r ->> 'reason');
        if r ->> 'action' <> 'dropped' then v_saved := v_saved + 1; v_newest := greatest(v_newest, v_started); end if;
      exception when others then
        v_failed := v_failed + 1; v_error := left(sqlerrm, 200);
        v_results := v_results || jsonb_build_object('entry_id', e ->> 'entry_id', 'ok', false);
      end;
    end loop;
    if p_check is not null then
      begin
        with listed as (select x ->> 'id' as id, customer.normalize_phone(x ->> 'phone') as phone, x ->> 'direction' as direction, (x ->> 'started_at')::timestamptz as started from jsonb_array_elements(p_check) x),
        mine as (select c.device_entry_id, c.phone_log_id, c.phone, c.direction, coalesce(c.started_at, c.dialed_at) as started from customer.calls_all c
                  where c.staff_user_id = u.id and c.tenant_id = u.tenant_id and c.dialed_at > now() - interval '8 days')
        select coalesce(jsonb_agg(l.id order by l.started), '[]'), count(*) into v_need, v_missing from listed l
         where l.phone is not null and l.id ~ '^[A-Za-z0-9_-]{1,100}$' and l.started > now() - interval '7 days' and not customer.phone_was_anothers(d.installation_id, u.id, l.started)
           and not exists (select 1 from mine m where m.phone = l.phone and m.direction = l.direction and m.started between l.started - interval '10 minutes' and l.started + interval '10 minutes'
             and (m.device_entry_id = l.id or m.device_entry_id like l.id || '-%' or m.phone_log_id = l.id or m.phone_log_id like l.id || '-%'
               -- Not yet joined to a row of the history: this one, if it is close enough.
               or (m.phone_log_id is null and (m.device_entry_id is null or m.device_entry_id not like 'l-%') and m.started between l.started - interval '3 minutes' and l.started + interval '3 minutes')))
           and not customer.deleted_on_purpose(u.id, l.id, l.phone, l.direction, l.started);
      exception when others then v_need := '[]'; v_missing := null; v_failed := v_failed + 1; v_error := left(sqlerrm, 200); end;
    end if;
  end if;

  insert into customer.call_phone_sync as s (device_id, tenant_id, user_profile_id, app_version, call_log, logging, battery, waiting, last_call_at, checked_at, calls_on_phone, missing_calls, missing_since, failed_calls, failing_since, last_error)
  values (d.id, u.tenant_id, u.id, v_app, (p_status ->> 'call_log')::boolean, (p_status ->> 'logging')::boolean, (p_status ->> 'battery')::boolean, v_waiting, v_newest,
    case when v_missing is not null then now() end, case when v_missing is not null then jsonb_array_length(p_check) end, coalesce(v_missing, 0), case when v_missing > 0 then now() end, v_failed, case when v_failed > 0 then now() end, v_error)
  on conflict (device_id) do update set app_version = excluded.app_version, call_log = excluded.call_log, logging = excluded.logging, battery = excluded.battery, waiting = excluded.waiting, last_sync_at = now(),
    last_call_at = greatest(s.last_call_at, excluded.last_call_at), checked_at = coalesce(excluded.checked_at, s.checked_at), calls_on_phone = coalesce(excluded.calls_on_phone, s.calls_on_phone),
    missing_calls = case when excluded.checked_at is null then s.missing_calls else excluded.missing_calls end,
    missing_since = case when excluded.checked_at is null then s.missing_since when excluded.missing_calls > 0 then coalesce(s.missing_since, now()) end,
    failed_calls = case when v_failed > 0 or v_saved > 0 or v_waiting = 0 then excluded.failed_calls else s.failed_calls end,
    failing_since = case when v_failed > 0 then coalesce(s.failing_since, now()) when v_saved > 0 or v_waiting = 0 then null else s.failing_since end,
    last_error = case when v_failed > 0 then v_error when v_saved > 0 or v_waiting = 0 then null else s.last_error end;

  perform set_config('request.jwt.claims', coalesce(v_was[1], ''), true), set_config('request.jwt.claim.sub', coalesce(v_was[2], ''), true), set_config('request.jwt.claim.role', coalesce(v_was[3], ''), true),
          set_config('customer.book', coalesce(v_was[4], ''), true), set_config('customer.crm', coalesce(v_was[5], ''), true), set_config('customer.phone_sync', '', true);
  -- A problem that started or ended with this report is known at once, not at the next round.
  perform customer.watch_call_phone(u.id);
  if exists (select 1 from customer.call_phone_issues i where i.user_profile_id = u.id and i.closed_at is null and i.alerted_at is null) then perform customer.alert_call_phones(u.tenant_id); end if;
  return jsonb_build_object('take', v_reason is null, 'reason', v_reason, 'results', v_results, 'need', v_need);
end $$;

-- 5. What the people who look after it see -----------------------------------------------------------------------------------
create function public.calls_phone_problems_v1() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.user_profiles := public.current_profile();
begin
  perform public.assert_module_enabled('calls');
  if a.id is null or not public.has_permission('calls.phone_alerts') or not public.has_permission('calls.view') then
    raise exception 'You cannot see whose phone has a problem' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'person_id', u.id, 'name', u.employee_name, 'department', d.name, 'kind', i.kind, 'detail', i.detail - 'error', 'since', i.opened_at) order by i.opened_at desc, u.employee_name), '[]'::jsonb)
    from customer.call_phone_issues i join public.user_profiles u on u.id = i.user_profile_id left join public.departments d on d.id = u.department_id
    where i.tenant_id = a.tenant_id and i.closed_at is null and public.org_branch_visible(a.tenant_id, a.id, u.branch_id));
end $$;

-- Team > Phones: the background app counts as opened, and what it said about call history is the newest word.
select pg_temp.swap('public.calls_team_phones()', $a$             public.permission_effective_for(u.id, 'crm.make_calls') and public.permission_effective_for(u.id, 'calls.view') as calls,
             public.permission_effective_for(u.id, 'calls.phone_history') as chosen,$a$, $b$             (public.permission_effective_for(u.id, 'crm.make_calls') or public.permission_effective_for(u.id, 'calls.phone_history')) and public.permission_effective_for(u.id, 'calls.view') as calls,
             public.permission_effective_for(u.id, 'calls.phone_history') as chosen,$b$);
select pg_temp.swap('public.calls_team_phones()', $a$select p.*, a.app_version, a.setup, a.last_seen_at as app_seen_at,$a$,
  $b$select p.*, greatest(a.app_version, y.app_version) as app_version, coalesce(a.setup, '{}'::jsonb) || case when y.last_sync_at > coalesce(a.last_seen_at, '-infinity') then jsonb_build_object('calls', y.call_log and y.logging) else '{}'::jsonb end as setup,
          greatest(a.last_seen_at, y.last_sync_at) as app_seen_at, y.last_sync_at as synced_at, y.battery, y.checked_at, y.calls_on_phone, y.missing_calls, i.kind as issue,$b$);
select pg_temp.swap('public.calls_team_phones()', $a$        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind <> 'android_app'$a$,
  $b$        left join lateral (select x.* from customer.call_phone_sync x join public.push_devices w on w.id = x.device_id and w.revoked_at is null where x.user_profile_id = p.id order by x.last_sync_at desc limit 1) y on true
        left join customer.call_phone_issues i on i.user_profile_id = p.id and i.closed_at is null
        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind <> 'android_app'$b$);
select pg_temp.swap('public.calls_team_phones()', $a$'last_call_at', case when p.chosen and p.office = 'ok' then p.last_call_at end)$a$,
  $b$'last_call_at', case when p.chosen and p.office = 'ok' then p.last_call_at end,
        'synced_at', p.synced_at, 'battery', p.battery, 'checked_at', p.checked_at, 'calls_on_phone', p.calls_on_phone, 'missing_calls', p.missing_calls, 'issue', p.issue)$b$);

revoke all on function customer.remember_deleted_call(), customer.call_phone_problem(uuid), customer.watch_call_phone(uuid), customer.call_phone_issue_text(text, jsonb), customer.alert_call_phones(uuid),
  customer.watch_call_phones(), customer.deleted_on_purpose(uuid, text, text, text, timestamptz), customer.phone_was_anothers(text, uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.calls_phone_sync_v1(uuid, text, jsonb, jsonb, jsonb), public.calls_phone_problems_v1() from public, anon, authenticated, service_role;
-- The phone has no session, only its device secret, as for pull_push_notifications_v1 (0600).
grant execute on function public.calls_phone_sync_v1(uuid, text, jsonb, jsonb, jsonb) to anon, authenticated;
grant execute on function public.calls_phone_problems_v1() to authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('calls-phone-watch', '*/5 * * * *', $c$set statement_timeout = '50s'; select customer.watch_call_phones();$c$);
  end if;
end $$;

notify pgrst, 'reload schema';
