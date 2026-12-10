-- 0527 Verified customer data (Customer Master Database V2, objective 3).
--
-- Owner, 2026-12-10: "people just fill the RUNO form, they dont have any
-- option to mark as correct. but in our app, there should be an option to.
-- other than that, i should be able to select the sheets which i know are
-- correct and all the data from that sheet should be marked as correct."
--
-- Verified, not yet verified, wrong number and do not contact are different
-- things. A customer nobody has checked keeps the ordinary display; nothing
-- here changes a name, a number, an answer or who is the same person.
--
--   * customer.verifications: one row per piece of evidence. Who, when, how
--     (a staff check in the app, or a trusted sheet row), which number, what
--     was confirmed, an optional note. Evidence is withdrawn, never deleted,
--     so its history stays.
--       confirmed     Right person on this number (name and number), plus any
--                     details ticked (date of birth, anniversary, address,
--                     email).
--       partial       The number is right, the name was not confirmed (for
--                     example a family member answered).
--       needs_check   Could not confirm; check again.
--       wrong_number  This number is not this customer.
--     Each number counts on its own: confirming one number never confirms the
--     customer's other numbers. Per number the latest staff decision wins over
--     any sheet, then the latest evidence; a number the customer no longer
--     holds stops counting.
--   * Customer status (clients.verify_status, verified_phones, wrong_phones,
--     verified_at) is worked out from the evidence by triggers: verified when
--     any number is confirmed, else "number verified", else needs checking,
--     else wrong number. Merges, separations and reversals move the evidence
--     with the numbers and sheet rows (0526 journal included).
--   * Staff: public.customer_verify, permission customers.verify (Super
--     Admin, Admin, Manager, CRM), only for customers the person may open.
--     A person can withdraw their own check; customers.trusted_sources can
--     withdraw anyone's.
--   * Trusted sheets: a Super Admin (customers.trusted_sources) marks a sheet
--     tab as trusted for rows already read, rows read from now on, or both,
--     after an exact impact preview. Each row confirms the numbers of its
--     customer that are written in that row; nothing else. Untrusting a sheet
--     withdraws only that sheet's evidence: staff checks and other sheets stay.
--     A background job (customer-verify, every minute) applies and withdraws
--     in batches, counts the previews and the rows per sheet; it resumes where
--     it stopped.
--   * Display: a filter on the Client database, "Verified" columns in Table
--     view (so also filters and exports), the customer page, and an overview
--     for the directors (customer_verification_overview).

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.verify', 'action', null, '{super_admin,admin,manager,crm}', 125),
('customers.trusted_sources', 'action', null, '{super_admin}', 126);
-- permission-catalog:end

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create function customer.verify_fields() returns text[]
language sql immutable set search_path = '' as $$ select array['name', 'phone', 'dob', 'anniversary', 'address', 'email', 'purchase'] $$;

create table customer.trusted_sources (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source text not null references customer.source_tables(source),
  fields text[] not null check (fields <@ customer.verify_fields() and fields @> array['name', 'phone']),
  scope text not null check (scope in ('past', 'future', 'both')),
  note text check (length(note) <= 500),
  marked_by uuid references public.user_profiles(id),
  marked_at timestamptz not null default now(),
  removed_by uuid references public.user_profiles(id),
  removed_at timestamptz,
  remove_note text check (length(remove_note) <= 500),
  -- Background progress: rows applied in row_key order, and withdrawal after removal.
  after_key text,
  applied_rows integer not null default 0,
  applied_done_at timestamptz,
  withdrawn_done_at timestamptz
);
create unique index trusted_sources_one_active on customer.trusted_sources (tenant_id, source) where removed_at is null;
comment on table customer.trusted_sources is
  'Migration 0527: sheet tabs a Super Admin trusts. Each row of such a tab confirms the numbers of its customer written in that row. Changes keep the history: a removed or changed designation keeps its row.';

create table customer.verifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  client_id uuid not null references customer.clients(id) on delete cascade,
  phone text,
  outcome text not null check (outcome in ('confirmed', 'partial', 'needs_check', 'wrong_number')),
  fields text[] not null default '{}' check (fields <@ customer.verify_fields()),
  method text not null check (method in ('employee', 'form', 'trusted_source')),
  trusted_source_id uuid references customer.trusted_sources(id),
  source_row uuid references customer.ingest_rows(id) on delete set null,
  form_submission_id uuid,
  interaction_id uuid,
  verified_by uuid references public.user_profiles(id),
  verified_by_name text,
  verified_at timestamptz not null default now(),
  note text check (length(note) <= 500),
  withdrawn_at timestamptz,
  withdrawn_by uuid references public.user_profiles(id),
  withdrawn_reason text,
  created_at timestamptz not null default now(),
  check ((method = 'trusted_source') = (trusted_source_id is not null))
);
create index verifications_client_idx on customer.verifications (client_id);
create unique index verifications_trusted_once_idx on customer.verifications (trusted_source_id, source_row, phone)
  where trusted_source_id is not null and withdrawn_at is null;
create index verifications_trusted_active_idx on customer.verifications (trusted_source_id) where withdrawn_at is null;
create index verifications_row_idx on customer.verifications (source_row) where source_row is not null;
create index verifications_time_idx on customer.verifications (tenant_id, verified_at) where withdrawn_at is null;
create index verifications_by_idx on customer.verifications (verified_by, verified_at) where verified_by is not null;
comment on table customer.verifications is
  'Migration 0527: evidence that a customer and a number are right (or wrong). Withdrawn, never deleted. Per number the latest staff decision wins over any sheet.';

alter table customer.clients
  add column verify_status text check (verify_status in ('verified', 'partial', 'needs_check', 'wrong_number')),
  add column verified_phones text[] not null default '{}',
  add column wrong_phones text[] not null default '{}',
  add column verified_at timestamptz;
create index clients_verify_status_idx on customer.clients (tenant_id, verify_status) where verify_status is not null;

-- Rows of trusted sheets that changed since they were applied.
create table customer.verify_queue (
  row_id uuid primary key references customer.ingest_rows(id) on delete cascade,
  queued_at timestamptz not null default now()
);

-- Rows and customers per sheet tab, counted in the background.
create table customer.source_row_stats (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source text not null references customer.source_tables(source),
  rows integer not null,
  customers integer not null,
  counted_at timestamptz not null,
  primary key (tenant_id, source)
);

-- Impact previews, counted in the background in batches.
create table customer.trusted_source_previews (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source text not null references customer.source_tables(source),
  wanted_at timestamptz not null default now(),
  started_at timestamptz,
  after_key text,
  rows_seen integer not null default 0,
  rows_without_number integer not null default 0,
  counted_at timestamptz,
  result jsonb,
  primary key (tenant_id, source)
);
create table customer.trusted_preview_items (
  tenant_id uuid not null,
  source text not null,
  client_id uuid not null,
  phone text not null,
  primary key (tenant_id, source, client_id, phone)
);

