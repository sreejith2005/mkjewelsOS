-- 0590: JewelOS Calling, phase 2 (owner brief 2026-12-19, docs/CALLING.md).
--
--   * Offers: calls are made for offers (Diwali offer, bridal week, ...). A list item and its call carry the offer, and
--     the dashboard and the calling report count by offer.
--   * Bulk upload (new permission "Upload calling lists", crm.upload_calls; Super Admin by default, given to a
--     department such as MIS in Permission Management): a CSV of client name, number, offer and the person to call.
--     Rows naming a person go to that person; rows without one are shared in turn among the people chosen. A number
--     that is not a client yet becomes one (source "Calling list upload"), so every call is on a Client 360.
--   * WhatsApp: a call made on WhatsApp is logged like a phone call (it opens WhatsApp; the sheet opens on return),
--     and a WhatsApp message sent from JewelOS (a thank-you after a call) is a contact on the Timeline.
--   * Calling report (crm_*_call_performance): per person and per offer, clients given, calls from the list, calls,
--     connected, positive, and clients who visited or bought within 30 days of the call.
--   * Recording reading ("See call insights", crm.call_insights; Super Admin only by default): a background worker
--     turns each recording into text (the company's own Whisper server; OpenAI only if the owner switches it on, with
--     a daily cap) and reads it with fixed rules in code, no AI model: interested or not, a visit and when, call back,
--     wrong number. The reading is kept apart (customer.call_ai_all) and shown only to people with that permission,
--     highlighted where it differs from what the caller recorded or where the caller recorded nothing. It never
--     changes the call, the Timeline or the caller's sheet. Off until switched on.
set search_path = public, extensions;

-- 1. Permissions and sources --------------------------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('crm.upload_calls', 'action', null, '{super_admin}', 1650),
('crm.call_insights', 'action', null, '{super_admin}', 1660);
-- permission-catalog:end

insert into customer.sources (source, source_rank, label) values
  ('call_list_upload', 4, 'Calling list upload'),
  ('app_whatsapp', 4, 'JewelOS WhatsApp')
on conflict (source) do nothing;

-- 2. Offers -------------------------------------------------------------------------------------------------------------
create table customer.call_offers_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book() check (book in ('main', 'v2')),
  name text not null check (length(btrim(name)) between 1 and 120),
  active boolean not null default true,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now()
);
create unique index call_offers_name_key on customer.call_offers_all (tenant_id, book, lower(btrim(name)));
alter table customer.call_offers_all enable row level security;
create view customer.call_offers as select * from customer.call_offers_all where book = (select customer.current_book()) with local check option;
revoke all on customer.call_offers_all, customer.call_offers from public, anon, authenticated;

-- The offer of this name in the current CRM, made the first time it is named.
create function customer.call_offer_id(p_tenant uuid, p_name text, p_actor uuid) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_name text := left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 120); v_id uuid;
begin
  if v_name = '' then return null; end if;
  select id into v_id from customer.call_offers where tenant_id = p_tenant and lower(name) = lower(v_name);
  if v_id is null then
    insert into customer.call_offers (tenant_id, name, created_by) values (p_tenant, v_name, p_actor)
    on conflict do nothing returning id into v_id;
    if v_id is null then select id into v_id from customer.call_offers where tenant_id = p_tenant and lower(name) = lower(v_name); end if;
  end if;
  return v_id;
end $$;

-- 3. New columns (views recreated, 0535) ---------------------------------------------------------------------------------
create table customer.call_uploads_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book() check (book in ('main', 'v2')),
  list_id uuid not null references customer.call_lists_all(id) on delete cascade,
  file_name text check (file_name is null or length(file_name) <= 200),
  rows_total integer not null default 0, rows_added integer not null default 0, new_clients integer not null default 0,
  rows_skipped integer not null default 0, problems jsonb not null default '[]'::jsonb,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now()
);
alter table customer.call_uploads_all enable row level security;
create view customer.call_uploads as select * from customer.call_uploads_all where book = (select customer.current_book()) with local check option;
revoke all on customer.call_uploads_all, customer.call_uploads from public, anon, authenticated;

alter table customer.call_list_items_all add column offer_id uuid references customer.call_offers_all(id) on delete set null,
  add column upload_id uuid references customer.call_uploads_all(id) on delete set null;
-- The same client may be called for more than one offer from one list.
alter table customer.call_list_items_all drop constraint call_list_items_all_list_id_client_id_key;
create unique index call_list_items_offer_key on customer.call_list_items_all (list_id, client_id, offer_id) nulls not distinct;
create or replace view customer.call_list_items as select * from customer.call_list_items_all where book = (select customer.current_book()) with local check option;

alter table customer.calls_all add column offer_id uuid references customer.call_offers_all(id) on delete set null,
  add column channel text not null default 'phone' check (channel in ('phone', 'whatsapp'));
create index calls_offer_idx on customer.calls_all (tenant_id, offer_id, dialed_at desc) where offer_id is not null;
create or replace view customer.calls as select * from customer.calls_all where book = (select customer.current_book()) with local check option;
revoke all on customer.call_list_items, customer.calls from public, anon, authenticated;

