-- 0535: CRM V2 gets its own customer store (owner, 2026-12-11).
--
-- Owner decision 2026-12-11, replacing the "one customer master" decision of
-- 2026-12-10 for CRM V2: the main client database (about 128,000 records from
-- the sheets) is not clean yet, so customers captured in the app are kept apart
-- from it until it is, and merged in later. They go to CRM V2:
--   * the CRM section: the client walk-in form, referrals, gift entries, and
--     every CRM form added later (exhibition, lead entry...);
--   * every Forms Library form and FMS / task form with a customer phone
--     question (section 8).
-- CRM V2's screens show only this store; when a number is also in the main
-- database they say so, read-only (crm_v2_main_matches).
--
-- How: one set of customer tables, two stores. Each customer-owned table gets
-- `book` ('main' or 'v2') and is renamed <table>_all; its old name becomes a
-- view of the current store (`customer.current_book()`, the transaction setting
-- customer.book, 'main' unless set). So every existing function, import, export,
-- review and report keeps reading and writing only the main database, without
-- a change, and cannot insert into V2 (check option). The CRM functions run with
-- customer.book = 'v2' (section 7), so the same tested helpers (find or create
-- by phone, visits, answers, products, appointments, follow-ups, stats) work on
-- V2. One phone is one client per franchise within each store; V2 codes start
-- MKV-. The two stores share ids, so the later merge is a move of rows plus the
-- usual identity merge, with no copying between databases.
--
-- Dashboard, Not bought and Purchase shifted read walk-in visits from V2 from
-- the switch moment (customer.store_switch, this migration's time) and from
-- the main database before it (section 6).
--
-- Future migrations: alter customer.<table>_all (a view cannot be altered or
-- given row triggers) and create the view again if a column is added.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. The current store and the switch moment
-- ---------------------------------------------------------------------------
create function customer.current_book() returns text
language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('customer.book', true), ''), 'main');
$$;
grant execute on function customer.current_book() to public;

create table customer.store_switch (
  only_row boolean primary key default true check (only_row),
  v2_from timestamptz not null default now()
);
insert into customer.store_switch default values;
alter table customer.store_switch enable row level security;
revoke all on customer.store_switch from public, anon, authenticated;

create function customer.crm_v2_from(p_tenant uuid default null) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce((select v2_from from customer.store_switch), now());
$$;
revoke all on function customer.crm_v2_from(uuid) from public, anon, authenticated, service_role;

-- A customer-owned row is in its customer's store.
create function customer.take_client_book() returns trigger
language plpgsql set search_path = '' as $$
declare v_client uuid; v_book text;
begin
  -- Separate statements: each is checked only when it runs, and only identity_review has client_a.
  if tg_argv[0] = 'client_a' then v_client := new.client_a; else v_client := new.client_id; end if;
  if v_client is not null then
    select c.book into v_book from customer.clients_all c where c.id = v_client;
    new.book := coalesce(v_book, new.book);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The two stores: every customer-owned table gets `book`; its old name is a
--    view of the current store, so code that names it sees one store only.
-- ---------------------------------------------------------------------------
-- Functions that take or return these row types are dropped first and created
-- again (section 5) on the views' row types.
drop function customer.marketing_do_not_contact(customer.clients);
drop function public.crm_v2_contact_json(customer.interactions);
drop function public.crm_v2_client_by_code(uuid, text);
drop function public.crm_v2_client_for_write(uuid, text);

alter table customer.clients rename to clients_all;
alter table customer.clients_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.clients_all alter column book set default customer.current_book();
create view customer.clients as select * from customer.clients_all where book = (select customer.current_book()) with local check option;
revoke all on customer.clients, customer.clients_all from public, anon, authenticated;

alter table customer.client_phones rename to client_phones_all;
alter table customer.client_phones_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_phones_all alter column book set default customer.current_book();
create trigger client_phones_book before insert or update of client_id on customer.client_phones_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_phones as select * from customer.client_phones_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_phones, customer.client_phones_all from public, anon, authenticated;

alter table customer.client_names rename to client_names_all;
alter table customer.client_names_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_names_all alter column book set default customer.current_book();
create trigger client_names_book before insert or update of client_id on customer.client_names_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_names as select * from customer.client_names_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_names, customer.client_names_all from public, anon, authenticated;

alter table customer.client_identifiers rename to client_identifiers_all;
alter table customer.client_identifiers_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_identifiers_all alter column book set default customer.current_book();
create trigger client_identifiers_book before insert or update of client_id on customer.client_identifiers_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_identifiers as select * from customer.client_identifiers_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_identifiers, customer.client_identifiers_all from public, anon, authenticated;

alter table customer.client_field_values rename to client_field_values_all;
alter table customer.client_field_values_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_field_values_all alter column book set default customer.current_book();
create trigger client_field_values_book before insert or update of client_id on customer.client_field_values_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_field_values as select * from customer.client_field_values_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_field_values, customer.client_field_values_all from public, anon, authenticated;

alter table customer.client_answers rename to client_answers_all;
alter table customer.client_answers_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_answers_all alter column book set default customer.current_book();
create trigger client_answers_book before insert or update of client_id on customer.client_answers_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_answers as select * from customer.client_answers_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_answers, customer.client_answers_all from public, anon, authenticated;

