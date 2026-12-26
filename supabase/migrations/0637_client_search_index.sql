-- 0637: "Search all data" index (owner 2026-12-26): where a value came from, what a column is about,
-- no technical ids, edited clients first, and no nightly requeue of unchanged clients.
-- Nothing here rebuilds the index in one statement: every client is queued and the minute job reindexes
-- them a batch at a time ("Background job rules", docs/architecture/customer-universal-search.md).

-- 1. What a field or a sheet column is about -------------------------------------------------------
create table customer.search_topics (
  key text primary key check (key ~ '^[a-z][a-z_]{1,30}$'),
  label text not null,
  sort_order integer not null,
  ref_domains text[] not null default '{}'   -- the cleaned lists that answer this topic
);
alter table customer.search_topics enable row level security;
revoke all on customer.search_topics from public, anon, authenticated;
insert into customer.search_topics (key, label, sort_order, ref_domains) values
  ('place', 'Place', 1, '{place}'),
  ('occupation', 'Occupation or business', 2, '{occupation}'),
  ('name', 'Person''s name', 3, '{}'),
  ('event', 'Event or exhibition', 4, '{acquisition}'),
  ('source', 'How they came', 5, '{acquisition}'),
  ('product', 'Product', 6, '{seen_categories,bought_categories,seen_tags}'),
  ('remark', 'Remark', 7, '{}');

alter table customer.field_catalog add column topics text[] not null default '{}';
comment on column customer.field_catalog.topics is 'What the field is about in "Search all data" (customer.search_topics). Empty: found only under Anything.';
update customer.field_catalog f set topics = m.topics
  from (values
    ('{place}'::text[], array['city','locality','district','state','country','pincode','address','area','location','building','flat','wing']),
    ('{occupation}', array['occupation']),
    ('{name}', array['name','other_names']),
    ('{event}', array['exhibition_name','exhibitions_attended']),
    ('{event,source}', array['first_source','acquisition_source','lead_source','first_interaction_source','record_origin']),
    ('{source}', array['imported_from','referred_by_name']),
    ('{product}', array['seen_categories','bought_categories','seen_tags','bought_tags','product_requirement','categories_wanted','new_things_choice','repair_order_approach','bridal']),
    ('{remark}', array['notes','feedback','testimonial','not_bought_reasons','do_not_contact_reason','wrong_number_reason','wrong_number_remark','potential_reason'])
  ) as m(topics, keys)
 where f.key = any (m.keys);

alter table customer.source_columns add column topics text[], add column technical boolean;
comment on column customer.source_columns.topics is 'What the column is about in "Search all data". Null: found only under Anything.';
comment on column customer.source_columns.technical is 'An id, link, token or recording: its words are not searched (a phone number in it still is).';

/** The starting topic and "technical" mark of a column heading. Only a default: the row in source_columns decides. */
create function customer.search_column_defaults(p_header text, out topics text[], out technical boolean)
language plpgsql immutable set search_path = '' as $$
declare h text := coalesce(customer.std_key(p_header), '');
begin
  technical := h ~ '(^| )(customer|client|crm client|main client|family|call|caller|unique|record|row|lead|draft|session) ?id$'
            or h ~ '^(callid|id|sr no|image|img|upload|previous upload|empty space|source row|references json|row key|fingerprint)$'
            or h ~ '(^| )(url|link|token|recording|recordings|screenshot|json)( |$)' or h ~ '^image of ' or h ~ '^reserved column' or h ~ '^work (upload|completion) form';
  topics := case
    when technical then null
    when h ~ '(reference|referral|refered|referrer|companion|spouse|relation|crm|sale|sales|saleperson|salesperson|attended|assigned|caller|person filling|karigar|store|branch)' then null
    when h ~ '^occupation' or h ~ '^(profession|designation|business|job|company|company name)$' then '{occupation}'::text[]
    when h ~ '^(full |billing |shipping )?address' or h ~ '^(city|state|country|locality|area|location|street|building|flat|wing|district|town|village|landmark|place)( |$)' and h !~ 'code'
      or h ~ '^pin ?code' then '{place}'::text[]
    when h ~ '(exhibition|exhibhition|event)' and h !~ '(date|follow up)' then '{event}'::text[]
    when h ~ '^(sub )?(source|scource)' and h !~ '(count|row|sheet|tab)' or h ~ '(lead source|source of|client scource|first interaction source)' then '{event,source}'::text[]
    when h ~ '^(client name|customer name|customer|name|first name|last name|surname|contact name|a c name|name of buyer|name of the client|other client name)' then '{name}'::text[]
    when h ~ '(remark|notes?$|feedback$|testimonial$|not bought reason|negative note|high potential buyer|^reason$)' and h !~ '(thank you|url)' then '{remark}'::text[]
    when h ~ '(product|categor|bought other|seen other|tags|combo|new things|other order|type of order|bridal)' and h !~ '(count|number|code|potential|image|weight)' then '{product}'::text[]
  end;
