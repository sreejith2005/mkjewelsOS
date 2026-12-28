-- 0652: "Found in" (owner 2026-12-28): every place a data search matched, with counts, and switching places off.
-- docs/architecture/customer-universal-search.md, section "Found in".
--
-- A place is a field in plain words (Name, Address, Remark). The mapping is data: customer.field_catalog.place and
-- customer.source_columns.place, with a default for new ones, so a new sheet needs no code.
--
-- Where a word stood in a sheet row: a tsvector keeps a weight (A to D) with every word, and nothing used it. A sheet fact
-- now holds up to four places, each with its own weight, and place_set says which. Nothing else is stored, no row is
-- rewritten by this file, and the clients are read again by the present queue, a few at a time (pause it with
-- `update customer.search_state set reindex_paused = true`).

-- ---------------------------------------------------------------- the places
create table customer.search_places (
  key text primary key check (key ~ '^[a-z][a-z_]{1,30}$'),
  label text not null,
  sort_order integer not null,
  -- Seen only with this permission: without it the place does not exist, in results as in the panel.
  restricted text
);
alter table customer.search_places enable row level security;
revoke all on customer.search_places from public, anon, authenticated;
insert into customer.search_places (key, label, sort_order, restricted) values
  ('name', 'Name', 1, null), ('city', 'City or area', 2, null), ('address', 'Address', 3, null), ('region', 'State or country', 4, null), ('pincode', 'Pincode', 5, null),
  ('occupation', 'Occupation', 6, null), ('exhibition_called', 'Exhibition they were called for', 7, null), ('exhibition', 'Exhibition they visited', 8, null),
  ('source', 'How they came', 9, null), ('referred_by', 'Who referred them', 10, null), ('references_given', 'People they referred', 11, null), ('product', 'Product', 12, null),
  ('remark', 'Remark', 13, null), ('email', 'Email', 14, null), ('phone', 'Phone number', 15, null), ('family', 'Family', 16, null), ('community', 'Community', 17, 'customers.view_sensitive'),
  ('personal', 'Gender and dates', 18, null), ('buyer', 'Buyer or client type', 19, null), ('preferences', 'Preferences and gifts', 20, null), ('call', 'Call or visit', 21, null),
  ('staff', 'Staff', 22, null), ('store', 'Store or branch', 23, null), ('order_details', 'Order and repair details', 24, null), ('other', 'Other details', 25, null),
  -- Rows the gradual reindex has not reached yet.
  ('sheet', 'Sheet rows, not sorted yet', 26, null);

-- The place of a column or field nobody has placed: by its heading and what it is about.
create function customer.search_place_default(p_source text, p_header text, p_topics text[], p_technical boolean) returns text
language plpgsql immutable set search_path to '' as $$
declare h text := coalesce(customer.std_key(p_header), ''); t text[] := coalesce(p_topics, '{}');
begin
  return case
    -- A technical column gives only a phone number.
    when coalesce(p_technical, false) then 'phone'
    -- In the referral sheets the client of the row is the person referred.
    when p_source ~ 'referral|references_calling' and h ~ '^(referral name|name of the reference)$' then 'name'
    when p_source ~ 'referral|references_calling' and h ~ '^location of' then 'city'
    when p_source ~ 'walkin_family' and h = 'family' then 'name'
    when h ~ '(community|caste|religion)' then 'community'
    when h ~ '^occupation' or 'occupation' = any (t) then 'occupation'
    when h ~ '(^| )(email|e mail)( |$)' then 'email'
    when h ~ '(marriage status|marital)' then 'personal'
    when h ~ '(spouse|companion|relation|^family)' then 'family'
    when h ~ '^reference [0-9]+ ' then 'references_given'
    when h ~ '^(reference (name|phone|given by)|refered by|referred by|referrer)' then 'referred_by'
    when h ~ '^referral (location)' then 'references_given'
    when h ~ '(phone|mobile|whatsapp number|contact number|alternate number|^number( [0-9])?$|number of the reference|referral number|country code)' and h !~ '(type|wrong number)' then 'phone'
    when 'name' = any (t) then 'name'
    when h ~ '^pin ?code' then 'pincode'
    when h ~ '^(state|country)( |$)' then 'region'
    when h ~ '^(city|locality|area|location|district|town|village)( |$)' then 'city'
    when 'place' = any (t) then 'address'
    when h ~ '^which exhi' then 'exhibition_called'
    when t = '{event}' then 'exhibition'
    when 'source' = any (t) then 'source'
    when 'remark' = any (t) then 'remark'
    when 'product' = any (t) then 'product'
    when h ~ '(^| )(crm|sales? ?person|saleperson|sals man|assigned|assinged|attended|caller name|doer|pc|who called|person filling|filled by|noted by|karigar|staff)( |$)' then 'staff'
    when h ~ '(^| )(store|branch)( |$)' then 'store'
    when h ~ '(buyer|type of client|client type|client category|old or new customer|^group( name)?$|software group|client potential|^potential$|buying|^(customer )?tag$)' then 'buyer'
    when h ~ '(beverage|sugar|snack|gift|marketing|communication|preferred way|google review|testimonial|instagram follow|feedback form|thank you note|referrals|ad list)' then 'preferences'
    when h ~ '(gender|(^| )dob( |$)|birth|anniversary|wedding)' then 'personal'
    when h ~ '(process name|call type|call tag|call status|non contact|wrong number|do not contact|follow ?up|day of visit|interested|script status|status( [0-9])?$|work stage|^fms$|contact type|priority)' then 'call'
    when h ~ '(order|repair|product|design|piece|weight|particulars|tag no|tag number|cad cam|huid|pricing|budget|gold rate)' then 'order_details'
    else 'other' end;
end $$;

