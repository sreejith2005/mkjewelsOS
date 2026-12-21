-- 0592: every phone call in the caller's own Call log (owner 2026-12-21, docs/CALLING.md "Every call on the phone").
--
-- The owner's tests: a call to a client dialled from the phone's own dialler was not logged, and a call between two
-- users (Sanket Kadam calling Sreejith) showed in neither person's Call log. The owner wants Calls to show every call
-- on the phone, like the phone's own history: outgoing (answered or not), incoming, missed and rejected.
--
-- With "Log all calls" on, the Android app reports every call, the ones dialled from the phone's own dialler too:
--   * A call with a client is kept as before: on the client's Timeline, with its recording, waiting for its sheet.
--   * A call with any other number is kept in the caller's own Call log only, as Salestrail keeps unmatched calls in
--     its own dashboard: named by the JewelOS user who has the number ("JewelOS: Sanket Kadam"), else by the number. It
--     has no Timeline, no recording is uploaded, no sheet is asked for, and nobody else sees it, not even people who
--     review calls. "Save as client" makes the number a CRM V1 client, and the call then counts like any other.
--   * A call the person rejected is marked rejected (Missed and Rejected in the Call log).
-- WhatsApp: opening WhatsApp no longer logs a call by itself (a chat opened only to send a message showed as
-- "Called on WhatsApp"). The app asks what happened when the person comes back, and a call the Android app saw in
-- WhatsApp's notifications is logged by itself. crm_call_whatsapp_open gives the number to open WhatsApp with.
-- A browser or an iPhone cannot see the phone's calls (Runo and Salestrail have the same limit on iOS): there a call
-- made from Calls is logged, and other calls are added with "Log a call".
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0592: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. A call may have no client; a rejected call says so ---------------------------------------------------------------
alter table customer.calls_all alter column client_id drop not null;
alter table customer.calls_all add column rejected boolean not null default false;
create index calls_unmatched_idx on customer.calls_all (staff_user_id, dialed_at desc) where client_id is null;
create or replace view customer.calls as select * from customer.calls_all where book = (select customer.current_book()) with local check option;

-- The JewelOS user who has a number (personal or work mobile), for naming a call with a colleague.
create function customer.call_staff_name(p_tenant uuid, p_phone text) returns text
language sql stable security definer set search_path = '' as $$
  select min(u.employee_name) from public.user_profiles u
   where u.tenant_id = p_tenant and u.account_status::text = 'active' and p_phone is not null
     and (customer.normalize_phone(u.personal_mobile) = p_phone or customer.normalize_phone(u.official_mobile) = p_phone);
$$;

-- 2. A call as the screens see it: `client` is null for a number that is not a client, and `contact` names it ----------
create or replace function customer.call_json(c customer.calls_all) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'code', c.call_code, 'direction', c.direction, 'status', c.status, 'phone', c.phone, 'channel', c.channel,
    'rejected', c.rejected,
    'client', case when k.id is not null then jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'do_not_call', k.do_not_call) end,
    'contact', case when k.id is null then jsonb_build_object('staff', s.name) end,
    'staff', u.employee_name, 'staff_id', c.staff_user_id,
    'dialed_at', c.dialed_at, 'started_at', c.started_at, 'ended_at', c.ended_at,
    'answered', c.answered, 'duration_seconds', c.duration_seconds,
    'recording_status', c.recording_status, 'recording_path', case when c.recording_status = 'uploaded' then c.recording_path end,
    'outcome', c.outcome, 'interest', c.interest, 'outcome_label', customer.call_outcome_label(c.outcome, c.interest),
    'device_outcome', customer.call_device_outcome(c), 'notes', c.notes, 'saved_at', c.saved_at,
    'offer', (select jsonb_build_object('id', o.id, 'name', o.name) from customer.call_offers_all o where o.id = c.offer_id),
    'interaction_code', (select i.interaction_code from customer.interactions_all i where i.id = c.interaction_id),
    'follow_up', (select jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status)
                    from customer.follow_ups_all f where f.id = c.follow_up_id),
    'list', (select jsonb_build_object('id', l.id, 'code', l.list_code, 'name', l.name, 'form_template_id', l.form_template_id,
                                       'form_name', (select t.name from public.form_templates t where t.id = l.form_template_id))
               from customer.call_lists_all l where l.id = c.list_id),
    'list_item_id', c.list_item_id, 'form_submission_id', c.form_submission_id)
    from (select 1) one
    left join customer.clients_all k on k.id = c.client_id
    left join public.user_profiles u on u.id = c.staff_user_id
    left join lateral (select customer.call_staff_name(c.tenant_id, c.phone) as name where c.client_id is null) s on true;