-- 4. Helpers updated ------------------------------------------------------------------------------------------------------
-- The Timeline contact names a WhatsApp call as one, and the offer it was for.
create or replace function customer.call_record_contact(c customer.calls_all) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_list customer.call_lists_all; v_offer text; v_ok boolean; v_result text; v_id uuid; v_said text;
begin
  if c.list_id is not null then select * into v_list from customer.call_lists_all where id = c.list_id; end if;
  if c.offer_id is not null then select name into v_offer from customer.call_offers_all where id = c.offer_id; end if;
  if c.outcome is not null then
    v_ok := c.outcome in ('connected', 'call_back');
    v_result := case when not v_ok then 'not_connected' when c.interest in ('hot', 'warm') then 'positive'
                     when c.interest = 'not_interested' then 'negative' else 'neutral' end;
  else
    v_ok := coalesce(c.answered, false);
    v_result := case when v_ok then 'neutral' else 'not_connected' end;
  end if;
  v_said := coalesce(customer.call_outcome_label(c.outcome, c.interest), customer.call_device_outcome(c));
  if c.channel = 'whatsapp' then v_said := 'WhatsApp call · ' || v_said; end if;
  v_id := customer.record_interaction(c.client_id, jsonb_build_object(
    'occurred_at', coalesce(c.started_at, c.dialed_at), 'channel', 'call', 'direction', c.direction,
    'purpose', case when v_offer is not null then 'offer' else coalesce(v_list.purpose, case when c.direction = 'inbound' then 'enquiry' else 'follow_up' end) end,
    'outcome', v_said, 'result', v_result, 'successful', v_ok,
    'non_contact_reason', case when not v_ok then coalesce(customer.call_outcome_label(c.outcome), customer.call_device_outcome(c)) end,
    'staff_user_id', c.staff_user_id, 'branch_id', c.branch_id,
    'process_name', concat_ws(' · ', v_offer, v_list.name), 'source', 'app_call', 'external_ref', c.id::text, 'notes', c.notes));
  update customer.calls_all set interaction_id = v_id, updated_at = now() where id = c.id and interaction_id is distinct from v_id;
  return v_id;
end $$;

-- A WhatsApp call is "Called on WhatsApp" until it is saved: the phone does not see it.
create or replace function customer.call_device_outcome(c customer.calls_all) returns text
language sql immutable set search_path = '' as $$
  select case when c.channel = 'whatsapp' then 'Called on WhatsApp'
              when c.direction = 'inbound' and not coalesce(c.answered, false) then 'Missed call'
              when coalesce(c.answered, false) then 'Answered' || case when coalesce(c.duration_seconds, 0) > 0
                then ' · ' || (c.duration_seconds / 60) || 'm ' || (c.duration_seconds % 60) || 's' else '' end
              when c.status = 'dialing' then 'Dialled'
              else 'Not answered' end;
$$;

create or replace function customer.call_json(c customer.calls_all) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'code', c.call_code, 'direction', c.direction, 'status', c.status, 'phone', c.phone, 'channel', c.channel,
    'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'do_not_call', k.do_not_call),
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
    from customer.clients_all k left join public.user_profiles u on u.id = c.staff_user_id
   where k.id = c.client_id;
$$;

-- What the caller sees about the client before calling: the client database's facts and the last contacts.
create or replace function customer.call_item_json(i customer.call_list_items_all) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'list_id', i.list_id, 'status', i.status, 'position', i.position, 'attempts', i.attempts,
    'last_outcome', i.last_outcome, 'last_outcome_label', customer.call_outcome_label(i.last_outcome),
    'next_attempt_at', i.next_attempt_at, 'skip_reason', i.skip_reason,
    'assigned_to', i.assigned_to_user_id, 'assigned_to_name', (select u.employee_name from public.user_profiles u where u.id = i.assigned_to_user_id),
    'offer', (select jsonb_build_object('id', o.id, 'name', o.name) from customer.call_offers_all o where o.id = i.offer_id),
    'client', jsonb_build_object('code', k.client_code, 'name', k.primary_name, 'city', k.city, 'do_not_call', k.do_not_call,
                                 'last_contacted_at', k.last_contacted_at, 'segment', k.segment,
                                 'phone', (select p.phone from customer.client_phones_all p where p.client_id = k.id and p.is_valid
                                            order by p.kind = 'primary' desc, p.last_seen_at desc limit 1),
                                 'first_seen_at', k.first_seen_at, 'first_source', (select s.label from customer.sources s where s.source = k.first_source),
                                 'interaction_count', k.interaction_count, 'first_purchase_at', k.first_purchase_at, 'last_purchase_at', k.last_purchase_at,
                                 'birthday', to_char(k.dob, 'DD Mon'), 'anniversary', to_char(k.anniversary, 'DD Mon'),
                                 'occupation', k.occupation, 'communication_preference', k.communication_preference),
    'recent', (select coalesce(jsonb_agg(r order by r ->> 'occurred_at' desc), '[]'::jsonb) from (
                 select jsonb_build_object('occurred_at', x.occurred_at, 'channel', x.channel, 'outcome', x.outcome, 'notes', left(x.notes, 160),
                                           'staff', (select u.employee_name from public.user_profiles u where u.id = x.staff_user_id),
                                           'branch', (select b.name from public.branches b where b.id = x.branch_id)) as r
                   from customer.interactions_all x where x.client_id = k.id and x.archived_at is null order by x.occurred_at desc limit 3) z),
    'open_follow_up', (select jsonb_build_object('kind', f.kind, 'due_at', f.due_at, 'reason', f.reason)
                         from customer.follow_ups_all f where f.client_id = k.id and f.status = 'pending' order by f.due_at limit 1))
    from customer.clients_all k where k.id = i.client_id;
