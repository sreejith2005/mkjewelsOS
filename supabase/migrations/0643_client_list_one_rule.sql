-- 0643: one rule for who is in the client list (owner 2026-12-26).
-- The Clients list and the Table view each had their own rule for who is shown. customer.matching_sql is now the
-- only one: the list, the table, the totals, the ticked rows and every export read it. The list can also show any
-- chosen columns and sort by one of them, so one tab does what two did. Public wrappers are not touched.

/**
 * Who a request shows: the SQL after FROM (c = customer.clients, a = customer.client_answers when it is read,
 * mr = the data search's matches when there is one). p_reads is the SQL the caller adds (order, columns), so the
 * answers are joined only when somebody reads them.
 */
create function customer.matching_sql(p_request jsonb, p_reads text default '') returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_view uuid[] := customer.franchises_in_view(r ->> 'franchise'); v_where text; v_filter text; v_from text := 'customer.clients c';
  v_q text := btrim(coalesce(r ->> 'q', '')); v_seg text := r ->> 'segment';
  v_has_problems boolean := jsonb_typeof(r -> 'data_problems') = 'array' and jsonb_array_length(r -> 'data_problems') > 0;
begin
  v_where := format('c.tenant_id = %L and c.archived_at is null and c.merged_into_client_id is null', public.current_tenant_id());
  if v_view is not null then v_where := v_where || format(' and c.franchise_group_id = any (%L::uuid[])', v_view); end if;

  -- The two searches: a person (0541) and all data with how strong the match must be (0543, 0638).
  if v_q <> '' then v_where := v_where || format(' and c.id = any ((select customer.search_client_ids(%L))::uuid[])', v_q); end if;
  if customer.search_has_terms(r -> 'data') then
    v_from := v_from || format(' join customer.search_data_match(%L::jsonb, %L::text[], %L::text[]) mr on mr.client_id = c.id',
      r -> 'data', customer.search_scopes(r -> 'search_scopes'), customer.search_strengths(r -> 'search_strengths'));
  end if;

  -- The list's own filters.
  -- 0554: Clients include possible clients unless only billing clients are asked for; Leads are everyone else.
  if v_seg = 'buyer' then
    v_where := v_where || case when coalesce((r ->> 'clients_only')::boolean, false) then ' and c.segment = ''buyer'''
                               else ' and (c.segment = ''buyer'' or coalesce(cardinality(c.buyer_marks), 0) > 0)' end;
  elsif v_seg = 'possible' then v_where := v_where || ' and c.segment is distinct from ''buyer'' and coalesce(cardinality(c.buyer_marks), 0) > 0';
  elsif v_seg in ('lead', 'non-buyer') then v_where := v_where || ' and c.segment is distinct from ''buyer'' and coalesce(cardinality(c.buyer_marks), 0) = 0';
  elsif v_seg is not null then v_where := v_where || format(' and c.segment = %L', v_seg); end if;
  if r ->> 'lifecycle_stage' is not null then v_where := v_where || format(' and c.lifecycle_stage = %L', r ->> 'lifecycle_stage'); end if;
  if jsonb_typeof(r -> 'cities') = 'array' and jsonb_array_length(r -> 'cities') > 0 then
    v_where := v_where || format(' and c.city = any (%L::text[])', array(select jsonb_array_elements_text(r -> 'cities'))); end if;
  if jsonb_typeof(r -> 'communities') = 'array' and jsonb_array_length(r -> 'communities') > 0 then
    v_where := v_where || case when public.has_permission('customers.view_sensitive')
      then format(' and c.community = any (%L::text[])', array(select jsonb_array_elements_text(r -> 'communities'))) else ' and false' end; end if;
  if jsonb_typeof(r -> 'first_sources') = 'array' and jsonb_array_length(r -> 'first_sources') > 0 then
    v_where := v_where || format(' and coalesce(c.first_origin, c.first_source) = any (%L::text[])', array(select jsonb_array_elements_text(r -> 'first_sources'))); end if;
  if (r ->> 'not_contacted_days') ~ '^\d{1,5}$' then
    v_where := v_where || format(' and (c.last_contacted_at is null or c.last_contacted_at < now() - make_interval(days => %s))', (r ->> 'not_contacted_days')::integer); end if;
  if (r ->> 'contacted_within_days') ~ '^\d{1,5}$' then
    v_where := v_where || format(' and c.last_contacted_at >= now() - make_interval(days => %s)', (r ->> 'contacted_within_days')::integer); end if;
  -- 0527: checked = verified or number verified.
  if r ->> 'verification' is not null then
    v_where := v_where || case r ->> 'verification' when 'not_checked' then ' and c.verify_status is null'
      when 'checked' then ' and c.verify_status in (''verified'', ''partial'')' else format(' and c.verify_status = %L', r ->> 'verification') end; end if;
  if coalesce((r ->> 'follow_up_due')::boolean, false) then
    v_where := v_where || ' and exists (select 1 from customer.follow_ups fu where fu.client_id = c.id and fu.status = ''pending'''
                       || ' and fu.due_at < (now() at time zone ''Asia/Kolkata'')::date + 1)'; end if;

  -- The conditions built field by field.
  if jsonb_typeof(r -> 'filter') = 'object' then v_filter := customer.table_condition(r -> 'filter'); end if;
  if v_filter is not null then v_where := v_where || ' and (' || v_filter || ')'; end if;

  -- Data problems: only the kind asked for, else left out unless included, searched for or filtered on (0451, 0452, 0544).
  if v_has_problems then
    v_where := v_where || case when (r -> 'data_problems') ? 'any' then ' and c.data_problems <> ''{}'''
                               else format(' and c.data_problems && %L::text[]', array(select jsonb_array_elements_text(r -> 'data_problems'))) end;
  elsif v_q = '' and not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') then
    v_where := v_where || ' and (c.data_problems = ''{}'' or c.data_review = ''main'')';
  end if;

  -- Ticked rows only, or every match except the unticked ones (0480).
  if jsonb_typeof(r -> 'codes') = 'array' then
    v_where := v_where || format(' and c.client_code = any (%L::text[])', array(select upper(btrim(x)) from jsonb_array_elements_text(r -> 'codes') x limit 50000)); end if;
  if jsonb_typeof(r -> 'except_codes') = 'array' and jsonb_array_length(r -> 'except_codes') > 0 then
    v_where := v_where || format(' and c.client_code <> all (%L::text[])', array(select upper(btrim(x)) from jsonb_array_elements_text(r -> 'except_codes') x limit 50000)); end if;
  -- Export options (0480): leave out do-not-call customers, or those without a usable number.
  if coalesce((r ->> 'skip_do_not_call')::boolean, false) then v_where := v_where || ' and not c.do_not_call'; end if;
  if coalesce((r ->> 'only_with_phone')::boolean, false) then
    v_where := v_where || ' and exists (select 1 from customer.client_phones ph where ph.client_id = c.id and ph.is_valid)'; end if;

  if (v_where || coalesce(p_reads, '')) ~ '\ma\.' then v_from := v_from || ' left join customer.client_answers a on a.client_id = c.id'; end if;
  return v_from || ' where ' || v_where;