end $$;
revoke all on function customer.search_column_defaults(text) from public, anon, authenticated;

update customer.source_columns c set topics = d.topics, technical = d.technical
  from (select h.header, x.topics, x.technical from (select distinct header from customer.source_columns) h cross join lateral customer.search_column_defaults(h.header) x) d
 where d.header = c.header;
alter table customer.source_columns alter column technical set default false;
update customer.source_columns set technical = false where technical is null;
alter table customer.source_columns alter column technical set not null;

/** A new column of a sheet starts with the defaults of its heading. */
create function customer.source_column_topic() returns trigger language plpgsql set search_path = '' as $$
declare d record;
begin
  select * into d from customer.search_column_defaults(new.header);
  new.topics := coalesce(new.topics, d.topics);
  new.technical := coalesce(new.technical, false) or d.technical;
  return new;
end $$;
revoke all on function customer.source_column_topic() from public, anon, authenticated;
create trigger source_column_topic before insert on customer.source_columns for each row execute function customer.source_column_topic();

-- 2. A fact knows where its value came from and what it is about --------------------------------------
-- (Adding nullable columns does not rewrite the table.)
alter table customer.search_facts_all
  add column topics text[],             -- sheet facts: the topic of the cells it holds
  add column origin_kind text,          -- null: written like this somewhere. spelling / other_name: cleaned from another spelling or name. worked_out: from another field.
  add column origin_value uuid;         -- the recorded value it came from (client_field_values_all.id)
alter table customer.search_facts_all add constraint search_facts_all_origin_check
  check (origin_kind is null or origin_kind in ('spelling', 'other_name', 'worked_out')) not valid;
create or replace view customer.search_facts as
  select id, tenant_id, book, client_id, scope, field_key, sources, interaction_id, source_row, ref_codes, value, words, observed_at, restricted,
         topics, origin_kind, origin_value
    from customer.search_facts_all where book = (select customer.current_book());

/** Words of several separate parts, with a gap between parts so that a phrase never runs from one cell into the next. */
create function customer.search_parts_vector(p_parts text[]) returns tsvector
language sql immutable parallel safe set search_path = '' as $$
  -- One pass of the parser; the word between the parts is taken out again and leaves its place empty.
  select ts_delete(to_tsvector('simple'::regconfig, coalesce(customer.search_text(string_agg(t, ' zzgapzz ' order by n)), '')), 'zzgapzz') from unnest(p_parts) with ordinality p(t, n);
$$;

/** The searchable cells of a sheet row. A technical column gives only a phone number, if it holds one (0542). */
create function customer.search_sheet_cells(p_source text, p_payload jsonb)
returns table (header text, cell text, topics text[])
language sql stable set search_path = '' as $$
  select e.key, x.cell, case when x.phone_only then null else c.topics end
    from jsonb_each_text(coalesce(p_payload, '{}'::jsonb)) e
    left join customer.source_columns c on c.source = p_source and c.header = e.key
    cross join lateral (select coalesce(c.technical, (customer.search_column_defaults(e.key)).technical) as tech, customer.normalize_phone(e.value) as phone) t
    cross join lateral (select t.tech as phone_only,
      case when t.tech then case when btrim(e.value) ~ '^[+0-9 ()-]+$' then t.phone end
           else left(btrim(e.value), 4000) || coalesce(' ' || t.phone, '') end as cell) x
   where nullif(btrim(e.value), '') is not null and x.cell is not null and btrim(e.value) !~* '^https?://';
