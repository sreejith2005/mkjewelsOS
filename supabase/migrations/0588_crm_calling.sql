-- 0588: JewelOS Calling (owner brief 2026-12-19, docs/CALLING.md).
--
-- Staff call clients from the JewelOS Android app over their own SIM, the way Runo and SalesMax work:
--
--   * Call: a Client 360, a calling list or the caller's queue starts a call (crm_*_call_start). The app dials the
--     number from the phone's own SIM. The number goes to the phone, which must dial it, so starting a call needs
--     "Make calls" (crm.make_calls) and is audited; the page itself still shows numbers masked (0557).
--   * Call log and recording: when the call ends the app reads Android's call log (answered, talk time) and the
--     file the phone's own call recorder saved, and reports it (crm_*_call_report). Every reported call is a
--     contact on the client's Timeline at once (source app_call), answered or not. A recording goes to the private
--     call-recordings bucket through a signed upload URL; only the caller and people with "Review calls"
--     (crm.review_calls) can play it.
--   * After-call sheet: outcome, interest, notes and the next follow-up (crm_*_call_save) update that contact. A
--     follow-up is a task for the caller (0563/0566 triggers). A calling list may also ask for a Forms Library
--     form; its submission is linked to the call.
--   * Calling lists (crm.calling_lists): clients assigned to callers; the caller's queue moves to the next client
--     after each saved call (auto-dial on the phone). Not reached: tried again later, at most three times.
--   * Incoming calls: when the caller switches it on in the app, calls from numbers that are clients of the CRM are
--     logged too (and missed calls, to call back). A number that is not a client is not stored.
--   * Dashboard (crm.review_calls): calls, connect rate, talk time per person, outcomes, and the call log.
--
-- Two CRMs (0566): one body per function, public.crm_call_<name>__v2, run by crm_v2_call_<name> in CRM V2 and by
-- crm_v1_call_<name> in the main client database. Both wrappers mask numbers (0557). The tables follow 0535:
-- customer.<table>_all with `book`, and a view of the current store.
set search_path = public, extensions;

-- 1. Permissions -----------------------------------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('crm.make_calls', 'action', null, '{super_admin,admin,manager,crm}', 1620),
('crm.calling_lists', 'action', null, '{super_admin,admin,manager}', 1630),
('crm.review_calls', 'action', null, '{super_admin,admin,manager}', 1640);
-- permission-catalog:end

insert into customer.sources (source, source_rank, label) values ('app_call', 4, 'JewelOS call')
on conflict (source) do nothing;

-- 2. Tables -----------------------------------------------------------------------------------------------------------
create sequence customer.call_list_code_seq start 1001;
create sequence customer.call_code_seq start 100001;

create table customer.call_lists_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book() check (book in ('main', 'v2')),
  list_code text not null default 'MKCL-' || nextval('customer.call_list_code_seq'),
  name text not null check (length(btrim(name)) between 1 and 120),
  purpose text not null default 'follow_up' check (purpose in ('enquiry', 'offer', 'exhibition', 'birthday', 'anniversary', 'follow_up', 'not_bought', 'referral', 'other')),
  form_template_id uuid references public.form_templates(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  notes text check (notes is null or length(notes) <= 500),
  created_by uuid references public.user_profiles(id),
  updated_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, list_code)
);
create index call_lists_tenant_idx on customer.call_lists_all (tenant_id, book, status, created_at desc);

create table customer.call_list_items_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book() check (book in ('main', 'v2')),
  list_id uuid not null references customer.call_lists_all(id) on delete cascade,
  client_id uuid not null references customer.clients_all(id),
  assigned_to_user_id uuid references public.user_profiles(id),
  position integer not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  last_call_id uuid,
  last_outcome text,
  next_attempt_at timestamptz,
  skip_reason text check (skip_reason is null or length(skip_reason) <= 300),
  added_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (list_id, client_id)
);
create index call_list_items_queue_idx on customer.call_list_items_all (assigned_to_user_id, status, next_attempt_at, position);
create index call_list_items_list_idx on customer.call_list_items_all (list_id, status, position);

create table customer.calls_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book() check (book in ('main', 'v2')),
  call_code text not null default 'MKCALL-' || nextval('customer.call_code_seq'),
  client_id uuid not null references customer.clients_all(id),
  phone text not null check (phone ~ '^[1-9][0-9]{7,14}$'),
  direction text not null check (direction in ('outbound', 'inbound')),
  staff_user_id uuid not null references public.user_profiles(id),
  branch_id uuid references public.branches(id),
  list_id uuid references customer.call_lists_all(id) on delete set null,
  list_item_id uuid references customer.call_list_items_all(id) on delete set null,
  -- The phone's own id for the ended call, so a report sent twice is one call.
  device_entry_id text check (device_entry_id is null or device_entry_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  status text not null default 'dialing' check (status in ('dialing', 'ended', 'saved')),
  dialed_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  answered boolean,
  duration_seconds integer check (duration_seconds is null or duration_seconds between 0 and 86400),
  recording_status text not null default 'none' check (recording_status in ('none', 'pending', 'uploaded', 'failed', 'not_found')),
  recording_path text unique,
  recording_mime text,
  recording_bytes bigint check (recording_bytes is null or recording_bytes between 1 and 52428800),
  outcome text check (outcome is null or outcome in ('connected', 'call_back', 'no_answer', 'busy', 'switched_off', 'not_reachable', 'wrong_number')),
  interest text check (interest is null or interest in ('hot', 'warm', 'cold', 'not_interested')),
  notes text check (notes is null or length(notes) <= 1000),
  interaction_id uuid references customer.interactions_all(id) on delete set null,
  follow_up_id uuid references customer.follow_ups_all(id) on delete set null,
  form_submission_id uuid references public.form_submissions(id) on delete set null,
  saved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, call_code),
  unique (tenant_id, staff_user_id, device_entry_id),
  check (interest is null or outcome in ('connected', 'call_back'))
);
create index calls_staff_idx on customer.calls_all (tenant_id, staff_user_id, dialed_at desc);
create index calls_period_idx on customer.calls_all (tenant_id, book, dialed_at desc);
create index calls_client_idx on customer.calls_all (client_id, dialed_at desc);
create index calls_interaction_idx on customer.calls_all (interaction_id) where interaction_id is not null;

alter table customer.call_list_items_all add constraint call_list_items_last_call_fkey
  foreign key (last_call_id) references customer.calls_all(id) on delete set null;

-- Each table is reached only through the functions below (as every customer table).
alter table customer.call_lists_all enable row level security;
alter table customer.call_list_items_all enable row level security;
alter table customer.calls_all enable row level security;
create view customer.call_lists as select * from customer.call_lists_all where book = (select customer.current_book()) with local check option;
create view customer.call_list_items as select * from customer.call_list_items_all where book = (select customer.current_book()) with local check option;
create view customer.calls as select * from customer.calls_all where book = (select customer.current_book()) with local check option;
revoke all on customer.call_lists_all, customer.call_list_items_all, customer.calls_all,
  customer.call_lists, customer.call_list_items, customer.calls from public, anon, authenticated;
