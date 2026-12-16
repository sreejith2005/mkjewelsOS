-- 0566: CRM V1 and CRM V2 are two separate CRMs (owner, 2026-12-16).
--
--   * CRM V2 reads and writes only CRM V2's customers (store mark 'v2'); CRM V1 only the main client database
--     ('main'). Nothing links, copies or moves a customer between them: the "linked" mode of 0560 and the move of
--     0536 are switched off.
--   * CRM V1 gets CRM V2's features on its own data: every function of CRM V2's screens has a crm_v1_ entry that runs
--     the same body in the main store (section 8). One body, two stores: a later change reaches both.
--     Before, CRM V1's own pages (Dashboard, Purchase shifted, Not bought, referrals, gifts) showed CRM V2's data,
--     because their functions always switched to it (0535).
--   * Walk-in entries and gift entries now carry their store.
--   * A category seen and bought in one visit is kept as bought (it was kept as seen).
--   * The Community report and filter need "See sensitive customer fields", like the field everywhere else.
--
-- Shared on purpose: staff, stores, CRM on duty, the walk-in form itself, and gift certificate numbers (one paper
-- certificate is given once).
set search_path = public, extensions;

-- Change one part of a function's body, or stop if it is not the body this was written for.
create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0566: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Which store a walk-in entry and a gift entry are in ---------------------------------------------------------
alter table customer.walkin_queue add column book text;
update customer.walkin_queue q set book = coalesce((select c.book from customer.clients_all c where c.id = q.client_id), 'v2');
alter table customer.walkin_queue alter column book set not null, alter column book set default customer.current_book(),
  add constraint walkin_queue_book_check check (book in ('main', 'v2', 'v2_archive'));
alter table customer.gift_entries add column book text;
update customer.gift_entries g set book = coalesce((select c.book from customer.clients_all c where c.id = g.client_id),
  case when g.created_at >= coalesce((select v2_from from customer.store_switch), '-infinity'::timestamptz) then 'v2' else 'main' end);
alter table customer.gift_entries alter column book set not null, alter column book set default customer.current_book(),
  add constraint gift_entries_book_check check (book in ('main', 'v2', 'v2_archive'));

-- 2. No way between the two ---------------------------------------------------------------------------------------
create or replace function customer.integration_mode(p_tenant uuid default null) returns text
language sql stable security definer set search_path = '' as $$ select 'isolated'::text $$;
update customer.integration_settings set mode = 'isolated', version = version + 1, changed_at = now(), reason = 'CRM V1 and CRM V2 are separate (migration 0566)' where mode <> 'isolated';
select pg_temp.swap('public.settings_crm_integration_mode_set(text,text,integer)', $a$  if p_mode = 'unified' then
    raise exception 'UNIFIED is not available until the CRM V1 and CRM V2 merge has been completed and checked' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('isolated', 'linked') then raise exception 'Choose isolated or linked' using errcode = '22023'; end if;$a$,
$b$  -- Owner decision 2026-12-16 (0566): the two CRMs are never linked or merged.
  if p_mode is distinct from 'isolated' then
    raise exception 'CRM V1 and CRM V2 are separate and cannot be linked' using errcode = '22023';
  end if;$b$);
