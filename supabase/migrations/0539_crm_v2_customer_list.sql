-- 0539: CRM V2 customer list (owner, 2026-12-11). See docs/architecture/crm-v2.md.
--
-- The owner opened CRM V2 after 0535/0536 and still saw the main client
-- database: CRM V2 had no list of its own, and its page linked to the Client
-- database. This adds the list of CRM V2's own customers (MKV- codes: the CRM
-- section, and forms and FMS with a customer phone question), newest activity
-- first, searchable by name, number or Client ID. It reads only the V2 store.
--
-- Like every CRM entry since 0535, public.crm_v2_clients is a wrapper that
-- switches to the V2 store at run time and calls the body,
-- public.crm_v2_clients__v2 (internal). Needs the CRM section, crm.view and
-- crm.version_two (crm_v2_assert_access), and shows only franchises the person
-- can see.
set search_path = public, extensions;

create function public.crm_v2_clients__v2(p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_digits text := nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if customer.current_book() <> 'v2' then
    raise exception 'CRM V2 lists only its own customers' using errcode = '42501';
  end if;
  return (
    with matched as (
      select c.id, c.client_code, c.primary_name, c.first_source, c.first_seen_at, c.created_at, c.franchise_group_id
        from customer.clients c
       where c.tenant_id = v_tenant and c.merged_into_client_id is null
         and customer.franchise_visible(c.franchise_group_id)
         and (v_search is null
              or c.client_code ilike '%' || v_search || '%'
              or c.primary_name ilike '%' || v_search || '%'
              or (length(v_digits) >= 4 and exists (select 1 from customer.client_phones p where p.client_id = c.id and p.phone like '%' || v_digits || '%')))
    ),
    shown as (
      select m.*, last_i.occurred_at as last_activity_at, last_i.branch_name, coalesce(stats.n, 0) as activities
        from matched m
        left join lateral (
          select i.occurred_at, coalesce(b.name, i.store_name) as branch_name
            from customer.interactions i left join public.branches b on b.id = i.branch_id
           where i.client_id = m.id and i.archived_at is null
           order by i.occurred_at desc limit 1) last_i on true
        left join lateral (select count(*) as n from customer.interactions i where i.client_id = m.id and i.archived_at is null) stats on true
       order by coalesce(last_i.occurred_at, m.first_seen_at, m.created_at) desc, m.client_code
       limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'client_code', s.client_code,
          'name', s.primary_name,
          'phone', (select p.phone from customer.client_phones p where p.client_id = s.id
                     order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1),
          'first_source', s.first_source,
          'franchise', (select g.name from public.franchise_groups g where g.id = s.franchise_group_id),
          'branch', s.branch_name,
          'last_activity_at', s.last_activity_at,
          'activities', s.activities,
          'added_at', coalesce(s.first_seen_at, s.created_at))
        order by coalesce(s.last_activity_at, s.first_seen_at, s.created_at) desc, s.client_code) from shown s), '[]'::jsonb)));
end $$;
revoke all on function public.crm_v2_clients__v2(text, integer, integer) from public, anon, authenticated, service_role;

create function public.crm_v2_clients(p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  v_result := public.crm_v2_clients__v2(p_search, p_limit, p_offset);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $$;
revoke all on function public.crm_v2_clients(text, integer, integer) from public, anon;
grant execute on function public.crm_v2_clients(text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
