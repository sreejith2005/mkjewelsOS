-- 0534: CRM V2, phase 3 (owner, 2026-12-10). See docs/architecture/crm-v2.md.
--
-- Marketing consent, over the one customer master:
--
--   customer.marketing_consents        the history: one row each time a customer
--                                      agrees or opts out, for one channel
--                                      (WhatsApp, SMS, phone call, email) and one
--                                      purpose (offers, greetings, events), with
--                                      how it was given, when, by whom and where.
--                                      Rows are never changed.
--   public.crm_v2_consent(code)        today's status for every channel and
--                                      purpose, and the history
--   public.crm_v2_record_consent(...)  records one decision for the channels
--                                      and purposes chosen, audited
--   customer.marketing_allowed(client, channel, purpose)
--                                      internal: may this customer be sent this
--                                      kind of message on this channel? For the
--                                      audiences of phase 6; no one can call it
--                                      directly.
--
-- Today's status is the latest decision (by the date it was given, then the
-- time it was recorded, then the order saved). With no decision the status is "not asked", which is
-- never "yes": consent is not assumed from a visit or a purchase. A customer
-- marked do not contact (the DONT CONTACT ANYMORE list, do_not_call) is never
-- allowed, whatever was recorded. Records merged into a customer are read with
-- it, like remarks (0533), so the merge code is unchanged.
--
-- Reads and the write need the CRM section, crm.view and crm.version_two
-- (crm_v2_assert_access, 0532) and a customer the person can see. The write
-- adds its audit_logs row in the same transaction.
set search_path = public, extensions;

create table customer.marketing_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  client_id uuid not null references customer.clients(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'sms', 'call', 'email')),
  purpose text not null check (purpose in ('offers', 'greetings', 'events')),
  status text not null check (status in ('opted_in', 'opted_out')),
  method text not null check (method in ('in_person', 'signed_form', 'phone_call', 'message_reply', 'email_reply', 'online_form', 'other')),
  effective_at timestamptz not null,
  note text check (note is null or length(note) between 1 and 500),
  branch_id uuid references public.branches(id) on delete set null,
  recorded_by uuid references public.user_profiles(id) on delete set null,
  recorded_at timestamptz not null default clock_timestamp(),
  batch_id uuid not null,
  -- Breaks ties between decisions given and recorded in the same instant.
  seq bigint generated always as identity
);
create index marketing_consents_latest_idx
  on customer.marketing_consents (client_id, channel, purpose, effective_at desc, recorded_at desc, seq desc);
alter table customer.marketing_consents enable row level security;
revoke all on customer.marketing_consents from public, anon, authenticated;

-- History is kept as it was recorded: a correction is a new decision. Deleting
-- is still allowed (owner, 0424: a deleted customer takes their records along).
create function customer.marketing_consents_no_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Consent history cannot be changed; record a new decision instead' using errcode = '42501';
end $$;
create trigger marketing_consents_no_edit
  before update on customer.marketing_consents
  for each row execute function customer.marketing_consents_no_edit();

-- A customer with a consent decision is not "empty": removing a sheet row that
-- made them (0424) keeps them, so an opt-out is never lost by that cleanup.
-- Deleting the customer on purpose still removes everything.
create or replace function customer.client_is_empty(p_client_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.clients where id = p_client_id)
     and not exists (select 1 from customer.interactions where client_id = p_client_id)
     and not exists (select 1 from customer.ingest_rows where client_id = p_client_id)
     and not exists (select 1 from customer.enquiries where client_id = p_client_id)
     and not exists (select 1 from customer.client_field_values where client_id = p_client_id)
     and not exists (select 1 from customer.clients where referred_by_client_id = p_client_id)
     and not exists (select 1 from customer.marketing_consents where client_id = p_client_id)
$$;

-- The latest decision for each channel and purpose of a customer and the records merged into it.
create function customer.marketing_consent_latest(p_client uuid)
returns table (channel text, purpose text, status text, method text, effective_at timestamptz, recorded_at timestamptz, recorded_by uuid)
language sql stable security definer set search_path = '' as $$
  select distinct on (c.channel, c.purpose) c.channel, c.purpose, c.status, c.method, c.effective_at, c.recorded_at, c.recorded_by
    from customer.marketing_consents c
   where c.client_id = any (public.crm_v2_client_ids(p_client))
   order by c.channel, c.purpose, c.effective_at desc, c.recorded_at desc, c.seq desc;
$$;
revoke all on function customer.marketing_consent_latest(uuid) from public, anon, authenticated, service_role;

create function customer.marketing_do_not_contact(k customer.clients) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(k.do_not_call, false) or k.archive_reason is not distinct from 'do_not_contact';
$$;
revoke all on function customer.marketing_do_not_contact(customer.clients) from public, anon, authenticated, service_role;

