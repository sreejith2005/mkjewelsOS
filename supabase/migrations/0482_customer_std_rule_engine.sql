-- 0482: Clean up data works by rules first; the AI only gets what rules cannot do.
--
-- Owner, 2026-12-02: "The deterministic rule-based correction engine must become
-- the primary intelligence layer. AI must become the final fallback." AI limits:
-- "keep it as low as possible and only use it when necessary." Claude credit ran
-- out on standardisation alone.
--
-- Why the AI did almost everything (audit, same day): a spelling counted as known
-- only when it matched a saved spelling exactly (customer.std_key); there was no
-- spelling-distance match, no splitting of "Coffee No Sugar", no short forms and
-- no spacing tolerance, so every other spelling went straight to the AI queue, and
-- most lists outside places were built by the AI's own answers.
--
-- This migration:
-- 1. Knowledge: the owner's old Apps Script rules (AiAudit.gs, Code.gs) and common
--    Indian spellings become saved spellings ("aliases") of the existing values:
--    state names and short forms (MH, GJ ...), old city names (Bombay, Baroda,
--    Poona ...), countries, and starter values with parents for beverage, sugar,
--    occupation and jewellery categories (Cold Coffee under Coffee, Software
--    Engineer under Engineer, Diamond Ring under Ring). A value that already
--    exists only gains spellings; a spelling already used by another value is
--    never added (no new ambiguity); places are never created here.
-- 2. customer.std_engine_eval(field, spelling): one rule engine for every entry
--    point. In order: blank markers; spaces and repeated letters ("mumb ai",
--    "cofffee"); letters swapped ("mubmai"); one answer holding several values,
--    by longest phrase ("coffee no sugar" -> Coffee + No Sugar, "3 cold coffee"
--    -> Cold Coffee + detail "Quantity 3", "ahmedabad gujarat" -> Ahmedabad);
--    plural forms ("rings"); and a careful spelling match (one clear winner, never
--    for short words, names, community or gender). Every word must be accounted
--    for (customer.std_lost_words) or the spelling is not resolved.
--    Outcomes: resolved (with method and evidence), review (a person decides;
--    never sent to the AI: two possible values, a close but unsure match, any
--    sensitive field), ai (nothing local fits), none (field not cleaned).
-- 3. customer.std_engine_results keeps every outcome per spelling and engine
--    version, so a spelling is worked out once (also when nothing was found).
-- 4. A background pass (customer-standards-rules, every minute, yields while the
--    app is busy) evaluates every unresolved spelling, biggest first. While
--    "Apply rule matches" is off (the start) it only records outcomes: the page
--    shows a preview per field. Once on, a resolved spelling becomes an approved
--    rule (proposed_by 'rule', with its evidence; undone like any rule from
--    Rules), its customers are reprocessed, and it leaves the AI queue.
-- 5. The AI gate: picking up AI work first runs the rules on every waiting
--    spelling they have not seen (customer.std_engine_check_queue) and removes
--    whatever they resolved or a person must decide; only outcome "ai" from the
--    current engine version is ever handed out. Community and gender are never
--    handed out (a place written there moves by rule, the rest waits for a
--    person). Earlier AI decisions queued for a re-check are tried by rules first.
--    The AI still never starts by itself (Clean up all fields with AI is pressed
--    by a person), and nothing here sets an AI allowance: the owner wants it used
--    as little as possible, only when rules cannot do the work.

create extension if not exists fuzzystrmatch with schema extensions;

alter table customer.std_rules drop constraint std_rules_proposed_by_check;
alter table customer.std_rules add constraint std_rules_proposed_by_check check (proposed_by in ('person', 'ai', 'rule'));
comment on column customer.std_rules.proposed_by is 'person, ai, or rule (the rule engine, migration 0482; evidence says which rule).';

alter table customer.std_ai_settings add column rules_auto boolean not null default false;
alter table customer.std_ai_settings add column rules_auto_by uuid references public.user_profiles(id) on delete set null;
alter table customer.std_ai_settings add column rules_auto_at timestamptz;
comment on column customer.std_ai_settings.rules_auto is 'Migration 0482: when on, spellings the rule engine resolves become approved rules by themselves; when off only a preview is kept.';

-- Saved spellings without spaces, for "mumb ai" and "navimumbai".
create index ref_aliases_compact_idx on customer.ref_aliases (domain, (replace(alias_key, ' ', '')));

-- ---------------------------------------------------------------------------
-- 1. Knowledge
-- ---------------------------------------------------------------------------
-- The one value of a list with this spelling, or null when none or several.
create function customer.std_seed_find(p_domain text, p_label text, p_kinds text[] default null) returns uuid
language sql stable set search_path = '' as $$
  select case when count(distinct coalesce(v.superseded_by, v.id)) = 1 then min(coalesce(v.superseded_by, v.id)::text)::uuid end
    from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
   where a.domain = p_domain and a.alias_key = customer.std_key(p_label) and v.active
     and (p_kinds is null or v.kind = any (p_kinds));
$$;

-- Adds spellings to a value, or creates the value (never a place). Returns the value.
create function customer.std_seed(p_domain text, p_label text, p_aliases text[] default '{}', p_parent text default null,
                                  p_kinds text[] default null, p_create boolean default true) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid; v_parent uuid; v_code text; v_alias text; v_key text; n integer := 0;
