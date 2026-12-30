-- The CRM Dashboard's tabs in seconds (owner, 2026-12-30).
--
-- CRM Performance, Clients & Walk-ins, Sources & Places, Products & Reasons and Referrals & Family share one read,
-- crm_v1_analytics, which took 15 seconds on average and up to 47; the filters' choices took 7 to 50. Nearly all of it was
-- customer.crm_analytics_clients. The lookup of written places was joined to the clients, so each of ~128,000 rows
-- carried a copy of the whole lookup, and the planner, expecting one client, spilled them to disk in 128 parts.
--
-- Same arguments, same rows, same access. Only the body changes: the lookup is asked as a value, the filters come after
-- the joins, and "Referred" is read as one list instead of client by client. Undo: the function's body in 0604.

create or replace function customer.crm_analytics_clients(p_tenant uuid, p_view uuid[], p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table (client_id uuid, client_code text, client_name text, household_id uuid, added_at timestamptz, added_day date, bought_at timestamptz,
               state text, city text, community text, source text, is_main boolean)
language sql stable security definer set search_path = '' as $$
  with x as materialized (select coalesce(nullif(current_setting('customer.visit_filters', true), '')::jsonb, '{}'::jsonb) as f, customer.current_book() as book),
  a as materialized (
    select customer.text_list(f -> 'states') as states, customer.text_list(f -> 'cities') as cities, customer.text_list(f -> 'communities') as communities,
           customer.text_list(f -> 'sources') as sources, f ->> 'referred' as referred,
           p_branches is not null or p_crm is not null or p_sales is not null
             or f ?| array['crms', 'salespeople', 'categories', 'products', 'reasons', 'client_type', 'buyer', 'buyer_type'] as by_visit from x),
  c as materialized (
    select c.id, c.client_code, c.primary_name, c.household_id, coalesce(c.first_seen_at, c.created_at) as added_at, c.state, c.city, c.community,
           c.referred_by_client_id is not null or c.first_source in ('crm_referral', 'referral') as referral
      from customer.clients_all c
     where c.tenant_id = p_tenant and c.book = (select book from x) and c.merged_into_client_id is null and c.archived_at is null
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_to is null or coalesce(c.first_seen_at, c.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))),
  -- The few distinct written values as one lookup, each written value read once (0604). It is asked as a value,
  -- never joined: joined, every client carried a copy of the whole lookup through the sorts and hashes after it.
  names as materialized (select coalesce(jsonb_object_agg(v, customer.dim_label(v)), '{}'::jsonb) as m
                           from (select state as v from c union select city from c union select community from c) u where v is not null),
  -- Each outcome classified once, after the distinct values are found (OFFSET 0 keeps the filter outside).
  outcomes as materialized (select array_agg(outcome) as list from (select distinct i.outcome from customer.interactions_all i where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null offset 0) o
                             where 'bought' = any (customer.visit_status_classes(o.outcome))),
  b as materialized (select i.client_id, min(i.occurred_at) as bought_at from customer.interactions_all i
                      where i.tenant_id = p_tenant and i.book = (select book from x) and i.archived_at is null
                        and (i.purpose = 'purchase' or (i.channel = 'walk_in' and i.outcome = any ((select list from outcomes)::text[]))) group by 1),
  s as materialized (select distinct on (i.client_id) i.client_id, f.source from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id
                      where f.tenant_id = p_tenant and f.source is not null and i.archived_at is null and i.book = (select book from x) order by i.client_id, i.occurred_at),
  -- Everything known first, the filters after it: guessed together, the planner expected one client and joined them one by one.
  k as materialized (
    select c.id, c.client_code, c.primary_name, c.household_id, c.added_at, b.bought_at,
           (select m from names) ->> c.state as state, (select m from names) ->> c.city as city, (select m from names) ->> c.community as community,
           coalesce(s.source, case when c.referral then 'Referral' end) as source, coalesce(h.main_client_id = c.id, true) as is_main
      from c left join b on b.client_id = c.id left join s on s.client_id = c.id left join customer.households h on h.id = c.household_id)
  select k.id, k.client_code, k.primary_name, k.household_id, k.added_at, (k.added_at at time zone 'Asia/Kolkata')::date, k.bought_at, k.state, k.city, k.community, k.source, k.is_main
    from k cross join a
   where (a.states is null or coalesce(upper(k.state), 'NONE') = any (a.states)) and (a.cities is null or coalesce(upper(k.city), 'NONE') = any (a.cities))
     and (a.communities is null or coalesce(upper(k.community), 'NONE') = any (a.communities)) and (a.sources is null or coalesce(upper(k.source), 'NONE') = any (a.sources))
     -- Who was referred, read once as a list: the same three places as customer.client_was_referred, which is for one client.
     and (a.referred is null or (k.id in (
            select r.id from customer.clients_all r where r.tenant_id = p_tenant and r.referred_by_client_id is not null
            union all select r.referral_client_id from customer.referrals r where r.referral_client_id is not null
            union all select i.client_id from customer.interactions_all i join customer.visit_facts f on f.interaction_id = i.id
                       where f.source = 'Referral' and i.archived_at is null and i.client_id is not null)) = (a.referred = 'yes'))
     and (not a.by_visit or k.id in (select v.client_id from customer.crm_visits(p_tenant, p_view, null, p_to, p_branches, p_crm, p_sales) v));
$$;
