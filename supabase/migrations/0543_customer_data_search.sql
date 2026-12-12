-- 0543: two searches (owner 2026-12-12).
--
-- 1. "Search customers" finds people again, as before but better: a customer, family or
--    referral code, a phone number (whole or 5+ digits of it), or a name (any word of
--    any name the customer was ever written with, as typed so far: "meh" finds
--    "Asha Mehta").
-- 2. "Search all data" finds every customer tied to what is typed, anywhere in the data
--    (0541's index: current and earlier values, calls and visits, remarks, every sheet
--    column). It starts from two letters and does not need the exact word:
--      - every word that starts with the text ("ul": ulhasnagar, ulwe, ...),
--      - every similar spelling of it (ulashnagar, ullasnagar, ualhasnagar, ...),
--      - every cleaned value whose name or spelling starts with it, with the values
--        under it (areas of a town) and the PIN codes most of its customers have.
--    Each spelling found is listed with its customers, and any can be left out.
--    Several terms can be chosen; a customer matching any of them is shown once.
-- The list, the Customer table and exports read the same two searches.

-- 1. The word list counts customers and grows as customers are indexed ---------------
create index search_words_first_len_idx on customer.search_words (left(word, 1), length(word));
comment on column customer.search_words.n is 'Customers whose facts hold the word (0 = not counted yet; recounted in the background).';

-- PIN codes and the town most of their customers live in (worked out from the data itself).
create table customer.search_pin_places (
  pincode text primary key,
  value_id uuid not null,
  customers integer not null,
  share numeric not null
);
alter table customer.search_pin_places enable row level security;
revoke all on customer.search_pin_places from public, anon, authenticated;

create or replace function public.customer_search_words_rebuild() returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  create temporary table if not exists search_words_new (word text primary key, n integer not null) on commit drop;
  truncate search_words_new;
  insert into search_words_new
  select w, count(distinct f.client_id) from customer.search_facts_all f, unnest(tsvector_to_array(f.words)) w
   where f.book = 'main' and f.field_key is distinct from 'name' and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$'
   group by w;
  delete from customer.search_words;
  insert into customer.search_words select * from search_words_new;
  get diagnostics v_n = row_count;
  -- A PIN code belongs to the town at least half of its customers (5 or more) live in.
  delete from customer.search_pin_places;
  insert into customer.search_pin_places (pincode, value_id, customers, share)
  select pincode, value_id, n, share from (
    select x.pincode, customer.ref_by_code(x.code) as value_id, x.n, x.n::numeric / sum(x.n) over (partition by x.pincode) as share,
           row_number() over (partition by x.pincode order by x.n desc) as rk
      from (select btrim(c.pincode) as pincode, code, count(*) as n
              from customer.clients_all c, unnest(customer.search_codes(c.std_codes -> 'city')) code
             where c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null and btrim(c.pincode) ~ '^[1-9][0-9]{5}$'
             group by 1, 2) x) t
   where rk = 1 and n >= 5 and share >= 0.5 and value_id is not null;
  update customer.search_state set words_built_at = now();
  return v_n;
end $$;
revoke all on function public.customer_search_words_rebuild() from public, anon, authenticated;

-- New words become searchable as soon as their customer is indexed (counted at the next recount).
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.search_build(uuid[])'::regprocedure) into v_def;
  v_old := $o$  get diagnostics v_n = row_count;
  delete from customer.search_queue where client_id = any (p_ids);$o$;
  v_new := $n$  get diagnostics v_n = row_count;
  -- 0543: new words join the word list at once (counted at the next recount).
  insert into customer.search_words (word, n)
  select distinct w, 0 from customer.search_facts_all f, unnest(tsvector_to_array(f.words)) w
   where f.client_id = any (p_ids) and f.field_key is distinct from 'name' and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$'
  on conflict (word) do nothing;
  delete from customer.search_queue where client_id = any (p_ids);$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0543: search_build tail not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- The recount runs every 15 minutes when due: first build pending, finished since the last count, or a day old.
