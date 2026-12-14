-- 0552: delete the leads nobody can contact (owner decision 2026-12-14).
--
-- Owner: "the people we don't have a phone number of, we should completely remove their records unless
-- they are a client"; a client is someone who bought; family members stay; delete, not archive. After the
-- count (14 December: 30,915 leads with no number in the main database, 15,830 of them from the billing
-- software), the owner agreed to leave out anyone with a billing, sales register, order or repair record:
-- the billing software's account list is not a purchase record, so many of those people bought without a
-- purchase on file, and why is checked separately.
--
-- Deleted: a main-database customer, not archived or merged, not a client (bought), with no phone number at
-- all, who
--   * shares no family with anyone,
--   * has no open follow-up and no booked visit,
--   * has no row from the billing software, a sales register, order tracking or repair tracking,
--   * gave or received no referral, no gift entry, no walk-in queue entry, no enquiry, no merge, no
--     FMS start and no recording link, and referred nobody.
-- Kept: CRM V2 customers (a separate store), clients, family members and everyone above.
--
-- How:
--   1. `select customer.purge_no_phone_preview();`  counts by first source; nothing changes.
--   2. `select customer.purge_no_phone_start(<total from the preview>);`  only when the number matches.
--   3. The job customer-purge-no-phone deletes 500 customers a minute and stops itself when done.
--      `select customer.purge_no_phone_status();` shows progress; `select customer.purge_no_phone_stop();` stops it.
-- Every deleted customer's records (names, answers, contacts, follow-ups, identifiers and the rest) are kept
-- for 30 days in customer.purged_clients, readable only by the database owner, then removed. The sheet rows
-- they came from stay (without the customer), so reading the sheets again does not bring them back.
-- Nothing here is callable from the app.

create table customer.purged_clients (
  client_id uuid primary key,
  tenant_id uuid not null,
  client_code text,
  purged_at timestamptz not null default now(),
  reason text not null,
  snapshot jsonb not null
);
create index purged_clients_at_idx on customer.purged_clients (purged_at);
alter table customer.purged_clients enable row level security;
revoke all on customer.purged_clients from public, anon, authenticated;
comment on table customer.purged_clients is 'Migration 0552: records of deleted customers, kept 30 days for the owner only.';

create table customer.purge_state (
  only_row boolean primary key default true check (only_row),
  confirmed_total integer,
  started_at timestamptz,
  started_by text,
  finished_at timestamptz,
  deleted integer not null default 0,
  last_run_at timestamptz,
  last_error text
);
insert into customer.purge_state default values;
alter table customer.purge_state enable row level security;
revoke all on customer.purge_state from public, anon, authenticated;

-- Lookups the checks below need (each a single column, so every check is an index probe).
create index if not exists clients_merged_into_idx on customer.clients_all (merged_into_client_id) where merged_into_client_id is not null;
create index if not exists merge_records_removed_idx on customer.merge_records (removed_id);

-- Purchase evidence: billing software (invoices and its account list), sales registers, order and repair tracking.
create function customer.purge_purchase_source(p_source text) returns boolean
language sql immutable set search_path = ''
as $$ select p_source in ('software', 'software_account_list', 'order_fms', 'repair_fms') or p_source like 'sales\_%' $$;