end $$;

/** The order of a request, part by part: a named order of the list ("recent", "best", …) or up to three sortable fields. */
create function customer.order_parts(p_request jsonb) returns table (n integer, expr text, dir text)
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb; f customer.field_catalog; i integer := 0; v_sort text;
begin
  if jsonb_typeof(p_request -> 'sort') = 'array' then
    for s in select x from jsonb_array_elements(p_request -> 'sort') x limit 3 loop
      select * into f from customer.field_catalog fc where fc.key = s ->> 'field' and fc.sortable and customer.can_see_field(fc.key);
      if f.key is null then raise exception 'Cannot sort by %', coalesce(s ->> 'field', '') using errcode = '22023'; end if;
      i := i + 1; n := i; expr := case when f.data_type = 'text' then format('lower(%s)', f.expr) else f.expr end;
      dir := case when s ->> 'dir' = 'desc' then 'desc nulls last' else 'asc nulls last' end;
      return next;
    end loop;
  elsif jsonb_typeof(p_request -> 'sort') = 'string' then
    v_sort := p_request ->> 'sort';
    if v_sort = 'best' and customer.search_has_terms(p_request -> 'data') then i := i + 1; n := i; expr := 'mr.strength'; dir := 'asc nulls last'; return next; end if;
    if v_sort in ('recent', 'best') then i := i + 1; n := i; expr := 'c.last_contacted_at'; dir := 'desc nulls last'; return next;
    elsif v_sort = 'least_recent' then i := i + 1; n := i; expr := 'c.last_contacted_at'; dir := 'asc nulls first'; return next;
    elsif v_sort = 'name' then i := i + 1; n := i; expr := 'c.primary_name'; dir := 'asc nulls last'; return next;
    elsif v_sort = 'newest' then i := i + 1; n := i; expr := 'c.created_at'; dir := 'desc nulls last'; return next; end if;
  end if;
  n := i + 1; expr := 'c.client_code'; dir := 'asc'; return next;