create function public.customer_search_words_refresh() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s customer.search_state;
begin
  if not pg_try_advisory_xact_lock(hashtext('customer_search_words_refresh')) then return jsonb_build_object('skipped', 'busy'); end if;
  select * into s from customer.search_state;
  if s.words_built_at is null or s.words_built_at < now() - interval '1 day'
     or (s.backfill_done_at is not null and s.backfill_done_at > s.words_built_at) then
    return jsonb_build_object('words', public.customer_search_words_rebuild());
  end if;
  return jsonb_build_object('skipped', 'fresh');
end $$;
revoke all on function public.customer_search_words_refresh() from public, anon, authenticated;

update customer.search_state set words_built_at = null;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-search-words';
    perform cron.schedule('customer-search-words', '7-59/15 * * * *', $j$set statement_timeout = '14min'; select public.customer_search_words_refresh();$j$);
  end if;
end $$;

-- 2. People search ---------------------------------------------------------------------
-- Codes and phone numbers exactly, 5+ digits of a number, or any word of any name as typed so far.
create function customer.search_name_query(p text) returns tsquery
language sql immutable set search_path = ''
as $$
  select case when customer.search_text(p) is not null then
    to_tsquery('simple', (select string_agg(quote_literal(w) || ':*', ' & ') from regexp_split_to_table(customer.search_text(p), ' ') w where w <> '')) end;
$$;

create or replace function customer.search_client_ids(p_q text, p_scopes text[] default null, p_possible boolean default false)
returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_q, '')); v_code text := upper(btrim(coalesce(p_q, ''))); v_phone text; v_digits text;
  v_tenant uuid := public.current_tenant_id(); v_ids uuid[];
begin
  if v_q = '' then return null; end if;
  if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); v_digits := regexp_replace(v_q, '\D', '', 'g'); end if;
  select coalesce(array_agg(distinct id), '{}') into v_ids from (
    select c.id from customer.clients c where c.tenant_id = v_tenant and (c.client_code = v_code or c.referral_code = v_code)
    union all
    select c.id from customer.households h join customer.clients c on c.household_id = h.id where h.tenant_id = v_tenant and h.household_code = v_code
    union all
    select i.client_id from customer.client_identifiers i where i.tenant_id = v_tenant and i.id_type in ('sheet_client_id', 'sheet_family_id') and i.value = v_code
    union all
    select p.client_id from customer.client_phones p where v_phone is not null and p.tenant_id = v_tenant and p.phone = v_phone
  ) s;
  if cardinality(v_ids) > 0 then return v_ids; end if;
  if v_digits is not null then
    -- Part of a number: 5 or more digits anywhere in one of the customer's numbers.
    if length(v_digits) >= 5 then
      select coalesce(array_agg(distinct p.client_id), '{}') into v_ids from customer.client_phones p
       where p.tenant_id = v_tenant and p.phone like '%' || v_digits || '%';
    end if;
    return v_ids;
  end if;
  if v_code ~ '^MK(C|F|REF|V)-' then return v_ids; end if;
  -- Names: every word typed is the start of a word of a name the customer was ever written with.
  select coalesce(array_agg(distinct x), '{}') into v_ids from (
    select f.client_id as x from customer.search_facts f
     where f.field_key = 'name' and f.words @@ customer.search_name_query(v_q)
    union all
    select n.client_id from customer.client_names n
     where length(customer.name_key(v_q)) >= 2 and n.tenant_id = v_tenant and n.name_key like customer.name_key(v_q) || '%'
  ) s;
  return v_ids;
end $$;
revoke all on function customer.search_client_ids(text, text[], boolean) from public, anon, authenticated;

-- 3. Data search -------------------------------------------------------------------------
-- Everything except people's names (the people search finds those).
-- The words in the index that start with the text, and the similar spellings of it.
create function customer.search_like_words(p_text text) returns table (word text, how text, customers integer)
language sql stable set search_path = ''
as $$
  with t as (select customer.search_text(p_text) as k)
  select s.word, case when s.word = t.k then 'exact' else 'starts' end, s.n
    from t, customer.search_words s
   where t.k !~ ' ' and length(t.k) >= 2 and s.word like t.k || '%'
  union
  -- Similar spellings: close by letter groups (trigram 0.4+), or one or two letters typed, missed or swapped
  -- (edit distance 1 for words up to 7 letters, 2 from 8) with the same first letter.
  select s.word, 'similar', s.n
    from t, customer.search_words s
   where t.k !~ ' ' and length(t.k) >= 4 and s.word not like t.k || '%'
     and ((s.word operator(extensions.%) t.k and extensions.similarity(s.word, t.k) >= 0.4 and abs(length(s.word) - length(t.k)) <= 3)
       or (left(s.word, 1) = left(t.k, 1) and length(s.word) between length(t.k) - 2 and length(t.k) + 2
           and extensions.levenshtein(s.word, t.k) <= case when length(t.k) >= 8 then 2 else 1 end));
