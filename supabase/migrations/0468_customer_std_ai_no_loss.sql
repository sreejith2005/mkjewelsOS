-- 0468: an AI answer may never lose what was written; every list-like field is
-- cleaned.
--
-- Owner, 2026-11-30 16:48: "COLD COFFEE" was suggested as Coffee, "MASALA TEA"
-- as "Tea,Coffee", "Coffee, Normal Sugar" as Coffee without the sugar; "i
-- want as much data as possible"; and only City, Beverage, State and
-- Community had suggestions - "i want it to be done on every single column".
--
-- Cause: the instruction to keep detail was only in the prompt; nothing
-- checked it. Fields used by other rules (ticket size, buyer status, data
-- status, contact type, wrong number and do-not-contact details) were left
-- out in 0464, and newly cleaned fields were still being read.
--
-- Now:
--   * customer.std_lost_words(spelling, outputs): the written words an answer
--     does not keep (in a value's name, spellings or place path, a new value's
--     name or parent, or a kept detail; small typos, abbreviations like
--     "Engg" and initials like "CA" count as kept; "and", "with"... do not
--     need keeping; "not given", "invalid" and "can't tell" keep nothing by
--     design).
--   * An answer that loses words is repaired when the AI chose a broader value
--     whose words are all in the spelling: "COLD COFFEE" -> new value Cold
--     Coffee under Coffee; "SOUTH MUMBAI" -> new area South Mumbai in Mumbai.
--     Otherwise the AI is asked again with the lost words named (up to 3
--     times), and only then does it reach a person, marked "Would lose: ...".
--   * Values whose name holds a comma in a list that takes several values
--     ("Tea,Coffee") are never offered to the AI.
--   * Every list-like answer field is cleaned. Ticket size, buyer status, data
--     status, contact type, wrong-number and do-not-contact details are safe
--     to clean: the tags, buyer marks and data problems read the answers as
--     written (customer.current_answer), never the cleaned value.
--     Free text (feedback, testimonials, remarks, notes, addresses) is not.
--   * Waiting AI suggestions that lose words, and suggestions for spellings
--     that no longer exist (a list that now takes several values reads
--     "Coffee, Normal Sugar" as two parts), go back to the AI.
--   * "Needs you" also lists the fields the AI is still reading.

set statement_timeout = '30min';

-- 1. Every list-like field.
update customer.field_catalog f
   set policy = 'reference', ref_domain = coalesce(f.ref_domain, f.key), multi = x.multi,
       code_expr = coalesce(f.code_expr, format('(c.std_codes -> %L)', f.key))
  from (values ('client_category', false), ('buyer_status', false), ('data_status', false), ('contact_type', false),
               ('wrong_number_reason', false), ('wrong_number_call_status', false), ('do_not_contact_reason', false),
               ('do_not_contact_noted_by', false), ('salesperson', false), ('client_bought_any_product', false),
               ('marketing_message', false), ('google_review', false), ('thank_you_note', false)) as x(key, multi)
 where f.key = x.key and f.policy = 'none';

-- 2. Words.
create function customer.std_word_skip(p_word text) returns boolean
language sql immutable set search_path = '' as $$
  select p_word in ('and', 'with', 'the', 'of', 'a', 'an', 'for', 'in', 'at', 'to', 'or', 'by', 'on', 'from', 'near', 'n', 'nd');
$$;

-- The names an answer's outputs carry, as phrases (std_key).
create function customer.std_output_phrases(p_outputs jsonb) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct k), '{}') from (
    select customer.std_key(t.txt) as k from (
      -- An existing value: its name, every spelling, and its place path.
      select a.alias_key as txt from jsonb_array_elements(p_outputs) o
        join customer.ref_aliases a on a.value_id = customer.ref_by_code(o ->> 'code') where o ? 'code'
      union all select customer.ref_path(customer.ref_by_code(o ->> 'code')) from jsonb_array_elements(p_outputs) o where o ? 'code'
      -- A new value: its name and its parent's path.
      union all select o -> 'create' ->> 'label' from jsonb_array_elements(p_outputs) o where o ? 'create'
      union all select o -> 'new' ->> 'label' from jsonb_array_elements(p_outputs) o where o ? 'new'
      union all select customer.ref_path(customer.ref_by_code(coalesce(o -> 'create' ->> 'parent', o -> 'new' ->> 'parent'))) from jsonb_array_elements(p_outputs) o
       where o ? 'create' or o ? 'new'
      -- A kept detail.
      union all select o ->> 'text' from jsonb_array_elements(p_outputs) o where o ? 'text') t
     where t.txt is not null) x
   where k is not null;