do $$
declare r record;
begin
  -- The hand-run move between the stores (0536) and its undo.
  for r in select p.oid::regprocedure as fn, pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, p.proname
             from pg_proc p where p.pronamespace = 'customer'::regnamespace and p.proname in ('v2_move_app_customers', 'v2_move_undo') loop
    execute format('create or replace function customer.%I(%s) returns %s language plpgsql security definer set search_path = '''' as $f$ begin
      raise exception ''CRM V1 and CRM V2 are separate: customers are not moved between them (0566)'' using errcode = ''42501''; end $f$', r.proname, r.args, r.result);
  end loop;
end $$;

-- "Search the main client database from CRM V2" goes, with its role and person settings.
-- permission-catalog:removed customers.lookup_main
delete from public.permission_catalog where key = 'customers.lookup_main';

-- CRM V1 needs CRM access; CRM V2 also its own permission.
create or replace function public.crm_v2_assert_access() returns uuid
language plpgsql stable security definer set search_path = '' as $$
-- Only a crm_v1_ entry says so (section 9); anything else is CRM V2, also before a store is chosen.
declare v_one boolean := coalesce(current_setting('customer.crm', true), '') = 'v1';
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and (v_one or public.has_permission('crm.version_two'))) then
    raise exception '%', case when v_one then 'Section access denied' else 'You cannot open CRM V2' end using errcode = '42501';
  end if;
  return public.current_tenant_id();
end $$;

-- 3. The visits, referrals, gifts and walk-in entries of the current store only -------------------------------------
select pg_temp.swap('customer.crm_visits(uuid,uuid[],date,date,uuid[],text,text)', $a$(i.book = 'v2' or i.occurred_at < customer.crm_v2_from(p_tenant))$a$, $b$i.book = (select customer.current_book())$b$);
drop function customer.crm_v2_from(uuid);
select pg_temp.swap('public.crm_referrals__v2(jsonb,integer,integer)', $a$(customer.integration_mode(v_tenant) = 'linked' or (g.book = 'v2' and c.book = 'v2'))$a$, $b$g.book = customer.current_book() and c.book = customer.current_book()$b$);
select pg_temp.swap('public.crm_gifts__v2(jsonb,integer,integer)', $a$       and (customer.integration_mode(v_tenant) = 'linked'
            or exists (select 1 from customer.clients_all k2 where k2.id = g.client_id and k2.book = 'v2')
            or (g.client_id is null and g.created_at >= coalesce((select v2_from from customer.store_switch), '-infinity'::timestamptz)))$a$, $b$       and g.book = customer.current_book()$b$);
select pg_temp.swap('public.crm_gift_resolve__v2(text,text)', $a$entry_code = upper(btrim(p_entry_code)) for update$a$, $b$entry_code = upper(btrim(p_entry_code)) and book = customer.current_book() for update$b$);
select pg_temp.swap('public.crm_walkin_queue__v2(jsonb,integer,integer)', $a$where q.tenant_id = v_actor.tenant_id$a$, $b$where q.tenant_id = v_actor.tenant_id and q.book = customer.current_book()$b$);
select pg_temp.swap(p.oid::regprocedure::text, 'where id = p_queue_id and tenant_id = v_actor.tenant_id', 'where id = p_queue_id and tenant_id = v_actor.tenant_id and book = customer.current_book()')
  from pg_proc p where p.pronamespace = 'public'::regnamespace
   and p.proname in ('crm_walkin_entry__v2', 'crm_walkin_save_draft__v2', 'crm_walkin_submit__v2', 'crm_walkin_cancel__v2', 'crm_walkin_reassign__v2', 'crm_walkin_take_over');
-- The person working a walk-in sees its number in either CRM (0557).
select pg_temp.swap('customer.mask_exempt()', $a$'crm_walkin_take_over',$a$, $b$'crm_walkin_take_over',
    'crm_v1_walkin_entry', 'crm_v1_walkin_save_draft', 'crm_v1_walkin_submit', 'crm_v1_walkin_take_over',$b$);
-- A walk-in form is filled in from the store the walk-in is in (it always read CRM V2).
select pg_temp.swap(p.oid::regprocedure::text, $a$set_config('customer.book', 'v2', true)$a$, $b$set_config('customer.book', q.book, true)$b$)
  from pg_proc p where p.pronamespace = 'customer'::regnamespace and p.proname = 'walkin_prefill';
select pg_temp.swap(p.oid::regprocedure::text, 'where q.tenant_id = p_tenant and q.phone = p_phone', 'where q.tenant_id = p_tenant and q.book = customer.current_book() and q.phone = p_phone')
  from pg_proc p where p.pronamespace = 'customer'::regnamespace and p.proname = 'walkin_same_day';
select pg_temp.swap(p.oid::regprocedure::text, $a$where tenant_id = v_me.tenant_id and status = 'pending' returning$a$, $b$where tenant_id = v_me.tenant_id and status = 'pending' and book = 'v2_archive' returning$b$),
       pg_temp.swap(p.oid::regprocedure::text, $a$where q.tenant_id = v_me.tenant_id and q.status = 'pending'$a$, $b$where q.tenant_id = v_me.tenant_id and q.book = 'v2' and q.status = 'pending'$b$, 2)
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'settings_crm_v2_store';

-- 4. Finding a customer: the current store only ---------------------------------------------------------------------
create or replace function public.crm_v2_walkin_lookup__unmasked(p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '5s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  v_number boolean := btrim(coalesce(p_q, '')) !~ '[[:alpha:]]';
  v_typed text := case when v_number and length(v_digits) >= 10 then customer.normalize_phone(v_digits) end;
begin
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  if (v_number and length(v_digits) < 6) or (not v_number and length(v_q) < 2) then return jsonb_build_object('q', v_q, 'people', '[]'::jsonb); end if;
  if not v_number then v_digits := ''; end if;
  return customer.mask_out(jsonb_build_object('q', v_q, 'people', customer.walkin_lookup_rows(v_tenant, customer.search_client_ids(v_q), v_q, v_digits, 3), 'phone', v_typed),
                           array_remove(array[v_typed], null));
end $$;
select pg_temp.swap('public.crm_v2_clients__v2(text,integer,integer)', $a$  if customer.current_book() <> 'v2' then
    raise exception 'CRM V2 lists only its own customers' using errcode = '42501';
  end if;
$a$, '');
select pg_temp.swap('public.crm_form_lookup__v2(text)', $a$  if customer.integration_mode() = 'linked' then
    perform set_config('customer.book', 'main', true);
    v_result := public.customer_form_lookup__unmasked(p_phone);
    perform set_config('customer.book', 'v2', true);
  end if;
$a$, '');
select pg_temp.swap('public.crm_form_verify_lookup__v2(text)', $a$  if coalesce(jsonb_array_length(v_result), 0) = 0 and customer.integration_mode() = 'linked' then
    perform set_config('customer.book', 'main', true);
    v_result := public.customer_verify_lookup__unmasked(p_phone);
    perform set_config('customer.book', 'v2', true);
  end if;
$a$, '');
do $$
declare v_fn text := (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_form_verify__v2');
begin
  perform pg_temp.swap(v_fn, $a$if v_book is null or (v_book <> 'v2' and not (v_book = 'main' and customer.integration_mode() = 'linked')) then$a$, $b$if v_book is distinct from customer.current_book() then$b$);
  perform pg_temp.swap(v_fn, $a$  perform set_config('customer.book', 'v2', true);
$a$, '');
end $$;
-- The note "also in the main client database" is gone. The function stays, empty, for pages still open in a browser.
do $$
declare r record;
begin
  select p.oid::regprocedure as fn, pg_get_function_arguments(p.oid) as args into strict r from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_v2_main_matches__unmasked';
  execute format('create or replace function public.crm_v2_main_matches__unmasked(%s) returns jsonb language plpgsql stable security definer set search_path = '''' as $f$
    begin perform public.crm_v2_assert_access(); return ''[]''::jsonb; end $f$', r.args);
end $$;
-- A code, or the hidden number of a code, is read in the current store.
create or replace function customer.client_by_code(p_code text) returns customer.clients_all
language sql stable security definer set search_path = '' as $$
  select c.* from customer.clients_all c
   where c.tenant_id = public.current_tenant_id() and c.client_code = upper(btrim(coalesce(p_code, '')))
     and c.merged_into_client_id is null and customer.franchise_visible(c.franchise_group_id)
   order by c.book = customer.current_book() desc limit 1;
$$;
select pg_temp.swap('customer.unmask_walkin_request(jsonb)', $a$or (c.book <> 'v2' and customer.integration_mode() <> 'linked') then$a$, $b$or c.book <> customer.current_book() then$b$);

-- 5. Seen and bought ---------------------------------------------------------------------------------------------------
-- One row per category and visit; the strongest thing that happened to it stays (bought, else ordered, else seen).
create or replace function customer.add_interaction_product(p_interaction_id uuid, p_product_code text, p_product_category text, p_interest text DEFAULT 'interested'::text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_code text := customer.clean_name(p_product_code); v_cat text := customer.clean_name(p_product_category);
begin
  if v_code is null and v_cat is null then return; end if;
  insert into customer.interaction_products_all as x (tenant_id, interaction_id, client_id, product_code, product_category, interest, book)
  select i.tenant_id, i.id, i.client_id, v_code, v_cat, coalesce(p_interest, 'interested'), i.book
    from customer.interactions i where i.id = p_interaction_id
  on conflict (interaction_id, coalesce(product_code, ''), coalesce(product_category, '')) do update set interest = excluded.interest
   where array_position(array['bought', 'ordered'], excluded.interest) < coalesce(array_position(array['bought', 'ordered'], x.interest), 3);
end $$;
-- What was bought was seen too.
select pg_temp.swap('public.crm_v2_client_360__v2(text)', $a$count(*) filter (where p.interest in ('seen', 'interested')) as seen$a$, $b$count(*) filter (where p.interest in ('seen', 'interested', 'ordered', 'bought')) as seen$b$);

-- 6. What each walk-in's form says, for CRM V1's walk-ins too ------------------------------------------------------------
-- A sheet row keeps its own columns: the categories and tags seen and bought, and who came along.
create function customer.sheet_list(p_payload jsonb, p_column text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct v order by v), '{}') from (
    select customer.dim_label(x) as v from regexp_split_to_table(coalesce(p_payload ->> p_column, ''), '\s*[,;\n]\s*') x) s
   where v is not null and upper(v) not in ('NA', 'N/A', '-', 'NIL', 'NONE');
$$;
do $$
declare v_fn constant text := 'customer.build_visit_facts(uuid)';
begin
  perform pg_temp.swap(v_fn, '  e record; v text; v_row jsonb;', '  e record; v text; v_row jsonb; v_sheet jsonb; v_n integer;');
  perform pg_temp.swap(v_fn, '  -- What the form could not say (a question not linked, or an older visit): what was stored with the visit.', $b$  if i.source_row is not null then
    select g.payload into v_sheet from customer.ingest_rows g where g.id = i.source_row and g.tenant_id = i.tenant_id;
    f.seen := customer.sheet_list(v_sheet, 'SEEN CATEGORIES');
    f.bought := customer.sheet_list(v_sheet, 'BOUGHT CATEGORIES');
    f.ordered := customer.sheet_list(v_sheet, 'ORDER/NEW THINGS CATEGORIES');
    f.tags_seen := array(select upper(x) from unnest(customer.sheet_list(v_sheet, 'SEEN TAGS (COMBINED)')) x order by 1);
    f.tags_bought := array(select upper(x) from unnest(customer.sheet_list(v_sheet, 'BOUGHT TAGS (COMBINED)')) x order by 1);
  end if;
  -- What the form could not say (a question not linked, or an older visit): what was stored with the visit.
  if f.engagement = '{}'::jsonb then
    select coalesce(jsonb_object_agg(k.figure, k.answer), '{}') into f.engagement from (
      select distinct on (m.figure) m.figure, nullif(customer.visit_status_norm(x.value), '') as answer
        from customer.client_field_values_all x
        join (values ('instagram_follow', 'instagram'), ('google_review', 'google_review'), ('testimonial', 'testimonial'), ('feedback_form', 'feedback_form'),
                     ('thank_you_note', 'thank_you_note'), ('referrals_asked', 'referrals')) m(field_key, figure) on m.field_key = x.field_key
       where x.interaction_id = i.id order by m.figure, x.observed_at desc) k where k.answer is not null;
  end if;$b$);
  perform pg_temp.swap(v_fn, '  if s.id is not null and m is not null then
    for e in select * from (values (''referrals'', ''referral''), (''companions'', ''companion'')) x(target, kind) loop', $b$  -- A category bought at this visit is stored as bought (it was kept as seen before 0566).
  update customer.interaction_products_all p set interest = 'bought'
   where p.interaction_id = i.id and p.interest in ('seen', 'ordered') and p.product_category is not null and customer.dim_label(p.product_category) = any (f.bought);
  if v_sheet is not null then
    for v_n in 1..10 loop
      insert into customer.visit_people (interaction_id, kind, name, phone, relation)
      select i.id, 'companion', z.name, z.phone, customer.sheet_value(v_sheet ->> format('COMPANION %s RELATION', v_n))
        from (select customer.sheet_value(v_sheet ->> format('COMPANION %s NAME', v_n)) as name, customer.normalize_phone(v_sheet ->> format('COMPANION %s MOBILE', v_n)) as phone) z
       where (z.name is not null or z.phone is not null) and upper(coalesce(z.name, '')) not like 'COMPANION%';
    end loop;
    update customer.visit_facts set companions = (select count(*) from customer.visit_people where interaction_id = i.id and kind = 'companion') where interaction_id = i.id;
  end if;
  if s.id is not null and m is not null then
    for e in select * from (values ('referrals', 'referral'), ('companions', 'companion')) x(target, kind) loop$b$);
end $$;

-- Reads the walk-ins that have no details yet, or were imported again since, newest first. Run every five minutes: CRM V1
-- has years of sheet walk-ins, too many to read inside this migration.
create function customer.visit_facts_catch_up(p_limit integer default 1500) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('customer.visit_facts_catch_up', 0)) then return 0; end if;
  for r in select i.id, i.tenant_id from customer.interactions_all i left join customer.visit_facts f on f.interaction_id = i.id
            where i.channel = 'walk_in' and i.archived_at is null and i.book in ('main', 'v2') and (f.interaction_id is null or f.updated_at < i.updated_at)
            order by i.occurred_at desc limit least(greatest(coalesce(p_limit, 1500), 1), 5000) loop
    begin
      perform customer.build_visit_facts(r.id);
    exception when others then
      -- Not tried again every minute; a new import of the row tries again.
      insert into customer.visit_facts (interaction_id, tenant_id) values (r.id, r.tenant_id) on conflict (interaction_id) do update set updated_at = now();
      insert into public.audit_logs (tenant_id, action, module, record_id, new_value) values (r.tenant_id, 'crm_visit_facts_failed', 'crm', r.id, jsonb_build_object('code', sqlstate, 'reason', sqlerrm));
    end;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function customer.visit_facts_catch_up(integer), customer.sheet_list(jsonb, text) from public, anon, authenticated;