alter table customer.interactions rename to interactions_all;
alter table customer.interactions_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.interactions_all alter column book set default customer.current_book();
create trigger interactions_book before insert or update of client_id on customer.interactions_all
  for each row execute function customer.take_client_book('client_id');
create view customer.interactions as select * from customer.interactions_all where book = (select customer.current_book()) with local check option;
revoke all on customer.interactions, customer.interactions_all from public, anon, authenticated;

alter table customer.interaction_products rename to interaction_products_all;
alter table customer.interaction_products_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.interaction_products_all alter column book set default customer.current_book();
create trigger interaction_products_book before insert or update of client_id on customer.interaction_products_all
  for each row execute function customer.take_client_book('client_id');
create view customer.interaction_products as select * from customer.interaction_products_all where book = (select customer.current_book()) with local check option;
revoke all on customer.interaction_products, customer.interaction_products_all from public, anon, authenticated;

alter table customer.follow_ups rename to follow_ups_all;
alter table customer.follow_ups_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.follow_ups_all alter column book set default customer.current_book();
create trigger follow_ups_book before insert or update of client_id on customer.follow_ups_all
  for each row execute function customer.take_client_book('client_id');
create view customer.follow_ups as select * from customer.follow_ups_all where book = (select customer.current_book()) with local check option;
revoke all on customer.follow_ups, customer.follow_ups_all from public, anon, authenticated;

alter table customer.appointments rename to appointments_all;
alter table customer.appointments_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.appointments_all alter column book set default customer.current_book();
create trigger appointments_book before insert or update of client_id on customer.appointments_all
  for each row execute function customer.take_client_book('client_id');
create view customer.appointments as select * from customer.appointments_all where book = (select customer.current_book()) with local check option;
revoke all on customer.appointments, customer.appointments_all from public, anon, authenticated;

alter table customer.identity_review rename to identity_review_all;
alter table customer.identity_review_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.identity_review_all alter column book set default customer.current_book();
create trigger identity_review_book before insert or update of client_a on customer.identity_review_all
  for each row execute function customer.take_client_book('client_a');
create view customer.identity_review as select * from customer.identity_review_all where book = (select customer.current_book()) with local check option;
revoke all on customer.identity_review, customer.identity_review_all from public, anon, authenticated;

alter table customer.client_remarks rename to client_remarks_all;
alter table customer.client_remarks_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.client_remarks_all alter column book set default customer.current_book();
create trigger client_remarks_book before insert or update of client_id on customer.client_remarks_all
  for each row execute function customer.take_client_book('client_id');
create view customer.client_remarks as select * from customer.client_remarks_all where book = (select customer.current_book()) with local check option;
revoke all on customer.client_remarks, customer.client_remarks_all from public, anon, authenticated;

alter table customer.marketing_consents rename to marketing_consents_all;
alter table customer.marketing_consents_all add column book text not null default 'main' check (book in ('main', 'v2'));
alter table customer.marketing_consents_all alter column book set default customer.current_book();
create trigger marketing_consents_book before insert or update of client_id on customer.marketing_consents_all
  for each row execute function customer.take_client_book('client_id');
create view customer.marketing_consents as select * from customer.marketing_consents_all where book = (select customer.current_book()) with local check option;
revoke all on customer.marketing_consents, customer.marketing_consents_all from public, anon, authenticated;

create index clients_all_v2_idx on customer.clients_all (tenant_id, created_at desc) where book = 'v2';
create index interactions_all_v2_idx on customer.interactions_all (tenant_id, occurred_at desc) where book = 'v2';

-- ---------------------------------------------------------------------------
-- 3. Identity per store: a number is unique within a franchise and a store;
--    V2 codes start MKV-. find_or_create_client is unchanged except its phone
--    upsert, which names the new key.
-- ---------------------------------------------------------------------------
alter table customer.client_phones_all drop constraint client_phones_franchise_phone_key;
alter table customer.client_phones_all add constraint client_phones_franchise_phone_key unique nulls not distinct (tenant_id, franchise_group_id, phone, book);
alter table customer.clients_all alter column client_code
  set default (case when customer.current_book() = 'v2' then 'MKV-' else 'MKC-' end) || nextval('customer.client_code_seq');