begin
  v_id := customer.std_seed_find(p_domain, p_label, p_kinds);
  if v_id is null then
    -- The label may be written another way already ("Bengaluru" for "Bangalore").
    select customer.std_seed_find(p_domain, x, p_kinds) into v_id from unnest(p_aliases) x where customer.std_seed_find(p_domain, x, p_kinds) is not null limit 1;
  end if;
  if v_id is null then
    if not p_create or p_domain = 'place' or exists (select 1 from customer.ref_aliases where domain = p_domain and alias_key = customer.std_key(p_label)) then
      return null;
    end if;
    if p_parent is not null then v_parent := customer.std_seed_find(p_domain, p_parent); end if;
    v_code := customer.ref_slug(p_label);
    while exists (select 1 from customer.ref_values where domain = p_domain and code = v_code) loop
      n := n + 1; v_code := left(customer.ref_slug(p_label), 56) || '-' || n;
    end loop;
    insert into customer.ref_values (domain, code, label, parent_id, notes)
    values (p_domain, v_code, p_label, v_parent, 'Starter value, migration 0482') returning id into v_id;
    insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
    values (v_id, p_domain, p_label, customer.std_key(p_label), 'label') on conflict do nothing;
  end if;
  foreach v_alias in array p_aliases loop
    v_key := customer.std_key(v_alias);
    continue when v_key is null;
    -- Never a second meaning for a spelling.
    continue when exists (select 1 from customer.ref_aliases where domain = p_domain and alias_key = v_key);
    insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
    values (v_id, p_domain, v_alias, v_key, case when length(replace(v_key, ' ', '')) <= 4 and v_key !~ ' ' and length(v_key) < length(customer.std_key(p_label)) then 'abbreviation' else 'spelling' end)
    on conflict do nothing;
  end loop;
  return v_id;
end $$;
revoke all on function customer.std_seed_find(text, text, text[]), customer.std_seed(text, text, text[], text, text[], boolean) from public, anon, authenticated;

