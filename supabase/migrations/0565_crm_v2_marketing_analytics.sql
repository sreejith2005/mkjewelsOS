-- 0565: CRM V2 marketing analytics and CRM performance (owner brief 2026-12-16).
--
-- Every figure comes from saved CRM V2 walk-in forms, clients, referrals and families; nothing is estimated.
--
--   * customer.visit_facts / customer.visit_people: what one walk-in's form says (source, reasons, categories seen
--     and bought, product tags, what the CRM collected; referrals and companions). Written when the form is
--     submitted, filled below for the visits that exist. interaction_products cannot answer this: it keeps one row
--     per category and visit, so a category both seen and bought is there as "seen" only.
--   * One filter for everything: customer.crm_visits reads the filters set by the dashboard call (customer.
--     visit_filters), so the totals, trend, breakdowns, lists and the new analytics always count the same visits.
--   * New client (NBD) = this is their first store visit that CRM V2 knows, and the form does not say "Existing
--     Client". Before, a client added first as a referral or an enquiry counted as known on their first visit.
--     One definition (customer.visit_is_first) for the totals already there and the new ones.
--   * crm_v2_analytics, crm_v2_analytics_drill, crm_v2_analytics_options: CRM V2 access, masked numbers, limits and
--     refusals like the other CRM functions (0557, 0558). They only read.
set search_path = public, extensions;

-- 1. Names as people write them --------------------------------------------------------------------------
-- "Other; Nashik" (a list choice and its written answer) is Nashik.
create function customer.dim_label(p_value text) returns text
language sql immutable set search_path = '' as $$
  select initcap(lower(nullif(btrim(regexp_replace(regexp_replace(coalesce(p_value, ''), '^\s*others?\s*;\s*', '', 'i'), '\s+', ' ', 'g')), '')));
$$;
create function customer.dim_key(p_value text) returns text
language sql immutable set search_path = '' as $$ select coalesce(upper(customer.dim_label(p_value)), 'NONE') $$;

-- The marketing source of an answer. The owner's groups; any other answer keeps its own name.
create function customer.source_group(p_value text) returns text
language sql immutable set search_path = '' as $$
  select case
      when v is null then null
      when u ~ 'INSTAGRAM|\mINSTA\M' then 'Instagram' when u ~ 'FACEBOOK|\mFB\M' then 'Facebook' when u ~ 'GOOGLE' then 'Google'
      when u ~ 'WEB ?SITE' then 'Website' when u ~ 'REFER' then 'Referral' when u ~ 'EXISTING|\mOLD C' then 'Existing Customer'
      when u ~ 'WALK[ _-]?IN' then 'Walk-in' when u ~ '^OTHERS?$' then 'Other' when u = 'CHATGPT' then 'ChatGPT' when u = 'WHATSAPP' then 'WhatsApp'
      else v end
    from (select customer.dim_label(p_value) as v, upper(customer.dim_label(p_value)) as u) x;
$$;

-- The owner's eleven category groups, and Mangalsutra, which is none of them. First match wins.
create function customer.category_group(p_value text) returns text
language sql immutable set search_path = '' as $$
  select case
      when u is null then null
      when u ~ 'NOSE|\mNATH' then 'Nose Pins' when u ~ '\mTOE\M|BICHIYA' then 'Toe Rings' when u ~ 'ANKLET|PAYAL' then 'Anklets'
      when u ~ 'MANGALSUTRA|TANMAN' then 'Mangalsutra' when u ~ 'NECKLACE|CHOKER' then 'Necklace' when u ~ 'PENDANT' then 'Pendants'
      when u ~ 'EAR ?RING' then 'Earrings' when u ~ 'BANGLE|\mKADA' then 'Bangles' when u ~ 'BRACELET' then 'Bracelets' when u ~ 'CHAIN' then 'Chains'
      when u ~ '\mRINGS?\M' then 'Rings' else 'Others' end
    from (select upper(customer.dim_label(p_value)) as u) x;
$$;

-- The status classes (0513), the same answers worked out once: every dashboard figure asks this for every visit, and the
-- old body made a month of walk-ins take seconds.
create or replace function customer.visit_status_classes(p_status text) returns text[]
language plpgsql immutable set search_path = '' as $$
declare s text := regexp_replace(regexp_replace(upper(coalesce(p_status, '')), '[^A-Z0-9]+', '_', 'g'), '^_+|_+$', '', 'g');
begin
  -- In the order the classes always had: bought, not_bought, order_placed, order_pickup, repair_placed, repair_pickup, upsale, product_return.
  return case s
    when 'YES' then array['bought'] when 'YES_AND_ORDER_PLACED' then array['bought', 'order_placed']
    when 'NO' then array['not_bought'] when 'NOT_BOUGHT' then array['not_bought'] when 'NOT_BOUGHT_ANY_PRODUCT' then array['not_bought'] when 'CLIENT_NOT_BOUGHT_ANY_PRODUCT' then array['not_bought']
    when 'ORDER_PLACED' then array['order_placed'] when 'ORDER_PLACED_AND_BUYING_NEW_PRODUCT' then array['order_placed', 'upsale'] when 'ORDER_PLACED_AND_MAKING_NEW_ORDER' then array['order_placed', 'upsale']
    when 'ORDER_PICKUP' then array['order_pickup'] when 'ORDER_PICKUP_AND_BUYING_NEW_PRODUCT' then array['bought', 'order_pickup', 'upsale'] when 'ORDER_PICKUP_AND_MAKING_NEW_ORDER' then array['order_pickup', 'upsale']
    when 'REPAIR_PLACED' then array['repair_placed'] when 'REPAIR_PLACED_AND_BUYING_NEW_PRODUCT' then array['bought', 'repair_placed', 'upsale'] when 'REPAIR_PLACED_AND_MAKING_NEW_ORDER' then array['repair_placed', 'upsale']
    when 'REPAIR_PICKUP' then array['repair_pickup'] when 'REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT' then array['bought', 'repair_pickup', 'upsale'] when 'REPAIR_PICKUP_AND_MAKING_NEW_ORDER' then array['repair_pickup', 'upsale']
    when 'PRODUCT_RETURN' then array['product_return']
    when 'PRODUCT_EXCHANGE' then '{}'::text[] when 'STORE_VISIT' then '{}'::text[] when 'PRICE_CALCULATION' then '{}'::text[] when '' then '{}'::text[]
    else array['unclassified'] end;
end $$;

