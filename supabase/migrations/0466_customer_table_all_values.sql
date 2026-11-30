-- 0466: the Customer table offers every value ever written, and filters on it.
--
-- Owner, 2026-11-30: "it was most probably not showing all the values that we
-- might have collected from occupations ... i want to be able to see all data
-- till date ... even if it is written as wrong spelling ... select those or
-- filter those ... export and send broadcast to that occupation".
--
-- Before: the value list came from one projected value per customer, capped at
-- 300, and a standardized field folded everything not yet standardized into
-- one row that could not be chosen.
-- Now:
--   * A standardized field lists its standard values (with their counts) and
--     every spelling not standardized yet, as written ("As written", code
--     "@<spelling>"), with the customers who wrote it.
--   * Any other field with answers lists every distinct answer ever written by
--     any customer (not only their current one), up to 2,000, searchable.
--   * A filter on "@<spelling>" finds every customer who ever wrote it, in any
--     answer of that field; a filter on a standard value includes the values
--     under it (Coffee includes Cold Coffee).

-- The answer fields behind a table field (lead source and first contact
-- channel behind "How they found us").
create function customer.table_field_sources(p_field text) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(f.key order by f.key), '{}') from customer.field_catalog f
   where f.key = p_field or (f.output_field = p_field and f.key <> p_field);
$$;
revoke all on function customer.table_field_sources(text) from public, anon, authenticated;