$$;

-- 3. The spelling rule: edit distance only -----------------------------------------------------------
/** 0: another word. 1: a spelling of it. 2: close, but the word is short: offered, never taken by itself. */
create function customer.search_spelling(p_typed text, p_word text) returns smallint
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  a text := p_typed; b text := p_word; e text; la integer := length(p_typed); v_max integer; v_result smallint;
  -- Common endings of place names: what comes before them is compared by its own length.
  c_endings constant text[] := array['nagari','nagar','patnam','palli','pally','halli','puram','pura','puri','pur','wadi','vadi','wada','vada','gaon','abad','ganj','garh','kheda','khed'];
begin
  if a is null or b is null or a = b or a !~ '^[a-z]+$' or b !~ '^[a-z]+$' or la < 4 or abs(la - length(b)) > 2 or length(b) > 60 or la > 60 then return 0; end if;
  v_max := case when la >= 6 then 2 else 1 end;
  v_result := case when la >= 6 then 1 else 2 end;
  foreach e in array c_endings loop
    if la - length(e) >= 3 and right(a, length(e)) = e and right(b, length(e)) = e then
      a := left(a, -length(e)); b := left(b, -length(e));
      if length(a) < 4 then return 0; end if;
      v_max := 2; v_result := 1;
      exit;
    end if;
  end loop;
  if left(a, 1) is distinct from left(b, 1) and not (substr(a, 2) = substr(b, 2) or substr(a, 2) = b or a = substr(b, 2)) then return 0; end if;
  if extensions.levenshtein_less_equal(a, b, v_max) > v_max then return 0; end if;
  return v_result;
end $$;
revoke all on function customer.search_parts_vector(text[]), customer.search_sheet_cells(text, jsonb), customer.search_spelling(text, text) from public, anon, authenticated;

/**
 * Where the value on the profile came from: written like this (kind null, with the newest record that says so),
 * cleaned from another spelling or name, or worked out from another field.
 */
create function customer.search_origin(p_client uuid, p_key text, p_value text, out kind text, out value_id uuid)
language plpgsql stable set search_path = '' as $$
declare v_text text := customer.search_text(p_value); r record;
begin
  if p_client is null then return; end if;
  if p_key = 'std_details' then kind := 'worked_out'; return; end if;
  select v.id into value_id from customer.client_field_values_all v left join customer.field_catalog f on f.key = v.field_key
   where v.client_id = p_client and v.source <> 'std_derived' and (v.field_key = p_key or f.output_field = p_key) and customer.search_text(v.value) = v_text
   order by v.observed_at desc limit 1;
  if found then return; end if;
  select v.derived_from as id into r from customer.client_field_values_all v
   where v.client_id = p_client and v.source = 'std_derived' and v.field_key = p_key and customer.search_text(v.value) = v_text
   order by v.observed_at desc limit 1;
  if found then kind := 'worked_out'; value_id := r.id; return; end if;
  select v.id, v.value, coalesce(f.output_field, v.field_key) = p_key as own into r
    from customer.value_interpretations i
    join customer.ref_values rv on rv.id = i.value_id and customer.search_text(rv.label) = v_text
    join customer.client_field_values_all v on v.id = i.field_value_id
    left join customer.field_catalog f on f.key = v.field_key
   where i.client_id = p_client and i.output_field = p_key and i.status in ('standardized', 'cross_field')
   order by (coalesce(f.output_field, v.field_key) = p_key) desc, v.observed_at desc limit 1;
  if found then
    value_id := r.id;
    kind := case when not r.own then 'worked_out'
                 when customer.search_spelling(replace(v_text, ' ', ''), replace(customer.search_text(r.value), ' ', '')) > 0 then 'spelling' else 'other_name' end;
  end if;