revoke all on sequence customer.call_list_code_seq, customer.call_code_seq from public, anon, authenticated;

-- 3. Recording storage --------------------------------------------------------------------------------------------------
-- Private. A path is <tenant>/<main|v2>/<call id>.<ext>; the call names its own path when its recording is reported.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('call-recordings', 'call-recordings', false, 52428800,
  array['audio/mpeg', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/amr', 'audio/3gpp', 'audio/ogg', 'audio/opus', 'audio/wav', 'audio/x-wav', 'audio/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create function customer.call_recording_ext(p_mime text) returns text
language sql immutable set search_path = '' as $$
  select case lower(coalesce(p_mime, ''))
    when 'audio/mpeg' then 'mp3' when 'audio/mp4' then 'm4a' when 'audio/m4a' then 'm4a' when 'audio/x-m4a' then 'm4a'
    when 'audio/aac' then 'aac' when 'audio/amr' then 'amr' when 'audio/3gpp' then '3gp' when 'audio/ogg' then 'ogg'
    when 'audio/opus' then 'opus' when 'audio/wav' then 'wav' when 'audio/x-wav' then 'wav' when 'audio/webm' then 'webm' end;
$$;

-- Upload: only the caller, only while the call waits for its recording, only to the path the call named.
create function public.call_recording_object_writable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile();
begin
  if v_me.id is null then return false; end if;
  return exists (select 1 from customer.calls_all c
                  where c.recording_path = p_name and c.tenant_id = v_me.tenant_id and c.staff_user_id = v_me.id
                    and c.recording_status in ('pending', 'failed'));
end $$;

-- Play: the caller, or someone who reviews calls, in a CRM they can open.
create function public.call_recording_object_readable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); c customer.calls_all;
begin
  if v_me.id is null or not public.has_permission('crm.view') then return false; end if;
  select * into c from customer.calls_all x where x.recording_path = p_name and x.tenant_id = v_me.tenant_id;
  if c.id is null or c.recording_status <> 'uploaded' then return false; end if;
  if c.book = 'v2' and not public.has_permission('crm.version_two') then return false; end if;
  if c.staff_user_id <> v_me.id and not public.has_permission('crm.review_calls') then return false; end if;
  return exists (select 1 from customer.clients_all k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id));
end $$;
revoke all on function public.call_recording_object_writable(text), public.call_recording_object_readable(text) from public, anon;
grant execute on function public.call_recording_object_writable(text), public.call_recording_object_readable(text) to authenticated;

create policy call_recordings_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'call-recordings' and public.call_recording_object_writable(name));
create policy call_recordings_select on storage.objects for select to authenticated
  using (bucket_id = 'call-recordings' and public.call_recording_object_readable(name));

-- 4. Helpers (internal) -------------------------------------------------------------------------------------------------
-- The signed-in person, in a CRM they may open, with the calling permission asked for (null: only CRM access).
create function customer.call_actor(p_need text) returns public.user_profiles
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  perform public.crm_v2_assert_access();
  v_me := public.current_profile();
  if v_me.id is null or v_me.account_status::text <> 'active' then raise exception 'Sign in again' using errcode = '42501'; end if;
  if p_need is not null and not public.has_permission(p_need) then
    raise exception '%', case p_need when 'crm.make_calls' then 'You cannot make calls from JewelOS'
                                     when 'crm.calling_lists' then 'You cannot manage calling lists'
                                     else 'You cannot see the team''s calls' end using errcode = '42501';
  end if;
  return v_me;
end $$;

create function customer.call_outcome_label(p_outcome text, p_interest text default null) returns text
language sql immutable set search_path = '' as $$
  select case p_outcome
    when 'connected' then 'Connected' when 'call_back' then 'Asked to call back' when 'no_answer' then 'No answer'
    when 'busy' then 'Busy' when 'switched_off' then 'Switched off' when 'not_reachable' then 'Not reachable'
    when 'wrong_number' then 'Wrong number' else null end
    || case p_interest when 'hot' then ' · Hot' when 'warm' then ' · Warm' when 'cold' then ' · Cold'
                       when 'not_interested' then ' · Not interested' else '' end;
$$;

-- The contact on the Timeline as the phone reported it, before anyone fills the after-call sheet.
create function customer.call_device_outcome(c customer.calls_all) returns text
language sql immutable set search_path = '' as $$
  select case when c.direction = 'inbound' and not coalesce(c.answered, false) then 'Missed call'
              when coalesce(c.answered, false) then 'Answered' || case when coalesce(c.duration_seconds, 0) > 0
                then ' · ' || (c.duration_seconds / 60) || 'm ' || (c.duration_seconds % 60) || 's' else '' end
              when c.status = 'dialing' then 'Dialled'
              else 'Not answered' end;
$$;

-- Writes the call's contact on the client's Timeline (one per call: source app_call, external_ref = the call).
create function customer.call_record_contact(c customer.calls_all) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_list customer.call_lists_all; v_ok boolean; v_result text; v_id uuid;
begin
  if c.list_id is not null then select * into v_list from customer.call_lists_all where id = c.list_id; end if;
  if c.outcome is not null then
    v_ok := c.outcome in ('connected', 'call_back');
    v_result := case when not v_ok then 'not_connected' when c.interest in ('hot', 'warm') then 'positive'
                     when c.interest = 'not_interested' then 'negative' else 'neutral' end;
  else
    v_ok := coalesce(c.answered, false);
    v_result := case when v_ok then 'neutral' else 'not_connected' end;
  end if;
  v_id := customer.record_interaction(c.client_id, jsonb_build_object(
    'occurred_at', coalesce(c.started_at, c.dialed_at), 'channel', 'call', 'direction', c.direction,
    'purpose', coalesce(v_list.purpose, case when c.direction = 'inbound' then 'enquiry' else 'follow_up' end),
    'outcome', coalesce(customer.call_outcome_label(c.outcome, c.interest), customer.call_device_outcome(c)),
    'result', v_result, 'successful', v_ok,
    'non_contact_reason', case when not v_ok then coalesce(customer.call_outcome_label(c.outcome), customer.call_device_outcome(c)) end,
    'staff_user_id', c.staff_user_id, 'branch_id', c.branch_id,
    'process_name', v_list.name, 'source', 'app_call', 'external_ref', c.id::text, 'notes', c.notes));
  update customer.calls_all set interaction_id = v_id, updated_at = now() where id = c.id and interaction_id is distinct from v_id;
  return v_id;
end $$;