-- 2. What a walk-in's form says -------------------------------------------------------------------------
create table customer.visit_facts (
  interaction_id uuid primary key references customer.interactions_all(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source text,
  reasons text[] not null default '{}',
  seen text[] not null default '{}',
  bought text[] not null default '{}',
  ordered text[] not null default '{}',
  -- The same in the owner's category groups; what was bought or ordered was seen too.
  viewed_groups text[] not null default '{}',
  bought_groups text[] not null default '{}',
  ordered_groups text[] not null default '{}',
  tags_seen text[] not null default '{}',
  tags_bought text[] not null default '{}',
  engagement jsonb not null default '{}',
  birthday_new boolean not null default false,
  anniversary_new boolean not null default false,
  companions integer not null default 0,
  updated_at timestamptz not null default now()
);
create table customer.visit_people (
  id uuid primary key default gen_random_uuid(),
  interaction_id uuid not null references customer.visit_facts(interaction_id) on delete cascade,
  kind text not null check (kind in ('referral', 'companion')),
  name text, phone text, relation text
);
create index visit_people_visit_idx on customer.visit_people (interaction_id, kind);
alter table customer.visit_facts enable row level security;
alter table customer.visit_people enable row level security;
revoke all on customer.visit_facts, customer.visit_people from public, anon, authenticated;

-- A list answer as its labels, one by one (a label may contain a comma), with the written "Other".
create function customer.visit_answer_list(p_template uuid, p_map jsonb, p_answers jsonb, p_target text, p_other text default null) returns text[]
language sql stable security definer set search_path = '' as $$
  with keys as (
    select k from jsonb_array_elements_text(case jsonb_typeof(p_map -> p_target) when 'array' then p_map -> p_target when 'string' then jsonb_build_array(p_map -> p_target) else '[]'::jsonb end) k),
  items as (
    select customer.dim_label(customer.form_answer_text(p_template, k, to_jsonb(x))) as v
      from keys, jsonb_array_elements_text(case jsonb_typeof(p_answers -> k) when 'array' then p_answers -> k when 'string' then jsonb_build_array(p_answers -> k) else '[]'::jsonb end) x),
  other as (select customer.dim_label(customer.walkin_target(p_template, p_map, p_answers, p_other)) as v)
  select coalesce(array_agg(distinct v order by v), '{}') from (
    select i.v from items i where i.v is not null and upper(i.v) not in ('NA', 'N/A') and not (upper(i.v) in ('OTHER', 'OTHERS') and (select v from other) is not null)
    union select v from other where v is not null and upper(v) not in ('NA', 'N/A')) u;
$$;

-- The rows of a repeat answer ({"kind":"repeat","count":"2","rows":[{...},{...}]}), all its linked questions.
create function customer.visit_answer_rows(p_map jsonb, p_answers jsonb, p_target text) returns setof jsonb
language sql stable set search_path = '' as $$
  select r.row_value
    from jsonb_array_elements_text(case jsonb_typeof(p_map -> p_target) when 'array' then p_map -> p_target when 'string' then jsonb_build_array(p_map -> p_target) else '[]'::jsonb end) k
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p_answers #> array[k, 'rows']) = 'array' and p_answers #>> array[k, 'count'] ~ '^[0-9]{1,3}$' then p_answers #> array[k, 'rows'] else '[]'::jsonb end)
         with ordinality r(row_value, n)
   where r.n <= (p_answers #>> array[k, 'count'])::integer and jsonb_typeof(r.row_value) = 'object';
$$;

create function customer.build_visit_facts(p_interaction uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  i customer.interactions_all; q customer.walkin_queue; s public.form_submissions; m jsonb; f customer.visit_facts;
  e record; v text; v_row jsonb;
begin
  select * into i from customer.interactions_all where id = p_interaction and channel = 'walk_in';
  if i.id is null then return; end if;
  if i.source = 'crm_walkin' and i.external_ref ~ '^[0-9a-f-]{36}$' then
    select * into q from customer.walkin_queue w where w.id = i.external_ref::uuid and w.tenant_id = i.tenant_id;
    select * into s from public.form_submissions x where x.id = q.form_submission_id and x.tenant_id = i.tenant_id;
    select b.field_map into m from customer.crm_form_bindings b where b.tenant_id = i.tenant_id and b.purpose = 'walkin';
  end if;
  f.interaction_id := i.id; f.tenant_id := i.tenant_id; f.engagement := '{}'; f.companions := 0; f.updated_at := now();
  if s.id is not null and m is not null then
    f.source := customer.source_group(concat_ws('; ', customer.walkin_target(s.form_template_id, m, s.data, 'source_of_lead'),
                                                      customer.walkin_target(s.form_template_id, m, s.data, 'source_of_lead_other')));
    f.reasons := customer.visit_answer_list(s.form_template_id, m, s.data, 'not_bought_reasons', 'not_bought_other');
    f.seen := customer.visit_answer_list(s.form_template_id, m, s.data, 'seen_categories', 'seen_other');
    f.bought := customer.visit_answer_list(s.form_template_id, m, s.data, 'bought_categories', 'bought_other');
    f.ordered := array(select distinct x from unnest(customer.visit_answer_list(s.form_template_id, m, s.data, 'order_categories', 'order_other')
                                                   || customer.visit_answer_list(s.form_template_id, m, s.data, 'new_things_categories', 'new_things_other')) x order by 1);
    f.tags_seen := array(select distinct upper(btrim(t.value)) from customer.visit_answer_rows(m, s.data, 'seen_tags') r, jsonb_each_text(r) t
                          where nullif(btrim(t.value), '') is not null and upper(btrim(t.value)) not in ('NA', 'N/A', '-') order by 1);
    f.tags_bought := array(select distinct upper(btrim(t.value)) from customer.visit_answer_rows(m, s.data, 'bought_tags') r, jsonb_each_text(r) t
                          where nullif(btrim(t.value), '') is not null and upper(btrim(t.value)) not in ('NA', 'N/A', '-') order by 1);
    for e in select k from unnest(array['instagram', 'google_review', 'testimonial', 'feedback_form', 'thank_you_note', 'referrals']) k loop
      v := nullif(customer.visit_status_norm(customer.walkin_target(s.form_template_id, m, s.data, 'engagement_' || e.k)), '');
      if v is not null then f.engagement := f.engagement || jsonb_build_object(e.k, v); end if;
    end loop;
  end if;
  -- What the form could not say (a question not linked, or an older visit): what was stored with the visit.
  f.source := coalesce(f.source, (select customer.source_group(x.value) from customer.client_field_values_all x where x.interaction_id = i.id and x.field_key = 'lead_source' limit 1));
  if cardinality(coalesce(f.reasons, '{}')) = 0 then
    f.reasons := array(select distinct customer.dim_label(r) from customer.client_field_values_all x, regexp_split_to_table(x.value, '\s*[,;]\s*') r
                        where x.interaction_id = i.id and x.field_key = 'not_bought_reasons' and customer.dim_label(r) is not null and upper(btrim(r)) not in ('NA', 'N/A') order by 1);
  end if;
  if cardinality(coalesce(f.seen, '{}')) + cardinality(coalesce(f.bought, '{}')) + cardinality(coalesce(f.ordered, '{}')) = 0 then
    f.seen := array(select distinct customer.dim_label(p.product_category) from customer.interaction_products_all p where p.interaction_id = i.id and p.interest in ('seen', 'looked', 'interested') and p.product_category is not null order by 1);
    f.bought := array(select distinct customer.dim_label(p.product_category) from customer.interaction_products_all p where p.interaction_id = i.id and p.interest = 'bought' and p.product_category is not null order by 1);
    f.ordered := array(select distinct customer.dim_label(p.product_category) from customer.interaction_products_all p where p.interaction_id = i.id and p.interest = 'ordered' and p.product_category is not null order by 1);
  end if;
  -- A date counts for the visit that first gave it: the form shows a known date again on every later visit.
  f.birthday_new := exists (select 1 from customer.client_field_values_all x where x.interaction_id = i.id and x.field_key in ('dob', 'dob_as_written'))
    and not exists (select 1 from customer.client_field_values_all x where x.client_id = i.client_id and x.field_key in ('dob', 'dob_as_written') and x.interaction_id is distinct from i.id and x.observed_at < i.occurred_at);
  f.anniversary_new := exists (select 1 from customer.client_field_values_all x where x.interaction_id = i.id and x.field_key in ('anniversary', 'anniversary_as_written'))
    and not exists (select 1 from customer.client_field_values_all x where x.client_id = i.client_id and x.field_key in ('anniversary', 'anniversary_as_written') and x.interaction_id is distinct from i.id and x.observed_at < i.occurred_at);

  delete from customer.visit_facts where interaction_id = i.id;
  insert into customer.visit_facts (interaction_id, tenant_id, source, reasons, seen, bought, ordered, viewed_groups, bought_groups, ordered_groups, tags_seen, tags_bought, engagement, birthday_new, anniversary_new)
  values (i.id, i.tenant_id, f.source, coalesce(f.reasons, '{}'), coalesce(f.seen, '{}'), coalesce(f.bought, '{}'), coalesce(f.ordered, '{}'),
          array(select distinct customer.category_group(x) from unnest(coalesce(f.seen, '{}') || coalesce(f.bought, '{}') || coalesce(f.ordered, '{}')) x order by 1),
          array(select distinct customer.category_group(x) from unnest(f.bought) x order by 1), array(select distinct customer.category_group(x) from unnest(f.ordered) x order by 1),
          coalesce(f.tags_seen, '{}'), coalesce(f.tags_bought, '{}'), f.engagement, f.birthday_new, f.anniversary_new);
  if s.id is not null and m is not null then
    for e in select * from (values ('referrals', 'referral'), ('companions', 'companion')) x(target, kind) loop
      for v_row in select * from customer.visit_answer_rows(m, s.data, e.target) loop
        insert into customer.visit_people (interaction_id, kind, name, phone, relation)
        select i.id, e.kind, p.name, p.phone, p.relation from (
          select (select customer.clean_name(t.value) from jsonb_each_text(v_row) t where t.key ~* 'name' and btrim(t.value) <> '' limit 1) as name,
                 (select customer.normalize_phone(t.value) from jsonb_each_text(v_row) t where t.key ~* '(mobile|phone|number|contact)' and customer.normalize_phone(t.value) is not null limit 1) as phone,
                 (select customer.clean_name(t.value) from jsonb_each_text(v_row) t where t.key ~* 'relation' and btrim(t.value) <> '' limit 1) as relation) p
         where p.name is not null or p.phone is not null;
      end loop;
    end loop;
    update customer.visit_facts set companions = (select count(*) from customer.visit_people where interaction_id = i.id and kind = 'companion') where interaction_id = i.id;
  end if;
end $$;

-- With the walk-in's own save: the submit marks the queue entry completed last, when everything else is stored.
create function customer.walkin_completed_facts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform customer.build_visit_facts(new.interaction_id);
  exception when others then
    -- The visit itself must be saved; the dashboard then shows it without these details.
    insert into public.audit_logs (tenant_id, action, module, record_id, new_value)
    values (new.tenant_id, 'crm_visit_facts_failed', 'crm', new.interaction_id, jsonb_build_object('code', sqlstate, 'reason', sqlerrm));
  end;
  return null;
end $$;
create trigger walkin_queue_facts after update of status on customer.walkin_queue
  for each row when (new.status = 'completed' and new.interaction_id is not null and old.status is distinct from new.status)
  execute function customer.walkin_completed_facts();

-- 3. One definition of a new client, and of the filters ------------------------------------------------------
create function customer.visit_is_first(p_client uuid, p_at timestamptz, p_interaction uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from customer.interactions_all i where i.client_id = p_client and i.archived_at is null and i.occurred_at < p_at
                       and (i.channel = 'walk_in' or i.purpose = 'purchase' or i.book <> 'v2'))
     and not exists (select 1 from customer.visit_facts f where f.interaction_id = p_interaction and f.source = 'Existing Customer')
     -- The main database's own clients (CRM V2 linked to it): known from the day they were first seen.
     and exists (select 1 from customer.clients_all c where c.id = p_client and (c.book = 'v2' or c.first_seen_at is null
                   or c.first_seen_at >= (((p_at at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata')));
$$;
create function customer.bought_before(p_client uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.interactions_all i where i.client_id = p_client and i.channel = 'walk_in' and i.archived_at is null
                   and i.occurred_at < p_at and 'bought' = any (customer.visit_status_classes(i.outcome)));
$$;
create function customer.client_was_referred(p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.clients_all c where c.id = p_client and c.referred_by_client_id is not null)
      or exists (select 1 from customer.referrals r where r.referral_client_id = p_client)
      or exists (select 1 from customer.interactions_all i join customer.visit_facts f on f.interaction_id = i.id where i.client_id = p_client and i.archived_at is null and f.source = 'Referral');
$$;

create function customer.text_list(p_value jsonb) returns text[]
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) > 0 then (select array_agg(x) from jsonb_array_elements_text(p_value) x) end;
$$;
-- The filters of a dashboard call beyond period, stores, one CRM and one salesperson; null when there are none.
create function customer.visit_filters(p_filters jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare f jsonb := coalesce(p_filters, '{}'::jsonb); v jsonb := '{}'; k text;
begin
  foreach k in array array['crms', 'salespeople', 'states', 'cities', 'communities', 'sources', 'categories', 'products', 'reasons'] loop
    if f ? k and jsonb_typeof(f -> k) <> 'array' then raise exception 'Unknown filter' using errcode = '22023'; end if;
    if customer.text_list(f -> k) is not null then v := v || jsonb_build_object(k, f -> k); end if;
  end loop;
  if coalesce(f ->> 'client_type', '') not in ('', 'new', 'existing') or coalesce(f ->> 'buyer', '') not in ('', 'buyer', 'non_buyer')
     or coalesce(f ->> 'buyer_type', '') not in ('', 'new', 'repeat') or coalesce(f ->> 'referred', '') not in ('', 'yes', 'no') then
    raise exception 'Unknown filter' using errcode = '22023';
  end if;
  foreach k in array array['client_type', 'buyer', 'buyer_type', 'referred'] loop
    if coalesce(f ->> k, '') <> '' then v := v || jsonb_build_object(k, f ->> k); end if;
  end loop;
  return nullif(v, '{}'::jsonb);
end $$;

create or replace function customer.crm_visits(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamptz, visit_day date,
              branch_id uuid, branch_label text, crm_key text, crm_label text, sales_key text, sales_label text, status_raw text, classes text[])
language sql stable security definer set search_path = '' as $$
  with x as materialized (select nullif(current_setting('customer.visit_filters', true), '')::jsonb as f),
  a as materialized (
    select customer.text_list(f -> 'crms') as crms, customer.text_list(f -> 'salespeople') as salespeople, customer.text_list(f -> 'states') as states,
           customer.text_list(f -> 'cities') as cities, customer.text_list(f -> 'communities') as communities, customer.text_list(f -> 'sources') as sources,
           customer.text_list(f -> 'categories') as categories, customer.text_list(f -> 'products') as products, customer.text_list(f -> 'reasons') as reasons,
           f ->> 'client_type' as client_type, f ->> 'buyer' as buyer, f ->> 'buyer_type' as buyer_type, f ->> 'referred' as referred from x),
  v as materialized (
    select i.id, i.interaction_code, c.id as client_id, c.client_code, c.primary_name, i.occurred_at, (i.occurred_at at time zone 'Asia/Kolkata')::date as visit_day,
           i.branch_id, coalesce(b.name, nullif(btrim(i.store_name), ''), 'Not recorded') as branch_label,
           coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none') as crm_key,
           coalesce(cu.employee_name, nullif(btrim(i.recorded_by_name), ''), 'Not recorded') as crm_label,
           coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none') as sales_key,
           coalesce(su.employee_name, nullif(btrim(i.staff_name), ''), 'Not recorded') as sales_label,
           i.outcome, customer.visit_status_classes(i.outcome) as classes, a.client_type, a.buyer, a.buyer_type
      from customer.interactions_all i
      cross join a
      join customer.clients_all c on c.id = i.client_id
      left join customer.visit_facts vf on vf.interaction_id = i.id
      left join public.branches b on b.id = i.branch_id
      left join public.user_profiles cu on cu.id = i.recorded_by_user_id
      left join public.user_profiles su on su.id = i.staff_user_id
     where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null
       and (i.book = 'v2' or i.occurred_at < customer.crm_v2_from(p_tenant))
       and (p_from is null or i.occurred_at >= (p_from::timestamp at time zone 'Asia/Kolkata'))
       and (p_to is null or i.occurred_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_branches is null or i.branch_id = any (p_branches))
       and (p_crm is null or coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none') = p_crm)
       and (p_sales is null or coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none') = p_sales)
       and (a.crms is null or coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none') = any (a.crms))
       and (a.salespeople is null or coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none') = any (a.salespeople))
       and (a.states is null or customer.dim_key(c.state) = any (a.states))
       and (a.cities is null or customer.dim_key(c.city) = any (a.cities))
       and (a.communities is null or customer.dim_key(c.community) = any (a.communities))
       and (a.sources is null or coalesce(upper(vf.source), 'NONE') = any (a.sources))
       and (a.categories is null or vf.viewed_groups && a.categories)
       and (a.products is null or (vf.tags_seen || vf.tags_bought) && a.products)
       and (a.reasons is null or vf.reasons && a.reasons)
       and (a.referred is null or customer.client_was_referred(c.id) = (a.referred = 'yes'))),
  -- What the client did over the visits that remain: new or existing, bought or not.
  w as (
    select v.*, bool_or('bought' = any (v.classes)) over p as did_buy, bool_or('not_bought' = any (v.classes)) over p as left_once,
           bool_or(case when v.client_type is not null then customer.visit_is_first(v.client_id, v.occurred_at, v.id) end) over p as is_new,
           bool_or(case when v.buyer_type is not null and 'bought' = any (v.classes) then not customer.bought_before(v.client_id, v.occurred_at) end) over p as first_buy
      from v window p as (partition by v.client_id))
  select w.id, w.interaction_code, w.client_id, w.client_code, w.primary_name, w.occurred_at, w.visit_day, w.branch_id, w.branch_label,
         w.crm_key, w.crm_label, w.sales_key, w.sales_label, w.outcome, w.classes
    from w
   where (w.client_type is null or w.is_new = (w.client_type = 'new'))
     and (w.buyer is null or (w.buyer = 'buyer' and w.did_buy) or (w.buyer = 'non_buyer' and w.left_once and not w.did_buy))
     and (w.buyer_type is null or (w.did_buy and coalesce(w.first_buy, false) = (w.buyer_type = 'new')));
$$;

create or replace function customer.crm_period_clients(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(client_id uuid, client_code text, client_name text, interaction_id uuid, interaction_code text, occurred_at timestamptz, visit_day date,
              branch_label text, crm_label text, sales_label text, status_raw text, is_new boolean)
language sql stable security definer set search_path = '' as $$
  select f.client_id, f.client_code, f.client_name, f.interaction_id, f.interaction_code, f.occurred_at, f.visit_day,
         f.branch_label, f.crm_label, f.sales_label, f.status_raw, customer.visit_is_first(f.client_id, f.occurred_at, f.interaction_id)
    from (select distinct on (v.client_id) v.* from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
           order by v.client_id, v.occurred_at) f;
$$;

-- The dashboard and its lists take the same filters.
do $$
declare r record; v_def text; v_new text;
begin
  for r in select * from (values ('public.crm_dashboard__v2(jsonb)'), ('public.crm_dashboard_drill__v2(jsonb,text,integer,integer)')) x(fn) loop
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), E'\r', '');
    if (length(v_def) - length(replace(v_def, E'  v_tenant := public.current_tenant_id();\n', ''))) / length(E'  v_tenant := public.current_tenant_id();\n') <> 1
       or (length(v_def) - length(replace(v_def, E'  return v_out;\n', ''))) / length(E'  return v_out;\n') <> 1 then
      raise exception '0565: % has changed', r.fn;
    end if;
    v_new := replace(v_def, E'  v_tenant := public.current_tenant_id();\n',
      E'  v_tenant := public.current_tenant_id();\n  perform set_config(''customer.visit_filters'', coalesce(customer.visit_filters(f)::text, ''''), true);\n');
    v_new := replace(v_new, E'  return v_out;\n', E'  perform set_config(''customer.visit_filters'', '''', true);\n  return v_out;\n');
    execute v_new;
  end loop;
end $$;

-- 4. The visits behind every analytics figure --------------------------------------------------------------
create function customer.crm_analytics_visits(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, household_id uuid, occurred_at timestamptz, visit_day date,
              branch_key text, branch_label text, crm_key text, crm_label text, sales_key text, sales_label text, status_raw text,
              bought boolean, not_bought boolean, first_visit boolean, first_buy boolean,
              state text, city text, community text, source text, reasons text[], viewed text[], purchased text[], ordered text[],
              tags_seen text[], tags_bought text[], engagement jsonb, birthday_new boolean, anniversary_new boolean, companions integer, has_facts boolean)
language sql stable security definer set search_path = '' as $$
  select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name, c.household_id, v.occurred_at, v.visit_day,
         coalesce(v.branch_id::text, 'none'), v.branch_label, v.crm_key, v.crm_label, v.sales_key, v.sales_label, v.status_raw,
         'bought' = any (v.classes), 'not_bought' = any (v.classes), customer.visit_is_first(v.client_id, v.occurred_at, v.interaction_id),
         case when 'bought' = any (v.classes) then not customer.bought_before(v.client_id, v.occurred_at) else false end,
         customer.dim_label(c.state), customer.dim_label(c.city), customer.dim_label(c.community), f.source, coalesce(f.reasons, '{}'),
         coalesce(f.viewed_groups, '{}'), coalesce(f.bought_groups, '{}'), coalesce(f.ordered_groups, '{}'),
         coalesce(f.tags_seen, '{}'), coalesce(f.tags_bought, '{}'), coalesce(f.engagement, '{}'), coalesce(f.birthday_new, false), coalesce(f.anniversary_new, false),
         coalesce(f.companions, 0), f.interaction_id is not null
    from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
    join customer.clients_all c on c.id = v.client_id
    left join customer.visit_facts f on f.interaction_id = v.interaction_id;
$$;

-- CRM V2's clients up to a day, with the place and source filters; a filter about visits keeps the clients with such a visit.
create function customer.crm_analytics_clients(p_tenant uuid, p_view uuid[], p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(client_id uuid, client_code text, client_name text, household_id uuid, added_at timestamptz, added_day date, bought_at timestamptz,
              state text, city text, community text, source text, is_main boolean)
language sql stable security definer set search_path = '' as $$
  with x as materialized (select coalesce(nullif(current_setting('customer.visit_filters', true), '')::jsonb, '{}'::jsonb) as f),
  a as materialized (
    select customer.text_list(f -> 'states') as states, customer.text_list(f -> 'cities') as cities, customer.text_list(f -> 'communities') as communities,
           customer.text_list(f -> 'sources') as sources, f ->> 'referred' as referred,
           p_branches is not null or p_crm is not null or p_sales is not null
             or f ?| array['crms', 'salespeople', 'categories', 'products', 'reasons', 'client_type', 'buyer', 'buyer_type'] as by_visit from x),
  k as (
    select c.id, c.client_code, c.primary_name, c.household_id, coalesce(c.first_seen_at, c.created_at) as added_at,
           (select min(i.occurred_at) from customer.interactions_all i where i.client_id = c.id and i.channel = 'walk_in' and i.archived_at is null and 'bought' = any (customer.visit_status_classes(i.outcome))) as bought_at,
           customer.dim_label(c.state) as state, customer.dim_label(c.city) as city, customer.dim_label(c.community) as community,
           coalesce((select f.source from customer.interactions_all i join customer.visit_facts f on f.interaction_id = i.id
                      where i.client_id = c.id and i.archived_at is null and f.source is not null order by i.occurred_at limit 1),
                    case when c.referred_by_client_id is not null or c.first_source = 'crm_referral' then 'Referral' end) as source,
           coalesce((select h.main_client_id = c.id from customer.households h where h.id = c.household_id), true) as is_main
      from customer.clients_all c
     where c.tenant_id = p_tenant and c.book = 'v2' and c.merged_into_client_id is null and c.archived_at is null
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_to is null or coalesce(c.first_seen_at, c.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')))
  select k.id, k.client_code, k.primary_name, k.household_id, k.added_at, (k.added_at at time zone 'Asia/Kolkata')::date, k.bought_at, k.state, k.city, k.community, k.source, k.is_main
    from k cross join a
   where (a.states is null or coalesce(upper(k.state), 'NONE') = any (a.states)) and (a.cities is null or coalesce(upper(k.city), 'NONE') = any (a.cities))
     and (a.communities is null or coalesce(upper(k.community), 'NONE') = any (a.communities)) and (a.sources is null or coalesce(upper(k.source), 'NONE') = any (a.sources))
     and (a.referred is null or customer.client_was_referred(k.id) = (a.referred = 'yes'))
     and (not a.by_visit or k.id in (select v.client_id from customer.crm_visits(p_tenant, p_view, null, p_to, p_branches, p_crm, p_sales) v));
$$;

-- Every referral of the period once: added on Add Referrals, or written in a walk-in form.
create function customer.crm_analytics_referrals(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table(giver_id uuid, referred_id uuid, person_key text, name text, given_at timestamptz, crm_key text, crm_label text)
language sql stable security definer set search_path = '' as $$
  with x as materialized (select coalesce(nullif(current_setting('customer.visit_filters', true), '')::jsonb, '{}'::jsonb) as f),
  v as materialized (select * from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales)),
  g as materialized (select client_id from customer.crm_analytics_clients(p_tenant, p_view, p_to, null, null, null)),
  r as (
    select r.giver_client_id, r.referral_client_id, coalesce(r.referral_phone, r.referral_name_key) as person_key, r.referral_name_captured as name, r.created_at as given_at,
           coalesce(r.crm_user_id::text, 'none') as crm_key, coalesce(r.crm_name, 'Not recorded') as crm_label
      from customer.referrals r cross join x
      join customer.clients_all gc on gc.id = r.giver_client_id
     where r.tenant_id = p_tenant and gc.book = 'v2' and (p_view is null or r.franchise_group_id = any (p_view))
       and (p_from is null or r.created_at >= (p_from::timestamp at time zone 'Asia/Kolkata')) and (p_to is null or r.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (p_branches is null or r.branch_id = any (p_branches))
       and (p_crm is null or r.crm_user_id::text = p_crm) and (p_sales is null or r.salesperson_user_id::text = p_sales)
       and (customer.text_list(x.f -> 'crms') is null or r.crm_user_id::text = any (customer.text_list(x.f -> 'crms')))
       and (customer.text_list(x.f -> 'salespeople') is null or r.salesperson_user_id::text = any (customer.text_list(x.f -> 'salespeople')))
       and (not x.f ?| array['states', 'cities', 'communities', 'sources', 'referred', 'categories', 'products', 'reasons', 'client_type', 'buyer', 'buyer_type'] or r.giver_client_id in (select client_id from g))
    union all
    select v.client_id, (select p.client_id from customer.client_phones_all p join customer.clients_all c on c.id = p.client_id
                          where p.tenant_id = p_tenant and p.phone = w.phone and c.book = 'v2' and c.merged_into_client_id is null and c.id <> v.client_id
                            and c.franchise_group_id is not distinct from gc.franchise_group_id limit 1),
           coalesce(w.phone, customer.name_key(w.name), w.name), w.name, v.occurred_at, v.crm_key, v.crm_label
      from v join customer.visit_people w on w.interaction_id = v.interaction_id and w.kind = 'referral' join customer.clients_all gc on gc.id = v.client_id)
  select distinct on (r.giver_client_id, r.person_key) r.giver_client_id, r.referral_client_id, r.person_key, r.name, r.given_at, r.crm_key, r.crm_label
    from r order by r.giver_client_id, r.person_key, r.given_at;
$$;

-- 5. The analytics ---------------------------------------------------------------------------------------
create function public.crm_v2_analytics__v2(p_filters jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid := public.crm_v2_assert_access();
  v_view uuid[]; v_from date; v_to date; v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_crm text := nullif(f ->> 'crm', ''); v_sales text := nullif(f ->> 'salesperson', ''); v_out jsonb;
begin
  perform customer.crm_assert_view();
  v_view := customer.crm_filter_view(f);
  select d_from, d_to into v_from, v_to from customer.crm_period(f);
  perform set_config('customer.visit_filters', coalesce(customer.visit_filters(f)::text, ''), true);

  with v as materialized (select * from customer.crm_analytics_visits(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales)),
  cl as materialized (select * from customer.crm_analytics_clients(v_tenant, v_view, v_to, v_branches, v_crm, v_sales)),
  rf as materialized (select * from customer.crm_analytics_referrals(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales)),
  -- One row per client of the period. New: their first visit is here. Non-buyer: left without buying and did not buy here.
  pc as materialized (
    select client_id, household_id, count(*) as visits, bool_or(first_visit) as is_new, bool_or(bought) as buyer, bool_or(not_bought) and not bool_or(bought) as non_buyer, bool_or(first_buy) as first_buy,
           (array_agg(state order by occurred_at desc))[1] as state, (array_agg(city order by occurred_at desc))[1] as city from v group by client_id, household_id),
  -- The same figures for each place, source, community, store and person: one client once per row.
  dims as (
    select d.dim, coalesce(upper(d.label), 'NONE') as key, d.label, v.client_id, v.first_visit, v.bought, v.not_bought, v.first_buy
      from v cross join lateral (values ('state', v.state), ('city', v.city), ('source', v.source), ('community', v.community)) d(dim, label)
    union all select 'branch', v.branch_key, v.branch_label, v.client_id, v.first_visit, v.bought, v.not_bought, v.first_buy from v
    union all select 'salesperson', v.sales_key, v.sales_label, v.client_id, v.first_visit, v.bought, v.not_bought, v.first_buy from v
    union all select 'zone', case when upper(v.state) = 'MAHARASHTRA' then 'MAHARASHTRA' when v.state is null then 'NONE' else 'OTHER' end,
                     case when upper(v.state) = 'MAHARASHTRA' then 'Maharashtra' when v.state is not null then 'Other states' end, v.client_id, v.first_visit, v.bought, v.not_bought, v.first_buy from v),
  dc as (select dim, key, max(label) as label, client_id, count(*) as walkins, bool_or(first_visit) as is_new, bool_or(bought) as buyer, bool_or(not_bought) and not bool_or(bought) as non_buyer, bool_or(first_buy) as first_buy
           from dims group by dim, key, client_id),
  dl as (select d.dim, coalesce(upper(d.label), 'NONE') as key, max(d.label) as label, count(*) as clients_total, count(*) filter (where v_from is null or cl.added_day >= v_from) as leads,
                count(*) filter (where (v_from is null or cl.added_day >= v_from) and cl.bought_at is not null) as leads_converted
           from cl cross join lateral (values ('state', cl.state), ('city', cl.city), ('source', cl.source), ('community', cl.community)) d(dim, label) group by 1, 2),
  dg as (select dim, key, max(label) as label, sum(walkins) as walkins, count(*) as clients, count(*) filter (where is_new) as new_clients, count(*) filter (where buyer) as buyers,
                count(*) filter (where non_buyer) as non_buyers, count(*) filter (where first_buy) as new_buyers from dc group by dim, key),
  dr as (select coalesce(dg.dim, dl.dim) as dim, jsonb_build_object('key', coalesce(dg.key, dl.key), 'label', coalesce(dg.label, dl.label, 'Not recorded'), 'walkins', coalesce(dg.walkins, 0), 'clients', coalesce(dg.clients, 0),
                'new_clients', coalesce(dg.new_clients, 0), 'buyers', coalesce(dg.buyers, 0), 'non_buyers', coalesce(dg.non_buyers, 0), 'new_buyers', coalesce(dg.new_buyers, 0),
                'leads', coalesce(dl.leads, 0), 'leads_converted', coalesce(dl.leads_converted, 0), 'clients_total', coalesce(dl.clients_total, 0)) as r
           from dg full join dl on dl.dim = dg.dim and dl.key = dg.key),
  -- Why clients left: each client once per reason, with where they came from and what they saw.
  nb as (select v.* from v join pc on pc.client_id = v.client_id and pc.non_buyer where v.not_bought),
  nr as (select distinct nb.client_id, r as reason from nb, unnest(nb.reasons) r),
  rx as (select reason, dim, label, count(distinct client_id) as n from (
           select r as reason, d.dim, coalesce(d.label, 'Not recorded') as label, nb.client_id from nb, unnest(nb.reasons) r, lateral (values ('source', nb.source), ('city', nb.city)) d(dim, label)
           union all select r, 'category', g, nb.client_id from nb, unnest(nb.reasons) r, unnest(nb.viewed) g) y group by 1, 2, 3),
  cg as (select g as label, v.client_id, bool_or(g = any (v.purchased)) as bought, bool_or(g = any (v.ordered)) as ordered from v, unnest(v.viewed) g group by 1, 2),
  tg as (select t as tag, v.client_id, bool_or(t = any (v.tags_bought)) as bought from v, unnest(v.tags_seen || v.tags_bought) t group by 1, 2),
  -- Families: two or more people on record.
  fm as materialized (select cl.*, count(*) over (partition by cl.household_id) as members from cl),
  fam as (select h.household_code, x.* from (
            select pc.household_id, count(*) as members_here, sum(pc.visits) as walkins, count(*) filter (where pc.buyer) as buyers from pc
             where pc.household_id in (select household_id from fm where members > 1) group by 1) x join customer.households h on h.id = x.household_id),
  refd as (select rf.*, exists (select 1 from customer.interactions_all i where i.client_id = rf.referred_id and i.channel = 'walk_in' and i.archived_at is null and (i.occurred_at at time zone 'Asia/Kolkata')::date >= (rf.given_at at time zone 'Asia/Kolkata')::date) as came,
                  exists (select 1 from customer.interactions_all i where i.client_id = rf.referred_id and i.channel = 'walk_in' and i.archived_at is null and (i.occurred_at at time zone 'Asia/Kolkata')::date >= (rf.given_at at time zone 'Asia/Kolkata')::date
                            and 'bought' = any (customer.visit_status_classes(i.outcome))) as bought from rf),
  -- CRM performance.
  cc as (select crm_key, max(crm_label) as label, client_id, count(*) as walkins, count(*) filter (where bought) as sales, bool_or(first_visit) as is_new, bool_or(bought) as buyer, bool_or(not_bought) and not bool_or(bought) as non_buyer from v group by crm_key, client_id),
  ca as (select crm_key, max(label) as label, sum(walkins) as walkins, count(*) as clients, count(*) filter (where is_new) as new_clients, count(*) filter (where buyer) as buyers, count(*) filter (where non_buyer) as non_buyers, sum(sales) as sales from cc group by 1),
  ce as (select crm_key, count(*) filter (where birthday_new) as birthday, count(*) filter (where anniversary_new) as anniversary,
                count(*) filter (where engagement ->> 'testimonial' = 'YES') as testimonial, count(*) filter (where engagement ->> 'feedback_form' = 'YES') as feedback_form,
                count(*) filter (where engagement ->> 'google_review' = 'YES') as google_review, count(*) filter (where engagement ->> 'instagram' = 'YES') as instagram,
                count(*) filter (where engagement ->> 'thank_you_note' = 'YES') as thank_you_note, sum(companions) as companions from v group by 1),
  cr as (select crm_key, max(crm_label) as label, count(*) as referrals, count(distinct giver_id) as referral_givers from rf group by 1)
  select jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to, 'today', customer.india_today()),
    'database', (select jsonb_build_object('clients', count(*), 'buyers', count(*) filter (where bought_at is not null), 'non_buyers', count(*) filter (where bought_at is null),
        'leads', count(*) filter (where v_from is null or added_day >= v_from),
        'leads_converted', count(*) filter (where (v_from is null or added_day >= v_from) and bought_at is not null),
        'leads_open', count(*) filter (where (v_from is null or added_day >= v_from) and bought_at is null)) from cl),
    'totals', (select jsonb_build_object('walkins', count(*), 'sales', count(*) filter (where bought), 'left', count(*) filter (where not_bought), 'without_details', count(*) filter (where not has_facts)) from v)
      || (select jsonb_build_object('clients', count(*), 'came_again', count(*) filter (where visits > 1), 'buyers', count(*) filter (where buyer), 'non_buyers', count(*) filter (where non_buyer),
            'new_clients', count(*) filter (where is_new), 'existing_clients', count(*) filter (where not is_new),
            'new_buyers', count(*) filter (where buyer and first_buy), 'repeat_buyers', count(*) filter (where buyer and not first_buy),
            'nbd_buyers', count(*) filter (where is_new and buyer), 'nbd_non_buyers', count(*) filter (where is_new and non_buyer),
            'ncrr_buyers', count(*) filter (where not is_new and buyer), 'ncrr_non_buyers', count(*) filter (where not is_new and non_buyer)) from pc),
    'dims', (select coalesce(jsonb_object_agg(dim, rows), '{}') from (select dim, jsonb_agg(r order by (r ->> 'walkins')::int desc, (r ->> 'leads')::int desc, r ->> 'label') as rows from dr group by dim) z),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('label', reason, 'clients', n, 'new_clients', new_n) order by n desc, reason), '[]')
                  from (select nr.reason, count(*) as n, count(*) filter (where pc.is_new) as new_n from nr join pc using (client_id) group by 1) z),
    'reasons_missing', (select count(*) from pc where non_buyer and not exists (select 1 from nr where nr.client_id = pc.client_id)),
    'reasons_by', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'dim', dim, 'label', label, 'clients', n) order by n desc, reason, label), '[]') from rx),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'viewed', n, 'bought', b, 'ordered', o) order by n desc, label), '[]')
                     from (select label, count(*) as n, count(*) filter (where bought) as b, count(*) filter (where ordered) as o from cg group by 1) z),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('label', tag, 'viewed', n, 'bought', b) order by n desc, b desc, tag), '[]')
                   from (select tag, count(*) as n, count(*) filter (where bought) as b from tg group by 1 order by 2 desc, 3 desc, 1 limit 20) z),
    'products_total', (select count(distinct tag) from tg),
    'referrals', jsonb_build_object(
        'givers', (select count(distinct giver_id) from rf), 'received', (select count(*) from rf),
        'came', (select count(*) from refd where came), 'bought', (select count(*) from refd where bought),
        'sales', (select count(*) from v where bought and customer.client_was_referred(client_id)), 'family', (select count(*) from rf join customer.clients_all a on a.id = rf.giver_id join customer.clients_all b on b.id = rf.referred_id where a.household_id = b.household_id),
        'top', (select coalesce(jsonb_agg(z.r order by z.n desc, z.b desc, z.r ->> 'client_code'), '[]') from (
                  select count(*) as n, count(*) filter (where d.bought) as b, jsonb_build_object('client_code', c.client_code, 'client_name', c.primary_name, 'given', count(*), 'came', count(*) filter (where d.came), 'bought', count(*) filter (where d.bought)) as r
                    from refd d join customer.clients_all c on c.id = d.giver_id group by c.client_code, c.primary_name order by 1 desc, 2 desc limit 10) z)),
    'family', jsonb_build_object(
        'families', (select count(distinct household_id) from fm where members > 1), 'clients', (select count(*) from fm where members > 1),
        'members', (select count(*) from fm where members > 1 and not is_main), 'members_new', (select count(*) from fm where members > 1 and not is_main and (v_from is null or added_day >= v_from)),
        'walkins', (select coalesce(sum(walkins), 0) from fam), 'buyers', (select coalesce(sum(buyers), 0) from fam),
        'sales', (select count(*) from v where bought and household_id in (select household_id from fam)), 'companions', (select coalesce(sum(companions), 0) from v),
        'top', (select coalesce(jsonb_agg(jsonb_build_object('household', z.household_code, 'client_code', m.client_code, 'client_name', m.client_name, 'members', m.members, 'walkins', z.walkins, 'buyers', z.buyers) order by z.buyers desc, z.walkins desc, z.household_code), '[]')
                  from (select * from fam order by buyers desc, walkins desc, household_code limit 10) z
                  join lateral (select * from fm where fm.household_id = z.household_id order by fm.is_main desc, fm.added_at limit 1) m on true)),
    'crms', (select coalesce(jsonb_agg(r order by (r ->> 'clients')::int desc, r ->> 'label'), '[]') from (
        select jsonb_build_object('key', coalesce(ca.crm_key, cr.crm_key), 'label', coalesce(ca.label, cr.label), 'walkins', coalesce(ca.walkins, 0), 'clients', coalesce(ca.clients, 0), 'new_clients', coalesce(ca.new_clients, 0),
                 'buyers', coalesce(ca.buyers, 0), 'non_buyers', coalesce(ca.non_buyers, 0), 'sales', coalesce(ca.sales, 0), 'birthday', coalesce(ce.birthday, 0), 'anniversary', coalesce(ce.anniversary, 0),
                 'testimonial', coalesce(ce.testimonial, 0), 'feedback_form', coalesce(ce.feedback_form, 0), 'google_review', coalesce(ce.google_review, 0), 'instagram', coalesce(ce.instagram, 0),
                 'thank_you_note', coalesce(ce.thank_you_note, 0), 'companions', coalesce(ce.companions, 0), 'referrals', coalesce(cr.referrals, 0), 'referral_givers', coalesce(cr.referral_givers, 0)) as r
          from ca full join cr on cr.crm_key = ca.crm_key left join ce on ce.crm_key = ca.crm_key) z))
    into v_out;
  perform set_config('customer.visit_filters', '', true);
  return v_out;