$$;

-- Cleaned values whose name or spelling starts with the text (any list).
create function customer.search_like_values(p_text text) returns table (value_id uuid, domain text)
language sql stable set search_path = ''
as $$
  with t as (select customer.std_key(p_text) as k)
  select distinct v.id, v.domain from t, customer.ref_values v
   where length(t.k) >= 2 and v.active and (customer.std_key(v.label) like t.k || '%'
         or exists (select 1 from customer.ref_aliases a where a.value_id = v.id and a.alias_key like t.k || '%'));
$$;

-- Customers matching any of the chosen terms, each once, with the best level and the kinds of fact that matched.
-- A term: {"q": text, "mode": "like" (default) | "word" | "value", "value": code (mode value), "exclude": [words], "similar": true|false}.
create function customer.search_data_match(p_terms jsonb, p_scopes text[] default null)
returns table (client_id uuid, level text, scopes text[])
language plpgsql stable security definer set search_path = ''
as $$
declare
  t jsonb; v_q text; v_text text; v_mode text; v_exclude text[]; v_similar boolean;
  v_confirmed text[] := '{}'; v_similar_words text[] := '{}'; v_prefix tsquery; v_phrase tsquery;
  v_value_ids uuid[] := '{}'; v_codes text[] := '{}'; v_child_codes text[] := '{}'; v_pins text[] := '{}'; v_names tsquery;
  q_confirmed tsquery; q_similar tsquery; q_pins tsquery;
  v_sens boolean := public.has_permission('customers.view_sensitive');
