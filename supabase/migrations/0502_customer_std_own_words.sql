-- 0502: Clean up data, fewer AI calls (owner, 2026-12-04).
--
-- Owner: Google review "NO", Script status "REVIEW - FAMILY / PERSONAL
-- CONTACT", Wrong number "INVALID NUMBER", Store "MK Zaveri Bazaar" were all
-- "Left for the AI" or suggested by it: "shouldnt it be easily done by rules
-- ... we have to do as much as possible using the rules and only then rely on
-- ai", and "use ai one time and then use rules on top of it". Reference: the
-- owner's Apps Script clean-up (AiAudit.gs: a free rule pass first, months
-- written in full, Claude only for what is left).
--
-- Why it happened: 0468 put the status fields (Script status, Google review,
-- Wrong number ..., Store, Salesperson, yes/no answers) into the clean-up with
-- empty lists. With no list, the rules can match nothing, so every spelling was
-- left for the AI, although what the sheets write there already is the list.
--
-- 1. "The list is what the sheets write" (field_catalog.std_own_words): for
--    these fields a spelling the rules cannot match to an existing value
--    becomes a value of its own, named as written ("NOT_INTERESTED" -> "Not
--    Interested"). Such a field never goes to the AI. A spelling written with
--    different symbols ("A" and "A+"), or too long for a list, waits for a
--    person instead. Spelling matches are stricter there (a short word that
--    differs, "not"/"now", is never a typo of the other).
-- 2. Starter spellings: Yes / No for the yes/no answers, the 12 months with
--    numbers and short forms for Wedding month (AiAudit.gs), Male / Female,
--    marital status and contact preference.
-- 3. Store: "Andheri" and "MK Andheri" are the same store.
-- 4. Learn once, then rules: every approved decision (a rule's, the AI's or a
--    person's) that maps a spelling to one value of its own list also saves
--    that spelling on the value. The same words in any field of that list, and
--    close spellings, are then fixed by the rules, never asked again. Undoing
--    the decision removes the learned spelling. A decision that drops words
--    ("cold coffee" -> Coffee) is not learned. Earlier decisions are learned
--    now (backfill).
-- 5. The rule engine is version 3, so every spelling is looked at again (the
--    background pass, biggest first, yields while the app is busy).
-- 6. The table: when the rules can do a spelling the AI made a suggestion for,
--    the row shows the rule fix (applying it sets the suggestion aside).

-- ---------------------------------------------------------------------------
-- 1. Fields whose list is what the sheets write
-- ---------------------------------------------------------------------------
alter table customer.field_catalog add column std_own_words boolean not null default false;
comment on column customer.field_catalog.std_own_words is
  'Migration 0502: the list of this field is what the sheets write. A spelling the rules cannot match becomes a value of its own (never sent to the AI).';
update customer.field_catalog set std_own_words = true
 where policy = 'reference' and not sensitive
   and key in ('contact_type', 'data_status', 'buyer_status', 'client_category', 'google_review', 'marketing_message', 'thank_you_note',
               'client_bought_any_product', 'gift_given', 'wrong_number_reason', 'wrong_number_call_status', 'do_not_contact_reason',
               'do_not_contact_noted_by', 'salesperson', 'store');

-- A value's name as written, tidied: "NOT_INTERESTED" -> "Not Interested", "MK ZAVERI BAZAAR" -> "MK Zaveri Bazaar".
create function customer.std_tidy_label(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare w text; v_out text[] := '{}'; v_t text;
begin
  v_t := btrim(regexp_replace(regexp_replace(coalesce(p, ''), '_+', ' ', 'g'), '\s+', ' ', 'g'), E' .,;:-*|/\\''"`');
  if v_t = '' then return null; end if;
  foreach w in array string_to_array(v_t, ' ') loop
    v_out := v_out || case when lower(w) in ('mk', 'nri', 'ca', 'uk', 'usa', 'uae', 'dnc', 'ok', 'id', 'pr', 'hr', 'it', 'vip', 'na') and length(w) <= 3 then upper(w)
                           when position('''' in w) > 0 then upper(left(w, 1)) || lower(substr(w, 2))
                           else initcap(w) end;
  end loop;
  return left(array_to_string(v_out, ' '), 120);
end $$;

-- Two words of the same position differ only where both are long ("karisma"/"karishma"), never "not"/"now".
create function customer.std_long_word_diff(p_a text, p_b text) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(a) = cardinality(b)
     and not exists (select 1 from generate_subscripts(a, 1) k where a[k] <> b[k] and (length(a[k]) < 5 or length(b[k]) < 5))
    from (select string_to_array(p_a, ' ') as a, string_to_array(p_b, ' ') as b) x;
$$;

-- The outcome for a spelling of such a field that no existing value fits.
create function customer.std_own_words_result(f customer.field_catalog, p_input text, p_key text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_written text[]; v_label text;
begin
  select coalesce(array_agg(x), '{}') into v_written
    from (select jsonb_array_elements_text(s.examples) as x from customer.std_value_stats s where s.field_key = f.key and s.input_key = p_input) e;
  if p_key !~ '[a-z]' then
    return jsonb_build_object('outcome', 'review', 'method', 'own_words', 'evidence', jsonb_build_object('rule', 'no_letters'));
  end if;
  if length(p_key) > 80 or cardinality(string_to_array(p_key, ' ')) > 12 then
    return jsonb_build_object('outcome', 'review', 'method', 'own_words', 'evidence', jsonb_build_object('rule', 'too_long_for_a_list'));
  end if;
  -- "A" and "A+" share a spelling key: a person says whether they are the same.
  if (select count(distinct regexp_replace(lower(x), '[^a-z0-9+&#%]', '', 'g')) from unnest(v_written) x) > 1 then
    return jsonb_build_object('outcome', 'review', 'method', 'own_words', 'evidence', jsonb_build_object('rule', 'written_with_different_symbols', 'written', to_jsonb(v_written)));
  end if;
  v_label := coalesce(customer.std_tidy_label(v_written[1]), customer.std_tidy_label(p_key));
  return jsonb_build_object('outcome', 'resolved', 'method', 'own_words',
    'outputs', jsonb_build_array(jsonb_build_object('field', coalesce(f.output_field, f.key), 'create', jsonb_build_object('domain', f.ref_domain, 'label', v_label))),
    'evidence', jsonb_build_object('rule', 'the_list_is_what_the_sheets_write', 'label', v_label));
end $$;
revoke all on function customer.std_tidy_label(text), customer.std_long_word_diff(text, text),
  customer.std_own_words_result(customer.field_catalog, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Starter spellings (a value that exists only gains spellings; no spelling gets a second meaning)
-- ---------------------------------------------------------------------------
do $$
declare d text;
begin
  foreach d in array array['google_review', 'marketing_message', 'thank_you_note', 'client_bought_any_product', 'gift_given'] loop
    continue when not exists (select 1 from customer.field_catalog where key = d and ref_domain = d and policy = 'reference');
    perform customer.std_seed(d, 'Yes', array['y', 'yes', 'yess', 'yes done', 'done', 'haan', 'ha', 'han', 'given', 'sent']);
    perform customer.std_seed(d, 'No', array['n', 'no', 'nahi', 'nhi', 'not done', 'not given', 'not sent']);
  end loop;
  if exists (select 1 from customer.field_catalog where key = 'wedding_month' and ref_domain = 'wedding_month' and policy = 'reference') then
    perform customer.std_seed('wedding_month', x.label, x.aliases) from (values
      ('January', array['jan', '1', '01']), ('February', array['feb', 'febuary', 'feburary', '2', '02']), ('March', array['mar', '3', '03']),
      ('April', array['apr', '4', '04']), ('May', array['5', '05']), ('June', array['jun', '6', '06']), ('July', array['jul', '7', '07']),
      ('August', array['aug', '8', '08']), ('September', array['sep', 'sept', '9', '09']), ('October', array['oct', '10']),
      ('November', array['nov', '11']), ('December', array['dec', '12'])) as x(label, aliases);
  end if;
  -- What was written only; a gender is never guessed from a name or a title.
  if exists (select 1 from customer.field_catalog where key = 'gender' and ref_domain = 'gender' and policy = 'reference') then
    perform customer.std_seed('gender', 'Male', array['m', 'male', 'gents', 'gent', 'man']);
    perform customer.std_seed('gender', 'Female', array['f', 'female', 'ladies', 'lady', 'woman']);
  end if;
  if exists (select 1 from customer.field_catalog where key = 'marital_status' and ref_domain = 'marital_status' and policy = 'reference') then
    perform customer.std_seed('marital_status', x.label, x.aliases) from (values
      ('Married', array['maried', 'marriage done']), ('Unmarried', array['single', 'not married', 'unmaried']),
      ('Engaged', array['engagement done']), ('Divorced', '{}'::text[]), ('Widowed', array['widow', 'widower'])) as x(label, aliases);
  end if;
  if exists (select 1 from customer.field_catalog where key = 'communication_preference' and ref_domain = 'communication_preference' and policy = 'reference') then
    perform customer.std_seed('communication_preference', x.label, x.aliases) from (values
      ('WhatsApp', array['whatsapp', 'whats app', 'watsapp', 'whatsap', 'wa']), ('Call', array['call', 'phone', 'phone call', 'calling']),
      ('SMS', array['sms', 'text', 'message']), ('Email', array['email', 'e mail', 'mail'])) as x(label, aliases);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3 and 1. The rule engine, version 3
-- ---------------------------------------------------------------------------
create or replace function customer.std_engine_version() returns integer language sql immutable as $$ select 3 $$;

do $$
declare body text; p text[]; k integer;
  v_patches text[][] := array[
    -- Store, with or without "MK".
    [$o$  -- Sensitive fields (community, gender): a place written there moves to its place field$o$,
     $n$  -- Version 3: a store written with or without "MK" ("Andheri", "MK Andheri").
  if f.key = 'store' then
    foreach v_try in array array[regexp_replace(v_key, '^mk ', ''), 'mk ' || v_key] loop
      continue when v_try = v_key or v_try = '';
      v_ids := customer.ref_lookup(f.ref_domain, v_try);
      if cardinality(v_ids) = 1 then
        return jsonb_build_object('outcome', 'resolved', 'method', 'store_prefix', 'outputs', jsonb_build_array(customer.std_engine_output(f, v_ids[1])),
          'evidence', jsonb_build_object('rule', 'same_store_with_or_without_mk', 'matched', customer.ref_brief(v_ids[1])));
      end if;
    end loop;
  end if;

  -- Sensitive fields (community, gender): a place written there moves to its place field$n$],
    -- Stricter spelling matches where the list is what the sheets write.
    [$o$  v_max := case when v_key ~ '[0-9]' then 0$o$,
     $n$  v_max := case when v_key ~ '[0-9]' then 0
                when f.std_own_words then case when v_len >= 8 then 1 else 0 end$n$],
    [$o$               and cardinality(string_to_array(a.alias_key, ' ')) = v_n$o$,
     $n$               and cardinality(string_to_array(a.alias_key, ' ')) = v_n
               and (not f.std_own_words or customer.std_long_word_diff(a.alias_key, v_key))$n$],
    [$o$      elsif v_cdist[1] <= v_max + 1 then$o$,
     $n$      elsif v_cdist[1] <= v_max + 1 and not f.std_own_words then$n$],
    -- What the sheets write becomes the list.
    [$o$  return jsonb_build_object('outcome', 'ai', 'method', 'none', 'evidence', jsonb_build_object('rule', 'no_known_value_fits'));$o$,
     $n$  -- Version 3: the list is what the sheets write; such a field never goes to the AI.
  if f.std_own_words then
    return customer.std_own_words_result(f, p_key, v_key);
  end if;

  return jsonb_build_object('outcome', 'ai', 'method', 'none', 'evidence', jsonb_build_object('rule', 'no_known_value_fits'));$n$]];
begin
  body := replace(pg_get_functiondef('customer.std_engine_eval(text,text)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0502: std_engine_eval has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Learn once, then rules
-- ---------------------------------------------------------------------------
alter table customer.ref_aliases add column learned_rule uuid references customer.std_rules(id) on delete cascade;
comment on column customer.ref_aliases.learned_rule is
  'Migration 0502: the approved decision this spelling was learned from; removed when that decision is undone.';
create index ref_aliases_learned_rule_idx on customer.ref_aliases (learned_rule) where learned_rule is not null;

-- Saves the spelling of an approved decision on its one value (own list only; never a second meaning).
create function customer.std_learn_rule(p_rule uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r customer.std_rules; f customer.field_catalog; v_value uuid; v_written text;
begin
  select * into r from customer.std_rules where id = p_rule;
  if r.id is null or r.status <> 'approved' or r.source is not null or jsonb_typeof(r.outputs) <> 'array' or jsonb_array_length(r.outputs) <> 1 then return false; end if;
  f := customer.field_policy(r.field_key);
  if f.key is null or f.policy = 'none' or f.ref_domain is null then return false; end if;
  if not (r.outputs -> 0 ? 'code') or split_part(r.outputs -> 0 ->> 'code', ':', 1) <> f.ref_domain then return false; end if;
  if r.input_key is null or r.input_key !~ '[a-z]' or customer.std_placeholder(r.input_key) or length(r.input_key) > 80 then return false; end if;
  v_value := customer.ref_by_code(r.outputs -> 0 ->> 'code');
  if v_value is null or exists (select 1 from customer.ref_aliases where domain = f.ref_domain and alias_key = r.input_key) then return false; end if;
  -- A decision that drops words ("cold coffee" -> Coffee) is not learned: it would spread the loss.
  if cardinality(string_to_array(r.input_key, ' ')) > (select max(cardinality(string_to_array(a.alias_key, ' '))) from customer.ref_aliases a where a.value_id = v_value) then
    return false;
  end if;
  select coalesce(s.examples ->> 0, r.input_key) into v_written from customer.std_value_stats s where s.field_key = r.field_key and s.input_key = r.input_key;
  insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind, learned_rule)
  values (v_value, f.ref_domain, left(coalesce(v_written, r.input_key), 200), r.input_key,
          case when length(replace(r.input_key, ' ', '')) <= 3 then 'abbreviation' else 'spelling' end, r.id)
  on conflict (value_id, alias_key) do nothing;
  return found;
end $$;
revoke all on function customer.std_learn_rule(uuid) from public, anon, authenticated;

create function customer.on_std_rule_learn() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'approved' then
    perform customer.std_learn_rule(new.id);
  elsif tg_op = 'UPDATE' and old.status = 'approved' then
    delete from customer.ref_aliases where learned_rule = new.id;
  end if;
  return null;
end $$;
create trigger std_rules_learn after insert or update of status, outputs on customer.std_rules
  for each row execute function customer.on_std_rule_learn();

-- Earlier decisions are learned now.
select count(*) filter (where customer.std_learn_rule(r.id)) from customer.std_rules r where r.status = 'approved' and r.source is null;

-- ---------------------------------------------------------------------------
-- 5. The pass looks again at a list's own words once the list learned more
-- ---------------------------------------------------------------------------
do $$
declare body text;
  v_old text := $o$or (e.outcome in ('ai', 'review') and e.evaluated_at < l.at)$o$;
  v_new text := $n$or ((e.outcome in ('ai', 'review') or (e.method = 'own_words' and e.rule_id is null)) and e.evaluated_at < l.at)$n$;
begin
  body := replace(pg_get_functiondef('public.customer_std_rules_pass()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0502: customer_std_rules_pass has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The table: a rule fix comes before an AI suggestion
-- ---------------------------------------------------------------------------
do $$
declare body text;
  v_patches text[][] := array[
    [$o$                    WHEN (b.draft_id IS NOT NULL) THEN 'check'::text$o$,
     $n$                    WHEN ((b.draft_id IS NOT NULL) AND NOT ((b.outcome = 'resolved'::text) AND (b.draft_by = 'ai'::text))) THEN 'check'::text$n$],
    [$o$                    WHEN (b.draft_id IS NOT NULL) THEN b.draft_by$o$,
     $n$                    WHEN ((b.draft_id IS NOT NULL) AND NOT ((b.outcome = 'resolved'::text) AND (b.draft_by = 'ai'::text))) THEN b.draft_by$n$]];
  k integer;
begin
  body := pg_get_viewdef('customer.std_board_rows'::regclass);
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0502: std_board_rows has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute 'create or replace view customer.std_board_rows as ' || body;
end $$;

do $$
declare body text;
  v_old text := $o$when z.draft_id is not null then z.draft_outputs$o$;
  v_new text := $n$when z.draft_id is not null and z.status <> 'rule_ready' then z.draft_outputs$n$;
  v_old2 text := $o$when z.status = 'waiting' and z.stat = 'pending' then 'Answers not read yet' end)$o$;
  v_new2 text := $n$when z.status = 'waiting' and z.stat = 'pending' then 'Answers not read yet'
                                when z.status = 'rule_ready' and z.draft_by = 'ai' then 'Rules can do this; the AI''s suggestion is not needed' end)$n$;
begin
  body := replace(pg_get_functiondef('public.customer_std_board(text,text,text,integer)'::regprocedure), E'\r', '');
  if position(v_old in body) = 0 or position(v_old2 in body) = 0 then raise exception '0502: customer_std_board has changed'; end if;
  execute replace(replace(body, v_old, v_new), v_old2, v_new2);
end $$;