$$;
revoke all on function customer.std_output_phrases(jsonb) from public, anon, authenticated;

-- The written words an answer loses.
create function customer.std_lost_words(p_input text, p_outputs jsonb) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v_have text[]; v_phrases text[]; v_lost text[] := '{}'; w text;
begin
  -- Saying "not given", "not a real value" or "can't tell" keeps nothing by design.
  if exists (select 1 from jsonb_array_elements(coalesce(p_outputs, '[]')) o where o ? 'status') then return '{}'; end if;
  v_phrases := customer.std_output_phrases(p_outputs);
  v_have := array(select distinct w2 from unnest(v_phrases) ph, regexp_split_to_table(ph, ' ') w2 where w2 <> '');
  for w in select x from regexp_split_to_table(coalesce(customer.std_key(p_input), ''), ' ') x where x <> '' loop
    continue when customer.std_word_skip(w);
    continue when w = any (v_have);
    -- Small typos ("coffe", "mumbaii").
    continue when length(w) >= 4 and exists (select 1 from unnest(v_have) h where length(h) >= 3 and extensions.similarity(h, w) >= 0.45);
    -- Abbreviations ("engg" for engineer, "dr" for doctor).
    continue when length(w) between 2 and 5 and w !~ '^[0-9]+$'
              and exists (select 1 from unnest(v_have) h where length(h) > length(w) and left(h, 2) = left(w, 2)
                            and h like left(w, 1) || '%' and (left(h, 3) = left(w, 3) or w ~ '^[a-z]{2}$'));
    -- Initials ("ca" for chartered accountant).
    continue when length(w) between 2 and 4 and exists (
      select 1 from unnest(v_phrases) ph
       where (select string_agg(left(x, 1), '' order by n) from regexp_split_to_table(ph, ' ') with ordinality t(x, n) where x <> '') = w);
    v_lost := v_lost || w;
  end loop;
  return v_lost;
end $$;
revoke all on function customer.std_lost_words(text, jsonb) from public, anon, authenticated;