alter table customer.source_columns add column place text references customer.search_places(key);
alter table customer.field_catalog add column place text references customer.search_places(key);
comment on column customer.source_columns.place is '0652: what this column is, for "Found in". A change needs its clients indexed again.';
comment on column customer.field_catalog.place is '0652: what this field is, for "Found in".';
update customer.source_columns set place = customer.search_place_default(source, header, topics, technical);
update customer.field_catalog set place = case key when 'email' then 'email' else customer.search_place_default('', replace(key, '_', ' '), topics, false) end;
-- Fields whose own name says less than their meaning.
update customer.field_catalog set place = 'source' where key in ('first_source', 'acquisition_source', 'imported_from', 'record_origin', 'lead_source', 'first_interaction_source');
update customer.field_catalog set place = 'exhibition' where key in ('exhibition_name', 'exhibitions_attended');
update customer.field_catalog set place = 'buyer' where key in ('buyer_marks', 'buyer_status', 'client_category', 'potential');
update customer.field_catalog set place = 'preferences' where key in ('communication_preference', 'marketing_message');
update customer.field_catalog set place = 'product' where key = 'client_bought_any_product';

create or replace function customer.source_column_topic() returns trigger language plpgsql set search_path to '' as $$
declare d record;
begin
  select * into d from customer.search_column_defaults(new.header);
  new.topics := coalesce(new.topics, d.topics);
  new.technical := coalesce(new.technical, false) or d.technical;
  new.place := coalesce(new.place, customer.search_place_default(new.source, new.header, new.topics, new.technical));
  return new;
end $$;
create function customer.field_catalog_place() returns trigger language plpgsql set search_path to '' as $$
begin
  new.place := coalesce(new.place, customer.search_place_default('', replace(new.key, '_', ' '), new.topics, false));
  return new;
end $$;
create trigger field_catalog_place before insert on customer.field_catalog for each row execute function customer.field_catalog_place();

-- The place of a fact that is not a sheet row, by its field.
create view customer.search_field_places as
  select key, place from customer.field_catalog where place is not null
  union all select * from (values ('name', 'name'), ('interaction', 'call'), ('notes', 'remark')) v(key, place) where not exists (select 1 from customer.field_catalog f where f.key = v.key);
revoke all on customer.search_field_places from public, anon, authenticated;
-- A sheet row not read again yet: its columns about one thing are one place when that sheet has only one such place.
create view customer.search_sheet_groups as
  select c.source, coalesce(c.topics, '{}') as topics, min(c.place) as place from customer.source_columns c where not c.technical and c.topics is not null group by c.source, coalesce(c.topics, '{}') having count(distinct c.place) = 1;
revoke all on customer.search_sheet_groups from public, anon, authenticated;

create table customer.search_place_sets (
  id integer primary key generated always as identity,
  places text[] not null unique check (cardinality(places) between 1 and 4)
);
alter table customer.search_place_sets enable row level security;
revoke all on customer.search_place_sets from public, anon, authenticated;
comment on table customer.search_place_sets is '0652: the places of a fact, in the order of its words'' weights A, B, C, D.';
create function customer.search_place_set(p_places text[]) returns integer language plpgsql volatile security definer set search_path to '' as $$
declare v integer;
begin
  select id into v from customer.search_place_sets where places = p_places;
  if v is null then
    insert into customer.search_place_sets (places) values (p_places) on conflict (places) do nothing returning id into v;
    if v is null then select id into v from customer.search_place_sets where places = p_places; end if;
  end if;
  return v;
end $$;
insert into customer.search_place_sets (places) values (array['call', 'staff', 'store']);

alter table customer.search_facts_all add column place_set integer;
comment on column customer.search_facts_all.place_set is '0652: customer.search_place_sets. Null: one place, by the field (or a sheet row not read again yet).';

-- ---------------------------------------------------------------- building the index
-- Cells of up to four places as one list of words: a place's words carry its weight, and no phrase runs over two cells.
create function customer.search_slot_vector(p_cells text[], p_slots integer[]) returns tsvector language sql immutable parallel safe set search_path to '' as $$
  select ts_delete(setweight(to_tsvector('simple'::regconfig, coalesce(customer.search_text(string_agg(c, ' zzgapzz ' order by n) filter (where s = 1) || ' zzgapzz'), '')), 'A')
                || setweight(to_tsvector('simple'::regconfig, coalesce(customer.search_text(string_agg(c, ' zzgapzz ' order by n) filter (where s = 2) || ' zzgapzz'), '')), 'B')
                || setweight(to_tsvector('simple'::regconfig, coalesce(customer.search_text(string_agg(c, ' zzgapzz ' order by n) filter (where s = 3) || ' zzgapzz'), '')), 'C')
                || setweight(to_tsvector('simple'::regconfig, coalesce(customer.search_text(string_agg(c, ' zzgapzz ' order by n) filter (where s = 4) || ' zzgapzz'), '')), 'D'), 'zzgapzz')
    from unnest(p_cells, p_slots) with ordinality x(c, s, n) where nullif(btrim(c), '') is not null;
$$;

drop function customer.search_sheet_cells(text, jsonb);
create function customer.search_sheet_cells(p_source text, p_payload jsonb) returns table(header text, cell text, topics text[], place text) language sql stable set search_path to '' as $$
  select e.key, x.cell, case when x.phone_only then null else c.topics end,
         case when x.phone_only then 'phone' else coalesce(c.place, customer.search_place_default(p_source, e.key, c.topics, false)) end
    from jsonb_each_text(coalesce(p_payload, '{}'::jsonb)) e
    left join customer.source_columns c on c.source = p_source and c.header = e.key
    cross join lateral (select coalesce(c.technical, (customer.search_column_defaults(e.key)).technical) as tech, customer.normalize_phone(e.value) as phone) t
    cross join lateral (select t.tech as phone_only,
      case when t.tech then case when btrim(e.value) ~ '^[+0-9 ()-]+$' then t.phone end
           else left(btrim(e.value), 4000) || coalesce(' ' || t.phone, '') end as cell) x
   where nullif(btrim(e.value), '') is not null and x.cell is not null and btrim(e.value) !~* '^https?://';
