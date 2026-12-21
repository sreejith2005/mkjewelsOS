-- 0591: Calls as a section of its own (owner brief 2026-12-21, docs/CALLING.md "Calls section").
--
-- Calling moves out of CRM into its own section in the main menu (/calls, permission "Open Calls", calls.view). It works
-- on the CRM V1 client database (owner decision 2026-12-21): the section calls only the crm_v1_call_* entries, which run
-- in the main store. A caller no longer needs CRM access, only the section and the calling permissions:
--   * Home: Runo-style numbers for a day, yesterday, 7 or 30 days (me, or the team for people who review calls).
--   * Allocations: the clients given to the person to call. A client leaves the list as soon as the call is saved,
--     whatever the outcome; a call that did not reach the client becomes a follow-up ("Call again") instead.
--   * Follow-ups: the person's follow-ups that are due, overdue or coming.
--   * Dial pad: any number. A number that is a client calls that client; another number can be made a client first.
--     A call received on an iPhone or a computer, which JewelOS cannot see, can be logged from the dial pad.
--   * Team (people who review calls): per person assigned, called, pending, connected, not connected, interested.
--   * WhatsApp calls the Android app sees in WhatsApp's notifications are logged on the client (Android only).
-- New permission "Download call reports" (crm.export_calls): the CSV of the calling report.
set search_path = public, extensions;

-- 1. Permissions --------------------------------------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('calls.view', 'module', 'calls', '{super_admin,admin,manager,crm}', 1615),
('crm.export_calls', 'action', null, '{super_admin,admin,manager}', 1670);
-- permission-catalog:end

-- Whoever was given "Make calls" by role, designation, department or by name also opens the section.
insert into public.role_permissions (tenant_id, user_role, permission_key, is_allowed, updated_by, updated_at)
select tenant_id, user_role, 'calls.view', is_allowed, updated_by, now() from public.role_permissions where permission_key = 'crm.make_calls'
on conflict do nothing;
insert into public.designation_permission_overrides (tenant_id, designation_id, permission_key, effect, updated_by, updated_at)
select tenant_id, designation_id, 'calls.view', effect, updated_by, now() from public.designation_permission_overrides where permission_key = 'crm.make_calls'
on conflict do nothing;
insert into public.department_permission_overrides (tenant_id, department_id, permission_key, effect, updated_by, updated_at)
select tenant_id, department_id, 'calls.view', effect, updated_by, now() from public.department_permission_overrides where permission_key = 'crm.make_calls'
on conflict do nothing;
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect, updated_by, updated_at)
select user_profile_id, tenant_id, 'calls.view', effect, updated_by, now() from public.user_permission_overrides where permission_key = 'crm.make_calls'
on conflict do nothing;

-- The section in Developer Mode.
do $$ declare d text; begin
  d := pg_get_functiondef('public.default_section_availability()'::regprocedure);
  if position('''calls''' in d) = 0 then
    if position('''home'', true,' in d) = 0 then raise exception '0591: default_section_availability has changed'; end if;
    execute replace(d, '''home'', true,', '''calls'', true, ''home'', true,');
  end if;
  d := pg_get_functiondef('public.validated_section_availability(jsonb)'::regprocedure);
  if position('''calls''' in d) = 0 then
    if position('''attendance''' in d) = 0 then raise exception '0591: validated_section_availability has changed'; end if;
    execute replace(d, '''attendance''', '''attendance'',''calls''');
  end if;
end $$;

-- A dial-pad lookup is a customer search for the search limits (0558).
do $$ declare d text := pg_get_functiondef('customer.access_kind(text)'::regprocedure); begin
  if position('crm_v2_call_dial' in d) = 0 then
    if position('''crm_form_verify_lookup'') then ''search''' in d) = 0 then raise exception '0591: customer.access_kind has changed'; end if;
    execute replace(d, '''crm_form_verify_lookup'') then ''search''', '''crm_form_verify_lookup'', ''crm_v2_call_dial'') then ''search''');
  end if;
end $$;

-- 2. Who may call: the Calls section for CRM V1, CRM V2's own access for CRM V2 -----------------------------------------
create or replace function customer.call_actor(p_need text) returns public.user_profiles
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  if customer.current_book() = 'main' then
    -- The Calls section (0591): its own switch and permission, no CRM access needed.
    perform public.assert_module_enabled('calls');
    if not public.has_permission('calls.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  else
    perform public.crm_v2_assert_access();
  end if;
  v_me := public.current_profile();
  if v_me.id is null or v_me.account_status::text <> 'active' then raise exception 'Sign in again' using errcode = '42501'; end if;
  if p_need is not null and not public.has_permission(p_need) then
    raise exception '%', case p_need when 'crm.make_calls' then 'You cannot make calls from JewelOS'
                                     when 'crm.calling_lists' then 'You cannot manage calling lists'
                                     when 'crm.upload_calls' then 'You cannot upload calling lists'
                                     when 'crm.call_insights' then 'You cannot see call insights'
                                     else 'You cannot see the team''s calls' end using errcode = '42501';
  end if;
  return v_me;
end $$;

-- Recordings: a CRM V1 call through the Calls section, a CRM V2 call through CRM V2.
create or replace function customer.call_recording_allowed(c customer.calls_all) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if c.book = 'main' then
    if not (public.module_accessible('calls', false) and public.has_permission('calls.view')) then return false; end if;
  elsif not (public.has_permission('crm.view') and public.has_permission('crm.version_two')) then
    return false;
  end if;
  return true;
end $$;

create or replace function public.call_recording_object_writable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); c customer.calls_all;
begin
  if v_me.id is null then return false; end if;
  select * into c from customer.calls_all x
   where x.recording_path = p_name and x.tenant_id = v_me.tenant_id and x.staff_user_id = v_me.id and x.recording_status in ('pending', 'failed');
  return c.id is not null and customer.call_recording_allowed(c);
end $$;

create or replace function public.call_recording_object_readable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); c customer.calls_all;
begin
  if v_me.id is null then return false; end if;
  select * into c from customer.calls_all x where x.recording_path = p_name and x.tenant_id = v_me.tenant_id;
  if c.id is null or c.recording_status <> 'uploaded' or not customer.call_recording_allowed(c) then return false; end if;
  if c.staff_user_id <> v_me.id and not public.has_permission('crm.review_calls') then return false; end if;
  return exists (select 1 from customer.clients_all k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id));