-- Phase 6 audiences ask this for every customer they include. Internal only.
create function customer.marketing_allowed(p_client uuid, p_channel text, p_purpose text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare k customer.clients;
begin
  select * into k from customer.clients where id = p_client;
  if k.id is null or k.merged_into_client_id is not null or customer.marketing_do_not_contact(k) then
    return false;
  end if;
  return coalesce((select l.status = 'opted_in' from customer.marketing_consent_latest(k.id) l
                    where l.channel = p_channel and l.purpose = p_purpose), false);
end $$;
revoke all on function customer.marketing_allowed(uuid, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Read
-- ---------------------------------------------------------------------------
create function public.crm_v2_consent(p_client_code text, p_history_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  k customer.clients;
  v_ids uuid[];
  v_limit integer := least(greatest(coalesce(p_history_limit, 50), 1), 200);
begin
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  if k.merged_into_client_id is not null then
    return jsonb_build_object('merged_into', (select m.client_code from customer.clients m where m.id = k.merged_into_client_id));
  end if;
  v_ids := public.crm_v2_client_ids(k.id);
  return jsonb_build_object(
    'do_not_contact', customer.marketing_do_not_contact(k),
    'statuses', (
      select jsonb_agg(jsonb_build_object(
               'channel', ch.channel, 'purpose', pu.purpose,
               'status', coalesce(l.status, 'not_asked'),
               'allowed', not customer.marketing_do_not_contact(k) and l.status is not distinct from 'opted_in',
               'since', l.effective_at, 'method', l.method,
               'recorded_by', (select u.employee_name from public.user_profiles u where u.id = l.recorded_by))
             order by ch.ord, pu.ord)
        from (values ('whatsapp', 1), ('sms', 2), ('call', 3), ('email', 4)) ch(channel, ord)
        cross join (values ('offers', 1), ('greetings', 2), ('events', 3)) pu(purpose, ord)
        left join customer.marketing_consent_latest(k.id) l on l.channel = ch.channel and l.purpose = pu.purpose),
    'history_total', (select count(*) from customer.marketing_consents c where c.client_id = any (v_ids)),
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', c.id, 'channel', c.channel, 'purpose', c.purpose, 'status', c.status, 'method', c.method,
               'effective_at', c.effective_at, 'recorded_at', c.recorded_at, 'note', c.note,
               'recorded_by', (select u.employee_name from public.user_profiles u where u.id = c.recorded_by),
               'branch', (select b.name from public.branches b where b.id = c.branch_id),
               'batch_id', c.batch_id)
             order by c.effective_at desc, c.recorded_at desc, c.seq desc), '[]'::jsonb)
        from (select * from customer.marketing_consents c where c.client_id = any (v_ids)
               order by c.effective_at desc, c.recorded_at desc, c.seq desc limit v_limit) c));
end $$;
revoke all on function public.crm_v2_consent(text, integer) from public, anon;
grant execute on function public.crm_v2_consent(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Write
-- ---------------------------------------------------------------------------
create function public.crm_v2_record_consent(
  p_client_code text, p_channels text[], p_purposes text[], p_status text, p_method text,
  p_effective_at timestamptz default null, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_me public.user_profiles := public.current_profile();
  k customer.clients;
  v_channels text[] := (select array_agg(distinct x order by x) from unnest(coalesce(p_channels, '{}'::text[])) x where x is not null);
  v_purposes text[] := (select array_agg(distinct x order by x) from unnest(coalesce(p_purposes, '{}'::text[])) x where x is not null);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_at timestamptz := coalesce(p_effective_at, clock_timestamp());
  v_batch uuid := gen_random_uuid();
  v_rows integer;
begin
  k := public.crm_v2_client_for_write(v_tenant, p_client_code);
  if p_status is null or p_status not in ('opted_in', 'opted_out') then
    raise exception 'Choose whether the customer agreed or opted out' using errcode = '22023';
  end if;
  if v_channels is null or not v_channels <@ array['call', 'email', 'sms', 'whatsapp'] then
    raise exception 'Choose at least one channel' using errcode = '22023';
  end if;
  if v_purposes is null or not v_purposes <@ array['events', 'greetings', 'offers'] then
    raise exception 'Choose at least one kind of message' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('in_person', 'signed_form', 'phone_call', 'message_reply', 'email_reply', 'online_form', 'other') then
    raise exception 'Choose how the customer told us' using errcode = '22023';
  end if;
  if p_method = 'other' and v_note is null then
    raise exception 'Say how the customer told us' using errcode = '22023';
  end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  if v_at > now() + interval '5 minutes' or v_at < now() - interval '5 years' then
    raise exception 'Choose the date the customer told us: today or up to five years ago' using errcode = '22023';
  end if;

  insert into customer.marketing_consents (tenant_id, client_id, channel, purpose, status, method, effective_at, note, branch_id, recorded_by, batch_id)
  select v_tenant, k.id, ch, pu, p_status, p_method, v_at, v_note, v_me.branch_id, v_me.id, v_batch
    from unnest(v_channels) ch cross join unnest(v_purposes) pu;
  get diagnostics v_rows = row_count;

  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_me.id, 'crm_v2_consent_recorded', 'customer', k.id,
          jsonb_build_object('client_code', k.client_code, 'batch_id', v_batch, 'status', p_status, 'method', p_method,
                             'channels', to_jsonb(v_channels), 'purposes', to_jsonb(v_purposes), 'effective_at', v_at,
                             'has_note', v_note is not null, 'rows', v_rows));
  return public.crm_v2_consent(k.client_code);
end $$;
revoke all on function public.crm_v2_record_consent(text, text[], text[], text, text, timestamptz, text) from public, anon;
grant execute on function public.crm_v2_record_consent(text, text[], text[], text, text, timestamptz, text) to authenticated;

notify pgrst, 'reload schema';
