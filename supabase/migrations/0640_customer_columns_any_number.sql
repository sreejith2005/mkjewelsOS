-- 0640: any number of columns in the client table and in exports (owner 2026-12-26).
-- Postgres refuses more than 100 arguments to a function, and both functions built one jsonb_build_object with two
-- arguments per column, so 51 columns always failed ("cannot pass more than 100 arguments to a function").

/** The most columns a table or a file may have; the web app has the same number (CUSTOMER_MAX_COLUMNS). */
create function customer.max_columns() returns integer language sql immutable parallel safe set search_path = '' as $$ select 250 $$;

/**
 * SQL for one JSON object with the chosen fields of the catalog, built in parts of at most 40 fields. Fields the
 * person may not see are left out; null when none is left. Reads c (customer.clients) and a (customer.client_answers).
 */
create function customer.fields_object_sql(p_columns text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if cardinality(p_columns) > customer.max_columns() then
    raise exception 'Choose up to % columns', customer.max_columns() using errcode = '22023';
  end if;
  return (select '(' || string_agg('jsonb_build_object(' || x.pairs || ')', ' || ' order by x.part) || ')'
            from (select (f.n - 1) / 40 as part, string_agg(format('%L, %s', f.key, f.expr), ', ' order by f.n) as pairs
                    from (select fc.key, fc.expr, row_number() over (order by u.n) as n
                            from unnest(p_columns) with ordinality u(k, n) join customer.field_catalog fc on fc.key = u.k
                           where customer.can_see_field(fc.key)) f
                   group by 1) x);
end $$;
revoke all on function customer.max_columns(), customer.fields_object_sql(text[]) from public, anon, authenticated;

do $patch$
declare v text; w text;
begin
  -- The table.
  v := pg_get_functiondef('public.customer_table__unmasked(jsonb)'::regprocedure);
  w := replace(v, $a$from (select x from jsonb_array_elements_text(r -> 'columns') x limit 60) t;$a$, $b$from jsonb_array_elements_text(r -> 'columns') x;$b$);
  w := replace(w, $a$  for f in select fc.* from customer.field_catalog fc join unnest(v_cols) with ordinality u(k, n) on u.k = fc.key
             where customer.can_see_field(fc.key) order by u.n loop
    v_select := v_select || format('%L, %s, ', f.key, f.expr);
  end loop;
  if v_select = '' then raise$a$, $b$  v_select := customer.fields_object_sql(v_cols);
  if v_select is null then raise$b$);
  w := replace(w, $a$''values'', jsonb_build_object(%s)) as row'$a$, $b$''values'', %s) as row'$b$);
  w := replace(w, 'left(v_select, length(v_select) - 2)', 'v_select');
  if w ~ 'limit 60' or w !~ 'fields_object_sql' or w ~ 'length\(v_select\)' or w !~ '''''values'''', %s\) as row' then raise exception '0640: customer_table has changed; review the patch'; end if;
  execute w;

  -- The rows of an export.
  v := pg_get_functiondef('public.customer_export_rows__unmasked(uuid, integer, integer)'::regprocedure);
  w := replace(v, $a$  for f in select fc.* from customer.field_catalog fc join unnest(e.columns) with ordinality u(k, n) on u.k = fc.key
             where customer.can_see_field(fc.key) order by u.n loop
    v_select := v_select || format('%L, %s, ', f.key, f.expr);
  end loop;
  if v_select = '' then raise$a$, $b$  v_select := customer.fields_object_sql(e.columns);
  if v_select is null then raise$b$);
  w := replace(w, $a$''values'', jsonb_build_object(%s)) order by$a$, $b$''values'', %s) order by$b$);
  w := replace(w, 'left(v_select, length(v_select) - 2)', 'v_select');
  if w !~ 'fields_object_sql' or w ~ 'length\(v_select\)' or w !~ '''''values'''', %s\) order by' then raise exception '0640: customer_export_rows has changed; review the patch'; end if;
  execute w;

  -- The start of an export: the same limit, from the same place.
  v := pg_get_functiondef('public.customer_export_start__unmasked(jsonb)'::regprocedure);
  w := replace(v, $a$if cardinality(v_cols) > 250 then raise exception 'An export holds up to 250 columns' using$a$, $b$if cardinality(v_cols) > customer.max_columns() then raise exception 'An export holds up to % columns', customer.max_columns() using$b$);
  if w = v then raise exception '0640: customer_export_start has changed; review the patch'; end if;
  execute w;
end $patch$;