end $$;

-- The clients or visits behind one figure. p_key is the figure; filters.row = {"dim","key"} is the table row it is in.
create function public.crm_v2_analytics_drill__v2(p_filters jsonb, p_key text, p_offset integer, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid := public.crm_v2_assert_access();
  v_view uuid[]; v_from date; v_to date; v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_crm text := nullif(f ->> 'crm', ''); v_sales text := nullif(f ->> 'salesperson', '');
  v_dim text := coalesce(f #>> '{row,dim}', ''); v_value text := f #>> '{row,key}';
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0); v_out jsonb;
  c_visits constant text[] := array['walkins', 'sales', 'birthday', 'anniversary', 'testimonial', 'feedback_form', 'google_review', 'instagram', 'thank_you_note', 'companions'];
  c_clients constant text[] := array['clients', 'came_again', 'buyers', 'non_buyers', 'new_clients', 'existing_clients', 'new_buyers', 'repeat_buyers', 'nbd_buyers', 'nbd_non_buyers', 'ncrr_buyers', 'ncrr_non_buyers', 'viewed', 'bought', 'not_bought', 'ordered'];
  c_database constant text[] := array['db_clients', 'db_buyers', 'db_non_buyers', 'leads', 'leads_converted', 'leads_open', 'family_members', 'family_members_new'];
begin
  perform customer.crm_assert_view();
  if p_key is null or not (p_key = any (c_visits || c_clients || c_database))
     or v_dim not in ('', 'state', 'city', 'source', 'community', 'branch', 'salesperson', 'zone', 'crm', 'reason', 'category', 'product')
     or (v_dim <> '' and v_value is null) or (p_key in ('viewed', 'bought', 'not_bought', 'ordered') and v_dim not in ('category', 'product')) then
    raise exception 'Unknown figure' using errcode = '22023';
  end if;
  v_view := customer.crm_filter_view(f);
  select d_from, d_to into v_from, v_to from customer.crm_period(f);
  perform set_config('customer.visit_filters', coalesce(customer.visit_filters(f)::text, ''), true);

  with v0 as materialized (select * from customer.crm_analytics_visits(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales) where not (p_key = any (c_database))),
  v as materialized (
    select * from v0 where case v_dim
      when 'state' then coalesce(upper(state), 'NONE') = v_value when 'city' then coalesce(upper(city), 'NONE') = v_value when 'source' then coalesce(upper(source), 'NONE') = v_value
      when 'community' then coalesce(upper(community), 'NONE') = v_value when 'branch' then branch_key = v_value when 'salesperson' then sales_key = v_value when 'crm' then crm_key = v_value
      when 'zone' then case when upper(state) = 'MAHARASHTRA' then 'MAHARASHTRA' when state is null then 'NONE' else 'OTHER' end = v_value else true end),
  pc as (
    select client_id, count(*) as visits, bool_or(first_visit) as is_new, bool_or(bought) as buyer, bool_or(not_bought) and not bool_or(bought) as non_buyer, bool_or(first_buy) as first_buy,
           coalesce(bool_or(not_bought and v_value = any (reasons)), false) as has_reason,
           coalesce(bool_or(v_value = any (viewed) or v_value = any (tags_seen || tags_bought)), false) as has_viewed, coalesce(bool_or(v_value = any (purchased) or v_value = any (tags_bought)), false) as has_bought,
           coalesce(bool_or(v_value = any (ordered)), false) as has_ordered from v group by client_id),
  picked as (
    select client_id from pc where p_key = any (c_clients) and (v_dim <> 'reason' or has_reason) and (v_dim not in ('category', 'product') or has_viewed) and case p_key
      when 'clients' then true when 'came_again' then visits > 1 when 'buyers' then buyer when 'non_buyers' then non_buyer when 'new_clients' then is_new when 'existing_clients' then not is_new
      when 'new_buyers' then buyer and first_buy when 'repeat_buyers' then buyer and not first_buy when 'nbd_buyers' then is_new and buyer when 'nbd_non_buyers' then is_new and non_buyer
      when 'ncrr_buyers' then not is_new and buyer when 'ncrr_non_buyers' then not is_new and non_buyer
      when 'viewed' then has_viewed when 'bought' then has_bought when 'not_bought' then has_viewed and not has_bought when 'ordered' then has_ordered else false end),
  fm as (select cl.*, count(*) over (partition by cl.household_id) as members from customer.crm_analytics_clients(v_tenant, v_view, v_to, v_branches, v_crm, v_sales) cl where p_key = any (c_database)),
  d as materialized (
    select v.client_id, v.client_code, v.client_name, v.interaction_code, v.occurred_at, v.branch_label, v.crm_label, v.sales_label, v.status_raw, null::boolean as is_new
      from v where p_key = any (c_visits) and case p_key when 'walkins' then true when 'sales' then bought when 'birthday' then birthday_new when 'anniversary' then anniversary_new
                     when 'companions' then companions > 0 else engagement ->> p_key = 'YES' end
    union all
    select * from (select distinct on (v.client_id) v.client_id, v.client_code, v.client_name, v.interaction_code, v.occurred_at, v.branch_label, v.crm_label, v.sales_label, v.status_raw, pc.is_new
                     from v join picked using (client_id) join pc using (client_id) order by v.client_id, v.occurred_at desc) z
    union all
    select fm.client_id, fm.client_code, fm.client_name, l.interaction_code, coalesce(l.occurred_at, fm.added_at), coalesce(l.branch, 'No visit yet'), coalesce(l.crm, 'Not recorded'), coalesce(l.sales, 'Not recorded'), l.outcome, null
      from fm left join lateral (
        select i.interaction_code, i.occurred_at, coalesce(b.name, i.store_name) as branch, i.recorded_by_name as crm, i.staff_name as sales, i.outcome from customer.interactions_all i left join public.branches b on b.id = i.branch_id
         where i.client_id = fm.client_id and i.channel = 'walk_in' and i.archived_at is null order by i.occurred_at desc limit 1) l on true
     where case p_key when 'db_clients' then true when 'db_buyers' then fm.bought_at is not null when 'db_non_buyers' then fm.bought_at is null
             when 'family_members' then fm.members > 1 and not fm.is_main when 'family_members_new' then fm.members > 1 and not fm.is_main and (v_from is null or fm.added_day >= v_from)
             else (v_from is null or fm.added_day >= v_from) and (p_key = 'leads' or (p_key = 'leads_converted') = (fm.bought_at is not null)) end
       and case v_dim when '' then true when 'state' then coalesce(upper(fm.state), 'NONE') = v_value when 'city' then coalesce(upper(fm.city), 'NONE') = v_value
             when 'source' then coalesce(upper(fm.source), 'NONE') = v_value when 'community' then coalesce(upper(fm.community), 'NONE') = v_value else false end)
  select jsonb_build_object('total', (select count(*) from d), 'rows', (
    select coalesce(jsonb_agg(jsonb_build_object('client_code', r.client_code, 'client_name', r.client_name, 'phone', ph.phone, 'interaction_code', r.interaction_code, 'occurred_at', r.occurred_at,
             'branch', r.branch_label, 'crm', r.crm_label, 'salesperson', r.sales_label, 'status', r.status_raw) || case when r.is_new is null then '{}'::jsonb else jsonb_build_object('is_new', r.is_new) end
             order by r.occurred_at desc, r.client_code), '[]')
      from (select * from d order by occurred_at desc, client_code offset v_offset limit v_limit) r
      left join lateral (select p.phone from customer.client_phones_all p where p.client_id = r.client_id order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true))
    into v_out;
  perform set_config('customer.visit_filters', '', true);
  return v_out;
end $$;

-- What can be chosen in the filters: only values CRM V2 has.
create function public.crm_v2_analytics_options__v2(p_franchise text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid := public.crm_v2_assert_access(); v_view uuid[]; v_out jsonb;
begin
  perform customer.crm_assert_view();
  v_view := customer.crm_filter_view(jsonb_build_object('franchise', p_franchise));
  perform set_config('customer.visit_filters', '', true);
  with v as materialized (select * from customer.crm_analytics_visits(v_tenant, v_view, null, null, null, null, null)),
  cl as materialized (select * from customer.crm_analytics_clients(v_tenant, v_view, null, null, null, null)),
  o as (
    select 'states' as list, coalesce(upper(state), 'NONE') as value, max(coalesce(state, 'Not recorded')) as label, count(*) as n from cl group by 2
    union all select 'cities', coalesce(upper(city), 'NONE'), max(coalesce(city, 'Not recorded')), count(*) from cl group by 2
    union all select 'communities', coalesce(upper(community), 'NONE'), max(coalesce(community, 'Not recorded')), count(*) from cl group by 2
    union all select 'sources', coalesce(upper(x.source), 'NONE'), max(coalesce(x.source, 'Not recorded')), count(*) from (select client_id, source from cl union select client_id, source from v) x group by 2
    union all select 'categories', g, g, count(distinct client_id) from v, unnest(viewed) g group by 2, 3
    union all select 'reasons', r, r, count(distinct client_id) from v, unnest(reasons) r group by 2, 3
    union all select * from (select 'products', t, t, count(distinct client_id) from v, unnest(tags_seen || tags_bought) t group by 2, 3 order by 4 desc, 2 limit 300) p
    union all select 'branches', branch_key, max(branch_label), count(*) from v where branch_key <> 'none' group by 2
    union all select 'crms', crm_key, max(crm_label), count(*) from v group by 2
    union all select 'salespeople', sales_key, max(sales_label), count(*) from v group by 2)
  select coalesce(jsonb_object_agg(list, rows), '{}') into v_out from (select list, jsonb_agg(jsonb_build_object('value', value, 'label', label, 'count', n) order by n desc, label) as rows from o group by list) z;
  return v_out;
end $$;

-- 6. The entries the app calls: CRM V2's store, limits, refusals and masking (0535, 0557, 0558) --------------------
create function public.crm_v2_analytics(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_v2_analytics');
    v_result := public.crm_v2_analytics__v2($1);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_v2_analytics', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, '{}'::text[]);
end$$;
create function public.crm_v2_analytics_drill(p_filters jsonb, p_key text, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_v2_analytics_drill');
    v_result := public.crm_v2_analytics_drill__v2($1, $2, $3, $4);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_v2_analytics_drill', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, '{}'::text[]);
end$$;
create function public.crm_v2_analytics_options(p_franchise text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_v2_analytics_options');
    v_result := public.crm_v2_analytics_options__v2($1);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_v2_analytics_options', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, '{}'::text[]);
end$$;

do $$
declare r record;
begin
  for r in select p.oid::regprocedure as fn, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'customer' and p.proname in ('dim_label', 'dim_key', 'source_group', 'category_group', 'visit_answer_list', 'visit_answer_rows', 'build_visit_facts', 'walkin_completed_facts',
                     'visit_is_first', 'bought_before', 'client_was_referred', 'text_list', 'visit_filters', 'crm_visits', 'crm_period_clients', 'crm_analytics_visits', 'crm_analytics_clients', 'crm_analytics_referrals'))
               or (n.nspname = 'public' and p.proname like 'crm\_v2\_analytics%') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.fn);
    if r.nspname = 'public' and r.proname not like '%\_\_v2' then execute format('grant execute on function %s to authenticated, service_role', r.fn); end if;
  end loop;
end $$;

-- 7. The walk-ins that exist ---------------------------------------------------------------------------------
do $$
declare r record; v_n integer := 0; v_failed integer := 0;
begin
  for r in select id from customer.interactions_all where book = 'v2' and channel = 'walk_in' order by occurred_at loop
    begin
      perform customer.build_visit_facts(r.id); v_n := v_n + 1;
    exception when others then v_failed := v_failed + 1;
    end;
  end loop;
  raise notice '0565: details read for % CRM V2 walk-ins, % could not', v_n, v_failed;
end $$;

notify pgrst, 'reload schema';