do $$
begin
  -- States and union territories (AiAudit.gs MDB_AI_STATE_ALIAS, plus common forms).
  perform customer.std_seed('place', x.label, x.aliases, null, array['state'], false) from (values
    ('Maharashtra', array['maharastra', 'maharashra', 'maharshtra', 'maharashta', 'maharastra state', 'mh', 'm h']),
    ('Gujarat', array['gujrat', 'gujarath', 'gujraat', 'gj']),
    ('Karnataka', array['karnatka', 'ka']),
    ('Tamil Nadu', array['tamilnadu', 'tn']),
    ('Delhi', array['delhi ncr', 'dl', 'nct of delhi']),
    ('West Bengal', array['wb', 'w bengal']),
    ('Uttar Pradesh', array['up', 'u p']),
    ('Madhya Pradesh', array['mp', 'm p']),
    ('Rajasthan', array['rajsthan', 'rj']),
    ('Telangana', array['telengana', 'telagana', 'ts']),
    ('Andhra Pradesh', array['ap', 'andhra']),
    ('Odisha', array['orissa']),
    ('Puducherry', array['pondicherry', 'pondy']),
    ('Uttarakhand', array['uttaranchal']),
    ('Chhattisgarh', array['chattisgarh', 'chhatisgarh']),
    ('Jammu and Kashmir', array['jammu kashmir', 'j k', 'j and k']),
    ('Himachal Pradesh', array['hp', 'himachal']),
    ('Kerala', array['kerela'])) as x(label, aliases);
  -- Cities: old names and spellings (AiAudit.gs MDB_AI_CITY_ALIAS, plus common ones). Two existing values are never merged.
  perform customer.std_seed('place', x.label, x.aliases, null, array['city', 'district'], false) from (values
    ('Mumbai', array['bombay', 'mumbai city', 'bombay city']),
    ('Ahmedabad', array['amdavad', 'ahemdabad', 'ahmadabad', 'ahmedbad', 'ahmdabad', 'amdavad city']),
    ('Vadodara', array['baroda']),
    ('Pune', array['poona']),
    ('Chennai', array['madras']),
    ('Kolkata', array['calcutta']),
    ('Bengaluru', array['bangalore', 'bengalore', 'banglore']),
    ('Gurugram', array['gurgaon']),
    ('Mysuru', array['mysore']),
    ('Kochi', array['cochin']),
    ('Thiruvananthapuram', array['trivandrum']),
    ('Visakhapatnam', array['vizag', 'vishakhapatnam']),
    ('Varanasi', array['banaras', 'benaras', 'benares']),
    ('Prayagraj', array['allahabad']),
    ('Navi Mumbai', array['new mumbai']),
    ('Bhayandar', array['bhayander']),
    ('Dombivli', array['dombivali', 'dombivili']),
    ('Gandhinagar', array['gandhi nagar city'])) as x(label, aliases);
  perform customer.std_seed('place', x.label, x.aliases, null, array['country'], false) from (values
    ('India', array['ind', 'bharat', 'hindustan']),
    ('United Arab Emirates', array['uae', 'u a e']),
    ('United States', array['usa', 'u s a', 'us', 'america', 'united states of america']),
    ('United Kingdom', array['uk', 'u k', 'england', 'great britain']),
    ('Saudi Arabia', array['ksa'])) as x(label, aliases);

  -- Beverage and sugar.
  perform customer.std_seed('beverage', 'Tea', array['chai', 'chaai', 'chay']);
  perform customer.std_seed('beverage', 'Coffee', array['coffe', 'cofee', 'coffie', 'cofe']);
  perform customer.std_seed('beverage', x.label, x.aliases, 'Tea') from (values
    ('Masala Tea', array['masala chai', 'masala chaai']), ('Ginger Tea', array['adrak chai', 'adrak wali chai', 'ginger chai']),
    ('Green Tea', array['green chai']), ('Lemon Tea', array['lemon chai']), ('Black Tea', array['kali chai'])) as x(label, aliases);
  perform customer.std_seed('beverage', x.label, x.aliases, 'Coffee') from (values
    ('Hot Coffee', array['hot coffe']), ('Cold Coffee', array['cold coffe', 'cold cofee', 'cold coffie']),
    ('Black Coffee', array['black coffe']), ('Filter Coffee', array['filter coffe']),
    ('Cappuccino', array['capuccino', 'cappucino', 'cappuchino', 'capuchino']), ('Espresso', array['expresso'])) as x(label, aliases);
  perform customer.std_seed('beverage', x.label, x.aliases) from (values
    ('Water', array['paani', 'pani']), ('Juice', array['fresh juice']), ('Soft Drink', array['cold drink', 'soft drinks', 'cold drinks'])) as x(label, aliases);
  perform customer.std_seed('sugar', x.label, x.aliases) from (values
    ('No Sugar', array['without sugar', 'w o sugar', 'wo sugar', 'no suger', 'without suger']),
    ('Less Sugar', array['low sugar', 'kam sugar', 'kam cheeni', 'less suger']),
    ('Normal Sugar', array['regular sugar', 'normal suger']),
    ('Extra Sugar', array['more sugar', 'zyada sugar', 'extra suger']),
    ('Sugar Free', array['sugarfree'])) as x(label, aliases);

  -- Occupation.
  perform customer.std_seed('occupation', 'Business', array['businessman', 'business man', 'businesswoman', 'business woman', 'own business', 'bussiness', 'buisness']);
  perform customer.std_seed('occupation', 'Salaried', array['service', 'job', 'private job', 'pvt job', 'private service', 'employee', 'salaried employee']);
  perform customer.std_seed('occupation', 'Engineer', array['engg', 'engineering', 'enginner']);
  perform customer.std_seed('occupation', 'Doctor', array['dr', 'physician']);
  perform customer.std_seed('occupation', 'Teacher', array['tutor']);
  perform customer.std_seed('occupation', 'Designer', '{}');
  perform customer.std_seed('occupation', x.label, x.aliases, x.parent) from (values
    ('Business Owner', array['business owner'], 'Business'), ('Jewellery Business', array['jewellery', 'jewelry business', 'jeweller', 'jeweler', 'jewellers'], 'Business'),
    ('Government Job', array['govt job', 'government service', 'govt service', 'govt employee'], 'Salaried'),
    ('Software Engineer', array['software engg', 'software eng', 'software engineering'], 'Engineer'),
    ('Dentist', array['dental surgeon'], 'Doctor'), ('Professor', array['prof'], 'Teacher'),
    ('Interior Designer', array['interior designing'], 'Designer'), ('Fashion Designer', array['fashion designing'], 'Designer')) as x(label, aliases, parent);
  perform customer.std_seed('occupation', x.label, x.aliases) from (values
    ('Self Employed', array['self employed', 'selfemployed', 'self employee']), ('Homemaker', array['housewife', 'house wife', 'home maker', 'housemaker']),
    ('Student', array['studying']), ('Retired', array['retd']), ('Chartered Accountant', array['ca', 'c a', 'chartered accountant']),
    ('Lawyer', array['advocate', 'adv']), ('Architect', '{}'::text[]), ('Consultant', '{}'::text[])) as x(label, aliases);

  -- Jewellery categories, in both lists.
  perform customer.std_seed(d, x.label, x.aliases) from unnest(array['seen_categories', 'bought_categories']) d, (values
    ('Ring', array['rings']), ('Necklace', array['necklaces', 'neckless']), ('Earrings', array['earring', 'ear rings', 'ear ring']),
    ('Bracelet', array['bracelets', 'braclet']), ('Bangle', array['bangles']), ('Pendant', array['pendants', 'pendent']),
    ('Chain', array['chains']), ('Mangalsutra', array['mangal sutra', 'mangalsutras']), ('Nose Pin', array['nosepin', 'nose pins'])) as x(label, aliases);
  perform customer.std_seed(d, x.label, x.aliases, x.parent) from unnest(array['seen_categories', 'bought_categories']) d, (values
    ('Diamond Ring', array['diamond rings'], 'Ring'), ('Gold Ring', array['gold rings'], 'Ring'),
    ('Gold Necklace', array['gold necklaces'], 'Necklace'), ('Diamond Necklace', array['diamond necklaces'], 'Necklace'),
    ('Stud Earrings', array['studs', 'stud earring'], 'Earrings'), ('Gold Chain', array['gold chains'], 'Chain')) as x(label, aliases, parent);
end $$;

-- ---------------------------------------------------------------------------
-- 2. The rule engine
-- ---------------------------------------------------------------------------
create function customer.std_engine_version() returns integer language sql immutable as $$ select 1 $$;

