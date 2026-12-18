-- 0585: CRM V1 clean-up: records with no usable number, and exact duplicates (owner, 2026-12-18).
--
-- Owner: "i had earlier removed clients that did not have phone numbers. but i am still able to see some
-- clients with no phone numbers ... some client profiles are genuine duplicates. that is the same person, same
-- name, same number repeated. so i dont want such accounts or profiles as well. remove and clean these."
-- Choices made by the owner the same day:
--   * Also remove records whose only number is invalid, and archived records with no usable number
--     (0552 left out every archived record and every record holding an invalid number, e.g. MKC-206803).
--     Every other 0552 exception stays: buyers, billing / sales register / order / repair rows, family
--     members, open follow-ups, booked visits, referrals, gift entries, walk-ins, enquiries, merges, FMS
--     and recording links.
--   * Exact duplicates (same franchise, same name, same number) are MERGED, not deleted: the older record
--     stays and takes everything of the copy (customer.merge_clients + merge_carry_over, 0571). Each merge
--     is a recorded identity change, undone like any other merge.
--   * Review duplicates stops listing pairs where a side is archived or has no usable number.
-- Only the main client database (CRM V1, book 'main'); CRM V2 is never touched.
--
-- How (database owner, in front of the owner; nothing here is callable from the app):
--   1. select customer.purge_no_phone_preview();                 counts; nothing changes.
--      select customer.purge_no_phone_start(<total>);             deletes 500 a minute, kept 30 days (0552).
--   2. select customer.exact_duplicates_preview();                counts; nothing changes.
--      select customer.exact_duplicates_start(<copies>);          merges 200 a minute, then stops itself.
--      select customer.exact_duplicates_status();  select customer.exact_duplicates_stop();
--   3. select customer.close_unusable_reviews();                  closes such pairs now; it also runs nightly.
set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. No usable number: a record with no valid number of its own and no family billing / used number.
-- ---------------------------------------------------------------------------
create function customer.has_usable_number(p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.client_phones_all p where p.client_id = p_client and p.is_valid)
      or exists (select 1 from customer.person_phones x where x.client_id = p_client)
$$;
revoke all on function customer.has_usable_number(uuid) from public, anon, authenticated;

-- 0552's selection, now also archived records and records whose numbers are all invalid.
create or replace function customer.purge_no_phone_ids(p_limit integer default null) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select c.id from customer.clients_all c
   where c.book = 'main' and c.merged_into_client_id is null
     and c.segment is distinct from 'buyer'
     and not customer.purge_purchase_source(coalesce(c.first_source, ''))
     and not exists (select 1 from customer.client_phones_all p where p.client_id = c.id and p.is_valid)
     and not exists (select 1 from customer.person_phones x where x.client_id = c.id)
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

-- ---------------------------------------------------------------------------
-- 2. Exact duplicates: live main-database records of one franchise with the same name (name_key) that
--    share a usable number (their own valid number, or a family billing / used number). Within each group
--    the record seen first stays (then the lower client code), as for every other merge (0438, 0538).
-- ---------------------------------------------------------------------------
create table customer.exact_duplicate_skips (
  client_id uuid primary key,
  skipped_at timestamptz not null default now(),
  error text not null
);
alter table customer.exact_duplicate_skips enable row level security;
revoke all on customer.exact_duplicate_skips from public, anon, authenticated;
comment on table customer.exact_duplicate_skips is 'Migration 0585: copies the exact-duplicate merge could not merge, with the reason, for the owner to look at.';