$$;

-- The call log, dashboard and report filter by offer too.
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
    select c.* from customer.calls c join customer.clients_all k on k.id = c.client_id
     where c.tenant_id = p_me.tenant_id and c.dialed_at >= v_from and c.dialed_at < v_to
       and customer.franchise_visible(k.franchise_group_id)
       and (v_review or c.staff_user_id = p_me.id)
       and (v_staff is null or c.staff_user_id = v_staff)
       and (v_list is null or c.list_id = v_list)
       and (v_offer is null or c.offer_id = v_offer)
       and (nullif(v ->> 'channel', '') is null or c.channel = v ->> 'channel')
       and (nullif(v ->> 'direction', '') is null or c.direction = v ->> 'direction'
            or (v ->> 'direction' = 'missed' and c.direction = 'inbound' and not coalesce(c.answered, false)))
       and (nullif(v ->> 'outcome', '') is null or c.outcome = v ->> 'outcome' or (v ->> 'outcome' = 'unsaved' and c.status <> 'saved'))
       and (coalesce(v ->> 'recording', '') <> 'yes' or c.recording_status = 'uploaded')
       and (v_q is null or k.client_code = upper(v_q) or k.primary_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%');
end $$;

-- 5. Starting a call: on the phone or on WhatsApp, with the list item's offer --------------------------------------------
drop function public.crm_v1_call_start(text, text, uuid);
drop function public.crm_v2_call_start(text, text, uuid);
drop function public.crm_call_start__v2(text, text, uuid);
create function public.crm_call_start__v2(p_client_code text, p_phone text default null, p_list_item_id uuid default null, p_channel text default 'phone')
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
  end if;
  insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, list_id, list_item_id, offer_id, channel)
  values (v_me.tenant_id, k.id, v_phone, 'outbound', v_me.id, v_me.branch_id, i.list_id, i.id, i.offer_id, v_channel)
  returning * into c;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_started', 'crm', k.id,
          jsonb_build_object('call_code', c.call_code, 'client_code', k.client_code, 'list_item_id', i.id, 'channel', v_channel, 'store', customer.current_book()));
  return jsonb_build_object('call', customer.call_json(c), 'dial', '+' || v_phone);
end $$;