$$;

-- 3. Who sees which call: a client's call as before; a call with another number only its own person ----------------
create or replace function customer.call_scope(p_me public.user_profiles, p_filters jsonb)
returns setof customer.calls language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := coalesce(p_filters, '{}'::jsonb); v_tz text; v_from timestamptz; v_to timestamptz; v_staff uuid; v_list uuid; v_offer uuid;
  v_review boolean := public.has_permission('crm.review_calls'); v_q text := nullif(btrim(coalesce(v ->> 'q', '')), '');
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = p_me.tenant_id;
  begin
    v_from := coalesce(nullif(v ->> 'from', '')::date, (now() at time zone v_tz)::date - 6)::timestamp at time zone v_tz;
    v_to := (coalesce(nullif(v ->> 'to', '')::date, (now() at time zone v_tz)::date) + 1)::timestamp at time zone v_tz;
    v_staff := nullif(v ->> 'staff', '')::uuid;
    v_list := nullif(v ->> 'list', '')::uuid;
    v_offer := nullif(v ->> 'offer', '')::uuid;
  exception when others then raise exception 'Choose valid dates' using errcode = '22023';
  end;
  if v_to <= v_from then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if v_to - v_from > interval '370 days' then raise exception 'Choose up to one year' using errcode = '22023'; end if;
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  return query
    select c.* from customer.calls c left join customer.clients_all k on k.id = c.client_id
     where c.tenant_id = p_me.tenant_id and c.dialed_at >= v_from and c.dialed_at < v_to
       and ((k.id is not null and customer.franchise_visible(k.franchise_group_id) and (v_review or c.staff_user_id = p_me.id))
            or (c.client_id is null and c.staff_user_id = p_me.id))
       and (v_staff is null or c.staff_user_id = v_staff)
       and (v_list is null or c.list_id = v_list)
       and (v_offer is null or c.offer_id = v_offer)
       and (coalesce(v ->> 'clients', '') <> 'only' or c.client_id is not null)
       and (nullif(v ->> 'channel', '') is null or c.channel = v ->> 'channel')
       and (nullif(v ->> 'direction', '') is null or c.direction = v ->> 'direction'
            or (v ->> 'direction' = 'missed' and c.direction = 'inbound' and c.answered is not true)
            or (v ->> 'direction' = 'rejected' and c.direction = 'inbound' and c.rejected))
       and (nullif(v ->> 'outcome', '') is null or c.outcome = v ->> 'outcome'
            or (v ->> 'outcome' = 'unsaved' and c.status <> 'saved' and c.client_id is not null))
       and (coalesce(v ->> 'recording', '') <> 'yes' or c.recording_status = 'uploaded')
       and (v_q is null or k.client_code = upper(v_q) or k.primary_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
            or (length(regexp_replace(v_q, '\D', '', 'g')) >= 4 and c.phone like '%' || regexp_replace(v_q, '\D', '', 'g')));
end $$;

-- A call with no client has no Timeline contact.
select pg_temp.swap('customer.call_record_contact(customer.calls_all)',
$a$begin
  if c.list_id is not null then$a$,
$b$begin
  if c.client_id is null then return null; end if;
  if c.list_id is not null then$b$);

-- 4. The phone's report keeps every call ---------------------------------------------------------------------------------
-- An outgoing call with a JewelOS call id is that call; without one it was dialled from the phone's own dialler.
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$    if v_dir = 'outbound' then
      begin v_call := (e ->> 'call_id')::uuid;$a$,
$b$    if v_dir = 'outbound' and nullif(e ->> 'call_id', '') is not null then
      begin v_call := (e ->> 'call_id')::uuid;$b$);
-- A number that is not a client is kept for the caller alone (a number the phone did not give is not).
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$        if k.id is null then
          -- Not a client: nothing is kept, not even the number.
          v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'not_a_client');
          continue;
        end if;$a$,
$b$        if v_phone is null then
          v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'no_number');
          continue;
        end if;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$        values (v_me.tenant_id, k.id, v_phone, 'inbound', v_me.id,$a$,
$b$        values (v_me.tenant_id, k.id, v_phone, v_dir, v_me.id,$b$);
-- Rejected; and the recording only of a client's call (another call's recording never leaves the phone).
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$    -- The recording: once per call. A call without one says so, so the screens stop waiting.
    if c.recording_status = 'none' then$a$,
