-- 0553: a case under "By rule" carries the same facts per record as the other Review duplicates tabs
-- (owner 2026-12-14: the By rule cases should be compared the way "Same name, different numbers" and
-- "One number, different names" are). Adds franchise, first origin, last contact and sheet rows.

create or replace function customer.rule_review_side(p_client uuid) returns jsonb
language sql stable security definer set search_path = ''
as $function$
  select jsonb_build_object(
    'client_code', c.client_code, 'name', c.primary_name,
    'other_names', coalesce((select jsonb_agg(n.name order by n.last_seen_at desc) from (
        select n.name, n.last_seen_at from customer.client_names n
         where n.client_id = c.id and n.name_key is distinct from customer.name_key(c.primary_name)
         order by n.last_seen_at desc limit 6) n), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(p.phone order by p.kind = 'primary' desc, p.first_seen_at) from customer.client_phones p where p.client_id = c.id), '[]'::jsonb),
    'city', c.city, 'pincode', c.pincode, 'segment', c.segment,
    'first_source', (select s.label from customer.sources s where s.source = c.first_source),
    'first_seen_at', c.first_seen_at, 'interaction_count', c.interaction_count,
    -- 0553
    'franchise', (select f.name from public.franchise_groups f where f.id = c.franchise_group_id),
    'first_origin', c.first_origin,
    'last_contacted_at', c.last_contacted_at,
    'sheet_rows', (select count(*) from customer.ingest_rows r where r.client_id = c.id and r.status <> 'removed'))
  from customer.clients c where c.id = p_client;
$function$;