CREATE OR REPLACE FUNCTION customer.find_or_create_client(p_tenant_id uuid, p_phone text, p_name text, p_source text, p_observed_at timestamp with time zone DEFAULT now(), p_other_phones text[] DEFAULT '{}'::text[], p_billing_phone text DEFAULT NULL::text, p_actor_user_id uuid DEFAULT NULL::uuid, p_source_row uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_phone text := customer.normalize_phone(p_phone);
  v_at timestamptz := coalesce(p_observed_at, now());
  v_client uuid;
  v_created boolean := false;
  v_household uuid;
  v_extra record;
  v_owner uuid;
begin
  if p_tenant_id is null then raise exception 'Tenant is required' using errcode = '22023'; end if;
  if v_phone is null then raise exception 'Not a valid phone number' using errcode = '22023'; end if;

  -- A person split off this shared number (migration 0453).
  select customer.current_client(r.client_id) into v_client from customer.phone_name_routes r
   where r.tenant_id = p_tenant_id and customer.same_franchise(r.franchise_group_id) and r.phone = v_phone
     and r.name_key = customer.name_key(p_name);
  if v_client is not null then
    perform customer.add_client_name(v_client, p_name, p_source, v_at);
    return v_client;
  end if;

  select client_id into v_client from customer.client_phones
   where tenant_id = p_tenant_id and customer.same_franchise(franchise_group_id) and phone = v_phone;
  -- A list row whose person walked in only in the other city: that record (migration 0435).
  if v_client is null and customer.lists_follow_walkins() then
    select p.client_id into v_client from customer.client_phones p join customer.clients c on c.id = p.client_id
     where p.tenant_id = p_tenant_id and p.phone = v_phone and c.merged_into_client_id is null and customer.has_walkin(c.id)
     order by p.first_seen_at, p.client_id limit 1;
  end if;

  if v_client is null then
    -- Two imports of the same new number at the same moment: the unique phone
    -- lets one create; the other undoes its attempt and uses the winner.
    begin
      insert into customer.households (tenant_id) values (p_tenant_id) returning id into v_household;
      insert into customer.clients (tenant_id, household_id, primary_name, first_source, first_seen_at)
      values (p_tenant_id, v_household, customer.clean_name(p_name), p_source, v_at)
      returning id into v_client;
      update customer.households set main_client_id = v_client where id = v_household;
      insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at)
      values (p_tenant_id, v_client, v_phone, 'primary', p_source, v_at, v_at);
      insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
      values (p_tenant_id, p_actor_user_id, 'customer_client_created', 'customer', v_client,
              jsonb_build_object('source', p_source, 'source_row', p_source_row));
      v_created := true;
    exception when unique_violation then
      select client_id into strict v_client from customer.client_phones
       where tenant_id = p_tenant_id and customer.same_franchise(franchise_group_id) and phone = v_phone;
    end;
  end if;

  if not v_created then
    update customer.client_phones
       set first_seen_at = least(first_seen_at, v_at), last_seen_at = greatest(last_seen_at, v_at)
     where tenant_id = p_tenant_id and customer.same_franchise(franchise_group_id) and phone = v_phone;
    -- Old data can arrive after newer data: the first source is the earliest one.
    update customer.clients
       set first_source = p_source, first_seen_at = v_at
     where id = v_client and (first_seen_at is null or v_at < first_seen_at);
  end if;

  perform customer.add_client_name(v_client, p_name, p_source, v_at);

  for v_extra in
    select distinct on (phone) phone, kind from (
      select customer.normalize_phone(p_billing_phone) as phone, 'billing' as kind, 0 as ord
      union all
      select customer.normalize_phone(x), 'other', 1 from unnest(coalesce(p_other_phones, '{}')) x
    ) e where phone is not null and phone <> v_phone
    order by phone, ord
  loop
    insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at)
    values (p_tenant_id, v_client, v_extra.phone, v_extra.kind, p_source, v_at, v_at)
    on conflict (tenant_id, franchise_group_id, phone, book) do nothing;
    select client_id into v_owner from customer.client_phones
     where tenant_id = p_tenant_id and customer.same_franchise(franchise_group_id) and phone = v_extra.phone;
    if v_owner = v_client then
      update customer.client_phones
         set kind = case when kind = 'other' and v_extra.kind = 'billing' then 'billing' else kind end,
             first_seen_at = least(first_seen_at, v_at), last_seen_at = greatest(last_seen_at, v_at)
       where tenant_id = p_tenant_id and customer.same_franchise(franchise_group_id) and phone = v_extra.phone;
    else
      insert into customer.identity_review (tenant_id, reason, client_a, client_b, phone, source, source_row)
      values (p_tenant_id, 'two_phones_two_clients', v_client, v_owner, v_extra.phone, p_source, p_source_row)
      on conflict do nothing;
    end if;
  end loop;

  return v_client;
end $function$;

-- ---------------------------------------------------------------------------
-- 4. Undo history keeps the tables' usual names (0526 reverses by them); the
--    address queue is worked in the main store only, so V2 rows stay out of it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION customer.journal_identity_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into customer.identity_change_rows (change_id, table_name, op, row_id, old_row, new_row)
  values (current_setting('customer.identity_change', true)::uuid, regexp_replace(tg_table_name, '_all$', ''), tg_op,
          case when tg_op = 'DELETE' then old.id else new.id end,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION customer.on_field_value_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f customer.field_catalog; v_other text;
begin
  if new.book = 'main' and new.source <> 'std_derived' and new.field_key in ('address', 'pincode', 'city', 'state', 'country') then
    insert into customer.place_queue (client_id) values (new.client_id) on conflict do nothing;
  end if;
  select * into f from customer.field_catalog c where c.key = new.field_key and c.policy <> 'none';
  if f.key is null then return null; end if;
  perform customer.interpret_observation(new.id);
  insert into customer.std_dirty (field_key, input_key)
  select distinct f.key, k from (
    select customer.std_key(case when f.multi then coalesce(x.part, new.value) else new.value end) as k
      from customer.value_interpretations x where x.field_value_id = new.id and x.output_field = coalesce(f.output_field, f.key)) t
   where k is not null
  on conflict do nothing;
  for v_other in select distinct output_field from customer.value_interpretations
                  where field_value_id = new.id and output_field <> coalesce(f.output_field, f.key) loop
    perform customer.project_output(new.client_id, v_other);
  end loop;
  return null;
end $function$;

-- ---------------------------------------------------------------------------
-- 5. The CRM V2 functions dropped in section 2, unchanged, on the views' row types.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION customer.marketing_do_not_contact(k customer.clients)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(k.do_not_call, false) or k.archive_reason is not distinct from 'do_not_contact';
$function$;

CREATE OR REPLACE FUNCTION public.crm_v2_contact_json(i customer.interactions)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'interaction_code', i.interaction_code, 'occurred_at', i.occurred_at,
    'date_given', not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at),
    'channel', i.channel, 'purpose', i.purpose, 'outcome', i.outcome, 'result', i.result, 'notes', i.notes,
    'branch', coalesce((select b.name from public.branches b where b.id = i.branch_id), i.store_name),
    'staff', coalesce((select u.employee_name from public.user_profiles u where u.id = i.staff_user_id), i.staff_name),
    'source_label', coalesce((select so.label from customer.sources so where so.source = i.source), i.source),
    'process_name', i.process_name, 'fms_stage', i.fms_stage, 'has_interaction_form', i.has_interaction_form,
    'bought', i.purpose = 'purchase' or i.channel = 'software'
              or exists (select 1 from customer.interaction_products p where p.interaction_id = i.id and p.interest = 'bought'),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.product_code, 'category', p.product_category, 'interest', p.interest)
                                           order by p.created_at), '[]'::jsonb)
                   from customer.interaction_products p where p.interaction_id = i.id));
