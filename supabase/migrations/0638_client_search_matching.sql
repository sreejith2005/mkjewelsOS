-- 0638: one matching function that carries its own proof (owner 2026-12-26).
-- customer.search_data_hits returns one row per matching fact; the list, the table, exports, the counts and
-- "why" all read it, so a client without a proof row cannot be returned.

-- 1. "Not the same": a spelling the company says is another word -------------------------------------------
create table customer.search_word_rejections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  typed text not null check (length(typed) between 2 and 60),
  rejected text not null check (length(rejected) between 2 and 60),
  created_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  undone_by uuid references public.user_profiles(id) on delete set null,
  undone_at timestamptz
);
create unique index search_word_rejections_active_idx on customer.search_word_rejections (tenant_id, typed, rejected) where undone_at is null;
alter table customer.search_word_rejections enable row level security;
revoke all on customer.search_word_rejections from public, anon, authenticated;

-- 2. Which words a typed word reaches ----------------------------------------------------------------------
create index ref_aliases_joined_idx on customer.ref_aliases (replace(alias_key, ' ', ''));
create index ref_values_joined_idx on customer.ref_values (replace(customer.std_key(label), ' ', ''));
create index ref_aliases_start_idx on customer.ref_aliases (alias_key collate "C");
create index ref_values_start_idx on customer.ref_values (customer.std_key(label) collate "C");

/** Cleaned values whose name or other name starts with the text (as 0543), read through the indexes above. */
create or replace function customer.search_like_values(p_text text) returns table (value_id uuid, domain text)
language sql stable set search_path = '' as $$
  with t as materialized (select customer.std_key(p_text) as k)
  select v.id, v.domain from t join customer.ref_values v on customer.std_key(v.label) collate "C" >= t.k and customer.std_key(v.label) collate "C" < t.k || '~' where length(t.k) >= 2 and v.active
  union
  select v.id, v.domain from t join customer.ref_aliases a on a.alias_key collate "C" >= t.k and a.alias_key collate "C" < t.k || '~' join customer.ref_values v on v.id = a.value_id and v.active where length(t.k) >= 2;
$$;

/** Cleaned values with exactly this name or other name ("ahmed nagar" is "ahmednagar"). */
create function customer.search_named_values(p_text text) returns table (value_id uuid, domain text)
language sql stable set search_path = '' as $$
  with t as (select replace(customer.std_key(p_text), ' ', '') as k)
  select v.id, v.domain from t join customer.ref_values v on replace(customer.std_key(v.label), ' ', '') = t.k where v.active and length(t.k) >= 2
  union
  select v.id, v.domain from t join customer.ref_aliases a on replace(a.alias_key, ' ', '') = t.k join customer.ref_values v on v.id = a.value_id and v.active where length(t.k) >= 2;
$$;

/**
 * The words of the data a typed word reaches. exact, starts, similar (the edit-distance rule of
 * customer.search_spelling). auto = false: offered only, because a short word collides with ordinary words.
 * The trigram index only fetches candidates; it never accepts one.
 */
drop function customer.search_like_words(text);
create function customer.search_like_words(p_text text)
returns table (word text, how text, customers integer, auto boolean)
language plpgsql stable set search_path = '' as $$
declare k text := replace(customer.search_text(p_text), ' ', ''); v_single boolean := customer.search_text(p_text) !~ ' '; v_values uuid[]; v_tenant uuid := public.current_tenant_id();
begin
  if k is null or length(k) < 2 then return; end if;
  if v_single then
    return query select s.word, case when s.word = k then 'exact' else 'starts' end, s.n, true from customer.search_words s where s.word like k || '%';
  else
    return query select s.word, 'similar'::text, s.n, true from customer.search_words s where s.word = k;
  end if;
  if length(k) < 4 or k !~ '^[a-z]+$' then return; end if;
  v_values := array(select v.value_id from customer.search_named_values(k) v);
  return query
  select c.word, 'similar'::text, c.n, c.verdict = 1 from (
    select s.word, s.n, customer.search_spelling(k, s.word) as verdict from customer.search_words s
     where (s.word operator(extensions.%) k or (left(s.word, 1) = left(k, 1) and length(s.word) between length(k) - 2 and length(k) + 2))
       and (not v_single or s.word not like k || '%')) c
   where c.verdict > 0
     and not exists (select 1 from customer.search_word_rejections r where r.tenant_id = v_tenant and r.typed = k and r.rejected = c.word and r.undone_at is null)
     -- Itself the name of a different known value: another place or word, not a misspelling.
     and (cardinality(v_values) = 0
          or not exists (select 1 from customer.search_named_values(c.word))
          or exists (select 1 from customer.search_named_values(c.word) nv where nv.value_id = any (v_values)));
end $$;

/** A typed word written apart in the data: "ahmednagar" as "ahmed nagar". */
create function customer.search_split_words(p_word text) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(left(p_word, i) || ' ' || substr(p_word, i + 1)), '{}')
    from generate_series(3, length(p_word) - 3) i
   where length(p_word) >= 7 and p_word ~ '^[a-z]+$'
     and exists (select 1 from customer.search_words w where w.word = left(p_word, i))
     and exists (select 1 from customer.search_words w where w.word = substr(p_word, i + 1));
$$;

create function customer.search_any(p_phrases text[]) returns tsquery
language sql immutable set search_path = '' as $$
  select string_agg(format('(%s)', phraseto_tsquery('simple', p)::text), ' | ')::tsquery from (select distinct p from unnest(p_phrases) p where p ~ '[a-z0-9]') x;
$$;

/** Ways a remark says it about the person: "he is a CA", "profession: doctor", "works as an architect". */
create function customer.search_person_remark(p_phrases text[]) returns tsquery
language sql immutable set search_path = '' as $$
  with p as (select format('(%s)', customer.search_any(p_phrases)::text) as q where customer.search_any(p_phrases) is not null),
  art as (select '(''a'' | ''an'' | ''the'')' as a, '(''he'' | ''she'' | ''they'' | ''client'' | ''customer'' | ''sir'' | ''madam'' | ''husband'' | ''wife'' | ''father'' | ''mother'' | ''son'' | ''daughter'' | ''brother'' | ''sister'')' as who,
                 '(''is'' | ''was'')' as cop, '(''profession'' | ''occupation'')' as prof, '(''works'' | ''working'' | ''work'')' as work)
  select format('%2$s <-> %3$s <-> %1$s | %2$s <-> %3$s <-> %4$s <-> %1$s | %5$s <-> %1$s | %5$s <-> %3$s <-> %1$s | %5$s <-> %3$s <-> %4$s <-> %1$s | %6$s <-> ''as'' <-> %1$s | %6$s <-> ''as'' <-> %4$s <-> %1$s | %1$s <-> ''by'' <-> ''profession''',
                q, who, cop, a, prof, work)::tsquery from p, art;
$$;

/** This company's own name as it is written in the data ("mk jewels", "mk jewellers"), never a client's occupation. */
create function customer.search_own_name() returns text
language sql stable security definer set search_path = '' as $$
  select '\m' || regexp_replace(customer.std_key(name), 'jewel[a-z]*$', 'jew[a-z]*') || '\M' from public.tenants where id = public.current_tenant_id();