do $$
declare t text;
begin
  foreach t in array array['trusted_sources', 'verifications', 'verify_queue', 'source_row_stats', 'trusted_source_previews', 'trusted_preview_items'] loop
    execute format('alter table customer.%I enable row level security', t);
    execute format('revoke all on customer.%I from public, anon, authenticated', t);
    execute format('grant all on customer.%I to service_role', t);
  end loop;
end $$;

-- Identity changes (0526) record the evidence too, so a reversal brings it back exactly.
create trigger journal_identity after insert or update or delete on customer.verifications for each row
  when (coalesce(current_setting('customer.identity_change', true), '') <> '')
  execute function customer.journal_identity_row();

-- ---------------------------------------------------------------------------
-- 2. A customer's status, from the evidence
-- ---------------------------------------------------------------------------
-- Per number: the latest staff decision, else the latest sheet; only numbers the customer holds now.
-- Verified when any number is confirmed, else number verified, else needs checking, else wrong number.
-- One set-based pass for any number of customers (a batch of a sheet refreshes thousands at once).
create function customer.refresh_clients_verification(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with ids as (select distinct u as id from unnest(p_ids) u where u is not null),
  w as (
    select distinct on (v.client_id, coalesce(v.phone, '')) v.client_id, v.phone, v.outcome, v.verified_at
      from customer.verifications v
      join ids on ids.id = v.client_id
     where v.withdrawn_at is null
       and (v.phone is null or exists (select 1 from customer.client_phones p where p.client_id = v.client_id and p.phone = v.phone))
     order by v.client_id, coalesce(v.phone, ''), (v.method <> 'trusted_source') desc, v.verified_at desc, v.created_at desc, v.id),
  s as (
    select ids.id,
           case when bool_or(w.outcome = 'confirmed') then 'verified'
                when bool_or(w.outcome = 'partial') then 'partial'
                when bool_or(w.outcome = 'needs_check') then 'needs_check'
                when bool_or(w.outcome = 'wrong_number') then 'wrong_number' end as status,
           coalesce(array_agg(w.phone order by w.phone) filter (where w.outcome in ('confirmed', 'partial') and w.phone is not null), '{}') as phones,
           coalesce(array_agg(w.phone order by w.phone) filter (where w.outcome = 'wrong_number' and w.phone is not null), '{}') as wrong,
           max(w.verified_at) filter (where w.outcome in ('confirmed', 'partial')) as at
      from ids left join w on w.client_id = ids.id
     group by ids.id)
  update customer.clients c
     set verify_status = s.status, verified_phones = s.phones, wrong_phones = s.wrong, verified_at = s.at
    from s
   where c.id = s.id
     and (c.verify_status, c.verified_phones, c.wrong_phones, c.verified_at) is distinct from (s.status, s.phones, s.wrong, s.at);
  get diagnostics n = row_count;
  return n;
end $$;

-- Every change of evidence updates the customer at once (batch jobs refresh their customers together instead).
create function customer.on_verification_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('customer.verify_bulk', true), '') = 'on' then return null; end if;
  perform customer.refresh_clients_verification(array[
    case when tg_op <> 'INSERT' then old.client_id end,
    case when tg_op <> 'DELETE' then new.client_id end]);
  return null;
end $$;
create trigger verifications_status after insert or update or delete on customer.verifications
  for each row execute function customer.on_verification_change();

-- A number moving to another customer (merge, separation, split) moves what counts.
create function customer.on_client_phone_verification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from customer.verifications v
              where v.client_id in (old.client_id, case when tg_op = 'UPDATE' then new.client_id end)
                and v.phone in (old.phone, case when tg_op = 'UPDATE' then new.phone end)) then
    perform customer.refresh_clients_verification(array[old.client_id, case when tg_op = 'UPDATE' then new.client_id end]);
  end if;
  return null;
end $$;
create trigger client_phones_verification after update of client_id, phone or delete on customer.client_phones
  for each row execute function customer.on_client_phone_verification();

-- A merge takes the removed customer's evidence with everything else.
do $$
declare body text;
  v_old text := $o$  update customer.enquiries set client_id = p_keep_client_id where client_id = p_remove_client_id;$o$;
  v_new text := $n$  update customer.enquiries set client_id = p_keep_client_id where client_id = p_remove_client_id;
  -- 0527: checks of the customer and its numbers.
  update customer.verifications set client_id = p_keep_client_id where client_id = p_remove_client_id;$n$;