$$;

create function pg_temp.edit(p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v text; w text;
begin
  v := pg_get_functiondef(p_name::regproc); w := replace(v, p_from, p_to);
  if w = v then raise exception '0652: % has changed; review the patch (%)', p_name, left(p_from, 80); end if;
  execute w;
end $$;

-- One fact per sheet row, topic and up to four places (measured on production: 12% more facts than one per topic).
select pg_temp.edit('customer.search_build', 'source_row, value, words, observed_at, topics)', 'source_row, value, words, observed_at, topics, place_set)');
select pg_temp.edit('customer.search_build', 't.words, r.received_at, t.topics', 't.words, r.received_at, t.topics, customer.search_place_set(t.places)');
select pg_temp.edit('customer.search_build', $a$    cross join lateral (select s.topics, customer.search_parts_vector(array_agg(s.cell order by s.header)) as words
                          from customer.search_sheet_cells(r.source, r.payload) s
                          where gone.keys is null or not (coalesce('v' || customer.std_key(s.cell) = any (gone.keys), false) or coalesce('n' || customer.name_key(s.cell) = any (gone.keys), false)) group by s.topics) t$a$,
$b$    cross join lateral (select z.topics, array_agg(distinct z.place order by z.place) as places, customer.search_slot_vector(array_agg(z.cell order by z.header), array_agg(((z.rk - 1) % 4 + 1)::integer order by z.header)) as words
                          from (select s.*, dense_rank() over (partition by s.topics order by s.place) as rk from customer.search_sheet_cells(r.source, r.payload) s
                          where gone.keys is null or not (coalesce('v' || customer.std_key(s.cell) = any (gone.keys), false) or coalesce('n' || customer.name_key(s.cell) = any (gone.keys), false))) z group by z.topics, (z.rk - 1) / 4) t$b$);
-- Calls and visits: the staff and the store are places of their own.
select pg_temp.edit('customer.search_build', 'interaction_id, source_row, value, words, observed_at)', 'interaction_id, source_row, value, words, observed_at, place_set)');
select pg_temp.edit('customer.search_build', $a$case when x.k = 'interaction' then customer.search_parts_vector(string_to_array(left(x.v, 4000), ' | ')) else customer.search_vector(left(x.v, 4000)) end, i.occurred_at$a$,
$b$case when x.k = 'interaction' then customer.search_slot_vector(array[i.channel, i.purpose, i.outcome, i.non_contact_reason, nullif(i.process_name, 'DEFAULT PROCESS'), i.call_tag, i.staff_name, i.attended_by_name, i.store_name], array[1, 1, 1, 1, 1, 1, 2, 2, 3])
              else customer.search_vector(left(x.v, 4000)) end, i.occurred_at, case when x.k = 'interaction' then customer.search_place_set(array['call', 'staff', 'store']) end$b$);

-- ---------------------------------------------------------------- what is switched off
-- A term keeps its own switched-off places: "off": [{"place": "name"}, {"place": "email", "source": "Runo calling"},
-- {"place": "exhibition_called", "source": "Runo calling", "text": "expo mumbai 2025"}]. The source is the sheet's label;
-- what is on the profile now has none and is called "On the profile".
create function customer.search_profile_label() returns text language sql immutable set search_path to '' as $$ select 'On the profile'::text $$;
create function customer.search_term_off(p_term jsonb) returns table(place text, source text, written text) language plpgsql stable set search_path to '' as $$
begin
  if jsonb_typeof(p_term -> 'off') is distinct from 'array' then return; end if;
  if jsonb_array_length(p_term -> 'off') > 400 then raise exception 'Too many places are switched off' using errcode = '22023'; end if;
  return query select distinct o ->> 'place', nullif(o ->> 'source', ''), customer.search_text(o ->> 'text') from jsonb_array_elements(p_term -> 'off') o where nullif(o ->> 'place', '') is not null;
end $$;
-- The places this person may not know about.
create function customer.search_hidden_places() returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(p.key), '{}') from customer.search_places p where p.restricted is not null and not public.has_permission(p.restricted); $$;

create function customer.search_weighted(p_query text, p_weight text) returns text language sql immutable set search_path to '' as $$
  select replace(replace(regexp_replace(p_query, '(''[^'']*'')(:\*)?', '\1:#\2#', 'g'), ':#:*#', ':*' || p_weight), ':##', ':' || p_weight); $$;
-- Any of a query's words, whatever joins them.
create function customer.search_any_word(p_query text) returns text language sql immutable set search_path to '' as $$ select regexp_replace(p_query, ' (&|<->|<[0-9]+>) ', ' | ', 'g'); $$;

-- What is written, one text per cell or value that holds the query, as search text. A sheet cell is put together again
-- from its words and their positions, so no row is read.
create function customer.search_written(p_words tsvector, p_value text, p_weight text, p_query tsquery) returns text[] language sql immutable cost 2000 set search_path to '' as $$
  select coalesce(array_agg(distinct t) filter (where p_query is null or to_tsvector('simple'::regconfig, t) @@ p_query), '{}') from (
    select customer.search_text(part) as t from unnest(string_to_array(nullif(p_value, ''), ' | ')) part
    union all
    select string_agg(lexeme, ' ' order by pos) from (
      select u.lexeme, z.pos, z.pos - row_number() over (order by z.pos) as cell from unnest(p_words) u cross join lateral unnest(u.positions, u.weights) z(pos, wt)
       where coalesce(p_value, '') = '' and (p_weight is null or z.wt = p_weight)) w group by cell) x where t is not null; $$;

