-- 0551: the people search finds every customer (owner 2026-12-14: "everyone should be searchable").
--
--   * A customer with a data problem is found by the people search (client, family or referral ID,
--     any of their numbers, a name) and shown with its "Data problem: ..." label. Browsing, filters,
--     "Search all data", counts and exports without a search keep leaving them out unless "Include data
--     problems" is ticked (0544).
--   * A number is read as a number however it is written or pasted: with +91, 91, 0 or 0091 in front,
--     with spaces (also non-breaking ones from copy and paste), dashes, dots, slashes or brackets.

-- 1. Numbers, however written --------------------------------------------------------------------------
do $patch$
declare body text; n integer;
  old_text constant text := $o$if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); v_digits := regexp_replace(v_q, '\D', '', 'g'); end if;$o$;
  new_text constant text := $n$-- 0551: no letters and at least five digits is a number, whatever else was pasted with it.
  if v_q !~ '[[:alpha:]]' and length(regexp_replace(v_q, '\D', '', 'g')) >= 5 then
    v_phone := customer.normalize_phone(regexp_replace(v_q, '[^0-9+]', '', 'g'));
    v_digits := regexp_replace(v_q, '\D', '', 'g');
  end if;$n$;
begin
  body := replace(pg_get_functiondef('customer.search_client_ids(text,text[],boolean)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0551: expected 1 match in search_client_ids, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

-- 2. The list: a people search shows data-problem customers too ----------------------------------------
do $patch$
declare body text; n integer;
  old_text constant text := $o$            else customer.data_problem_shown(c.data_problems, c.data_review, coalesce((f ->> 'include_data_problems')::boolean, false)) end)$o$;
  new_text constant text := $n$            else v_q <> '' or customer.data_problem_shown(c.data_problems, c.data_review, coalesce((f ->> 'include_data_problems')::boolean, false)) end)$n$;
begin
  body := replace(pg_get_functiondef('public.customer_list(jsonb,integer,integer)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0551: expected 1 match in customer_list, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

-- 3. The table (and its exports): the same ---------------------------------------------------------------
do $patch$
declare body text; n integer;
  old_text constant text := $o$  if not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') then$o$;
  new_text constant text := $n$  if v_q = '' and not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') then$n$;
begin
  body := replace(pg_get_functiondef('customer.table_where(jsonb)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0551: expected 1 match in table_where, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;