-- Who would be deleted.
create function customer.purge_no_phone_ids(p_limit integer default null) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select c.id from customer.clients_all c
   where c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null
     and c.segment is distinct from 'buyer'
     and not customer.purge_purchase_source(coalesce(c.first_source, ''))
     and not exists (select 1 from customer.client_phones_all p where p.client_id = c.id)
     and not exists (select 1 from customer.clients_all m where m.household_id = c.household_id and m.id <> c.id)
     and not exists (select 1 from customer.clients_all m where m.merged_into_client_id = c.id)
     and not exists (select 1 from customer.clients_all m where m.referred_by_client_id = c.id)
     and not exists (select 1 from customer.follow_ups_all f where f.client_id = c.id and f.status = 'pending')
     and not exists (select 1 from customer.appointments_all a where a.client_id = c.id and a.status = 'booked')
     and not exists (select 1 from customer.ingest_rows r where r.client_id = c.id and customer.purge_purchase_source(r.source))
     and not exists (select 1 from customer.referrals x where x.giver_client_id = c.id)
     and not exists (select 1 from customer.referrals x where x.referral_client_id = c.id)
     and not exists (select 1 from customer.gift_entries x where x.client_id = c.id)
     and not exists (select 1 from customer.walkin_queue x where x.client_id = c.id)
     and not exists (select 1 from customer.enquiries x where x.client_id = c.id)
     and not exists (select 1 from customer.merge_records x where x.keep_id = c.id)
     and not exists (select 1 from customer.merge_records x where x.removed_id = c.id)
     and not exists (select 1 from public.fms_trigger_events x where x.crm_client_id = c.id)
     and not exists (select 1 from public.fms_instance_trigger_sources x where x.crm_client_id = c.id)
     and not exists (select 1 from public.recording_customer_links x where x.crm_client_id = c.id)
     and not exists (select 1 from public.recording_crm_outcomes x where x.crm_client_id = c.id)
   order by c.id
   limit p_limit
$$;
revoke all on function customer.purge_no_phone_ids(integer) from public, anon, authenticated;

-- 1. Preview: counts only.
create function customer.purge_no_phone_preview() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with ids as materialized (select customer.purge_no_phone_ids() as id),
       v as materialized (select c.* from customer.clients_all c join ids on ids.id = c.id)
  select jsonb_build_object(
    'total', (select count(*) from v),
    'with_past_contacts', (select count(*) from v where exists (select 1 from customer.interactions_all i where i.client_id = v.id)),
    'with_email', (select count(*) from v where nullif(btrim(v.email), '') is not null),
    'with_data_problem', (select count(*) from v where v.data_problems <> '{}'),
    'by_first_source', (select coalesce(jsonb_object_agg(k, n), '{}') from (
        select coalesce(s.label, v.first_source, 'Source not recorded') as k, count(*) as n
          from v left join customer.sources s on s.source = v.first_source group by 1) z))
$$;
revoke all on function customer.purge_no_phone_preview() from public, anon, authenticated;

-- 2. Delete one batch (the job calls this).
create function customer.purge_no_phone_batch(p_size integer default 500) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s customer.purge_state; v_ids uuid[]; v_households uuid[]; n integer;
begin
  select * into s from customer.purge_state for update;
  if s.started_at is null or s.finished_at is not null then return jsonb_build_object('skipped', 'not started'); end if;
  if pg_is_in_recovery() or current_setting('default_transaction_read_only') = 'on' then return jsonb_build_object('skipped', 'read-only'); end if;
  perform set_config('lock_timeout', '3s', true);
  select array_agg(id) into v_ids from customer.purge_no_phone_ids(least(greatest(p_size, 1), 1000)) id;

  if v_ids is null then
    update customer.purge_state set finished_at = now(), last_run_at = now();
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    select t.id, null, 'customer_purge_no_phone_finished', 'customer', jsonb_build_object('deleted', s.deleted, 'confirmed', s.confirmed_total)
      from public.tenants t where exists (select 1 from customer.purged_clients p where p.tenant_id = t.id);
    if to_regnamespace('cron') is not null then
      perform cron.unschedule(jobid) from cron.job where jobname = 'customer-purge-no-phone';
    end if;
    return jsonb_build_object('finished', true, 'deleted', s.deleted);
  end if;

  -- Their records, kept 30 days.
  insert into customer.purged_clients (client_id, tenant_id, client_code, reason, snapshot)
  select c.id, c.tenant_id, c.client_code, 'lead without a phone number (0552)', jsonb_build_object(
           'client', to_jsonb(c),
           'names', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_names_all x where x.client_id = c.id),
           'identifiers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_identifiers_all x where x.client_id = c.id),
           'field_values', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_field_values_all x where x.client_id = c.id),
           'answers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_answers_all x where x.client_id = c.id),
           'remarks', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_remarks_all x where x.client_id = c.id),
           'interactions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.interactions_all x where x.client_id = c.id),
           'interaction_products', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.interaction_products_all x where x.client_id = c.id),
           'follow_ups', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.follow_ups_all x where x.client_id = c.id),
           'appointments', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.appointments_all x where x.client_id = c.id),
           'consents', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.marketing_consents_all x where x.client_id = c.id),
           'verifications', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.verifications x where x.client_id = c.id),
           'household', (select to_jsonb(h) from customer.households h where h.id = c.household_id),
           'sheet_rows', (select coalesce(jsonb_agg(x.id), '[]') from customer.ingest_rows x where x.client_id = c.id))
    from customer.clients_all c where c.id = any (v_ids)
  on conflict (client_id) do nothing;

  -- What points at them without deleting along.
  delete from customer.search_facts_all where client_id = any (v_ids);
  delete from customer.value_interpretations where client_id = any (v_ids);
  delete from customer.relationship_edits where client_id = any (v_ids) or other_client_id = any (v_ids);
  delete from customer.trusted_preview_items where client_id = any (v_ids);
  delete from customer.v2_capture_log where client_id = any (v_ids);
  update customer.ingest_rows set client_id = null where client_id = any (v_ids);
  select array_agg(distinct household_id) into v_households from customer.clients_all where id = any (v_ids);
  update customer.households set main_client_id = null where main_client_id = any (v_ids);

  delete from customer.clients_all where id = any (v_ids);
  get diagnostics n = row_count;
  delete from customer.households h where h.id = any (v_households) and not exists (select 1 from customer.clients_all m where m.household_id = h.id);
  delete from customer.search_queue where client_id = any (v_ids);

  update customer.purge_state set deleted = deleted + n, last_run_at = now(), last_error = null;
  return jsonb_build_object('deleted', n, 'so_far', s.deleted + n);