-- A lossy answer that picked a broader value whose words are all written:
-- keep the full value as written, under the broader one.
create function customer.std_repair_lossy(p_field text, p_input text, p_example text, p_outputs jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f customer.field_catalog; o jsonb; v_value uuid; v_kind text; v_label text; v_words text[];
begin
  f := customer.field_policy(p_field);
  if jsonb_array_length(p_outputs) <> 1 then return null; end if;
  o := p_outputs -> 0;
  if not o ? 'code' then return null; end if;
  v_value := customer.ref_by_code(o ->> 'code');
  v_kind := (select kind from customer.ref_values where id = v_value);
  v_words := regexp_split_to_array(customer.std_key((select label from customer.ref_values where id = v_value)), ' ');
  -- Every word of the broader value is written (Coffee in "Cold Coffee").
  if exists (select 1 from unnest(v_words) w where ' ' || p_input || ' ' not like '% ' || w || ' %') then return null; end if;
  if p_example is null or length(btrim(p_example)) not between 2 and 80 or p_example ~ ',' then return null; end if;
  v_label := initcap(regexp_replace(btrim(p_example), '\s+', ' ', 'g'));
  if f.policy = 'place' then
    -- "South Mumbai": an area of the city written.
    if v_kind <> 'city' then return null; end if;
    return jsonb_build_array(jsonb_build_object('field', 'city', 'create',
      jsonb_build_object('domain', 'place', 'label', v_label, 'kind', 'locality', 'parent', customer.ref_code(v_value))));
  end if;
  if split_part(o ->> 'code', ':', 1) <> f.ref_domain or coalesce(o ->> 'field', '') <> coalesce(f.output_field, f.key) then return null; end if;
  return jsonb_build_array(jsonb_build_object('field', o ->> 'field', 'create',
    jsonb_build_object('domain', f.ref_domain, 'label', v_label, 'kind', null, 'parent', customer.ref_code(v_value))));
end $$;
revoke all on function customer.std_repair_lossy(text, text, text, jsonb) from public, anon, authenticated;

-- 3. The AI never sees "Tea,Coffee"-like values of a list that takes several values.
create or replace function customer.std_ai_values(p_domain text, p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(customer.ref_brief(t.id) order by t.n desc, t.label), '[]')
    from (select v.id, v.label, coalesce(c.customers, 0) as n from customer.ref_values v
            left join customer.std_ref_counts c on c.value_id = v.id
           where v.domain = p_domain and v.active
             and (p_domain <> 'place' or v.kind in ('country', 'state') or coalesce(c.customers, 0) > 0)
             and not (v.label ~ ',' and exists (select 1 from customer.field_catalog f where f.ref_domain = p_domain and f.multi))
           order by (v.kind in ('country', 'state')) desc nulls last, coalesce(c.customers, 0) desc, v.label
           limit p_limit) t;
$$;

-- 4. check: lossy answers are named, so the worker asks again at once.
--    Returns {"second": [keys for a second opinion], "lossy": {key: [lost words]}}.
create or replace function public.customer_std_ai_check(p_run uuid, p_answers jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare run customer.std_ai_runs; a jsonb; v_out jsonb; v_keys text[] := '{}'; v_lossy jsonb := '{}'; v_lost text[];
begin
  select * into run from customer.std_ai_runs where id = p_run;
  if run.id is null then raise exception 'Run not found' using errcode = 'P0002'; end if;
  for a in select x from jsonb_array_elements(coalesce(p_answers, '[]')) x loop
    continue when not exists (select 1 from customer.std_ai_items i where i.run_id = run.id and i.input_key = a ->> 'input_key');
    v_out := customer.std_ai_outputs(run.field_key, a);
    v_lost := case when v_out is not null then customer.std_lost_words(a ->> 'input_key', v_out) end;
    if v_out is not null and cardinality(v_lost) > 0
       and customer.std_repair_lossy(run.field_key, a ->> 'input_key',
             (select s.examples ->> 0 from customer.std_value_stats s where s.field_key = run.field_key and s.input_key = a ->> 'input_key'), v_out) is null then
      v_lossy := v_lossy || jsonb_build_object(a ->> 'input_key', to_jsonb(v_lost));
    elsif v_out is null or not (customer.std_ai_evidence(run.field_key, a ->> 'input_key', v_out, (a ->> 'confidence')::numeric, false) ->> 'auto')::boolean then
      v_keys := v_keys || (a ->> 'input_key');
    end if;
  end loop;
  v_keys := v_keys || array(select i.input_key from customer.std_ai_items i where i.run_id = run.id
                              and not exists (select 1 from jsonb_array_elements(coalesce(p_answers, '[]')) x where x ->> 'input_key' = i.input_key));
  return jsonb_build_object('second', to_jsonb(v_keys), 'lossy', v_lossy);
end $$;

-- 5. complete: repair or refuse lossy answers before anything is stored.
create function customer._patch_0468(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0468: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$  v_ev jsonb; v_rule uuid;$o$, $n$  v_ev jsonb; v_rule uuid; v_lost text[]; v_fix jsonb;$n$, 1);
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$    v_conf := least(greatest(coalesce(v_conf, 0), 0), 1);$o$,
  $n$    v_conf := least(greatest(coalesce(v_conf, 0), 0), 1);
    -- Never lose what was written (0468): repair, ask again, or show it as such.
    v_lost := customer.std_lost_words(q.input_key, v_use);
    if cardinality(v_lost) > 0 then
      v_fix := customer.std_repair_lossy(run.field_key, q.input_key,
                 (select s.examples ->> 0 from customer.std_value_stats s where s.field_key = run.field_key and s.input_key = q.input_key), v_use);
      if v_fix is not null then
        v_use := v_fix; v_lost := '{}'; v_agree := false; v_out2 := null;
        v_reason := left(coalesce(v_reason, '') || ' (kept as written, under the broader value)', 240);
      elsif q.attempts < 3 then
        update customer.std_ai_queue set state = 'pending', next_at = now() + interval '1 minute',
               last_error = 'Lost: ' || array_to_string(v_lost, ', '), updated_at = now()
         where field_key = q.field_key and input_key = q.input_key;
        n_retry := n_retry + 1;
        continue;
      end if;
    end if;$n$, 1);
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$    else
      v_ev := customer.std_ai_evidence(run.field_key, q.input_key, v_use, v_conf, v_agree);
    end if;$o$,
  $n$    else
      v_ev := customer.std_ai_evidence(run.field_key, q.input_key, v_use, v_conf, v_agree);
    end if;
    if cardinality(v_lost) > 0 then
      v_ev := jsonb_build_object('auto', false, 'why', 'Would lose: ' || array_to_string(v_lost, ', '));
    elsif v_fix is not null then
      -- The repair is the evidence: the full value as written, under the
      -- broader value whose words are all written (the AI's own confidence
      -- is kept on the rule unchanged).
      v_ev := jsonb_build_object('auto', true, 'why', 'kept as written, under ' ||
        (select label from customer.ref_values where id = customer.ref_by_code(v_use -> 0 -> 'create' ->> 'parent')));
    end if;$n$, 1);