$b$    if coalesce((e ->> 'rejected')::boolean, false) and c.direction = 'inbound' and not c.rejected then
      update customer.calls_all set rejected = true, answered = false, updated_at = now() where id = c.id returning * into c;
    end if;
    -- The recording: once per call. A call without one says so, so the screens stop waiting.
    if c.recording_status = 'none' and c.client_id is not null then$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$                                                 'needs_outcome', c.status <> 'saved');$a$,
$b$                                                 'needs_outcome', c.status <> 'saved' and c.client_id is not null);$b$);

-- WhatsApp calls the app saw: the same rule.
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)',
$a$      if k.id is null then
        v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', case when v_phone is null then 'no_number' else 'not_a_client' end);
        continue;
      end if;
      if v_dir = 'outbound' then$a$,
$b$      if v_phone is null then
        v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'no_number');
        continue;
      end if;
      if v_dir = 'outbound' and k.id is not null then$b$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)',
$a$'needs_outcome', c.status <> 'saved' and (c.direction = 'outbound' or coalesce(c.answered, false)));$a$,
$b$'needs_outcome', c.status <> 'saved' and c.client_id is not null and (c.direction = 'outbound' or coalesce(c.answered, false)));$b$);

-- 5. The sheet of a call with no client keeps no follow-up (it has no client to follow up) ---------------------------
select pg_temp.swap('public.crm_call_save__v2(uuid,jsonb)',
$a$  -- 0591: a list call that did not reach the client$a$,
$b$  if c.client_id is null then v_due := null; end if;
  -- 0591: a list call that did not reach the client$b$);

-- One call: its person, someone who reviews calls (a client's call in their franchises), never another person's
-- call with a number that is not a client.
create or replace function public.crm_call_get__v2(p_call_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); c customer.calls_all;
begin
  select * into c from customer.calls x where x.id = p_call_id and x.tenant_id = v_me.tenant_id;
  if c.id is null
     or (c.client_id is null and c.staff_user_id <> v_me.id)
     or (c.client_id is not null and ((c.staff_user_id <> v_me.id and not public.has_permission('crm.review_calls'))
         or not exists (select 1 from customer.clients k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id)))) then
    raise exception 'Call not found' using errcode = 'P0002';
  end if;
  return customer.call_json(c);
end $$;

create or replace function public.call_recording_object_readable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); c customer.calls_all;
begin
  if v_me.id is null then return false; end if;
  select * into c from customer.calls_all x where x.recording_path = p_name and x.tenant_id = v_me.tenant_id;
  if c.id is null or c.client_id is null or c.recording_status <> 'uploaded' or not customer.call_recording_allowed(c) then return false; end if;
  if c.staff_user_id <> v_me.id and not public.has_permission('crm.review_calls') then return false; end if;
  return exists (select 1 from customer.clients_all k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id));
end $$;

-- 6. "To fill in" and the numbers count clients' calls ------------------------------------------------------------------
select pg_temp.swap('public.crm_call_allocations__v2(jsonb,integer,integer)',
$a$c.staff_user_id = v_staff and c.status <> 'saved'$a$,
$b$c.staff_user_id = v_staff and c.status <> 'saved' and c.client_id is not null$b$);
select pg_temp.swap('public.crm_call_home__v2(jsonb)',
$a$    latest as (select distinct on (client_id) * from c order by client_id, dialed_at desc),$a$,
$b$    latest as (select distinct on (client_id) * from c where client_id is not null order by client_id, dialed_at desc),$b$);
select pg_temp.swap('public.crm_call_home__v2(jsonb)',
$a$                        and x.status <> 'saved' and x.dialed_at > now() - interval '7 days'$a$,
$b$                        and x.status <> 'saved' and x.client_id is not null and x.dialed_at > now() - interval '7 days'$b$);
select pg_temp.swap('public.crm_call_home__v2(jsonb)',
$a$'saved', count(*) filter (where status = 'saved'), 'unsaved', count(*) filter (where status <> 'saved')) from c),$a$,
$b$'saved', count(*) filter (where status = 'saved'), 'unsaved', count(*) filter (where status <> 'saved' and client_id is not null),
          'not_clients', count(*) filter (where client_id is null), 'rejected', count(*) filter (where rejected)) from c),$b$);
select pg_temp.swap('public.crm_call_team__v2(jsonb)',
$a$(select count(*) from c where c.staff_user_id = p.id and c.status <> 'saved') as unsaved,$a$,
$b$(select count(*) from c where c.staff_user_id = p.id and c.status <> 'saved' and c.client_id is not null) as unsaved,$b$);