-- Which other fields an answer may also fill (as well as places within the place list).
create table customer.std_cross_fields (
  source_field text not null references customer.field_catalog(key) on delete cascade,
  target_field text not null references customer.field_catalog(key) on delete cascade,
  primary key (source_field, target_field)
);
comment on table customer.std_cross_fields is 'Migration 0482: an answer in source_field may also fill target_field when the rule engine finds its values there ("Coffee No Sugar" -> Beverage and Sugar).';
alter table customer.std_cross_fields enable row level security;
revoke all on customer.std_cross_fields from public, anon, authenticated;
grant all on customer.std_cross_fields to service_role;
insert into customer.std_cross_fields
select s, t from (values ('beverage', 'sugar'), ('sugar', 'beverage')) x(s, t)
 where exists (select 1 from customer.field_catalog where key = s) and exists (select 1 from customer.field_catalog where key = t);

-- The values of a list a phrase means: exactly, then without plural "s".
create function customer.std_phrase_values(p_domain text, p_phrase text) returns uuid[]
language sql stable set search_path = '' as $$
  select case when cardinality(customer.ref_lookup(p_domain, p_phrase)) > 0 then customer.ref_lookup(p_domain, p_phrase)
              when p_phrase ~ '[a-z]{3,}s$' then customer.ref_lookup(p_domain, regexp_replace(p_phrase, 's$', ''))
              else '{}' end;
$$;