$$;

/**
 * An occupation word in a name. strong: a trade word anywhere, or a title (up to 4 letters: CA, Dr, Adv) as a separate
 * word at the start. possible: a title elsewhere. null: only in this company's own name.
 */
create function customer.search_name_role(p_name text, p_words text[], p_own text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(customer.search_text(p_name), ''), coalesce(p_own, '\mzzzz\M'), ' ', 'g'); v_long text; v_short text;
begin
  select string_agg(w, '|') filter (where length(w) > 4), string_agg(w, '|') filter (where length(w) <= 4) into v_long, v_short from unnest(p_words) w;
  if v_long is not null and v ~ ('\m(' || v_long || ')\M') then return 'strong'; end if;
  if v_short is null or v !~ ('\m(' || v_short || ')\M') then return null; end if;
  if v ~ ('^\s*((mr|mrs|ms|miss|smt|shri|sri|shree|late) )?(' || v_short || ')\M') then return 'strong'; end if;
  return 'possible';
end $$;

-- 3. The plan: what each term asks for, strongest first ----------------------------------------------------
/**
 * strength: 1 exact, 2 starts, 3 spelling, 4 other name, 5 within, 6 worked out, 7 possible.
 * area: all (every fact), data (every fact but names, or the topic's fields), name (names), remark (remarks about the person),
 * else (the word outside the topic's fields: what "left out" counts).
 */
create function customer.search_plan(p_terms jsonb, p_else boolean default false)
returns table (plan_no integer, term integer, strength smallint, how text, area text, topic text, q tsquery, codes text[], words text[], prefix text, label text, written_only boolean, roles text[])
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  t jsonb; i integer := 0; n integer := 0;
  v_q text; v_text text; v_joined text; v_topic text; v_match text; v_domains text[]; v_exclude text[]; v_include text[]; v_single boolean;
  v_exact text[]; v_plural text[]; v_similar text[]; v_apart text[]; v_starts text[]; v_direct uuid[]; v_prefixed uuid[]; v_children uuid[]; v_pins text[];
  v_occ boolean; v_other text[]; v_kids text[]; v_phone text; v_label text; v_alias_domain text; v_all text[]; val record; v_areas text[]; a text; v_word tsquery; v_part text;