end $$;

-- 3. A client leaves the caller's list as soon as the call is made ------------------------------------------------------
-- While its call waits for the after-call sheet it shows under "To fill in", not in the list.
create or replace function customer.call_next_item(p_me uuid, p_list uuid) returns customer.call_list_items_all
language plpgsql stable security definer set search_path = '' as $$
declare v customer.call_list_items_all;
begin
  select i.* into v from customer.call_list_items i join customer.call_lists l on l.id = i.list_id
   where i.assigned_to_user_id = p_me and i.status = 'pending' and l.status = 'active'
     and (p_list is null or i.list_id = p_list) and (i.next_attempt_at is null or i.next_attempt_at <= now())
     and not exists (select 1 from customer.calls_all c where c.id = i.last_call_id and c.status <> 'saved')
   order by l.created_at, i.position, i.created_at
   limit 1;
  return v;
end $$;

create or replace function public.crm_call_start__v2(p_client_code text, p_phone text default null, p_list_item_id uuid default null, p_channel text default 'phone')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  k customer.clients := customer.call_client(v_me.tenant_id, p_client_code);
  v_channel text := coalesce(nullif(p_channel, ''), 'phone');
  v_phone text; i customer.call_list_items_all; c customer.calls_all;
begin
  if v_channel not in ('phone', 'whatsapp') then raise exception 'Choose phone or WhatsApp' using errcode = '22023'; end if;
  if k.do_not_call then raise exception 'This client is marked Do not call' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_phone, '')), '') is null then
    select p.phone into v_phone from customer.client_phones p where p.client_id = k.id and p.is_valid
     order by p.kind = 'primary' desc, p.last_seen_at desc limit 1;
  else
    v_phone := coalesce(customer.normalize_phone(customer.unmask_for_client(k.id, btrim(p_phone))), '');
    if not exists (select 1 from customer.client_phones p where p.client_id = k.id and p.phone = v_phone) then
      raise exception 'Choose one of the client''s numbers' using errcode = '22023';
    end if;
  end if;
  if v_phone is null then raise exception 'This client has no number to call' using errcode = '22023'; end if;
  if p_list_item_id is not null then
    select * into i from customer.call_list_items where id = p_list_item_id and tenant_id = v_me.tenant_id for update;
    if i.id is null or i.client_id <> k.id then raise exception 'This client is not on that calling list' using errcode = '22023'; end if;
    if i.assigned_to_user_id is distinct from v_me.id and not public.has_permission('crm.calling_lists') then
      raise exception 'This client is on someone else''s list' using errcode = '42501';
    end if;
    if i.status <> 'pending' then raise exception 'This client is no longer waiting for a call' using errcode = '22023'; end if;
  end if;
  insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, list_id, list_item_id, offer_id, channel)
  values (v_me.tenant_id, k.id, v_phone, 'outbound', v_me.id, v_me.branch_id, i.list_id, i.id, i.offer_id, v_channel)
  returning * into c;
  -- The client leaves the caller's list now (0591); the call waits under "To fill in" until it is saved.
  if i.id is not null then
    update customer.call_list_items_all set last_call_id = c.id, updated_at = now() where id = i.id;
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_started', 'crm', k.id,
          jsonb_build_object('call_code', c.call_code, 'client_code', k.client_code, 'list_item_id', i.id, 'channel', v_channel, 'store', customer.current_book()));
  return jsonb_build_object('call', customer.call_json(c), 'dial', '+' || v_phone);
