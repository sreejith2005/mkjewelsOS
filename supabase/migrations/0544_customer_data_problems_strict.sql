-- 0544: customers with data problems stay out unless asked for (owner 2026-12-12, Customer 360 brief part C).
--
-- One rule everywhere: a customer with a data problem (customer.clients.data_problems not
-- empty) is shown only when
--   * the person ticks "Include data problems" (include_data_problems = true), or
--   * the person filters on Data problems, or
--   * a reviewer moved that customer to the main list (data_review = 'main', 0452).
-- Searching no longer brings them in: before, any search in the list (0476), any search box
-- text in the table (0480) and any "Search all data" term (0543) showed them. The list,
-- the table, exports (which read the table's rule), "Search all data" counts, the old
-- search suggestions and the filter value counts now all follow the rule. Nothing about
-- a customer changes; including them is a choice of the moment.

-- The rule, in one place.
create function customer.data_problem_shown(p_problems text[], p_review text, p_include boolean) returns boolean
language sql immutable parallel safe set search_path = ''
as $$ select coalesce(p_include, false) or coalesce(p_problems, '{}') = '{}' or p_review = 'main'; $$;
comment on function customer.data_problem_shown(text[], text, boolean) is
  'Customer visibility (0544): shown unless it has a data problem, nobody moved it to the main list, and data problems were not asked for.';

-- 1. The list: searching does not include them; the flag does. It also says how many shown have one.
do $$
declare v_def text; v_old text; v_new text; v_old2 text; v_new2 text; v_old3 text; v_new3 text;
begin
  select pg_get_functiondef('public.customer_list(jsonb, integer, integer)'::regprocedure) into v_def;
  v_old := $o$            else v_ids is not null or c.data_problems = '{}' or c.data_review = 'main' end)$o$;
  v_new := $n$            else customer.data_problem_shown(c.data_problems, c.data_review, coalesce((f ->> 'include_data_problems')::boolean, false)) end)$n$;
  v_old2 := $o$    select c.id, c.last_contacted_at, c.primary_name, c.created_at, c.client_code
      from customer.clients c$o$;
  v_new2 := $n$    select c.id, c.last_contacted_at, c.primary_name, c.created_at, c.client_code,
           (c.data_problems <> '{}' and c.data_review is distinct from 'main') as has_problem
      from customer.clients c$n$;
  v_old3 := $o$  return jsonb_build_object('total', v_total, 'rows', v_rows);$o$;
  v_new3 := $n$  return jsonb_build_object('total', v_total, 'rows', v_rows, 'data_problem_total', v_problems);$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0544: customer_list rule not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2) <> 1 then raise exception '0544: customer_list filtered select not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old3, ''))) / length(v_old3) <> 1 then raise exception '0544: customer_list return not found once'; end if;
  v_def := replace(replace(replace(v_def, v_old, v_new), v_old2, v_new2), v_old3, v_new3);
  -- The count of shown customers with a problem comes from the same filtered set.
  v_old := $o$  select (select count(*) from filtered),$o$;
  v_new := $n$  select (select count(*) from filtered), (select count(*) from filtered where has_problem),$n$;
  v_old2 := $o$    into v_total, v_rows;$o$;
  v_new2 := $n$    into v_total, v_problems, v_rows;$n$;
  v_old3 := $o$  v_total bigint; v_rows jsonb;$o$;
  v_new3 := $n$  v_total bigint; v_problems bigint; v_rows jsonb;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0544: customer_list count not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2) <> 1 then raise exception '0544: customer_list into not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old3, ''))) / length(v_old3) <> 1 then raise exception '0544: customer_list declare not found once'; end if;
  execute replace(replace(replace(v_def, v_old, v_new), v_old2, v_new2), v_old3, v_new3);
end $$;

