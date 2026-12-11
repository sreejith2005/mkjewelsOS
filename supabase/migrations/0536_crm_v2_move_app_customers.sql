-- 0536: CRM V2, part 2 of its own store (owner, 2026-12-11). See docs/architecture/crm-v2.md.
--
-- 1. Moves what the app captured before 0535 from the main client database to
--    CRM V2 (owner: "Move them to V2"). For each main-database customer the app
--    touched, the V2 customer with the same number (found or created by the
--    usual rule) receives the app's rows:
--      * walk-in visits from the JewelOS walk-in form (source crm_walkin), with
--        their products, answers, appointments and follow-ups;
--      * referrals, gift entries and walk-in queue entries (all made in the app);
--      * CRM V2 remarks, marketing consent and follow-ups.
--    A customer the app created (first source: walk-in form or referral) who
--    has nothing else left is then removed from the main database; a customer
--    the sheets also know keeps everything that came from the sheets.
--    Every change is written to customer.v2_move_journal, and
--    customer.v2_move_undo() puts it all back (for the owner, in the SQL editor).
-- 2. "Use CRM V2" (crm.version_two) becomes a default for every role that can
--    register walk-ins (owner, 2026-12-11), so CRM staff can open the customers
--    they create. A role's explicit setting in Settings > Permissions still wins.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Journal
-- ---------------------------------------------------------------------------
create table customer.v2_move_journal (
  id bigint generated always as identity primary key,
  moved_at timestamptz not null default now(),
  kind text not null check (kind in ('row', 'v2_created', 'main_removed')),
  table_name text not null,
  column_name text,
  row_id uuid not null,
  from_client uuid,
  to_client uuid,
  snapshot jsonb
);
create index v2_move_journal_row_idx on customer.v2_move_journal (table_name, row_id);
alter table customer.v2_move_journal enable row level security;
revoke all on customer.v2_move_journal from public, anon, authenticated;

-- Points one customer-id column of the given rows at another customer, journaled.
create function customer.v2_move_rows(p_table text, p_column text, p_ids uuid[], p_from uuid, p_to uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  insert into customer.v2_move_journal (kind, table_name, column_name, row_id, from_client, to_client)
  select 'row', p_table, p_column, x, p_from, p_to from unnest(p_ids) x;
  execute format('update customer.%I set %I = $1 where id = any ($2) and %I = $3', p_table, p_column, p_column)
    using p_to, p_ids, p_from;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function customer.v2_move_rows(text, text, uuid[], uuid, uuid) from public, anon, authenticated, service_role;

-- Consent history (0534) stays unchangeable, but a decision may move to another
-- customer (this move, or a later merge into the main database) unchanged.
create or replace function customer.marketing_consents_no_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'client_id' - 'book') = (to_jsonb(old) - 'client_id' - 'book') then return new; end if;
  raise exception 'Consent history cannot be changed; record a new decision instead' using errcode = '42501';
end $$;

