-- 0541: customer master database - universal search, release 1 (owner approval 2026-12-12).
--
-- The search box and the Customer table's search used to read only codes, phone
-- numbers and names that start with the typed words. This adds an evidence index:
-- one row per searchable fact of a customer, with where it came from:
--   current   a field's value on the profile now (every searchable field of the field catalog)
--   earlier   any other value ever recorded for a field, by any sheet or form
--   event     a call, visit, exhibition or other interaction (outcome, store or event, source)
--   remark    words written about the customer (call notes, reasons, feedback)
--   sheet     an original sheet row, any column no field reads (names, numbers, dates left out)
-- Nothing here changes a customer: the index is built from the existing data and kept
-- in step by a queue that every change fills (triggers) and a minute job empties.
--
-- A search finds every customer with a matching fact, at three levels:
--   confirmed  the typed words, or a cleaned value (with its spellings) the words name
--   related    a value under it (an area of a town) or one of its PIN codes
--   possible   a close spelling found by similarity (offered, never included unless asked)
-- Counts are exact (no top-K); scope and level can be chosen; restricted fields need
-- their permission. The index carries the customer store (main | v2, 0535); searches
-- read the current store only.

-- 1. Text keys ------------------------------------------------------------------
-- The clean-up key, with letters and digits split ("ULHASNAGAR3" is "ulhasnagar 3").
create function customer.search_text(p text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select nullif(btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(customer.std_key(p), ''),
           '([a-z])([0-9])', '\1 \2', 'g'), '([0-9])([a-z])', '\1 \2', 'g'), '\s+', ' ', 'g')), '');
$$;