end $$;

-- Saving the call ends the client's turn on the list, whatever the outcome. A call that did not reach the client and
-- has no follow-up of its own gets one: "Call again" in two hours, for the caller.
create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0591: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

select pg_temp.swap('public.crm_call_save__v2(uuid,jsonb)',
$a$           status = case when v_ok or v_outcome = 'wrong_number' or x.attempts + 1 >= 3 then 'done' else 'pending' end,
           next_attempt_at = case when v_ok or v_outcome = 'wrong_number' or x.attempts + 1 >= 3 then null
                                  else coalesce(v_due, now() + interval '2 hours') end$a$,
$b$           status = 'done', next_attempt_at = null$b$);

select pg_temp.swap('public.crm_call_save__v2(uuid,jsonb)',
$a$  if v_due is not null then
    v_follow := customer.create_follow_up($a$,
$b$  -- 0591: a list call that did not reach the client is tried again through a follow-up, not the list.
  if v_due is null and not v_ok and v_outcome <> 'wrong_number' and c.list_item_id is not null and not v_was_saved then
    v_due := now() + interval '2 hours'; v_kind := 'retry';
  end if;
  if v_due is not null then
    v_follow := customer.create_follow_up($b$);

-- The sheet now opens the moment a call ends, so it may be saved before the phone reports the call: the phone's times
-- and answer still count.
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$      if c.status = 'dialing' then
        update customer.calls_all set device_entry_id = v_entry, status = 'ended', started_at = coalesce(v_started, c.dialed_at),$a$,
$b$      if c.status = 'dialing' or (c.status = 'saved' and c.device_entry_id is null) then
        update customer.calls_all set device_entry_id = v_entry, status = case when c.status = 'saved' then 'saved' else 'ended' end,
               started_at = coalesce(v_started, c.dialed_at),$b$);

-- 4. WhatsApp calls the Android app saw -------------------------------------------------------------------------------
-- An entry: {entry_id, direction, phone, started_at, ended_at, duration_seconds, answered}. A call to or from a number
-- that is not a client is not kept, as for SIM calls. An outgoing one is joined to the WhatsApp call the person started
-- from JewelOS for that client in the last 30 minutes, when there is one.
create function public.crm_call_report_whatsapp__v2(p_entries jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  e jsonb; v_entry text; v_dir text; v_phone text; k customer.clients; c customer.calls_all;
  v_started timestamptz; v_ended timestamptz; v_duration integer; v_answered boolean; v_results jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 50 then
    raise exception 'Send up to 50 calls at a time' using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(p_entries) loop
    v_entry := e ->> 'entry_id';
    if v_entry is null or v_entry !~ '^[A-Za-z0-9_-]{1,100}$' then raise exception 'A call has no valid entry id' using errcode = '22023'; end if;
    v_dir := e ->> 'direction';
    if v_dir is null or v_dir not in ('outbound', 'inbound') then raise exception 'A call has no direction' using errcode = '22023'; end if;
    begin
      v_started := nullif(e ->> 'started_at', '')::timestamptz;
      v_ended := nullif(e ->> 'ended_at', '')::timestamptz;
      v_duration := least(greatest(coalesce(nullif(e ->> 'duration_seconds', '')::integer, 0), 0), 86400);
      v_answered := coalesce((e ->> 'answered')::boolean, v_duration > 0);
    exception when others then raise exception 'A call has unreadable times' using errcode = '22023';
    end;
    if v_started is null or v_started > now() + interval '10 minutes' or v_started < now() - interval '30 days' then v_started := now(); end if;
    if v_ended is not null and (v_ended > now() + interval '10 minutes' or v_ended < now() - interval '30 days') then v_ended := null; end if;
    c := null;
    select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and device_entry_id = v_entry;
    if c.id is null then
      v_phone := customer.normalize_phone(e ->> 'phone');
      k := case when v_phone is null then null else customer.call_client_by_phone(v_me.tenant_id, v_phone) end;
      if k.id is null then
        v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', case when v_phone is null then 'no_number' else 'not_a_client' end);
        continue;
      end if;
      if v_dir = 'outbound' then
        select * into c from customer.calls x
         where x.tenant_id = v_me.tenant_id and x.staff_user_id = v_me.id and x.client_id = k.id and x.channel = 'whatsapp'
           and x.direction = 'outbound' and x.device_entry_id is null and x.dialed_at between v_started - interval '30 minutes' and v_started + interval '2 minutes'
         order by x.dialed_at desc limit 1 for update;
      end if;
      if c.id is not null then
        update customer.calls_all set device_entry_id = v_entry, status = case when status = 'saved' then 'saved' else 'ended' end,
               started_at = v_started, ended_at = v_ended, answered = v_answered, duration_seconds = v_duration, updated_at = now()
         where id = c.id returning * into c;
      else
        insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, device_entry_id, status,
                                    dialed_at, started_at, ended_at, answered, duration_seconds, channel)
        values (v_me.tenant_id, k.id, v_phone, v_dir, v_me.id, v_me.branch_id, v_entry, 'ended',
                v_started, v_started, v_ended, v_answered, v_duration, 'whatsapp')
        returning * into c;
      end if;
      perform customer.call_record_contact(c);
      select * into c from customer.calls_all where id = c.id;
    end if;
    v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'done', 'call_id', c.id,
                                                 'client_code', (select x.client_code from customer.clients_all x where x.id = c.client_id),
                                                 'needs_outcome', c.status <> 'saved' and (c.direction = 'outbound' or coalesce(c.answered, false)));
  end loop;
  return jsonb_build_object('results', v_results);