-- A call as the screens show it. Numbers are masked by the entry wrappers.
create function customer.call_json(c customer.calls_all) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'code', c.call_code, 'direction', c.direction, 'status', c.status, 'phone', c.phone,
    'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'do_not_call', k.do_not_call),
    'staff', u.employee_name, 'staff_id', c.staff_user_id,
    'dialed_at', c.dialed_at, 'started_at', c.started_at, 'ended_at', c.ended_at,
    'answered', c.answered, 'duration_seconds', c.duration_seconds,
    'recording_status', c.recording_status, 'recording_path', case when c.recording_status = 'uploaded' then c.recording_path end,
    'outcome', c.outcome, 'interest', c.interest, 'outcome_label', customer.call_outcome_label(c.outcome, c.interest),
    'device_outcome', customer.call_device_outcome(c), 'notes', c.notes, 'saved_at', c.saved_at,
    'interaction_code', (select i.interaction_code from customer.interactions_all i where i.id = c.interaction_id),
    'follow_up', (select jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status)
                    from customer.follow_ups_all f where f.id = c.follow_up_id),
    'list', (select jsonb_build_object('id', l.id, 'code', l.list_code, 'name', l.name, 'form_template_id', l.form_template_id,
                                       'form_name', (select t.name from public.form_templates t where t.id = l.form_template_id))
               from customer.call_lists_all l where l.id = c.list_id),
    'list_item_id', c.list_item_id, 'form_submission_id', c.form_submission_id)
    from customer.clients_all k left join public.user_profiles u on u.id = c.staff_user_id
   where k.id = c.client_id;
$$;

-- The client a call may be about: visible, not merged away.
create function customer.call_client(p_tenant uuid, p_client_code text) returns customer.clients
language plpgsql stable security definer set search_path = '' as $$
declare k customer.clients;
begin
  select * into k from customer.clients c
   where c.tenant_id = p_tenant and c.client_code = upper(btrim(coalesce(p_client_code, ''))) and customer.franchise_visible(c.franchise_group_id);
  if k.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  if k.merged_into_client_id is not null then
    select * into k from customer.clients c where c.id = k.merged_into_client_id;
    if k.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  end if;
  return k;
end $$;

-- The client holding a number in the current CRM (the caller's own franchise first), or null.
create function customer.call_client_by_phone(p_tenant uuid, p_phone text) returns customer.clients
language sql stable security definer set search_path = '' as $$
  select k.* from customer.client_phones p
    join customer.clients k on k.id = p.client_id
   where p.tenant_id = p_tenant and p.phone = p_phone and k.merged_into_client_id is null
     and customer.franchise_visible(k.franchise_group_id)
   order by coalesce(k.franchise_group_id = any (customer.franchises_in_view('home')), false) desc,
            p.kind = 'primary' desc, k.last_contacted_at desc nulls last
   limit 1;
$$;

-- The next client of the caller's queue, optionally in one list.
create function customer.call_next_item(p_me uuid, p_list uuid) returns customer.call_list_items_all
language plpgsql stable security definer set search_path = '' as $$
declare v customer.call_list_items_all;
begin
  select i.* into v from customer.call_list_items i join customer.call_lists l on l.id = i.list_id
   where i.assigned_to_user_id = p_me and i.status = 'pending' and l.status = 'active'
     and (p_list is null or i.list_id = p_list) and (i.next_attempt_at is null or i.next_attempt_at <= now())
   order by l.created_at, i.position, i.created_at
   limit 1;
  return v;
end $$;

create function customer.call_item_json(i customer.call_list_items_all) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'list_id', i.list_id, 'status', i.status, 'position', i.position, 'attempts', i.attempts,
    'last_outcome', i.last_outcome, 'last_outcome_label', customer.call_outcome_label(i.last_outcome),
    'next_attempt_at', i.next_attempt_at, 'skip_reason', i.skip_reason,
    'assigned_to', i.assigned_to_user_id, 'assigned_to_name', (select u.employee_name from public.user_profiles u where u.id = i.assigned_to_user_id),
    'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'city', k.city, 'do_not_call', k.do_not_call,
                                 'last_contacted_at', k.last_contacted_at, 'segment', k.segment,
                                 'phone', (select p.phone from customer.client_phones_all p where p.client_id = k.id and p.is_valid
                                            order by p.kind = 'primary' desc, p.last_seen_at desc limit 1)),
    'open_follow_up', (select jsonb_build_object('kind', f.kind, 'due_at', f.due_at, 'reason', f.reason)
                         from customer.follow_ups_all f where f.client_id = k.id and f.status = 'pending' order by f.due_at limit 1))
    from customer.clients_all k where k.id = i.client_id;
$$;

-- 5. Calling ------------------------------------------------------------------------------------------------------------
-- Start a call: the number to dial goes to the phone (key `dial`, which masking leaves alone on purpose).
create function public.crm_call_start__v2(p_client_code text, p_phone text default null, p_list_item_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  k customer.clients := customer.call_client(v_me.tenant_id, p_client_code);
  v_phone text; i customer.call_list_items_all; c customer.calls_all;
begin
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
  end if;
  insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, list_id, list_item_id)
  values (v_me.tenant_id, k.id, v_phone, 'outbound', v_me.id, v_me.branch_id, i.list_id, i.id)
  returning * into c;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_started', 'crm', k.id,
          jsonb_build_object('call_code', c.call_code, 'client_code', k.client_code, 'list_item_id', i.id, 'store', customer.current_book()));
  return jsonb_build_object('call', customer.call_json(c), 'dial', '+' || v_phone);
end $$;