begin
  if jsonb_typeof(p_terms) is distinct from 'array' then return; end if;
  if jsonb_array_length(p_terms) > 20 then raise exception 'Choose up to 20 search terms' using errcode = '22023'; end if;
  for t in select x from jsonb_array_elements(p_terms) x loop
    i := i + 1;
    v_q := btrim(coalesce(t ->> 'q', ''));
    if length(v_q) > 120 then raise exception 'Type at most 120 characters' using errcode = '22023'; end if;
    v_topic := nullif(t ->> 'topic', '');
    if v_topic is not null and not exists (select 1 from customer.search_topics s where s.key = v_topic) then raise exception 'Choose what to look for from the list' using errcode = '22023'; end if;
    v_match := coalesce(t ->> 'match', case when t ->> 'mode' = 'word' then 'exact' else 'broad' end);
    if v_match not in ('broad', 'close', 'exact') then raise exception 'Choose Broad, Close or Exact' using errcode = '22023'; end if;
    v_occ := v_topic = 'occupation';
    continue when p_else and (v_topic is null or coalesce((t ->> 'left_out')::boolean, false));
    select s.ref_domains into v_domains from customer.search_topics s where s.key = v_topic;
    v_exclude := case when jsonb_typeof(t -> 'exclude') = 'array' then array(select customer.search_text(x) from jsonb_array_elements_text(t -> 'exclude') x) else '{}' end;
    v_include := case when jsonb_typeof(t -> 'include') = 'array' then array(select customer.search_text(x) from jsonb_array_elements_text(t -> 'include') x) else '{}' end;
    v_exact := '{}'; v_plural := '{}'; v_similar := '{}'; v_apart := '{}'; v_starts := '{}'; v_direct := '{}'; v_prefixed := '{}'; v_children := '{}'; v_pins := '{}'; v_other := '{}'; v_kids := '{}'; v_label := v_q;
    v_areas := case when v_topic = 'name' then array['name', 'data'] when v_topic is null then array['all'] when v_occ then array['data', 'name'] else array['data'] end;

    -- A phone number, however typed: its normalised form (sheets carry it beside any number, 0542).
    v_phone := case when v_q ~ '^[+0-9 ()-]+$' then customer.normalize_phone(v_q) end;
    if coalesce(t ->> 'mode', 'like') <> 'value' and v_phone is not null then
      continue when p_else;
      n := n + 1;
      return query select n, i, 1::smallint, 'written', 'data', v_topic, phraseto_tsquery('simple', v_phone), '{}'::text[], array[v_phone], null::text, v_q, false, null::text[];
      continue;
    end if;

    if t ->> 'mode' = 'value' then
      v_direct := array(select customer.ref_by_code(t ->> 'value') where customer.ref_by_code(t ->> 'value') is not null);
      continue when cardinality(v_direct) = 0;
      select v.label into v_label from customer.ref_values v where v.id = v_direct[1];
      v_exact := array[customer.search_text(v_label)];
      -- Chosen by typing one of its other names ("CA"): that word is what was asked for too.
      if exists (select 1 from customer.search_named_values(v_q) nv where nv.value_id = v_direct[1]) and customer.search_text(v_q) <> v_exact[1] then v_exact := v_exact || customer.search_text(v_q); end if;
      v_single := false; v_text := v_exact[1];
      if v_match <> 'exact' then v_children := array(select c from unnest(coalesce(customer.ref_with_children(v_direct[1]), '{}')) c where c <> v_direct[1]); end if;
    else
      -- Exact keeps every letter typed; otherwise single letters are dropped and "C.A." is "ca".
      v_text := case when v_match = 'exact' then customer.search_text(v_q) else customer.search_query_text(v_q) end;
      continue when v_text is null or length(v_text) < 2;
      v_single := v_text !~ ' '; v_joined := replace(v_text, ' ', '');
      if v_text <> all (v_exclude) then v_exact := array[v_text]; end if;
      if v_match <> 'exact' then
        -- Singular and plural, spellings, written together or apart.
        if v_single and v_text ~ '^[a-z]{4,}$' then
          v_plural := array(select w.word from customer.search_words w where w.word <> all (v_exclude) and w.word = any (array[v_text || 's', v_text || 'es', regexp_replace(v_text, '([^s])s$', '\1'), regexp_replace(v_text, 'ies$', 'y'), regexp_replace(v_text, 'y$', 'ies')]) and w.word <> v_text);
          if exists (select 1 from customer.search_word_rejections r where r.tenant_id = public.current_tenant_id() and r.typed = v_text and r.rejected = any (v_plural) and r.undone_at is null) then
            v_plural := array(select p from unnest(v_plural) p where not exists (select 1 from customer.search_word_rejections r where r.tenant_id = public.current_tenant_id() and r.typed = v_text and r.rejected = p and r.undone_at is null));
          end if;
        end if;
        v_similar := array(select w.word from customer.search_like_words(v_text) w
                            where w.how = 'similar' and w.word <> all (v_exclude) and w.word <> all (v_plural)
                              and ((w.auto and coalesce((t ->> 'similar')::boolean, true)) or w.word = any (v_include)));
        if coalesce((t ->> 'similar')::boolean, true) then v_apart := array(select x from unnest(customer.search_split_words(v_joined)) x where x <> v_text and x <> all (v_exclude)); end if;
        if v_match = 'broad' then
          v_starts := case when v_single then array(select w.word from customer.search_like_words(v_text) w where w.how = 'starts' and w.word <> all (v_exclude)) else '{}' end;
        end if;
        -- Cleaned values named by the text; in Broad also those whose name only starts with it.
        v_direct := array(select distinct v.value_id from customer.search_named_values(v_q) v where v_topic is null or v.domain = any (v_domains));
        v_children := array(select distinct c from unnest(v_direct) d cross join lateral unnest(coalesce(customer.ref_with_children(d), '{}')) c
                             join customer.ref_values rv on rv.id = c where c <> all (v_direct) and (v_match = 'broad' or rv.domain = 'occupation'));
        if v_match = 'broad' then
          v_prefixed := array(select l.value_id from customer.search_like_values(v_q) l where l.value_id <> all (v_direct) and l.value_id <> all (v_children) and (v_topic is null or l.domain = any (v_domains)));
          v_children := v_children || array(select distinct c from unnest(v_prefixed) d cross join lateral unnest(coalesce(customer.ref_with_children(d), '{}')) c where c <> all (v_prefixed) and c <> all (v_direct) and c <> all (v_children));
        end if;
      end if;
    end if;

    -- Other names, as they may be written in any text: places anywhere, occupations in the occupation evidence only.
    if v_match <> 'exact' then
      select coalesce(array_agg(distinct k), '{}') into v_other from (
        select customer.search_text(al.alias) as k from customer.ref_aliases al join customer.ref_values v on v.id = al.value_id
         where al.value_id = any (v_direct || v_prefixed) and (v.domain = 'place' or (v_occ and v.domain = 'occupation'))
        union select customer.search_text(v.label) from customer.ref_values v where v.id = any (v_direct || v_prefixed) and (v.domain = 'place' or (v_occ and v.domain = 'occupation'))) x
       where k is not null and length(k) >= case when v_occ then 2 else 3 end and k <> all (v_exact) and k <> all (v_similar) and k <> all (v_plural) and k <> all (v_exclude);
      if v_occ then
        select coalesce(array_agg(distinct k), '{}') into v_kids from (
          select al.alias_key as k from customer.ref_aliases al where al.value_id = any (v_children)
          union select customer.std_key(v.label) from customer.ref_values v where v.id = any (v_children)) x where k is not null and length(k) >= 2 and k <> all (v_exact) and k <> all (v_other);
      end if;
      if v_match = 'broad' then
        v_pins := array(select distinct p.pincode from customer.search_pin_places p where p.value_id = any (v_direct || v_prefixed || v_children));
      end if;
    end if;

    if p_else or (v_topic is not null and coalesce((t ->> 'left_out')::boolean, false)) then
      n := n + 1;
      v_all := v_exact || v_plural || v_similar || v_apart;
      if cardinality(v_all) > 0 then
        return query select n, i, 7::smallint, 'elsewhere', 'else', v_topic, customer.search_any(v_all), '{}'::text[], v_all, null::text, v_label, false, null::text[];
      end if;
      continue when p_else;
    end if;

    foreach a in array v_areas loop
      if cardinality(v_exact) > 0 then
        n := n + 1; return query select n, i, 1::smallint, 'written', a, v_topic, customer.search_any(v_exact), '{}'::text[], v_exact, null::text, v_label, v_match = 'exact', case when v_occ and a = 'name' then v_exact end;
      end if;
      continue when v_match = 'exact';
      if cardinality(v_other) > 0 and cardinality(v_direct || v_prefixed) <= 12 then
        -- One row per value, so the proof can name it.
        for val in select v.id, v.label, array(select o from unnest(v_other) o where o = customer.search_text(v.label) or exists (select 1 from customer.ref_aliases al where al.value_id = v.id and customer.search_text(al.alias) = o)) as names
                   from customer.ref_values v where v.id = any (v_direct || v_prefixed) loop
          if cardinality(val.names) > 0 then
            n := n + 1; return query select n, i, 4::smallint, 'another_name', a, v_topic, customer.search_any(val.names), '{}'::text[], val.names, null::text, val.label, false, case when v_occ and a = 'name' then val.names end;
          end if;
        end loop;
      elsif cardinality(v_other) > 0 then
        n := n + 1; return query select n, i, 4::smallint, 'another_name', a, v_topic, customer.search_any(v_other), '{}'::text[], v_other, null::text, v_label, false, case when v_occ and a = 'name' then v_other end;
      end if;
      -- Under Anything a name counts when the word itself is in it; near words in names are a search by name.
      if a = 'all' then a := 'data'; end if;
      if cardinality(v_plural) > 0 then
        n := n + 1; return query select n, i, 3::smallint, 'plural', a, v_topic, customer.search_any(v_plural), '{}'::text[], v_plural, null::text, v_label, false, case when v_occ and a = 'name' then v_plural end;
      end if;
      if cardinality(v_similar) > 0 then
        n := n + 1; return query select n, i, 3::smallint, 'spelling', a, v_topic, customer.search_any(v_similar), '{}'::text[], v_similar, null::text, v_label, false, case when v_occ and a = 'name' then v_similar end;
      end if;
      if cardinality(v_apart) > 0 then
        n := n + 1; return query select n, i, 3::smallint, 'apart', a, v_topic, customer.search_any(v_apart), '{}'::text[], v_apart, null::text, v_label, false, case when v_occ and a = 'name' then v_apart end;
      end if;
      if not v_single and t ->> 'mode' is distinct from 'value' and v_match = 'close' then
        -- Several words close: the phrase, each word in any of its spellings.
        select string_agg(format('(%s)', (select customer.search_any(array[w.w] || array(select l.word from customer.search_like_words(w.w) l where l.how = 'similar' and l.auto and l.word <> all (v_exclude)))::text)), ' <-> ' order by w.o) into v_part
          from regexp_split_to_table(v_text, ' ') with ordinality w(w, o);
        n := n + 1; return query select n, i, 3::smallint, 'spelling', a, v_topic, v_part::tsquery, '{}'::text[], array(select x from unnest(tsvector_to_array(to_tsvector('simple', regexp_replace(v_part, '[^a-z0-9]+', ' ', 'g')))) x), null::text, v_label, false,
                                        case when v_occ and a = 'name' then string_to_array(v_text, ' ') end;
      end if;
      if v_match = 'broad' and t ->> 'mode' is distinct from 'value' then
        if not v_single then
          n := n + 1; return query select n, i, 2::smallint, 'starts', a, v_topic, customer.search_name_query(v_text), '{}'::text[], '{}'::text[], v_text, v_label, false, null::text[];
        elsif cardinality(v_starts) = 0 then
          null; -- Every word of the data is in the word list, so there is nothing else to read.
        elsif cardinality(v_exclude) = 0 then
          n := n + 1; return query select n, i, 2::smallint, 'starts', a, v_topic, to_tsquery('simple', quote_literal(v_text) || ':*'), '{}'::text[], '{}'::text[], v_text, v_label, false, null::text[];
        else
          n := n + 1; return query select n, i, 2::smallint, 'starts', a, v_topic, customer.search_any(v_starts), '{}'::text[], v_starts, null::text, v_label, false, null::text[];
        end if;
      end if;
      if v_occ and cardinality(v_kids) > 0 then
        n := n + 1; return query select n, i, 5::smallint, 'within', a, v_topic, customer.search_any(v_kids), '{}'::text[], v_kids, null::text, v_label, false, case when a = 'name' then v_kids end;
      end if;
    end loop;

    if v_match <> 'exact' then
      if cardinality(v_direct || v_prefixed) > 0 then
        n := n + 1; return query select n, i, 4::smallint, 'another_name', 'data', v_topic, null::tsquery, array(select distinct customer.ref_code(x) from unnest(v_direct || v_prefixed) x), v_exact || v_other, null::text, null::text, false, null::text[];
      end if;
      if cardinality(v_children) > 0 then
        n := n + 1; return query select n, i, 5::smallint, 'within', 'data', v_topic, null::tsquery, array(select distinct customer.ref_code(x) from unnest(v_children) x), '{}'::text[], null::text, null::text, false, null::text[];
      end if;
      if cardinality(v_pins) > 0 then
        n := n + 1; return query select n, i, 5::smallint, 'pin', 'data', v_topic, customer.search_any(v_pins), '{}'::text[], v_pins, null::text, v_label, false, null::text[];
      end if;
      if v_occ then
        -- "jewellery" or "jewels" in a remark is about a product, not the person.
        v_all := array(select x from unnest(v_exact || v_plural || v_similar || v_other || v_kids) x where x !~ '^jw?e?w?e?l+[a-z]*(ry|els)$' and x !~ '^je?we?l+e?r[iy]');
        v_word := customer.search_person_remark(v_all);
        if v_word is not null then
          n := n + 1; return query select n, i, 7::smallint, 'remark', 'remark', v_topic, v_word, '{}'::text[], v_all, null::text, v_label, false, null::text[];
        end if;
      end if;
    end if;
  end loop;