-- ---------------------------------------------------------------------------
-- 2. The move
-- ---------------------------------------------------------------------------
create function customer.v2_move_app_customers(p_tenant uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_book text := current_setting('customer.book', true);
  c customer.clients_all; v uuid; v_phone text; v_new boolean;
  v_visits uuid[]; v_values uuid[]; v_ids uuid[];
  n_customers integer := 0; n_created integer := 0; n_removed integer := 0; n_visits integer := 0; n_rows integer := 0; n_skipped integer := 0;
begin
  -- Works in the main store, switching to V2 only to find or create a customer there (switched at run time:
  -- hosted Postgres does not let a migration attach this setting to a function).
  perform set_config('customer.book', 'main', true);
  for c in
    select k.* from customer.clients_all k
     where k.tenant_id = p_tenant and k.book = 'main' and k.merged_into_client_id is null and k.id in (
       select i.client_id from customer.interactions_all i where i.book = 'main' and i.source = 'crm_walkin'
       union select k2.id from customer.clients_all k2 where k2.book = 'main' and k2.first_source in ('crm_walkin', 'crm_referral')
       union select r.giver_client_id from customer.referrals r
       union select r.referral_client_id from customer.referrals r
       union select g.client_id from customer.gift_entries g where g.client_id is not null
       union select q.client_id from customer.walkin_queue q where q.client_id is not null
       union select m.client_id from customer.client_remarks_all m where m.book = 'main'
       union select m.client_id from customer.marketing_consents_all m where m.book = 'main'
       union select f.client_id from customer.follow_ups_all f join public.audit_logs a
               on a.action = 'crm_v2_follow_up_created' and a.new_value ->> 'follow_up_code' = f.follow_up_code where f.book = 'main')
     order by k.created_at
  loop
    select p.phone into v_phone from customer.client_phones_all p where p.client_id = c.id
     order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1;
    if v_phone is null then n_skipped := n_skipped + 1; continue; end if;

    -- The V2 customer with this number in this franchise, found or created.
    perform set_config('customer.book', 'v2', true);
    perform set_config('customer.current_franchise', coalesce(c.franchise_group_id::text, ''), true);
    select p.client_id into v from customer.client_phones_all p
     where p.book = 'v2' and p.tenant_id = c.tenant_id and p.franchise_group_id is not distinct from c.franchise_group_id and p.phone = v_phone;
    v_new := v is null;
    if v_new then
      v := customer.find_or_create_client(c.tenant_id, v_phone, c.primary_name, coalesce(c.first_source, 'crm_walkin'), coalesce(c.first_seen_at, c.created_at),
                                          '{}'::text[], null, null, null);
      insert into customer.v2_move_journal (kind, table_name, row_id, from_client, to_client) values ('v2_created', 'clients', v, c.id, v);
      n_created := n_created + 1;
    end if;
    perform set_config('customer.current_franchise', '', true);
    perform set_config('customer.book', 'main', true);

    -- The app's visits and what hangs on them.
    select array_agg(i.id) into v_visits from customer.interactions_all i where i.client_id = c.id and i.source = 'crm_walkin';
    -- The app's answers and the values derived from them; one the V2 customer already holds stays put.
    with direct as (
      select f.id from customer.client_field_values_all f
       where f.client_id = c.id and (f.interaction_id = any (coalesce(v_visits, '{}')) or f.source = 'crm_walkin')),
    wanted as (
      select f.* from customer.client_field_values_all f
       where f.id in (select id from direct) or (f.client_id = c.id and f.derived_from in (select id from direct)))
    select array_agg(w.id) into v_values from wanted w
     where not exists (select 1 from customer.client_field_values_all d
                        where d.client_id = v and d.field_key = w.field_key and d.source = w.source
                          and d.observed_at = w.observed_at and md5(d.value) = md5(w.value));
    n_rows := n_rows + customer.v2_move_rows('client_field_values_all', 'client_id', v_values, c.id, v);
    select array_agg(p.id) into v_ids from customer.interaction_products_all p where p.interaction_id = any (coalesce(v_visits, '{}'));
    n_rows := n_rows + customer.v2_move_rows('interaction_products_all', 'client_id', v_ids, c.id, v);
    select array_agg(a.id) into v_ids from customer.appointments_all a where a.client_id = c.id and a.origin_interaction_id = any (coalesce(v_visits, '{}'));
    n_rows := n_rows + customer.v2_move_rows('appointments_all', 'client_id', v_ids, c.id, v);
    select array_agg(f.id) into v_ids from customer.follow_ups_all f
     where f.client_id = c.id and (f.origin_interaction_id = any (coalesce(v_visits, '{}'))
       or exists (select 1 from public.audit_logs a where a.action = 'crm_v2_follow_up_created' and a.new_value ->> 'follow_up_code' = f.follow_up_code));
    n_rows := n_rows + customer.v2_move_rows('follow_ups_all', 'client_id', v_ids, c.id, v);
    n_visits := n_visits + customer.v2_move_rows('interactions_all', 'client_id', v_visits, c.id, v);

    -- CRM V2 notes and consent, and the CRM section's own records.
    select array_agg(m.id) into v_ids from customer.client_remarks_all m where m.client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('client_remarks_all', 'client_id', v_ids, c.id, v);
    select array_agg(m.id) into v_ids from customer.marketing_consents_all m where m.client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('marketing_consents_all', 'client_id', v_ids, c.id, v);
    select array_agg(r.id) into v_ids from customer.referrals r where r.giver_client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('referrals', 'giver_client_id', v_ids, c.id, v);
    select array_agg(r.id) into v_ids from customer.referrals r where r.referral_client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('referrals', 'referral_client_id', v_ids, c.id, v);
    select array_agg(g.id) into v_ids from customer.gift_entries g where g.client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('gift_entries', 'client_id', v_ids, c.id, v);
    select array_agg(q.id) into v_ids from customer.walkin_queue q where q.client_id = c.id;
    n_rows := n_rows + customer.v2_move_rows('walkin_queue', 'client_id', v_ids, c.id, v);

    -- An app-made customer with nothing else left leaves the main database (kept in the journal).
    if c.first_source in ('crm_walkin', 'crm_referral') and customer.client_is_empty(c.id)
       and not exists (select 1 from customer.follow_ups_all where client_id = c.id)
       and not exists (select 1 from customer.appointments_all where client_id = c.id)
       and not exists (select 1 from customer.verifications where client_id = c.id)
       and not exists (select 1 from customer.merge_records where c.id in (keep_id, removed_id)) then
      insert into customer.v2_move_journal (kind, table_name, row_id, from_client, snapshot)
      values ('main_removed', 'clients', c.id, c.id, jsonb_build_object(
        'client', to_jsonb(c),
        'phones', (select coalesce(jsonb_agg(to_jsonb(p)), '[]') from customer.client_phones_all p where p.client_id = c.id),
        'names', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_names_all x where x.client_id = c.id),
        'identifiers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from customer.client_identifiers_all x where x.client_id = c.id),
        'household', (select to_jsonb(h) from customer.households h where h.id = c.household_id)));
      update customer.households set main_client_id = null where main_client_id = c.id;
      delete from customer.clients_all where id = c.id;
      n_removed := n_removed + 1;
    else
      perform customer.refresh_client_stats(c.id);
      perform customer.refresh_client_answers(c.id);
    end if;

    perform set_config('customer.book', 'v2', true);
    perform customer.refresh_client_stats(v);
    perform customer.refresh_client_answers(v);
    perform set_config('customer.book', 'main', true);
    n_customers := n_customers + 1;
  end loop;

  perform set_config('customer.book', coalesce(v_book, ''), true);
  return jsonb_build_object('customers', n_customers, 'v2_created', n_created, 'main_removed', n_removed,
                            'visits_moved', n_visits, 'other_rows_moved', n_rows, 'skipped_without_phone', n_skipped);