-- What the phone reports after calls end: [{entry_id, call_id?, direction, phone?, started_at, ended_at,
-- duration_seconds, answered, recording?: {mime, bytes}}]. Each answer says what the phone does next:
-- upload (with the path to send the file to), done, or dropped (an incoming number that is not a client).
create function public.crm_call_report__v2(p_entries jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  e jsonb; v_entry text; v_call uuid; v_dir text; v_phone text; k customer.clients; c customer.calls_all;
  v_started timestamptz; v_ended timestamptz; v_duration integer; v_answered boolean;
  v_mime text; v_bytes bigint; v_ext text; v_results jsonb := '[]'::jsonb; v_status text;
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
      v_bytes := nullif(e #>> '{recording,bytes}', '')::bigint;
    exception when others then raise exception 'A call has unreadable times' using errcode = '22023';
    end;
    if v_started is not null and (v_started > now() + interval '10 minutes' or v_started < now() - interval '30 days') then v_started := null; end if;
    if v_ended is not null and (v_ended > now() + interval '10 minutes' or v_ended < now() - interval '30 days') then v_ended := null; end if;
    v_mime := lower(e #>> '{recording,mime}');
    v_ext := customer.call_recording_ext(v_mime);
    c := null;

    if v_dir = 'outbound' then
      begin v_call := (e ->> 'call_id')::uuid; exception when others then v_call := null; end;
      select * into c from customer.calls where id = v_call and tenant_id = v_me.tenant_id and staff_user_id = v_me.id for update;
      if c.id is null then
        v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'unknown_call');
        continue;
      end if;
      if c.status = 'dialing' then
        update customer.calls_all set device_entry_id = v_entry, status = 'ended', started_at = coalesce(v_started, c.dialed_at),
               ended_at = v_ended, answered = v_answered, duration_seconds = v_duration, updated_at = now()
         where id = c.id returning * into c;
      end if;
    else
      v_phone := customer.normalize_phone(e ->> 'phone');
      select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and device_entry_id = v_entry;
      if c.id is null then
        k := case when v_phone is null then null else customer.call_client_by_phone(v_me.tenant_id, v_phone) end;
        if k.id is null then
          -- Not a client: nothing is kept, not even the number.
          v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'not_a_client');
          continue;
        end if;
        insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, device_entry_id, status,
                                    dialed_at, started_at, ended_at, answered, duration_seconds)
        values (v_me.tenant_id, k.id, v_phone, 'inbound', v_me.id, v_me.branch_id, v_entry, 'ended',
                coalesce(v_started, now()), coalesce(v_started, now()), v_ended, v_answered, v_duration)
        returning * into c;
      end if;
    end if;

    -- The recording: once per call. A call without one says so, so the screens stop waiting.
    if c.recording_status = 'none' then
      if v_ext is not null and v_bytes between 1 and 52428800 and coalesce(c.answered, false) then
        update customer.calls_all set recording_status = 'pending', recording_mime = v_mime, recording_bytes = v_bytes,
               recording_path = c.tenant_id || '/' || c.book || '/' || c.id || '.' || v_ext, updated_at = now()
         where id = c.id returning * into c;
      elsif coalesce(c.answered, false) then
        update customer.calls_all set recording_status = 'not_found', updated_at = now() where id = c.id returning * into c;
      end if;
    end if;
    perform customer.call_record_contact(c);
    select * into c from customer.calls_all where id = c.id;
    v_status := case when c.recording_status in ('pending', 'failed') then 'upload' else 'done' end;
    v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', v_status, 'call_id', c.id,
                                                 'upload_path', case when v_status = 'upload' then c.recording_path end,
                                                 'mime', case when v_status = 'upload' then c.recording_mime end,
                                                 'client_code', (select x.client_code from customer.clients_all x where x.id = c.client_id),
                                                 'needs_outcome', c.status <> 'saved');
  end loop;
  return jsonb_build_object('results', v_results);
end $$;