end $$;

-- 4. The matching function --------------------------------------------------------------------------------
/**
 * One row per matching fact: that row is the proof. With p_client_ids only those clients are read (one page);
 * without it no text is read beyond what the match itself needs. p_totals gives the same matches grouped by client
 * and kind of fact (no fact id), for counts and lists of clients.
 */
create function customer.search_data_hits(p_terms jsonb, p_scopes text[] default null, p_client_ids uuid[] default null, p_else boolean default false, p_totals boolean default false)
returns table (client_id uuid, fact_id bigint, scope text, strength smallint, how text, plan_no integer, words text[])
language plpgsql stable security definer rows 50000 set search_path = '' as $$
declare
  p record; v_sql text; v_where text; v_rank text; v_from text;
  v_sens boolean := public.has_permission('customers.view_sensitive'); v_book text := customer.current_book(); v_own text := customer.search_own_name(); v_keys text[]; v_remarks text[];
begin
  if not customer.search_has_terms(p_terms) then return; end if;
  v_remarks := array(select c.key from customer.field_catalog c where 'remark' = any (c.topics));
  for p in select * from customer.search_plan(p_terms, p_else) loop
    v_keys := array(select c.key from customer.field_catalog c where p.topic = any (c.topics)) || case when p.topic = 'event' then array['interaction'] else '{}'::text[] end;
    v_from := 'customer.search_facts_all f';
    v_where := format('f.book = %L', v_book);
    if p_client_ids is not null then v_where := v_where || ' and f.client_id = any ($1)'; end if;
    if p_scopes is not null then v_where := v_where || format(' and f.scope = any (%L::text[])', p_scopes); end if;
    if not v_sens then v_where := v_where || ' and f.restricted is null'; end if;
    if p.how = 'pin' then
      -- Hundreds of PIN codes: looked up one by one, which the index does far faster than one long "or".
      v_where := v_where || format(' and f.words @@ any (%L::tsquery[])', array(select quote_literal(w)::tsquery from unnest(p.words) w));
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
    v_sql := format('select f.client_id, f.id, f.scope, (%s)::smallint, %L::text, %s, %s from %s where %s', v_rank, p.how, p.plan_no,
      case when p_client_ids is null then 'null::text[]'
           else format('array(select w from unnest(tsvector_to_array(f.words)) w where %s)',
             case when p.prefix is not null then format('w like any (%L::text[])', array(select x || '%' from regexp_split_to_table(p.prefix, ' ') x))
                  else format('w = any (%L::text[])', array(select distinct x from unnest(p.words) y cross join lateral regexp_split_to_table(y, ' ') x)) end) end, v_from, v_where);
    if p_totals then v_sql := format('select f.client_id, null::bigint, f.scope, min(%s)::smallint, %L::text, %s, null::text[] from %s where %s group by f.client_id, f.scope', v_rank, p.how, p.plan_no, v_from, v_where); end if;
    if p_client_ids is null then return query execute v_sql; else return query execute v_sql using p_client_ids; end if;
  end loop;
end $$;

create function customer.search_strength_key(p smallint) returns text language sql immutable set search_path = '' as $$
  select (array['exact', 'starts', 'spelling', 'other_name', 'within', 'worked_out', 'possible'])[p]; $$;
create function customer.search_strengths(p jsonb) returns text[] language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0 then
    array(select x from jsonb_array_elements_text(p) x where x in ('exact', 'starts', 'spelling', 'other_name', 'within', 'worked_out', 'possible')) end; $$;

drop function customer.search_data_match(jsonb, text[]);
create function customer.search_data_match(p_terms jsonb, p_scopes text[] default null, p_strengths text[] default null)
returns table (client_id uuid, level text, scopes text[], strength smallint)
language sql stable security definer set search_path = '' as $$
  select m.client_id, case when m.strength <= 2 or m.strength in (4, 6) then 'confirmed' when m.strength = 3 then 'similar' when m.strength = 5 then 'related' else 'possible' end, m.scopes, m.strength
    from (select g.client_id, min(g.strength) as strength, array_agg(g.scope order by g.scope) as scopes
            from (select h.client_id, h.scope, min(h.strength) as strength from customer.search_data_hits(p_terms, p_scopes, null, false, true) h group by h.client_id, h.scope) g group by g.client_id) m
   where p_strengths is null or customer.search_strength_key(m.strength) = any (p_strengths);
$$;

