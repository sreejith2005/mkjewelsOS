-- 0645: choosing client columns in bulk (owner 2026-12-26): how many clients of the current result have each field,
-- and "My sets": columns a person saved under a name, kept with their other CRM preferences (0548).

/**
 * Clients of a request who have something in each field the person may see: {"total": n, "counts": {"city": n, …}}.
 * Yes/no fields count the yes answers and numbers the ones above zero: a column of only "No" or 0 says nothing.
 */
create function public.customer_field_counts__unmasked(p_request jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[]; v_counts jsonb := '{}'; v_part jsonb; v_answers text[]; r record;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  execute 'select array_agg(c.id) from ' || customer.matching_sql(p_request) into v_ids;
  if v_ids is null then return jsonb_build_object('total', 0, 'counts', v_counts); end if;

  -- Sheet answers: every client's answers are read once, not once per field.
  v_answers := array(select fc.key from customer.field_catalog fc
                      where fc.kind = 'answer' and fc.data_type in ('text', 'date') and fc.expr = customer.answer_expr(fc.key, fc.data_type) and customer.can_see_field(fc.key));
  select coalesce(jsonb_object_agg(x.key, x.n), '{}') into v_part from (
    select e.key, count(*) as n from customer.client_answers a cross join lateral jsonb_each_text(a.answers) e
     where a.client_id = any (v_ids) and e.key = any (v_answers) and btrim(e.value) <> '' group by e.key) x;
  v_counts := v_counts || v_part;
  -- Fields read through a query per client: as one set (0520).
  for r in select fc.key, fc.set_sql from customer.field_catalog fc where fc.set_sql is not null and customer.can_see_field(fc.key) loop
    execute format('select jsonb_build_object(%L, count(distinct s.id)) from (%s) s where s.id = any ($1) and nullif(btrim(s.v), '''') is not null', r.key, r.set_sql) into v_part using v_ids;
    v_counts := v_counts || v_part;
  end loop;
  -- The rest, 40 at a time (0640).
  for r in
    select string_agg(format('%L, count(*) filter (where %s)', x.key, x.test), ', ') as pairs, bool_or(x.test ~ '\ma\.') as answers from (
      select fc.key, (row_number() over (order by fc.sort_order, fc.key) - 1) / 40 as part, case
               -- Worked out for everyone, or only a name looked up: no need to work it out to know it is there.
               when fc.key in ('client_code', 'segment', 'lifecycle_stage', 'verification') then 'true'
               when fc.key = 'franchise' then 'c.franchise_group_id is not null'
               when fc.key = 'household_code' then 'c.household_id is not null'
               when fc.key in ('first_source', 'imported_from') then 'c.first_source is not null'
               when fc.data_type = 'list' then format('coalesce(cardinality(%s), 0) > 0', fc.expr)
               when fc.data_type = 'boolean' then fc.expr
               when fc.data_type = 'number' then format('%s > 0', fc.expr)
               when fc.data_type = 'text' then format('nullif(btrim(%s), '''') is not null', fc.expr)
               else format('%s is not null', fc.expr) end as test
        from customer.field_catalog fc where fc.set_sql is null and fc.key <> all (v_answers) and customer.can_see_field(fc.key)) x group by x.part
  loop
    execute format('select jsonb_build_object(%s) from customer.clients c %s where c.id = any ($1)', r.pairs,
                   case when r.answers then 'left join customer.client_answers a on a.client_id = c.id' else '' end) into v_part using v_ids;
    v_counts := v_counts || v_part;
  end loop;
  return jsonb_build_object('total', cardinality(v_ids),
    'counts', (select jsonb_object_agg(k, n) from jsonb_each(v_counts) e(k, n) where n <> '0'::jsonb));
end $$;