end $$;
revoke all on function customer.search_origin(uuid, text, text) from public, anon, authenticated;

-- 4. Building a client's facts ----------------------------------------------------------------------
create or replace function customer.search_build(p_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  v_values text; v_n integer := 0; v_done bigint[];
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return 0; end if;
  -- Only what waited before the reading starts is done by it; a change saved meanwhile stays queued.
  v_done := array(select id from customer.search_queue where client_id = any (p_ids));
  delete from customer.search_facts_all where client_id = any (p_ids);

  -- Current values: every searchable field of the catalog, read the way the table reads it.
  select string_agg(format('(%L, %L, %s, %s, %L, %L::boolean)', f.key, f.search_kind,
                           case when f.data_type = 'list' then format('array_to_string(%s, %L)', f.expr, ' | ') else format('(%s)::text', f.expr) end,
                           case when f.code_expr is not null then format('customer.search_codes(%s)', f.code_expr) else '''{}''::text[]' end,
                           case when f.sensitive then 'customers.view_sensitive' end,
                           f.kind <> 'computed' or f.code_expr is not null or f.key = 'std_details'), ', ' order by f.key)
    into v_values
    from customer.field_catalog f where f.search_kind <> 'off' and f.set_sql is null;
  execute format($q$
    with recorded as materialized (
      select v.id, v.client_id, v.field_key, f.output_field, customer.search_text(v.value) as txt, v.observed_at
        from customer.client_field_values_all v left join customer.field_catalog f on f.key = v.field_key where v.client_id = any ($1) and v.source <> 'std_derived'),
    -- One map a client: field and text to the newest record that says it.
    written as materialized (
      select client_id, jsonb_object_agg(k || ':' || txt, id order by observed_at) as ids from recorded cross join lateral (values (field_key), (output_field)) z(k) where k is not null and txt is not null group by client_id)
    insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, ref_codes, value, words, observed_at, restricted, origin_kind, origin_value)
    select c.tenant_id, c.book, c.id, case when x.kind = 'remark' then 'remark' else 'current' end, x.k, '{}', x.codes,
           left(btrim(x.v), 4000), customer.search_parts_vector(string_to_array(left(btrim(x.v), 4000), ' | ')), c.updated_at, x.restricted, o.kind, coalesce(tx.id, o.value_id)
      from customer.clients_all c
      left join customer.client_answers_all a on a.client_id = c.id
      left join written w on w.client_id = c.id
      cross join lateral (values %s) x(k, kind, v, codes, restricted, recordable)
      cross join lateral (select customer.search_text(x.v) as txt where x.v is not null) t0
      left join lateral (select (w.ids ->> (x.k || ':' || t0.txt))::uuid as id) tx on true
      -- Not written like this anywhere: cleaned or worked out from something else.
      cross join lateral customer.search_origin(case when tx.id is null and x.recordable then c.id end, x.k, x.v) o
     where c.id = any ($1) and c.archived_at is null and c.merged_into_client_id is null
       and t0.txt is not null $q$, v_values) using p_ids;

  -- Earlier values: every other value recorded for any field (one fact per customer, field and value).
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, ref_codes, value, words, observed_at, interaction_id, restricted)
  select c.tenant_id, c.book, c.id,
         case when f.search_kind = 'remark' then 'remark' else 'earlier' end,
         v.field_key, array_agg(distinct v.source),
         coalesce(array_agg(distinct customer.ref_code(i.value_id)) filter (where i.value_id is not null), '{}'),
         left(btrim(min(v.value)), 4000), customer.search_vector(left(btrim(min(v.value)), 4000)), max(v.observed_at),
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
         array_agg(distinct n.source), left(min(n.name), 300), customer.search_vector(left(min(n.name), 300)), max(n.last_seen_at)
    from customer.client_names_all n join customer.clients_all c on c.id = n.client_id and c.archived_at is null and c.merged_into_client_id is null
   where n.client_id = any (p_ids)
   group by c.tenant_id, c.book, c.id, n.name_key, c.primary_name;

  -- Calls, visits, exhibitions and other interactions; their notes as remarks.
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, interaction_id, source_row, value, words, observed_at)
  select c.tenant_id, c.book, c.id, x.scope, x.k, array[i.source], i.id, i.source_row, left(x.v, 4000),
         case when x.k = 'interaction' then customer.search_parts_vector(string_to_array(left(x.v, 4000), ' | ')) else customer.search_vector(left(x.v, 4000)) end, i.occurred_at
    from customer.interactions_all i
    join customer.clients_all c on c.id = i.client_id and c.archived_at is null and c.merged_into_client_id is null
    cross join lateral (values
      ('event', 'interaction', concat_ws(' | ', i.channel, i.purpose, i.outcome, i.non_contact_reason, i.store_name,
                                        nullif(i.process_name, 'DEFAULT PROCESS'), i.staff_name, i.attended_by_name, i.call_tag)),
      ('remark', 'notes', i.notes)) x(scope, k, v)
   where i.client_id = any (p_ids) and i.archived_at is null and customer.search_text(x.v) is not null;

  -- Original sheet rows, main store only: one fact per row and topic, so "Looking for" can tell an address from an
  -- occupation. Only the words are kept; the proof reads the matching cell from the row itself.
  insert into customer.search_facts_all (tenant_id, book, client_id, scope, field_key, sources, source_row, value, words, observed_at, topics)
  select c.tenant_id, c.book, c.id, 'sheet', 'sheet_row', array[r.source], r.id, '', t.words, r.received_at, t.topics
    from customer.ingest_rows r
    join customer.clients_all c on c.id = r.client_id and c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null
    cross join lateral (select s.topics, customer.search_parts_vector(array_agg(s.cell order by s.header)) as words
                          from customer.search_sheet_cells(r.source, r.payload) s group by s.topics) t
   where r.client_id = any (p_ids) and r.removed_at is null and t.words <> ''::tsvector;

  get diagnostics v_n = row_count;
  -- 0543: new words join the word list at once (counted at the next recount).
  insert into customer.search_words (word, n)
  -- In one order, so that a save and the job never wait for each other's new words.
  select w, 0 from (select distinct w from customer.search_facts_all f, unnest(tsvector_to_array(f.words)) w
                     where f.client_id = any (p_ids) and f.field_key is distinct from 'name' and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$') n
   where not exists (select 1 from customer.search_words k where k.word = n.w)
   order by w
  on conflict (word) do nothing;
  delete from customer.search_queue where id = any (v_done);
  return v_n;
end $function$;

/** Reindex one client now, in the caller's transaction (a profile save calls this after its write). */
create function customer.search_index_now(p_client_id uuid) returns void
language sql security definer set search_path = '' as $$ select customer.search_build(array[p_client_id]) where p_client_id is not null; $$;
revoke all on function customer.search_index_now(uuid) from public, anon, authenticated;

-- 5. The queue: a person's change first, the gradual reindex last ---------------------------------------
-- One client can wait twice for a moment: a change saved while the job is indexing that client is a new row, so it is
-- neither lost when the job finishes nor made to wait for it.
alter table customer.search_queue drop constraint search_queue_pkey;
alter table customer.search_queue add column id bigint generated always as identity primary key, add column priority smallint not null default 5;
create index search_queue_client_idx on customer.search_queue (client_id);
comment on column customer.search_queue.priority is '0: a person just changed the client. 5: a sheet or a job did. 7, 9: the gradual reindex of 0637.';
create index search_queue_order_idx on customer.search_queue (priority, queued_at);
alter table customer.search_state add column reindex_paused boolean not null default false;
comment on column customer.search_state.reindex_paused is 'Stops only the gradual reindex (priority 7 and 9); changed clients are still indexed.';

create or replace function customer.search_enqueue()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare v_old uuid; v_new uuid; o jsonb; n jsonb; v_keys text[]; v_off text[]; v_priority smallint; v_client uuid; v_waiting record;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); v_old := (o ->> case when tg_table_name = 'clients_all' then 'id' else 'client_id' end)::uuid; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); v_new := (n ->> case when tg_table_name = 'clients_all' then 'id' else 'client_id' end)::uuid; end if;
  -- 0637: an update that changes nothing the search reads does not queue the client.
  if tg_op = 'UPDATE' and v_old is not distinct from v_new then
    if tg_table_name = 'client_answers_all' then
      if o -> 'answers' is not distinct from n -> 'answers' then return null; end if;
      select coalesce(array_agg(key), '{}') into v_off from customer.field_catalog where search_kind = 'off';
      if (o -> 'answers') - v_off = (n -> 'answers') - v_off then return null; end if;
    else
      v_keys := case tg_table_name
        when 'clients_all' then array['primary_name', 'occupation', 'city', 'locality', 'district', 'state', 'country', 'pincode', 'address', 'email', 'beverage', 'snack', 'sugar',
                                      'marital_status', 'gender', 'community', 'communication_preference', 'marketing_message', 'std_codes', 'std_values', 'merged_into_client_id',
                                      'archived_at', 'first_source', 'first_origin', 'buyer_marks', 'book']
        when 'client_field_values_all' then array['field_key', 'value', 'source', 'interaction_id', 'derived_from']
        when 'client_names_all' then array['name', 'name_key', 'source']
        when 'interactions_all' then array['notes', 'outcome', 'store_name', 'process_name', 'archived_at', 'channel', 'purpose', 'non_contact_reason', 'staff_name', 'attended_by_name', 'call_tag']
        when 'ingest_rows' then array['payload', 'removed_at', 'source']
        when 'value_interpretations' then array['status', 'value_id', 'output_field'] end;
      if v_keys is not null and not exists (select 1 from unnest(v_keys) k where o -> k is distinct from n -> k) then return null; end if;
    end if;
  end if;
  -- A signed-in person's own change goes first.
  v_priority := case when auth.uid() is not null then 0 else 5 end;
  for v_client in select distinct x from unnest(array[v_old, v_new]) x where x is not null loop
    select q.id, q.priority into v_waiting from customer.search_queue q where q.client_id = v_client order by q.priority limit 1 for update skip locked;
    if not found then insert into customer.search_queue (client_id, priority) values (v_client, v_priority);
    elsif v_waiting.priority > v_priority then update customer.search_queue set priority = v_priority, queued_at = now() where id = v_waiting.id; end if;
  end loop;
  return null;
end $function$;

create or replace function public.customer_search_index_pass()
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_ids uuid[]; v_started timestamptz := clock_timestamp(); v_left integer; v_size integer; v_took interval; v_paused boolean;
begin
  if not customer.search_jobs_may_run() then return jsonb_build_object('skipped', 'paused or read-only'); end if;
  if not pg_try_advisory_xact_lock(hashtext('customer_search_index_pass')) then return jsonb_build_object('skipped', 'busy'); end if;
  perform set_config('lock_timeout', '2s', true);
  select batch_size, reindex_paused into v_size, v_paused from customer.search_state;
  -- 0637: a person's changes first, then sheets and jobs, then the gradual reindex.
  select array_agg(distinct client_id) into v_ids
    from (select client_id from customer.search_queue where priority <= case when v_paused then 5 else 9 end
           order by priority, queued_at limit v_size for update skip locked) q;
  if v_ids is not null then perform customer.search_build(v_ids); end if;
  v_took := clock_timestamp() - v_started;
  select count(*) into v_left from customer.search_queue;
  -- A slow batch halves the next one; quick ones let it grow back.
  update customer.search_state
     set last_pass_at = now(), last_pass_clients = coalesce(cardinality(v_ids), 0), last_error = null,
         batch_size = case when v_took > interval '15 seconds' then greatest(10, batch_size / 2)
                           when v_took < interval '8 seconds' and v_ids is not null and cardinality(v_ids) = batch_size then least(200, batch_size + 10)
                           else batch_size end,
         backfill_done_at = case when backfill_started_at is not null and backfill_done_at is null
                                  and not exists (select 1 from customer.search_queue where priority >= 7) then now() else backfill_done_at end;
  return jsonb_build_object('done', coalesce(cardinality(v_ids), 0), 'left', v_left, 'seconds', round(extract(epoch from v_took)::numeric, 1));
exception when others then
  update customer.search_state set last_error = left(sqlerrm, 300), last_pass_at = now(), batch_size = greatest(10, batch_size / 2);
  return jsonb_build_object('error', sqlerrm);
end $function$;

-- 6. The nightly table rebuild gives the same answers as the refresh of one client ------------------------
-- It left the cleaned values out, so about 72,000 clients changed back every night and were queued again.
create function customer.answers_with_clean(p_answers jsonb, p_std jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(p_answers, '{}'::jsonb)
      || (select coalesce(jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'array' then to_jsonb((select string_agg(x, ', ') from jsonb_array_elements_text(e.value) x)) else e.value end), '{}'::jsonb)
            from jsonb_each(coalesce(p_std, '{}'::jsonb)) e);
$$;
revoke all on function customer.answers_with_clean(jsonb, jsonb) from public, anon, authenticated;

create or replace function customer.refresh_client_answers(p_client_id uuid)
returns void language sql security definer set search_path = '' as $function$
  insert into customer.client_answers (client_id, tenant_id, answers, updated_at)
  select c.id, c.tenant_id, customer.answers_with_clean((
           select jsonb_object_agg(w.field_key, w.value) from (
             select distinct on (v.field_key) v.field_key, v.value
               from customer.client_field_values v join customer.sources s on s.source = v.source
              where v.client_id = c.id
              order by v.field_key, s.source_rank desc, v.observed_at desc, v.created_at desc, v.id) w where btrim(w.value) <> ''), c.std_values), now()
    from customer.clients c where c.id = p_client_id
  on conflict (client_id) do update set answers = excluded.answers, updated_at = now()
   where customer.client_answers.answers is distinct from excluded.answers;
$function$;

create or replace function customer.rebuild_client_answers()
returns integer language plpgsql security definer set search_path = '' as $function$
declare v_rows integer;
begin
  insert into customer.client_answers (client_id, tenant_id, answers, updated_at)
  select c.id, c.tenant_id, customer.answers_with_clean(x.answers, c.std_values), now()
    from (select w.client_id, jsonb_object_agg(w.field_key, w.value) filter (where btrim(w.value) <> '') as answers
            from (select distinct on (v.client_id, v.field_key) v.client_id, v.field_key, v.value
                    from customer.client_field_values v join customer.sources s on s.source = v.source
                   order by v.client_id, v.field_key, s.source_rank desc, v.observed_at desc, v.created_at desc, v.id) w
           group by w.client_id) x
    join customer.clients c on c.id = x.client_id and c.merged_into_client_id is null
  on conflict (client_id) do update set answers = excluded.answers, updated_at = now()
   where customer.client_answers.answers is distinct from excluded.answers;
  get diagnostics v_rows = row_count;
  -- Customers whose last answer went away.
  update customer.client_answers a set answers = '{}'::jsonb, updated_at = now()
   where a.answers <> '{}'::jsonb and not exists (select 1 from customer.client_field_values v where v.client_id = a.client_id)
     and not exists (select 1 from customer.clients c where c.id = a.client_id and coalesce(c.std_values, '{}'::jsonb) <> '{}'::jsonb);
  perform customer.discover_answer_fields();
  return v_rows;
end $function$;

-- 7. The gradual reindex: queue only (small rows); clients with a worked-out place first ---------------------
insert into customer.search_queue (client_id, priority)
select id, case when std_status::text like '%derived%' or std_status::text like '%cross_field%' then 7 else 9 end
  from customer.clients_all c where archived_at is null and merged_into_client_id is null
   and not exists (select 1 from customer.search_queue q where q.client_id = c.id);
update customer.search_state
   set backfill_total = (select count(*) from customer.search_queue where priority >= 7), backfill_started_at = now(), backfill_done_at = null;