-- 7. New entries ----------------------------------------------------------------------------------------------------
-- "Save as client": the number of the person's own call becomes a CRM V1 client, and the call is on its Timeline.
create function public.crm_call_make_client__v2(p_call_id uuid, p_name text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_name text := nullif(btrim(coalesce(p_name, '')), ''); c customer.calls_all; k customer.clients; v_franchise uuid;
begin
  if v_name is null or length(v_name) > 120 then raise exception 'Type the client''s name (up to 120 characters)' using errcode = '22023'; end if;
  select * into c from customer.calls where id = p_call_id and tenant_id = v_me.tenant_id and staff_user_id = v_me.id for update;
  if c.id is null then raise exception 'Call not found' using errcode = 'P0002'; end if;
  if c.client_id is null then
    k := customer.call_client_by_phone(v_me.tenant_id, c.phone);
    if k.id is null then
      select b.franchise_group_id into v_franchise from public.branches b where b.id = v_me.branch_id;
      perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
      perform customer.find_or_create_client(v_me.tenant_id, c.phone, v_name, 'app_call', coalesce(c.started_at, c.dialed_at), '{}', null, v_me.id);
      perform set_config('customer.current_franchise', '', true);
      k := customer.call_client_by_phone(v_me.tenant_id, c.phone);
      if k.id is null then raise exception 'The number could not be saved as a client' using errcode = '22023'; end if;
      insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
      values (v_me.tenant_id, v_me.id, 'crm_call_client_created', 'crm', k.id, jsonb_build_object('client_code', k.client_code, 'call_code', c.call_code));
    end if;
    update customer.calls_all set client_id = k.id, updated_at = now() where id = c.id returning * into c;
    perform customer.call_record_contact(c);
    select * into c from customer.calls_all where id = c.id;
  end if;
  return customer.call_json(c);
end $$;

-- WhatsApp opens on a client's number without logging a call: what happened is asked when the person comes back.
create function public.crm_call_whatsapp_open__v2(p_client_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  k customer.clients := customer.call_client(v_me.tenant_id, p_client_code); v_phone text;
begin
  if k.do_not_call then raise exception 'This client is marked Do not call' using errcode = '22023'; end if;
  select p.phone into v_phone from customer.client_phones p where p.client_id = k.id and p.is_valid
   order by p.kind = 'primary' desc, p.last_seen_at desc limit 1;
  if v_phone is null then raise exception 'This client has no number' using errcode = '22023'; end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_whatsapp_opened', 'crm', k.id, jsonb_build_object('client_code', k.client_code, 'store', customer.current_book()));
  return jsonb_build_object('dial', '+' || v_phone, 'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name));
end $$;

-- "Log a call" also takes a call the person made outside JewelOS (p_mode log_out).
select pg_temp.swap('public.crm_call_dial__v2(text,text,text,text)',
$a$  if coalesce(p_mode, '') not in ('lookup', 'call', 'log') then$a$,
$b$  if coalesce(p_mode, '') not in ('lookup', 'call', 'log', 'log_out') then$b$);
select pg_temp.swap('public.crm_call_dial__v2(text,text,text,text)',
$a$  values (v_me.tenant_id, k.id, v_phone, 'inbound', v_me.id, v_me.branch_id, 'ended', v_channel, now(), true)$a$,
$b$  values (v_me.tenant_id, k.id, v_phone, case when p_mode = 'log_out' then 'outbound' else 'inbound' end, v_me.id, v_me.branch_id, 'ended', v_channel, now(), true)$b$);

do $$
declare r record; v_args text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('crm_call_make_client__v2', 'crm_call_whatsapp_open__v2') order by p.proname loop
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
  if n <> 4 then raise exception '0592: % calling entries were made, expected 4', n; end if;
end $$;

revoke all on function public.crm_call_report__v2(jsonb), public.crm_call_report_whatsapp__v2(jsonb), public.crm_call_save__v2(uuid, jsonb),
  public.crm_call_get__v2(uuid), public.crm_call_allocations__v2(jsonb, integer, integer), public.crm_call_home__v2(jsonb),
  public.crm_call_team__v2(jsonb), public.crm_call_dial__v2(text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function customer.call_json(customer.calls_all), customer.call_scope(public.user_profiles, jsonb),
  customer.call_record_contact(customer.calls_all), customer.call_staff_name(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.call_recording_object_readable(text) from public, anon;
grant execute on function public.call_recording_object_readable(text) to authenticated;

notify pgrst, 'reload schema';