end $$;
revoke all on function customer.v2_move_app_customers(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Undo (owner only, in the SQL editor: select customer.v2_move_undo();)
--    Restores removed customers, points every moved row back, and removes the
--    V2 customers the move created if nothing else was added to them since.
-- ---------------------------------------------------------------------------
create function customer.v2_move_undo() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j customer.v2_move_journal; n_restored integer := 0; n_rows integer := 0; n_dropped integer := 0;
  v_book text := current_setting('customer.book', true);
begin
  perform set_config('customer.book', 'main', true);
  for j in select * from customer.v2_move_journal where kind = 'main_removed' order by id desc loop
    if j.snapshot -> 'household' is not null and jsonb_typeof(j.snapshot -> 'household') = 'object' then
      insert into customer.households select * from jsonb_populate_record(null::customer.households, j.snapshot -> 'household') on conflict (id) do nothing;
    end if;
    insert into customer.clients_all select * from jsonb_populate_record(null::customer.clients_all, j.snapshot -> 'client') on conflict (id) do nothing;
    insert into customer.client_phones_all select * from jsonb_populate_recordset(null::customer.client_phones_all, j.snapshot -> 'phones') on conflict do nothing;
    insert into customer.client_names_all select * from jsonb_populate_recordset(null::customer.client_names_all, j.snapshot -> 'names') on conflict do nothing;
    insert into customer.client_identifiers_all select * from jsonb_populate_recordset(null::customer.client_identifiers_all, j.snapshot -> 'identifiers') on conflict do nothing;
    update customer.households set main_client_id = j.row_id where id = (j.snapshot -> 'client' ->> 'household_id')::uuid and main_client_id is null;
    n_restored := n_restored + 1;
  end loop;
  for j in select * from customer.v2_move_journal where kind = 'row' order by id desc loop
    execute format('update customer.%I set %I = $1 where id = $2 and %I = $3', j.table_name, j.column_name, j.column_name)
      using j.from_client, j.row_id, j.to_client;
    n_rows := n_rows + 1;
  end loop;
  -- The V2 customers are checked from the V2 side (the views show one store).
  perform set_config('customer.book', 'v2', true);
  for j in select * from customer.v2_move_journal where kind = 'v2_created' order by id desc loop
    if customer.client_is_empty(j.row_id)
       and not exists (select 1 from customer.follow_ups_all where client_id = j.row_id)
       and not exists (select 1 from customer.appointments_all where client_id = j.row_id)
       and not exists (select 1 from customer.client_remarks_all where client_id = j.row_id)
       and not exists (select 1 from customer.walkin_queue where client_id = j.row_id)
       and not exists (select 1 from customer.referrals where j.row_id in (giver_client_id, referral_client_id))
       and not exists (select 1 from customer.gift_entries where client_id = j.row_id) then
      delete from customer.clients_all where id = j.row_id;
      n_dropped := n_dropped + 1;
    end if;
  end loop;
  perform set_config('customer.book', 'main', true);
  for j in select distinct on (from_client) * from customer.v2_move_journal where kind = 'row' order by from_client loop
    if exists (select 1 from customer.clients_all where id = j.from_client) then
      perform customer.refresh_client_stats(j.from_client);
      perform customer.refresh_client_answers(j.from_client);
    end if;
  end loop;
  delete from customer.v2_move_journal;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return jsonb_build_object('main_restored', n_restored, 'rows_put_back', n_rows, 'v2_removed', n_dropped);
end $$;
revoke all on function customer.v2_move_undo() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Run the move once, recorded in the audit log.
-- ---------------------------------------------------------------------------
do $$
declare v_result jsonb; t uuid;
begin
  for t in select id from public.tenants order by created_at loop
    v_result := customer.v2_move_app_customers(t);
    if (v_result ->> 'customers')::int > 0 or (v_result ->> 'skipped_without_phone')::int > 0 then
      insert into public.audit_logs (tenant_id, action, module, new_value) values (t, 'crm_v2_app_customers_moved', 'customer', v_result);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. "Use CRM V2" for every role that registers walk-ins (as crm.walkin, 0513).
-- ---------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('crm.version_two', 'action', null, '{super_admin,admin,manager,crm}', 1413)
on conflict (key) do update set default_roles = excluded.default_roles;
-- permission-catalog:end

notify pgrst, 'reload schema';