begin
  if jsonb_typeof(p_terms) <> 'array' or jsonb_array_length(p_terms) = 0 then return; end if;
  if jsonb_array_length(p_terms) > 20 then raise exception 'Choose up to 20 search terms' using errcode = '22023'; end if;
  for t in select x from jsonb_array_elements(p_terms) x loop
    v_q := btrim(coalesce(t ->> 'q', ''));
    v_mode := coalesce(t ->> 'mode', 'like');
    v_exclude := case when jsonb_typeof(t -> 'exclude') = 'array' then array(select customer.search_text(x) from jsonb_array_elements_text(t -> 'exclude') x) else '{}' end;
    v_similar := coalesce((t ->> 'similar')::boolean, true);
    if v_mode = 'value' then
      v_value_ids := v_value_ids || coalesce((select array[customer.ref_by_code(t ->> 'value')] where customer.ref_by_code(t ->> 'value') is not null), '{}');
      continue;
    end if;
    -- A phone number, however typed: its normalised form (sheets carry it beside any number, 0542).
    if v_q ~ '^[+0-9 ()-]+$' and customer.normalize_phone(v_q) is not null then
      v_confirmed := v_confirmed || customer.normalize_phone(v_q);
      continue;
    end if;
    v_text := customer.search_query_text(v_q);
    if v_text is null or length(v_text) < 2 then continue; end if;
    if v_mode = 'word' then
      v_confirmed := v_confirmed || v_text;
      continue;
    end if;
    if v_text ~ ' ' then
      -- Several words: all of them, the last as typed so far.
      v_phrase := coalesce(v_phrase || customer.search_name_query(v_text), customer.search_name_query(v_text));
    else
      v_confirmed := v_confirmed || array(select w.word from customer.search_like_words(v_text) w where w.how in ('exact', 'starts') and w.word <> all (v_exclude));
      if cardinality(v_exclude) = 0 then
        v_prefix := coalesce(v_prefix || to_tsquery('simple', quote_literal(v_text) || ':*'), to_tsquery('simple', quote_literal(v_text) || ':*'));
      end if;
      if v_similar then
        v_similar_words := v_similar_words || array(select w.word from customer.search_like_words(v_text) w where w.how = 'similar' and w.word <> all (v_exclude));
      end if;
    end if;
    v_value_ids := v_value_ids || array(select l.value_id from customer.search_like_values(v_q) l);
  end loop;

  -- Cleaned values: their own code (confirmed), the values under them (related), their names and spellings in any text,
  -- and the PIN codes most of their customers have (related).
  if cardinality(v_value_ids) > 0 then
    select coalesce(array_agg(distinct customer.ref_code(x)), '{}') into v_codes from unnest(v_value_ids) x;
    select coalesce(array_agg(distinct customer.ref_code(c)), '{}') into v_child_codes
      from unnest(v_value_ids) x cross join lateral unnest(coalesce(customer.ref_with_children(x), '{}')) c where c <> all (v_value_ids);
    select string_agg(distinct format('(%s)', phraseto_tsquery('simple', k)::text), ' | ')::tsquery into v_names
      from (select customer.search_text(a.alias) as k from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
             where a.value_id = any (v_value_ids) and v.domain = 'place'
            union select customer.search_text(v.label) from customer.ref_values v where v.id = any (v_value_ids) and v.domain = 'place') n
     where k is not null and length(k) >= 3;
    select coalesce(array_agg(distinct p.pincode), '{}') into v_pins from customer.search_pin_places p
     where p.value_id = any (v_value_ids) or p.value_id in (select c from unnest(v_value_ids) x cross join lateral unnest(coalesce(customer.ref_with_children(x), '{}')) c);
  end if;

  select string_agg(quote_literal(w), ' | ')::tsquery into q_confirmed from (select distinct w from unnest(v_confirmed) w where w <> '') s;
  select string_agg(quote_literal(w), ' | ')::tsquery into q_similar from (select distinct w from unnest(v_similar_words) w where w <> '' and w <> all (v_confirmed)) s;
  select string_agg(quote_literal(w), ' | ')::tsquery into q_pins from unnest(v_pins) w;

  return query
  with hits as (
    select f.client_id, 'confirmed'::text as level, f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and q_confirmed is not null and f.words @@ q_confirmed and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and v_prefix is not null and f.words @@ v_prefix and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and v_phrase is not null and f.words @@ v_phrase and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and cardinality(v_codes) > 0 and f.ref_codes <> '{}' and f.ref_codes && v_codes and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'confirmed', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and v_names is not null and f.words @@ v_names and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'related', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and cardinality(v_child_codes) > 0 and f.ref_codes <> '{}' and f.ref_codes && v_child_codes and (f.restricted is null or v_sens)
    union all
    select f.client_id, 'related', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and q_pins is not null and f.words @@ q_pins
    union all
    select f.client_id, 'similar', f.scope from customer.search_facts f
     where f.field_key is distinct from 'name' and q_similar is not null and f.words @@ q_similar and (f.restricted is null or v_sens)
  ), kept as (select h.* from hits h where p_scopes is null or h.scope = any (p_scopes))
  select k.client_id,
         (array['confirmed', 'related', 'similar'])[min(array_position(array['confirmed', 'related', 'similar'], k.level))],
         array_agg(distinct k.scope)
    from kept k group by k.client_id;
end $$;
revoke all on function customer.search_data_match(jsonb, text[]) from public, anon, authenticated;

create function customer.search_data_client_ids(p_terms jsonb, p_scopes text[] default null) returns uuid[]
language sql stable security definer set search_path = ''
as $$ select coalesce(array_agg(m.client_id), '{}') from customer.search_data_match(p_terms, p_scopes) m; $$;
revoke all on function customer.search_data_client_ids(jsonb, text[]) from public, anon, authenticated;

create function customer.search_has_terms(p jsonb) returns boolean
language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(p) = 'array' then jsonb_array_length(p) > 0 else false end; $$;

-- 4. The list, the table and exports read both searches -------------------------------------
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('public.customer_list(jsonb, integer, integer)'::regprocedure) into v_def;
  v_old := $o$    v_ids := customer.search_client_ids(v_q, customer.search_scopes(f -> 'search_scopes'), coalesce((f ->> 'search_possible')::boolean, false));
  end if;$o$;
  v_new := $n$    v_ids := customer.search_client_ids(v_q);
  end if;
  -- 0543: "Search all data": customers tied to any chosen term, narrowed by the people search when both are used.
  if customer.search_has_terms(f -> 'data') then
    v_ids := case when v_ids is null then customer.search_data_client_ids(f -> 'data', customer.search_scopes(f -> 'search_scopes'))
                  else array(select unnest(v_ids) intersect select unnest(customer.search_data_client_ids(f -> 'data', customer.search_scopes(f -> 'search_scopes')))) end;
  end if;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0543: customer_list search block not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