-- The condition "this place is on" for one place of a fact, as SQL. p_place: SQL giving the place; p_weight: its weight.
create function customer.search_on_sql(p_term jsonb, p_hidden text[], p_place text, p_weight text, p_query text) returns text language plpgsql stable set search_path to '' as $$
declare v text := 'true'; r record; v_src constant text := format('(case when f.sources = ''{}'' then array[%L] else f.sources end)', '#profile'); v_only jsonb := p_term -> 'only'; v_sources text[];
begin
  if cardinality(p_hidden) > 0 then v := v || format(' and %s <> all (%L::text[])', p_place, p_hidden); end if;
  if v_only is not null then
    v := v || format(' and %s = %L', p_place, v_only ->> 'place');
    if v_only ->> 'source' is not null then
      v_sources := array(select s.source from customer.sources s where s.label = v_only ->> 'source') || case when v_only ->> 'source' = customer.search_profile_label() then array['#profile'] else '{}'::text[] end;
      v := v || format(' and %s && %L::text[]', v_src, v_sources);
    end if;
    return v;
  end if;
  select array_agg(o.place) as places into r from customer.search_term_off(p_term) o where o.source is null and o.written is null;
  if r.places is not null then v := v || format(' and %s <> all (%L::text[])', p_place, r.places); end if;
  -- A value recorded by several sheets is off only when all of them are.
  for r in select o.place, array_agg(distinct x.source) as sources, array_agg(distinct o.written) filter (where o.written is not null) as texts
             from customer.search_term_off(p_term) o
             cross join lateral (select s.source from customer.sources s where o.source is null or s.label = o.source union all select '#profile' where o.source is null or o.source = customer.search_profile_label()) x
            where o.source is not null or o.written is not null group by o.place, (o.written is not null), case when o.written is not null then o.source end loop
    v := v || format(' and not (%s = %L and %s <@ %L::text[]%s)', p_place, r.place, v_src, r.sources,
      case when r.texts is null then '' else format(' and customer.search_written(f.words, f.value, %s, %s) <@ %L::text[]', p_weight, p_query, r.texts) end);
  end loop;
  return v;
end $$;

-- ---------------------------------------------------------------- the matches
-- The same statement for every reader: 'facts' (one row a fact), 'totals' (best strength per client and kind of fact) and
-- 'places' (every fact with its places, the switched-off ones too, for the panel).
create function customer.search_hits_sql(p_terms jsonb, p_scopes text[], p_some boolean, p_else boolean, p_mode text) returns setof text
language plpgsql stable security definer set search_path to '' as $$
declare
  p record; v_term jsonb; v_where text; v_rank text; v_from text; v_single text; v_multi text; v_split boolean; v_place text; v_match text[]; v_any text[]; v_on text; k integer; w text; v_query text;
  v_sens boolean := public.has_permission('customers.view_sensitive'); v_book text := customer.current_book(); v_own text := customer.search_own_name(); v_keys text[]; v_remarks text[];
  v_hidden text[] := customer.search_hidden_places(); v_placed boolean; v_ready boolean; v_written boolean;
