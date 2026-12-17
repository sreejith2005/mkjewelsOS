-- 0577 The Walk-in page's list (owner brief 2026-12-17).
--
-- Every visit of the chosen period, store, CRM and salesperson, as the dashboard counts them
-- (customer.crm_analytics_visits), with:
--   * a search by client name, client ID, walk-in ID or mobile (at least 4 digits);
--   * one status: all | bought | not_bought | new (first visit) | repeat | follow_up (a follow-up this
--     visit opened is still pending);
--   * the count of each status, for the filter buttons.
-- One body, public.crm_walkin_list__v2; crm_walkin_list runs it in CRM V2 and crm_v1_walkin_list in CRM V1
-- (0566), both through customer.mask_out (0557). Read only.
set search_path = '';

create function public.crm_walkin_list__v2(p_filters jsonb, p_offset integer, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid := public.crm_v2_assert_access();
  v_view uuid[]; v_from date; v_to date; v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_crm text := nullif(f ->> 'crm', ''); v_sales text := nullif(f ->> 'salesperson', '');
  v_status text := coalesce(nullif(f ->> 'status', ''), 'all');
  v_q text := nullif(btrim(coalesce(f ->> 'search', '')), '');
  v_digits text; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0); v_out jsonb;
begin
  perform customer.crm_assert_view();
  if v_status not in ('all', 'bought', 'not_bought', 'new', 'repeat', 'follow_up') then raise exception 'Unknown status' using errcode = '22023'; end if;
  if length(v_q) > 100 then raise exception 'Search too long' using errcode = '22023'; end if;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  if length(v_digits) < 4 then v_digits := null; end if;
  v_view := customer.crm_filter_view(f);
  select d_from, d_to into v_from, v_to from customer.crm_period(f);
  perform set_config('customer.visit_filters', coalesce(customer.visit_filters(f)::text, ''), true);

  with v as materialized (
    select a.*, exists (select 1 from customer.follow_ups_all u where u.origin_interaction_id = a.interaction_id and u.status = 'pending') as follow_up
      from customer.crm_analytics_visits(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales) a
     where v_q is null
        or a.client_name ilike '%' || v_q || '%' or upper(a.client_code) = upper(v_q) or upper(coalesce(a.interaction_code, '')) = upper(v_q)
        or (v_digits is not null and exists (select 1 from customer.client_phones_all p where p.client_id = a.client_id and p.phone like '%' || v_digits || '%'))),
  d as (
    select * from v where case v_status when 'all' then true when 'bought' then bought when 'not_bought' then not_bought
      when 'new' then first_visit when 'repeat' then not first_visit when 'follow_up' then follow_up end)
  select jsonb_build_object(
    'total', (select count(*) from d),
    'counts', (select jsonb_build_object('all', count(*), 'bought', count(*) filter (where bought), 'not_bought', count(*) filter (where not_bought),
                 'new', count(*) filter (where first_visit), 'repeat', count(*) filter (where not first_visit), 'follow_up', count(*) filter (where follow_up)) from v),
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object('interaction_code', r.interaction_code, 'client_code', r.client_code, 'client_name', r.client_name, 'phone', ph.phone,
               'occurred_at', r.occurred_at, 'branch', r.branch_label, 'crm', r.crm_label, 'salesperson', r.sales_label, 'status', r.status_raw,
               'bought', r.bought, 'not_bought', r.not_bought, 'is_new', r.first_visit, 'follow_up', r.follow_up) order by r.occurred_at desc, r.client_code), '[]')
        from (select * from d order by occurred_at desc, client_code offset v_offset limit v_limit) r
        left join lateral (select p.phone from customer.client_phones_all p where p.client_id = r.client_id order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true))
    into v_out;
  perform set_config('customer.visit_filters', '', true);
  return v_out;
end $$;
revoke all on function public.crm_walkin_list__v2(jsonb, integer, integer) from public, anon, authenticated;

-- The two entries, shaped like every CRM entry (0535, 0557, 0558, 0566).
create function public.crm_walkin_list(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_walkin_list');
    v_result := public.crm_walkin_list__v2($1, $2, $3);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_walkin_list', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, customer.typed_phones(array[$1 ->> 'search']::text[]));
end $$;

create function public.crm_v1_walkin_list(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.crm', 'v1', true); perform set_config('customer.book', 'main', true);
  begin
    perform customer.count_access('crm_v1_walkin_list');
    v_result := public.crm_walkin_list__v2($1, $2, $3);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);
    return customer.refuse('crm_v1_walkin_list', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true); perform set_config('customer.crm', '', true);
  return customer.mask_out(v_result, customer.typed_phones(array[$1 ->> 'search']::text[]));
end $$;

do $$
declare fn regprocedure;
begin
  foreach fn in array array['public.crm_walkin_list(jsonb,integer,integer)'::regprocedure, 'public.crm_v1_walkin_list(jsonb,integer,integer)'::regprocedure] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
    -- Like the dashboard's lists: a period may hold years of visits.
    execute format('alter function %s set statement_timeout = ''50s''', fn);
    execute format('alter function %s set jit = off', fn);
  end loop;
end $$;

notify pgrst, 'reload schema';