select customer.visit_facts_catch_up(1500);
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-visit-facts';
    perform cron.schedule('customer-visit-facts', '*/5 * * * *', $j$set statement_timeout = '50s'; select customer.visit_facts_catch_up(5000);$j$);
  end if;
end $$;

-- 7. The analytics for either store, at CRM V1's size --------------------------------------------------------------------
create or replace function customer.bought_before(p_client uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  -- CRM V1 also knows purchases from the sales registers.
  select exists (select 1 from customer.interactions_all i where i.client_id = p_client and i.archived_at is null and i.occurred_at < p_at
                   and (i.purpose = 'purchase' or (i.channel = 'walk_in' and 'bought' = any (customer.visit_status_classes(i.outcome)))));
$$;
create or replace function customer.visit_is_first(p_client uuid, p_at timestamptz, p_interaction uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- The same in both CRMs: no earlier store visit or purchase, and the form does not say Existing Client.
  select not exists (select 1 from customer.interactions_all i where i.client_id = p_client and i.archived_at is null and i.occurred_at < p_at and (i.channel = 'walk_in' or i.purpose = 'purchase'))
     and not exists (select 1 from customer.visit_facts f where f.interaction_id = p_interaction and f.source = 'Existing Customer');
$$;

create or replace function customer.crm_analytics_clients(p_tenant uuid, p_view uuid[], p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(client_id uuid, client_code text, client_name text, household_id uuid, added_at timestamptz, added_day date, bought_at timestamptz,
              state text, city text, community text, source text, is_main boolean)
language sql stable security definer set search_path = '' as $$
  with x as materialized (select coalesce(nullif(current_setting('customer.visit_filters', true), '')::jsonb, '{}'::jsonb) as f, customer.current_book() as book),
  a as materialized (
    select customer.text_list(f -> 'states') as states, customer.text_list(f -> 'cities') as cities, customer.text_list(f -> 'communities') as communities,
           customer.text_list(f -> 'sources') as sources, f ->> 'referred' as referred,
           p_branches is not null or p_crm is not null or p_sales is not null
             or f ?| array['crms', 'salespeople', 'categories', 'products', 'reasons', 'client_type', 'buyer', 'buyer_type'] as by_visit from x),
  -- Each written value is read once, not once per client.
  c as materialized (
    select c.id, c.client_code, c.primary_name, c.household_id, coalesce(c.first_seen_at, c.created_at) as added_at, c.state, c.city, c.community, c.referred_by_client_id, c.first_source
      from customer.clients_all c
     where c.tenant_id = p_tenant and c.book = (select book from x) and c.merged_into_client_id is null and c.archived_at is null
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_to is null or coalesce(c.first_seen_at, c.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))),
  names as materialized (select v, customer.dim_label(v) as label from (select state as v from c union select city from c union select community from c) u where v is not null),
  outcomes as materialized (select array_agg(outcome) as list from (select distinct i.outcome from customer.interactions_all i where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null) o
                             where 'bought' = any (customer.visit_status_classes(o.outcome))),
  b as materialized (select i.client_id, min(i.occurred_at) as bought_at from customer.interactions_all i
                      where i.tenant_id = p_tenant and i.book = (select book from x) and i.archived_at is null
                        and (i.purpose = 'purchase' or (i.channel = 'walk_in' and i.outcome = any ((select list from outcomes)::text[]))) group by 1),
  s as materialized (select distinct on (i.client_id) i.client_id, f.source from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id
                      where f.tenant_id = p_tenant and f.source is not null and i.archived_at is null and i.book = (select book from x) order by i.client_id, i.occurred_at),
  k as (
    select c.id, c.client_code, c.primary_name, c.household_id, c.added_at, b.bought_at, n1.label as state, n2.label as city, n3.label as community,
           coalesce(s.source, case when c.referred_by_client_id is not null or c.first_source in ('crm_referral', 'referral') then 'Referral' end) as source,
           coalesce(h.main_client_id = c.id, true) as is_main
      from c left join names n1 on n1.v = c.state left join names n2 on n2.v = c.city left join names n3 on n3.v = c.community
      left join b on b.client_id = c.id left join s on s.client_id = c.id left join customer.households h on h.id = c.household_id)
  select k.id, k.client_code, k.primary_name, k.household_id, k.added_at, (k.added_at at time zone 'Asia/Kolkata')::date, k.bought_at, k.state, k.city, k.community, k.source, k.is_main
    from k cross join a
   where (a.states is null or coalesce(upper(k.state), 'NONE') = any (a.states)) and (a.cities is null or coalesce(upper(k.city), 'NONE') = any (a.cities))
     and (a.communities is null or coalesce(upper(k.community), 'NONE') = any (a.communities)) and (a.sources is null or coalesce(upper(k.source), 'NONE') = any (a.sources))
     and (a.referred is null or customer.client_was_referred(k.id) = (a.referred = 'yes'))
     and (not a.by_visit or k.id in (select v.client_id from customer.crm_visits(p_tenant, p_view, null, p_to, p_branches, p_crm, p_sales) v));
$$;

do $$
declare v_fn constant text := 'customer.crm_analytics_referrals(uuid,uuid[],date,date,uuid[],text,text)';
begin
  perform pg_temp.swap(v_fn, $a$where r.tenant_id = p_tenant and gc.book = 'v2'$a$, $b$where r.tenant_id = p_tenant and gc.book = (select customer.current_book())$b$);
  perform pg_temp.swap(v_fn, $a$p.phone = w.phone and c.book = 'v2'$a$, $b$p.phone = w.phone and c.book = gc.book$b$);
  -- CRM V1: the referral sheets name the giver on the customer. Their day is the day the referred customer was added.
  perform pg_temp.swap(v_fn, $a$  select distinct on (r.giver_client_id, r.person_key)$a$, $b$  , sheet as (
    select c.referred_by_client_id, c.id, c.client_code, c.primary_name, coalesce(c.first_seen_at, c.created_at) as given_at
      from customer.clients_all c cross join x join customer.clients_all gc on gc.id = c.referred_by_client_id
     where c.tenant_id = p_tenant and c.book = 'main' and customer.current_book() = 'main' and gc.book = 'main' and c.merged_into_client_id is null and c.archived_at is null
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_from is null or coalesce(c.first_seen_at, c.created_at) >= (p_from::timestamp at time zone 'Asia/Kolkata')) and (p_to is null or coalesce(c.first_seen_at, c.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and p_branches is null and p_crm is null and p_sales is null and not x.f ?| array['crms', 'salespeople']
       and (x.f = '{}'::jsonb or c.referred_by_client_id in (select client_id from g))
       and not exists (select 1 from r where r.giver_client_id = c.referred_by_client_id and r.referral_client_id = c.id)),
  r_all as (select * from r union all select referred_by_client_id, id, client_code, primary_name, given_at, 'none', 'Not recorded' from sheet)
  select distinct on (r.giver_client_id, r.person_key)$b$);
  perform pg_temp.swap(v_fn, $a$    from r order by r.giver_client_id, r.person_key, r.given_at$a$, $b$    from r_all r order by r.giver_client_id, r.person_key, r.given_at$b$);
end $$;

-- The visits with their details. Each client's first visit and first purchase, and each written place, is read once.
do $$
declare v_fn constant text := 'customer.crm_analytics_visits(uuid,uuid[],date,date,uuid[],text,text)';
begin
  perform pg_temp.swap(v_fn, $a$  select v.interaction_id,$a$, $b$  with v as materialized (select * from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales)),
  ids as materialized (select distinct client_id from v),
  outcomes as materialized (select array_agg(outcome) as list from (select distinct i.outcome from customer.interactions_all i where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null) o
                             where 'bought' = any (customer.visit_status_classes(o.outcome))),
  firsts as materialized (
    select i.client_id, min(i.occurred_at) filter (where i.channel = 'walk_in' or i.purpose = 'purchase') as came_at,
           min(i.occurred_at) filter (where i.purpose = 'purchase' or (i.channel = 'walk_in' and i.outcome = any ((select list from outcomes)::text[]))) as bought_at
      from ids join customer.interactions_all i on i.client_id = ids.client_id where i.archived_at is null group by 1),
  c as materialized (select k.id, k.household_id, k.state, k.city, k.community from ids join customer.clients_all k on k.id = ids.client_id),
  names as materialized (select u.w, customer.dim_label(u.w) as label from (select state as w from c union select city from c union select community from c) u where u.w is not null)
  select v.interaction_id,$b$);
  perform pg_temp.swap(v_fn, $a$    from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
    join customer.clients_all c on c.id = v.client_id
$a$, $b$    from v join c on c.id = v.client_id join firsts z on z.client_id = v.client_id
    left join names n1 on n1.w = c.state left join names n2 on n2.w = c.city left join names n3 on n3.w = c.community
$b$);
  perform pg_temp.swap(v_fn, 'customer.visit_is_first(v.client_id, v.occurred_at, v.interaction_id)', $b$z.came_at >= v.occurred_at and f.source is distinct from 'Existing Customer'$b$);
  perform pg_temp.swap(v_fn, 'not customer.bought_before(v.client_id, v.occurred_at)', 'z.bought_at >= v.occurred_at');
  perform pg_temp.swap(v_fn, 'customer.dim_label(c.state), customer.dim_label(c.city), customer.dim_label(c.community)', 'n1.label, n2.label, n3.label');
  -- The client list is only needed to filter givers.
  perform pg_temp.swap('customer.crm_analytics_referrals(uuid,uuid[],date,date,uuid[],text,text)',
    $a$from customer.crm_analytics_clients(p_tenant, p_view, p_to, null, null, null))$a$, $b$from customer.crm_analytics_clients(p_tenant, p_view, p_to, null, null, null) where (select f from x) <> '{}'::jsonb)$b$);