create or replace function public.customer_table_values(p_field text, p_q text default null, p_franchise text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid; v_view uuid[]; f customer.field_catalog; v_rows jsonb; v_where text; v_q text := btrim(coalesce(p_q, ''));
  v_keys text[]; v_multi boolean; v_written jsonb; v_qkey text := customer.std_key(p_q);
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into f from customer.field_catalog where key = p_field and data_type in ('text', 'list');
  if f.key is null or not customer.can_see_field(f.key) then raise exception 'This field has no list of values' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  v_where := format('c.tenant_id = %L and c.archived_at is null and c.merged_into_client_id is null', v_tenant);
  if v_view is not null then v_where := v_where || format(' and c.franchise_group_id = any (%L::uuid[])', v_view); end if;
  v_keys := customer.table_field_sources(f.key);
  v_multi := coalesce((select bool_or(multi) from customer.field_catalog where key = any (v_keys)), false);

  -- Every answer as written, counted by customer: for a standardized field
  -- only the spellings not standardized yet; otherwise all of them.
  if exists (select 1 from customer.client_field_values v where v.field_key = any (v_keys) limit 1) then
    select coalesce(jsonb_agg(jsonb_build_object('value', t.label, 'code', '@' || t.k, 'count', t.n, 'written', true) order by t.n desc, t.label), '[]')
      into v_written
      from (
        select w.k, (array_agg(w.raw order by w.raw))[1] as label, count(distinct w.client_id) as n
          from (
            select customer.std_key(p.part) as k, btrim(p.part) as raw, v.client_id
              from customer.client_field_values v
              join customer.clients c on c.id = v.client_id
              cross join lateral unnest(case when v_multi then string_to_array(v.value, ',') else array[v.value] end) p(part)
             where v.field_key = any (v_keys) and v.source <> 'std_derived'
               and c.tenant_id = v_tenant and c.archived_at is null and c.merged_into_client_id is null
               and (v_view is null or c.franchise_group_id = any (v_view))
               and (f.code_expr is null or not exists (
                     select 1 from customer.value_interpretations i
                      where i.field_value_id = v.id and coalesce(i.part, v.value) = btrim(p.part) and i.status in ('standardized', 'missing')))
          ) w
         where w.k is not null and (v_qkey is null or w.k like '%' || v_qkey || '%')
         group by w.k
         order by count(distinct w.client_id) desc, w.k
         limit 2000) t;
  else
    v_written := '[]';
  end if;

  if f.code_expr is not null then
    execute format(
      'select coalesce(jsonb_agg(jsonb_build_object(''value'', coalesce(r.label, t.code), ''code'', t.code, ''count'', t.n,'
      || ' ''parent'', (select p.label from customer.ref_values p where p.id = r.parent_id and r.domain <> ''place'')) order by t.n desc, r.label), ''[]''::jsonb) from ('
      || ' select z as code, count(distinct c.id) n from customer.clients c'
      || ' cross join lateral jsonb_array_elements_text(case jsonb_typeof(%1$s) when ''array'' then %1$s when ''string'' then jsonb_build_array(%1$s) else ''[]''::jsonb end) z'
      || ' where %2$s group by z) t'
      || ' left join customer.ref_values r on r.id = customer.ref_by_code(t.code)'
      || ' where %3$L = '''' or r.label ilike %4$L or exists (select 1 from customer.ref_aliases a where a.value_id = r.id and a.alias ilike %4$L)',
      f.code_expr, v_where, v_q, '%' || v_q || '%') into v_rows;
    return v_rows || v_written;
  end if;
  if jsonb_array_length(v_written) > 0 then return v_written; end if;
  -- Fields without answers of their own (computed): their values.
  execute format(
    'select coalesce(jsonb_agg(jsonb_build_object(''value'', v, ''count'', n) order by n desc, v), ''[]''::jsonb) from ('
    || ' select v, count(*) n from (select %s from customer.clients c left join customer.client_answers a on a.client_id = c.id where %s) x(v)'
    || ' where nullif(btrim(v), '''') is not null and (%L = '''' or v ilike %L) group by v order by count(*) desc, v limit 2000) t',
    case when f.data_type = 'list' then format('unnest(%s)', f.expr) else f.expr end, v_where, v_q, '%' || v_q || '%') into v_rows;
  return v_rows;
end $$;

-- Filters: "@<spelling>" (any answer that wrote it) and standard values with
-- the values under them, alone or together.
create function customer._patch_0466(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0466: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0466('customer.table_condition(jsonb,integer)'::regprocedure,
  $o$  if f.code_expr is not null and coalesce(p_node ->> 'op', '') in ('is_any_of', 'is_none_of', 'has_any_of', 'has_none_of')
     and jsonb_typeof(p_node -> 'value') = 'array'
     and exists (select 1 from jsonb_array_elements_text(p_node -> 'value') x where x ~ '^[a-z][a-z0-9_]*:[a-z0-9]')
     and not exists (select 1 from jsonb_array_elements_text(p_node -> 'value') x where x !~ '^[a-z][a-z0-9_]*:[a-z0-9]') then
    if jsonb_array_length(p_node -> 'value') > 500 then raise exception 'Choose 1 to 500 values' using errcode = '22023'; end if;
    -- Containment on the indexed codes; a customer is one row however many of its values match.
    v_like := substring(f.code_expr from '-> ''([a-z_]+)''');
    select string_agg(format('c.std_codes @> %L or c.std_codes @> %L', jsonb_build_object(v_like, z), jsonb_build_object(v_like, jsonb_build_array(z))), ' or ')
      into v_part
      from (select coalesce(customer.ref_code(customer.ref_by_code(x)), x) as z from jsonb_array_elements_text(p_node -> 'value') x) t;
    return case when p_node ->> 'op' in ('is_any_of', 'has_any_of') then '(' || v_part || ')' else 'not (' || v_part || ')' end;
  end if;$o$,
  $n$  -- Standard values (with the values under them) and answers as written ("@<spelling>", 0466).
  if coalesce(p_node ->> 'op', '') in ('is_any_of', 'is_none_of', 'has_any_of', 'has_none_of')
     and jsonb_typeof(p_node -> 'value') = 'array'
     and exists (select 1 from jsonb_array_elements_text(p_node -> 'value') x where x ~ '^@.' or (f.code_expr is not null and x ~ '^[a-z][a-z0-9_]*:[a-z0-9]'))
     and not exists (select 1 from jsonb_array_elements_text(p_node -> 'value') x where not (x ~ '^@.' or (f.code_expr is not null and x ~ '^[a-z][a-z0-9_]*:[a-z0-9]'))) then
    if jsonb_array_length(p_node -> 'value') > 500 then raise exception 'Choose 1 to 500 values' using errcode = '22023'; end if;
    v_parts := '{}';
    if f.code_expr is not null then
      v_like := substring(f.code_expr from '-> ''([a-z_]+)''');
      select string_agg(format('c.std_codes @> %L or c.std_codes @> %L', jsonb_build_object(v_like, z), jsonb_build_object(v_like, jsonb_build_array(z))), ' or ')
        into v_part
        from (select distinct customer.ref_code(y) as z
                from jsonb_array_elements_text(p_node -> 'value') x
                cross join lateral unnest(coalesce(customer.ref_with_children(customer.ref_by_code(x)), '{}')) y
               where x !~ '^@') t;
      if v_part is not null then v_parts := v_parts || ('(' || v_part || ')'); end if;
    end if;
    select array_agg(customer.std_key(substr(x, 2))) into v_text from jsonb_array_elements_text(p_node -> 'value') x where x ~ '^@.';
    if v_text is not null then
      v_parts := v_parts || format(
        '(exists (select 1 from customer.client_field_values w where w.client_id = c.id and w.field_key = any (%L::text[])'
        || ' and (customer.std_key(w.value) = any (%L::text[]) or exists (select 1 from unnest(string_to_array(w.value, '','')) wp where customer.std_key(wp) = any (%L::text[])))))',
        customer.table_field_sources(f.key), v_text, v_text);
    end if;
    if cardinality(v_parts) = 0 then return 'false'; end if;
    v_part := array_to_string(v_parts, ' or ');
    return case when p_node ->> 'op' in ('is_any_of', 'has_any_of') then '(' || v_part || ')' else 'not (' || v_part || ')' end;
  end if;$n$, 1);
drop function customer._patch_0466(regprocedure, text, text, integer);