drop function customer.search_data_client_ids(jsonb, text[]);
create function customer.search_data_client_ids(p_terms jsonb, p_scopes text[] default null, p_strengths text[] default null)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.client_id), '{}') from customer.search_data_match(p_terms, p_scopes, p_strengths) m; $$;

-- 5. The proof line --------------------------------------------------------------------------------------
/** Text around the match, with the match as positions (characters from 0). Never HTML. */
create function customer.search_snippet(p_text text, p_words text[], p_length integer default 140) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(btrim(coalesce(p_text, '')), '\s+', ' ', 'g'); marks integer[] := '{}'; lens integer[] := '{}'; at integer := 1; s integer; e integer; tok text; v_from integer; v_to integer; k integer := 0;
begin
  if cardinality(p_words) > 0 then
    loop
      k := k + 1; exit when k > 2000;
      s := regexp_instr(v, '[[:alpha:]]+|[[:digit:]]+', at); exit when coalesce(s, 0) = 0;
      e := regexp_instr(v, '[[:alpha:]]+|[[:digit:]]+', at, 1, 1);
      tok := customer.std_key(substr(v, s, e - s));
      if replace(tok, ' ', '') = any (p_words) then
        if cardinality(marks) > 0 and marks[cardinality(marks)] + lens[cardinality(marks)] >= s - 1 then lens[cardinality(marks)] := e - marks[cardinality(marks)];
        else marks := marks || s; lens := lens || (e - s); end if;
        exit when cardinality(marks) >= 8;
      end if;
      at := e;
    end loop;
  end if;
  if length(v) <= p_length then v_from := 1; v_to := length(v);
  else
    v_from := greatest(1, coalesce(marks[1], 1) - (p_length - least(coalesce(lens[1], 0), 60)) / 2);
    v_to := least(length(v), v_from + p_length - 1); v_from := greatest(1, v_to - p_length + 1);
    -- Whole words at both ends.
    if v_from > 1 then v_from := least(coalesce(marks[1], v_to), v_from + coalesce(nullif(strpos(substr(v, v_from, 20), ' '), 0), 0)); end if;
    if v_to < length(v) then
      s := strpos(reverse(substr(v, greatest(v_from, v_to - 19), least(20, v_to - v_from + 1))), ' ');
      if s > 0 and v_to - s >= coalesce(marks[1] + lens[1], 0) then v_to := v_to - s; end if;
    end if;
  end if;
  return jsonb_build_object(
    'value', case when v_from > 1 then '…' else '' end || substr(v, v_from, v_to - v_from + 1) || case when v_to < length(v) then '…' else '' end,
    'marks', coalesce((select jsonb_agg(jsonb_build_array(marks[x] - v_from + case when v_from > 1 then 1 else 0 end, least(lens[x], v_to - marks[x] + 1)) order by x)
                         from generate_subscripts(marks, 1) x where marks[x] between v_from and v_to), '[]'::jsonb));
end $$;

/** Numbers inside a text, for people who may not see full numbers (the number they typed stays). */
create function customer.search_mask_text(p_text text, p_keep text[]) returns text
language plpgsql stable set search_path = '' as $$
declare m text; v text := p_text;
begin
  if p_text is null or p_text !~ '[0-9][0-9 ()-]{6,}[0-9]' or customer.phone_full_allowed() then return p_text; end if;
  for m in select x[1] from regexp_matches(p_text, '\+?[0-9][0-9 ()-]{6,20}[0-9]', 'g') x loop
    if customer.normalize_phone(m) is not null and customer.normalize_phone(m) <> all (coalesce(p_keep, '{}')) then v := replace(v, m, customer.mask_phone(m)); end if;
  end loop;
  return v;
end $$;