end $$;

-- The filter lists need no first visits.
select pg_temp.swap('public.crm_v2_analytics_options__v2(text)', $a$(select * from customer.crm_analytics_visits(v_tenant, v_view, null, null, null, null, null))$a$,
$b$(select x.client_id, coalesce(x.branch_id::text, 'none') as branch_key, x.branch_label, x.crm_key, x.crm_label, x.sales_key, x.sales_label, f.source,
            coalesce(f.viewed_groups, '{}') as viewed, coalesce(f.reasons, '{}') as reasons, coalesce(f.tags_seen, '{}') as tags_seen, coalesce(f.tags_bought, '{}') as tags_bought
       from customer.crm_visits(v_tenant, v_view, null, null, null, null, null) x left join customer.visit_facts f on f.interaction_id = x.interaction_id)$b$);

-- Community is a sensitive field: its filter, its table and its list need the permission.
alter function customer.visit_filters(jsonb) stable;
select pg_temp.swap('customer.visit_filters(jsonb)', $a$  return nullif(v, '{}'::jsonb);$a$, $b$  if v ? 'communities' and not public.has_permission('customers.view_sensitive') then
    raise exception 'You cannot filter by community' using errcode = '42501';
  end if;
  return nullif(v, '{}'::jsonb);$b$);