end $$;

-- 5. Home -------------------------------------------------------------------------------------------------------------
-- The period's dates in the tenant's time zone, as call_scope takes them.
create function customer.call_period(p_me public.user_profiles, p_filters jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := coalesce(p_filters, '{}'::jsonb); v_tz text; v_today date; v_from date; v_to date;
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = p_me.tenant_id;
  v_today := (now() at time zone v_tz)::date;
  case coalesce(nullif(v ->> 'period', ''), 'today')
    when 'today' then v_from := v_today; v_to := v_today;
    when 'yesterday' then v_from := v_today - 1; v_to := v_today - 1;
    when '7d' then v_from := v_today - 6; v_to := v_today;
    when '30d' then v_from := v_today - 29; v_to := v_today;
    when 'range' then
      begin v_from := (v ->> 'from')::date; v_to := (v ->> 'to')::date;
      exception when others then raise exception 'Choose valid dates' using errcode = '22023'; end;
      if v_from is null or v_to is null then raise exception 'Choose valid dates' using errcode = '22023'; end if;
    else raise exception 'Choose a period' using errcode = '22023';
  end case;
  return v || jsonb_build_object('from', v_from, 'to', v_to, 'timezone', v_tz);
end $$;

-- p_filters: {period: today | yesterday | 7d | 30d | range (from, to), team: true for the whole team (Review calls),
-- staff: one person (Review calls)}.
create function public.crm_call_home__v2(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_review boolean := public.has_permission('crm.review_calls');
  v jsonb := customer.call_period(v_me, p_filters); v_staff uuid; v_team boolean; v_from timestamptz; v_to timestamptz; v_now date;
begin
  begin v_staff := nullif(v ->> 'staff', '')::uuid; exception when others then raise exception 'Choose a person' using errcode = '22023'; end;
  v_team := v_review and coalesce((v ->> 'team')::boolean, false) and v_staff is null;
  if not v_review then v_staff := v_me.id;
  elsif not v_team then v_staff := coalesce(v_staff, v_me.id);
  end if;
  v := v || jsonb_build_object('staff', v_staff);
  v_from := (v ->> 'from')::date::timestamp at time zone (v ->> 'timezone');
  v_to := ((v ->> 'to')::date + 1)::timestamp at time zone (v ->> 'timezone');
  v_now := (now() at time zone (v ->> 'timezone'))::date;
  return (with c as (select * from customer.call_scope(v_me, v - 'period' - 'team' - 'timezone')),
    -- Each client's latest call of the period decides where the client stands.
    latest as (select distinct on (client_id) * from c order by client_id, dialed_at desc),
    items as (select i.* from customer.call_list_items i join customer.call_lists l on l.id = i.list_id
               where i.tenant_id = v_me.tenant_id and l.status = 'active' and (v_team or i.assigned_to_user_id = v_staff))
    select jsonb_build_object(
      'period', jsonb_build_object('from', v ->> 'from', 'to', v ->> 'to'), 'can_review', v_review, 'team', v_team, 'staff', v_staff,
      'totals', (select jsonb_build_object(
          'calls', count(*), 'outbound', count(*) filter (where direction = 'outbound'), 'inbound', count(*) filter (where direction = 'inbound'),
          'whatsapp', count(*) filter (where channel = 'whatsapp'),
          'connected', count(*) filter (where answered), 'not_connected', count(*) filter (where answered is not true and status <> 'dialing'),
          'missed', count(*) filter (where direction = 'inbound' and answered is not true),
          'talk_seconds', coalesce(sum(duration_seconds), 0),
          'avg_talk_seconds', coalesce(round(avg(duration_seconds) filter (where answered and duration_seconds > 0)), 0),
          'saved', count(*) filter (where status = 'saved'), 'unsaved', count(*) filter (where status <> 'saved')) from c),
      'customers', (select jsonb_build_object(
          'total', count(*),
          'interested', count(*) filter (where interest in ('hot', 'warm')),
          'in_progress', count(*) filter (where outcome = 'call_back' or interest = 'cold'
                                          or (outcome = 'connected' and interest is null)),
          'won', count(*) filter (where exists (select 1 from customer.interactions_all x where x.client_id = l.client_id and x.archived_at is null
                                                and customer.interaction_kind(x.channel, x.purpose) in ('visit', 'purchase') and x.occurred_at > l.dialed_at)),
          'lost', count(*) filter (where interest = 'not_interested' or outcome = 'wrong_number'),
          'not_reached', count(*) filter (where outcome in ('no_answer', 'busy', 'switched_off', 'not_reachable')),
          'unsaved', count(*) filter (where status <> 'saved')) from latest l),
      'open', jsonb_build_object(
          'allocations', (select count(*) from items i where i.status = 'pending'
                            and not exists (select 1 from customer.calls_all x where x.id = i.last_call_id and x.status <> 'saved')),
          'follow_ups', (select count(*) from customer.follow_ups f where f.tenant_id = v_me.tenant_id and f.status = 'pending'
                           and (v_team or f.assigned_to_user_id = v_staff)
                           and f.due_at < ((v_now + 1)::timestamp at time zone (v ->> 'timezone'))),
          'missed', (select count(*) from customer.calls x where x.tenant_id = v_me.tenant_id and x.direction = 'inbound' and x.answered is not true
                       and (v_team or x.staff_user_id = v_staff) and x.dialed_at > now() - interval '7 days'
                       and not exists (select 1 from customer.calls y where y.client_id = x.client_id and y.direction = 'outbound' and y.dialed_at > x.dialed_at)),
          'unsaved', (select count(*) from customer.calls x where x.tenant_id = v_me.tenant_id and (v_team or x.staff_user_id = v_staff)
                        and x.status <> 'saved' and x.dialed_at > now() - interval '7 days' and x.dialed_at < now() - interval '20 seconds')),
      -- By offer: the period's calls, and the clients still to call now.
      'offers', (select coalesce(jsonb_agg(o order by o ->> 'name'), '[]'::jsonb) from (
          select jsonb_build_object('offer_id', f.id, 'name', f.name,
                   'calls', (select count(*) from c where c.offer_id = f.id),
                   'connected', (select count(*) from c where c.offer_id = f.id and c.answered),
                   'interested', (select count(*) from c where c.offer_id = f.id and c.interest in ('hot', 'warm')),
                   'pending', (select count(*) from items i where i.offer_id = f.id and i.status = 'pending')) as o
            from customer.call_offers f
           where f.tenant_id = v_me.tenant_id
             and (exists (select 1 from c where c.offer_id = f.id) or exists (select 1 from items i where i.offer_id = f.id and i.status = 'pending'))) x),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'calls', n, 'connected', m) order by d), '[]'::jsonb) from (
                 select (dialed_at at time zone (v ->> 'timezone'))::date as d, count(*) as n, count(*) filter (where answered) as m from c group by 1) x)));