-- The phone finished (or gave up) uploading a recording. Uploaded only if the file is really there.
create function public.crm_call_recording_done__v2(p_call_id uuid, p_ok boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor('crm.make_calls'); c customer.calls_all; v_size bigint;
begin
  select * into c from customer.calls where id = p_call_id and tenant_id = v_me.tenant_id and staff_user_id = v_me.id for update;
  if c.id is null then raise exception 'Call not found' using errcode = 'P0002'; end if;
  if c.recording_status = 'uploaded' then return jsonb_build_object('recording_status', c.recording_status); end if;
  if c.recording_status not in ('pending', 'failed') then raise exception 'This call is not waiting for a recording' using errcode = '22023'; end if;
  select coalesce((o.metadata ->> 'size')::bigint, c.recording_bytes) into v_size from storage.objects o
   where o.bucket_id = 'call-recordings' and o.name = c.recording_path;
  if coalesce(p_ok, false) and v_size is not null then
    update customer.calls_all set recording_status = 'uploaded', recording_bytes = least(greatest(v_size, 1), 52428800), updated_at = now() where id = c.id;
  else
    update customer.calls_all set recording_status = 'failed', updated_at = now() where id = c.id;
  end if;
  select * into c from customer.calls_all where id = p_call_id;
  return jsonb_build_object('recording_status', c.recording_status);
end $$;

-- The after-call sheet: {outcome, interest?, notes?, follow_up?: {due_at, kind, reason?}, form_submission_id?}.
create function public.crm_call_save__v2(p_call_id uuid, p_sheet jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  c customer.calls_all; v_sheet jsonb := coalesce(p_sheet, '{}'::jsonb);
  v_outcome text := v_sheet ->> 'outcome'; v_interest text := nullif(v_sheet ->> 'interest', '');
  v_notes text := nullif(btrim(coalesce(v_sheet ->> 'notes', '')), '');
  v_due timestamptz; v_kind text := v_sheet #>> '{follow_up,kind}'; v_reason text := nullif(btrim(coalesce(v_sheet #>> '{follow_up,reason}', '')), '');
  v_form uuid; v_interaction uuid; v_follow uuid; v_ok boolean; i customer.call_list_items_all; v_next customer.call_list_items_all;
  v_was_saved boolean;
begin
  select * into c from customer.calls where id = p_call_id and tenant_id = v_me.tenant_id and staff_user_id = v_me.id for update;
  if c.id is null then raise exception 'Call not found' using errcode = 'P0002'; end if;
  v_was_saved := c.status = 'saved';
  if v_outcome is null or v_outcome not in ('connected', 'call_back', 'no_answer', 'busy', 'switched_off', 'not_reachable', 'wrong_number') then
    raise exception 'Choose how the call went' using errcode = '22023';
  end if;
  v_ok := v_outcome in ('connected', 'call_back');
  if v_interest is not null and (not v_ok or v_interest not in ('hot', 'warm', 'cold', 'not_interested')) then
    raise exception 'Interest is only for a call that connected' using errcode = '22023';
  end if;
  if length(v_notes) > 1000 then raise exception 'Keep the notes under 1,000 characters' using errcode = '22023'; end if;
  if v_sheet ? 'follow_up' and jsonb_typeof(v_sheet -> 'follow_up') = 'object' then
    begin v_due := (v_sheet #>> '{follow_up,due_at}')::timestamptz; exception when others then v_due := null; end;
    if v_due is null or v_due < now() - interval '1 hour' or v_due > now() + interval '2 years' then
      raise exception 'Choose a follow-up time from now up to two years ahead' using errcode = '22023';
    end if;
    if v_kind is null or v_kind not in ('hot', 'cold', 'three_month', 'call_later', 'retry', 'no_show', 'not_bought', 'other') then
      raise exception 'Choose the kind of follow-up' using errcode = '22023';
    end if;
    if length(v_reason) > 500 then raise exception 'Keep the follow-up reason under 500 characters' using errcode = '22023'; end if;
  end if;
  if nullif(v_sheet ->> 'form_submission_id', '') is not null then
    begin v_form := (v_sheet ->> 'form_submission_id')::uuid; exception when others then v_form := null; end;
    if v_form is null or not exists (select 1 from public.form_submissions s where s.id = v_form and s.tenant_id = v_me.tenant_id
                                       and s.submitted_by = v_me.id and s.submitted_at > c.dialed_at - interval '5 minutes') then
      raise exception 'That form was not filled in for this call' using errcode = '22023';
    end if;
  end if;

  update customer.calls_all set outcome = v_outcome, interest = v_interest, notes = v_notes,
         form_submission_id = coalesce(v_form, form_submission_id), status = 'saved', saved_at = now(),
         -- Saved without the phone's report (a call made from a computer, or a phone that lost it).
         answered = coalesce(answered, v_ok), updated_at = now()
   where id = c.id returning * into c;
  v_interaction := customer.call_record_contact(c);

  -- A call that reached the client answers the follow-ups that were waiting for it; then the new one.
  if v_ok then perform customer.close_follow_ups(c.client_id, v_interaction); end if;
  if v_due is not null then
    v_follow := customer.create_follow_up(c.client_id, v_kind, v_due, v_interaction, v_me.id,
                  coalesce(v_reason, v_notes, customer.call_outcome_label(v_outcome, v_interest)));
    update customer.calls_all set follow_up_id = v_follow, updated_at = now() where id = c.id;
  end if;

  -- The calling list: reached (or a wrong number) is done; otherwise tried again later, three times at most.
  if c.list_item_id is not null and not v_was_saved then
    update customer.call_list_items_all x
       set attempts = x.attempts + 1, last_call_id = c.id, last_outcome = v_outcome, updated_at = now(),
           status = case when v_ok or v_outcome = 'wrong_number' or x.attempts + 1 >= 3 then 'done' else 'pending' end,
           next_attempt_at = case when v_ok or v_outcome = 'wrong_number' or x.attempts + 1 >= 3 then null
                                  else coalesce(v_due, now() + interval '2 hours') end
     where x.id = c.list_item_id returning x.* into i;
  end if;

  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_saved', 'crm', c.client_id,
          jsonb_build_object('call_code', c.call_code, 'outcome', v_outcome, 'interest', v_interest,
                             'follow_up_due', v_due, 'form_submission_id', v_form, 'again', v_was_saved));
  select * into c from customer.calls_all where id = c.id;
  v_next := customer.call_next_item(v_me.id, c.list_id);
  return jsonb_build_object('call', customer.call_json(c),
                            'next', case when v_next.id is null then null else customer.call_item_json(v_next) end);
end $$;

create function public.crm_call_get__v2(p_call_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); c customer.calls_all;
begin
  select * into c from customer.calls x where x.id = p_call_id and x.tenant_id = v_me.tenant_id;
  if c.id is null or (c.staff_user_id <> v_me.id and not public.has_permission('crm.review_calls'))
     or not exists (select 1 from customer.clients k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id)) then
    raise exception 'Call not found' using errcode = 'P0002';
  end if;
  return customer.call_json(c);
end $$;

-- A Timeline contact's call, for its Play recording button.
create function public.crm_call_of_interaction__v2(p_interaction_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); c customer.calls_all;
begin
  select * into c from customer.calls x where x.interaction_id = p_interaction_id and x.tenant_id = v_me.tenant_id;
  if c.id is null or not exists (select 1 from customer.clients k where k.id = c.client_id and customer.franchise_visible(k.franchise_group_id)) then
    return null;
  end if;
  return jsonb_build_object('id', c.id, 'code', c.call_code, 'direction', c.direction, 'answered', c.answered,
    'duration_seconds', c.duration_seconds, 'recording_status', c.recording_status,
    'can_play', c.recording_status = 'uploaded' and (c.staff_user_id = v_me.id or public.has_permission('crm.review_calls')),
    'recording_path', case when c.recording_status = 'uploaded' and (c.staff_user_id = v_me.id or public.has_permission('crm.review_calls')) then c.recording_path end);
end $$;

-- Caller ID while the app is open: who is calling, if they are a client of this CRM.
create function public.crm_call_lookup__v2(p_phone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_phone text := customer.normalize_phone(p_phone); k customer.clients;
begin
  if v_phone is null then return null; end if;
  k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
  if k.id is null then return null; end if;
  return jsonb_build_object('client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'city', k.city, 'segment', k.segment,
                                                         'last_contacted_at', k.last_contacted_at, 'last_purchase_at', k.last_purchase_at),
    'last_contact', (select jsonb_build_object('occurred_at', i.occurred_at, 'channel', i.channel, 'outcome', i.outcome,
                                               'staff', (select u.employee_name from public.user_profiles u where u.id = i.staff_user_id))
                       from customer.interactions i where i.client_id = k.id and i.archived_at is null order by i.occurred_at desc limit 1),
    'open_follow_up', (select jsonb_build_object('kind', f.kind, 'due_at', f.due_at, 'reason', f.reason)
                         from customer.follow_ups f where f.client_id = k.id and f.status = 'pending' order by f.due_at limit 1));
end $$;

-- 6. The caller's queue ------------------------------------------------------------------------------------------------
create function public.crm_call_queue__v2(p_list_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_tz text; v_today timestamptz; v_next customer.call_list_items_all;
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = v_me.tenant_id;
  v_today := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
  v_next := customer.call_next_item(v_me.id, p_list_id);
  return jsonb_build_object(
    'next', case when v_next.id is null then null else customer.call_item_json(v_next) end,
    -- Due now first, then those waiting to be tried again.
    'upcoming', (select coalesce(jsonb_agg(customer.call_item_json(i) order by y.ord), '[]'::jsonb) from (
                   select x.id, row_number() over (order by (x.next_attempt_at is not null and x.next_attempt_at > now()), l.created_at, x.position, x.created_at) as ord
                     from customer.call_list_items x join customer.call_lists l on l.id = x.list_id
                    where x.assigned_to_user_id = v_me.id and x.status = 'pending' and l.status = 'active'
                      and (p_list_id is null or x.list_id = p_list_id) and x.id is distinct from v_next.id
                    order by 2 limit 20) y join customer.call_list_items_all i on i.id = y.id),
    'lists', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'pending', n.pending, 'due', n.due) order by l.created_at), '[]'::jsonb)
                from customer.call_lists l
                join lateral (select count(*) filter (where i.status = 'pending') as pending,
                                     count(*) filter (where i.status = 'pending' and (i.next_attempt_at is null or i.next_attempt_at <= now())) as due
                                from customer.call_list_items i where i.list_id = l.id and i.assigned_to_user_id = v_me.id) n on n.pending > 0
               where l.tenant_id = v_me.tenant_id and l.status = 'active'),
    'today', (select jsonb_build_object('calls', count(*), 'connected', count(*) filter (where c.answered),
                                        'talk_seconds', coalesce(sum(c.duration_seconds), 0),
                                        'unsaved', count(*) filter (where c.status = 'ended'))
                from customer.calls c where c.tenant_id = v_me.tenant_id and c.staff_user_id = v_me.id and c.dialed_at >= v_today),
    'unsaved', (select coalesce(jsonb_agg(customer.call_json(row(c.*)::customer.calls_all) order by c.dialed_at desc), '[]'::jsonb) from (
                  select * from customer.calls c where c.tenant_id = v_me.tenant_id and c.staff_user_id = v_me.id and c.status = 'ended'
                     and c.dialed_at > now() - interval '7 days' order by c.dialed_at desc limit 10) c));