select pg_temp.swap('public.crm_v2_analytics__v2(jsonb)', '  return v_out;', '  return case when public.has_permission(''customers.view_sensitive'') then v_out else v_out #- ''{dims,community}'' end;');
select pg_temp.swap('public.crm_v2_analytics_options__v2(text)', '  return v_out;', '  return case when public.has_permission(''customers.view_sensitive'') then v_out else v_out - ''communities'' end;');
select pg_temp.swap('public.crm_v2_analytics_drill__v2(jsonb,text,integer,integer)', '  v_view := customer.crm_filter_view(f);', '  if v_dim = ''community'' and not public.has_permission(''customers.view_sensitive'') then raise exception ''You cannot see clients by community'' using errcode = ''42501''; end if;
  v_view := customer.crm_filter_view(f);');

-- 8. Follow-ups made in CRM V1 are tasks too; the sheets' follow-ups are history and are not. ----------------------------------
drop trigger follow_ups_task on customer.follow_ups_all;
create trigger follow_ups_task after insert or update of status, due_at, reason, kind, assigned_to_user_id, client_id, book on customer.follow_ups_all
  for each row when (new.book = 'v2' or (new.book = 'main' and new.assigned_to_user_id is not null)) execute function customer.sync_follow_up_task();
drop trigger follow_ups_task_removed on customer.follow_ups_all;
create trigger follow_ups_task_removed before delete on customer.follow_ups_all
  for each row when (old.book in ('v2', 'main')) execute function customer.remove_follow_up_task();
select pg_temp.swap('customer.sync_follow_up_task()', $a$    if new.status = 'pending' and new.assigned_to_user_id is not null then$a$, $b$    -- CRM V1: only what is made in the app (a crm_v1_ entry), or already has its task.
    if new.book = 'main' and t.id is null and coalesce(current_setting('customer.crm', true), '') <> 'v1' then return null; end if;

    if new.status = 'pending' and new.assigned_to_user_id is not null then$b$);
select pg_temp.swap('customer.sync_follow_up_task()', $a$'Follow-up closed in CRM V2'$a$, $b$'Follow-up closed in CRM ' || case new.book when 'main' then 'V1' else 'V2' end$b$);

-- 9. CRM V1's entries: CRM V2's functions in the main store ---------------------------------------------------------------------
do $$
declare
  r record; v_def text; v_old text; v_new text; v_rest text;
  c_names constant text[] := array['crm_dashboard', 'crm_dashboard_drill', 'crm_v2_analytics', 'crm_v2_analytics_drill', 'crm_v2_analytics_options', 'crm_not_bought', 'crm_purchase_shifted',
    'crm_referrals', 'crm_add_referrals', 'crm_gifts', 'crm_gift_lookup', 'crm_gift_save', 'crm_gift_resolve',
    'crm_walkin_register', 'crm_walkin_queue', 'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit', 'crm_walkin_cancel', 'crm_walkin_reassign', 'crm_walkin_take_over',
    'crm_v2_walkin_lookup', 'crm_v2_clients', 'crm_v2_find_by_phone', 'crm_v2_client_360', 'crm_v2_timeline', 'crm_v2_client_tab', 'crm_v2_activity',
    'crm_v2_consent', 'crm_v2_record_consent', 'crm_v2_add_remark', 'crm_v2_withdraw_remark', 'crm_v2_create_follow_up', 'crm_v2_close_follow_up',
    'crm_form_lookup', 'crm_form_verify_lookup', 'crm_form_verify'];
  v_done integer := 0;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (c_names) loop
    v_def := replace(pg_get_functiondef(r.oid), E'\r', '');
    v_new := regexp_replace(r.proname, '^crm_(v2_)?', 'crm_v1_');
    if (length(v_def) - length(replace(v_def, $s$set_config('customer.book', 'v2', true)$s$, ''))) / length($s$set_config('customer.book', 'v2', true)$s$) <> 1 then
      raise exception '0566: % does not switch to CRM V2 exactly once', r.proname;
    end if;
    v_def := replace(v_def, $s$set_config('customer.book', 'v2', true)$s$, $s$set_config('customer.crm', 'v1', true); perform set_config('customer.book', 'main', true)$s$);
    v_def := replace(v_def, $s$perform set_config('customer.book', coalesce(v_book, ''), true);$s$, $s$perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);$s$);
    v_def := replace(v_def, 'FUNCTION public.' || r.proname || '(', 'FUNCTION public.' || v_new || '(');
    v_def := replace(v_def, quote_literal(r.proname), quote_literal(v_new));
    execute v_def;
    execute format('revoke all on function public.%I(%s) from public, anon', v_new, pg_get_function_identity_arguments(r.oid));
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', v_new, pg_get_function_identity_arguments(r.oid));
    v_done := v_done + 1;
  end loop;
  if v_done <> cardinality(c_names) then raise exception '0566: % of % entries were made', v_done, cardinality(c_names); end if;
  -- The reports may read years of visits (PostgREST applies a function's own limit to the call).
  for r in select p.oid::regprocedure as fn from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^crm_(v1_|v2_)?(analytics|dashboard)(_drill|_options)?$' loop
    execute format('alter function %s set statement_timeout = ''50s''', r.fn);
    -- Compiling these queries takes longer than running them.
    execute format('alter function %s set jit = off', r.fn);
  end loop;
end $$;

-- Searches and opened pages count against the same limits from either CRM.
create or replace function customer.access_kind(p_function text) returns text
language sql immutable set search_path = '' as $$
  select case
    when f in ('customer_list', 'customer_table', 'customer_table_values', 'customer_form_lookup', 'customer_verify_lookup',
                        'customer_search_data_counts', 'customer_search_data_suggest', 'customer_search_suggest', 'customer_search_why',
                        'customer_search_data_why', 'crm_v2_clients', 'crm_v2_customer_list', 'crm_v2_walkin_lookup', 'crm_v2_find_by_phone',
                        'crm_gift_lookup', 'customer_search', 'crm_form_lookup', 'crm_form_verify_lookup') then 'search'
    when f in ('customer_get_client_page', 'customer_get_profile', 'customer_get_interaction_page', 'crm_v2_client_360') then 'profile'
  end from (select case when p_function like 'crm\_v1\_%' then
              case when p_function in ('crm_v1_gift_lookup', 'crm_v1_form_lookup', 'crm_v1_form_verify_lookup') then replace(p_function, 'crm_v1_', 'crm_') else replace(p_function, 'crm_v1_', 'crm_v2_') end
            else p_function end as f) x;
$$;

notify pgrst, 'reload schema';