end $$;

create or replace function customer.table_order(p_request jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(o.expr || ' ' || o.dir, ', ' order by o.n) from customer.order_parts(p_request) o $$;
revoke all on function customer.matching_sql(jsonb, text), customer.order_parts(jsonb), customer.table_order(jsonb) from public, anon, authenticated;

/**
 * The client list: 0408, now over the one rule, with `columns` (each row then has `values`), `filter` and a sort by
 * any field. `rules` tells the app that this version reads them. Only the page reads full rows (0476).
 */
create or replace function public.customer_list__unmasked(p_filters jsonb default '{}'::jsonb, p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = 'public' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_q text := btrim(coalesce(f ->> 'q', '')); v_values text; v_keys text; v_by text; v_reads text; v_cols text[];
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint; v_problems bigint; v_rows jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  -- Ticks and export options never change what the list shows.
  f := f - 'codes' - 'except_codes' - 'skip_do_not_call' - 'only_with_phone';
  if not f ? 'sort' then f := f || '{"sort": "recent"}'; end if;
  if jsonb_typeof(f -> 'columns') = 'array' and jsonb_array_length(f -> 'columns') > 0 then
    select array_agg(x) into v_cols from jsonb_array_elements_text(f -> 'columns') x;
    v_values := customer.fields_object_sql(v_cols);
  end if;
  select string_agg(o.expr || ' as o' || o.n, ', ' order by o.n), string_agg('o' || o.n || ' ' || o.dir, ', ' order by o.n), string_agg(o.expr, ' ')
    into v_keys, v_by, v_reads from customer.order_parts(f) o;

  execute format($sql$
    with filtered as materialized (
      select c.id, (c.data_problems <> '{}' and c.data_review is distinct from 'main') as has_problem, %1$s as match_rank, %2$s from %3$s
    ), page_ids as (
      select s.id, s.match_rank, row_number() over () as n from (select * from filtered order by %4$s limit %5$s offset %6$s) s
    )
    select (select count(*) from filtered), (select count(*) from filtered where has_problem),
           coalesce((select jsonb_agg(jsonb_build_object(
             'client_id', c.id, 'client_code', c.client_code,
             'household_code', (select h.household_code from customer.households h where h.id = c.household_id),
             'primary_name', c.primary_name,
             'primary_phone', (select ph.phone from customer.client_phones ph where ph.client_id = c.id and ph.kind = 'primary'),
             'matched_phone', case when %7$L ~ '^\+91[0-9]{1,9}$' then (select ph.phone from customer.client_phones ph where ph.client_id = c.id and ph.phone like substr(%7$L, 2) || '%%' order by ph.kind = 'primary' desc, ph.phone limit 1) end,
             'segment', c.segment, 'lifecycle_stage', c.lifecycle_stage, 'city', c.city, 'community', case when public.has_permission('customers.view_sensitive') then c.community end,
             'first_source', c.first_source, 'first_origin', c.first_origin, 'first_seen_at', c.first_seen_at,
             'franchise', (select fg.name from public.franchise_groups fg where fg.id = c.franchise_group_id),
             'place', customer.client_place(c.city, c.address, c.state, c.country),
             'tags', customer.client_tags(c.id), 'data_problems', to_jsonb(c.data_problems), 'data_review', c.data_review, 'verify_status', c.verify_status,
             'last_contacted_at', c.last_contacted_at, 'last_attempt_at', c.last_attempt_at,
             'interaction_count', c.interaction_count, 'successful_interaction_count', c.successful_interaction_count,
             'match_strength', customer.search_strength_key(p.match_rank),
             'next_follow_up_at', (select min(fu.due_at) from customer.follow_ups fu where fu.client_id = c.id and fu.status = 'pending')
           ) || %8$s order by p.n)
             from page_ids p join customer.clients c on c.id = p.id %9$s), '[]'::jsonb)
  $sql$, case when customer.search_has_terms(f -> 'data') then 'mr.strength' else 'null::smallint' end, v_keys, customer.matching_sql(f, v_reads), v_by, v_limit, v_offset, v_q,
    case when v_values is null then '''{}''::jsonb' else 'jsonb_build_object(''values'', ' || v_values || ')' end,
    case when v_values ~ '\ma\.' then 'left join customer.client_answers a on a.client_id = c.id' else '' end)
    into v_total, v_problems, v_rows;

  return jsonb_build_object('total', v_total, 'rows', v_rows, 'data_problem_total', v_problems, 'rules', 1);
end $$;

do $patch$
declare v text; w text;
begin
  -- The table (also Query Studio and Ask Kiara).
  v := pg_get_functiondef('public.customer_table__unmasked(jsonb)'::regprocedure);
  w := replace(v, $a$  v_where := customer.table_where(r);
  v_order := customer.table_order(r);$a$, $b$  v_order := customer.table_order(r);
  v_where := customer.matching_sql(r, v_order);$b$);
  w := replace(w, $a$    execute format('select count(*) from customer.clients c %s where %s',
                   case when v_where ~ '\ma\.' then 'left join customer.client_answers a on a.client_id = c.id' else '' end, v_where) into v_total;$a$,
    $b$    execute 'select count(*) from ' || v_where into v_total;$b$);
  w := replace(w, $a$(select c.id from customer.clients c %s'
    || '        where %s order by %s limit %s offset %s) s) p'$a$, $b$(select c.id from %s order by %s limit %s offset %s) s) p'$b$);
  w := replace(w, $a$
    case when v_where ~ '\ma\.' or v_order ~ '\ma\.' then 'left join customer.client_answers a on a.client_id = c.id' else '' end,$a$, '');
  if w ~ 'table_where|where %s|else '''' end' or w !~ 'matching_sql' then raise exception '0643: customer_table has changed; review the patch'; end if;
  execute w;

  -- An export: who is counted and who is saved.
  v := pg_get_functiondef('public.customer_export_start__unmasked(jsonb)'::regprocedure);
  w := replace(v, 'customer.table_where(t)', 'customer.matching_sql(t)');
  w := replace(w, $a$execute format('select count(*) from customer.clients c left join customer.client_answers a on a.client_id = c.id where %s', v_where) into v_total;$a$,
    $b$execute 'select count(*) from ' || v_where into v_total;$b$);
  -- The app reads the rows only when the start says it took the list's own filters.
  w := replace(w, $a$return jsonb_build_object('id', e.id,$a$, $b$return jsonb_build_object('rules', 1, 'id', e.id,$b$);
  if w ~ 'table_where|where %s' or w !~ 'matching_sql' or w !~ '''rules'', 1' then raise exception '0643: customer_export_start has changed; review the patch'; end if;
  execute w;
  v := pg_get_functiondef('public.customer_export_prepare__unmasked(uuid)'::regprocedure);
  w := replace(v, $a$  v_where := customer.table_where(e.request);
  v_order := customer.table_order(e.request);$a$, $b$  v_order := customer.table_order(e.request);
  v_where := customer.matching_sql(e.request, v_order);$b$);
  w := replace(w, $a$c.id from customer.clients c left join customer.client_answers a on a.client_id = c.id'
    || ' where %s order by$a$, $b$c.id from %s order by$b$);
  if w ~ 'table_where|where %s' or w !~ 'matching_sql' then raise exception '0643: customer_export_prepare has changed; review the patch'; end if;
  execute w;
end $patch$;

drop function customer.table_where(jsonb);