-- 2. The Customer table and exports: only the flag or a Data problems filter include them.
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.table_where(jsonb)'::regprocedure) into v_def;
  v_old := $o$  if not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') and v_q = '' and not customer.search_has_terms(r -> 'data') then$o$;
  v_new := $n$  if not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') then$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0544: table_where rule not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- 3. "Search all data" counts follow the flag; data_problems says how many have a problem (shown or not).
drop function public.customer_search_data_counts(jsonb, text);
create function public.customer_search_data_counts(p_terms jsonb, p_franchise text default null, p_include_data_problems boolean default false) returns jsonb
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
  ), shown as (select * from m where not problem or coalesce(p_include_data_problems, false))
  select jsonb_build_object(
    'total', (select count(*) from shown),
    'by_scope', jsonb_build_object(
      'current', (select count(*) from shown where 'current' = any (scopes)), 'earlier', (select count(*) from shown where 'earlier' = any (scopes)),
      'event', (select count(*) from shown where 'event' = any (scopes)), 'remark', (select count(*) from shown where 'remark' = any (scopes)),
      'sheet', (select count(*) from shown where 'sheet' = any (scopes))),
    'by_level', jsonb_build_object('confirmed', (select count(*) from shown where level = 'confirmed'),
                                   'related', (select count(*) from shown where level = 'related'),
                                   'similar', (select count(*) from shown where level = 'similar')),
    'data_problems', (select count(*) from m where problem),
    'data_problems_included', coalesce(p_include_data_problems, false))
    into v_out;
  return v_out;
end $$;
revoke all on function public.customer_search_data_counts(jsonb, text, boolean) from public, anon;
grant execute on function public.customer_search_data_counts(jsonb, text, boolean) to authenticated;

-- 4. Word counts in "Search all data" suggestions count only customers shown by default.
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('public.customer_search_words_rebuild()'::regprocedure) into v_def;
  v_old := $o$  select w, count(distinct f.client_id) from customer.search_facts_all f, unnest(tsvector_to_array(f.words)) w
   where f.book = 'main' and f.field_key is distinct from 'name' and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$'
   group by w;$o$;
  v_new := $n$  select w, count(distinct f.client_id) filter (where customer.data_problem_shown(c.data_problems, c.data_review, false))
    from customer.search_facts_all f join customer.clients_all c on c.id = f.client_id, unnest(tsvector_to_array(f.words)) w
   where f.book = 'main' and f.field_key is distinct from 'name' and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$'
   group by w;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0544: words rebuild count not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
update customer.search_state set words_built_at = null;

-- 5. The list's filter value counts (cities, communities, first sources) count only customers shown by default, like the type counts.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.customer_list_filters(text)'::regprocedure) into v_def;
  if position($o$from (select city, count(*) n from customer_list_base where city is not null group by city$o$ in v_def) = 0
     or position($o$from (select community, count(*) n from customer_list_base where community is not null and v_sensitive group by community$o$ in v_def) = 0
     or position($o$from (select b.first_source, count(*) n from customer_list_base b where b.first_source is not null group by 1) t$o$ in v_def) = 0 then
    raise exception '0544: customer_list_filters counts not found';
  end if;
  v_def := replace(v_def, $o$from (select city, count(*) n from customer_list_base where city is not null group by city$o$,
                          $n$from (select city, count(*) n from customer_list_base where city is not null and (problems = '{}' or review = 'main') group by city$n$);
  v_def := replace(v_def, $o$from (select community, count(*) n from customer_list_base where community is not null and v_sensitive group by community$o$,
                          $n$from (select community, count(*) n from customer_list_base where community is not null and v_sensitive and (problems = '{}' or review = 'main') group by community$n$);
  v_def := replace(v_def, $o$from (select b.first_source, count(*) n from customer_list_base b where b.first_source is not null group by 1) t$o$,
                          $n$from (select b.first_source, count(*) n from customer_list_base b where b.first_source is not null and (b.problems = '{}' or b.review = 'main') group by 1) t$n$);
  execute v_def;
end $$;