begin
  if not customer.search_has_terms(p_terms) then return; end if;
  v_remarks := array(select c.key from customer.field_catalog c where 'remark' = any (c.topics));
  v_ready := (select s.backfill_done_at is not null from customer.search_state s);
  for p in select * from customer.search_plan(p_terms, p_else) loop
    v_term := p_terms -> (p.term - 1);
    v_keys := array(select c.key from customer.field_catalog c where p.topic = any (c.topics)) || case when p.topic = 'event' then array['interaction'] else '{}'::text[] end;
    v_from := 'customer.search_facts_all f';
    v_where := format('f.book = %L', v_book);
    if p_some then v_where := v_where || ' and f.client_id = any ($1)'; end if;
    if p_scopes is not null then v_where := v_where || format(' and f.scope = any (%L::text[])', p_scopes); end if;
    if not v_sens then v_where := v_where || ' and f.restricted is null'; end if;
    if p.how = 'pin' then
      -- Hundreds of PIN codes: looked up one by one, which the index does far faster than one long "or".
      v_where := v_where || format(' and f.words @@ any (%L::tsquery[])', array(select quote_literal(x)::tsquery from unnest(p.words) x));
    elsif p.q is not null then v_where := v_where || format(' and f.words @@ %L::tsquery', p.q); end if;
    if cardinality(p.codes) > 0 then v_where := v_where || format(' and f.ref_codes <> ''{}'' and f.ref_codes && %L::text[]', p.codes); end if;
    if p.written_only then v_where := v_where || ' and f.origin_kind is null'; end if;
    v_where := v_where || case
      when p.area = 'all' then ''
      when p.area = 'name' then ' and f.field_key = ''name'''
      when p.area = 'remark' then format(' and (f.field_key = any (%L::text[]) or ''remark'' = any (f.topics))', v_remarks)
      when p.area = 'else' then format(' and f.field_key <> ''name'' and f.field_key <> all (%L::text[]) and not coalesce(%L = any (f.topics), false)', v_keys, p.topic)
      when p.topic is not null then format(' and f.field_key <> ''name'' and (f.field_key = any (%L::text[]) or %L = any (f.topics))', v_keys, p.topic)
      else ' and f.field_key is distinct from ''name''' end;
    v_rank := format('greatest(%s, case f.origin_kind when ''spelling'' then 3 when ''other_name'' then 4 when ''worked_out'' then 6 else 1 end)', p.strength);
    if p.roles is not null then
      v_from := v_from || format(' cross join lateral customer.search_name_role(f.value, %L::text[], %L) role', p.roles, v_own);
      v_where := v_where || ' and role is not null';
      v_rank := format('case when role = ''possible'' then 7 else %s end', v_rank);
    elsif p.topic = 'occupation' and v_own is not null and p.area <> 'else' then
      v_where := v_where || format(' and (f.value = '''' or customer.search_text(f.value) !~ %L or regexp_replace(customer.search_text(f.value), %L, '''', ''g'') ~ ''[a-z]'')', v_own, v_own);
    end if;

    -- 0652: which places of the fact hold the match, and whether one of them is on.
    v_split := p.how <> 'pin' and p.q is not null and p.q::text ~ '(&|<)';
    v_written := exists (select 1 from customer.search_term_off(v_term) o where o.written is not null);
    v_placed := p_mode = 'places' or cardinality(v_hidden) > 0 or v_term ? 'only' or exists (select 1 from customer.search_term_off(v_term));
    if v_placed or v_split then
      v_from := v_from || ' left join customer.search_place_sets ps on ps.id = f.place_set';
      v_match := '{}'; v_any := '{}';
      foreach w in array array['A', 'B', 'C', 'D'] loop
        v_match := v_match || case when p.how = 'pin' then format('f.words @@ any (%L::tsquery[])', array(select customer.search_weighted(quote_literal(x), w)::tsquery from unnest(p.words) x))
                                   when p.q is null then 'true' else format('f.words @@ %L::tsquery', customer.search_weighted(p.q::text, w)) end;
        v_any := v_any || case when v_split then format('f.words @@ %L::tsquery', customer.search_weighted(customer.search_any_word(p.q::text), w)) else 'false' end;
      end loop;
    end if;
    -- Several words in columns about different things are no match.
    if v_split then v_where := v_where || format(' and (f.place_set is null or f.topics is not null or f.scope <> ''sheet'' or %s)', array_to_string(v_match, ' or ')); end if;
    if v_placed then
      v_from := v_from || ' left join customer.search_field_places fp on fp.key = f.field_key';
      v_place := 'coalesce(fp.place, case when f.scope = ''sheet'' then ''sheet'' else ''other'' end)';
      if not v_ready then
        v_from := v_from || ' left join customer.search_sheet_groups sg on f.scope = ''sheet'' and f.place_set is null and sg.source = f.sources[1] and sg.topics = f.topics';
        v_place := 'coalesce(sg.place, ' || v_place || ')';
      end if;
      v_query := case when p.how = 'pin' then format('%L::tsquery', customer.search_any(p.words)) when p.q is null then 'null::tsquery' else format('%L::tsquery', p.q) end;
      -- For the panel the person's own switches are reported, not applied; what they may not see is left out all the same.
      v_on := case when p_mode = 'places' then '{}' else v_term::text end;
      v_single := customer.search_on_sql(v_on::jsonb, v_hidden, v_place, 'null::text', v_query);
      v_multi := '';
      for k in 1..4 loop
        v_multi := v_multi || case when k > 1 then ' or ' else '' end || format('(ps.places[%s] is not null and %s and %s)', k, v_match[k], customer.search_on_sql(v_on::jsonb, v_hidden, format('ps.places[%s]', k), quote_literal(chr(64 + k)), v_query));
      end loop;
      if v_split then
        -- Words spread over several places: every one of them has to be on.
        v_multi := v_multi || format(' or (not (%s)', array_to_string(v_match, ' or '));
        for k in 1..4 loop v_multi := v_multi || format(' and (ps.places[%s] is null or not %s or %s)', k, v_any[k], customer.search_on_sql(v_on::jsonb, v_hidden, format('ps.places[%s]', k), quote_literal(chr(64 + k)), 'null::tsquery')); end loop;
        v_multi := v_multi || ')';
      end if;
      if v_single <> 'true' or p_mode <> 'places' then v_where := v_where || format(' and case when f.place_set is null then %s else (%s) end', v_single, v_multi); end if;
    end if;

    if p_mode = 'places' then
      return next format('select f.client_id as c, (%s)::smallint as s, %s::smallint as t, f.place_set as ps, %s as pl, %s as m, %s as a, %s as x, f.sources as src from %s where %s', v_rank, p.term,
        format('case when f.place_set is null then %s end', v_place),
        format('case when f.place_set is null then 0 when ps.places[2] is null then 1 else %s end', (select string_agg(format('case when %s%s then %s else 0 end', case when i > 2 then format('ps.places[%s] is not null and ', i) else '' end, v_match[i], (1 << (i - 1))), ' + ') from generate_series(1, 4) i)),
        case when v_split then format('case when f.place_set is null then 0 else %s end', (select string_agg(format('case when %s then %s else 0 end', v_any[i], (1 << (i - 1))), ' + ') from generate_series(1, 4) i)) else '0' end,
        -- Places whose every text is switched off, as bits.
        case when v_written then (select string_agg(format('case when %s then 0 else %s end', customer.search_on_sql(jsonb_build_object('off', (select jsonb_agg(o) from jsonb_array_elements(v_term -> 'off') o where o ->> 'text' is not null)), '{}',
            case when i = 0 then v_place else format('coalesce(ps.places[%s], '''')', i) end, case when i = 0 then 'null::text' else quote_literal(chr(64 + i)) end, v_query), case when i = 0 then 1 else (1 << (i - 1)) end), ' | ')
            from generate_series(0, 4) i) else '0' end, v_from, v_where);
    elsif p_mode = 'totals' then
      return next format('select f.client_id, null::bigint, f.scope, min(%s)::smallint, %L::text, %s, null::text[] from %s where %s group by f.client_id, f.scope', v_rank, p.how, p.plan_no, v_from, v_where);
    else
      return next format('select f.client_id, f.id, f.scope, (%s)::smallint, %L::text, %s, %s from %s where %s', v_rank, p.how, p.plan_no,
        case when not p_some then 'null::text[]'
             else format('array(select w from unnest(tsvector_to_array(f.words)) w where %s)',
               case when p.prefix is not null then format('w like any (%L::text[])', array(select x || '%' from regexp_split_to_table(p.prefix, ' ') x))
                    else format('w = any (%L::text[])', array(select distinct x from unnest(p.words) y cross join lateral regexp_split_to_table(y, ' ') x)) end) end, v_from, v_where);
    end if;
  end loop;
end $$;

create or replace function customer.search_data_hits(p_terms jsonb, p_scopes text[] default null, p_client_ids uuid[] default null, p_else boolean default false, p_totals boolean default false)
returns table(client_id uuid, fact_id bigint, scope text, strength smallint, how text, plan_no integer, words text[])
language plpgsql stable security definer rows 50000 set search_path to '' as $$
declare v_sql text;
begin
  for v_sql in select customer.search_hits_sql(p_terms, p_scopes, p_client_ids is not null, p_else, case when p_totals then 'totals' else 'facts' end) loop
    if p_client_ids is null then return query execute v_sql; else return query execute v_sql using p_client_ids; end if;
  end loop;
end $$;

-- The same rule for one cell of a row, so the proof never quotes a place that is off.
create function customer.search_place_is_on(p_term jsonb, p_hidden text[], p_place text, p_source text, p_text text) returns boolean language sql stable set search_path to '' as $$
  select p_place <> all (p_hidden)
     and case when p_term ? 'only' then p_place = p_term -> 'only' ->> 'place' and (p_term -> 'only' ->> 'source' is null or p_term -> 'only' ->> 'source' = coalesce((select s.label from customer.sources s where s.source = p_source), p_source))
              else not exists (select 1 from customer.search_term_off(p_term) o where o.place = p_place
                                 and (o.source is null or o.source = coalesce((select s.label from customer.sources s where s.source = p_source), p_source))
                                 and (o.written is null or o.written = customer.search_text(p_text))) end; $$;
select pg_temp.edit('customer.search_data_proof', 'select x.*, pl.label, pl.codes, pl.q as tsq, pl.prefix from ordered x', 'select x.*, pl.label, pl.codes, pl.q as tsq, pl.prefix, pl.term from ordered x');
select pg_temp.edit('customer.search_data_proof', 'select s.header, s.cell, true into w', 'select s.header, s.cell, s.place, true into w');
select pg_temp.edit('customer.search_data_proof', 'where lx = any (v_words))
       order by (r.tsq', 'where lx = any (v_words))
         and customer.search_place_is_on(p_terms -> (r.term - 1), v_hidden, s.place, ir.source, s.cell)
       order by (r.tsq');
select pg_temp.edit('customer.search_data_proof', 'v_lines jsonb; v_client uuid;', 'v_hidden text[] := customer.search_hidden_places(); v_lines jsonb; v_client uuid;');

-- ---------------------------------------------------------------- the panel
-- Every place the search matched, over the clients the other filters leave: how many are there, and how many would leave
-- the list if it were switched off. Worked out from the same statement as the list (search_hits_sql), in one read.
create function public.customer_search_places__unmasked(p_request jsonb) returns jsonb
language plpgsql stable security definer set search_path to '' set work_mem to '32MB' as $$
declare r jsonb := coalesce(p_request, '{}'); v_terms jsonb := r -> 'data'; v_hits text; v_keys text[] := customer.search_strengths(r -> 'search_strengths'); v_out jsonb; v_left integer;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if not customer.search_has_terms(v_terms) then return jsonb_build_object('total', 0, 'lines', '[]'::jsonb); end if;
  select string_agg(x, ' union all ') into v_hits from customer.search_hits_sql(v_terms, customer.search_scopes(r -> 'search_scopes'), false, false, 'places') x;
  if v_hits is null then return jsonb_build_object('total', 0, 'lines', '[]'::jsonb); end if;
  execute format($q$
    with u as materialized (select h.*, hash_record_extended(row(h.s, h.t, h.ps, h.pl, h.m, h.a, h.x, h.src), 0) as k from (%1$s) h),
    -- The different ways a fact can match: a few hundred at most, however many facts there are.
    ways as materialized (select k, s, t, ps, pl, m, a, x, src from u group by k, s, t, ps, pl, m, a, x, src limit 20000),
    named as materialized (
      select w.k, w.s, w.t, (w.ps is not null and w.m = 0) as every,
             case when src = '{}' then array[%4$L] else array(select distinct coalesce(s.label, z) from unnest(w.src) z left join customer.sources s on s.source = z) end as labels,
             case when w.ps is null then array[w.pl] else array(select ps.places[i] from customer.search_place_sets ps, generate_series(1, 4) i
                                                                  where ps.id = w.ps and ps.places[i] <> all (%3$L::text[]) and (case when w.m = 0 then w.a else w.m end & (1 << (i - 1))) <> 0) end as places,
             case when w.ps is null then array_remove(array[case when w.x <> 0 then w.pl end], null) else array(select ps.places[i] from customer.search_place_sets ps, generate_series(1, 4) i where ps.id = w.ps and ps.places[i] is not null and (w.x & (1 << (i - 1))) <> 0) end as unwritten
        from ways w),
    off as materialized (select x.i::smallint as t, o.place, o.source from jsonb_array_elements(%2$L::jsonb) with ordinality x(e, i) cross join lateral customer.search_term_off(x.e) o where o.written is null),
    spots as materialized (
      select n.k, n.t, n.s, n.every, p.place, l.label,
             p.place <> all (n.unwritten) and not exists (select 1 from off o where o.t = n.t and o.place = p.place and (o.source is null or o.source = l.label)) as is_on
        from named n cross join lateral unnest(n.places) p(place) cross join lateral unnest(n.labels) l(label)),
    -- The same places in the same state and strength are one kind.
    kinds as materialized (select dense_rank() over (order by t, s, every, spots) as kind, k, t, s, every from (select k, t, case when %5$L::text[] is null then 1 else s end as s, every, string_agg(place || chr(1) || label || is_on, chr(2) order by place, label) as spots from spots group by k, t, s, every) z),
    kind_spots as materialized (select distinct x.kind, x.t, x.s, x.every, p.place, p.label, p.is_on from kinds x join spots p on p.k = x.k),
    kind_state as materialized (
      select kind, min(s) as s, bool_or(every) as every, case when bool_or(every) then (select bool_and(q.on_there) from (select bool_or(z.is_on) as on_there from kind_spots z where z.kind = x.kind group by z.place) q) else bool_or(is_on) end as is_on
        from kind_spots x group by kind),
    -- The lines: a place of a term, and a place and sheet of a term.
    named_lines as materialized (select row_number() over () as line, z.* from (select distinct t, place, null::text as label from kind_spots union all select distinct t, place, label from kind_spots) z),
    kind_lines as materialized (
      select z.kind, l.line, l.place, l.label, bool_or(z.is_on) as is_on from kind_spots z join named_lines l on l.t = z.t and l.place = z.place and (l.label is null or l.label = z.label) group by z.kind, l.line, l.place, l.label),
    -- A kind that is gone when this line is switched off.
    gone as materialized (
      select l.kind, l.line from kind_lines l join kind_state ks on ks.kind = l.kind and ks.is_on
       where l.is_on and case when ks.every then l.label is null or not exists (select 1 from kind_spots z where z.kind = l.kind and z.place = l.place and z.is_on and z.label <> l.label)
                              else not exists (select 1 from kind_spots z where z.kind = l.kind and z.is_on and (z.place <> l.place or (l.label is not null and z.label <> l.label))) end),
    base as materialized (select c.id from %6$s),
    -- Clients with the same matches are counted together, so what follows is about a few thousand groups at most.
    people as materialized (select y.ks, count(*) as n from (select u.c, array_agg(distinct u.k) as ks from u group by u.c) y where y.c in (select base.id from base) group by y.ks),
    groups as materialized (select row_number() over () as g, p.ks, p.n from people p),
    member as materialized (select distinct g.g, g.n, s.kind, s.s, s.is_on from groups g cross join lateral unnest(g.ks) z(k) join kinds x on x.k = z.k join kind_state s on s.kind = x.kind),
    best as materialized (select g, n, min(s) filter (where is_on) as s from member group by g, n),
    shown as materialized (select g, n, s from best where s is not null and (%5$L::text[] is null or customer.search_strength_key(s::smallint) = any (%5$L::text[]))),
    -- Only a line that takes a group's strongest match away can make it leave.
    tries as materialized (select distinct s.g, s.n, x.line from shown s join member m on m.g = s.g and m.is_on and m.s = s.s join gone x on x.kind = m.kind),
    after as (select y.g, y.n, y.line, min(m.s) filter (where x.kind is null) as s
                from tries y join member m on m.g = y.g and m.is_on left join gone x on x.kind = m.kind and x.line = y.line group by y.g, y.n, y.line),
    leaves as (select line, sum(n) as n from after where s is null or (%5$L::text[] is not null and customer.search_strength_key(s::smallint) <> all (%5$L::text[])) group by line),
    state as (select line, bool_or(is_on) as is_on from kind_lines group by line),
    -- A line that is on counts the clients on screen; one that is off counts who has it there.
    counted as (select z.line, sum(z.n) as n from (
        select distinct m.g, m.n, l.line from member m join kind_lines l on l.kind = m.kind join state st on st.line = l.line left join shown sh on sh.g = m.g
         where not st.is_on or (l.is_on and sh.g is not null)) z group by z.line),
    lines as (select l.t, l.place, l.label, c.n, s.is_on, coalesce(v.n, 0) as only from counted c join named_lines l on l.line = c.line join state s on s.line = c.line left join leaves v on v.line = c.line)
    select jsonb_build_object('total', (select coalesce(sum(n), 0) from shown),
      'lines', coalesce((select jsonb_agg(jsonb_build_object('term', l.t - 1, 'place', l.place, 'label', p.label, 'clients', l.n, 'only', l.only, 'on', l.is_on,
          'sources', (select jsonb_agg(jsonb_build_object('source', z.label, 'clients', z.n, 'only', z.only, 'on', z.is_on) order by z.n desc, z.label) from lines z where z.t = l.t and z.place = l.place and z.label is not null))
          order by l.t, l.n desc, p.sort_order) from lines l join customer.search_places p on p.key = l.place where l.label is null), '[]'::jsonb))
  $q$, v_hits, v_terms, customer.search_hidden_places(), customer.search_profile_label(), v_keys, customer.matching_sql(r - 'data' - 'search_scopes' - 'search_strengths')) into v_out;
  select count(*) into v_left from customer.search_queue where priority >= 7;
  return v_out || case when v_left > 0 then jsonb_build_object('sorting', jsonb_build_object('left', v_left, 'total', (select backfill_total from customer.search_state))) else '{}'::jsonb end;
end $$;

-- One line opened: a few examples, and what is written there when there are only a few different texts.
create function public.customer_search_place__unmasked(p_request jsonb, p_term integer, p_place text, p_source text default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare r jsonb := coalesce(p_request, '{}'); v_term jsonb := r -> 'data' -> p_term; v_only jsonb; v_codes text[]; v_examples jsonb; v_texts jsonb; v_hits text; v_facts integer; v_label text; v_proof jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select p.label into v_label from customer.search_places p where p.key = p_place and p.key <> all (customer.search_hidden_places());
  if v_term is null or v_label is null then raise exception 'This place is no longer in the search' using errcode = '22023'; end if;
  v_only := jsonb_build_array((v_term - 'off' - 'left_out') || jsonb_build_object('only', jsonb_strip_nulls(jsonb_build_object('place', p_place, 'source', p_source))));
  v_hits := (select string_agg(x, ' union all ') from customer.search_hits_sql(v_only, customer.search_scopes(r -> 'search_scopes'), false, false, 'facts') x);
  if v_hits is null then raise exception 'This place is no longer in the search' using errcode = '22023'; end if;
  -- The latest contacted of the first few hundred: reading everyone of a wide search for four examples is not worth it.
  execute format('select array_agg(x.client_code) from (select c.client_code from %s and c.id in (select h.client_id from (%s) h limit 2000) order by c.last_contacted_at desc nulls last, c.id limit 12) x',
    customer.matching_sql(r - 'data' - 'search_scopes' - 'search_strengths'), v_hits) into v_codes;
  v_proof := customer.search_data_proof(v_only, v_codes, r -> 'search_scopes', 1);
  select coalesce(jsonb_agg(z.line order by z.n), '[]') into v_examples from (
    select e.line, row_number() over (order by e.i) as n from (
      select distinct on (l -> 'value') l as line, x.i from unnest(v_codes) with ordinality x(code, i) cross join lateral jsonb_array_elements(v_proof -> x.code -> 'lines') l
       where l ->> 'value' is not null order by l -> 'value', x.i) e) z where z.n <= 4;

  -- The different texts, when they are few and the line is one sheet's. Never numbers of people.
  if p_source is not null and p_place not in ('phone', 'sheet') then
    execute format('select count(*) from (select 1 from (%s) h limit 20001) x', v_hits) into v_facts;
    if v_facts <= 20000 then
      execute format($q$
        with h as (select distinct h.client_id, h.id, h.p from (%1$s) h(client_id, id, scope, strength, how, p, words)),
        w as materialized (select h.client_id, h.id, x.t from h join customer.search_facts_all f on f.id = h.id join customer.search_plan(%2$L::jsonb) pl on pl.plan_no = h.p left join customer.search_place_sets ps on ps.id = f.place_set
               cross join lateral unnest(customer.search_written(f.words, f.value, case when ps.id is null then null else chr(64 + array_position(ps.places, %3$L)) end, case when pl.how = 'pin' then customer.search_any(pl.words) else pl.q end)) x(t)
              where h.client_id in (select c.id from %4$s)),
        t as (select t, count(distinct client_id) as n, min(id) as id from w group by t)
        select case when (select count(*) from t) between 2 and 20 and not exists (select 1 from t where t ~ '[0-9]{7,}') then (select jsonb_agg(jsonb_build_object('text', t.t, 'clients', t.n, 'written', coalesce(
            (select s.cell from customer.search_facts_all f join customer.ingest_rows ir on ir.id = f.source_row cross join lateral customer.search_sheet_cells(ir.source, ir.payload) s
              where f.id = t.id and f.scope = 'sheet' and s.place = %3$L and customer.search_text(s.cell) = t.t limit 1),
            (select btrim(part) from customer.search_facts_all f cross join lateral unnest(string_to_array(f.value, ' | ')) part where f.id = t.id and customer.search_text(part) = t.t limit 1), t.t)) order by t.n desc, t.t) from t) end
      $q$, v_hits, v_only, p_place, customer.matching_sql(r - 'data' - 'search_scopes' - 'search_strengths')) into v_texts;
    end if;
  end if;
  return jsonb_build_object('term', p_term, 'place', p_place, 'label', v_label, 'source', p_source, 'examples', v_examples, 'texts', v_texts);
end $$;

create function public.customer_search_places(p_request jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_search_places');
    v_result := public.customer_search_places__unmasked($1);
  exception when insufficient_privilege or sqlstate '53400' then return customer.refuse('customer_search_places', sqlstate, sqlerrm); end;
  return customer.mask_out(v_result, customer.typed_phones(array(select x ->> 'q' from jsonb_array_elements(case when jsonb_typeof($1 -> 'data') = 'array' then $1 -> 'data' else '[]' end) x)));
end $$;
create function public.customer_search_place(p_request jsonb, p_term integer, p_place text, p_source text default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_search_place');
    v_result := public.customer_search_place__unmasked($1, $2, $3, $4);
  exception when insufficient_privilege or sqlstate '53400' then return customer.refuse('customer_search_place', sqlstate, sqlerrm); end;
  return customer.mask_out(v_result, customer.typed_phones(array(select x ->> 'q' from jsonb_array_elements(case when jsonb_typeof($1 -> 'data') = 'array' then $1 -> 'data' else '[]' end) x)));
end $$;
select pg_temp.edit('customer.access_kind', '''customer_search_data_why'', ''customer_search_rejected_words''', '''customer_search_data_why'', ''customer_search_places'', ''customer_search_place'', ''customer_search_rejected_words''');

revoke all on function customer.search_place_default(text, text, text[], boolean), customer.field_catalog_place(), customer.search_place_set(text[]), customer.search_slot_vector(text[], integer[]), customer.search_sheet_cells(text, jsonb),
  customer.search_profile_label(), customer.search_term_off(jsonb), customer.search_hidden_places(), customer.search_weighted(text, text), customer.search_any_word(text), customer.search_written(tsvector, text, text, tsquery),
  customer.search_on_sql(jsonb, text[], text, text, text), customer.search_hits_sql(jsonb, text[], boolean, boolean, text), customer.search_place_is_on(jsonb, text[], text, text, text),
  public.customer_search_places__unmasked(jsonb), public.customer_search_place__unmasked(jsonb, integer, text, text) from public, anon, authenticated;
revoke all on function public.customer_search_places(jsonb), public.customer_search_place(jsonb, integer, text, text) from public, anon;
grant execute on function public.customer_search_places(jsonb), public.customer_search_place(jsonb, integer, text, text) to authenticated;

-- ---------------------------------------------------------------- reading the clients again
-- Through the present queue, after everything else; `reindex_paused = true` stops it, `false` goes on.
insert into customer.search_queue (client_id, priority)
select c.id, 9 from customer.clients_all c where c.archived_at is null and c.merged_into_client_id is null and not exists (select 1 from customer.search_queue q where q.client_id = c.id);
update customer.search_state set backfill_total = (select count(*) from customer.search_queue where priority >= 7), backfill_started_at = now(), backfill_done_at = case when exists (select 1 from customer.search_queue where priority >= 7) then null else now() end;