end $$;

create function public.crm_call_skip__v2(p_item_id uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor('crm.make_calls'); i customer.call_list_items_all; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if length(v_reason) > 300 then raise exception 'Keep the reason under 300 characters' using errcode = '22023'; end if;
  select * into i from customer.call_list_items where id = p_item_id and tenant_id = v_me.tenant_id for update;
  if i.id is null then raise exception 'Not on a calling list' using errcode = 'P0002'; end if;
  if i.assigned_to_user_id is distinct from v_me.id and not public.has_permission('crm.calling_lists') then
    raise exception 'This client is on someone else''s list' using errcode = '42501';
  end if;
  if i.status <> 'pending' then raise exception 'This client is no longer waiting for a call' using errcode = '22023'; end if;
  update customer.call_list_items_all set status = 'skipped', skip_reason = v_reason, updated_at = now() where id = i.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_item_skipped', 'crm', i.client_id, jsonb_build_object('list_id', i.list_id, 'reason', v_reason));
  return jsonb_build_object('skipped', true);
end $$;

-- 7. Calling lists ------------------------------------------------------------------------------------------------------
create function public.crm_call_lists__v2(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_manage boolean := public.has_permission('crm.calling_lists');
  v_status text := coalesce(nullif(coalesce(p_filters, '{}'::jsonb) ->> 'status', ''), 'open');
begin
  if v_status not in ('open', 'closed', 'all') then raise exception 'Unknown list filter' using errcode = '22023'; end if;
  return jsonb_build_object('can_manage', v_manage, 'lists', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'code', l.list_code, 'name', l.name, 'purpose', l.purpose, 'status', l.status, 'notes', l.notes, 'version', l.version,
      'form_template_id', l.form_template_id, 'form_name', (select t.name from public.form_templates t where t.id = l.form_template_id),
      'created_by', (select u.employee_name from public.user_profiles u where u.id = l.created_by), 'created_at', l.created_at,
      'total', n.total, 'pending', n.pending, 'done', n.done, 'skipped', n.skipped, 'mine_pending', n.mine_pending,
      'callers', n.callers) order by l.created_at desc), '[]'::jsonb)
      from customer.call_lists l
      cross join lateral (select count(*) as total, count(*) filter (where i.status = 'pending') as pending,
                                 count(*) filter (where i.status = 'done') as done, count(*) filter (where i.status = 'skipped') as skipped,
                                 count(*) filter (where i.status = 'pending' and i.assigned_to_user_id = v_me.id) as mine_pending,
                                 count(distinct i.assigned_to_user_id) as callers
                            from customer.call_list_items i where i.list_id = l.id) n
     where l.tenant_id = v_me.tenant_id
       and (v_status = 'all' or (v_status = 'open' and l.status <> 'closed') or (v_status = 'closed' and l.status = 'closed'))
       and (v_manage or n.mine_pending > 0 or exists (select 1 from customer.call_list_items i where i.list_id = l.id and i.assigned_to_user_id = v_me.id))));
end $$;

-- Create (no id) or change a list: {id?, version?, name, purpose, form_template_id?, status?, notes?}.
create function public.crm_call_list_save__v2(p_list jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.calling_lists');
  v jsonb := coalesce(p_list, '{}'::jsonb); v_id uuid; v_name text := btrim(coalesce(v ->> 'name', ''));
  v_purpose text := coalesce(nullif(v ->> 'purpose', ''), 'follow_up'); v_status text := coalesce(nullif(v ->> 'status', ''), 'active');
  v_form uuid; v_notes text := nullif(btrim(coalesce(v ->> 'notes', '')), ''); l customer.call_lists;
begin
  if v_name = '' or length(v_name) > 120 then raise exception 'Give the list a name (up to 120 characters)' using errcode = '22023'; end if;
  if v_purpose not in ('enquiry', 'offer', 'exhibition', 'birthday', 'anniversary', 'follow_up', 'not_bought', 'referral', 'other') then
    raise exception 'Choose what the calls are for' using errcode = '22023';
  end if;
  if v_status not in ('active', 'paused', 'closed') then raise exception 'Choose active, paused or closed' using errcode = '22023'; end if;
  if length(v_notes) > 500 then raise exception 'Keep the notes under 500 characters' using errcode = '22023'; end if;
  if nullif(v ->> 'form_template_id', '') is not null then
    begin v_form := (v ->> 'form_template_id')::uuid; exception when others then v_form := null; end;
    if v_form is null or not exists (select 1 from public.form_templates t where t.id = v_form and t.tenant_id = v_me.tenant_id
                                       and t.lifecycle = 'published' and t.archived_at is null) then
      raise exception 'Choose a published form' using errcode = '22023';
    end if;
  end if;
  if nullif(v ->> 'id', '') is null then
    insert into customer.call_lists (tenant_id, name, purpose, form_template_id, status, notes, created_by, updated_by)
    values (v_me.tenant_id, v_name, v_purpose, v_form, v_status, v_notes, v_me.id, v_me.id) returning * into l;
  else
    begin v_id := (v ->> 'id')::uuid; exception when others then raise exception 'List not found' using errcode = 'P0002'; end;
    select * into l from customer.call_lists where id = v_id and tenant_id = v_me.tenant_id for update;
    if l.id is null then raise exception 'List not found' using errcode = 'P0002'; end if;
    if nullif(v ->> 'version', '') is not null and (v ->> 'version')::integer <> l.version then
      raise exception 'Someone else changed this list. Open it again.' using errcode = '40001';
    end if;
    update customer.call_lists_all set name = v_name, purpose = v_purpose, form_template_id = v_form, status = v_status, notes = v_notes,
           updated_by = v_me.id, updated_at = now(), version = version + 1
     where id = l.id returning * into l;
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, case when nullif(v ->> 'id', '') is null then 'crm_call_list_created' else 'crm_call_list_changed' end, 'crm', l.id,
          jsonb_build_object('code', l.list_code, 'name', l.name, 'purpose', l.purpose, 'status', l.status, 'form_template_id', l.form_template_id));
  return jsonb_build_object('id', l.id, 'code', l.list_code, 'version', l.version);
end $$;