-- The words a search looks for: single letters are dropped, unless every word is one ("C.A." is "ca").
create function customer.search_query_text(p text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  with w as (select x, n from regexp_split_to_table(coalesce(customer.search_text(p), ''), ' ') with ordinality t(x, n) where x <> '')
  select case when not exists (select 1 from w where x !~ '^[a-z]$') then nullif(string_agg(x, '' order by n), '')
              else string_agg(x, ' ' order by n) filter (where x !~ '^[a-z]$') end
    from w;
$$;

create function customer.search_vector(p text) returns tsvector
language sql immutable parallel safe set search_path = ''
as $$ select to_tsvector('simple'::regconfig, coalesce(customer.search_text(p), '')); $$;

-- 2. Which fields are searched ----------------------------------------------------
alter table customer.field_catalog add column search_kind text not null default 'field'
  check (search_kind in ('field', 'remark', 'off'));
comment on column customer.field_catalog.search_kind is
  'Universal search (0541): field = searched as a value, remark = searched as words written about the customer, off = not searched (identity, technical or computed).';
update customer.field_catalog set search_kind = 'off'
 where data_type not in ('text', 'list')
    or key in ('phone', 'other_phones', 'client_code', 'household_code', 'name', 'other_names', 'verified_phones', 'wrong_phones',
               'data_problems', 'franchise', 'segment', 'lifecycle_stage', 'verification');
update customer.field_catalog set search_kind = 'remark'
 where key in ('do_not_contact_reason', 'wrong_number_reason', 'wrong_number_remark', 'not_bought_reasons', 'feedback', 'testimonial');

-- 3. The index --------------------------------------------------------------------
create table customer.search_facts_all (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  book text not null default 'main' check (book in ('main', 'v2')),
  client_id uuid not null,
  scope text not null check (scope in ('current', 'earlier', 'event', 'remark', 'sheet')),
  field_key text,
  sources text[] not null default '{}',
  interaction_id uuid,
  source_row uuid,
  ref_codes text[] not null default '{}',
  value text not null,
  words tsvector not null,
  observed_at timestamptz,
  restricted text
);
create index search_facts_words_idx on customer.search_facts_all using gin (words);
create index search_facts_codes_idx on customer.search_facts_all using gin (ref_codes) where ref_codes <> '{}';
create index search_facts_client_idx on customer.search_facts_all (client_id);
alter table customer.search_facts_all enable row level security;
revoke all on customer.search_facts_all from public, anon, authenticated;
create view customer.search_facts as
  select * from customer.search_facts_all where book = (select customer.current_book()) with local check option;
revoke all on customer.search_facts from public, anon, authenticated;

-- Customers whose facts must be rebuilt; filled by triggers, emptied by the minute job.
create table customer.search_queue (client_id uuid primary key, queued_at timestamptz not null default now());
alter table customer.search_queue enable row level security;
revoke all on customer.search_queue from public, anon, authenticated;

-- Every distinct word in the index, for "possible" spellings and suggestions (rebuilt in the background).
create table customer.search_words (word text primary key, n integer not null);
create index search_words_trgm_idx on customer.search_words using gin (word extensions.gin_trgm_ops);
alter table customer.search_words enable row level security;
revoke all on customer.search_words from public, anon, authenticated;

create table customer.search_state (
  id boolean primary key default true check (id),
  backfill_total integer, backfill_started_at timestamptz, backfill_done_at timestamptz,
  words_built_at timestamptz, last_pass_at timestamptz, last_pass_clients integer, last_error text
);
insert into customer.search_state (id) values (true);
alter table customer.search_state enable row level security;
revoke all on customer.search_state from public, anon, authenticated;

-- 4. Building the facts of a set of customers ---------------------------------------
-- Sheet columns that hold names, numbers, ids, dates or links are left out of "sheet" facts.
create function customer.search_sheet_text(p jsonb) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select left(string_agg(btrim(e.value), ' | ' order by e.key), 2000)
    from jsonb_each_text(coalesce(p, '{}'::jsonb)) e
   where nullif(btrim(e.value), '') is not null
     and e.key !~* '(phone|mobile|number|whatsapp|contact no|e-?mail|name|client id|customer id|unique id|call ?id|recording|url|link|date|time|duration|^id$|amount|price|value|total|gst|bill)'
     and btrim(e.value) !~ '^[+0-9 ()./:-]+$';
$$;

-- Cleaned codes of a field (std_codes holds an array; a single string is read too).
create function customer.search_codes(p jsonb) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case jsonb_typeof(p) when 'array' then array(select jsonb_array_elements_text(p))
                              when 'string' then array[p #>> '{}'] else '{}'::text[] end;
$$;

create function customer.search_build(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_values text; v_codes text; v_n integer := 0;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return 0; end if;
  delete from customer.search_facts_all where client_id = any (p_ids);

  -- Current values: every searchable field of the catalog, read the way the table reads it.
  select string_agg(format('(%L, %L, %s, %s, %L)', f.key, f.search_kind,
                           case when f.data_type = 'list' then format('array_to_string(%s, %L)', f.expr, ' | ') else format('(%s)::text', f.expr) end,
                           case when f.code_expr is not null then format('customer.search_codes(%s)', f.code_expr) else '''{}''::text[]' end,
                           case when f.sensitive then 'customers.view_sensitive' end), ', ' order by f.key)
    into v_values
    from customer.field_catalog f where f.search_kind <> 'off' and f.set_sql is null;
  execute format($q$
    insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, ref_codes, value, words, observed_at, restricted)
    select c.tenant_id, c.book, c.id, case when x.kind = 'remark' then 'remark' else 'current' end, x.k, '{}', x.codes,
           left(btrim(x.v), 500), customer.search_vector(x.v), c.updated_at, x.restricted
      from customer.clients_all c
      left join customer.client_answers_all a on a.client_id = c.id
      cross join lateral (values %s) x(k, kind, v, codes, restricted)
     where c.id = any ($1) and c.archived_at is null and c.merged_into_client_id is null
       and customer.search_text(x.v) is not null $q$, v_values) using p_ids;

  -- Earlier values: every other value recorded for any field (one fact per customer, field and value).
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, ref_codes, value, words, observed_at, interaction_id, restricted)
  select c.tenant_id, c.book, c.id,
         case when f.search_kind = 'remark' then 'remark' else 'earlier' end,
         v.field_key, array_agg(distinct v.source),
         coalesce(array_agg(distinct customer.ref_code(i.value_id)) filter (where i.value_id is not null), '{}'),
         left(btrim(min(v.value)), 500), customer.search_vector(min(v.value)), max(v.observed_at),
         (array_agg(v.interaction_id order by v.observed_at desc) filter (where v.interaction_id is not null))[1],
         case when f.sensitive then 'customers.view_sensitive' end
    from customer.client_field_values_all v
    join customer.clients_all c on c.id = v.client_id and c.archived_at is null and c.merged_into_client_id is null
    left join customer.field_catalog f on f.key = v.field_key
    left join customer.value_interpretations i on i.field_value_id = v.id and i.status in ('standardized', 'cross_field')
   where v.client_id = any (p_ids) and v.source <> 'std_derived'
     and coalesce(f.search_kind, 'field') <> 'off'
     and (v.field_key !~ '(phone|mobile|^dob$|^anniversary$|_date$|_status$)' or v.field_key in ('buyer_status', 'data_status'))
   group by c.tenant_id, c.book, c.id, v.field_key, f.search_kind, f.sensitive, customer.search_text(v.value)
  having customer.search_text(min(v.value)) is not null
     and not exists (select 1 from customer.search_facts_all s
                      where s.client_id = c.id and s.scope in ('current', 'remark') and s.interaction_id is null
                        and (s.field_key = v.field_key or s.field_key = (select f2.output_field from customer.field_catalog f2 where f2.key = v.field_key))
                        and customer.search_text(s.value) = customer.search_text(min(v.value)));

  -- Names: the main name now, every other name earlier.
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, value, words, observed_at)
  select c.tenant_id, c.book, c.id, case when n.name_key = customer.name_key(c.primary_name) then 'current' else 'earlier' end, 'name',
         array_agg(distinct n.source), left(min(n.name), 300), customer.search_vector(min(n.name)), max(n.last_seen_at)
    from customer.client_names_all n join customer.clients_all c on c.id = n.client_id and c.archived_at is null and c.merged_into_client_id is null
   where n.client_id = any (p_ids)
   group by c.tenant_id, c.book, c.id, n.name_key, c.primary_name;

  -- Calls, visits, exhibitions and other interactions; their notes as remarks.
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, interaction_id, source_row, value, words, observed_at)
  select c.tenant_id, c.book, c.id, x.scope, x.k, array[i.source], i.id, i.source_row, left(x.v, 500), customer.search_vector(x.v), i.occurred_at
    from customer.interactions_all i
    join customer.clients_all c on c.id = i.client_id and c.archived_at is null and c.merged_into_client_id is null
    cross join lateral (values
      ('event', 'interaction', concat_ws(' | ', i.channel, i.purpose, i.outcome, i.non_contact_reason, i.store_name,
                                        nullif(i.process_name, 'DEFAULT PROCESS'), i.staff_name, i.attended_by_name, i.call_tag)),
      ('remark', 'notes', i.notes)) x(scope, k, v)
   where i.client_id = any (p_ids) and i.archived_at is null and customer.search_text(x.v) is not null;

  -- Original sheet rows: every column no field reads (names, numbers, dates and links left out). Main store only.
  -- Only the words are kept; "why it matched" reads the matching column from the row itself.
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, source_row, value, words, observed_at)
  select c.tenant_id, c.book, c.id, 'sheet', 'sheet_row', array[r.source], r.id, '', customer.search_vector(t.v), r.received_at
    from customer.ingest_rows r
    join customer.clients_all c on c.id = r.client_id and c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null
    cross join lateral (select customer.search_sheet_text(r.payload) as v) t
   where r.client_id = any (p_ids) and r.removed_at is null and customer.search_text(t.v) is not null;

  get diagnostics v_n = row_count;
  delete from customer.search_queue where client_id = any (p_ids);
  return v_n;
end $$;
revoke all on function customer.search_build(uuid[]) from public, anon, authenticated;

-- 5. Keeping it in step -------------------------------------------------------------
create function customer.search_enqueue() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_old uuid; v_new uuid;
begin
  if tg_op <> 'INSERT' then v_old := (to_jsonb(old) ->> case when tg_table_name = 'clients_all' then 'id' else 'client_id' end)::uuid; end if;
  if tg_op <> 'DELETE' then v_new := (to_jsonb(new) ->> case when tg_table_name = 'clients_all' then 'id' else 'client_id' end)::uuid; end if;
  insert into customer.search_queue (client_id)
  select x from unnest(array[v_old, v_new]) x where x is not null
  on conflict (client_id) do nothing;
  return null;
end $$;

create trigger search_enqueue after insert or delete or update of client_id, field_key, value, source, interaction_id on customer.client_field_values_all
  for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or delete or update of client_id, name, name_key on customer.client_names_all
  for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or delete or update of client_id, notes, outcome, store_name, process_name, archived_at, channel, purpose, non_contact_reason
  on customer.interactions_all for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or delete or update of client_id, payload, removed_at on customer.ingest_rows
  for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or update or delete on customer.client_answers_all
  for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or update of status, value_id, client_id on customer.value_interpretations
  for each row execute function customer.search_enqueue();
create trigger search_enqueue after insert or update of primary_name, occupation, city, locality, district, state, country, pincode, address, email,
  beverage, snack, sugar, marital_status, gender, community, communication_preference, marketing_message, std_codes, std_values,
  merged_into_client_id, archived_at, first_source, first_origin, buyer_marks on customer.clients_all
  for each row execute function customer.search_enqueue();

-- The minute job: rebuild queued customers in batches; also refresh the word list when stale.
create function public.customer_search_index_pass() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_ids uuid[]; v_done integer := 0; v_started timestamptz := clock_timestamp(); v_left integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('customer_search_index_pass')) then return jsonb_build_object('skipped', 'busy'); end if;
  perform set_config('lock_timeout', '2s', true);
  loop
    select array_agg(client_id) into v_ids from (select client_id from customer.search_queue order by queued_at limit 500 for update skip locked) q;
    exit when v_ids is null;
    perform customer.search_build(v_ids);
    v_done := v_done + cardinality(v_ids);
    exit when clock_timestamp() - v_started > interval '35 seconds';
  end loop;
  select count(*) into v_left from customer.search_queue;
  update customer.search_state set last_pass_at = now(), last_pass_clients = v_done, last_error = null,
         backfill_done_at = case when backfill_started_at is not null and backfill_done_at is null and v_left = 0 then now() else backfill_done_at end;
  -- The word list: after the first full build, then every night (see the nightly job) or when missing.
  if v_left = 0 and (select words_built_at is null and backfill_done_at is not null from customer.search_state) then
    perform public.customer_search_words_rebuild();
  end if;
  return jsonb_build_object('done', v_done, 'left', v_left);
exception when others then
  update customer.search_state set last_error = left(sqlerrm, 300), last_pass_at = now();
  return jsonb_build_object('error', sqlerrm);
end $$;
revoke all on function public.customer_search_index_pass() from public, anon, authenticated;

create function public.customer_search_words_rebuild() returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  create temporary table if not exists search_words_new (word text primary key, n integer not null) on commit drop;
  truncate search_words_new;
  insert into search_words_new
  select w.word, w.ndoc from ts_stat('select words from customer.search_facts_all where scope <> ''sheet''') w
   where length(w.word) between 3 and 40 and w.word !~ '^[0-9]+$';
  delete from customer.search_words;
  insert into customer.search_words select * from search_words_new;
  get diagnostics v_n = row_count;
  update customer.search_state set words_built_at = now();
  return v_n;
end $$;
revoke all on function public.customer_search_words_rebuild() from public, anon, authenticated;

-- First build: every customer of both stores goes into the queue (the minute job works through it).
insert into customer.search_queue (client_id) select id from customer.clients_all where archived_at is null and merged_into_client_id is null
on conflict do nothing;
update customer.search_state set backfill_total = (select count(*) from customer.search_queue), backfill_started_at = now();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('customer-search-index', 'customer-search-words');
    perform cron.schedule('customer-search-index', '* * * * *', $j$set statement_timeout = '50s'; select public.customer_search_index_pass();$j$);
    perform cron.schedule('customer-search-words', '55 22 * * *', $j$set statement_timeout = '20min'; select public.customer_search_words_rebuild();$j$);
  end if;
end $$;

-- 6. Matching ------------------------------------------------------------------------
-- The cleaned values a phrase names (any list), with the values under them.
create function customer.search_values(p_q text) returns table (value_id uuid, domain text, direct boolean)
language sql stable set search_path = ''
as $$
  with direct as (
    select distinct v.id, v.domain from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id and v.active
     where a.alias_key = customer.std_key(p_q)
    union
    select v.id, v.domain from customer.ref_values v where v.active and customer.std_key(v.label) = customer.std_key(p_q)
  )
  select d.id, d.domain, true from direct d
  union
  select c, d.domain, false from direct d cross join lateral unnest(coalesce(customer.ref_with_children(d.id), '{}')) c where c <> d.id;
$$;

-- Customers matching a search, each once, with the best level and the kinds of fact that matched.
-- p_scopes: any of current, earlier, event, remark, sheet (null = all). p_possible adds close spellings.
create function customer.search_match(p_q text, p_scopes text[] default null, p_possible boolean default false)
returns table (client_id uuid, level text, scopes text[])
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_text text := customer.search_query_text(p_q);
  v_query tsquery; v_alias tsquery; v_possible tsquery; v_codes text[]; v_child_codes text[]; v_pins text[];
  v_sens boolean := public.has_permission('customers.view_sensitive');
  v_place_ids uuid[]; v_other_domains text[];
begin
  if v_text is null then return; end if;
  v_query := plainto_tsquery('simple', v_text);
  -- Cleaned values the words name, and their spellings (place spellings may appear in any text; others only in their own fields).
  select coalesce(array_agg(distinct customer.ref_code(value_id)) filter (where direct), '{}'),
         coalesce(array_agg(distinct customer.ref_code(value_id)) filter (where not direct), '{}'),
         coalesce(array_agg(distinct value_id) filter (where domain = 'place'), '{}')
    into v_codes, v_child_codes, v_place_ids from customer.search_values(p_q);
  -- A place's own name and every spelling of it, wherever written (only the place itself: areas under it are related).
  select string_agg(distinct format('(%s)', phraseto_tsquery('simple', t.k)::text), ' | ')::tsquery
    into v_alias
    from (select customer.search_text(a.alias) as k from customer.ref_aliases a
           where a.value_id = any (v_place_ids) and exists (select 1 from customer.search_values(p_q) s where s.value_id = a.value_id and s.direct)
          union
          select customer.search_text(v.label) from customer.ref_values v
           where v.id = any (v_place_ids) and exists (select 1 from customer.search_values(p_q) s where s.value_id = v.id and s.direct)) t
   where t.k is not null and t.k <> v_text;
  -- PIN codes of the places named (India Post directory).
  if cardinality(v_place_ids) > 0 then
    select coalesce(array_agg(distinct p.pincode), '{}') into v_pins from customer.pincodes p
     where p.district_value = any (v_place_ids) or customer.std_key(p.city) = customer.std_key(p_q);
  end if;
  -- Close spellings of each word of 5+ letters (possible only): trigram similarity 0.4 or more, at most 3 letters longer or shorter.
  if p_possible then
    select string_agg(format('(%s)', alt), ' & ')::tsquery into v_possible from (
      select string_agg(quote_literal(w.word) , ' | ') as alt from unnest(string_to_array(v_text, ' ')) q(word)
        cross join lateral (select q.word as word union
                            select s.word from customer.search_words s
                             where length(q.word) >= 5 and s.word operator(extensions.%) q.word
                               and extensions.similarity(s.word, q.word) >= 0.4 and abs(length(s.word) - length(q.word)) <= 3) w
       group by q.word) t;
  end if;

  return query
  with hits as (
    select f.client_id, 'confirmed'::text as level, f.scope from customer.search_facts f
     where f.words @@ v_query and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where cardinality(v_codes) > 0 and f.ref_codes <> '{}' and f.ref_codes && v_codes and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where v_alias is not null and f.words @@ v_alias and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'related', f.scope from customer.search_facts f
     where cardinality(v_child_codes) > 0 and f.ref_codes <> '{}' and f.ref_codes && v_child_codes and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'related', f.scope from customer.search_facts f
     where cardinality(v_pins) > 0 and f.words @@ (select string_agg(quote_literal(x), ' | ')::tsquery from unnest(v_pins) x)
    union all
    select f.client_id, 'possible', f.scope from customer.search_facts f
     where v_possible is not null and f.words @@ v_possible and (f.restricted is null or v_sens)
  ), kept as (
    select h.client_id, h.level, h.scope from hits h where p_scopes is null or h.scope = any (p_scopes)
  )
  select k.client_id,
         (array['confirmed', 'related', 'possible'])[min(array_position(array['confirmed', 'related', 'possible'], k.level))],
         array_agg(distinct k.scope)
    from kept k
   group by k.client_id;
end $$;
revoke all on function customer.search_match(text, text[], boolean) from public, anon, authenticated;

-- Is this typed text a lookup (code or phone number) rather than words?
create function customer.search_is_lookup(p_q text) returns boolean
language sql immutable set search_path = ''
as $$
  select btrim(coalesce(p_q, '')) ~ '^[+0-9 ()-]{6,}$' or upper(btrim(coalesce(p_q, ''))) ~ '^MK(C|F|REF|V)-[0-9A-Z-]+$';
$$;

-- 7. Shared search for the list, the table and exports ---------------------------------
-- The customers a search box text selects: exact lookup for codes and numbers, else every customer with a matching fact.
create function customer.search_client_ids(p_q text, p_scopes text[] default null, p_possible boolean default false)
returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
declare v_q text := btrim(coalesce(p_q, '')); v_code text := upper(btrim(coalesce(p_q, ''))); v_phone text; v_tenant uuid := public.current_tenant_id(); v_ids uuid[];
begin
  if v_q = '' then return null; end if;
  if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); end if;
  select coalesce(array_agg(distinct id), '{}') into v_ids from (
    select c.id from customer.clients c where c.tenant_id = v_tenant and (c.client_code = v_code or c.referral_code = v_code)
    union all
    select c.id from customer.households h join customer.clients c on c.household_id = h.id where h.tenant_id = v_tenant and h.household_code = v_code
    union all
    select i.client_id from customer.client_identifiers i where i.tenant_id = v_tenant and i.id_type in ('sheet_client_id', 'sheet_family_id') and i.value = v_code
    union all
    select p.client_id from customer.client_phones p where v_phone is not null and p.tenant_id = v_tenant and p.phone = v_phone
  ) s;
  if cardinality(v_ids) > 0 or customer.search_is_lookup(v_q) then return v_ids; end if;
  -- Words: every customer with a matching fact; a name typed in part still finds names that start with it.
  select coalesce(array_agg(distinct x), '{}') into v_ids from (
    select m.client_id as x from customer.search_match(v_q, p_scopes, p_possible) m
    union all
    select n.client_id from customer.client_names n
     where (p_scopes is null or p_scopes && array['current', 'earlier']) and length(customer.name_key(v_q)) >= 2
       and n.tenant_id = v_tenant and n.name_key like customer.name_key(v_q) || '%'
  ) s;
  return v_ids;
end $$;
revoke all on function customer.search_client_ids(text, text[], boolean) from public, anon, authenticated;

create function customer.search_scopes(p jsonb) returns text[]
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0 then
    array(select x from jsonb_array_elements_text(p) x where x in ('current', 'earlier', 'event', 'remark', 'sheet')) end;
$$;

-- customer_list: the search box now uses the shared search (no hidden 5,000 limit).
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('public.customer_list(jsonb, integer, integer)'::regprocedure) into v_def;
  v_old := $o$  if v_q <> '' then
    if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); end if;
    v_name_key := customer.name_key(v_q);
    select coalesce(array_agg(distinct id), '{}') into v_ids from (
      select c.id from customer.clients c where c.tenant_id = v_tenant and (c.client_code = v_code or c.referral_code = v_code)
      union all
      select c.id from customer.households h join customer.clients c on c.household_id = h.id
       where h.tenant_id = v_tenant and h.household_code = v_code
      union all
      select p.client_id from customer.client_phones p
       where v_phone is not null and p.tenant_id = v_tenant and p.phone = v_phone
      union all
      (select n.client_id from customer.client_names n
        where v_phone is null and v_code !~ '^MK(C|F|REF)-' and length(v_name_key) >= 2
          and n.tenant_id = v_tenant and n.name_key like v_name_key || '%'
        limit 5000)
    ) s;
  end if;$o$;
  v_new := $n$  if v_q <> '' then
    -- 0541: the shared search (codes and numbers exactly, else every customer with a matching fact).
    v_ids := customer.search_client_ids(v_q, customer.search_scopes(f -> 'search_scopes'), coalesce((f ->> 'search_possible')::boolean, false));
  end if;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0541: customer_list search block not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Customer table and exports: the same search.
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.table_where(jsonb)'::regprocedure) into v_def;
  v_old := $o$  if v_q <> '' then
    if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); end if;
    v_key := customer.name_key(v_q);
    v_where := v_where || format(' and (c.client_code = %L or exists (select 1 from customer.client_phones p where p.client_id = c.id and p.phone = %L)'
      || ' or exists (select 1 from customer.client_names n where n.client_id = c.id and n.name_key like %L))',
      upper(v_q), coalesce(v_phone, '-'), case when v_phone is null and length(coalesce(v_key, '')) >= 2 then v_key || '%' else '-' end);
  end if;$o$;
  v_new := $n$  if v_q <> '' then
    -- 0541: the shared search, as the list uses it.
    v_where := v_where || format(' and c.id = any ((select customer.search_client_ids(%L, %L::text[], %L))::uuid[])',
      v_q, customer.search_scopes(r -> 'search_scopes'), coalesce((r ->> 'search_possible')::boolean, false));
  end if;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0541: table_where search block not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- 8. What the search box offers, with exact counts ---------------------------------------
create function public.customer_search_suggest(p_q text, p_franchise text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_view uuid[]; v_q text := btrim(coalesce(p_q, '')); v_rows jsonb; v_values jsonb; v_total integer; v_possible integer; v_state jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if length(v_q) > 120 then raise exception 'Type at most 120 characters' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  select jsonb_build_object('total', backfill_total, 'left', (select count(*) from customer.search_queue), 'done_at', backfill_done_at, 'words_at', words_built_at)
    into v_state from customer.search_state;
  if customer.search_text(v_q) is null or customer.search_is_lookup(v_q) then
    return jsonb_build_object('q', v_q, 'lookup', true, 'index', v_state);
  end if;

  with m as (
    select x.client_id, x.level, x.scopes from customer.search_match(v_q, null, true) x
      join customer.clients c on c.id = x.client_id
     where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null
       and (v_view is null or c.franchise_group_id = any (v_view))
       and (c.data_problems = '{}' or c.data_review = 'main')
  )
  select count(*) filter (where level <> 'possible'), count(*) filter (where level = 'possible'),
         jsonb_build_object(
           'current', count(*) filter (where level <> 'possible' and 'current' = any (scopes)),
           'earlier', count(*) filter (where level <> 'possible' and 'earlier' = any (scopes)),
           'event', count(*) filter (where level <> 'possible' and 'event' = any (scopes)),
           'remark', count(*) filter (where level <> 'possible' and 'remark' = any (scopes)),
           'sheet', count(*) filter (where level <> 'possible' and 'sheet' = any (scopes)),
           'related_only', count(*) filter (where level = 'related'))
    into v_total, v_possible, v_rows from m;

  select coalesce(jsonb_agg(jsonb_build_object('code', v.code, 'label', v.label, 'domain', v.domain, 'kind', v.kind) order by v.domain, v.label), '[]')
    into v_values
    from (select distinct r.code, r.label, r.domain, r.kind from customer.search_values(v_q) s join customer.ref_values r on r.id = s.value_id where s.direct) v;

  return jsonb_build_object('q', v_q, 'lookup', false, 'total', v_total, 'possible', v_possible, 'by_scope', v_rows, 'values', v_values, 'index', v_state);
end $$;
revoke all on function public.customer_search_suggest(text, text) from public, anon;
grant execute on function public.customer_search_suggest(text, text) to authenticated;

-- 9. Why each customer matched (the rows on screen only) ------------------------------------
create function public.customer_search_why(p_q text, p_codes text[], p_scopes jsonb default null, p_possible boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_q text := btrim(coalesce(p_q, '')); v_text text; v_words text[]; v_scopes text[] := customer.search_scopes(p_scopes);
  v_sens boolean := public.has_permission('customers.view_sensitive'); v_out jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if coalesce(cardinality(p_codes), 0) > 100 then raise exception 'Ask for up to 100 customers' using errcode = '22023'; end if;
  v_text := customer.search_query_text(v_q);
  if v_text is null or customer.search_is_lookup(v_q) then return '{}'::jsonb; end if;
  v_tenant := public.current_tenant_id();
  v_words := string_to_array(v_text, ' ');

  with c as (
    select cl.id, cl.client_code, m.level from customer.clients cl
      join customer.search_match(v_q, v_scopes, p_possible) m on m.client_id = cl.id
     where cl.tenant_id = v_tenant and cl.client_code = any (p_codes) and customer.franchise_visible(cl.franchise_group_id)
  ), facts as (
    select c.client_code, c.level, f.scope, f.field_key, f.value, f.sources, f.observed_at, f.source_row,
           row_number() over (partition by c.client_code order by
             array_position(array['current', 'earlier', 'event', 'remark', 'sheet'], f.scope), f.observed_at desc nulls last) as rn
      from c join customer.search_facts f on f.client_id = c.id
     where (f.restricted is null or v_sens) and (v_scopes is null or f.scope = any (v_scopes))
       and (f.words @@ plainto_tsquery('simple', v_text)
            or exists (select 1 from unnest(v_words) w where length(w) >= 4 and customer.search_text(f.value) like '%' || w || '%')
            or f.ref_codes <> '{}' and f.ref_codes && (select coalesce(array_agg(customer.ref_code(value_id)), '{}') from customer.search_values(v_q)))
  )
  select coalesce(jsonb_object_agg(client_code, lines), '{}') into v_out from (
    select client_code, jsonb_build_object('level', min(level), 'lines', jsonb_agg(jsonb_build_object(
             'scope', scope,
             'field', coalesce((select fc.label from customer.field_catalog fc where fc.key = field_key),
                               case field_key when 'interaction' then 'Call or visit' when 'notes' then 'Note' when 'sheet_row' then 'Sheet row'
                                              else initcap(replace(field_key, '_', ' ')) end),
             'value', case when scope = 'sheet' then (
                        select string_agg(e.key || ': ' || left(btrim(e.value), 80), ' · ')
                          from customer.ingest_rows r, jsonb_each_text(r.payload) e
                         where r.id = source_row and exists (select 1 from unnest(v_words) w where customer.search_text(e.value) like '%' || w || '%')
                           and e.key !~* '(phone|mobile|number|whatsapp|e-?mail|name|id$)')
                      else left(value, 160) end,
             'source', (select string_agg(coalesce(s.label, x), ', ') from unnest(sources) x left join customer.sources s on s.source = x),
             'at', observed_at) order by rn)) as lines
      from facts where rn <= 4 group by client_code) t;
  return v_out;
end $$;
revoke all on function public.customer_search_why(text, text[], jsonb, boolean) from public, anon;
grant execute on function public.customer_search_why(text, text[], jsonb, boolean) to authenticated;

-- 10. Progress for the owner -------------------------------------------------------------
create function public.customer_search_index_status() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when public.has_permission('crm.view') then jsonb_build_object(
    'total', s.backfill_total, 'left', (select count(*) from customer.search_queue), 'started_at', s.backfill_started_at,
    'done_at', s.backfill_done_at, 'words_at', s.words_built_at, 'last_pass_at', s.last_pass_at, 'last_error', s.last_error) end
    from customer.search_state s;
$$;
revoke all on function public.customer_search_index_status() from public, anon;
grant execute on function public.customer_search_index_status() to authenticated;