create or replace function public.customer_search_data_why__unmasked(p_terms jsonb, p_codes text[], p_scopes jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_tenant uuid; v_scopes text[] := customer.search_scopes(p_scopes); v_ids uuid[]; v_out jsonb := '{}'; v_limit integer; v_keep text[];
  r record; f customer.search_facts_all; o record; w record; l jsonb; v_field text; v_text text; v_source text; v_at timestamptz; v_words text[]; v_via jsonb; v_label text; v_kind text; v_origin text; v_origin_id uuid; v_strength smallint; v_how text; v_seen text; v_line text;
  v_lines jsonb; v_client uuid; v_code text; v_level smallint; v_total integer; v_found boolean;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if coalesce(cardinality(p_codes), 0) > 100 then raise exception 'Ask for up to 100 customers' using errcode = '22023'; end if;
  if not customer.search_has_terms(p_terms) then return '{}'::jsonb; end if;
  v_tenant := public.current_tenant_id();
  v_ids := array(select c.id from customer.clients c where c.tenant_id = v_tenant and c.client_code = any (p_codes) and customer.franchise_visible(c.franchise_group_id));
  if cardinality(v_ids) = 0 then return '{}'::jsonb; end if;
  -- One client (a profile, or "more places"): every line. A page of clients: the first ones, with how many more there are.
  v_limit := case when cardinality(p_codes) = 1 then 60 else 3 end;
  v_keep := customer.typed_phones(array(select x ->> 'q' from jsonb_array_elements(p_terms) x));

  for r in
    with hits as materialized (
      select distinct on (h.client_id, h.fact_id) h.* from customer.search_data_hits(p_terms, v_scopes, v_ids) h order by h.client_id, h.fact_id, h.strength, h.plan_no
    ), plan as materialized (select * from customer.search_plan(p_terms)),
    ordered as (
      select h.*, c.client_code, count(*) over (partition by h.client_id) as total, min(h.strength) over (partition by h.client_id) as best,
             row_number() over (partition by h.client_id order by h.strength, array_position(array['current', 'earlier', 'remark', 'event', 'sheet'], h.scope),
                                (h.how = 'written') desc, fa.observed_at desc nulls last, h.fact_id) as rn
        from hits h join customer.clients c on c.id = h.client_id join customer.search_facts_all fa on fa.id = h.fact_id)
    select x.*, pl.label, pl.codes, pl.q as tsq, pl.prefix from ordered x join plan pl on pl.plan_no = x.plan_no
     where x.rn <= v_limit + 3 order by x.client_id, x.rn
  loop
    if v_client is distinct from r.client_id then
      if v_client is not null then
        v_out := v_out || jsonb_build_object(v_code, jsonb_build_object('level', case when v_level in (1, 2, 4, 6) then 'confirmed' when v_level = 3 then 'similar' when v_level = 5 then 'related' else 'possible' end,
          'strength', customer.search_strength_key(v_level), 'lines', v_lines, 'more', greatest(v_total - jsonb_array_length(v_lines), 0)));
      end if;
      v_client := r.client_id; v_code := r.client_code; v_level := r.best; v_total := r.total; v_lines := '[]'; v_seen := '';
    end if;
    continue when jsonb_array_length(v_lines) >= v_limit;
    select * into f from customer.search_facts_all where id = r.fact_id;
    v_words := r.words; v_via := null; v_label := r.label; v_kind := null; v_how := r.how; v_strength := r.strength; v_origin := f.origin_kind; v_origin_id := f.origin_value;
    v_source := (select string_agg(distinct coalesce(s.label, x), ', ') from unnest(f.sources) x left join customer.sources s on s.source = x);
    v_at := f.observed_at;
    v_field := coalesce((select fc.label from customer.field_catalog fc where fc.key = f.field_key),
                        case f.field_key when 'interaction' then 'Call or visit' when 'notes' then 'Note' else initcap(replace(f.field_key, '_', ' ')) end);
    if f.field_key = 'name' then v_field := case when f.scope = 'current' then 'Name' else 'Other name' end; end if;
    if f.scope = 'remark' and f.field_key = 'notes' then v_field := 'Remark'; end if;
    v_text := f.value;

    if f.scope = 'sheet' then
      -- The column as the sheet wrote it, and only the matching cell.
      select s.header, s.cell, true into w
        from customer.ingest_rows ir cross join lateral customer.search_sheet_cells(ir.source, ir.payload) s
       where ir.id = f.source_row and exists (select 1 from unnest(tsvector_to_array(customer.search_vector(s.cell))) lx where lx = any (v_words))
       order by (r.tsq is not null and customer.search_vector(s.cell) @@ r.tsq) desc, s.header limit 1;
      if found then
        v_field := w.header; v_text := (select ir.payload ->> w.header from customer.ingest_rows ir where ir.id = f.source_row);
        if customer.normalize_phone(v_text) = any (v_words) then v_words := array(select y from regexp_split_to_table(customer.search_text(v_text), ' ') y); end if;
      else
        -- An entry of the index older than the row: say so, never blank.
        v_field := 'Sheet row'; v_text := null; v_how := 'refreshing';
      end if;
    elsif f.scope = 'current' then
      if v_origin is null and v_origin_id is null then
        -- Not reindexed yet, or written by hand: look it up now.
        select x.kind, x.value_id into o from customer.search_origin(f.client_id, f.field_key, f.value) x; v_origin := o.kind; v_origin_id := o.value_id;
        v_strength := greatest(v_strength, case v_origin when 'spelling' then 3 when 'other_name' then 4 when 'worked_out' then 6 else 1 end);
      end if;
      if v_origin = 'worked_out' and v_origin_id is null then
        select v.derived_from into v_origin_id from customer.client_field_values_all v
         where v.client_id = f.client_id and v.source = 'std_derived' and v.field_key = f.field_key
           and exists (select 1 from unnest(tsvector_to_array(customer.search_vector(v.value))) lx where lx = any (v_words)) limit 1;
      end if;
      v_source := null; v_at := null; v_found := false;
      if v_origin_id is not null then
        select v.value, v.observed_at, coalesce(s.label, v.source) as source, coalesce(fc.label, initcap(replace(v.field_key, '_', ' '))) as field into w
          from customer.client_field_values_all v left join customer.sources s on s.source = v.source left join customer.field_catalog fc on fc.key = v.field_key where v.id = v_origin_id;
        v_found := found;
        if v_found then
          v_source := w.source; v_at := w.observed_at;
          if v_origin = 'worked_out' then v_via := jsonb_build_object('field', w.field, 'value', customer.search_snippet(customer.search_mask_text(w.value, v_keep), '{}', 60) ->> 'value');
          elsif v_origin in ('spelling', 'other_name') then
            -- Show what was written, not the cleaned value.
            v_label := f.value; v_text := w.value; v_field := w.field;
            v_how := case when v_how in ('written', 'starts', 'another_name', 'spelling', 'plural', 'apart') then case v_origin when 'spelling' then 'spelling' else 'another_name' end else v_how end;
            v_words := array(select y from regexp_split_to_table(customer.search_text(w.value), ' ') y);
          else v_text := w.value; end if;
        end if;
      end if;
    end if;

    -- A cleaned value: which one, and what it is under.
    if cardinality(r.codes) > 0 then
      select rv.id, rv.label, rv.kind into w from customer.ref_values rv where rv.domain || ':' || rv.code = any (r.codes) and rv.domain || ':' || rv.code = any (f.ref_codes) limit 1;
      if r.how = 'within' then
        with recursive up(id, parent_id, label, kind, depth) as (
          select rv.id, rv.parent_id, rv.label, rv.kind, 0 from customer.ref_values rv where rv.id = w.id
          union all select p.id, p.parent_id, p.label, p.kind, u.depth + 1 from customer.ref_values p join up u on p.id = u.parent_id where u.depth < 6)
        select up.label, up.kind into v_label, v_kind from up where depth > 0 and not (select rv.domain || ':' || rv.code from customer.ref_values rv where rv.id = up.id) = any (r.codes) order by depth limit 1;
      else v_label := w.label; v_kind := w.kind; end if;
      if cardinality(v_words) = 0 then v_words := array(select y from regexp_split_to_table(customer.search_text(v_text), ' ') y); end if;
    end if;
    if r.how = 'pin' then
      select rv.label into v_label from customer.search_pin_places pp join customer.ref_values rv on rv.id = pp.value_id where pp.pincode = any (r.words) limit 1;
    end if;
    -- The same text of the same field is one place.
    v_line := chr(1) || v_field || ':' || coalesce(customer.search_text(v_text), '') || ':' || coalesce(v_source, '') || chr(1);
    if strpos(v_seen, v_line) > 0 then v_total := v_total - 1; continue; end if;
    v_seen := v_seen || v_line;
    l := customer.search_snippet(customer.search_mask_text(v_text, v_keep), v_words)
      || jsonb_build_object('scope', f.scope, 'field', v_field, 'source', v_source, 'at', v_at, 'strength', customer.search_strength_key(v_strength), 'how', v_how,
                            'of', v_label, 'of_kind', v_kind, 'worked_out', v_origin is not distinct from 'worked_out', 'via', v_via);
    v_lines := v_lines || jsonb_build_array(l);
  end loop;
  if v_client is not null then
    v_out := v_out || jsonb_build_object(v_code, jsonb_build_object('level', case when v_level in (1, 2, 4, 6) then 'confirmed' when v_level = 3 then 'similar' when v_level = 5 then 'related' else 'possible' end,
      'strength', customer.search_strength_key(v_level), 'lines', v_lines, 'more', greatest(v_total - jsonb_array_length(v_lines), 0)));
  end if;
  return v_out;
end $function$;

-- 6. Counts -----------------------------------------------------------------------------------------------
create or replace function public.customer_search_data_counts__unmasked(p_terms jsonb, p_franchise text default null, p_include_data_problems boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare v_tenant uuid; v_view uuid[]; v_out jsonb; v_left jsonb; v_instead jsonb; v_matched uuid[];
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  with s as materialized (
    select h.client_id, h.scope, min(h.strength) as strength from customer.search_data_hits(p_terms, null, null, false, true) h group by h.client_id, h.scope
  ), c as materialized (
    select c.id, (c.data_problems <> '{}' and c.data_review is distinct from 'main') as problem from customer.clients c
     where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view))
       and c.id in (select s.client_id from s)
  ), shown as materialized (select s.* from s join c on c.id = s.client_id where not c.problem or coalesce(p_include_data_problems, false)),
  best as materialized (select client_id, min(strength) as strength from shown group by client_id),
  by_strength as (select customer.search_strength_key(strength) as k, count(*) as n from best group by strength),
  by_both as (select scope, customer.search_strength_key(strength) as k, count(*) as n from shown group by scope, strength)
  select jsonb_build_object(
    'total', (select count(*) from best),
    'by_scope', (select jsonb_build_object('current', count(*) filter (where scope = 'current'), 'earlier', count(*) filter (where scope = 'earlier'), 'event', count(*) filter (where scope = 'event'),
                                          'remark', count(*) filter (where scope = 'remark'), 'sheet', count(*) filter (where scope = 'sheet')) from shown),
    'by_strength', (select coalesce(jsonb_object_agg(k, n), '{}') from by_strength),
    'strength_by_scope', (select coalesce(jsonb_object_agg(scope, x), '{}') from (select scope, jsonb_object_agg(k, n) as x from by_both group by scope) y),
    'by_level', (select jsonb_build_object('confirmed', count(*) filter (where strength in (1, 2, 4, 6)), 'related', count(*) filter (where strength = 5), 'similar', count(*) filter (where strength = 3)) from best),
    'data_problems', (select count(*) from c where problem),
    'data_problems_included', coalesce(p_include_data_problems, false)), (select array_agg(client_id) from best)
    into v_out, v_matched;

  -- What "Looking for" left out: clients with the word only outside its fields, and where it was.
  if jsonb_path_exists(p_terms, '$[*].topic ? (@ != null && @ != "")') then
    with h as (select h.client_id, h.fact_id from customer.search_data_hits(p_terms, null, null, true) h where not exists (select 1 from unnest(v_matched) m(id) where m.id = h.client_id)),
    k as (select distinct h.client_id, coalesce(f.topics[1], fc.topics[1], case when f.scope = 'remark' then 'remark' when f.field_key = 'interaction' then 'event' else 'other' end) as topic
            from h join customer.search_facts_all f on f.id = h.fact_id left join customer.field_catalog fc on fc.key = f.field_key),
    b as (select k.client_id, (array_agg(k.topic order by array_position(array['place', 'product', 'event', 'source', 'remark', 'name', 'occupation', 'other'], k.topic)))[1] as topic, count(*) as kinds
            from k join customer.clients c on c.id = k.client_id
           where c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null and (v_view is null or c.franchise_group_id = any (v_view))
             and customer.data_problem_shown(c.data_problems, c.data_review, coalesce(p_include_data_problems, false)) group by k.client_id)
    select jsonb_build_object('total', count(*), 'only', (select coalesce(jsonb_object_agg(topic, n), '{}') from (select topic, count(*) as n from b where kinds = 1 group by topic) z)) into v_left from b;
    v_out := v_out || jsonb_build_object('left_out', v_left);
  end if;

  -- Exact found nobody: the spellings the data does have.
  if (v_out ->> 'total')::integer = 0 then
    select jsonb_agg(jsonb_build_object('term', x.i - 1, 'q', x.t ->> 'q', 'words', z.words)) into v_instead
      from jsonb_array_elements(p_terms) with ordinality x(t, i)
      cross join lateral (select jsonb_agg(jsonb_build_object('word', y.word, 'customers', y.customers) order by y.customers desc) as words
                            from (select w.word, w.customers from customer.search_like_words(x.t ->> 'q') w where w.how = 'similar' and w.customers > 0 order by w.customers desc limit 3) y) z
     where coalesce(x.t ->> 'match', case when x.t ->> 'mode' = 'word' then 'exact' end) = 'exact' and z.words is not null;
    if v_instead is not null then v_out := v_out || jsonb_build_object('instead', v_instead); end if;
  end if;
  return v_out;