end $$;

-- 6. Allocations ------------------------------------------------------------------------------------------------------
-- p_filters: {q (name, Client ID or the last digits), list, offer, staff (people who manage, upload or review lists)}.
create function public.crm_call_allocations__v2(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v jsonb := coalesce(p_filters, '{}'::jsonb); v_staff uuid; v_list uuid; v_offer uuid;
  v_q text := nullif(btrim(coalesce(v ->> 'q', '')), ''); v_digits text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  begin
    v_staff := nullif(v ->> 'staff', '')::uuid; v_list := nullif(v ->> 'list', '')::uuid; v_offer := nullif(v ->> 'offer', '')::uuid;
  exception when others then raise exception 'Choose a valid filter' using errcode = '22023';
  end;
  if v_staff is not null and v_staff <> v_me.id and not (public.has_permission('crm.calling_lists') or public.has_permission('crm.upload_calls')
                                                         or public.has_permission('crm.review_calls')) then
    raise exception 'You see only the clients given to you' using errcode = '42501';
  end if;
  v_staff := coalesce(v_staff, v_me.id);
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  return (with i as (
      select x.*, l.name as list_name, l.created_at as list_created from customer.call_list_items x join customer.call_lists l on l.id = x.list_id
        join customer.clients_all k on k.id = x.client_id
       where x.tenant_id = v_me.tenant_id and x.assigned_to_user_id = v_staff and x.status = 'pending' and l.status = 'active'
         and customer.franchise_visible(k.franchise_group_id)
         and not exists (select 1 from customer.calls_all c where c.id = x.last_call_id and c.status <> 'saved')
         and (v_list is null or x.list_id = v_list) and (v_offer is null or x.offer_id = v_offer)
         and (v_q is null or k.client_code = upper(v_q) or k.primary_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
              or (length(v_digits) >= 4 and exists (select 1 from customer.client_phones_all p where p.client_id = k.id and p.phone like '%' || v_digits))))
    select jsonb_build_object(
      'total', (select count(*) from i),
      'rows', (select coalesce(jsonb_agg(customer.call_item_json(a)
                                  || jsonb_build_object('list_name', y.list_name, 'added_at', y.created_at,
                                       'added_by_name', (select u.employee_name from public.user_profiles u where u.id = y.added_by))
                                  order by y.list_created, y.position, y.created_at), '[]'::jsonb)
                 from (select * from i order by list_created, position, created_at offset v_offset limit v_limit) y
                 join customer.call_list_items_all a on a.id = y.id),
      'lists', (select coalesce(jsonb_agg(jsonb_build_object('id', z.list_id, 'name', z.list_name, 'pending', z.n) order by z.list_name), '[]'::jsonb)
                  from (select list_id, list_name, count(*) as n from i group by 1, 2) z),
      'unsaved', (select coalesce(jsonb_agg(customer.call_json(row(c.*)::customer.calls_all) order by c.dialed_at desc), '[]'::jsonb) from (
                    select * from customer.calls c where c.tenant_id = v_me.tenant_id and c.staff_user_id = v_staff and c.status <> 'saved'
                       and c.dialed_at > now() - interval '7 days' and c.dialed_at < now() - interval '20 seconds'
                     order by c.dialed_at desc limit 20) c)));
end $$;

-- 7. Follow-ups ---------------------------------------------------------------------------------------------------------
-- p_when: due (overdue and today), upcoming, all. The person's own pending follow-ups.
create function public.crm_call_follow_ups__v2(p_when text default 'due', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls'); v_tz text; v_end_today timestamptz; v_start_today timestamptz;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if coalesce(p_when, 'due') not in ('due', 'upcoming', 'all') then raise exception 'Choose which follow-ups' using errcode = '22023'; end if;
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = v_me.tenant_id;
  v_start_today := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
  v_end_today := v_start_today + interval '1 day';
  return (with f as (
      select f.*, k.client_code, k.primary_name, k.city, k.do_not_call from customer.follow_ups f join customer.clients_all k on k.id = f.client_id
       where f.tenant_id = v_me.tenant_id and f.assigned_to_user_id = v_me.id and f.status = 'pending'
         and customer.franchise_visible(k.franchise_group_id))
    select jsonb_build_object(
      'counts', (select jsonb_build_object('overdue', count(*) filter (where due_at < v_start_today),
                                           'today', count(*) filter (where due_at >= v_start_today and due_at < v_end_today),
                                           'upcoming', count(*) filter (where due_at >= v_end_today)) from f),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'code', y.follow_up_code, 'kind', y.kind, 'due_at', y.due_at, 'reason', y.reason,
                                   'overdue', y.due_at < v_start_today,
                                   'client', jsonb_build_object('code', y.client_code, 'name', y.primary_name, 'city', y.city, 'do_not_call', y.do_not_call,
                                     'phone', (select p.phone from customer.client_phones_all p where p.client_id = y.client_id and p.is_valid
                                                order by p.kind = 'primary' desc, p.last_seen_at desc limit 1)))
                                 order by y.due_at, y.id), '[]'::jsonb)
                 from (select * from f where p_when = 'all' or (p_when = 'due' and due_at < v_end_today) or (p_when = 'upcoming' and due_at >= v_end_today)
                        order by due_at, id offset v_offset limit v_limit) y)));