do $$
declare v_def text; v_old text; v_new text; v_old2 text; v_new2 text;
begin
  select pg_get_functiondef('customer.table_where(jsonb)'::regprocedure) into v_def;
  v_old := $o$    v_where := v_where || format(' and c.id = any ((select customer.search_client_ids(%L, %L::text[], %L))::uuid[])',
      v_q, customer.search_scopes(r -> 'search_scopes'), coalesce((r ->> 'search_possible')::boolean, false));
  end if;$o$;
  v_new := $n$    v_where := v_where || format(' and c.id = any ((select customer.search_client_ids(%L))::uuid[])', v_q);
  end if;
  -- 0543: "Search all data", as the list reads it.
  if customer.search_has_terms(r -> 'data') then
    v_where := v_where || format(' and c.id = any ((select customer.search_data_client_ids(%L::jsonb, %L::text[]))::uuid[])',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'));
  end if;$n$;
  v_old2 := $o$customer.filter_mentions(r -> 'filter', 'data_problems') and v_q = '' then$o$;
  v_new2 := $n$customer.filter_mentions(r -> 'filter', 'data_problems') and v_q = '' and not customer.search_has_terms(r -> 'data') then$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0543: table_where search block not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2) <> 1 then raise exception '0543: table_where data problems rule not found once'; end if;
  execute replace(replace(v_def, v_old, v_new), v_old2, v_new2);
end $$;

-- 5. What the data search box offers ------------------------------------------------------
-- As you type: the words that start with the text and similar spellings (with their customers), and the cleaned values.
create function public.customer_search_data_suggest(p_text text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_text text := btrim(coalesce(p_text, '')); v_state jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if length(v_text) > 120 then raise exception 'Type at most 120 characters' using errcode = '22023'; end if;
  select jsonb_build_object('total', backfill_total, 'left', (select count(*) from customer.search_queue), 'done_at', backfill_done_at, 'words_at', words_built_at)
    into v_state from customer.search_state;
  return jsonb_build_object(
    'text', v_text,
    'words', coalesce((select jsonb_agg(jsonb_build_object('word', w.word, 'how', w.how, 'customers', nullif(w.customers, 0)) order by w.how = 'similar', w.customers desc, w.word)
                         from (select * from customer.search_like_words(v_text) order by how = 'similar', customers desc, word limit 14) w), '[]'),
    'values', coalesce((select jsonb_agg(jsonb_build_object('code', r.domain || ':' || r.code, 'label', r.label, 'domain', r.domain, 'kind', r.kind) order by r.domain = 'place' desc, r.label)
                          from (select v.* from customer.search_like_values(v_text) l join customer.ref_values v on v.id = l.value_id order by v.label limit 8) r), '[]'),
    'index', v_state);
end $$;
revoke all on function public.customer_search_data_suggest(text) from public, anon;
grant execute on function public.customer_search_data_suggest(text) to authenticated;

-- Every spelling one "like" term reaches, with its customers, so any can be left out.
create function public.customer_search_data_words(p_text text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('word', w.word, 'how', w.how, 'customers', nullif(w.customers, 0)) order by w.how = 'similar', w.customers desc, w.word)
                     from (select * from customer.search_like_words(p_text) order by how = 'similar', customers desc, word limit 400) w), '[]');
end $$;
revoke all on function public.customer_search_data_words(text) from public, anon;
grant execute on function public.customer_search_data_words(text) to authenticated;