-- 6. Bulk upload -------------------------------------------------------------------------------------------------------
-- p_list: {id} to add to a list, or {name, purpose} to make one; {file_name} for the record.
-- p_rows: [{name, phone, offer, user}] (up to 5,000). p_spread: who shares the rows that name nobody (default: me).
create function public.crm_call_upload__v2(p_list jsonb, p_rows jsonb, p_spread uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.upload_calls');
  v_list jsonb := coalesce(p_list, '{}'::jsonb); l customer.call_lists_all; v_upload uuid; v_spread uuid[]; v_franchise uuid;
  r jsonb; v_n integer := 0; v_turn integer := 0; v_phone text; v_name text; v_user text; v_assignee uuid; v_offer uuid; k customer.clients;
  v_client uuid; v_added integer := 0; v_new integer := 0; v_skipped integer := 0; v_problems jsonb := '[]'::jsonb; v_pos integer; v_created boolean;
  v_people jsonb := '{}'::jsonb; v_matches integer; v_person uuid;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Upload up to 5,000 rows at a time' using errcode = '22023'; end if;
  -- The list.
  if nullif(v_list ->> 'id', '') is not null then
    begin select * into l from customer.call_lists where id = (v_list ->> 'id')::uuid and tenant_id = v_me.tenant_id for update;
    exception when invalid_text_representation then l := null; end;
    if l.id is null then raise exception 'List not found' using errcode = 'P0002'; end if;
    if l.status = 'closed' then raise exception 'This list is closed' using errcode = '22023'; end if;
  else
    if btrim(coalesce(v_list ->> 'name', '')) = '' or length(btrim(v_list ->> 'name')) > 120 then raise exception 'Give the list a name (up to 120 characters)' using errcode = '22023'; end if;
    if coalesce(nullif(v_list ->> 'purpose', ''), 'offer') not in ('enquiry', 'offer', 'exhibition', 'birthday', 'anniversary', 'follow_up', 'not_bought', 'referral', 'other') then
      raise exception 'Choose what the calls are for' using errcode = '22023';
    end if;
    insert into customer.call_lists (tenant_id, name, purpose, created_by, updated_by)
    values (v_me.tenant_id, btrim(v_list ->> 'name'), coalesce(nullif(v_list ->> 'purpose', ''), 'offer'), v_me.id, v_me.id) returning * into l;
  end if;
  -- Who shares the rows that name nobody.
  select coalesce(array_agg(u.id order by u.employee_name, u.id), '{}') into v_spread
    from public.user_profiles u where u.id = any (coalesce(nullif(p_spread, '{}'), array[v_me.id])) and u.tenant_id = v_me.tenant_id and u.account_status::text = 'active';
  if cardinality(v_spread) = 0 then raise exception 'Choose active employees to share the calls' using errcode = '22023'; end if;
  select b.franchise_group_id into v_franchise from public.branches b where b.id = v_me.branch_id;

  insert into customer.call_uploads (tenant_id, list_id, file_name, created_by)
  values (v_me.tenant_id, l.id, left(nullif(btrim(v_list ->> 'file_name'), ''), 200), v_me.id) returning id into v_upload;
  select coalesce(max(position), 0) into v_pos from customer.call_list_items where list_id = l.id;

  for r in select value from jsonb_array_elements(p_rows) loop
    v_n := v_n + 1;
    v_phone := customer.normalize_phone(r ->> 'phone');
    v_name := nullif(btrim(coalesce(r ->> 'name', '')), '');
    v_user := lower(btrim(coalesce(r ->> 'user', '')));
    if v_phone is null then
      v_skipped := v_skipped + 1; v_problems := v_problems || jsonb_build_object('row', v_n, 'problem', 'Not a valid mobile number', 'value', left(coalesce(r ->> 'phone', ''), 30));
      continue;
    end if;
    -- The person named on the row: their name, employee code or email, among active people.
    v_assignee := null;
    if v_user <> '' then
      if v_people ? v_user then v_assignee := nullif(v_people ->> v_user, '')::uuid;
      else
        select count(*), min(u.id::text)::uuid into v_matches, v_person from public.user_profiles u
         where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active'
           and (lower(btrim(u.employee_name)) = v_user or lower(coalesce(u.employee_code, '')) = v_user or lower(coalesce(u.email, '')) = v_user);
        v_assignee := case when v_matches = 1 then v_person end;
        v_people := v_people || jsonb_build_object(v_user, coalesce(v_assignee::text, ''));
      end if;
      if v_assignee is null then
        v_skipped := v_skipped + 1; v_problems := v_problems || jsonb_build_object('row', v_n, 'problem', 'No single active employee has this name', 'value', left(r ->> 'user', 60));
        continue;
      end if;
    else
      v_assignee := v_spread[1 + (v_turn % cardinality(v_spread))];
      v_turn := v_turn + 1;
    end if;
    -- The client: the one holding the number in this CRM, or a new one.
    k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
    v_created := false;
    if k.id is null then
      perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
      v_client := customer.find_or_create_client(v_me.tenant_id, v_phone, v_name, 'call_list_upload', now(), '{}', null, v_me.id);
      perform set_config('customer.current_franchise', '', true);
      select * into k from customer.clients where id = v_client;
      v_created := true;
    end if;
    if k.do_not_call then
      v_skipped := v_skipped + 1; v_problems := v_problems || jsonb_build_object('row', v_n, 'problem', 'Marked Do not call', 'value', k.client_code);
      continue;
    end if;
    v_offer := customer.call_offer_id(v_me.tenant_id, r ->> 'offer', v_me.id);
    if exists (select 1 from customer.call_list_items i where i.list_id = l.id and i.client_id = k.id and i.offer_id is not distinct from v_offer) then
      v_skipped := v_skipped + 1; v_problems := v_problems || jsonb_build_object('row', v_n, 'problem', 'Already on this list for this offer', 'value', k.client_code);
      continue;
    end if;
    v_pos := v_pos + 1;
    insert into customer.call_list_items (tenant_id, list_id, client_id, assigned_to_user_id, position, added_by, offer_id, upload_id)
    values (v_me.tenant_id, l.id, k.id, v_assignee, v_pos, v_me.id, v_offer, v_upload);
    v_added := v_added + 1;
    if v_created then v_new := v_new + 1; end if;
  end loop;

  update customer.call_uploads_all set rows_total = v_n, rows_added = v_added, new_clients = v_new, rows_skipped = v_skipped,
         problems = (select coalesce(jsonb_agg(p), '[]'::jsonb) from (select p from jsonb_array_elements(v_problems) p limit 500) x)
   where id = v_upload;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_call_list_uploaded', 'crm', l.id,
          jsonb_build_object('list', l.list_code, 'upload_id', v_upload, 'rows', v_n, 'added', v_added, 'new_clients', v_new, 'skipped', v_skipped,
                             'file_name', left(v_list ->> 'file_name', 200)));
  return jsonb_build_object('list_id', l.id, 'list_code', l.list_code, 'upload_id', v_upload, 'rows', v_n, 'added', v_added, 'new_clients', v_new,
    'skipped', v_skipped, 'problems', (select coalesce(jsonb_agg(p), '[]'::jsonb) from (select p from jsonb_array_elements(v_problems) p limit 500) x),
    'by_person', (select coalesce(jsonb_agg(jsonb_build_object('name', u.employee_name, 'count', n.c) order by u.employee_name), '[]'::jsonb)
                    from (select assigned_to_user_id, count(*) as c from customer.call_list_items where upload_id = v_upload group by 1) n
                    join public.user_profiles u on u.id = n.assigned_to_user_id));
end $$;