exception when others then
  update customer.purge_state set last_error = left(sqlerrm, 300), last_run_at = now();
  return jsonb_build_object('error', sqlerrm);
end $$;
revoke all on function customer.purge_no_phone_batch(integer) from public, anon, authenticated;

-- 3. Start (only with the number from the preview), status and stop.
create function customer.purge_no_phone_start(p_confirm_total integer) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_total integer := (select count(*) from customer.purge_no_phone_ids());
begin
  if p_confirm_total is distinct from v_total then
    raise exception 'The preview now counts % customers; run the preview again and start with that number', v_total using errcode = '22023';
  end if;
  update customer.purge_state set confirmed_total = v_total, started_at = now(), started_by = current_user, finished_at = null, deleted = 0, last_error = null;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  select t.id, null, 'customer_purge_no_phone_started', 'customer', jsonb_build_object('confirmed', v_total, 'by', current_user)
    from public.tenants t where exists (select 1 from customer.clients_all c where c.tenant_id = t.id);
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-purge-no-phone';
    perform cron.schedule('customer-purge-no-phone', '* * * * *', $j$set statement_timeout = '45s'; select customer.purge_no_phone_batch(500);$j$);
  end if;
  return jsonb_build_object('started', true, 'customers', v_total, 'minutes', ceil(v_total / 500.0));
end $$;
revoke all on function customer.purge_no_phone_start(integer) from public, anon, authenticated;

create function customer.purge_no_phone_status() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('confirmed', confirmed_total, 'deleted', deleted, 'started_at', started_at, 'finished_at', finished_at,
                            'last_run_at', last_run_at, 'last_error', last_error, 'kept_for_30_days', (select count(*) from customer.purged_clients))
    from customer.purge_state
$$;
revoke all on function customer.purge_no_phone_status() from public, anon, authenticated;

create function customer.purge_no_phone_stop() returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  update customer.purge_state set finished_at = now() where finished_at is null;
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-purge-no-phone';
  end if;
  return customer.purge_no_phone_status();
end $$;
revoke all on function customer.purge_no_phone_stop() from public, anon, authenticated;

-- 4. Kept records end after 30 days.
create function customer.purged_clients_trim() returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  delete from customer.purged_clients where purged_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function customer.purged_clients_trim() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-purged-clients-trim';
    perform cron.schedule('customer-purged-clients-trim', '17 21 * * *', $j$select customer.purged_clients_trim();$j$);
  end if;
end $$;