-- Exact counts for the chosen terms: customers, per kind of fact and per level, and how many have a data problem.
create function public.customer_search_data_counts(p_terms jsonb, p_franchise text default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_tenant uuid; v_view uuid[]; v_out jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  with m as (
    select x.level, x.scopes, (c.data_problems <> '{}' and c.data_review is distinct from 'main') as problem
      from customer.search_data_match(p_terms, null) x join customer.clients c on c.id = x.client_id
     where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null
       and (v_view is null or c.franchise_group_id = any (v_view))
  )
  select jsonb_build_object(
    'total', count(*),
    'by_scope', jsonb_build_object(
      'current', count(*) filter (where 'current' = any (scopes)), 'earlier', count(*) filter (where 'earlier' = any (scopes)),
      'event', count(*) filter (where 'event' = any (scopes)), 'remark', count(*) filter (where 'remark' = any (scopes)),
      'sheet', count(*) filter (where 'sheet' = any (scopes))),
    'by_level', jsonb_build_object('confirmed', count(*) filter (where level = 'confirmed'), 'related', count(*) filter (where level = 'related'),
                                   'similar', count(*) filter (where level = 'similar')),
    'data_problems', count(*) filter (where problem))
    into v_out from m;
  return v_out;
end $$;
revoke all on function public.customer_search_data_counts(jsonb, text) from public, anon;
grant execute on function public.customer_search_data_counts(jsonb, text) to authenticated;

-- Why each shown customer matched the chosen terms.
create function public.customer_search_data_why(p_terms jsonb, p_codes text[], p_scopes jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_scopes text[] := customer.search_scopes(p_scopes); v_sens boolean := public.has_permission('customers.view_sensitive');
  v_words text[]; v_out jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if coalesce(cardinality(p_codes), 0) > 100 then raise exception 'Ask for up to 100 customers' using errcode = '22023'; end if;
  if not customer.search_has_terms(p_terms) then return '{}'::jsonb; end if;
  v_tenant := public.current_tenant_id();
  -- The words each term reaches (typed text, starting words, similar spellings, cleaned value names), minus left-out ones.
  select coalesce(array_agg(distinct w), '{}') into v_words from (
    select customer.search_query_text(x ->> 'q') as w from jsonb_array_elements(p_terms) x
    union all
    select l.word from jsonb_array_elements(p_terms) x cross join lateral customer.search_like_words(x ->> 'q') l
     where coalesce(x ->> 'mode', 'like') = 'like' and (l.how <> 'similar' or coalesce((x ->> 'similar')::boolean, true))
       and not (jsonb_typeof(x -> 'exclude') = 'array' and (x -> 'exclude') ? l.word)
    union all
    select customer.search_text(v.label) from jsonb_array_elements(p_terms) x join customer.ref_values v on v.domain || ':' || v.code = x ->> 'value'
  ) s where w is not null;

  with c as (
    select cl.id, cl.client_code, m.level from customer.clients cl join customer.search_data_match(p_terms, v_scopes) m on m.client_id = cl.id
     where cl.tenant_id = v_tenant and cl.client_code = any (p_codes) and customer.franchise_visible(cl.franchise_group_id)
  ), facts as (
    select c.client_code, c.level, f.scope, f.field_key, f.value, f.sources, f.observed_at, f.source_row,
           row_number() over (partition by c.client_code order by array_position(array['current', 'earlier', 'event', 'remark', 'sheet'], f.scope), f.observed_at desc nulls last) as rn
      from c join customer.search_facts f on f.client_id = c.id
     where (f.restricted is null or v_sens) and (v_scopes is null or f.scope = any (v_scopes))
       and exists (select 1 from unnest(tsvector_to_array(f.words)) fw where fw = any (v_words) or exists (select 1 from unnest(v_words) vw where length(vw) >= 2 and fw like vw || '%'))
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
                         where r.id = source_row and e.key !~* '(recording|url|link|call ?id|unique id|^id$)'
                           and exists (select 1 from unnest(tsvector_to_array(customer.search_vector(e.value))) ew
                                        where ew = any (v_words) or exists (select 1 from unnest(v_words) vw where length(vw) >= 2 and ew like vw || '%')))
                      else left(value, 160) end,
             'source', (select string_agg(coalesce(s.label, x), ', ') from unnest(sources) x left join customer.sources s on s.source = x),
             'at', observed_at) order by rn)) as lines
      from facts where rn <= 4 group by client_code) t;
  return v_out;
end $$;
revoke all on function public.customer_search_data_why(jsonb, text[], jsonb) from public, anon;
grant execute on function public.customer_search_data_why(jsonb, text[], jsonb) to authenticated;