-- 7. WhatsApp message (a thank-you after a call) --------------------------------------------------------------------------
create function public.crm_call_message__v2(p_client_code text, p_text text, p_call_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  k customer.clients := customer.call_client(v_me.tenant_id, p_client_code);
  v_text text := btrim(coalesce(p_text, '')); v_phone text; v_offer uuid; v_id uuid;
begin
  if v_text = '' then raise exception 'Write the message' using errcode = '22023'; end if;
  if length(v_text) > 1000 then raise exception 'Keep the message under 1,000 characters' using errcode = '22023'; end if;
  if k.do_not_call then raise exception 'This client is marked Do not call' using errcode = '22023'; end if;
  select p.phone into v_phone from customer.client_phones p where p.client_id = k.id and p.is_valid order by p.kind = 'primary' desc, p.last_seen_at desc limit 1;
  if v_phone is null then raise exception 'This client has no number' using errcode = '22023'; end if;
  if p_call_id is not null then
    select offer_id into v_offer from customer.calls where id = p_call_id and client_id = k.id and staff_user_id = v_me.id;
  end if;
  v_id := customer.record_interaction(k.id, jsonb_build_object(
    'occurred_at', now(), 'channel', 'whatsapp', 'direction', 'outbound', 'purpose', case when v_offer is not null then 'offer' else 'follow_up' end,
    'outcome', 'WhatsApp message sent', 'result', 'neutral', 'successful', true, 'staff_user_id', v_me.id, 'branch_id', v_me.branch_id,
    'process_name', (select o.name from customer.call_offers_all o where o.id = v_offer),
    'source', 'app_whatsapp', 'external_ref', gen_random_uuid()::text, 'notes', v_text));
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_whatsapp_message_logged', 'crm', k.id, jsonb_build_object('client_code', k.client_code, 'call_id', p_call_id));
  return jsonb_build_object('interaction_code', (select i.interaction_code from customer.interactions_all i where i.id = v_id), 'dial', '+' || v_phone);
end $$;

-- 8. Options and dashboard know offers --------------------------------------------------------------------------------------
create or replace function public.crm_call_options__v2()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); v_staff boolean;
begin
  v_staff := public.has_permission('crm.calling_lists') or public.has_permission('crm.review_calls') or public.has_permission('crm.upload_calls');
  return jsonb_build_object(
    'can_make', public.has_permission('crm.make_calls'), 'can_manage', public.has_permission('crm.calling_lists'),
    'can_review', public.has_permission('crm.review_calls'), 'can_upload', public.has_permission('crm.upload_calls'),
    'can_insights', public.has_permission('crm.call_insights'), 'me', v_me.id,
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

create or replace function public.crm_call_dashboard__v2(p_filters jsonb default '{}'::jsonb)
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
                   'whatsapp', count(*) filter (where channel = 'whatsapp'),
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

-- 9. Calling report -------------------------------------------------------------------------------------------------------
-- Per person, per offer and per person and offer: clients given (list items made in the period), calls from the
-- list, calls, connected, positive (hot or warm), clients who visited or bought within 30 days after a call.
create function public.crm_call_performance__v2(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls'); v jsonb := coalesce(p_filters, '{}'::jsonb);
  v_review boolean := public.has_permission('crm.review_calls'); v_tz text; v_from timestamptz; v_to timestamptz; v_staff uuid; v_offer uuid; v_list uuid;
begin
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = v_me.tenant_id;
  begin
    v_from := coalesce(nullif(v ->> 'from', '')::date, (now() at time zone v_tz)::date - 6)::timestamp at time zone v_tz;
    v_to := (coalesce(nullif(v ->> 'to', '')::date, (now() at time zone v_tz)::date) + 1)::timestamp at time zone v_tz;
    v_staff := nullif(v ->> 'staff', '')::uuid; v_offer := nullif(v ->> 'offer', '')::uuid; v_list := nullif(v ->> 'list', '')::uuid;
  exception when others then raise exception 'Choose valid dates' using errcode = '22023';
  end;
  return (with c as (select * from customer.call_scope(v_me, p_filters)),
    cv as (
      select c.staff_user_id, c.offer_id, c.client_id, c.list_item_id, c.answered, c.interest,
             exists (select 1 from customer.interactions x where x.client_id = c.client_id and x.archived_at is null
                       and x.occurred_at > c.dialed_at and x.occurred_at <= c.dialed_at + interval '30 days'
                       and customer.interaction_kind(x.channel, x.purpose) in ('visit', 'purchase')) as visited,
             exists (select 1 from customer.interactions x where x.client_id = c.client_id and x.archived_at is null
                       and x.occurred_at > c.dialed_at and x.occurred_at <= c.dialed_at + interval '30 days'
                       and customer.interaction_kind(x.channel, x.purpose) = 'purchase') as bought
        from c),
    items as (
      select i.assigned_to_user_id as staff_user_id, i.offer_id, count(*) as given, count(*) filter (where i.status = 'pending') as pending
        from customer.call_list_items i join customer.clients_all k on k.id = i.client_id
       where i.tenant_id = v_me.tenant_id and i.created_at >= v_from and i.created_at < v_to and customer.franchise_visible(k.franchise_group_id)
         and (v_review or i.assigned_to_user_id = v_me.id) and (v_staff is null or i.assigned_to_user_id = v_staff)
         and (v_offer is null or i.offer_id = v_offer) and (v_list is null or i.list_id = v_list)
       group by 1, 2),
    calls as (
      select staff_user_id, offer_id, count(*) as calls, count(*) filter (where list_item_id is not null) as list_calls,
             count(*) filter (where answered) as connected, count(*) filter (where interest in ('hot', 'warm')) as positive,
             count(distinct client_id) as clients, count(distinct client_id) filter (where visited) as visited,
             count(distinct client_id) filter (where bought) as bought
        from cv group by 1, 2),
    keys as (select staff_user_id, offer_id from calls union select staff_user_id, offer_id from items),
    grid as (
      select k.staff_user_id, k.offer_id,
             coalesce(b.given, 0) as given, coalesce(b.pending, 0) as pending, coalesce(a.calls, 0) as calls, coalesce(a.list_calls, 0) as list_calls,
             coalesce(a.connected, 0) as connected, coalesce(a.positive, 0) as positive, coalesce(a.clients, 0) as clients,
             coalesce(a.visited, 0) as visited, coalesce(a.bought, 0) as bought
        from keys k
        left join calls a on a.staff_user_id is not distinct from k.staff_user_id and a.offer_id is not distinct from k.offer_id
        left join items b on b.staff_user_id is not distinct from k.staff_user_id and b.offer_id is not distinct from k.offer_id)
    select jsonb_build_object('can_review', v_review,
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', g.staff_user_id, 'name', u.employee_name, 'offer_id', g.offer_id, 'offer', o.name,
                 'given', g.given, 'pending', g.pending, 'calls', g.calls, 'list_calls', g.list_calls, 'connected', g.connected,
                 'positive', g.positive, 'clients', g.clients, 'visited', g.visited, 'bought', g.bought) order by u.employee_name, o.name), '[]'::jsonb)
                 from grid g left join public.user_profiles u on u.id = g.staff_user_id left join customer.call_offers_all o on o.id = g.offer_id),
      -- Clients who visited are counted once per person or offer, so the totals are not sums of the rows.
      'people', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', s.staff_user_id, 'name', u.employee_name, 'given', s.given, 'pending', s.pending,
                   'calls', s.calls, 'list_calls', s.list_calls, 'connected', s.connected, 'positive', s.positive, 'visited', s.visited, 'bought', s.bought)
                   order by u.employee_name), '[]'::jsonb)
                   from (select x.staff_user_id, sum(x.given) as given, sum(x.pending) as pending,
                                (select count(*) from cv where cv.staff_user_id is not distinct from x.staff_user_id) as calls,
                                (select count(*) from cv where cv.staff_user_id is not distinct from x.staff_user_id and cv.list_item_id is not null) as list_calls,
                                (select count(*) from cv where cv.staff_user_id is not distinct from x.staff_user_id and cv.answered) as connected,
                                (select count(*) from cv where cv.staff_user_id is not distinct from x.staff_user_id and cv.interest in ('hot', 'warm')) as positive,
                                (select count(distinct cv.client_id) from cv where cv.staff_user_id is not distinct from x.staff_user_id and cv.visited) as visited,
                                (select count(distinct cv.client_id) from cv where cv.staff_user_id is not distinct from x.staff_user_id and cv.bought) as bought
                           from grid x group by x.staff_user_id) s left join public.user_profiles u on u.id = s.staff_user_id),
      'offers', (select coalesce(jsonb_agg(jsonb_build_object('offer_id', s.offer_id, 'offer', o.name, 'given', s.given, 'pending', s.pending,
                   'calls', s.calls, 'connected', s.connected, 'positive', s.positive, 'visited', s.visited, 'bought', s.bought) order by o.name nulls last), '[]'::jsonb)
                   from (select x.offer_id, sum(x.given) as given, sum(x.pending) as pending,
                                (select count(*) from cv where cv.offer_id is not distinct from x.offer_id) as calls,
                                (select count(*) from cv where cv.offer_id is not distinct from x.offer_id and cv.answered) as connected,
                                (select count(*) from cv where cv.offer_id is not distinct from x.offer_id and cv.interest in ('hot', 'warm')) as positive,
                                (select count(distinct cv.client_id) from cv where cv.offer_id is not distinct from x.offer_id and cv.visited) as visited,
                                (select count(distinct cv.client_id) from cv where cv.offer_id is not distinct from x.offer_id and cv.bought) as bought
                           from grid x group by x.offer_id) s left join customer.call_offers_all o on o.id = s.offer_id)));