end $function$;

-- 7. Suggestions and spellings -----------------------------------------------------------------------------
create or replace function public.customer_search_data_suggest__unmasked(p_text text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare v_text text := btrim(coalesce(p_text, '')); v_state jsonb; v_named uuid[];
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if length(v_text) > 120 then raise exception 'Type at most 120 characters' using errcode = '22023'; end if;
  select jsonb_build_object('total', backfill_total, 'left', (select count(*) from customer.search_queue where priority >= 7), 'done_at', backfill_done_at, 'words_at', words_built_at)
    into v_state from customer.search_state;
  v_named := array(select value_id from customer.search_named_values(v_text));
  return jsonb_build_object(
    'text', v_text,
    'words', coalesce((select jsonb_agg(jsonb_build_object('word', w.word, 'how', w.how, 'auto', w.auto, 'customers', nullif(w.customers, 0)) order by w.how = 'similar', w.customers desc, w.word)
                         from (select * from customer.search_like_words(v_text) order by how = 'similar', customers desc, word limit 14) w), '[]'),
    -- A value with exactly this name or other name first ("CA": Chartered Accountant).
    'values', coalesce((select jsonb_agg(jsonb_build_object('code', r.domain || ':' || r.code, 'label', r.label, 'domain', r.domain, 'kind', r.kind, 'exact', r.id = any (v_named),
                                                            'within', (select p.label from customer.ref_values p where p.id = r.parent_id))
                                         order by r.id = any (v_named) desc, r.domain = 'occupation' and r.id = any (v_named) desc, r.domain = 'place' desc, r.label)
                          from (select v.* from (select value_id from customer.search_like_values(v_text) union select unnest(v_named)) l join customer.ref_values v on v.id = l.value_id
                                 order by v.id = any (v_named) desc, v.label limit 8) r), '[]'),
    'topics', (select jsonb_agg(jsonb_build_object('key', key, 'label', label) order by sort_order) from customer.search_topics),
    'index', v_state);
end $function$;

create or replace function public.customer_search_data_words__unmasked(p_text text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('word', w.word, 'how', w.how, 'auto', w.auto, 'customers', nullif(w.customers, 0)) order by w.how = 'similar', w.customers desc, w.word)
                     from (select * from customer.search_like_words(p_text) order by how = 'similar', customers desc, word limit 400) w), '[]');
end $function$;