-- One output for a value: a place goes to the field its kind belongs to (0455).
create function customer.std_engine_output(f customer.field_catalog, p_value uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('field', case when f.policy = 'place' then coalesce(customer.place_output(v.kind), coalesce(f.output_field, f.key))
                                          else coalesce(f.output_field, f.key) end,
                            'code', v.domain || ':' || v.code)
    from customer.ref_values v where v.id = p_value;
$$;

create function customer.std_engine_eval(p_field text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f customer.field_catalog; v_out text; v_key text := customer.std_key(p_key); v_compact text; v_ids uuid[];
  v_tokens text[]; v_n integer; i integer; len integer; v_phrase text; v_domains text[]; v_fields text[]; d integer;
  v_hits uuid[]; v_hit_field text; v_outputs jsonb := '[]'; v_found boolean; v_qty text; v_lost text[];
  v_place_ids uuid[] := '{}'; v_own integer := 0; v_step integer; v_abbr boolean; v_pid uuid; v_cids uuid[]; v_cdist integer[]; v_len integer; v_max integer; v_try text;
  v_cross boolean := false;
begin
  f := customer.field_policy(p_field);
  if f.key is null or f.policy = 'none' or v_key is null then return jsonb_build_object('outcome', 'none'); end if;
  v_out := coalesce(f.output_field, f.key);
  if customer.std_placeholder(v_key) then
    return jsonb_build_object('outcome', 'resolved', 'method', 'blank', 'outputs', jsonb_build_array(jsonb_build_object('field', v_out, 'status', 'missing')),
                              'evidence', jsonb_build_object('rule', 'blank_marker'));
  end if;

  -- a. A saved spelling, the same letters with other spaces, or repeated letters: "bombay", "mumb ai", "cofffee".
  v_compact := replace(v_key, ' ', '');
  foreach v_try in array array[v_compact, regexp_replace(v_compact, '(.)\1{2,}', '\1\1', 'g')] loop
    select coalesce(array_agg(distinct coalesce(v.superseded_by, v.id)), '{}'), coalesce(bool_and(a.kind = 'abbreviation'), false) into v_ids, v_abbr
      from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
     where a.domain = f.ref_domain and replace(a.alias_key, ' ', '') = v_try and (v.active or v.superseded_by is not null);
    v_abbr := v_abbr or length(v_compact) <= 3;
    -- A short form ("MH", "KA") only counts in its own field: in a city it is not certain.
    if cardinality(v_ids) = 1 and v_abbr and f.policy = 'place' and (customer.std_engine_output(f, v_ids[1]) ->> 'field') <> v_out then
      return jsonb_build_object('outcome', 'review', 'method', 'short_form', 'candidates', jsonb_build_array(customer.ref_brief(v_ids[1])),
        'evidence', jsonb_build_object('rule', 'short_form_in_another_field'));
    end if;
    if cardinality(v_ids) = 1 then
      return jsonb_build_object('outcome', 'resolved',
        'method', case when v_try <> v_compact then 'repeated_letters' when cardinality(customer.ref_lookup(f.ref_domain, v_key)) = 1 then 'saved_spelling' else 'spacing' end,
        'outputs', jsonb_build_array(customer.std_engine_output(f, v_ids[1])),
        'evidence', jsonb_build_object('rule', case when v_try <> v_compact then 'repeated_letters'
                                                    when cardinality(customer.ref_lookup(f.ref_domain, v_key)) = 1 then case when v_abbr then 'known_short_form' else 'known_spelling' end
                                                    else 'same_letters_other_spacing' end,
                                       'matched', customer.ref_brief(v_ids[1])));
    elsif cardinality(v_ids) > 1 then
      return jsonb_build_object('outcome', 'review', 'method', 'spacing', 'candidates', (select jsonb_agg(customer.ref_brief(x)) from unnest(v_ids) x),
        'evidence', jsonb_build_object('rule', 'several_values_match'));
    end if;
  end loop;

  -- Sensitive fields (community, gender): a place written there moves to its place field ("MUMBAI" in Community
  -- fills City); nothing else is guessed, and nothing is ever sent to the AI: a person decides.
  if f.sensitive then
    v_ids := customer.ref_lookup('place', v_key);
    if cardinality(v_ids) = 1 and length(v_compact) > 3 then
      return jsonb_build_object('outcome', 'resolved', 'method', 'other_field',
        'outputs', jsonb_build_array(jsonb_build_object('field', customer.place_output((select kind from customer.ref_values where id = v_ids[1])), 'code', customer.ref_code(v_ids[1]))),
        'evidence', jsonb_build_object('rule', 'a_place_written_in_a_sensitive_field', 'matched', customer.ref_brief(v_ids[1])));
    end if;
    return jsonb_build_object('outcome', 'review', 'method', 'sensitive', 'evidence', jsonb_build_object('rule', 'sensitive_field_not_guessed'));
  end if;

  -- b. Two letters swapped: "mubmai", "ahmedbaad".
  if length(v_compact) >= 5 then
    for i in 1 .. length(v_key) - 1 loop
      continue when substr(v_key, i, 1) = ' ' or substr(v_key, i + 1, 1) = ' ' or substr(v_key, i, 1) = substr(v_key, i + 1, 1);
      v_try := substr(v_key, 1, i - 1) || substr(v_key, i + 1, 1) || substr(v_key, i, 1) || substr(v_key, i + 2);
      v_ids := customer.ref_lookup(f.ref_domain, v_try);
      if cardinality(v_ids) = 1 then
        return jsonb_build_object('outcome', 'resolved', 'method', 'swapped_letters', 'outputs', jsonb_build_array(customer.std_engine_output(f, v_ids[1])),
          'evidence', jsonb_build_object('rule', 'two_letters_swapped', 'matched', customer.ref_brief(v_ids[1])));
      end if;
    end loop;
  end if;

  -- c. Several values in one answer, by the longest known phrase first.
  v_tokens := string_to_array(v_key, ' ');
  v_n := cardinality(v_tokens);
  v_domains := array[f.ref_domain] || array(select t.ref_domain from customer.std_cross_fields x join customer.field_catalog t on t.key = x.target_field
                                             where x.source_field = f.key and t.policy <> 'none' order by t.key);
  v_fields := array[v_out] || array(select coalesce(t.output_field, t.key) from customer.std_cross_fields x join customer.field_catalog t on t.key = x.target_field
                                    where x.source_field = f.key and t.policy <> 'none' order by t.key);
  if v_n between 1 and 12 then
    i := 1;
    v_found := true;
    while i <= v_n loop
      -- A quantity ("3 cold coffee", "2x tea").
      if v_tokens[i] ~ '^[0-9]{1,2}x?$' and v_qty is null then
        v_qty := regexp_replace(v_tokens[i], 'x$', '');
        i := i + 1; continue;
      end if;
      if customer.std_word_skip(v_tokens[i]) then i := i + 1; continue; end if;
      v_hits := null; v_step := null;
      for len in reverse least(5, v_n - i + 1) .. 1 loop
        v_phrase := array_to_string(v_tokens[i:i + len - 1], ' ');
        for d in 1 .. cardinality(v_domains) loop
          v_ids := customer.std_phrase_values(v_domains[d], v_phrase);
          if cardinality(v_ids) > 0 then
            if v_hits is not null or cardinality(v_ids) > 1 then
              -- The same words mean more than one thing: a person decides.
              return jsonb_build_object('outcome', 'review', 'method', 'several_values', 'evidence', jsonb_build_object('rule', 'phrase_has_several_meanings', 'phrase', v_phrase));
            end if;
            v_hits := v_ids; v_hit_field := v_fields[d]; v_step := len;
          end if;
        end loop;
        exit when v_hits is not null;
      end loop;
      if v_hits is null then v_found := false; exit; end if;
      if f.policy = 'place' then
        v_place_ids := v_place_ids || v_hits[1];
      else
        v_outputs := v_outputs || jsonb_build_array(jsonb_build_object('field', v_hit_field, 'code', customer.ref_code(v_hits[1])));
        if v_hit_field = v_out then v_own := v_own + 1; else v_cross := true; end if;
      end if;
      -- (The loop's own counter is gone after the loop, so the matched length is kept in v_step.)
      i := i + v_step;
    end loop;

    if v_found and (v_n > 1 or v_qty is not null) then
      if f.policy = 'place' then
        -- Places must be one line of the same family ("Andheri West, Mumbai, Maharashtra"); the most specific is kept.
        select x.id into v_pid from unnest(v_place_ids) x(id)
         where (select bool_and(y.id = x.id or customer.ref_ancestor(x.id, (select kind from customer.ref_values where id = y.id)) = y.id)
                  from unnest(v_place_ids) y(id))
         limit 1;
        if v_pid is null or v_qty is not null then
          return jsonb_build_object('outcome', 'review', 'method', 'several_places', 'evidence', jsonb_build_object('rule', 'places_do_not_belong_together'));
        end if;
        v_outputs := jsonb_build_array(customer.std_engine_output(f, v_pid));
      else
        if not f.multi and v_own > 1 then
          return jsonb_build_object('outcome', 'review', 'method', 'several_values', 'evidence', jsonb_build_object('rule', 'several_values_in_a_single_value_field'));
        end if;
        select coalesce(jsonb_agg(distinct x), '[]') into v_outputs from jsonb_array_elements(v_outputs) x;
      end if;
      if v_qty is not null then
        v_outputs := v_outputs || jsonb_build_array(jsonb_build_object('field', 'std_details', 'text', 'Quantity ' || v_qty));
      end if;
      v_lost := customer.std_lost_words(regexp_replace(v_key, '\m([0-9]{1,2})x\M', '\1', 'g'), v_outputs);
      if cardinality(v_lost) = 0 then
        return jsonb_build_object('outcome', 'resolved', 'method', case when v_cross or v_own > 1 or v_qty is not null then 'several_values' else 'phrase' end,
          'outputs', v_outputs, 'evidence', jsonb_build_object('rule', 'every_word_matched_a_known_value'));
      end if;
    end if;
  end if;

  -- d. A careful spelling match: one clear winner, same number of words, same first letter.
  v_len := length(v_compact);
  v_max := case when v_key ~ '[0-9]' then 0
                when f.policy = 'place' then case when v_len >= 10 then 2 when v_len >= 6 then 1 else 0 end
                else case when v_len >= 9 then 2 when v_len >= 5 then 1 else 0 end end;
  if v_max > 0 then
    select coalesce(array_agg(c.id order by c.dist, c.id), '{}'), coalesce(array_agg(c.dist order by c.dist, c.id), '{}') into v_cids, v_cdist
      from (select coalesce(v.superseded_by, v.id) as id, min(extensions.levenshtein(a.alias_key, v_key)) as dist
              from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
             where a.domain = f.ref_domain and (v.active or v.superseded_by is not null)
               and a.alias_key operator(extensions.%) v_key
               and left(a.alias_key, 1) = left(v_key, 1)
               and cardinality(string_to_array(a.alias_key, ' ')) = v_n
             group by 1) c;
    if cardinality(v_cids) > 0 then
      if v_cdist[1] <= v_max and (cardinality(v_cids) = 1 or v_cdist[2] >= v_cdist[1] + 2) then
        return jsonb_build_object('outcome', 'resolved', 'method', 'spelling', 'outputs', jsonb_build_array(customer.std_engine_output(f, v_cids[1])),
          'evidence', jsonb_build_object('rule', 'one_clear_spelling_match', 'letters_different', v_cdist[1], 'next_closest', v_cdist[2], 'matched', customer.ref_brief(v_cids[1])));
      elsif v_cdist[1] <= v_max + 1 then
        return jsonb_build_object('outcome', 'review', 'method', 'spelling',
          'candidates', (select jsonb_agg(customer.ref_brief(v_cids[k])) from generate_subscripts(v_cids, 1) k where k <= 3 and v_cdist[k] <= v_max + 1),
          'evidence', jsonb_build_object('rule', 'close_but_not_certain', 'letters_different', v_cdist[1], 'next_closest', v_cdist[2]));
      end if;
    end if;
  end if;

  return jsonb_build_object('outcome', 'ai', 'method', 'none', 'evidence', jsonb_build_object('rule', 'no_known_value_fits'));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Outcomes, kept per spelling
-- ---------------------------------------------------------------------------
create table customer.std_engine_results (
  field_key text not null references customer.field_catalog(key) on delete cascade,
  input_key text not null,
  version integer not null,
  outcome text not null check (outcome in ('resolved', 'review', 'ai', 'none')),
  method text,
  outputs jsonb,
  evidence jsonb,
  candidates jsonb,
  rule_id uuid references customer.std_rules(id) on delete set null,
  evaluated_at timestamptz not null default now(),
  primary key (field_key, input_key)
);
comment on table customer.std_engine_results is 'Migration 0482: what the rule engine found for each spelling (also when nothing), so it is worked out once per engine version. rule_id is the rule it became.';
create index std_engine_results_outcome_idx on customer.std_engine_results (field_key, outcome);
alter table customer.std_engine_results enable row level security;
revoke all on customer.std_engine_results from public, anon, authenticated;
grant all on customer.std_engine_results to service_role;

-- True only when the rule engine, in its current version, found nothing: the one test before any AI work.
create function customer.std_engine_wants_ai(p_field text, p_key text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.std_engine_results e where e.field_key = p_field and e.input_key = p_key
                   and e.outcome = 'ai' and e.version = customer.std_engine_version());
$$;

-- True when the rule engine, in its current version, resolved the spelling or a person must decide it.
create function customer.std_engine_blocks_ai(p_field text, p_key text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.std_engine_results e where e.field_key = p_field and e.input_key = p_key
                   and e.outcome <> 'ai' and e.version = customer.std_engine_version());
$$;

-- A resolved spelling becomes an approved rule, applied to its customers; it leaves the AI queue.
create function customer.std_engine_apply(p_field text, p_key text, p_result jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_old customer.std_rules;
begin
  if p_result ->> 'outcome' <> 'resolved' then return null; end if;
  select * into v_old from customer.std_rules where field_key = p_field and source is null and input_key = p_key and status = 'approved';
  -- An existing decision that already says the same is left as it is.
  if v_old.id is not null and customer.std_outputs_key(v_old.outputs) = customer.std_outputs_key(p_result -> 'outputs') then
    delete from customer.std_ai_queue where field_key = p_field and input_key = p_key and state <> 'asking';
    return v_old.id;
  end if;
  -- A person's decision is never replaced by a rule.
  if v_old.id is not null and v_old.proposed_by = 'person' then return null; end if;
  insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, reason, confidence, evidence)
  values (p_field, p_key, p_result -> 'outputs', 'draft', 'rule', left('Rule: ' || coalesce(p_result -> 'evidence' ->> 'rule', p_result ->> 'method'), 200), 1,
          coalesce(p_result -> 'evidence', '{}') || jsonb_build_object('method', p_result ->> 'method', 'engine_version', customer.std_engine_version()))
  returning id into v_id;
  -- AI suggestions waiting for the same spelling are no longer needed.
  update customer.std_rules set status = 'inactive', ended_at = now()
   where field_key = p_field and input_key = p_key and status = 'draft' and proposed_by = 'ai';
  perform customer.std_auto_apply(v_id, (select evidence from customer.std_rules where id = v_id));
  delete from customer.std_ai_queue where field_key = p_field and input_key = p_key and state <> 'asking';
  return v_id;
end $$;

-- Works out one spelling, keeps the outcome, and (when switched on) applies it.
create function customer.std_engine_record(p_field text, p_key text, p_auto boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_rule uuid;
begin
  v := customer.std_engine_eval(p_field, p_key);
  if p_auto and v ->> 'outcome' = 'resolved' then v_rule := customer.std_engine_apply(p_field, p_key, v); end if;
  insert into customer.std_engine_results (field_key, input_key, version, outcome, method, outputs, evidence, candidates, rule_id, evaluated_at)
  values (p_field, p_key, customer.std_engine_version(), v ->> 'outcome', v ->> 'method', v -> 'outputs', v -> 'evidence', v -> 'candidates', v_rule, now())
  on conflict (field_key, input_key) do update set version = excluded.version, outcome = excluded.outcome, method = excluded.method,
    outputs = excluded.outputs, evidence = excluded.evidence, candidates = excluded.candidates, rule_id = excluded.rule_id, evaluated_at = excluded.evaluated_at;
  return v || jsonb_build_object('rule_id', v_rule);
end $$;

-- Before any AI work: every waiting spelling not yet worked out by the current rules is worked out now,
-- and whatever rules resolved, or a person must decide, leaves the queue.
create function customer.std_engine_check_queue() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + interval '3 seconds'; v_auto boolean; r record; n integer := 0;
begin
  select rules_auto into v_auto from customer.std_ai_settings;
  for r in select q.field_key, q.input_key from customer.std_ai_queue q
            where q.state in ('pending', 'failed')
              and not exists (select 1 from customer.std_engine_results e where e.field_key = q.field_key and e.input_key = q.input_key
                                and e.version = customer.std_engine_version()
                                and (q.recheck_rule is null or e.evaluated_at >= q.updated_at))
            order by q.next_at limit 300
  loop
    exit when clock_timestamp() > v_until;
    perform customer.std_engine_record(r.field_key, r.input_key, coalesce(v_auto, false));
    n := n + 1;
  end loop;
  delete from customer.std_ai_queue q where q.state in ('pending', 'failed') and customer.std_engine_blocks_ai(q.field_key, q.input_key);
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The background pass
-- ---------------------------------------------------------------------------
create function public.customer_std_rules_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := clock_timestamp() + interval '25 seconds'; v_auto boolean; r record; v jsonb; v_rule uuid;
  n_eval integer := 0; n_applied integer := 0;
begin
  if customer.app_busy() then return jsonb_build_object('skipped', 'app_busy'); end if;
  select rules_auto into v_auto from customer.std_ai_settings;
  for r in
    with learned as (select domain, max(created_at) as at from customer.ref_aliases group by 1)
    select w.field_key, w.input_key from (
      -- Unresolved spellings, never seen, older engine, or a list that learned new spellings since.
      select s.field_key, s.input_key, s.customers, e.field_key is null as fresh
        from customer.std_value_stats s
        join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
        left join customer.std_engine_results e on e.field_key = s.field_key and e.input_key = s.input_key
        left join learned l on l.domain = f.ref_domain
       where not s.has_rule and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field')
         and (e.field_key is null or e.version < customer.std_engine_version()
              or (e.outcome in ('ai', 'review') and e.evaluated_at < l.at)
              or (v_auto and e.outcome = 'resolved' and e.rule_id is null))
      union all
      -- Earlier AI decisions waiting for a re-check: rules first.
      select q.field_key, q.input_key, coalesce(s.customers, 0), true
        from customer.std_ai_queue q
        left join customer.std_value_stats s on s.field_key = q.field_key and s.input_key = q.input_key
        left join customer.std_engine_results e on e.field_key = q.field_key and e.input_key = q.input_key
       where q.recheck_rule is not null and q.state = 'pending'
         and (e.field_key is null or e.version < customer.std_engine_version() or e.evaluated_at < q.updated_at)
    ) w order by w.fresh desc, w.customers desc limit 400
  loop
    exit when clock_timestamp() > v_until;
    v := customer.std_engine_record(r.field_key, r.input_key, coalesce(v_auto, false));
    v_rule := nullif(v ->> 'rule_id', '')::uuid;
    n_eval := n_eval + 1;
    if v_rule is not null then n_applied := n_applied + 1; end if;
  end loop;
  return jsonb_build_object('evaluated', n_eval, 'applied', n_applied);
end $$;
revoke all on function public.customer_std_rules_pass() from public, anon, authenticated;
grant execute on function public.customer_std_rules_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-standards-rules', '* * * * *', $j$set statement_timeout = '40s'; select public.customer_std_rules_pass();$j$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. The AI gate
-- ---------------------------------------------------------------------------
create or replace function customer.std_ai_enqueue(p_field text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  insert into customer.std_ai_queue (field_key, input_key)
  select s.field_key, s.input_key from customer.std_value_stats s
    join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
   where (p_field is null or s.field_key = p_field) and not s.has_rule
     and (s.status in ('unmapped', 'ambiguous', 'other') or (s.status = 'wrong_field' and f.policy <> 'place'))
     -- Rules first (0482): what the rule engine resolved, or a person must decide, never waits for the AI.
     and not customer.std_engine_blocks_ai(s.field_key, s.input_key)
  on conflict (field_key, input_key) do update set state = 'pending', next_at = now(), updated_at = now()
   where customer.std_ai_queue.state = 'done' and customer.std_ai_queue.recheck_rule is null
     and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                       and r.status in ('approved', 'draft'))
       and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                         and r.status = 'rejected' and r.proposed_by = 'ai' and r.ended_by is not null);
  get diagnostics n = row_count;
  return n;
end $function$;

do $$
declare body text;
  v_lease text := $o$  -- Leases that ran out go back to the queue.$o$;
  v_pending text := $o$q.state = 'pending' and q.next_at <= now()$o$;
begin
  body := replace(pg_get_functiondef('public.customer_std_ai_claim(integer)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_lease, ''))) / length(v_lease) <> 1
     or (length(body) - length(replace(body, v_pending, ''))) / length(v_pending) <> 2 then
    raise exception '0482: customer_std_ai_claim has changed';
  end if;
  body := replace(body, v_lease, $n$  -- Rules first (0482): the rules look at every waiting spelling before the AI may; only what they cannot do is asked.
  perform customer.std_engine_check_queue();
$n$ || v_lease);
  body := replace(body, v_pending, v_pending || ' and customer.std_engine_wants_ai(q.field_key, q.input_key)');
  execute body;
end $$;

-- ---------------------------------------------------------------------------
-- 6. The page: a preview per field, and the switch
-- ---------------------------------------------------------------------------
create function public.customer_std_rules_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_set customer.std_ai_settings;
begin
  perform customer.std_require('customers.view_data_quality');
  select * into v_set from customer.std_ai_settings;
  return jsonb_build_object(
    'rules_auto', v_set.rules_auto, 'rules_auto_at', v_set.rules_auto_at, 'version', customer.std_engine_version(),
    'waiting', (select count(*) from customer.std_value_stats s join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
                  left join customer.std_engine_results e on e.field_key = s.field_key and e.input_key = s.input_key
                 where not s.has_rule and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field')
                   and (e.field_key is null or e.version < customer.std_engine_version())),
    'fields', coalesce((
      select jsonb_agg(x order by (x ->> 'resolved_customers')::bigint desc, x ->> 'field') from (
        select jsonb_build_object('field', f.key, 'label', f.label,
          'resolved', count(*) filter (where e.outcome = 'resolved' and e.rule_id is null),
          'resolved_customers', coalesce(sum(s.customers) filter (where e.outcome = 'resolved' and e.rule_id is null), 0),
          'applied', count(*) filter (where e.rule_id is not null),
          'applied_customers', coalesce(sum(s.customers) filter (where e.rule_id is not null), 0),
          'review', count(*) filter (where e.outcome = 'review'),
          'review_customers', coalesce(sum(s.customers) filter (where e.outcome = 'review'), 0),
          'ai', count(*) filter (where e.outcome = 'ai'),
          'ai_customers', coalesce(sum(s.customers) filter (where e.outcome = 'ai'), 0),
          'examples', (select coalesce(jsonb_agg(jsonb_build_object('spelling', z.input_key, 'customers', z.customers, 'method', z.method,
                         'means', (select string_agg(coalesce((select label from customer.ref_values where id = customer.ref_by_code(o ->> 'code')), o ->> 'text', o ->> 'status'), ' + ')
                                     from jsonb_array_elements(z.outputs) o))), '[]')
                         from (select e2.input_key, e2.method, e2.outputs, coalesce(s2.customers, 0) as customers
                                 from customer.std_engine_results e2
                                 left join customer.std_value_stats s2 on s2.field_key = e2.field_key and s2.input_key = e2.input_key
                                where e2.field_key = f.key and e2.outcome = 'resolved' and e2.version = customer.std_engine_version()
                                order by e2.rule_id is null desc, coalesce(s2.customers, 0) desc limit 5) z)) as x
          from customer.field_catalog f
          join customer.std_engine_results e on e.field_key = f.key and e.version = customer.std_engine_version()
          left join customer.std_value_stats s on s.field_key = e.field_key and s.input_key = e.input_key
         where f.policy <> 'none' and (not f.sensitive or public.has_permission('customers.view_sensitive'))
         group by f.key, f.label) t), '[]'));
end $$;

create function public.customer_std_rules_auto(p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid;
begin
  perform customer.std_require('customers.approve_mappings');
  v_actor := (select id from public.current_profile());
  update customer.std_ai_settings set rules_auto = coalesce(p_on, false), rules_auto_by = v_actor, rules_auto_at = now() where id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  values (public.current_tenant_id(), v_actor, case when p_on then 'customer_std_rules_auto_on' else 'customer_std_rules_auto_off' end, 'customer',
          jsonb_build_object('engine_version', customer.std_engine_version()));
  return jsonb_build_object('rules_auto', coalesce(p_on, false));
end $$;

revoke all on function public.customer_std_rules_overview(), public.customer_std_rules_auto(boolean) from public, anon;
grant execute on function public.customer_std_rules_overview(), public.customer_std_rules_auto(boolean) to authenticated;
revoke all on function customer.std_engine_eval(text, text), customer.std_engine_output(customer.field_catalog, uuid),
  customer.std_engine_apply(text, text, jsonb), customer.std_engine_wants_ai(text, text), customer.std_engine_blocks_ai(text, text),
  customer.std_engine_record(text, text, boolean), customer.std_engine_check_queue(), customer.std_phrase_values(text, text)
  from public, anon, authenticated;