end $$;

-- 8. Dial pad ----------------------------------------------------------------------------------------------------------
-- p_mode: lookup (who has the number), call (start a call; with p_name a number that is not a client becomes one),
-- log (a call received where JewelOS cannot see calls: an iPhone, a computer, a WhatsApp call on an iPhone).
create function public.crm_call_dial__v2(p_phone text, p_name text default null, p_mode text default 'lookup', p_channel text default 'phone')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_phone text := customer.normalize_phone(p_phone); v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_channel text := coalesce(nullif(p_channel, ''), 'phone'); k customer.clients; v_franchise uuid; v_created boolean := false; c customer.calls_all;
begin
  if coalesce(p_mode, '') not in ('lookup', 'call', 'log') then raise exception 'Choose what to do with the number' using errcode = '22023'; end if;
  if v_channel not in ('phone', 'whatsapp') then raise exception 'Choose phone or WhatsApp' using errcode = '22023'; end if;
  if v_phone is null then raise exception 'Type a valid mobile number' using errcode = '22023'; end if;
  if length(v_name) > 120 then raise exception 'Keep the name under 120 characters' using errcode = '22023'; end if;
  k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
  if k.id is null and p_mode <> 'lookup' and v_name is not null then
    select b.franchise_group_id into v_franchise from public.branches b where b.id = v_me.branch_id;
    perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
    perform customer.find_or_create_client(v_me.tenant_id, v_phone, v_name, 'app_call', now(), '{}', null, v_me.id);
    perform set_config('customer.current_franchise', '', true);
    k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
    v_created := k.id is not null;
    if v_created then
      insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
      values (v_me.tenant_id, v_me.id, 'crm_call_client_created', 'crm', k.id, jsonb_build_object('client_code', k.client_code, 'store', customer.current_book()));
    end if;
  end if;
  if k.id is null then return jsonb_build_object('found', false); end if;
  if p_mode = 'lookup' then
    return jsonb_build_object('found', true, 'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'city', k.city,
             'do_not_call', k.do_not_call, 'last_contacted_at', k.last_contacted_at));
  end if;
  if p_mode = 'call' then
    return public.crm_call_start__v2(k.client_code, v_phone, null, v_channel) || jsonb_build_object('found', true, 'created', v_created);
  end if;
  -- Logged by the person who took it, so it was answered.
  insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, status, channel, started_at, answered)
  values (v_me.tenant_id, k.id, v_phone, 'inbound', v_me.id, v_me.branch_id, 'ended', v_channel, now(), true)
  returning * into c;
  perform customer.call_record_contact(c);
  select * into c from customer.calls_all where id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_logged', 'crm', k.id, jsonb_build_object('call_code', c.call_code, 'channel', v_channel, 'store', customer.current_book()));
  return jsonb_build_object('found', true, 'created', v_created, 'call', customer.call_json(c));