/** The company's "Not the same" words for a typed word, and whether this person may change them for everyone. */
create function public.customer_search_rejected_words__unmasked(p_text text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  return jsonb_build_object('can_save', public.has_permission('customers.manage_reference_values'),
    'words', coalesce((select jsonb_agg(jsonb_build_object('word', r.rejected, 'by', u.employee_name, 'at', r.created_at) order by r.rejected)
      from customer.search_word_rejections r left join public.user_profiles u on u.id = r.created_by
     where r.tenant_id = public.current_tenant_id() and r.undone_at is null and r.typed = replace(customer.search_text(p_text), ' ', '')), '[]'));
end $function$;

/** Say for the company that a spelling is another word, or take that back. */
create function public.customer_search_reject_word__unmasked(p_typed text, p_word text, p_undo boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_typed text := replace(customer.search_text(p_typed), ' ', ''); v_word text := replace(customer.search_text(p_word), ' ', ''); v_tenant uuid; v_me uuid; v_id uuid;
begin
  perform customer.std_require('customers.manage_reference_values');
  v_tenant := public.current_tenant_id(); v_me := (public.current_profile()).id;
  if v_typed is null or v_word is null or v_typed = v_word or length(v_typed) not between 2 and 60 or length(v_word) not between 2 and 60 then
    raise exception 'Choose a spelling from the list' using errcode = '22023';
  end if;
  if coalesce(p_undo, false) then
    update customer.search_word_rejections set undone_by = v_me, undone_at = now()
     where tenant_id = v_tenant and typed = v_typed and rejected = v_word and undone_at is null returning id into v_id;
  else
    insert into customer.search_word_rejections (tenant_id, typed, rejected, created_by) values (v_tenant, v_typed, v_word, v_me)
    on conflict (tenant_id, typed, rejected) where undone_at is null do nothing returning id into v_id;
  end if;
  if v_id is not null then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_me, case when coalesce(p_undo, false) then 'customer_search_word_same_again' else 'customer_search_word_not_same' end, 'customer', v_id, jsonb_build_object('typed', v_typed, 'word', v_word));
  end if;
  return jsonb_build_object('saved', v_id is not null);
end $function$;

-- The two new functions through the same generated wrapper as every customer function (0557, 0558).
create function public.customer_search_rejected_words(p_text text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_search_rejected_words');
    v_result := public.customer_search_rejected_words__unmasked($1);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_search_rejected_words', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$1]::text[]));
end $function$;
create function public.customer_search_reject_word(p_typed text, p_word text, p_undo boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_search_reject_word');
    v_result := public.customer_search_reject_word__unmasked($1, $2, $3);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_search_reject_word', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$1, $2]::text[]));
end $function$;
revoke all on function public.customer_search_rejected_words__unmasked(text), public.customer_search_reject_word__unmasked(text, text, boolean),
  public.customer_search_rejected_words(text), public.customer_search_reject_word(text, text, boolean) from public, anon, authenticated;
grant execute on function public.customer_search_rejected_words(text), public.customer_search_reject_word(text, text, boolean) to authenticated;

-- 8. The list, the table and exports read the same function -------------------------------------------------
do $patch$
declare v text; v_new text;
begin
  -- The table and exports (customer.table_where): the strength filter too.
  v := pg_get_functiondef('customer.table_where(jsonb)'::regprocedure);
  v_new := replace(v, $a$customer.search_data_client_ids(%L::jsonb, %L::text[]))::uuid[])',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'));$a$, $b$customer.search_data_client_ids(%L::jsonb, %L::text[], %L::text[]))::uuid[])',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'), customer.search_strengths(r -> 'search_strengths'));$b$);
  if v_new = v then raise exception '0638: customer.table_where has changed; review the patch'; end if;
  execute v_new;

  -- The list: the strength of each client, the filter by it and the order "Best match".
  v := pg_get_functiondef('public.customer_list__unmasked(jsonb, integer, integer)'::regprocedure);
  v_new := replace(v, 'v_total bigint; v_problems bigint; v_rows jsonb; v_view uuid[];', 'v_total bigint; v_problems bigint; v_rows jsonb; v_view uuid[]; v_match_ids uuid[]; v_match_ranks smallint[];');
  v_new := replace(v_new, $a$    v_ids := case when v_ids is null then customer.search_data_client_ids(f -> 'data', customer.search_scopes(f -> 'search_scopes'))
                  else array(select unnest(v_ids) intersect select unnest(customer.search_data_client_ids(f -> 'data', customer.search_scopes(f -> 'search_scopes')))) end;$a$,
$b$    select coalesce(array_agg(m.client_id), '{}'), coalesce(array_agg(m.strength), '{}') into v_match_ids, v_match_ranks
      from customer.search_data_match(f -> 'data', customer.search_scopes(f -> 'search_scopes'), customer.search_strengths(f -> 'search_strengths')) m;
    v_ids := case when v_ids is null then v_match_ids else array(select unnest(v_ids) intersect select unnest(v_match_ids)) end;$b$);
  v_new := replace(v_new, $a$as has_problem
      from customer.clients c
$a$, $b$as has_problem, mr.rank as match_rank
      from customer.clients c left join unnest(v_match_ids, v_match_ranks) mr(id, rank) on mr.id = c.id
$b$);
  v_new := replace(v_new, $a$     order by
       case when v_sort = 'recent' then last_contacted_at end desc nulls last,$a$, $b$     order by
       case when v_sort = 'best' then match_rank end asc nulls last,
       case when v_sort in ('recent', 'best') then last_contacted_at end desc nulls last,$b$);
  v_new := replace(v_new, 'select c.* from page_ids i join customer.clients c on c.id = i.id', 'select c.*, i.match_rank from page_ids i join customer.clients c on c.id = i.id');
  v_new := replace(v_new, $a$           'next_follow_up_at', ($a$, $b$           'match_strength', customer.search_strength_key(p.match_rank),
           'next_follow_up_at', ($b$);
  v_new := replace(v_new, $a$         ) order by
           case when v_sort = 'recent' then p.last_contacted_at end desc nulls last,$a$, $b$         ) order by
           case when v_sort = 'best' then p.match_rank end asc nulls last,
           case when v_sort in ('recent', 'best') then p.last_contacted_at end desc nulls last,$b$);
  if strpos(v_new, 'v_match_ranks smallint[]') = 0 or strpos(v_new, 'into v_match_ids, v_match_ranks') = 0 or strpos(v_new, 'mr(id, rank)') = 0 or strpos(v_new, 'i.match_rank from page_ids') = 0
     or strpos(v_new, 'match_strength') = 0 or strpos(v_new, 'then match_rank end') = 0 or strpos(v_new, 'then p.match_rank end') = 0 then raise exception '0638: customer_list has changed; review the patch'; end if;
  execute v_new;

  -- The new reading function counts as a search (0558).
  v := pg_get_functiondef('customer.access_kind(text)'::regprocedure);
  v_new := replace(v, $a$'customer_search_data_why', 'crm_v2_clients'$a$, $b$'customer_search_data_why', 'customer_search_rejected_words', 'crm_v2_clients'$b$);
  if v_new = v then raise exception '0638: customer.access_kind has changed; review the patch'; end if;
  execute v_new;
end $patch$;

revoke all on function customer.search_named_values(text), customer.search_like_words(text), customer.search_split_words(text), customer.search_any(text[]), customer.search_person_remark(text[]),
  customer.search_own_name(), customer.search_name_role(text, text[], text), customer.search_plan(jsonb, boolean), customer.search_data_hits(jsonb, text[], uuid[], boolean, boolean), customer.search_strength_key(smallint),
  customer.search_strengths(jsonb), customer.search_data_match(jsonb, text[], text[]), customer.search_data_client_ids(jsonb, text[], text[]), customer.search_snippet(text, text[], integer),
  customer.search_mask_text(text, text[]) from public, anon, authenticated;