$function$;

CREATE OR REPLACE FUNCTION public.crm_v2_client_by_code(p_tenant uuid, p_client_code text)
 RETURNS customer.clients
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v customer.clients;
begin
  select * into v from customer.clients k
   where k.tenant_id = p_tenant and k.client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(k.franchise_group_id);
  if v.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.crm_v2_client_for_write(p_tenant uuid, p_client_code text)
 RETURNS customer.clients
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v customer.clients;
begin
  select * into v from customer.clients k
   where k.tenant_id = p_tenant and k.client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(k.franchise_group_id)
   for update;
  if v.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  if v.merged_into_client_id is not null then raise exception 'This customer was joined into another; open that one' using errcode = '22023'; end if;
  return v;
end $function$;

revoke all on function customer.marketing_do_not_contact(customer.clients) from public, anon, authenticated, service_role;
revoke all on function public.crm_v2_contact_json(customer.interactions) from public, anon, authenticated, service_role;
revoke all on function public.crm_v2_client_by_code(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.crm_v2_client_for_write(uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Dashboard, Not bought, Purchase shifted: walk-in visits come from CRM V2
--    from the switch moment and from the main database before it, so the
--    figures continue without a gap. Lookups by customer read both stores (a
--    customer's id belongs to one store).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION customer.crm_visits(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
 RETURNS TABLE(interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamp with time zone, visit_day date, branch_id uuid, branch_label text, crm_key text, crm_label text, sales_key text, sales_label text, status_raw text, classes text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select i.id, i.interaction_code, c.id, c.client_code, c.primary_name,
         i.occurred_at, (i.occurred_at at time zone 'Asia/Kolkata')::date,
         i.branch_id, coalesce(b.name, nullif(btrim(i.store_name), ''), 'Not recorded'),
         coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none'),
         coalesce(cu.employee_name, nullif(btrim(i.recorded_by_name), ''), 'Not recorded'),
         coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none'),
         coalesce(su.employee_name, nullif(btrim(i.staff_name), ''), 'Not recorded'),
         i.outcome, customer.visit_status_classes(i.outcome)
    from customer.interactions_all i
    join customer.clients_all c on c.id = i.client_id
    left join public.branches b on b.id = i.branch_id
    left join public.user_profiles cu on cu.id = i.recorded_by_user_id
    left join public.user_profiles su on su.id = i.staff_user_id
   where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null
     and (i.book = 'v2' or i.occurred_at < customer.crm_v2_from(p_tenant))
     and (p_from is null or i.occurred_at >= (p_from::timestamp at time zone 'Asia/Kolkata'))
     and (p_to is null or i.occurred_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))
     and (p_view is null or c.franchise_group_id = any (p_view))
     and (p_branches is null or i.branch_id = any (p_branches))
     and (p_crm is null or coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none') = p_crm)
     and (p_sales is null or coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none') = p_sales);
$function$;

CREATE OR REPLACE FUNCTION customer.crm_not_bought_events(p_tenant uuid, p_view uuid[], p_branches uuid[], p_crm text, p_sales text)
 RETURNS TABLE(interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamp with time zone, visit_day date, branch_id uuid, branch_label text, crm_label text, sales_label text, status_raw text, conversion_code text, conversion_at timestamp with time zone, conversion_day date, days_to_convert integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name,
         v.occurred_at, v.visit_day, v.branch_id, v.branch_label, v.crm_label, v.sales_label, v.status_raw,
         conv.interaction_code, conv.occurred_at, (conv.occurred_at at time zone 'Asia/Kolkata')::date,
         (conv.occurred_at at time zone 'Asia/Kolkata')::date - v.visit_day
    from customer.crm_visits(p_tenant, p_view, customer.crm_not_bought_from(p_tenant), null, p_branches, p_crm, p_sales) v
    left join lateral (
      select i.interaction_code, i.occurred_at from customer.interactions_all i
       where i.client_id = v.client_id and i.channel = 'walk_in' and i.archived_at is null
         and i.occurred_at > v.occurred_at and 'bought' = any (customer.visit_status_classes(i.outcome))
       order by i.occurred_at limit 1) conv on true
   where 'not_bought' = any (v.classes);
$function$;

CREATE OR REPLACE FUNCTION customer.crm_period_clients(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
 RETURNS TABLE(client_id uuid, client_code text, client_name text, interaction_id uuid, interaction_code text, occurred_at timestamp with time zone, visit_day date, branch_label text, crm_label text, sales_label text, status_raw text, is_new boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select f.client_id, f.client_code, f.client_name, f.interaction_id, f.interaction_code, f.occurred_at, f.visit_day,
         f.branch_label, f.crm_label, f.sales_label, f.status_raw,
         not exists (select 1 from customer.interactions_all i where i.client_id = f.client_id and i.archived_at is null and i.occurred_at < f.occurred_at)
           and (c.first_seen_at is null or c.first_seen_at >= (f.visit_day::timestamp at time zone 'Asia/Kolkata'))
    from (select distinct on (v.client_id) v.* from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
           order by v.client_id, v.occurred_at) f
    join customer.clients_all c on c.id = f.client_id;
$function$;

CREATE OR REPLACE FUNCTION customer.crm_repeat_purchases(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
 RETURNS TABLE(interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamp with time zone, visit_day date, branch_label text, crm_label text, sales_label text, status_raw text, previous_day date, gap_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name, v.occurred_at, v.visit_day,
         v.branch_label, v.crm_label, v.sales_label, v.status_raw,
         (prev.occurred_at at time zone 'Asia/Kolkata')::date, v.visit_day - (prev.occurred_at at time zone 'Asia/Kolkata')::date
    from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
    join lateral (
      select i.occurred_at from customer.interactions_all i
       where i.client_id = v.client_id and i.channel = 'walk_in' and i.archived_at is null
         and i.occurred_at < v.occurred_at and 'bought' = any (customer.visit_status_classes(i.outcome))
       order by i.occurred_at desc limit 1) prev on true
   where 'bought' = any (v.classes);
$function$;

CREATE OR REPLACE FUNCTION public.crm_purchase_shifted(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_dest uuid;
  v_from date; v_to date;
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_dest := nullif(f ->> 'destination', '')::uuid;
    v_from := coalesce(nullif(f ->> 'from', '')::date, customer.india_today());
    v_to := nullif(f ->> 'to', '')::date;
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;

  with ps as materialized (
    select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name, v.occurred_at, v.visit_day,
           v.branch_id as source_branch_id, v.branch_label as source_label, d.dest as dest_branch_id, db.name as dest_label, w.value as wanted,
           v.crm_label, v.sales_label
      from customer.crm_visits(v_tenant, v_view, v_from, v_to, null, null, null) v
      join lateral (select fv.value from customer.client_field_values_all fv
                     where fv.interaction_id = v.interaction_id and fv.field_key = 'other_store_wanted' order by fv.observed_at desc limit 1) w on true
      cross join lateral (select customer.purchase_shift_branch(v_tenant, w.value) as dest) d
      join public.branches db on db.id = d.dest
     where d.dest is distinct from v.branch_id
       and (v.branch_id is not null or customer.purchase_shift_branch(v_tenant, v.branch_label) is distinct from d.dest)
       and (v_q is null or v.client_name ilike '%' || v_q || '%' or v.client_code = upper(v_q) or v.interaction_code = upper(v_q))),
       s as (select * from ps where v_dest is null or dest_branch_id = v_dest)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'destinations', (select coalesce(jsonb_agg(jsonb_build_object('branch_id', dest_branch_id, 'name', dest_label, 'count', n) order by dest_label), '[]')
                       from (select dest_branch_id, min(dest_label) as dest_label, count(*) as n from ps group by dest_branch_id) x),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
        'interaction_id', r.interaction_id, 'interaction_code', r.interaction_code, 'client_code', r.client_code, 'client_name', r.client_name,
        'phone', ph.phone, 'occurred_at', r.occurred_at, 'visit_day', r.visit_day,
        'source_branch', r.source_label, 'destination_branch_id', r.dest_branch_id, 'destination_branch', r.dest_label, 'wanted', r.wanted,
        'crm', r.crm_label, 'salesperson', r.sales_label, 'requirement', req.value,
        'visited_code', seen.interaction_code, 'visited_at', seen.occurred_at,
        'queue_id', q.id, 'queue_status', q.status) order by r.occurred_at desc, r.interaction_code), '[]')
      from (select * from s order by occurred_at desc, interaction_code offset v_offset limit v_limit) r
      left join lateral (select p.phone from customer.client_phones_all p where p.client_id = r.client_id order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true
      left join lateral (select fv.value from customer.client_field_values_all fv where fv.interaction_id = r.interaction_id and fv.field_key = 'product_requirement' order by fv.observed_at desc limit 1) req on true
      -- Attended: a later walk-in of the same client at the destination store (real activity, never a status someone sets).
      left join lateral (select i.interaction_code, i.occurred_at from customer.interactions_all i
                          where i.client_id = r.client_id and i.channel = 'walk_in' and i.archived_at is null
                            and i.branch_id = r.dest_branch_id and i.occurred_at > r.occurred_at order by i.occurred_at limit 1) seen on true
      left join lateral (select w.id, w.status from customer.walkin_queue w where w.origin_interaction_id = r.interaction_id and w.status <> 'cancelled'
                          order by w.registered_at desc limit 1) q on true),
    'from', v_from, 'to', v_to)
    into v_out;
  return v_out;
end $function$;

-- ---------------------------------------------------------------------------
-- 6b. CRM history lists (walk-in queue entries, referrals, gift entries) name
--     the customer each row points to, in whichever store it is, so rows from
--     before the switch keep their names and codes.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.crm_referrals(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint; v_rows jsonb;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.referrals') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with rows as (
    select x.*, g.client_code as giver_code, g.primary_name as giver_name, c.client_code as referral_code, c.primary_name as referral_current_name,
           c.first_purchase_at, b.name as branch_name
      from customer.referrals x
      join customer.clients_all g on g.id = x.giver_client_id
      join customer.clients_all c on c.id = x.referral_client_id
      left join public.branches b on b.id = x.branch_id
     where x.tenant_id = v_tenant and (v_view is null or x.franchise_group_id = any (v_view))
       and (v_q is null or x.referral_name_captured ilike '%' || v_q || '%' or g.primary_name ilike '%' || v_q || '%'
            or c.client_code = upper(v_q) or g.client_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and x.referral_phone like '%' || v_digits || '%')))
  select (select count(*) from rows),
         (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'created_at', created_at, 'giver_code', giver_code, 'giver_name', coalesce(giver_name_captured, giver_name),
                   'referral_code', referral_code, 'referral_name', referral_name_captured, 'phone', referral_phone, 'branch', branch_name,
                   'crm', crm_name, 'salesperson', salesperson_name, 'bought', first_purchase_at is not null and first_purchase_at > created_at) order by created_at desc), '[]')
            from (select * from rows order by created_at desc offset v_offset limit v_limit) p)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_gifts(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text; v_from date; v_to date; v_branch uuid; v_sales uuid; v_unresolved boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_gifts();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_from := nullif(f ->> 'from', '')::date; v_to := nullif(f ->> 'to', '')::date;
    v_branch := nullif(f ->> 'branch_id', '')::uuid; v_sales := nullif(f ->> 'salesperson_user_id', '')::uuid;
    v_unresolved := coalesce((f ->> 'unresolved')::boolean, false);
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with e as materialized (
    select g.* from customer.gift_entries g
     where g.tenant_id = v_tenant and (v_view is null or g.franchise_group_id = any (v_view))
       and (v_from is null or g.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
       and (v_to is null or g.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (v_branch is null or g.branch_id = v_branch) and (v_sales is null or g.salesperson_user_id = v_sales)
       and (not v_unresolved or g.client_id is null)
       and (v_q is null or g.client_name ilike '%' || v_q || '%' or g.entry_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and g.phone like '%' || v_digits || '%')
            or exists (select 1 from customer.gift_certificates c where c.entry_id = g.id and c.certificate_key = upper(regexp_replace(v_q, '\s+', '', 'g')))
            or exists (select 1 from customer.clients_all k where k.id = g.client_id and k.client_code = upper(v_q))))
  -- Each entry's amount counts once, however many certificates it has.
  select jsonb_build_object(
    'total', (select count(*) from e),
    'totals', (select jsonb_build_object('entries', count(*), 'certificates', coalesce(sum(gift_count), 0), 'amount', coalesce(sum(amount), 0),
                                         'unresolved', count(*) filter (where client_id is null)) from e),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('entry_code', g.entry_code, 'created_at', g.created_at, 'client_name', g.client_name, 'phone', g.phone,
               'client_code', k.client_code, 'salesperson', g.salesperson_name, 'branch', g.branch_name, 'amount', g.amount, 'gift_count', g.gift_count,
               'entered_by', g.entered_by_name,
               'certificates', (select jsonb_agg(c.certificate order by c.position) from customer.gift_certificates c where c.entry_id = g.id)) order by g.created_at desc), '[]')
      from (select * from e order by created_at desc offset v_offset limit v_limit) g
      left join customer.clients_all k on k.id = g.client_id))
    into v_out;
  return v_out;
end $function$;

CREATE OR REPLACE FUNCTION customer.walkin_entry_json(q customer.walkin_queue)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', q.id, 'token', q.token, 'branch_id', q.branch_id, 'branch', q.branch_name, 'business_day', q.business_day,
    'client_name', q.client_name, 'phone', q.phone, 'client_code', c.client_code, 'is_existing_client', q.is_existing_client,
    'assigned_user_id', q.assigned_user_id, 'assigned_name', q.assigned_name, 'status', q.status,
    'registered_at', q.registered_at, 'registered_by', q.registered_by_name,
    'has_draft', q.draft_answers is not null, 'draft_version', q.draft_version, 'draft_saved_at', q.draft_saved_at,
    'completed_at', q.completed_at, 'interaction_code', i.interaction_code, 'cancel_reason', q.cancel_reason,
    'origin_interaction_code', o.interaction_code)
    from (select 1) x
    left join customer.clients_all c on c.id = q.client_id
    left join customer.interactions_all i on i.id = q.interaction_id
    left join customer.interactions_all o on o.id = q.origin_interaction_id;
$function$;

-- ---------------------------------------------------------------------------
-- 7. The CRM section works in the V2 store. Hosted Postgres does not let a
--    migration attach a custom setting to a function, so each public crm_*
--    entry function (walk-in register, queue, form, referrals, gifts,
--    dashboard and lists, CRM V2 screens) becomes a small wrapper: it switches
--    the transaction to the V2 store (set_config), calls the original, now
--    public.<name>__v2 (internal), and switches back. The walk-in form records
--    its own customer and visit, so its wrapper also turns off the form capture
--    of section 8 for its call. To change one of these functions later, replace
--    public.<name>__v2; 0535's pgTAP test checks every entry is still wrapped.
-- ---------------------------------------------------------------------------
do $$
declare
  r record; v_args text; v_body text; v_capture boolean; g record;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs,
                  pg_get_function_result(p.oid) as res, p.pronargs, p.provolatile
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname ~ '^crm_'
              and has_function_privilege('authenticated', p.oid, 'EXECUTE')
            order by p.proname loop
    if r.res not in ('jsonb', 'void') then raise exception '0535: unexpected result type % of %', r.res, r.proname; end if;
    execute format('alter function public.%I(%s) rename to %I', r.proname, r.idargs, r.proname || '__v2');
    v_args := (select coalesce(string_agg('$' || n, ', ' order by n), '') from generate_series(1, r.pronargs) n);
    v_capture := r.proname = 'crm_walkin_submit';
    v_body := 'declare v_book text := current_setting(''customer.book'', true); v_capture text := current_setting(''customer.capture'', true);'
      || case when r.res = 'jsonb' then ' v_result jsonb;' else '' end || E'\nbegin\n'
      || E'  perform set_config(''customer.book'', ''v2'', true);\n'
      || case when v_capture then E'  perform set_config(''customer.capture'', ''off'', true);\n' else '' end
      || case when r.res = 'jsonb' then format(E'  v_result := public.%I(%s);\n', r.proname || '__v2', v_args)
              else format(E'  perform public.%I(%s);\n', r.proname || '__v2', v_args) end
      || E'  perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n'
      || case when v_capture then E'  perform set_config(''customer.capture'', coalesce(v_capture, ''''), true);\n' else '' end
      || case when r.res = 'jsonb' then E'  return v_result;\n' else '' end
      || 'end';
    execute format('create function public.%I(%s) returns %s language plpgsql %s security definer set search_path = '''' as %L',
                   r.proname, r.args, r.res, case when r.provolatile = 'v' then 'volatile' else 'stable' end, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon', r.proname, r.idargs);
    for g in select distinct a.grantee::regrole::text as grantee from pg_proc p, aclexplode(p.proacl) a
              where p.oid = r.oid and a.privilege_type = 'EXECUTE' and a.grantee <> 0 and a.grantee <> p.proowner loop
      execute format('grant execute on function public.%I(%s) to %s', r.proname, r.idargs, g.grantee);
    end loop;
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.proname || '__v2', r.idargs);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Forms Library, task and FMS forms: a submission with a customer phone
--    answer finds or creates the customer in V2 and records the form as a visit
--    of theirs (source app_form, or app_fms for FMS forms), in the same
--    transaction as the submission. The phone and name questions are found as
--    the form screen finds them (packages/core forms/clientAutofill.ts:
--    isClientPhoneQuestion, clientProfileKeyFor = primary_name). A form is
--    never refused because of this: a problem is written to
--    customer.v2_capture_log and the form is saved.
-- ---------------------------------------------------------------------------
create function customer.client_phone_wording() returns text[]
language sql immutable set search_path = '' as $$
  select array['mobile', 'mobile number', 'mobile no', 'phone', 'phone number', 'contact number', 'whatsapp number', 'client mobile',
               'customer mobile', 'client phone', 'customer phone', 'primary phone'];