end $$;

-- 9. Team ----------------------------------------------------------------------------------------------------------------
-- Per person: clients assigned in the period, called (list clients called in the period), pending now, calls,
-- connected, not connected, interested, talk time, WhatsApp, missed, not filled in, follow-ups due, last call.
create function public.crm_call_team__v2(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.review_calls');
  v jsonb := customer.call_period(v_me, p_filters); v_from timestamptz; v_to timestamptz; v_offer uuid; v_end_today timestamptz;
begin
  begin v_offer := nullif(v ->> 'offer', '')::uuid; exception when others then raise exception 'Choose an offer' using errcode = '22023'; end;
  v_from := (v ->> 'from')::date::timestamp at time zone (v ->> 'timezone');
  v_to := ((v ->> 'to')::date + 1)::timestamp at time zone (v ->> 'timezone');
  v_end_today := ((now() at time zone (v ->> 'timezone'))::date + 1)::timestamp at time zone (v ->> 'timezone');
  return (with c as (select * from customer.call_scope(v_me, (v - 'period' - 'timezone' - 'staff'))),
    i as (select x.* from customer.call_list_items x join customer.call_lists l on l.id = x.list_id
           where x.tenant_id = v_me.tenant_id and l.status <> 'closed' and (v_offer is null or x.offer_id = v_offer)),
    people as (select staff_user_id as id from c union select assigned_to_user_id from i where assigned_to_user_id is not null
                 and (status = 'pending' or (created_at >= v_from and created_at < v_to))),
    per_person as (select p.id, u.employee_name as name,
        (select count(*) from i where i.assigned_to_user_id = p.id and i.created_at >= v_from and i.created_at < v_to) as assigned,
        (select count(distinct c.list_item_id) from c where c.staff_user_id = p.id and c.list_item_id is not null) as called,
        (select count(*) from i where i.assigned_to_user_id = p.id and i.status = 'pending') as pending,
        (select count(*) from c where c.staff_user_id = p.id) as calls,
        (select count(*) from c where c.staff_user_id = p.id and c.answered) as connected,
        (select count(*) from c where c.staff_user_id = p.id and c.answered is not true and c.status <> 'dialing') as not_connected,
        (select count(*) from c where c.staff_user_id = p.id and c.interest in ('hot', 'warm')) as interested,
        (select coalesce(sum(c.duration_seconds), 0) from c where c.staff_user_id = p.id) as talk_seconds,
        (select count(*) from c where c.staff_user_id = p.id and c.channel = 'whatsapp') as whatsapp,
        (select count(*) from c where c.staff_user_id = p.id and c.direction = 'inbound' and c.answered is not true) as missed,
        (select count(*) from c where c.staff_user_id = p.id and c.status <> 'saved') as unsaved,
        (select count(*) from customer.follow_ups f where f.tenant_id = v_me.tenant_id and f.assigned_to_user_id = p.id and f.status = 'pending' and f.due_at < v_end_today) as follow_ups_due,
        (select max(c.dialed_at) from c where c.staff_user_id = p.id) as last_call_at
      from people p join public.user_profiles u on u.id = p.id)
    select jsonb_build_object('period', jsonb_build_object('from', v ->> 'from', 'to', v ->> 'to'),
      'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.name, r.id), '[]'::jsonb) from per_person r),
      'totals', (select jsonb_build_object('assigned', coalesce(sum(assigned), 0), 'called', coalesce(sum(called), 0), 'pending', coalesce(sum(pending), 0),
                   'calls', coalesce(sum(calls), 0), 'connected', coalesce(sum(connected), 0), 'not_connected', coalesce(sum(not_connected), 0),
                   'interested', coalesce(sum(interested), 0), 'talk_seconds', coalesce(sum(talk_seconds), 0), 'whatsapp', coalesce(sum(whatsapp), 0),
                   'missed', coalesce(sum(missed), 0), 'unsaved', coalesce(sum(unsaved), 0), 'follow_ups_due', coalesce(sum(follow_ups_due), 0)) from per_person)));
end $$;

-- 10. What the screens may show --------------------------------------------------------------------------------------
create or replace function public.crm_call_options__v2()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); v_staff boolean;
begin
  v_staff := public.has_permission('crm.calling_lists') or public.has_permission('crm.review_calls') or public.has_permission('crm.upload_calls');
  return jsonb_build_object(
    'can_make', public.has_permission('crm.make_calls'), 'can_manage', public.has_permission('crm.calling_lists'),
    'can_review', public.has_permission('crm.review_calls'), 'can_upload', public.has_permission('crm.upload_calls'),
    'can_insights', public.has_permission('crm.call_insights'), 'can_export', public.has_permission('crm.export_calls'),
    'can_open_clients', public.has_permission('crm.view'), 'me', v_me.id,
    'staff', case when v_staff then
               (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name, u.id), '[]'::jsonb)
                  from public.user_profiles u where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active')
             else '[]'::jsonb end,
    'forms', case when public.has_permission('crm.calling_lists') then
               (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb)
                  from public.form_templates t where t.tenant_id = v_me.tenant_id and t.lifecycle = 'published' and t.archived_at is null)
             else '[]'::jsonb end,
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.created_at desc), '[]'::jsonb)
                 from customer.call_offers o where o.tenant_id = v_me.tenant_id and o.active));