begin
  body := replace(pg_get_functiondef('customer.merge_related(uuid,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0527: merge_related has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- A separation gives back the evidence of the numbers and sheet rows it gives back.
do $$
declare body text;
  v_old text := $o$  -- Both profiles are rebuilt from what each now holds.$o$;
  v_new text := $n$  -- 0527: checks of the numbers and sheet rows that go back.
  update customer.verifications set client_id = v_rem.id
   where client_id = v_keep.id and (phone = any (v_phones) or source_row = any (v_rows));

  -- Both profiles are rebuilt from what each now holds.$n$;
begin
  body := replace(pg_get_functiondef('customer.separate_merge(uuid,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0527: separate_merge has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- A sheet row that changes, moves or goes is looked at again; a deleted row's sheet evidence is withdrawn.
create function customer.on_ingest_row_trust() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update customer.verifications set withdrawn_at = now(), withdrawn_reason = 'The sheet row was deleted'
     where source_row = old.id and method = 'trusted_source' and withdrawn_at is null;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.client_id is not distinct from old.client_id and new.removed_at is not distinct from old.removed_at
     and new.payload is not distinct from old.payload then
    return new;
  end if;
  if exists (select 1 from customer.trusted_sources t where t.tenant_id = new.tenant_id and t.source = new.source and t.removed_at is null)
     or (tg_op = 'UPDATE' and exists (select 1 from customer.verifications v where v.source_row = new.id and v.method = 'trusted_source' and v.withdrawn_at is null)) then
    insert into customer.verify_queue (row_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger ingest_rows_trust after insert or update of client_id, removed_at, payload on customer.ingest_rows
  for each row execute function customer.on_ingest_row_trust();
create trigger ingest_rows_trust_deleted before delete on customer.ingest_rows
  for each row execute function customer.on_ingest_row_trust();

-- ---------------------------------------------------------------------------
-- 3. What the customer page shows
-- ---------------------------------------------------------------------------
create function customer.client_verification_json(p_client uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', c.verify_status, 'verified_at', c.verified_at,
    'verified_phones', to_jsonb(c.verified_phones), 'wrong_phones', to_jsonb(c.wrong_phones),
    'can_verify', public.has_permission('customers.verify'),
    'phones', (
      select coalesce(jsonb_agg(jsonb_build_object('phone', w.phone, 'outcome', w.outcome, 'method', w.method, 'at', w.verified_at) order by w.phone), '[]'::jsonb)
        from (select distinct on (v.phone) v.phone, v.outcome, v.method, v.verified_at
                from customer.verifications v
               where v.client_id = c.id and v.withdrawn_at is null and v.phone is not null
                 and exists (select 1 from customer.client_phones p where p.client_id = c.id and p.phone = v.phone)
               order by v.phone, (v.method <> 'trusted_source') desc, v.verified_at desc, v.created_at desc, v.id) w),
    'evidence', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', v.id, 'phone', v.phone, 'outcome', v.outcome, 'fields', to_jsonb(v.fields), 'method', v.method,
          'source_label', st.label, 'by', coalesce(v.verified_by_name, u.employee_name), 'at', v.verified_at, 'note', v.note,
          'withdrawn_at', v.withdrawn_at, 'withdrawn_reason', v.withdrawn_reason,
          'can_withdraw', v.withdrawn_at is null and v.method <> 'trusted_source'
                          and ((v.verified_by is not null and v.verified_by = (select p.id from public.current_profile() p))
                               or public.has_permission('customers.trusted_sources')))
        order by v.verified_at desc, v.created_at desc), '[]'::jsonb)
        from (select * from customer.verifications x where x.client_id = c.id order by x.verified_at desc, x.created_at desc limit 50) v
        left join customer.trusted_sources t on t.id = v.trusted_source_id
        left join customer.source_tables st on st.source = t.source
        left join public.user_profiles u on u.id = v.verified_by),
    'evidence_total', (select count(*) from customer.verifications x where x.client_id = c.id))
  from customer.clients c where c.id = p_client;
$$;

do $$
declare body text;
  v_old text := $o$  return customer.strip_sensitive(r);$o$;
  v_new text := $n$  -- 0527: what has been verified, by whom and how.
  r := r || jsonb_build_object('verification', customer.client_verification_json((r #>> '{client,id}')::uuid));
  return customer.strip_sensitive(r);$n$;
begin
  body := replace(pg_get_functiondef('public.customer_get_client_page(text)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0527: customer_get_client_page has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Staff checks
-- ---------------------------------------------------------------------------
create function public.customer_verify(p_client_id uuid, p_phone text, p_outcome text, p_fields text[] default '{}', p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles; c customer.clients; v_phone text; v_fields text[]; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.verify')) then
    raise exception 'You cannot verify customers' using errcode = '42501';
  end if;
  select * into v_me from public.current_profile();
  select * into c from customer.clients where id = p_client_id and tenant_id = public.current_tenant_id() for update;
  if c.id is null or not customer.franchise_visible(c.franchise_group_id) then raise exception 'Client not found' using errcode = 'P0002'; end if;
  if c.merged_into_client_id is not null then raise exception 'This customer was joined into another; verify that one' using errcode = '22023'; end if;
  if p_outcome is null or p_outcome not in ('confirmed', 'partial', 'needs_check', 'wrong_number') then
    raise exception 'Choose what the check found' using errcode = '22023';
  end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;

  v_phone := customer.normalize_phone(p_phone);
  if p_phone is not null and btrim(p_phone) <> '' and (v_phone is null or not exists (
       select 1 from customer.client_phones p where p.client_id = c.id and p.phone = v_phone)) then
    raise exception 'That number is not one of this customer''s numbers' using errcode = '22023';
  end if;
  if v_phone is null and exists (select 1 from customer.client_phones p where p.client_id = c.id) then
    raise exception 'Choose the number you checked' using errcode = '22023';
  end if;

  -- Only what was confirmed is recorded: the number with any confirmation, the name only with "Confirmed".
  v_fields := array(select distinct f from unnest(coalesce(p_fields, '{}')) f where f = any (customer.verify_fields()) order by 1);
  v_fields := case p_outcome
    when 'confirmed' then array(select distinct f from unnest(v_fields || array['name', 'phone']) f where v_phone is not null or f <> 'phone' order by 1)
    when 'partial' then array(select distinct f from unnest(array_remove(v_fields, 'name') || array['phone']) f order by 1)
    else '{}'::text[] end;

  -- A double tap records once.
  select v.id into v_id from customer.verifications v
   where v.client_id = c.id and v.method = 'employee' and v.verified_by = v_me.id and v.withdrawn_at is null
     and v.phone is not distinct from v_phone and v.outcome = p_outcome and v.fields = v_fields
     and v.note is not distinct from v_note and v.verified_at > now() - interval '2 minutes';
  if v_id is null then
    insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, verified_by, verified_by_name, note)
    values (c.tenant_id, c.id, v_phone, p_outcome, v_fields, 'employee', v_me.id, v_me.employee_name, v_note)
    returning id into v_id;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (c.tenant_id, v_me.id, 'customer_verified', 'customer', c.id,
            jsonb_build_object('client_code', c.client_code, 'outcome', p_outcome, 'fields', to_jsonb(v_fields), 'verification_id', v_id,
                               'phone_last_digits', right(v_phone, 4)));
  end if;
  return customer.client_verification_json(c.id);
end $$;
revoke all on function public.customer_verify(uuid, text, text, text[], text) from public, anon;
grant execute on function public.customer_verify(uuid, text, text, text[], text) to authenticated, service_role;

create function public.customer_verify_withdraw(p_verification_id uuid, p_reason text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v customer.verifications; v_me public.user_profiles; c customer.clients;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_me from public.current_profile();
  select * into v from customer.verifications where id = p_verification_id and tenant_id = public.current_tenant_id() for update;
  if v.id is null then raise exception 'Check not found' using errcode = 'P0002'; end if;
  select * into c from customer.clients where id = v.client_id;
  if not customer.franchise_visible(c.franchise_group_id) then raise exception 'Check not found' using errcode = 'P0002'; end if;
  if v.method = 'trusted_source' then raise exception 'A trusted sheet''s check goes when the sheet is no longer trusted' using errcode = '22023'; end if;
  if not ((v.verified_by = v_me.id and public.has_permission('customers.verify')) or public.has_permission('customers.trusted_sources')) then
    raise exception 'Only the person who checked, or a Super Admin, can withdraw this' using errcode = '42501';
  end if;
  if v.withdrawn_at is null then
    update customer.verifications
       set withdrawn_at = now(), withdrawn_by = v_me.id, withdrawn_reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Withdrawn')
     where id = v.id;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (v.tenant_id, v_me.id, 'customer_verification_withdrawn', 'customer', v.client_id,
            jsonb_build_object('verification_id', v.id, 'outcome', v.outcome, 'by', v.verified_by), jsonb_build_object('reason', p_reason));
  end if;
  return customer.client_verification_json(v.client_id);
end $$;
revoke all on function public.customer_verify_withdraw(uuid, text) from public, anon;
grant execute on function public.customer_verify_withdraw(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Trusted sheets
-- ---------------------------------------------------------------------------
create function customer.trust_covers(p_scope text, p_marked_at timestamptz, p_received_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select case p_scope when 'both' then true when 'past' then p_received_at <= p_marked_at else p_received_at > p_marked_at end;
$$;

-- The digits a phone is matched by inside a sheet row: its last ten (or all of a shorter one).
create function customer.phone_tail(p_phone text) returns text
language sql immutable set search_path = '' as $$ select case when length(p_phone) >= 10 then right(p_phone, 10) else p_phone end $$;

create function public.customer_trusted_sources() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  return jsonb_build_object(
    'can_manage', public.has_permission('customers.trusted_sources'),
    'sources', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'source', st.source, 'label', st.label, 'one_time', st.one_time, 'franchise_code', st.franchise_code,
          'rows', s.rows, 'customers', s.customers, 'counted_at', s.counted_at,
          'trust', case when t.id is not null then jsonb_build_object(
              'id', t.id, 'fields', to_jsonb(t.fields), 'scope', t.scope, 'note', t.note, 'marked_at', t.marked_at,
              'marked_by', mu.employee_name, 'applied_rows', t.applied_rows, 'applied', t.applied_done_at is not null or t.scope = 'future',
              'customers', (select count(distinct v.client_id) from customer.verifications v where v.trusted_source_id = t.id and v.withdrawn_at is null)) end,
          'removing', exists (select 1 from customer.trusted_sources r where r.tenant_id = v_tenant and r.source = st.source
                               and r.removed_at is not null and r.withdrawn_done_at is null),
          'preview', case when p.source is not null then jsonb_build_object(
              'wanted_at', p.wanted_at, 'counted_at', p.counted_at, 'rows_seen', p.rows_seen,
              'ready', p.counted_at is not null and p.counted_at >= p.wanted_at, 'result', p.result) end)
        order by (t.id is null), st.label), '[]'::jsonb)
        from customer.source_tables st
        left join customer.source_row_stats s on s.tenant_id = v_tenant and s.source = st.source
        left join customer.trusted_sources t on t.tenant_id = v_tenant and t.source = st.source and t.removed_at is null
        left join public.user_profiles mu on mu.id = t.marked_by
        left join customer.trusted_source_previews p on p.tenant_id = v_tenant and p.source = st.source),
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'source', t.source, 'label', st.label, 'fields', to_jsonb(t.fields), 'scope', t.scope, 'note', t.note,
          'marked_at', t.marked_at, 'marked_by', mu.employee_name, 'removed_at', t.removed_at, 'removed_by', ru.employee_name,
          'remove_note', t.remove_note) order by coalesce(t.removed_at, t.marked_at) desc), '[]'::jsonb)
        from (select * from customer.trusted_sources x where x.tenant_id = v_tenant order by coalesce(x.removed_at, x.marked_at) desc limit 100) t
        join customer.source_tables st on st.source = t.source
        left join public.user_profiles mu on mu.id = t.marked_by
        left join public.user_profiles ru on ru.id = t.removed_by));
end $$;
revoke all on function public.customer_trusted_sources() from public, anon;
grant execute on function public.customer_trusted_sources() to authenticated, service_role;

-- Ask for the impact of trusting a sheet; the background counts it (usually within a minute or two).
create function public.customer_trusted_source_preview(p_source text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.trusted_sources')) then
    raise exception 'Only a Super Admin can choose trusted sheets' using errcode = '42501';
  end if;
  if not exists (select 1 from customer.source_tables where source = p_source) then raise exception 'Sheet not found' using errcode = 'P0002'; end if;
  v_tenant := public.current_tenant_id();
  insert into customer.trusted_source_previews (tenant_id, source, wanted_at) values (v_tenant, p_source, now())
  on conflict (tenant_id, source) do update set wanted_at = case
    -- A preview counted in the last 10 minutes is shown as it is.
    when customer.trusted_source_previews.counted_at > now() - interval '10 minutes'
         and customer.trusted_source_previews.counted_at >= customer.trusted_source_previews.wanted_at
      then customer.trusted_source_previews.wanted_at
    else now() end;
  return (select jsonb_build_object('wanted_at', p.wanted_at, 'counted_at', p.counted_at, 'rows_seen', p.rows_seen,
                                    'ready', p.counted_at is not null and p.counted_at >= p.wanted_at, 'result', p.result)
            from customer.trusted_source_previews p where p.tenant_id = v_tenant and p.source = p_source);
end $$;
revoke all on function public.customer_trusted_source_preview(text) from public, anon;
grant execute on function public.customer_trusted_source_preview(text) to authenticated, service_role;

-- Trust a sheet, or change what or when it is trusted for (the old designation ends; its evidence is replaced).
create function public.customer_trusted_source_set(p_source text, p_fields text[], p_scope text, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_me public.user_profiles; v_fields text[]; t customer.trusted_sources; p customer.trusted_source_previews; v_id uuid;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.trusted_sources')) then
    raise exception 'Only a Super Admin can choose trusted sheets' using errcode = '42501';
  end if;
  if not exists (select 1 from customer.source_tables where source = p_source) then raise exception 'Sheet not found' using errcode = 'P0002'; end if;
  if p_scope is null or p_scope not in ('past', 'future', 'both') then raise exception 'Choose which rows to trust' using errcode = '22023'; end if;
  v_fields := array(select distinct f from unnest(coalesce(p_fields, '{}') || array['name', 'phone']) f order by 1);
  if not v_fields <@ customer.verify_fields() then raise exception 'Unknown detail in the list' using errcode = '22023'; end if;
  if length(p_note) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  select * into v_me from public.current_profile();
  perform pg_advisory_xact_lock(527, hashtext(p_source));

  -- Rows already read are trusted only after their impact was seen.
  if p_scope in ('past', 'both') then
    select * into p from customer.trusted_source_previews where tenant_id = v_tenant and source = p_source;
    if p.counted_at is null or p.counted_at < p.wanted_at or p.counted_at < now() - interval '1 day' then
      raise exception 'See the preview of this sheet first' using errcode = '22023';
    end if;
  end if;

  select * into t from customer.trusted_sources where tenant_id = v_tenant and source = p_source and removed_at is null for update;
  if t.id is not null and t.fields = v_fields and t.scope = p_scope then return public.customer_trusted_sources(); end if;
  if t.id is not null then
    update customer.trusted_sources set removed_at = now(), removed_by = v_me.id, remove_note = 'Changed' where id = t.id;
  end if;
  insert into customer.trusted_sources (tenant_id, source, fields, scope, note, marked_by)
  values (v_tenant, p_source, v_fields, p_scope, nullif(btrim(coalesce(p_note, '')), ''), v_me.id)
  returning id into v_id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_tenant, v_me.id, 'customer_trusted_source_set', 'customer', v_id,
          case when t.id is not null then jsonb_build_object('fields', to_jsonb(t.fields), 'scope', t.scope) end,
          jsonb_build_object('source', p_source, 'fields', to_jsonb(v_fields), 'scope', p_scope, 'preview', p.result));
  return public.customer_trusted_sources();
end $$;
revoke all on function public.customer_trusted_source_set(text, text[], text, text) from public, anon;
grant execute on function public.customer_trusted_source_set(text, text[], text, text) to authenticated, service_role;

create function public.customer_trusted_source_remove(p_source text, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_me public.user_profiles; t customer.trusted_sources;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.trusted_sources')) then
    raise exception 'Only a Super Admin can choose trusted sheets' using errcode = '42501';
  end if;
  v_tenant := public.current_tenant_id();
  select * into v_me from public.current_profile();
  select * into t from customer.trusted_sources where tenant_id = v_tenant and source = p_source and removed_at is null for update;
  if t.id is not null then
    update customer.trusted_sources set removed_at = now(), removed_by = v_me.id, remove_note = nullif(btrim(coalesce(p_note, '')), '') where id = t.id;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
    values (v_tenant, v_me.id, 'customer_trusted_source_removed', 'customer', t.id,
            jsonb_build_object('source', p_source, 'fields', to_jsonb(t.fields), 'scope', t.scope), jsonb_build_object('note', p_note));
  end if;
  return public.customer_trusted_sources();
end $$;
revoke all on function public.customer_trusted_source_remove(text, text) from public, anon;
grant execute on function public.customer_trusted_source_remove(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Background: apply, withdraw, re-check changed rows, previews, sheet counts
-- ---------------------------------------------------------------------------
-- One batch of a trusted sheet's rows, in row_key order. Returns rows read.
create function customer.trust_apply_batch(p_trust uuid, p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare t customer.trusted_sources; v_rows integer; v_last text; v_clients uuid[];
begin
  select * into t from customer.trusted_sources where id = p_trust for update;
  if t.id is null or t.removed_at is not null or t.applied_done_at is not null then return 0; end if;
  if t.scope = 'future' then
    update customer.trusted_sources set applied_done_at = now() where id = t.id;
    return 0;
  end if;
  perform set_config('customer.verify_bulk', 'on', true);
  if to_regclass('pg_temp.trust_batch') is null then create temp table trust_batch (id uuid, tenant_id uuid, client_id uuid, received_at timestamptz, removed_at timestamptz, row_key text, digits text) on commit drop; end if;
  truncate pg_temp.trust_batch;
  insert into pg_temp.trust_batch
  select r.id, r.tenant_id, r.client_id, r.received_at, r.removed_at, r.row_key, regexp_replace(r.payload::text, '\D', '', 'g')
    from customer.ingest_rows r
   where r.tenant_id = t.tenant_id and r.source = t.source and r.row_key > coalesce(t.after_key, '')
   order by r.row_key limit p_limit;
  get diagnostics v_rows = row_count;
  select max(row_key) into v_last from pg_temp.trust_batch;

  with ins as (
    insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, trusted_source_id, source_row, verified_by, verified_at)
    select b.tenant_id, b.client_id, p.phone, 'confirmed', t.fields, 'trusted_source', t.id, b.id, t.marked_by, greatest(t.marked_at, b.received_at)
      from pg_temp.trust_batch b
      join customer.client_phones p on p.client_id = b.client_id
     where b.client_id is not null and b.removed_at is null and customer.trust_covers(t.scope, t.marked_at, b.received_at)
       and strpos(b.digits, customer.phone_tail(p.phone)) > 0
    on conflict do nothing
    returning client_id)
  select array_agg(distinct client_id) into v_clients from ins;
  perform customer.refresh_clients_verification(coalesce(v_clients, '{}'));

  update customer.trusted_sources
     set after_key = coalesce(v_last, after_key), applied_rows = applied_rows + v_rows,
         applied_done_at = case when v_rows < p_limit then now() end
   where id = t.id;
  perform set_config('customer.verify_bulk', '', true);
  return v_rows;
end $$;

-- One batch of a removed designation's evidence withdrawn. Returns rows withdrawn.
create function customer.trust_withdraw_batch(p_trust uuid, p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare t customer.trusted_sources; n integer; v_clients uuid[];
begin
  select * into t from customer.trusted_sources where id = p_trust for update;
  if t.id is null or t.removed_at is null or t.withdrawn_done_at is not null then return 0; end if;
  perform set_config('customer.verify_bulk', 'on', true);
  with w as (
    update customer.verifications v
       set withdrawn_at = now(), withdrawn_by = t.removed_by,
           withdrawn_reason = case when t.remove_note = 'Changed' then 'The trusted sheet was changed' else 'The sheet is no longer trusted' end
     where v.id in (select x.id from customer.verifications x where x.trusted_source_id = t.id and x.withdrawn_at is null limit p_limit)
    returning v.client_id)
  select count(*), array_agg(distinct client_id) into n, v_clients from w;
  perform customer.refresh_clients_verification(coalesce(v_clients, '{}'));
  if n < p_limit then update customer.trusted_sources set withdrawn_done_at = now() where id = t.id; end if;
  perform set_config('customer.verify_bulk', '', true);
  return n;
end $$;

-- Rows of trusted sheets that changed: their sheet evidence is made to match the row again.
create function customer.trust_queue_batch(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; v_clients uuid[];
begin
  perform set_config('customer.verify_bulk', 'on', true);
  if to_regclass('pg_temp.trust_queue_rows') is null then create temp table trust_queue_rows (row_id uuid primary key) on commit drop; end if;
  truncate pg_temp.trust_queue_rows;
  with q as (delete from customer.verify_queue where row_id in (select row_id from customer.verify_queue order by queued_at limit p_limit) returning row_id)
  insert into pg_temp.trust_queue_rows select row_id from q;
  get diagnostics n = row_count;
  if n = 0 then perform set_config('customer.verify_bulk', '', true); return 0; end if;

  with cur as (
    select t.id as tid, t.fields, t.marked_by, t.marked_at, r.id as rid, r.tenant_id, r.client_id, p.phone, r.received_at
      from pg_temp.trust_queue_rows q
      join customer.ingest_rows r on r.id = q.row_id
      join customer.trusted_sources t on t.tenant_id = r.tenant_id and t.source = r.source and t.removed_at is null
      join customer.client_phones p on p.client_id = r.client_id
     where r.client_id is not null and r.removed_at is null and customer.trust_covers(t.scope, t.marked_at, r.received_at)
       and strpos(regexp_replace(r.payload::text, '\D', '', 'g'), customer.phone_tail(p.phone)) > 0),
  wd as (
    update customer.verifications v set withdrawn_at = now(), withdrawn_reason = 'The sheet row changed'
     where v.source_row in (select row_id from pg_temp.trust_queue_rows) and v.method = 'trusted_source' and v.withdrawn_at is null
       and not exists (select 1 from cur where cur.tid = v.trusted_source_id and cur.rid = v.source_row and cur.client_id = v.client_id and cur.phone = v.phone)
    returning v.client_id),
  ins as (
    insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, trusted_source_id, source_row, verified_by, verified_at)
    select cur.tenant_id, cur.client_id, cur.phone, 'confirmed', cur.fields, 'trusted_source', cur.tid, cur.rid, cur.marked_by, greatest(cur.marked_at, cur.received_at)
      from cur
    on conflict do nothing
    returning client_id)
  select array_agg(distinct x) into v_clients from (select client_id as x from wd union select client_id from ins) s;
  perform customer.refresh_clients_verification(coalesce(v_clients, '{}'));
  perform set_config('customer.verify_bulk', '', true);
  return n;
end $$;

-- One batch of a preview. Returns true when the preview is finished.
create function customer.trust_preview_batch(p_tenant uuid, p_source text, p_limit integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare p customer.trusted_source_previews; v_rows integer; v_last text; v_nonum integer;
begin
  select * into p from customer.trusted_source_previews where tenant_id = p_tenant and source = p_source for update;
  if p.source is null or (p.counted_at is not null and p.counted_at >= p.wanted_at) then return true; end if;
  if p.started_at is null or p.started_at < p.wanted_at then
    delete from customer.trusted_preview_items where tenant_id = p_tenant and source = p_source;
    update customer.trusted_source_previews set started_at = now(), after_key = null, rows_seen = 0, rows_without_number = 0
     where tenant_id = p_tenant and source = p_source returning * into p;
  end if;

  if to_regclass('pg_temp.preview_batch') is null then create temp table preview_batch (id uuid, client_id uuid, row_key text, digits text) on commit drop; end if;
  truncate pg_temp.preview_batch;
  insert into pg_temp.preview_batch
  select r.id, r.client_id, r.row_key, regexp_replace(r.payload::text, '\D', '', 'g')
    from customer.ingest_rows r
   where r.tenant_id = p_tenant and r.source = p_source and r.row_key > coalesce(p.after_key, '')
     and r.client_id is not null and r.removed_at is null
   order by r.row_key limit p_limit;
  get diagnostics v_rows = row_count;
  select max(row_key) into v_last from pg_temp.preview_batch;

  insert into customer.trusted_preview_items (tenant_id, source, client_id, phone)
  select p_tenant, p_source, b.client_id, ph.phone
    from pg_temp.preview_batch b join customer.client_phones ph on ph.client_id = b.client_id
   where strpos(b.digits, customer.phone_tail(ph.phone)) > 0
  on conflict do nothing;
  select count(*) into v_nonum from pg_temp.preview_batch b
   where not exists (select 1 from customer.client_phones ph where ph.client_id = b.client_id and strpos(b.digits, customer.phone_tail(ph.phone)) > 0);

  update customer.trusted_source_previews
     set after_key = coalesce(v_last, after_key), rows_seen = rows_seen + v_rows, rows_without_number = rows_without_number + v_nonum
   where tenant_id = p_tenant and source = p_source;
  if v_rows = p_limit then return false; end if;

  -- Finished: what trusting the rows read so far would do.
  update customer.trusted_source_previews x set counted_at = now(), result = (
    with i as (
      select it.client_id, it.phone, c.verify_status,
             (select v.outcome from customer.verifications v
               where v.client_id = it.client_id and v.phone = it.phone and v.withdrawn_at is null and v.method <> 'trusted_source'
               order by v.verified_at desc, v.created_at desc limit 1) as staff_outcome
        from customer.trusted_preview_items it
        join customer.clients c on c.id = it.client_id and c.merged_into_client_id is null
       where it.tenant_id = p_tenant and it.source = p_source)
    select jsonb_build_object(
      'rows', x.rows_seen,
      'rows_without_number', x.rows_without_number,
      'customers', (select count(distinct client_id) from i),
      'numbers', (select count(*) from i),
      'become_verified', (select count(distinct client_id) from i where staff_outcome is null and verify_status is distinct from 'verified'),
      'already_verified', (select count(distinct client_id) from i where verify_status = 'verified'),
      'staff_checked_numbers', (select count(*) from i where staff_outcome is not null),
      'staff_wrong_numbers', (select count(*) from i where staff_outcome = 'wrong_number')))
   where x.tenant_id = p_tenant and x.source = p_source;
  delete from customer.trusted_preview_items where tenant_id = p_tenant and source = p_source;
  return true;
end $$;

-- Rows and customers of one sheet tab.
create function customer.count_source_rows(p_tenant uuid, p_source text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into customer.source_row_stats (tenant_id, source, rows, customers, counted_at)
  select p_tenant, p_source, count(*), count(distinct r.client_id), now()
    from customer.ingest_rows r
   where r.tenant_id = p_tenant and r.source = p_source and r.removed_at is null and r.client_id is not null
  on conflict (tenant_id, source) do update set rows = excluded.rows, customers = excluded.customers, counted_at = excluded.counted_at;
end $$;

create function public.customer_verify_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz;
  v_busy boolean; v_batch integer; r record; n integer; v_done jsonb := '{}'::jsonb; v_finished boolean;
begin
  if not pg_try_advisory_xact_lock(527, 0) then return jsonb_build_object('skipped', 'running'); end if;
  v_busy := customer.app_busy(3) or (not customer.quiet_hours() and customer.app_in_use());
  -- While the app is in use: small batches and at most about 10 seconds a minute.
  v_batch := case when v_busy then 1000 else 5000 end;
  v_until := clock_timestamp() + case when v_busy then interval '10 seconds' else interval '40 seconds' end;

  -- Changed rows of trusted sheets first: they are few.
  n := customer.trust_queue_batch(2000);
  v_done := v_done || jsonb_build_object('changed_rows', n);

  -- Withdrawals, then applying, oldest designation first.
  for r in select id from customer.trusted_sources where removed_at is not null and withdrawn_done_at is null order by removed_at loop
    loop
      exit when clock_timestamp() > v_until;
      n := customer.trust_withdraw_batch(r.id, v_batch);
      v_done := v_done || jsonb_build_object('withdrawn', coalesce((v_done ->> 'withdrawn')::integer, 0) + n);
      exit when n < v_batch;
    end loop;
  end loop;
  for r in select id from customer.trusted_sources where removed_at is null and applied_done_at is null order by marked_at loop
    loop
      exit when clock_timestamp() > v_until;
      n := customer.trust_apply_batch(r.id, v_batch);
      v_done := v_done || jsonb_build_object('applied_rows', coalesce((v_done ->> 'applied_rows')::integer, 0) + n);
      exit when n < v_batch;
    end loop;
  end loop;

  -- Previews someone is waiting for.
  for r in select tenant_id, source from customer.trusted_source_previews
            where counted_at is null or counted_at < wanted_at order by wanted_at loop
    loop
      exit when clock_timestamp() > v_until;
      v_finished := customer.trust_preview_batch(r.tenant_id, r.source, 5000);
      exit when v_finished;
    end loop;
  end loop;

  -- Rows per sheet: never counted first; the rest daily, only while the app is quiet.
  for r in select t.id as tenant_id, st.source
             from public.tenants t cross join customer.source_tables st
             left join customer.source_row_stats s on s.tenant_id = t.id and s.source = st.source
            where exists (select 1 from customer.clients c where c.tenant_id = t.id)
              and (s.counted_at is null or (not v_busy and s.counted_at < now() - interval '1 day'))
            order by s.counted_at nulls first loop
    exit when clock_timestamp() > v_until;
    perform customer.count_source_rows(r.tenant_id, r.source);
  end loop;
  return v_done;
end $$;
revoke all on function public.customer_verify_pass() from public, anon, authenticated;
grant execute on function public.customer_verify_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-verify', '* * * * *', $j$set statement_timeout = '55s'; select public.customer_verify_pass();$j$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Client database filter and list, Table view columns
-- ---------------------------------------------------------------------------
do $$
declare body text;
  v_old1 text := $o$       and (coalesce((f ->> 'follow_up_due')::boolean, false) is false or exists ($o$;
  v_new1 text := $n$       -- 0527: verified, number verified, needs checking, wrong number, checked (verified or number verified), not verified yet.
       and (not (f ? 'verification') or case f ->> 'verification'
              when 'not_checked' then c.verify_status is null
              when 'checked' then c.verify_status in ('verified', 'partial')
              else c.verify_status = f ->> 'verification' end)
       and (coalesce((f ->> 'follow_up_due')::boolean, false) is false or exists ($n$;
  v_old2 text := $o$'data_review', p.data_review,$o$;
  v_new2 text := $n$'data_review', p.data_review, 'verify_status', p.verify_status,$n$;
begin
  body := replace(pg_get_functiondef('public.customer_list(jsonb,integer,integer)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old1, ''))) / length(v_old1) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0527: customer_list has changed';
  end if;
  execute replace(replace(body, v_old1, v_new1), v_old2, v_new2);
end $$;

do $$
declare body text;
  v_old1 text := $o$segment, data_problems as problems, data_review as review$o$;
  v_new1 text := $n$segment, data_problems as problems, data_review as review, verify_status as verify$n$;
  v_old2 text := $o$    'total', (select count(*) from customer_list_base),$o$;
  v_new2 text := $n$    -- 0527: customers by what their check found (all customers in view, set aside ones included).
    'verification', (select coalesce(jsonb_object_agg(verify, n), '{}'::jsonb) from (
        select verify, count(*) n from customer_list_base where verify is not null group by verify) t),
    'total', (select count(*) from customer_list_base),$n$;
begin
  body := replace(pg_get_functiondef('public.customer_list_filters(text)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old1, ''))) / length(v_old1) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0527: customer_list_filters has changed';
  end if;
  execute replace(replace(body, v_old1, v_new1), v_old2, v_new2);
end $$;

insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order, meaning, sortable) values
  ('verification', 'Verified', 'Customer', 'text', 'computed',
   $e$case c.verify_status when 'verified' then 'Verified' when 'partial' then 'Number verified' when 'needs_check' then 'Needs checking' when 'wrong_number' then 'Wrong number' else 'Not verified yet' end$e$,
   19, 'Verified: right person on a checked number. Number verified: the number is right, the name was not confirmed. Not verified yet means nobody has checked; it does not mean wrong.', true),
  ('verified_phones', 'Verified numbers', 'Contact', 'list', 'column', 'c.verified_phones', 28,
   'Numbers confirmed by a staff check or a trusted sheet. Each number is checked on its own.', false),
  ('wrong_phones', 'Numbers found wrong', 'Contact', 'list', 'column', 'c.wrong_phones', 29,
   'Numbers a staff check found are not this customer.', false),
  ('verified_at', 'Verified on', 'Contact', 'datetime', 'column', 'c.verified_at', 30,
   'The latest confirmation of any of the customer''s numbers.', true);

-- ---------------------------------------------------------------------------
-- 8. Progress for the directors
-- ---------------------------------------------------------------------------
-- Filters: franchise, first_source, segment ('buyer' | 'lead'), method ('staff' | 'trusted_source'),
-- employee (user profile id), from / to (YYYY-MM-DD, India days).
create function public.customer_verification_overview(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[]; v_from timestamptz; v_to timestamptz; v_emp uuid; v_method text := nullif(f ->> 'method', '');
  v_evidence boolean; r jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(coalesce(nullif(f ->> 'franchise', ''), 'all'));
  if (f ->> 'from') ~ '^\d{4}-\d{2}-\d{2}$' then v_from := ((f ->> 'from')::date)::timestamp at time zone 'Asia/Kolkata'; end if;
  if (f ->> 'to') ~ '^\d{4}-\d{2}-\d{2}$' then v_to := ((f ->> 'to')::date + 1)::timestamp at time zone 'Asia/Kolkata'; end if;
  if (f ->> 'employee') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_emp := (f ->> 'employee')::uuid; end if;
  if v_method is not null and v_method not in ('staff', 'trusted_source') then raise exception 'Unknown method' using errcode = '22023'; end if;
  v_evidence := v_method is not null or v_emp is not null or v_from is not null or v_to is not null;

  if to_regclass('pg_temp.vo_base') is null then create temp table vo_base (id uuid primary key, status text, phones text[], wrong text[]) on commit drop; end if;
  if to_regclass('pg_temp.vo_ev') is null then create temp table vo_ev (client_id uuid, phone text, outcome text, method text, by uuid, at timestamptz, trust uuid) on commit drop; end if;
  truncate pg_temp.vo_base; truncate pg_temp.vo_ev;
  insert into pg_temp.vo_base
  select c.id, c.verify_status, c.verified_phones, c.wrong_phones
    from customer.clients c
   where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null
     and (v_view is null or c.franchise_group_id = any (v_view))
     and (nullif(f ->> 'first_source', '') is null or coalesce(c.first_origin, c.first_source) = f ->> 'first_source')
     and (nullif(f ->> 'segment', '') is null or (case when f ->> 'segment' = 'buyer' then c.segment = 'buyer' else c.segment <> 'buyer' end));
  insert into pg_temp.vo_ev
  select v.client_id, v.phone, v.outcome, v.method, v.verified_by, v.verified_at, v.trusted_source_id
    from customer.verifications v join pg_temp.vo_base b on b.id = v.client_id
   where v.withdrawn_at is null
     and (v_method is null or (v_method = 'staff' and v.method <> 'trusted_source') or v.method = v_method)
     and (v_emp is null or (v.verified_by = v_emp and v.method <> 'trusted_source'))
     and (v_from is null or v.verified_at >= v_from) and (v_to is null or v.verified_at < v_to);

  analyze pg_temp.vo_base;
  analyze pg_temp.vo_ev;

  -- The tiles in one pass. With a method, person or period, a customer (or number) counts when evidence of that kind supports it.
  with ev as (
    select e.client_id,
           bool_or(e.outcome = 'confirmed') as c, bool_or(e.outcome = 'partial') as p,
           bool_or(e.outcome = 'needs_check') as n, bool_or(e.outcome = 'wrong_number') as w,
           coalesce(array_agg(e.phone) filter (where e.outcome in ('confirmed', 'partial')), '{}') as ok_phones,
           coalesce(array_agg(e.phone) filter (where e.outcome = 'wrong_number'), '{}') as wrong_phones
      from pg_temp.vo_ev e group by e.client_id),
  t as (select b.*, ev.c, ev.p, ev.n, ev.w, ev.ok_phones, ev.wrong_phones from pg_temp.vo_base b left join ev on ev.client_id = b.id)
  select jsonb_build_object(
    'customers', count(*),
    'verified', count(*) filter (where status = 'verified' and (not v_evidence or c)),
    'number_verified', count(*) filter (where status = 'partial' and (not v_evidence or p)),
    'needs_check', count(*) filter (where status = 'needs_check' and (not v_evidence or n)),
    'wrong_number_customers', count(*) filter (where wrong <> '{}' and (not v_evidence or w)),
    'not_verified', count(*) filter (where status is null),
    'verified_numbers', coalesce(sum(case when not v_evidence then cardinality(phones)
                                          when ok_phones is null then 0
                                          else cardinality(array(select x from unnest(phones) x where x = any (ok_phones))) end), 0),
    'wrong_numbers', coalesce(sum(case when not v_evidence then cardinality(wrong)
                                       when wrong_phones is null then 0
                                       else cardinality(array(select x from unnest(wrong) x where x = any (wrong_phones))) end), 0))
    into r from t;

  select r || jsonb_build_object(
    'filtered_by_evidence', v_evidence,
    'numbers', (select count(*) from customer.client_phones p join pg_temp.vo_base b on b.id = p.client_id),
    'do_not_contact', (select count(*) from customer.clients c
                   where c.tenant_id = v_tenant and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view))
                     and (c.archive_reason = 'do_not_contact' or (c.archived_at is null and c.do_not_call))),
    -- Each customer once per kind of evidence, whatever the number of checks.
    'by_method', jsonb_build_object(
      'staff', (select count(distinct e.client_id) from pg_temp.vo_ev e join pg_temp.vo_base b on b.id = e.client_id
                 where e.method <> 'trusted_source' and e.outcome in ('confirmed', 'partial') and b.status in ('verified', 'partial')),
      'trusted_source', (select count(distinct e.client_id) from pg_temp.vo_ev e join pg_temp.vo_base b on b.id = e.client_id
                 where e.method = 'trusted_source' and b.status in ('verified', 'partial'))),
    'by_employee', (select coalesce(jsonb_agg(x order by (x ->> 'customers')::integer desc, x ->> 'name'), '[]'::jsonb) from (
        select jsonb_build_object('id', e.by, 'name', coalesce(u.employee_name, 'Removed employee'),
                 'customers', count(distinct e.client_id) filter (where e.outcome in ('confirmed', 'partial')),
                 'numbers', count(distinct (e.client_id, e.phone)) filter (where e.outcome in ('confirmed', 'partial') and e.phone is not null),
                 'wrong_numbers', count(distinct (e.client_id, e.phone)) filter (where e.outcome = 'wrong_number'),
                 'checks', count(*)) as x
          from pg_temp.vo_ev e left join public.user_profiles u on u.id = e.by
         where e.method <> 'trusted_source' and e.by is not null
         group by e.by, u.employee_name order by count(distinct e.client_id) desc limit 50) t),
    'by_sheet', (select coalesce(jsonb_agg(jsonb_build_object('source', t.source, 'label', st.label, 'customers', t.n) order by t.n desc), '[]'::jsonb) from (
        select tr.source, count(distinct e.client_id) n
          from pg_temp.vo_ev e join customer.trusted_sources tr on tr.id = e.trust
         where e.method = 'trusted_source' group by tr.source) t join customer.source_tables st on st.source = t.source),
    -- Customers first verified each week (India weeks, Monday first), staff and sheets apart.
    'weeks', (select coalesce(jsonb_agg(jsonb_build_object('week', w.week, 'staff', w.staff, 'trusted_source', w.sheet) order by w.week), '[]'::jsonb) from (
        select to_char(date_trunc('week', (first_at at time zone 'Asia/Kolkata')), 'YYYY-MM-DD') as week,
               count(*) filter (where first_method <> 'trusted_source') as staff,
               count(*) filter (where first_method = 'trusted_source') as sheet
          from (select distinct on (e.client_id) e.client_id, e.at as first_at, e.method as first_method
                  from pg_temp.vo_ev e join pg_temp.vo_base b on b.id = e.client_id
                 where e.outcome in ('confirmed', 'partial') and b.status in ('verified', 'partial')
                 order by e.client_id, e.at) fv
         where first_at >= coalesce(v_from, now() - interval '26 weeks')
         group by 1) w),
    'employees', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name), '[]'::jsonb)
                    from public.user_profiles u
                   where u.tenant_id = v_tenant and exists (select 1 from customer.verifications v where v.tenant_id = v_tenant and v.verified_by = u.id and v.method <> 'trusted_source')),
    'trusted_sheets', (select count(*) from customer.trusted_sources t where t.tenant_id = v_tenant and t.removed_at is null))
  into r;
  return r;
end $$;
revoke all on function public.customer_verification_overview(jsonb) from public, anon;
grant execute on function public.customer_verification_overview(jsonb) to authenticated, service_role;

revoke all on function customer.refresh_clients_verification(uuid[]),
  customer.on_verification_change(), customer.on_client_phone_verification(), customer.on_ingest_row_trust(),
  customer.client_verification_json(uuid), customer.trust_covers(text, timestamptz, timestamptz), customer.phone_tail(text),
  customer.trust_apply_batch(uuid, integer), customer.trust_withdraw_batch(uuid, integer), customer.trust_queue_batch(integer),
  customer.trust_preview_batch(uuid, text, integer), customer.count_source_rows(uuid, text) from public, anon, authenticated;