-- Add clients by Client ID or number (one per entry, up to 2,000), shared in turn among the callers chosen (or me).
create function public.crm_call_list_add__v2(p_list_id uuid, p_entries text[], p_assignees uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.calling_lists');
  l customer.call_lists; v_callers uuid[]; v_entry text; v_phone text; k customer.clients;
  v_pos integer; v_n integer := 0; v_added integer := 0; v_already integer := 0; v_dnc integer := 0; v_missing text[] := '{}';
begin
  select * into l from customer.call_lists where id = p_list_id and tenant_id = v_me.tenant_id for update;
  if l.id is null then raise exception 'List not found' using errcode = 'P0002'; end if;
  if l.status = 'closed' then raise exception 'This list is closed' using errcode = '22023'; end if;
  if coalesce(cardinality(p_entries), 0) = 0 then raise exception 'Add at least one Client ID or number' using errcode = '22023'; end if;
  if cardinality(p_entries) > 2000 then raise exception 'Add up to 2,000 clients at a time' using errcode = '22023'; end if;
  select coalesce(array_agg(u.id order by u.employee_name, u.id), '{}') into v_callers
    from public.user_profiles u where u.id = any (coalesce(p_assignees, array[v_me.id])) and u.tenant_id = v_me.tenant_id and u.account_status::text = 'active';
  if cardinality(v_callers) = 0 or cardinality(v_callers) <> (select count(distinct x) from unnest(coalesce(p_assignees, array[v_me.id])) x) then
    raise exception 'Choose active employees to call' using errcode = '22023';
  end if;
  select coalesce(max(position), 0) into v_pos from customer.call_list_items where list_id = l.id;
  foreach v_entry in array p_entries loop
    v_entry := btrim(coalesce(v_entry, ''));
    continue when v_entry = '';
    k := null;
    if v_entry ~* '^MK[A-Z]*-\d+$' then
      begin k := customer.call_client(v_me.tenant_id, v_entry); exception when no_data_found then k := null; end;
    else
      v_phone := customer.normalize_phone(v_entry);
      if v_phone is not null then k := customer.call_client_by_phone(v_me.tenant_id, v_phone); end if;
    end if;
    if k.id is null then
      if cardinality(v_missing) < 50 then v_missing := v_missing || left(v_entry, 40); end if;
      continue;
    end if;
    if k.do_not_call then v_dnc := v_dnc + 1; continue; end if;
    if exists (select 1 from customer.call_list_items i where i.list_id = l.id and i.client_id = k.id) then v_already := v_already + 1; continue; end if;
    v_pos := v_pos + 1;
    insert into customer.call_list_items (tenant_id, list_id, client_id, assigned_to_user_id, position, added_by)
    values (v_me.tenant_id, l.id, k.id, v_callers[1 + (v_n % cardinality(v_callers))], v_pos, v_me.id);
    v_n := v_n + 1; v_added := v_added + 1;
  end loop;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_list_clients_added', 'crm', l.id,
          jsonb_build_object('code', l.list_code, 'added', v_added, 'already', v_already, 'do_not_call', v_dnc,
                             'not_found', cardinality(v_missing), 'callers', to_jsonb(v_callers)));
  return jsonb_build_object('added', v_added, 'already', v_already, 'do_not_call', v_dnc, 'not_found', to_jsonb(v_missing));
end $$;

