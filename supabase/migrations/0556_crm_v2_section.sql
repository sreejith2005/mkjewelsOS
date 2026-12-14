-- 0556: CRM V2 as its own section (owner 2026-12-14).
--
--   * Client database of CRM V2: the same list as the main Client database (types, tags, filters, sort,
--     counts), over CRM V2's own customers (the store of 0535).
--   * Walk-in lookup: as a number, a name or an ID is typed, at most three people who could be meant:
--     CRM V2 customers first, then people in the main client database (so their details are known before
--     the walk-in). Each comes back with what the screen shows next to "Add walk-in" and "Open 360".
-- Both follow the CRM V2 rule (0535): switch the store for this call, read with the existing function,
-- switch back. Access: CRM V2 (crm.view and crm.version_two), checked here and again inside.

create function public.crm_v2_customer_list(p_filters jsonb, p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '15s'
as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform public.crm_v2_assert_access();
  perform set_config('customer.book', 'v2', true);
  v_result := public.customer_list(p_filters, p_limit, p_offset);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $$;
revoke all on function public.crm_v2_customer_list(jsonb, integer, integer) from public, anon;
grant execute on function public.crm_v2_customer_list(jsonb, integer, integer) to authenticated;

create function public.crm_v2_customer_list_filters(p_franchise text default null) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '15s'
as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform public.crm_v2_assert_access();
  perform set_config('customer.book', 'v2', true);
  v_result := public.customer_list_filters(p_franchise);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $$;
revoke all on function public.crm_v2_customer_list_filters(text) from public, anon;
grant execute on function public.crm_v2_customer_list_filters(text) to authenticated;

-- One store's matches, as the lookup shows them (the store is the one set for this call).
-- p_ids: the search's answer, worked out once by the caller (a stable function in WHERE may run per row).
create function customer.walkin_lookup_rows(p_tenant uuid, p_ids uuid[], p_q text, p_digits text, p_limit integer) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x.r order by x.rk), '[]'::jsonb) from (
    select jsonb_build_object(
             'store', customer.current_book(),
             'client_code', c.client_code,
             'name', c.primary_name,
             'phone', coalesce(
                (select p.phone from customer.client_phones p where p.client_id = c.id and p_digits <> '' and p.phone like '%' || p_digits || '%' order by p.kind = 'primary' desc limit 1),
                (select p.phone from customer.client_phones p where p.client_id = c.id order by p.kind = 'primary' desc, p.first_seen_at limit 1)),
             'city', c.city,
             'type', case when c.segment = 'buyer' then 'Client' when coalesce(cardinality(c.buyer_marks), 0) > 0 then 'Probable buyer' else 'Lead' end,
             'last_contacted_at', c.last_contacted_at,
             'verify_status', c.verify_status,
             'franchise', (select g.name from public.franchise_groups g where g.id = c.franchise_group_id)) as r,
           -- Exact number or code first, then the most recently contacted.
           (case when p_digits <> '' and exists (select 1 from customer.client_phones p where p.client_id = c.id and p.phone = customer.normalize_phone(p_digits)) then '0'
                 when upper(btrim(p_q)) = c.client_code then '0' else '1' end
            || to_char(9999999999 - coalesce(extract(epoch from c.last_contacted_at), 0)::bigint, 'FM0000000000')) as rk
      from customer.clients c
     where c.tenant_id = p_tenant and c.id = any (p_ids)
       and c.archived_at is null and c.merged_into_client_id is null and customer.franchise_visible(c.franchise_group_id)
     order by rk limit p_limit) x;
$$;
revoke all on function customer.walkin_lookup_rows(uuid, uuid[], text, text, integer) from public, anon, authenticated;

create function public.crm_v2_walkin_lookup(p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '5s'
as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  v_number boolean := btrim(coalesce(p_q, '')) !~ '[[:alpha:]]';
  v_book text := current_setting('customer.book', true);
  v_v2 jsonb; v_main jsonb := '[]'::jsonb; v_seen text[];
begin
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  -- A number from 6 digits, a name from 2 letters, an ID as typed.
  if (v_number and length(v_digits) < 6) or (not v_number and length(v_q) < 2) then
    return jsonb_build_object('q', v_q, 'people', '[]'::jsonb);
  end if;
  if not v_number then v_digits := ''; end if;
  perform set_config('customer.book', 'v2', true);
  v_v2 := customer.walkin_lookup_rows(v_tenant, customer.search_client_ids(v_q), v_q, v_digits, 3);
  if jsonb_array_length(v_v2) < 3 then
    perform set_config('customer.book', 'main', true);
    -- Someone already in CRM V2 with the same number is not shown twice.
    select coalesce(array_agg(x ->> 'phone'), '{}') into v_seen from jsonb_array_elements(v_v2) x;
    select coalesce(jsonb_agg(m), '[]'::jsonb) into v_main
      from (select m from jsonb_array_elements(customer.walkin_lookup_rows(v_tenant, customer.search_client_ids(v_q), v_q, v_digits, 3)) m
             where not ((m ->> 'phone') = any (v_seen))
             limit 3 - jsonb_array_length(v_v2)) z;
  end if;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return jsonb_build_object('q', v_q, 'people', v_v2 || v_main,
    'phone', case when v_number and length(v_digits) >= 10 then customer.normalize_phone(v_digits) end);
end $$;
revoke all on function public.crm_v2_walkin_lookup(text) from public, anon;
grant execute on function public.crm_v2_walkin_lookup(text) to authenticated;