-- A disagreement check uses the repaired answer's own evidence.
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$    if v_out is not null and v_out2 is not null and not v_agree then$o$,
  $n$    if v_out is not null and v_out2 is not null and not v_agree and v_fix is null then$n$, 1);
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$    a := null; b := null;$o$, $n$    a := null; b := null; v_fix := null;$n$, 1);
-- When only the second AI keeps every written word, its answer is the one used.
select customer._patch_0468('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $o$    v_agree := v_out is not null and v_out2 is not null and customer.std_outputs_key(v_out) = customer.std_outputs_key(v_out2);$o$,
  $n$    if v_out is not null and v_out2 is not null and cardinality(customer.std_lost_words(q.input_key, v_out)) > 0
       and cardinality(customer.std_lost_words(q.input_key, v_out2)) = 0 then
      v_out := null;
    end if;
    v_agree := v_out is not null and v_out2 is not null and customer.std_outputs_key(v_out) = customer.std_outputs_key(v_out2);$n$, 1);

-- The claim tells the AI what its last answer lost.
select customer._patch_0468('public.customer_std_ai_claim(integer)'::regprocedure,
  $o$      'current', case when q.recheck_rule is not null then ($o$,
  $n$      'earlier_problem', case when q.last_error like 'Lost: %' then 'Your earlier answer lost these written words: ' || substr(q.last_error, 7) || '. Keep every one of them.' end,
      'current', case when q.recheck_rule is not null then ($n$, 1);

-- 6. The minute job also sends lossy and outdated suggestions back to the AI.
select customer._patch_0468('customer.std_ai_prepare()'::regprocedure,
  $o$  update customer.std_ai_settings set counted_at = now(), counts = jsonb_build_object($o$,
  $n$  -- Suggestions that lose words, or whose spelling no longer exists: back to the AI.
  with stale as (
    update customer.std_rules r set status = 'rejected', ended_at = now(),
           reason = left(coalesce(r.reason, '') || ' (read again: it lost words, or the spelling changed)', 240)
     where r.id in (select r2.id from customer.std_rules r2
                     where r2.status = 'draft' and r2.proposed_by = 'ai'
                       and (cardinality(customer.std_lost_words(r2.input_key, r2.outputs)) > 0
                            or not exists (select 1 from customer.std_value_stats s where s.field_key = r2.field_key and s.input_key = r2.input_key))
                     limit 2000)
    returning r.field_key, r.input_key)
  insert into customer.std_ai_queue (field_key, input_key)
  select distinct st.field_key, st.input_key from stale st
   where exists (select 1 from customer.std_value_stats s where s.field_key = st.field_key and s.input_key = st.input_key)
  on conflict (field_key, input_key) do update set state = 'pending', next_at = now(), attempts = 0, updated_at = now();
  delete from customer.std_ai_queue q
   where q.state in ('pending', 'failed', 'review') and q.recheck_rule is null
     and not exists (select 1 from customer.std_value_stats s where s.field_key = q.field_key and s.input_key = q.input_key);

  update customer.std_ai_settings set counted_at = now(), counts = jsonb_build_object($n$, 1);

-- 7. "Needs you": the fields still being read (queue and first reading).
select customer._patch_0468('public.customer_std_ai_suggestions(text,text,integer,text,integer)'::regprocedure,
  $o$      'shown', (select count(*) from shown),$o$,
  $n$      'shown', (select count(*) from shown),
      'reading', (select coalesce(jsonb_agg(jsonb_build_object('field', t.key, 'label', t.label, 'spellings', t.spellings, 'reading', t.reading) order by t.spellings desc, t.label), '[]')
                    from (select f.key, f.label,
                                 (select count(*) from customer.std_ai_queue q where q.field_key = f.key and q.state in ('pending', 'asking')) as spellings,
                                 exists (select 1 from customer.std_jobs j where j.field_key = f.key and j.status in ('pending', 'running') and j.input_key is null) as reading
                            from customer.field_catalog f
                           where f.policy <> 'none' and (v_sensitive or not f.sensitive)) t
                   where t.spellings > 0 or t.reading),$n$, 1);
drop function customer._patch_0468(regprocedure, text, text, integer);

-- 8. Read the new fields, then let the minute job queue and re-check everything.
do $$
declare k text;
begin
  for k in select unnest(array['client_category', 'buyer_status', 'data_status', 'contact_type', 'wrong_number_reason', 'wrong_number_call_status',
                               'do_not_contact_reason', 'do_not_contact_noted_by', 'salesperson', 'client_bought_any_product', 'marketing_message',
                               'google_review', 'thank_you_note']) loop
    perform customer.enqueue_std_job(k, null, 'policy', null);
  end loop;
end $$;
update customer.std_ai_settings set enqueue_requested = true;

reset statement_timeout;