end $$;

-- 11. Entries for both CRMs (as 0590) --------------------------------------------------------------------------------------
do $$
declare r record; v_args text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('crm_call_report_whatsapp__v2', 'crm_call_home__v2', 'crm_call_allocations__v2', 'crm_call_follow_ups__v2',
                                'crm_call_dial__v2', 'crm_call_team__v2') order by p.proname loop
    v_args := (select coalesce(string_agg('$' || g, ', ' order by g), '') from generate_series(1, r.pronargs) g);
    foreach v_store in array array['v2', 'v1'] loop
      v_name := 'crm_' || v_store || '_call_' || substring(r.proname from '^crm_call_(.+)__v2$');
      v_switch := case when v_store = 'v2' then E'  perform set_config(''customer.book'', ''v2'', true);\n'
                       else E'  perform set_config(''customer.crm'', ''v1'', true); perform set_config(''customer.book'', ''main'', true);\n' end;
      v_back := 'perform set_config(''customer.book'', coalesce(v_book, ''''), true);'
             || case when v_store = 'v1' then ' perform set_config(''customer.crm'', '''', true);' else '' end;
      v_body := 'declare v_book text := current_setting(''customer.book'', true); v_result jsonb;' || E'\nbegin\n'
        || v_switch
        || E'  begin\n'
        || format(E'    perform customer.count_access(%L);\n', v_name)
        || format(E'    v_result := public.%I(%s);\n', r.proname, v_args)
        || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n'
        || '    ' || v_back || E'\n'
        || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n', v_name)
        || E'  end;\n'
        || '  ' || v_back || E'\n'
        || E'  return customer.mask_out(v_result, customer.typed_phones(array[]::text[]));\n'
        || 'end';
      execute format('create function public.%I(%s) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L',
                     v_name, r.args, v_body);
      execute format('revoke all on function public.%I(%s) from public, anon', v_name, r.idargs);
      execute format('grant execute on function public.%I(%s) to authenticated', v_name, r.idargs);
      n := n + 1;
    end loop;
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.proname, r.idargs);
  end loop;
  if n <> 12 then raise exception '0591: % calling entries were made, expected 12', n; end if;
end $$;

revoke all on function public.crm_call_options__v2(), public.crm_call_start__v2(text, text, uuid, text), public.crm_call_save__v2(uuid, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function customer.call_actor(text), customer.call_recording_allowed(customer.calls_all), customer.call_next_item(uuid, uuid),
  customer.call_period(public.user_profiles, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.call_recording_object_writable(text), public.call_recording_object_readable(text) from public, anon;
grant execute on function public.call_recording_object_writable(text), public.call_recording_object_readable(text) to authenticated;

notify pgrst, 'reload schema';