$$;

create function customer.client_name_wording() returns text[]
language sql immutable set search_path = '' as $$
  select array['primary name', 'client name', 'customer name', 'full name', 'name of the client', 'name of client', 'name'];
$$;

create function customer.question_words(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

create function customer.is_client_phone_question(p_type text, p_label text, p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_type = 'phone' then position('billing' in customer.question_words(p_label)) = 0
                           and position('reference' in customer.question_words(p_label)) = 0
                           and position('referral' in customer.question_words(p_label)) = 0
    when p_type = 'text' then customer.question_words(p_label) = any (customer.client_phone_wording())
                           or customer.question_words(p_key) = any (customer.client_phone_wording())
    else false end;
$$;

create function customer.is_client_name_question(p_type text, p_label text, p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type = any (array['text', 'textarea', 'phone', 'email', 'number', 'date', 'datetime', 'select', 'radio', 'multiselect', 'checkbox'])
     and (p_key = 'primary_name'
          or (not p_key = any (array['primary_name', 'gender', 'dob', 'anniversary', 'community', 'community_other', 'address', 'pincode', 'country',
                                     'state', 'city', 'city_other', 'beverage', 'sugar', 'snack', 'billing_phone', 'communication_preference',
                                     'client_potential_category', 'high_potential_reason', 'next_visit_date', 'occupation', 'occupation_other',
                                     'bridal_or_non_bridal', 'wedding_month', 'wedding_year', 'beverage_other', 'sugar_other', 'snack_other'])
              and (customer.question_words(p_key) = any (customer.client_name_wording())
                   or customer.question_words(p_label) = any (customer.client_name_wording()))));
$$;

insert into customer.sources (source, source_rank, label) values
  ('app_form', 4, 'JewelOS form (Forms Library or task)'),
  ('app_fms', 4, 'JewelOS FMS form')
on conflict (source) do nothing;

create table customer.v2_capture_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  form_submission_id uuid not null,
  form_template_id uuid,
  result text not null check (result in ('captured', 'failed')),
  client_id uuid,
  interaction_id uuid,
  error text,
  at timestamptz not null default now()
);
create index v2_capture_log_submission_idx on customer.v2_capture_log (form_submission_id);
create index v2_capture_log_failed_idx on customer.v2_capture_log (tenant_id, at desc) where result = 'failed';
alter table customer.v2_capture_log enable row level security;
revoke all on customer.v2_capture_log from public, anon, authenticated;

create function customer.v2_capture_form() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_book text := current_setting('customer.book', true);
  v_phone_key text; v_name_key text; v_phone text; v_name text;
  v_branch public.branches; v_template_name text; v_source text := 'app_form';
  v_fms_instance uuid; v_fms_stage text;
  v_client uuid; v_interaction uuid; v_at timestamptz := coalesce(new.submitted_at, now());
begin
  if new.form_template_id is null or current_setting('customer.capture', true) is not distinct from 'off' then return null; end if;
  select ff.field_key into v_phone_key from public.form_fields ff
   where ff.form_template_id = new.form_template_id and customer.is_client_phone_question(ff.field_type, ff.field_name, ff.field_key)
   order by ff.sort_order, ff.created_at limit 1;
  if v_phone_key is null then return null; end if;
  v_phone := customer.normalize_phone(new.data ->> v_phone_key);
  if v_phone is null then return null; end if;

  perform set_config('customer.book', 'v2', true);
  begin
    select ff.field_key into v_name_key from public.form_fields ff
     where ff.form_template_id = new.form_template_id and customer.is_client_name_question(ff.field_type, ff.field_name, ff.field_key)
     order by ff.sort_order, ff.created_at limit 1;
    v_name := nullif(btrim(new.data ->> v_name_key), '');
    select * into v_branch from public.branches where id = new.branch_id;
    select t.name into v_template_name from public.form_templates t where t.id = new.form_template_id;
    if new.linked_module in ('fms_stage', 'fms_entry') then
      v_source := 'app_fms';
      if new.linked_module = 'fms_stage' then
        select s.fms_instance_id into v_fms_instance from public.fms_instance_stages s where s.id = new.linked_record_id;
      end if;
    end if;

    perform set_config('customer.current_franchise', coalesce(v_branch.franchise_group_id::text, ''), true);
    v_client := customer.find_or_create_client(new.tenant_id, v_phone, v_name, v_source, v_at, '{}'::text[], null, new.submitted_by, null);
    perform set_config('customer.current_franchise', '', true);
    select coalesce(c.merged_into_client_id, c.id) into v_client from customer.clients c where c.id = v_client;
    v_interaction := customer.record_interaction(v_client, jsonb_strip_nulls(jsonb_build_object(
      'occurred_at', v_at, 'channel', 'not_recorded', 'direction', 'not_recorded', 'purpose', 'other',
      'source', v_source, 'external_ref', new.id::text, 'branch_id', new.branch_id, 'store_name', v_branch.name,
      'staff_user_id', new.submitted_by, 'process_name', v_template_name, 'fms_instance_id', v_fms_instance)));
    update customer.interactions set has_interaction_form = true where id = v_interaction;
    perform customer.refresh_client_stats(v_client);
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, client_id, interaction_id)
    values (new.tenant_id, new.id, new.form_template_id, 'captured', v_client, v_interaction);
  exception when others then
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
    values (new.tenant_id, new.id, new.form_template_id, 'failed', left(sqlerrm, 500));
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return null;
end $$;
revoke all on function customer.v2_capture_form() from public, anon, authenticated, service_role;
create trigger form_submissions_v2_capture after insert on public.form_submissions
  for each row execute function customer.v2_capture_form();

-- ---------------------------------------------------------------------------
-- 9. The read-only main-database note on CRM V2: customers in the main
--    database with this number (in the asker's franchises), name and code only.
-- ---------------------------------------------------------------------------
create function public.crm_v2_main_matches(p_phone text default null, p_client_code text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '5s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_phones text[];
  v_book text := current_setting('customer.book', true);
  v_result jsonb;
begin
  if nullif(btrim(coalesce(p_client_code, '')), '') is not null then
    select array_agg(distinct p.phone) into v_phones
      from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id
     where c.tenant_id = v_tenant and c.book = 'v2' and c.client_code = upper(btrim(p_client_code))
       and customer.franchise_visible(c.franchise_group_id);
  else
    v_phones := array_remove(array[customer.normalize_phone(p_phone)], null);
  end if;
  if v_phones is null or cardinality(v_phones) = 0 then return '[]'::jsonb; end if;
  perform set_config('customer.book', 'main', true);
  v_result := coalesce((
    select jsonb_agg(jsonb_build_object('client_code', c.client_code, 'name', c.primary_name,
                                        'franchise', (select g.name from public.franchise_groups g where g.id = c.franchise_group_id))
                     order by c.client_code)
      from (select distinct c.id, c.client_code, c.primary_name, c.franchise_group_id
              from customer.client_phones p join customer.clients c on c.id = p.client_id
             where p.tenant_id = v_tenant and p.phone = any (v_phones) and c.merged_into_client_id is null
               and customer.franchise_visible(c.franchise_group_id)
             limit 10) c), '[]'::jsonb);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $$;
revoke all on function public.crm_v2_main_matches(text, text) from public, anon;
grant execute on function public.crm_v2_main_matches(text, text) to authenticated;

notify pgrst, 'reload schema';
