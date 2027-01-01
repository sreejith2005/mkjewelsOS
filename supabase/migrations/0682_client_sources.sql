-- 0682: where every client came from, and every sheet that holds them
-- (owner, 2027-01-01: "it should mention all the sheets that the data is coming from ... first source is very
-- important, or like at least if we don't know the first source, some source should be understood ... I should be able
-- to see all the sources and filter out through them ... all the data and the sources should be standardized").
--
-- Two different things, kept apart:
--   * SOURCE: how the client came to us, one of the standard sources of customer.standard_sources. Every spelling in the
--     sheets ("Exhibhition", "PROVIDED BY EXHIBITION") is read as one of them. What was written is never changed.
--   * SHEETS: the Google Sheet, tab and row (or the JewelOS screen) the record stands in, to go back and check.
--     The owner's rule of 2026-11-19 stays for the source: a centralized sheet is never somebody's source. It is
--     named as a sheet only, which the owner asked for here.
--
-- Which source is the first (customer.work_out_sources), and how we know (basis):
--   corrected    somebody corrected "How they came" in JewelOS;
--   written      the first record says it;
--   sheet        the first record's sheet is about one source (an exhibition sheet, the Instagram sheet, ...);
--   understood   the first record does not say, another record or sheet does;
--   none         no record says anything.
-- An offer invite, a call or a contact list says how we reached somebody, not how they came, so it gives way to a
-- record that does say, and stands when there is nothing better.
--
-- customer.client_sources holds the answer per client, worked out in small batches by a job (customer-client-sources),
-- for the list, its filters, columns and exports. The client's own page works it out on the spot.

-- Stops cleanly, with nothing changed, when a job holds one of the large tables: apply it again then.
select set_config('lock_timeout', '30s', true);

-- ---------------------------------------------------------------------------
-- 1. The standard sources
-- ---------------------------------------------------------------------------
create table customer.standard_sources (
  key text primary key check (key ~ '^[a-z_]+$'),
  label text not null unique,
  -- 1 says how they came; 2 already a customer; 3 how we reached them; 4 only a list; 5 nothing known.
  tier smallint not null check (tier between 1 and 5),
  position smallint not null
);
comment on table customer.standard_sources is '0682: the standard sources of a client. customer.standard_source reads what a sheet wrote as one of them.';
insert into customer.standard_sources (key, label, tier, position) values
  ('walk_in', 'Store walk-in', 1, 1), ('exhibition', 'Exhibition', 1, 2), ('referral', 'Referral', 1, 3), ('instagram', 'Instagram', 1, 4),
  ('whatsapp', 'WhatsApp', 1, 5), ('website', 'Website', 1, 6), ('online', 'Google, Facebook and other online', 1, 7), ('advertisement', 'Advertisement', 1, 8),
  ('existing', 'Existing customer', 2, 9), ('billing', 'Billing and sales records', 2, 10),
  ('invite', 'Offer or event invite', 3, 11), ('calling', 'Calling', 3, 12),
  ('scot', 'SCOT list', 4, 13), ('contact_list', 'Contact list', 4, 14), ('app', 'JewelOS form', 4, 15), ('other', 'Other', 4, 16),
  ('unknown', 'Not known', 5, 17);

-- What a sheet wrote, as a standard source. The order matters: "Instagram Ad Exhibition" is Instagram, "OLD CLIENT" is an existing customer.
create function customer.standard_source(p_text text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case
      when t is null or t = '' or t in ('NONE', 'NA', 'N/A', 'NULL', '-', 'P', 'NO', 'UNKNOWN', 'NOT KNOWN') then null
      when t ~ 'WEB ?-?SITE' then 'website'
      when t ~ 'INSTA|STORY' then 'instagram'
      when t ~ 'EXH?IB|\mEXB\M' then 'exhibition'
      when t ~ 'WHATS ?APP|DOUBLE ?TICK|GUP ?SHUP|DIRECT MESSAGE' then 'whatsapp'
      when t ~ 'REFF?ER|\mREF\M|RELATIVE|FRIEND|FAMILY' then 'referral'
      when t ~ 'INVITE|OFFER|EVENT' then 'invite'
      when t ~ 'GOOGLE SEARCH|FACE ?BOOK|PINTEREST|CHAT ?GPT|JUST ?DIAL|YOU ?TUBE' then 'online'
      when t ~ '\mADS?\M|ADVERT|NEWS ?PAPER|BANNER|DISPLAY|SCREEN|HOARDING|GOOGLE|META' then 'advertisement'
      when t ~ 'BILLING|SALES|ACCOUNT LIST|JW?EWL?LY RECORD|JWELLY' then 'billing'
      when t ~ 'SCOT' then 'scot'
      when t ~ 'EXCEL|CONTACTS?\M|DATA ?BASE|ZOHO|PHONE ?BOOK|CHIRAYU|TAG PROFIT|DETAILS ONLY|\mLIST\M' then 'contact_list'
      when t ~ 'EXISTING|\mOL[DF]\M|PREVIOUS|REGULAR|\mEX\M' then 'existing'
      when t ~ 'WALK|IN ?-?STORE|STORE VISIT|STORE\M' then 'walk_in'
      when t ~ '\mCALL' then 'calling'
      when t ~ 'NEW (CLIENT|CUSTOMER)' then 'other'
      when t ~ 'CUSTOMER' then 'existing'
      when t ~ 'JEWELOS' then 'app'
      else 'other' end
    from (select upper(btrim(regexp_replace(p_text, '\s+', ' ', 'g'))) as t) x
$$;
comment on function customer.standard_source(text) is '0682: a written source ("Exhibhition") as a key of customer.standard_sources; null when nothing was written.';

-- The sheets that are about one source. A sheet of everybody (the master sheets) says nothing by itself.
alter table customer.sources add column standard text references customer.standard_sources(key);
comment on column customer.sources.standard is '0682: the standard source of a record in this sheet when the record itself names none; null for sheets of everybody.';
update customer.sources s set standard = v.standard from (values
  ('software', 'billing'), ('software_account_list', 'billing'), ('sales_mumbai_2020_2024', 'billing'), ('sales_mumbai_2024_2025', 'billing'), ('sales_mumbai_2025_2026', 'billing'),
  ('sales_mumbai_2026_2027', 'billing'), ('sales_ahd_2023_2024', 'billing'), ('sales_ahd_2024_2025', 'billing'), ('sales_ahd_2025_2026', 'billing'), ('sales_ahd_2026_2027', 'billing'),
  ('walkin', 'walk_in'), ('ahd_walkin', 'walk_in'), ('walkin_family', 'walk_in'), ('ahd_walkin_family', 'walk_in'), ('crm_walkin', 'walk_in'), ('not_bought_fms', 'walk_in'),
  ('exhibition', 'exhibition'), ('exhibition_old', 'exhibition'),
  ('referral', 'referral'), ('ahd_referral', 'referral'), ('crm_referral', 'referral'), ('references_calling_fms', 'referral'),
  ('instagram_fms', 'instagram'), ('instagram_ads_fms', 'instagram'), ('doubletick_fms', 'whatsapp'), ('app_whatsapp', 'whatsapp'), ('website_chat_fms', 'website'),
  ('order_fms', 'existing'), ('repair_fms', 'existing'),
  ('runo', 'calling'), ('runo_old', 'calling'), ('runo_live', 'calling'), ('runo_call_log', 'calling'), ('runo_call_log_old', 'calling'), ('app_call', 'calling'),
  ('scot_mumbai', 'scot'), ('scot_ahd', 'scot'), ('master_scot', 'scot'),
  ('zoho', 'contact_list'), ('customer_data', 'contact_list'), ('customer_data_abroad', 'contact_list'), ('ahd_contact_list', 'contact_list'), ('call_list_upload', 'contact_list'),
  ('master_buyer_list', 'existing'), ('master_bangalore_buyers', 'existing'), ('master_chirayu_app', 'contact_list'),
  ('app', 'app'), ('app_form', 'app'), ('app_fms', 'app')) as v(source, standard)
 where s.source = v.source;

-- "Source not recorded" named nothing anybody could look up; these are the names of the tabs (never "centralized", 0434).
update customer.sources s set label = v.label from (values ('master_sheet', 'Master database sheet'), ('master_old_final', 'Old final data sheet'),
  ('master_no_name', 'No name sheet'), ('master_no_number', 'No number sheet')) as v(source, label) where s.source = v.source and s.label = 'Source not recorded';
update customer.source_tables t set label = s.label from customer.sources s where s.source = t.source and t.label = 'Source not recorded';

-- A sheet by its file and tab ("FMS sheet: REPAIR FMS"); what was entered in JewelOS by its name.
-- No search_path setting, so Postgres can read it as part of the query around it; every name in it is written out.
create function customer.sheet_title(p_source text) returns text
language sql stable as $$
  select coalesce((select regexp_replace(t.sheet_name, '\s*\(Instagram, [^)]*\)$', '') || ': ' || t.tab_name from customer.source_tables t where t.source = p_source),
                  (select s.label from customer.sources s where s.source = p_source), p_source)
$$;

-- ---------------------------------------------------------------------------
-- 2. The answer per client
-- ---------------------------------------------------------------------------
create table customer.client_sources (
  client_id uuid primary key references customer.clients_all(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  first_source text not null references customer.standard_sources(key),
  basis text not null check (basis in ('corrected', 'written', 'sheet', 'understood', 'none')),
  written text,        -- the words read, when words decided
  said_by text,        -- the sheet or screen that decided
  first_sheet text,    -- the sheet or screen of the first record
  sources text[] not null default '{}',
  sheets text[] not null default '{}',
  worked_out_at timestamptz not null default now()
);
comment on table customer.client_sources is '0682: the standard first source of each client, how it is known, every source and every sheet that holds them. Worked out from the evidence, never edited.';
create index client_sources_first_idx on customer.client_sources (tenant_id, first_source);
create index client_sources_sources_idx on customer.client_sources using gin (sources);
create index client_sources_sheets_idx on customer.client_sources using gin (sheets);
create table customer.client_sources_queue (id bigint generated always as identity primary key, client_id uuid not null, priority smallint not null default 0);
comment on table customer.client_sources_queue is '0682: clients whose sources must be worked out again. 0 a change, 5 the first count of everybody. No unique key, so a sheet being read never waits for the app.';
create index client_sources_queue_order_idx on customer.client_sources_queue (priority, id);
alter table customer.standard_sources enable row level security;
alter table customer.client_sources enable row level security;
alter table customer.client_sources_queue enable row level security;
revoke all on customer.standard_sources, customer.client_sources, customer.client_sources_queue from public, anon, authenticated;
grant all on customer.standard_sources, customer.client_sources, customer.client_sources_queue to service_role;

create function customer.work_out_sources(p_ids uuid[])
returns table (client_id uuid, tenant_id uuid, first_source text, basis text, written text, said_by text, first_sheet text, sources text[], sheets text[])
language sql stable security definer set search_path = '' as $$
  with c as materialized (
    select k.id, k.tenant_id, k.first_source, k.first_origin from customer.clients_all k where k.id = any (p_ids)),
  held as materialized (
    select z.client_id, z.source, min(z.at) as at from (
      select r.client_id, r.source, null::timestamptz as at from customer.ingest_rows r where r.client_id = any (p_ids) and r.removed_at is null
      -- A date before 2000 is a slip of the sheet ("0026-04-05").
      union all select i.client_id, i.source, case when i.occurred_at >= '2000-01-01' then i.occurred_at end from customer.interactions_all i where i.client_id = any (p_ids) and i.archived_at is null
      union all select c.id, c.first_source, null from c) z
     where z.source is not null and z.source not in ('manual', 'std_derived') group by 1, 2),
  said as (
    select v.client_id, v.source, btrim(v.value) as words, v.observed_at as at, case v.field_key when 'lead_source' then 1 else 2 end as field
      from customer.client_field_values_all v
     where v.client_id = any (p_ids) and v.field_key in ('lead_source', 'first_interaction_source') and v.hidden_by is null and v.source <> 'std_derived'
    union all select c.id, c.first_source, btrim(c.first_origin), null, 1 from c where c.first_origin is not null),
  evidence as materialized (
    select e.client_id, e.source, e.words, e.at, e.field, e.std, st.tier, e.source = c.first_source as of_first
      from (select s.client_id, s.source, s.words, s.at, s.field, customer.standard_source(s.words) as std from said s
            union all select h.client_id, h.source, null, h.at, 3, so.standard from held h join customer.sources so on so.source = h.source) e
      join c on c.id = e.client_id
      join customer.standard_sources st on st.key = e.std),
  best as (
    select distinct on (e.client_id) e.* from evidence e
     order by e.client_id, (e.source = 'manual') desc,
              -- What the first record says about how they came, then any record that says it, then the rest.
              case when e.of_first and e.tier <= 2 then 0 else e.tier end,
              case when e.of_first and e.tier <= 2 and e.field = 3 then 1 else 0 end,
              e.of_first desc, e.tier, e.at nulls last, e.field, e.source)
  select c.id, c.tenant_id, coalesce(b.std, 'unknown'),
         case when b.std is null then 'none' when b.source = 'manual' then 'corrected' when not b.of_first then 'understood' when b.field = 3 then 'sheet' else 'written' end,
         left(b.words, 200), b.source, c.first_source,
         coalesce((select array_agg(x.std order by st.position) from (select distinct e.std from evidence e where e.client_id = c.id) x join customer.standard_sources st on st.key = x.std), '{unknown}'),
         coalesce((select array_agg(h.source order by h.source) from held h where h.client_id = c.id), '{}')
    from c left join best b on b.client_id = c.id
$$;

create function customer.refresh_client_sources(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_changed uuid[];
begin
  with now_known as (
    insert into customer.client_sources as s (client_id, tenant_id, first_source, basis, written, said_by, first_sheet, sources, sheets)
    select w.client_id, w.tenant_id, w.first_source, w.basis, w.written, w.said_by, w.first_sheet, w.sources, w.sheets from customer.work_out_sources(p_ids) w order by w.client_id
    on conflict (client_id) do update set first_source = excluded.first_source, basis = excluded.basis, written = excluded.written, said_by = excluded.said_by,
      first_sheet = excluded.first_sheet, sources = excluded.sources, sheets = excluded.sheets, worked_out_at = now()
     where (s.first_source, s.basis, s.written, s.said_by, s.first_sheet, s.sources, s.sheets)
           is distinct from (excluded.first_source, excluded.basis, excluded.written, excluded.said_by, excluded.first_sheet, excluded.sources, excluded.sheets)
    returning s.client_id)
  select array_agg(n.client_id) into v_changed from now_known n;
  -- A saved filter that keeps clients out by their source looks at them again (0653).
  if v_changed is not null and exists (select 1 from customer.saved_filters_all f where f.keep_out and f.deleted_at is null and f.rule::text ~ '"(sources|any_sources|sheets|source|all_sources|source_sheets|source_basis)"') then
    insert into customer.saved_filter_queue (client_id) select distinct x from unnest(v_changed) x order by 1 on conflict (client_id) do update set queued_at = clock_timestamp();
  end if;
  return coalesce(cardinality(v_changed), 0);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Kept up to date
-- ---------------------------------------------------------------------------
create function customer.client_sources_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old uuid; v_new uuid;
begin
  if tg_table_name = 'clients_all' then v_new := new.id;
  else
    if tg_op <> 'INSERT' then v_old := old.client_id; end if;
    if tg_op <> 'DELETE' then v_new := new.client_id; end if;
  end if;
  insert into customer.client_sources_queue (client_id) select distinct x from unnest(array[v_old, v_new]) x where x is not null;
  return null;
end $$;
create trigger client_sources_new after insert on customer.clients_all for each row execute function customer.client_sources_notice();
create trigger client_sources_changed after update of first_source, first_origin on customer.clients_all for each row
  when (old.first_source is distinct from new.first_source or old.first_origin is distinct from new.first_origin) execute function customer.client_sources_notice();
create trigger client_sources_new after insert on customer.ingest_rows for each row when (new.client_id is not null) execute function customer.client_sources_notice();
create trigger client_sources_changed after update of client_id, removed_at on customer.ingest_rows for each row
  when (old.client_id is distinct from new.client_id or old.removed_at is distinct from new.removed_at) execute function customer.client_sources_notice();
create trigger client_sources_gone after delete on customer.ingest_rows for each row when (old.client_id is not null) execute function customer.client_sources_notice();
create trigger client_sources_new after insert on customer.interactions_all for each row execute function customer.client_sources_notice();
create trigger client_sources_changed after update of client_id, archived_at, source on customer.interactions_all for each row
  when (old.client_id is distinct from new.client_id or old.archived_at is distinct from new.archived_at or old.source is distinct from new.source) execute function customer.client_sources_notice();
create trigger client_sources_gone after delete on customer.interactions_all for each row execute function customer.client_sources_notice();
create trigger client_sources_new after insert on customer.client_field_values_all for each row
  when (new.field_key in ('lead_source', 'first_interaction_source') and new.source <> 'std_derived') execute function customer.client_sources_notice();
create trigger client_sources_changed after update of client_id, field_key, value, source, observed_at, hidden_by on customer.client_field_values_all for each row
  when ((old.field_key in ('lead_source', 'first_interaction_source') or new.field_key in ('lead_source', 'first_interaction_source'))
        and (old.client_id, old.field_key, old.value, old.source, old.observed_at, old.hidden_by) is distinct from (new.client_id, new.field_key, new.value, new.source, new.observed_at, new.hidden_by))
  execute function customer.client_sources_notice();
create trigger client_sources_gone after delete on customer.client_field_values_all for each row
  when (old.field_key in ('lead_source', 'first_interaction_source')) execute function customer.client_sources_notice();

-- Every minute: changes first, always; the first count of everybody only while the app is not busy.
create function public.customer_client_sources_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + interval '25 seconds'; v_ids uuid[]; v_rows bigint[]; v_done integer := 0; v_size integer := 500; v_started timestamptz; v_most smallint;
begin
  if not pg_try_advisory_xact_lock(hashtext('customer_client_sources_pass')) then return jsonb_build_object('skipped', 'running'); end if;
  perform set_config('lock_timeout', '2s', true);
  loop
    v_started := clock_timestamp();
    v_most := case when customer.app_busy(3) then 0 else 9 end;
    select array_agg(q.id), array_agg(distinct q.client_id) into v_rows, v_ids
      from (select w.id, w.client_id from customer.client_sources_queue w
             where w.priority <= v_most order by w.priority, w.id limit v_size for update skip locked) q;
    exit when v_rows is null;
    delete from customer.client_sources_queue where id = any (v_rows);
    perform customer.refresh_client_sources(v_ids);
    v_done := v_done + cardinality(v_ids);
    -- A slow step makes the next one smaller.
    if clock_timestamp() - v_started > interval '4 seconds' then v_size := greatest(50, v_size / 2); end if;
    exit when clock_timestamp() > v_until;
  end loop;
  return jsonb_build_object('clients', v_done);
end $$;

-- Everybody once.
insert into customer.client_sources_queue (client_id, priority) select id, 5 from customer.clients_all where archived_at is null and merged_into_client_id is null order by id;
insert into customer.client_sources_queue (client_id, priority) select id, 6 from customer.clients_all where not (archived_at is null and merged_into_client_id is null) order by id;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-client-sources', '* * * * *', $j$set statement_timeout = '50s'; select public.customer_client_sources_pass();$j$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Columns, conditions and exports
-- ---------------------------------------------------------------------------
-- Not in "Search all data" (search_kind off): they are names of sheets, not words about the client, and would queue everybody for a new index.
insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order, filterable, sortable, policy, set_sql, search_kind, topics, place, meaning) values
  ('source', 'Source', 'Customer', 'text', 'computed',
   '(select ss.label from customer.client_sources cs join customer.standard_sources ss on ss.key = cs.first_source where cs.client_id = c.id)', 7, true, true, 'none',
   'select cs.client_id as id, ss.label as v from customer.client_sources cs join customer.standard_sources ss on ss.key = cs.first_source', 'off', '{source}', 'source',
   'The standard first source: how the client came to us. Worked out from the first record, or understood from the others.'),
  ('all_sources', 'All sources', 'Customer', 'list', 'computed',
   '(select array_agg(ss.label order by ss.position) from customer.client_sources cs join customer.standard_sources ss on ss.key = any (cs.sources) where cs.client_id = c.id)', 8, true, false, 'none',
   'select cs.client_id as id, ss.label as v from customer.standard_sources ss join customer.client_sources cs on cs.sources @> array[ss.key]', 'off', '{source}', 'source',
   'Every standard source found in the client''s records.'),
  ('source_sheets', 'Sheets', 'Customer', 'list', 'computed',
   '(select array_agg((select jsonb_object_agg(s.source, customer.sheet_title(s.source)) from customer.sources s) ->> x order by x) from customer.client_sources cs cross join lateral unnest(cs.sheets) x where cs.client_id = c.id)', 9, true, false, 'none',
   'select cs.client_id as id, t.title as v from (select s.source, customer.sheet_title(s.source) as title from customer.sources s offset 0) t join customer.client_sources cs on cs.sheets @> array[t.source]', 'off', '{source}', 'source',
   'Every Google Sheet tab and JewelOS screen the client''s data came from.'),
  ('source_basis', 'How the source is known', 'Customer', 'text', 'computed',
   '(select case cs.basis when ''corrected'' then ''Corrected in JewelOS'' when ''written'' then ''Written in the first record'' when ''sheet'' then ''From the first sheet'' when ''understood'' then ''Understood from another record'' else ''Not known'' end from customer.client_sources cs where cs.client_id = c.id)',
   10, true, true, 'none',
   'select cs.client_id as id, case cs.basis when ''corrected'' then ''Corrected in JewelOS'' when ''written'' then ''Written in the first record'' when ''sheet'' then ''From the first sheet'' when ''understood'' then ''Understood from another record'' else ''Not known'' end as v from customer.client_sources cs',
   'off', '{source}', 'source', 'Whether the first record says the source, or it was understood from another one.');
update customer.field_catalog set label = 'First source (as recorded)' where key = 'first_source';

-- ---------------------------------------------------------------------------
-- 5. The list: its filters and its rows
-- ---------------------------------------------------------------------------
do $$
declare v text; w text;
begin
  v := replace(pg_get_functiondef('customer.matching_sql(jsonb,text)'::regprocedure), E'\r', '');
  w := replace(v, $a$  if (r ->> 'not_contacted_days') ~ '^\d{1,5}$' then$a$, $b$  -- 0682: the standard source (the first, or any of them) and the sheets that hold the client.
  if jsonb_typeof(r -> 'sources') = 'array' and jsonb_array_length(r -> 'sources') > 0 then
    v_where := v_where || format(' and c.id in (select cs.client_id from customer.client_sources cs where cs.first_source = any (%L::text[]))', array(select jsonb_array_elements_text(r -> 'sources'))); end if;
  if jsonb_typeof(r -> 'any_sources') = 'array' and jsonb_array_length(r -> 'any_sources') > 0 then
    v_where := v_where || format(' and c.id in (select cs.client_id from customer.client_sources cs where cs.sources && %L::text[])', array(select jsonb_array_elements_text(r -> 'any_sources'))); end if;
  if jsonb_typeof(r -> 'sheets') = 'array' and jsonb_array_length(r -> 'sheets') > 0 then
    v_where := v_where || format(' and c.id in (select cs.client_id from customer.client_sources cs where cs.sheets && %L::text[])', array(select jsonb_array_elements_text(r -> 'sheets'))); end if;
  if (r ->> 'not_contacted_days') ~ '^\d{1,5}$' then$b$);
  if w = v then raise exception '0682: matching_sql has changed'; end if;
  execute w;

  v := replace(pg_get_functiondef('public.customer_list__unmasked(jsonb,integer,integer)'::regprocedure), E'\r', '');
  w := replace(v, $a$'first_origin', c.first_origin, 'first_seen_at', c.first_seen_at,$a$, $b$'first_origin', c.first_origin, 'first_seen_at', c.first_seen_at,
             'source', (select jsonb_build_object('key', cs.first_source, 'label', ss.label, 'basis', cs.basis, 'sheets', cardinality(cs.sheets), 'sheet', customer.sheet_title(cs.first_sheet))
                          from customer.client_sources cs join customer.standard_sources ss on ss.key = cs.first_source where cs.client_id = c.id),$b$);
  if w = v then raise exception '0682: customer_list has changed'; end if;
  execute w;

  -- Saying where a client came from on a call and when two clients are compared: the same standard words.
  v := replace(pg_get_functiondef('customer.call_item_json(customer.call_list_items_all)'::regprocedure), E'\r', '');
  w := replace(v, $a$'first_source', (select s.label from customer.sources s where s.source = k.first_source)$a$,
    $b$'first_source', coalesce((select ss.label from customer.client_sources cs join customer.standard_sources ss on ss.key = cs.first_source where cs.client_id = k.id and cs.first_source <> 'unknown'), (select s.label from customer.sources s where s.source = k.first_source))$b$);
  if w = v then raise exception '0682: call_item_json has changed'; end if;
  execute w;
end $$;

-- The choices of the filter with their counts, over the same clients as the other lists of the drawer. Read when the drawer opens.
create function public.customer_source_choices__unmasked(p_franchise text default null, p_everyone boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_view uuid[]; v_gens bigint[] := customer.kept_out_gens();
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  return (with shown as materialized (
      select cs.first_source, cs.sources, cs.sheets from customer.clients c join customer.client_sources cs on cs.client_id = c.id
       where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view))
         and (c.data_problems = '{}' or c.data_review = 'main')
         and (p_everyone or cardinality(v_gens) = 0 or c.id not in (select m.client_id from customer.saved_filter_members m where m.gen = any (v_gens) and m.is_out))),
    firsts as (select s.first_source as k, count(*) as n from shown s group by 1),
    anys as (select x as k, count(*) as n from shown s cross join lateral unnest(s.sources) x group by 1),
    tabs as (select x as k, count(*) as n from shown s cross join lateral unnest(s.sheets) x group by 1)
    select jsonb_build_object(
      'sources', (select coalesce(jsonb_agg(jsonb_build_object('value', ss.key, 'label', ss.label, 'first', coalesce(f.n, 0), 'any', coalesce(a.n, 0)) order by ss.position), '[]')
                    from customer.standard_sources ss left join firsts f on f.k = ss.key left join anys a on a.k = ss.key where f.n > 0 or a.n > 0),
      'sheets', (select coalesce(jsonb_agg(jsonb_build_object('value', t.k, 'file', regexp_replace(st.sheet_name, '\s*\(Instagram, [^)]*\)$', ''), 'label', coalesce(st.tab_name, so.label, t.k), 'count', t.n)
                                  order by (st.sheet_name is null), st.sheet_name, t.n desc), '[]')
                   from tabs t left join customer.source_tables st on st.source = t.k left join customer.sources so on so.source = t.k),
      -- Clients the first count has not reached yet.
      'waiting', (select count(*) from (select 1 from customer.client_sources_queue q where q.priority = 5 limit 200000) w)));
end $$;
create function public.customer_source_choices(p_franchise text default null, p_everyone boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_source_choices');
    v_result := public.customer_source_choices__unmasked($1, $2);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_source_choices', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, '{}'::text[]);
end $function$;

-- ---------------------------------------------------------------------------
-- 6. The client's page: the source, how it is known, and every sheet with its rows
-- ---------------------------------------------------------------------------
create function customer.client_provenance(p_client uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with w as materialized (select * from customer.work_out_sources(array[p_client])),
  rows as (
    select r.source, count(*) filter (where r.removed_at is null) as n, count(*) filter (where r.removed_at is not null) as gone,
           (array_agg(r.sheet_row order by r.sheet_row) filter (where r.removed_at is null and r.sheet_row is not null))[1:20] as numbers,
           min(r.received_at) as read_at
      from customer.ingest_rows r where r.client_id = p_client group by 1),
  said as (
    select v.source, array_agg(distinct btrim(v.value)) as words from customer.client_field_values_all v
     where v.client_id = p_client and v.field_key in ('lead_source', 'first_interaction_source') and v.hidden_by is null and v.source <> 'std_derived' group by 1),
  dated as (
    select i.source, min(i.occurred_at) filter (where i.occurred_at >= '2000-01-01') as first_at, max(i.occurred_at) as last_at, count(*) as contacts
      from customer.interactions_all i where i.client_id = p_client and i.archived_at is null group by 1),
  every as (select x as source from w cross join lateral unnest(w.sheets) x union select source from rows)
  select jsonb_build_object(
    'source', w.first_source, 'label', ss.label, 'basis', w.basis, 'written', w.written, 'said_by', customer.sheet_title(w.said_by), 'says_how', ss.tier <= 2,
    'others', (select coalesce(jsonb_agg(o.label order by o.position), '[]') from customer.standard_sources o where o.key = any (w.sources) and o.key not in (w.first_source, 'unknown')),
    'sheets', (select coalesce(jsonb_agg(jsonb_build_object(
          'source', e.source, 'file', regexp_replace(st.sheet_name, '\s*\(Instagram, [^)]*\)$', ''), 'tab', st.tab_name, 'label', coalesce(so.label, e.source), 'first', e.source is not distinct from w.first_sheet,
          'rows', coalesce(r.n, 0), 'rows_gone', coalesce(r.gone, 0), 'row_numbers', to_jsonb(coalesce(r.numbers, '{}')), 'read_at', r.read_at,
          'first_at', d.first_at, 'last_at', d.last_at, 'contacts', coalesce(d.contacts, 0), 'written', to_jsonb(coalesce(s.words, '{}')))
          order by (e.source is not distinct from w.first_sheet) desc, coalesce(r.n, 0) + coalesce(d.contacts, 0) = 0, d.first_at nulls last, so.label), '[]')
        from every e left join customer.sources so on so.source = e.source left join customer.source_tables st on st.source = e.source
        left join rows r on r.source = e.source left join said s on s.source = e.source left join dated d on d.source = e.source))
    from w join customer.standard_sources ss on ss.key = w.first_source
$$;

do $$
declare v text; w text;
begin
  v := replace(pg_get_functiondef('public.crm_v2_client_360__v2(text)'::regprocedure), E'\r', '');
  w := replace(v, $a$'conversion_branch', (select branch from first_purchase)),$a$, $b$'conversion_branch', (select branch from first_purchase)),
    'provenance', customer.client_provenance(k.id),$b$);
  if w = v then raise exception '0682: the client page has changed'; end if;
  execute w;
end $$;

revoke all on function customer.standard_source(text), customer.sheet_title(text), customer.work_out_sources(uuid[]), customer.refresh_client_sources(uuid[]), customer.client_sources_notice(),
  customer.client_provenance(uuid), public.customer_client_sources_pass(), public.customer_source_choices__unmasked(text, boolean), public.customer_source_choices(text, boolean) from public, anon, authenticated;
grant execute on function public.customer_source_choices(text, boolean) to authenticated;
grant execute on function public.customer_client_sources_pass() to service_role;