/** My sets: the whole list, replaced in one save. Name and phone are always shown, so a set holds the other columns. */
create function public.customer_column_sets_save__unmasked(p_sets jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me uuid; v_tenant uuid; v_sets jsonb := '[]'; s jsonb; v_name text; v_cols jsonb; v_names text[] := '{}';
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_me, v_tenant from public.current_profile();
  if v_me is null then raise exception 'Section access denied' using errcode = '42501'; end if;
  if jsonb_typeof(p_sets) is distinct from 'array' or jsonb_array_length(p_sets) > 30 then raise exception 'Keep up to 30 sets' using errcode = '22023'; end if;
  for s in select x from jsonb_array_elements(p_sets) x loop
    v_name := btrim(coalesce(s ->> 'name', ''));
    if length(v_name) not between 1 and 60 then raise exception 'Name the set (up to 60 letters)' using errcode = '22023'; end if;
    if lower(v_name) = any (v_names) then raise exception 'You already have a set called %', v_name using errcode = '22023'; end if;
    v_names := v_names || lower(v_name);
    if jsonb_typeof(s -> 'columns') is distinct from 'array' or jsonb_array_length(s -> 'columns') not between 1 and customer.max_columns()
       or exists (select 1 from jsonb_array_elements(s -> 'columns') x where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[a-z][a-z0-9_]{0,79}$') then
      raise exception 'A set holds 1 to % columns', customer.max_columns() using errcode = '22023';
    end if;
    select jsonb_agg(k order by n) into v_cols from (select k, min(n) as n from jsonb_array_elements_text(s -> 'columns') with ordinality u(k, n) group by k) d;
    v_sets := v_sets || jsonb_build_array(jsonb_build_object('name', v_name, 'columns', v_cols));
  end loop;
  insert into customer.profile_view_prefs as p (user_id, tenant_id, prefs) values (v_me, v_tenant, jsonb_build_object('column_sets', v_sets))
  on conflict (user_id) do update set prefs = p.prefs || excluded.prefs, updated_at = now();
  return v_sets;
end $$;

-- Saving how a profile looks keeps the sets.
do $patch$
declare v text; w text;
begin
  v := pg_get_functiondef('public.customer_view_prefs_save__unmasked(jsonb)'::regprocedure);
  w := replace(v, $a$insert into customer.profile_view_prefs (user_id, tenant_id, prefs) values (v_me, v_tenant, v)
  on conflict (user_id) do update set prefs = excluded.prefs, updated_at = now();$a$,
    $b$insert into customer.profile_view_prefs as p (user_id, tenant_id, prefs) values (v_me, v_tenant, v)
  on conflict (user_id) do update set prefs = excluded.prefs || jsonb_strip_nulls(jsonb_build_object('column_sets', p.prefs -> 'column_sets')), updated_at = now();$b$);
  if w = v then raise exception '0645: customer_view_prefs_save has changed; review the patch'; end if;
  execute w;
  v := pg_get_functiondef('customer.access_kind(text)'::regprocedure);
  w := replace(v, $a$'customer_search_rejected_words', 'crm_v2_clients'$a$, $b$'customer_search_rejected_words', 'customer_field_counts', 'crm_v2_clients'$b$);
  if w = v then raise exception '0645: customer.access_kind has changed; review the patch'; end if;
  execute w;
end $patch$;

-- Through the same generated wrapper as every customer function (0557, 0558).
create function public.customer_field_counts(p_request jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_field_counts');
    v_result := public.customer_field_counts__unmasked($1);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_field_counts', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[$1 ->> 'q']::text[]));
end $function$;
create function public.customer_column_sets_save(p_sets jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_result jsonb;
begin
  begin
    perform customer.count_access('customer_column_sets_save');
    v_result := public.customer_column_sets_save__unmasked($1);
  exception when insufficient_privilege or sqlstate '53400' then
    return customer.refuse('customer_column_sets_save', sqlstate, sqlerrm);
  end;
  return customer.mask_out(v_result, customer.typed_phones(array[]::text[]));
end $function$;
revoke all on function public.customer_field_counts__unmasked(jsonb), public.customer_column_sets_save__unmasked(jsonb),
  public.customer_field_counts(jsonb), public.customer_column_sets_save(jsonb) from public, anon, authenticated;
grant execute on function public.customer_field_counts(jsonb), public.customer_column_sets_save(jsonb) to authenticated;