create function customer.exact_duplicate_pairs(p_limit integer default null)
returns table (tenant_id uuid, keep_id uuid, remove_id uuid, phone text)
language sql stable security definer set search_path = '' as $$
  with live as (
    select c.id, c.tenant_id, c.franchise_group_id, customer.name_key(c.primary_name) as nk, c.first_seen_at, c.client_code
      from customer.clients_all c
     where c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null
       and length(coalesce(customer.name_key(c.primary_name), '')) >= 2
       and not exists (select 1 from customer.exact_duplicate_skips s where s.client_id = c.id)
  ), numbers as (
    select l.*, p.phone from live l join customer.client_phones_all p on p.client_id = l.id and p.is_valid
    union
    select l.*, x.phone from live l join customer.person_phones x on x.client_id = l.id
  ), ranked as (
    select n.*, first_value(n.id) over (partition by n.tenant_id, n.franchise_group_id, n.nk, n.phone
                                        order by n.first_seen_at nulls last, n.client_code, n.id) as keeper
      from numbers n
  )
  select distinct on (r.id) r.tenant_id, r.keeper, r.id, r.phone
    from ranked r
   where r.id <> r.keeper
   order by r.id, r.keeper
   limit p_limit
$$;


create table customer.exact_duplicate_state (
  only_row boolean primary key default true check (only_row),
  confirmed_total integer,
  started_at timestamptz,
  started_by text,
  finished_at timestamptz,
  merged integer not null default 0,
  skipped integer not null default 0,
  last_run_at timestamptz,
  last_error text
);
insert into customer.exact_duplicate_state default values;
alter table customer.exact_duplicate_state enable row level security;
revoke all on customer.exact_duplicate_state from public, anon, authenticated;
revoke all on function customer.exact_duplicate_pairs(integer) from public, anon, authenticated;

create function customer.exact_duplicates_preview() returns jsonb
language sql stable security definer set search_path = '' as $$
  with p as materialized (select * from customer.exact_duplicate_pairs())
  select jsonb_build_object(
    'copies_to_merge', (select count(*) from p),
    'records_kept', (select count(distinct keep_id) from p),
    'copies_with_visits_or_calls', (select count(*) from p where exists (select 1 from customer.interactions_all i where i.client_id = p.remove_id)),
    'copies_that_bought', (select count(*) from p join customer.clients_all c on c.id = p.remove_id where c.segment = 'buyer'),
    'examples', (select coalesce(jsonb_agg(jsonb_build_object('keep', k.client_code, 'copy', r.client_code, 'name', k.primary_name)), '[]')
                   from (select * from p order by remove_id limit 10) e
                   join customer.clients_all k on k.id = e.keep_id join customer.clients_all r on r.id = e.remove_id))
$$;
revoke all on function customer.exact_duplicates_preview() from public, anon, authenticated;