end $$;

-- 10. Recording reading (call insights) -------------------------------------------------------------------------------------
create table customer.call_ai_settings (
  tenant_id uuid primary key references public.tenants(id),
  enabled boolean not null default false,
  updated_by uuid references public.user_profiles(id),
  updated_at timestamptz not null default now()
);
alter table customer.call_ai_settings enable row level security;
revoke all on customer.call_ai_settings from public, anon, authenticated;

create table customer.call_ai_all (
  call_id uuid primary key references customer.calls_all(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id),
  book text not null check (book in ('main', 'v2')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed', 'skipped')),
  attempts integer not null default 0,
  worker text, claimed_at timestamptz,
  engine text check (engine is null or engine in ('self_hosted', 'openai')),
  audio_seconds numeric check (audio_seconds is null or audio_seconds >= 0),
  language text, transcript text check (transcript is null or length(transcript) <= 100000),
  interest text check (interest is null or interest in ('hot', 'warm', 'cold', 'not_interested', 'unknown')),
  outcome text check (outcome is null or outcome in ('connected', 'call_back', 'wrong_number', 'unknown')),
  visit_intent boolean, visit_when text, summary text, signals jsonb not null default '[]'::jsonb, evidence jsonb not null default '[]'::jsonb,
  error text check (error is null or length(error) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index call_ai_queue_idx on customer.call_ai_all (status, created_at) where status in ('pending', 'processing');
alter table customer.call_ai_all enable row level security;
revoke all on customer.call_ai_all from public, anon, authenticated;

-- An uploaded recording of a call that was answered for at least 15 seconds waits to be read, when it is switched on.
create function customer.queue_call_reading() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select s.enabled from customer.call_ai_settings s where s.tenant_id = new.tenant_id), false)
     and coalesce(new.duration_seconds, 0) >= 15 then
    insert into customer.call_ai_all (call_id, tenant_id, book) values (new.id, new.tenant_id, new.book) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger calls_queue_reading after update of recording_status on customer.calls_all
  for each row when (new.recording_status = 'uploaded' and old.recording_status is distinct from 'uploaded') execute function customer.queue_call_reading();

-- The worker (service role only): up to 10 calls to read, and how many OpenAI seconds were used today.
create function public.call_ai_claim(p_limit integer, p_worker text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if coalesce(p_worker, '') !~ '^[A-Za-z0-9_.:-]{1,80}$' then raise exception 'Invalid worker' using errcode = '22023'; end if;
  -- A call tried three times is given up.
  update customer.call_ai_all set status = 'failed', error = coalesce(error, 'Tried three times'), updated_at = now()
   where status = 'processing' and claimed_at < now() - interval '30 minutes' and attempts >= 3;
  with picked as (
    select a.call_id from customer.call_ai_all a
     where (a.status = 'pending' or (a.status = 'processing' and a.claimed_at < now() - interval '30 minutes')) and a.attempts < 3
     order by a.created_at limit least(greatest(coalesce(p_limit, 3), 1), 10) for update skip locked),
  claimed as (
    update customer.call_ai_all a set status = 'processing', worker = p_worker, claimed_at = now(), attempts = a.attempts + 1, updated_at = now()
      from picked where a.call_id = picked.call_id returning a.call_id)
  select coalesce(jsonb_agg(jsonb_build_object('call_id', c.id, 'recording_path', c.recording_path, 'mime', c.recording_mime,
           'bytes', c.recording_bytes, 'duration_seconds', c.duration_seconds)), '[]'::jsonb) into v_rows
    from claimed x join customer.calls_all c on c.id = x.call_id;
  return jsonb_build_object('calls', v_rows,
    'openai_seconds_today', (select coalesce(sum(audio_seconds), 0) from customer.call_ai_all
                              where engine = 'openai' and updated_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')));
end $$;

-- The worker's reading. status done (with the reading), skipped (too long, silent), failed (tried again later) or
-- later (not tried: no way to turn it into text right now, such as the daily OpenAI limit; the attempt does not count).
create function public.call_ai_finish(p_call_id uuid, p_worker text, p_result jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb := coalesce(p_result, '{}'::jsonb); v_status text := v ->> 'status'; a customer.call_ai_all;
begin
  select * into a from customer.call_ai_all where call_id = p_call_id for update;
  if a.call_id is null or a.status <> 'processing' or a.worker is distinct from p_worker then return; end if;
  if v_status is null or v_status not in ('done', 'skipped', 'failed', 'later') then raise exception 'Unknown result' using errcode = '22023'; end if;
  if v_status = 'later' then
    update customer.call_ai_all set status = 'pending', attempts = greatest(attempts - 1, 0), worker = null, error = left(v ->> 'error', 200), updated_at = now()
     where call_id = p_call_id;
    return;
  end if;
  update customer.call_ai_all set
    status = case when v_status = 'failed' and a.attempts < 3 then 'pending' else v_status end,
    engine = case when v ->> 'engine' in ('self_hosted', 'openai') then v ->> 'engine' end,
    audio_seconds = least(greatest(coalesce(nullif(v ->> 'audio_seconds', '')::numeric, 0), 0), 86400),
    language = left(v ->> 'language', 20), transcript = left(v ->> 'transcript', 100000),
    interest = case when v ->> 'interest' in ('hot', 'warm', 'cold', 'not_interested', 'unknown') then v ->> 'interest' end,
    outcome = case when v ->> 'outcome' in ('connected', 'call_back', 'wrong_number', 'unknown') then v ->> 'outcome' end,
    visit_intent = (v ->> 'visit_intent')::boolean, visit_when = left(v ->> 'visit_when', 40), summary = left(v ->> 'summary', 300),
    signals = case when jsonb_typeof(v -> 'signals') = 'array' then v -> 'signals' else '[]'::jsonb end,
    evidence = case when jsonb_typeof(v -> 'evidence') = 'array' then v -> 'evidence' else '[]'::jsonb end,
    error = left(v ->> 'error', 200), worker = null, updated_at = now()
   where call_id = p_call_id;
end $$;
revoke all on function public.call_ai_claim(integer, text), public.call_ai_finish(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.call_ai_claim(integer, text), public.call_ai_finish(uuid, text, jsonb) to service_role;

-- Run once by the owner, after the worker is deployed and the Vault secret call_insights_cron_secret is set.
create function public.schedule_call_insights_jobs(p_function_url text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_cron text; v_command text; v_secrets integer;
begin
  select n.nspname into v_cron from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_cron';
  if v_cron is null then v_cron := 'cron'; end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then raise exception 'pg_net is not installed' using errcode = '23514'; end if;
  if p_function_url is null or p_function_url !~ '^https://[a-z0-9.-]+/functions/v1/call-insights$' then raise exception 'Invalid worker URL' using errcode = '22023'; end if;
  execute $q$select count(*)::integer from vault.secrets where name = 'call_insights_cron_secret'$q$ into v_secrets;
  if v_secrets <> 1 then raise exception 'Call insights need exactly one Vault secret named call_insights_cron_secret' using errcode = '23514'; end if;
  v_command := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', '
    || '''x-cron-secret'', (select decrypted_secret from vault.decrypted_secrets where name = ''call_insights_cron_secret'')), '
    || 'body := ''{}''::jsonb, timeout_milliseconds := 120000);', p_function_url);
  execute format('select %I.schedule($1, $2, $3)', v_cron) using 'call-insights', '*/5 * * * *', v_command;
  return jsonb_build_object('scheduled', jsonb_build_array('call-insights'));
end $$;
revoke all on function public.schedule_call_insights_jobs(text) from public, anon, authenticated, service_role;

-- Switch reading on or off (people with "See call insights"). On: recordings of the last 14 days are queued too.
create function public.crm_call_insights_setup__v2(p_enabled boolean default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor('crm.call_insights'); v_queued integer := 0;
begin
  if p_enabled is not null then
    insert into customer.call_ai_settings (tenant_id, enabled, updated_by, updated_at) values (v_me.tenant_id, p_enabled, v_me.id, now())
    on conflict (tenant_id) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
    if p_enabled then
      insert into customer.call_ai_all (call_id, tenant_id, book)
      select c.id, c.tenant_id, c.book from customer.calls_all c
       where c.tenant_id = v_me.tenant_id and c.recording_status = 'uploaded' and coalesce(c.duration_seconds, 0) >= 15 and c.dialed_at > now() - interval '14 days'
      on conflict do nothing;
      get diagnostics v_queued = row_count;
    end if;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_me.tenant_id, v_me.id, 'crm_call_insights_switched', 'crm', v_me.tenant_id, jsonb_build_object('enabled', p_enabled, 'queued', v_queued));
  end if;
  return jsonb_build_object('enabled', coalesce((select s.enabled from customer.call_ai_settings s where s.tenant_id = v_me.tenant_id), false), 'queued', v_queued,
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select a.status, count(*) as n from customer.call_ai_all a where a.tenant_id = v_me.tenant_id group by 1) x));
end $$;

-- The readings, highlighted: interested, different from what the caller recorded, or the caller recorded nothing.
create function public.crm_call_insights__v2(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.call_insights');
  v_show text := coalesce(nullif(coalesce(p_filters, '{}'::jsonb) ->> 'show', ''), 'highlighted');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_show not in ('highlighted', 'interested', 'differs', 'unsaved', 'all') then raise exception 'Unknown filter' using errcode = '22023'; end if;
  return (with c as (select * from customer.call_scope(v_me, p_filters)),
    r as (
      select c.*, a.interest as ai_interest, a.outcome as ai_outcome, a.visit_intent, a.visit_when, a.summary, a.evidence, a.signals, a.transcript,
             a.engine, a.updated_at as read_at,
             a.interest in ('hot', 'warm') as interested,
             ((a.interest in ('hot', 'warm') and c.status = 'saved' and (c.interest is null or c.interest in ('cold', 'not_interested') or c.outcome not in ('connected', 'call_back')))
               or (a.interest = 'not_interested' and c.interest in ('hot', 'warm'))
               or (a.outcome = 'wrong_number' and c.status = 'saved' and c.outcome <> 'wrong_number')) as differs,
             c.status <> 'saved' as unsaved
        from c join customer.call_ai_all a on a.call_id = c.id where a.status = 'done'),
    shown as (select * from r where v_show = 'all' or (v_show = 'interested' and interested) or (v_show = 'differs' and differs)
                                 or (v_show = 'unsaved' and unsaved) or (v_show = 'highlighted' and (interested or differs or unsaved)))
    select jsonb_build_object(
      'counts', (select jsonb_build_object('all', count(*), 'interested', count(*) filter (where interested), 'differs', count(*) filter (where differs),
                   'unsaved', count(*) filter (where unsaved), 'highlighted', count(*) filter (where interested or differs or unsaved)) from r),
      'total', (select count(*) from shown),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object(
                 'call', (select customer.call_json(ca) from customer.calls_all ca where ca.id = x.id),
                 'ai', jsonb_build_object('interest', x.ai_interest, 'outcome', x.ai_outcome, 'visit_intent', x.visit_intent, 'visit_when', x.visit_when,
                         'summary', x.summary, 'evidence', x.evidence, 'signals', x.signals, 'transcript', x.transcript, 'engine', x.engine, 'read_at', x.read_at),
                 'interested', x.interested, 'differs', x.differs, 'unsaved', x.unsaved) order by x.dialed_at desc), '[]'::jsonb)
                 from (select * from shown order by dialed_at desc offset v_offset limit v_limit) x)));
end $$;

-- 11. Entries for both CRMs -------------------------------------------------------------------------------------------------
do $$
declare r record; v_args text; v_store text; v_body text; v_name text; v_switch text; v_back text; n integer := 0;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs, p.pronargs
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('crm_call_start__v2', 'crm_call_upload__v2', 'crm_call_message__v2', 'crm_call_performance__v2',
                                'crm_call_insights_setup__v2', 'crm_call_insights__v2') order by p.proname loop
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
  if n <> 12 then raise exception '0590: % calling entries were made, expected 12', n; end if;
end $$;

-- Replaced bodies keep no grants (create or replace keeps the old ones; these never had any).
revoke all on function public.crm_call_options__v2(), public.crm_call_dashboard__v2(jsonb) from public, anon, authenticated, service_role;
revoke all on function customer.call_offer_id(uuid, text, uuid), customer.queue_call_reading(), customer.call_record_contact(customer.calls_all),
  customer.call_device_outcome(customer.calls_all), customer.call_json(customer.calls_all), customer.call_item_json(customer.call_list_items_all),
  customer.call_scope(public.user_profiles, jsonb)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