create function public.crm_call_list_items__v2(p_list_id uuid, p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_manage boolean := public.has_permission('crm.calling_lists'); l customer.call_lists;
  v_status text := coalesce(nullif(coalesce(p_filters, '{}'::jsonb) ->> 'status', ''), 'all');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_status not in ('all', 'pending', 'done', 'skipped') then raise exception 'Unknown filter' using errcode = '22023'; end if;
  select * into l from customer.call_lists where id = p_list_id and tenant_id = v_me.tenant_id;
  if l.id is null or (not v_manage and not exists (select 1 from customer.call_list_items i where i.list_id = l.id and i.assigned_to_user_id = v_me.id)) then
    raise exception 'List not found' using errcode = 'P0002';
  end if;
  return (with rows as (
            select i.* from customer.call_list_items i
             where i.list_id = l.id and (v_manage or i.assigned_to_user_id = v_me.id) and (v_status = 'all' or i.status = v_status))
          select jsonb_build_object('total', (select count(*) from rows),
            'rows', (select coalesce(jsonb_agg(customer.call_item_json(row(r.*)::customer.call_list_items_all) order by r.position), '[]'::jsonb)
                       from (select * from rows order by position offset v_offset limit v_limit) r)));
end $$;

-- Give clients of a list to another caller, or take them off the list (p_remove).
create function public.crm_call_list_assign__v2(p_list_id uuid, p_item_ids uuid[], p_assignee uuid default null, p_remove boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor('crm.calling_lists'); l customer.call_lists; v_n integer;
begin
  select * into l from customer.call_lists where id = p_list_id and tenant_id = v_me.tenant_id for update;
  if l.id is null then raise exception 'List not found' using errcode = 'P0002'; end if;
  if coalesce(cardinality(p_item_ids), 0) = 0 or cardinality(p_item_ids) > 2000 then raise exception 'Choose up to 2,000 clients' using errcode = '22023'; end if;
  if coalesce(p_remove, false) then
    delete from customer.call_list_items_all i where i.list_id = l.id and i.id = any (p_item_ids);
  else
    if not exists (select 1 from public.user_profiles u where u.id = p_assignee and u.tenant_id = v_me.tenant_id and u.account_status::text = 'active') then
      raise exception 'Choose an active employee' using errcode = '22023';
    end if;
    update customer.call_list_items_all i set assigned_to_user_id = p_assignee, updated_at = now()
     where i.list_id = l.id and i.id = any (p_item_ids) and i.status = 'pending';
  end if;
  get diagnostics v_n = row_count;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, case when coalesce(p_remove, false) then 'crm_call_list_clients_removed' else 'crm_call_list_clients_assigned' end,
          'crm', l.id, jsonb_build_object('code', l.list_code, 'count', v_n, 'assignee', p_assignee));
  return jsonb_build_object('changed', v_n);
end $$;

-- 8. Dashboard and call log --------------------------------------------------------------------------------------------
-- Filters: {from, to (dates in the company's time zone), staff, list, direction, outcome, recording ('yes'), q}.
-- Without "Review calls" a person sees only their own calls.
create function customer.call_scope(p_me public.user_profiles, p_filters jsonb)
returns setof customer.calls language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := coalesce(p_filters, '{}'::jsonb); v_tz text; v_from timestamptz; v_to timestamptz; v_staff uuid; v_list uuid;
  v_review boolean := public.has_permission('crm.review_calls'); v_q text := nullif(btrim(coalesce(v ->> 'q', '')), '');
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = p_me.tenant_id;
  begin
    v_from := coalesce(nullif(v ->> 'from', '')::date, (now() at time zone v_tz)::date - 6)::timestamp at time zone v_tz;
    v_to := (coalesce(nullif(v ->> 'to', '')::date, (now() at time zone v_tz)::date) + 1)::timestamp at time zone v_tz;
    v_staff := nullif(v ->> 'staff', '')::uuid;
    v_list := nullif(v ->> 'list', '')::uuid;
  exception when others then raise exception 'Choose valid dates' using errcode = '22023';
  end;
  if v_to <= v_from then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if v_to - v_from > interval '370 days' then raise exception 'Choose up to one year' using errcode = '22023'; end if;
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  return query
    select c.* from customer.calls c join customer.clients_all k on k.id = c.client_id
     where c.tenant_id = p_me.tenant_id and c.dialed_at >= v_from and c.dialed_at < v_to
       and customer.franchise_visible(k.franchise_group_id)
       and (v_review or c.staff_user_id = p_me.id)
       and (v_staff is null or c.staff_user_id = v_staff)
       and (v_list is null or c.list_id = v_list)
       and (nullif(v ->> 'direction', '') is null or c.direction = v ->> 'direction'
            or (v ->> 'direction' = 'missed' and c.direction = 'inbound' and not coalesce(c.answered, false)))
       and (nullif(v ->> 'outcome', '') is null or c.outcome = v ->> 'outcome' or (v ->> 'outcome' = 'unsaved' and c.status <> 'saved'))
       and (coalesce(v ->> 'recording', '') <> 'yes' or c.recording_status = 'uploaded')
       and (v_q is null or k.client_code = upper(v_q) or k.primary_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%');
end $$;

create function public.crm_call_dashboard__v2(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor('crm.make_calls'); v_tz text;
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = v_me.tenant_id;
  return (with c as (select * from customer.call_scope(v_me, p_filters))
    select jsonb_build_object(
      'timezone', v_tz, 'can_review', public.has_permission('crm.review_calls'),
      'totals', (select jsonb_build_object(
                   'calls', count(*), 'outbound', count(*) filter (where direction = 'outbound'),
                   'inbound', count(*) filter (where direction = 'inbound'),
                   'missed', count(*) filter (where direction = 'inbound' and not coalesce(answered, false)),
                   'connected', count(*) filter (where answered),
                   'outbound_connected', count(*) filter (where direction = 'outbound' and answered),
                   'talk_seconds', coalesce(sum(duration_seconds), 0),
                   'recordings', count(*) filter (where recording_status = 'uploaded'),
                   'saved', count(*) filter (where status = 'saved'),
                   'interested', count(*) filter (where interest in ('hot', 'warm')),
                   'follow_ups', count(*) filter (where follow_up_id is not null)) from c),
      'people', (select coalesce(jsonb_agg(p order by p ->> 'name'), '[]'::jsonb) from (
                   select jsonb_build_object('staff_id', c.staff_user_id, 'name', u.employee_name, 'calls', count(*),
                     'outbound', count(*) filter (where c.direction = 'outbound'),
                     'outbound_connected', count(*) filter (where c.direction = 'outbound' and c.answered),
                     'inbound', count(*) filter (where c.direction = 'inbound'),
                     'connected', count(*) filter (where c.answered), 'talk_seconds', coalesce(sum(c.duration_seconds), 0),
                     'saved', count(*) filter (where c.status = 'saved'), 'interested', count(*) filter (where c.interest in ('hot', 'warm')),
                     'recordings', count(*) filter (where c.recording_status = 'uploaded'),
                     'first_call_at', min(c.dialed_at), 'last_call_at', max(c.dialed_at)) as p
                     from c left join public.user_profiles u on u.id = c.staff_user_id
                    group by c.staff_user_id, u.employee_name) x),
      'outcomes', (select coalesce(jsonb_object_agg(o, n), '{}'::jsonb) from (
                     select coalesce(outcome, 'unsaved') as o, count(*) as n from c group by 1) x),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'calls', n, 'connected', m) order by d), '[]'::jsonb) from (
                 select (dialed_at at time zone v_tz)::date as d, count(*) as n, count(*) filter (where answered) as m from c group by 1) x)));
end $$;

create function public.crm_call_log__v2(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  return (with c as (select * from customer.call_scope(v_me, p_filters))
    select jsonb_build_object('total', (select count(*) from c),
      'rows', (select coalesce(jsonb_agg(customer.call_json(row(x.*)::customer.calls_all) order by x.dialed_at desc, x.id), '[]'::jsonb)
                 from (select * from c order by dialed_at desc, id offset v_offset limit v_limit) x)));
end $$;

-- What the calling screens need: what the person may do, the callers to choose from, the forms a list can ask for.
create function public.crm_call_options__v2()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null);
begin
  return jsonb_build_object(
    'can_make', public.has_permission('crm.make_calls'), 'can_manage', public.has_permission('crm.calling_lists'),
    'can_review', public.has_permission('crm.review_calls'), 'me', v_me.id,
    'staff', case when public.has_permission('crm.calling_lists') or public.has_permission('crm.review_calls') then
               (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name, u.id), '[]'::jsonb)
                  from public.user_profiles u where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active')
             else '[]'::jsonb end,
    'forms', case when public.has_permission('crm.calling_lists') then
               (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb)
                  from public.form_templates t where t.tenant_id = v_me.tenant_id and t.lifecycle = 'published' and t.archived_at is null)
             else '[]'::jsonb end);
end $$;

-- 9. Entries for both CRMs ----------------------------------------------------------------------------------------------
-- crm_v2_call_<name> runs the body in CRM V2, crm_v1_call_<name> in the main client database. Like every customer entry
-- they mask numbers (0557) and keep refusals and counts (0558).
do $$
declare r record; v_args text; v_keep text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^crm_call_[a-z_]+__v2$' order by p.proname loop
    v_args := (select coalesce(string_agg('$' || g, ', ' order by g), '') from generate_series(1, r.pronargs) g);
    -- The number typed for caller ID stays readable.
    v_keep := case when r.proname = 'crm_call_lookup__v2' then '$1' else '' end;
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
        || format(E'  return customer.mask_out(v_result, customer.typed_phones(array[%s]::text[]));\n', v_keep)
        || 'end';
      execute format('create function public.%I(%s) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L',
                     v_name, r.args, v_body);
      execute format('revoke all on function public.%I(%s) from public, anon', v_name, r.idargs);
      execute format('grant execute on function public.%I(%s) to authenticated', v_name, r.idargs);
      n := n + 1;
    end loop;
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.proname, r.idargs);
  end loop;
  if n <> 34 then raise exception '0588: % calling entries were made, expected 34', n; end if;
end $$;

revoke all on function customer.call_recording_ext(text), customer.call_actor(text), customer.call_outcome_label(text, text),
  customer.call_device_outcome(customer.calls_all), customer.call_record_contact(customer.calls_all), customer.call_json(customer.calls_all),
  customer.call_client(uuid, text), customer.call_client_by_phone(uuid, text), customer.call_next_item(uuid, uuid),
  customer.call_item_json(customer.call_list_items_all), customer.call_scope(public.user_profiles, jsonb)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