-- One batch (the job calls this). Each copy is merged on its own, so one failure never stops the rest.
create function customer.exact_duplicates_batch(p_size integer default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s customer.exact_duplicate_state; r record; a uuid; b uuid; n integer := 0; k integer := 0; v_change uuid; v_seen integer := 0;
begin
  select * into s from customer.exact_duplicate_state for update;
  if s.started_at is null or s.finished_at is not null then return jsonb_build_object('skipped', 'not started'); end if;
  if pg_is_in_recovery() or current_setting('default_transaction_read_only') = 'on' then return jsonb_build_object('skipped', 'read-only'); end if;
  perform set_config('lock_timeout', '3s', true);
  perform set_config('customer.book', 'main', true);

  for r in select * from customer.exact_duplicate_pairs(least(greatest(p_size, 1), 500)) loop
    v_seen := v_seen + 1;
    a := customer.current_client(r.keep_id);
    b := customer.current_client(r.remove_id);
    if a is null or b is null or a = b then continue; end if;
    begin
      v_change := customer.identity_change_begin('merge', 'exact duplicate', null, 'Exact duplicate: same name and number (0585)', r.tenant_id);
      perform customer.merge_clients(a, b, 'exact_duplicate', null);
      perform customer.identity_change_end();
      n := n + 1;
    exception when others then
      insert into customer.exact_duplicate_skips (client_id, error) values (r.remove_id, left(sqlerrm, 300))
      on conflict (client_id) do update set error = excluded.error, skipped_at = now();
      k := k + 1;
    end;
  end loop;

  if v_seen = 0 then
    update customer.exact_duplicate_state set finished_at = now(), last_run_at = now();
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    select t.id, null, 'customer_exact_duplicates_finished', 'customer', jsonb_build_object('merged', s.merged, 'skipped', s.skipped, 'confirmed', s.confirmed_total)
      from public.tenants t where exists (select 1 from customer.clients_all c where c.tenant_id = t.id);
    if to_regnamespace('cron') is not null then
      perform cron.unschedule(jobid) from cron.job where jobname = 'customer-merge-exact-duplicates';
    end if;
    return jsonb_build_object('finished', true, 'merged', s.merged, 'skipped', s.skipped);
  end if;

  update customer.exact_duplicate_state set merged = merged + n, skipped = skipped + k, last_run_at = now(), last_error = null;
  return jsonb_build_object('merged', n, 'skipped', k, 'so_far', s.merged + n);
exception when others then
  update customer.exact_duplicate_state set last_error = left(sqlerrm, 300), last_run_at = now();
  return jsonb_build_object('error', sqlerrm);
end $$;
revoke all on function customer.exact_duplicates_batch(integer) from public, anon, authenticated;

create function customer.exact_duplicates_start(p_confirm_total integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_total integer := (select count(*) from customer.exact_duplicate_pairs());
begin
  if p_confirm_total is distinct from v_total then
    raise exception 'The preview now counts % copies; run the preview again and start with that number', v_total using errcode = '22023';
  end if;
  update customer.exact_duplicate_state
     set confirmed_total = v_total, started_at = now(), started_by = current_user, finished_at = null, merged = 0, skipped = 0, last_error = null;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  select t.id, null, 'customer_exact_duplicates_started', 'customer', jsonb_build_object('confirmed', v_total, 'by', current_user)
    from public.tenants t where exists (select 1 from customer.clients_all c where c.tenant_id = t.id);
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-merge-exact-duplicates';
    perform cron.schedule('customer-merge-exact-duplicates', '* * * * *', $j$set statement_timeout = '50s'; select customer.exact_duplicates_batch(200);$j$);
  end if;
  return jsonb_build_object('started', true, 'copies', v_total, 'minutes', ceil(v_total / 200.0));
end $$;
revoke all on function customer.exact_duplicates_start(integer) from public, anon, authenticated;

create function customer.exact_duplicates_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('confirmed', confirmed_total, 'merged', merged, 'skipped', skipped, 'started_at', started_at,
                            'finished_at', finished_at, 'last_run_at', last_run_at, 'last_error', last_error)
    from customer.exact_duplicate_state
$$;
revoke all on function customer.exact_duplicates_status() from public, anon, authenticated;

create function customer.exact_duplicates_stop() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update customer.exact_duplicate_state set finished_at = now() where finished_at is null;
  if to_regnamespace('cron') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-merge-exact-duplicates';
  end if;
  return customer.exact_duplicates_status();
end $$;
revoke all on function customer.exact_duplicates_stop() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Review duplicates: close open pairs where a side is archived, merged away or has no usable number.
--    Closed as 'dismissed' with a note (history kept); a pair can be opened again by setting it back.
-- ---------------------------------------------------------------------------
create function customer.close_unusable_reviews() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update customer.identity_review_all r
     set status = 'dismissed', resolved_at = now(),
         outcome = coalesce(nullif(r.outcome, '') || '; ', '') || 'closed: archived or no usable number (0585)'
   where r.book = 'main' and r.status = 'open'
     and exists (select 1 from customer.clients_all c
                  where c.id in (r.client_a, r.client_b)
                    and (c.archived_at is not null or c.merged_into_client_id is not null or not customer.has_usable_number(c.id)));
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    select t.id, null, 'customer_reviews_closed_unusable', 'customer', jsonb_build_object('closed', n)
      from public.tenants t where exists (select 1 from customer.clients_all c where c.tenant_id = t.id);
  end if;
  return n;
end $$;
revoke all on function customer.close_unusable_reviews() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-review-close-unusable';
    perform cron.schedule('customer-review-close-unusable', '41 21 * * *', $j$set statement_timeout = '120s'; select customer.close_unusable_reviews();$j$);
  end if;
end $$;
