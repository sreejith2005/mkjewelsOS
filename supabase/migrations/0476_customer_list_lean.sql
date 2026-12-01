-- 0476: the Client database loads again.
--
-- Owner, 2026-12-01 12:56: the Client database kept timing out, also with
-- the background clean-up paused. pg_stat_statements: the list's calls took
-- 1.2-1.4 s on average and up to 7.8 s, at the 8 s limit; timed-out calls are
-- not even recorded.
-- Cause: customer_list put every customer's whole row (select c.*) into a CTE
-- read twice (count and page), so it was copied in full - including the
-- clean-up columns (std_values, std_codes, std_status, data_problems...)
-- that 0464-0468 made much larger - for every customer of every franchise
-- (the list opens on All franchises since 0461/#157). customer_list_filters
-- read the whole customers table about 8 times.
-- Now the list counts and orders on five small columns and reads full rows
-- for the 50 on the page only; the filters read the customers once, keeping
-- only the counted columns. Results are unchanged.

CREATE OR REPLACE FUNCTION public.customer_list(p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tenant uuid;
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_q text := btrim(coalesce(f ->> 'q', ''));
  v_code text := upper(btrim(coalesce(f ->> 'q', '')));
  v_phone text;
  v_name_key text;
  v_ids uuid[];
  v_cities text[]; v_communities text[]; v_sources text[];
  v_not_days integer; v_within_days integer;
  v_sort text := coalesce(f ->> 'sort', 'recent');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint; v_rows jsonb; v_view uuid[];
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(f ->> 'franchise');

  if jsonb_typeof(f -> 'cities') = 'array' and jsonb_array_length(f -> 'cities') > 0 then
    select array_agg(x) into v_cities from jsonb_array_elements_text(f -> 'cities') x; end if;
  if jsonb_typeof(f -> 'communities') = 'array' and jsonb_array_length(f -> 'communities') > 0 then
    select array_agg(x) into v_communities from jsonb_array_elements_text(f -> 'communities') x; end if;
  if jsonb_typeof(f -> 'first_sources') = 'array' and jsonb_array_length(f -> 'first_sources') > 0 then
    select array_agg(x) into v_sources from jsonb_array_elements_text(f -> 'first_sources') x; end if;
  if (f ->> 'not_contacted_days') ~ '^\d{1,5}$' then v_not_days := (f ->> 'not_contacted_days')::integer; end if;
  if (f ->> 'contacted_within_days') ~ '^\d{1,5}$' then v_within_days := (f ->> 'contacted_within_days')::integer; end if;

  -- The search box narrows to a set of clients first.
  if v_q <> '' then
    if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); end if;
    v_name_key := customer.name_key(v_q);
    select coalesce(array_agg(distinct id), '{}') into v_ids from (
      select c.id from customer.clients c where c.tenant_id = v_tenant and (c.client_code = v_code or c.referral_code = v_code)
      union all
      select c.id from customer.households h join customer.clients c on c.household_id = h.id
       where h.tenant_id = v_tenant and h.household_code = v_code
      union all
      select p.client_id from customer.client_phones p
       where v_phone is not null and p.tenant_id = v_tenant and p.phone = v_phone
      union all
      (select n.client_id from customer.client_names n
        where v_phone is null and v_code !~ '^MK(C|F|REF)-' and length(v_name_key) >= 2
          and n.tenant_id = v_tenant and n.name_key like v_name_key || '%'
        limit 5000)
    ) s;
  end if;

  -- Only the columns the count and the order need (0476): the full rows,
  -- with their large clean-up columns, are read for the page alone.
  with filtered as materialized (
    select c.id, c.last_contacted_at, c.primary_name, c.created_at, c.client_code
      from customer.clients c
     where c.tenant_id = v_tenant and c.archived_at is null
       and (v_view is null or c.franchise_group_id = any (v_view))
       and (v_ids is null or c.id = any (v_ids))
       and (case when jsonb_typeof(f -> 'data_problems') = 'array' and jsonb_array_length(f -> 'data_problems') > 0 then
              (f -> 'data_problems') ? 'any' and c.data_problems <> '{}'
              or c.data_problems && array(select jsonb_array_elements_text(f -> 'data_problems'))
            else v_ids is not null or c.data_problems = '{}' or c.data_review = 'main' end)
       and (not (f ? 'segment') or c.segment = f ->> 'segment')
       and (not (f ? 'lifecycle_stage') or c.lifecycle_stage = f ->> 'lifecycle_stage')
       and (v_cities is null or c.city = any (v_cities))
       and (v_communities is null or (public.has_permission('customers.view_sensitive') and c.community = any (v_communities)))
       and (v_sources is null or coalesce(c.first_origin, c.first_source) = any (v_sources))
       and (v_not_days is null or c.last_contacted_at is null or c.last_contacted_at < now() - make_interval(days => v_not_days))
       and (v_within_days is null or c.last_contacted_at >= now() - make_interval(days => v_within_days))
       and (coalesce((f ->> 'follow_up_due')::boolean, false) is false or exists (
             select 1 from customer.follow_ups fu
              where fu.client_id = c.id and fu.status = 'pending' and fu.due_at < (now() at time zone 'Asia/Kolkata')::date + 1))
  ), page_ids as (
    select * from filtered
     order by
       case when v_sort = 'recent' then last_contacted_at end desc nulls last,
       case when v_sort = 'least_recent' then last_contacted_at end asc nulls first,
       case when v_sort = 'name' then primary_name end asc nulls last,
       case when v_sort = 'newest' then created_at end desc,
       client_code
     limit v_limit offset v_offset
  ), page as (
    select c.* from page_ids i join customer.clients c on c.id = i.id
  )
  select (select count(*) from filtered),
         coalesce((select jsonb_agg(jsonb_build_object(
           'client_id', p.id, 'client_code', p.client_code,
           'household_code', (select h.household_code from customer.households h where h.id = p.household_id),
           'primary_name', p.primary_name,
           'primary_phone', (select ph.phone from customer.client_phones ph where ph.client_id = p.id and ph.kind = 'primary'),
           'segment', p.segment, 'lifecycle_stage', p.lifecycle_stage, 'city', p.city, 'community', case when public.has_permission('customers.view_sensitive') then p.community end,
           'first_source', p.first_source, 'first_origin', p.first_origin, 'first_seen_at', p.first_seen_at,
           'franchise', (select fg.name from public.franchise_groups fg where fg.id = p.franchise_group_id),
           'place', customer.client_place(p.city, p.address, p.state, p.country),
           'tags', customer.client_tags(p.id), 'data_problems', to_jsonb(p.data_problems), 'data_review', p.data_review,
           'last_contacted_at', p.last_contacted_at, 'last_attempt_at', p.last_attempt_at,
           'interaction_count', p.interaction_count, 'successful_interaction_count', p.successful_interaction_count,
           'next_follow_up_at', (select min(fu.due_at) from customer.follow_ups fu where fu.client_id = p.id and fu.status = 'pending')
         ) order by
           case when v_sort = 'recent' then p.last_contacted_at end desc nulls last,
           case when v_sort = 'least_recent' then p.last_contacted_at end asc nulls first,
           case when v_sort = 'name' then p.primary_name end asc nulls last,
           case when v_sort = 'newest' then p.created_at end desc,
           p.client_code) from page p), '[]'::jsonb)
    into v_total, v_rows;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $function$;

CREATE OR REPLACE FUNCTION public.customer_list_filters(p_franchise text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_tenant uuid; v_view uuid[]; v_sensitive boolean;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  v_sensitive := public.has_permission('customers.view_sensitive');
  -- One pass over the customers, only the columns counted (0476); every
  -- count below reads this small copy instead of the whole table again.
  return (with customer_list_base as materialized (
    select city, community, coalesce(first_origin, first_source) as first_source, segment, data_problems as problems, data_review as review
      from customer.clients where tenant_id = v_tenant and archived_at is null and (v_view is null or franchise_group_id = any (v_view)))
  select jsonb_build_object(
    'franchise_view', to_jsonb(v_view),
    'franchises', (select coalesce(jsonb_agg(jsonb_build_object('id', fg.id, 'name', fg.name) order by fg.name), '[]'::jsonb)
                     from public.franchise_groups fg where fg.tenant_id = v_tenant and fg.is_active and customer.franchise_visible(fg.id)),
    'duplicates_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open'
          and r.reason in ('possible_same_person', 'joined_check')) end,
    'same_name_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open' and r.reason = 'same_name_check') end,
    'shared_phone_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open' and r.reason = 'shared_phone_check') end,
    'total', (select count(*) from customer_list_base),
    'can_view_data_quality', public.has_permission('customers.view_data_quality'),
    -- Customers with bad data, each kind counted (migration 0451); they are not in the main list.
    'data_problems', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
        select k, count(*) n from customer_list_base, unnest(problems) k group by k) t),
    'with_data_problems', (select count(*) from customer_list_base where problems <> '{}' and review is distinct from 'main'),
    'cities', (select coalesce(jsonb_agg(jsonb_build_object('value', city, 'count', n) order by n desc, city), '[]'::jsonb)
                 from (select city, count(*) n from customer_list_base where city is not null group by city order by count(*) desc limit 300) t),
    'communities', (select coalesce(jsonb_agg(jsonb_build_object('value', community, 'count', n) order by n desc, community), '[]'::jsonb)
                      from (select community, count(*) n from customer_list_base where community is not null and v_sensitive group by community order by count(*) desc limit 300) t),
    'first_sources', (select coalesce(jsonb_agg(jsonb_build_object('value', t.first_source, 'label', coalesce(s.label, t.first_source), 'count', t.n) order by t.n desc), '[]'::jsonb)
                        from (select b.first_source, count(*) n from customer_list_base b where b.first_source is not null group by 1) t
                        left join customer.sources s on s.source = t.first_source),
    'segments', (select coalesce(jsonb_object_agg(segment, n), '{}'::jsonb)
                   from (select segment, count(*) n from customer_list_base where (problems = '{}' or review = 'main') group by segment) t),
    'import', (select coalesce(jsonb_agg(jsonb_build_object('source', i.source, 'label', coalesce(s.label, i.source), 'scheduled', coalesce(s.scheduled, false),
                         'last_run_at', i.last_run_at, 'rows_received', i.rows_received, 'failed', i.last_error is not null,
                         'error', i.last_error, 'error_since', i.error_since, 'last_ok_at', i.last_ok_at, 'last_full_pass_at', i.last_full_pass_at)
                         order by coalesce(s.label, i.source)), '[]'::jsonb)
                 from customer.ingest_state i left join customer.source_tables s on s.source = i.source
                where i.tenant_id = v_tenant)));
end $function$;
