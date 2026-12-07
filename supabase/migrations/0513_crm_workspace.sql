-- 0513 The CRM workspace (owner brief 2026-12-07).
--
-- CRM opens on a Dashboard and gains the store's daily work beside the
-- Client database: Client walk-in (register, CRM queue, today's CRM on duty,
-- the walk-in form from Forms Library), Purchase shifted, Not bought, Add
-- referrals and Offer gift data. Everything reads and writes the customer
-- schema, the one customer database; nothing of the old CRM (dropped in 0443)
-- comes back.
--
--   * Status classes. customer.visit_status_classes() is the one definition of
--     what a walk-in's "Client bought any product?" answer counts as (the legacy
--     dashboard's sets, packages/core crmWorkspace.ts mirrors them). The classes
--     overlap on purpose: ORDER_PICKUP_AND_BUYING_NEW_PRODUCT is an order pickup,
--     a completed purchase and an upsale. As in the legacy dashboard,
--     ORDER_PLACED_AND_BUYING_NEW_PRODUCT is an order placed and an upsale but
--     not a completed purchase. An answer no set knows is "unclassified", never
--     guessed.
--   * Dashboard. crm_dashboard and crm_dashboard_drill read the same row
--     functions (customer.crm_visits, customer.crm_not_bought_events), so a card
--     and the list behind it always agree. Days are Asia/Kolkata days. The Not
--     Bought lifecycle starts at customer.crm_settings.not_bought_from
--     (2026-09-09, the legacy tracking start).
--   * Walk-in queue. A registration is a queue entry, not a visit: it counts in
--     no dashboard figure until its form is submitted. One number registered
--     twice on one day asks for confirmation of the exact entries the person
--     saw (a fingerprint checked again under a lock on that number and day);
--     an idempotency key makes a double tap or a retry return the first entry.
--     The CRM is chosen round robin from today's CRM on duty, else the branch's
--     CRM pool; with nobody available the entry stays unassigned.
--   * The walk-in form is a Forms Library form (customer.crm_form_bindings, by
--     form family). crm_walkin_submit saves the form submission, finds or
--     creates the customer by phone within the branch's franchise, records the
--     visit, its answers (never erasing a known value with a blank) and
--     products, and completes the queue entry, in one transaction.
--   * Referrals: up to 20 a time, one row per giver + number + name, the
--     referred number's existing customer reused (never renamed), the first
--     referrer kept on the customer.
--   * Gift entries: one entry owns the amount, its certificates are rows of
--     their own, and a certificate number is unique company-wide.
--
-- Permissions: crm.walkin, crm.manage_queue, crm.referrals, crm.gift_entries
-- (new); crm.view and crm.manage_forms (existing). Every function checks them
-- with has_permission; tables have no grants and are read only through these
-- functions.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('crm.walkin', 'action', null, '{super_admin,admin,manager,crm}', 1409),
('crm.manage_queue', 'action', null, '{super_admin,admin,manager}', 1410),
('crm.referrals', 'action', null, '{super_admin,admin,manager,crm}', 1411),
('crm.gift_entries', 'action', null, '{super_admin}', 1412);
-- permission-catalog:end

insert into customer.sources (source, source_rank, label) values
  ('crm_walkin', 4, 'JewelOS walk-in form'),
  ('crm_referral', 1, 'Referral added in JewelOS CRM')
on conflict (source) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table customer.crm_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  not_bought_from date not null default date '2026-09-09',
  updated_by uuid references public.user_profiles(id),
  updated_at timestamptz not null default now()
);
comment on table customer.crm_settings is 'CRM reporting settings per tenant: the first day of the Not Bought lifecycle.';

create table customer.crm_form_bindings (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  purpose text not null check (purpose in ('walkin')),
  form_family_id uuid not null,
  field_map jsonb not null default '{}'::jsonb check (jsonb_typeof(field_map) = 'object'),
  updated_by uuid references public.user_profiles(id),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, purpose)
);
comment on table customer.crm_form_bindings is 'The Forms Library form family CRM uses for a purpose, and which question fills which CRM answer (packages/core crmForms.ts targets).';

create table customer.crm_branch_pool (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  added_by uuid references public.user_profiles(id),
  added_at timestamptz not null default now(),
  primary key (branch_id, user_id)
);
comment on table customer.crm_branch_pool is 'The CRM employees a branch shares walk-ins between. Empty: every active CRM employee of the branch.';

create table customer.crm_daily_availability (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  business_day date not null,
  user_ids uuid[] not null,
  saved_by uuid references public.user_profiles(id),
  saved_at timestamptz not null default now(),
  primary key (branch_id, business_day)
);

create table customer.crm_round_robin (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid primary key references public.branches(id) on delete cascade,
  last_user_id uuid references public.user_profiles(id) on delete set null,
  last_assigned_at timestamptz
);

create table customer.walkin_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  franchise_group_id uuid,
  branch_id uuid not null references public.branches(id),
  branch_name text not null,
  business_day date not null,
  token_no integer not null check (token_no > 0),
  token text not null,
  client_name text not null check (btrim(client_name) <> ''),
  phone text not null,
  phone_as_entered text,
  client_id uuid references customer.clients(id),
  is_existing_client boolean not null default false,
  assigned_user_id uuid references public.user_profiles(id),
  assigned_name text,
  status text not null default 'pending' check (status in ('pending', 'completed', 'cancelled')),
  idempotency_key uuid not null,
  origin_interaction_id uuid references customer.interactions(id),
  registered_by uuid references public.user_profiles(id),
  registered_by_name text,
  registered_at timestamptz not null default now(),
  draft_answers jsonb,
  draft_template_id uuid,
  draft_template_stamp text,
  draft_version integer not null default 0,
  draft_saved_at timestamptz,
  draft_saved_by uuid references public.user_profiles(id),
  completed_at timestamptz,
  completed_by uuid references public.user_profiles(id),
  interaction_id uuid references customer.interactions(id),
  form_submission_id uuid references public.form_submissions(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references public.user_profiles(id),
  cancel_reason text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  unique (branch_id, business_day, token_no),
  check ((status = 'completed') = (interaction_id is not null and completed_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
create index walkin_queue_phone_day_idx on customer.walkin_queue (tenant_id, phone, business_day);
create index walkin_queue_day_idx on customer.walkin_queue (tenant_id, business_day desc, branch_id, status);
create index walkin_queue_assigned_idx on customer.walkin_queue (assigned_user_id, status, business_day desc) where assigned_user_id is not null;
create index walkin_queue_origin_idx on customer.walkin_queue (origin_interaction_id) where origin_interaction_id is not null;
comment on table customer.walkin_queue is 'Clients registered at a store, waiting for their walk-in form. Not a visit until completed (interaction_id).';

create table customer.walkin_queue_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  queue_id uuid not null references customer.walkin_queue(id) on delete cascade,
  kind text not null check (kind in ('registered', 'assigned', 'reassigned', 'completed', 'cancelled')),
  from_user_id uuid references public.user_profiles(id),
  from_name text,
  to_user_id uuid references public.user_profiles(id),
  to_name text,
  actor_user_id uuid references public.user_profiles(id),
  note text,
  at timestamptz not null default now()
);
create index walkin_queue_events_queue_idx on customer.walkin_queue_events (queue_id, at);

create table customer.referrals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  franchise_group_id uuid,
  giver_client_id uuid not null references customer.clients(id),
  giver_name_captured text,
  referral_client_id uuid not null references customer.clients(id),
  referral_name_captured text not null,
  referral_name_key text not null,
  referral_phone text not null,
  branch_id uuid references public.branches(id),
  crm_user_id uuid references public.user_profiles(id),
  crm_name text,
  salesperson_user_id uuid references public.user_profiles(id),
  salesperson_name text,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, giver_client_id, referral_phone, referral_name_key)
);
create index referrals_tenant_time_idx on customer.referrals (tenant_id, created_at desc);
create index referrals_referred_idx on customer.referrals (referral_client_id);
comment on table customer.referrals is 'A referral given by a customer, as entered in CRM: who gave it, the name and number as written, and the customer record of that number.';

create sequence customer.gift_entry_code_seq;
create table customer.gift_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  entry_code text not null default 'MKG-' || nextval('customer.gift_entry_code_seq'),
  franchise_group_id uuid,
  client_id uuid references customer.clients(id),
  client_name text not null check (btrim(client_name) <> ''),
  phone text not null,
  salesperson_user_id uuid not null references public.user_profiles(id),
  salesperson_name text not null,
  branch_id uuid not null references public.branches(id),
  branch_name text not null,
  amount numeric(14, 2) not null check (amount >= 0),
  gift_count integer not null check (gift_count between 1 and 100),
  idempotency_key uuid not null,
  entered_by uuid not null references public.user_profiles(id),
  entered_by_name text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.user_profiles(id),
  unique (tenant_id, entry_code),
  unique (tenant_id, idempotency_key)
);
create index gift_entries_tenant_time_idx on customer.gift_entries (tenant_id, created_at desc);
create index gift_entries_client_idx on customer.gift_entries (client_id) where client_id is not null;
create index gift_entries_phone_idx on customer.gift_entries (tenant_id, phone);

create table customer.gift_certificates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  entry_id uuid not null references customer.gift_entries(id) on delete cascade,
  position integer not null check (position between 1 and 100),
  certificate text not null,
  certificate_key text not null check (certificate_key ~ '^[^\s]{1,40}$'),
  unique (tenant_id, certificate_key),
  unique (entry_id, position)
);
comment on column customer.gift_certificates.certificate_key is 'The number upper-cased without spaces; unique across the company.';

-- Walk-in reads by day.
create index interactions_walkin_time_idx on customer.interactions (tenant_id, occurred_at)
  where channel = 'walk_in' and archived_at is null;

do $$
declare t text;
begin
  foreach t in array array['crm_settings', 'crm_form_bindings', 'crm_branch_pool', 'crm_daily_availability', 'crm_round_robin',
                           'walkin_queue', 'walkin_queue_events', 'referrals', 'gift_entries', 'gift_certificates'] loop
    execute format('alter table customer.%I enable row level security', t);
    execute format('revoke all on customer.%I from public, anon, authenticated', t);
    execute format('grant all on customer.%I to service_role', t);
  end loop;
end $$;
revoke all on sequence customer.gift_entry_code_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Status classes
-- ---------------------------------------------------------------------------
create function customer.visit_status_norm(p_status text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(upper(coalesce(p_status, '')), '[^A-Z0-9]+', '_', 'g'), '^_+|_+$', '', 'g');
$$;

create function customer.visit_status_classes(p_status text) returns text[]
language sql immutable set search_path = '' as $$
  select array_remove(array[
    case when s = any (array['YES', 'YES_AND_ORDER_PLACED', 'ORDER_PICKUP_AND_BUYING_NEW_PRODUCT', 'REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT', 'REPAIR_PLACED_AND_BUYING_NEW_PRODUCT']) then 'bought' end,
    case when s = any (array['NO', 'NOT_BOUGHT', 'NOT_BOUGHT_ANY_PRODUCT', 'CLIENT_NOT_BOUGHT_ANY_PRODUCT']) then 'not_bought' end,
    case when s = any (array['ORDER_PLACED', 'ORDER_PLACED_AND_BUYING_NEW_PRODUCT', 'ORDER_PLACED_AND_MAKING_NEW_ORDER', 'YES_AND_ORDER_PLACED']) then 'order_placed' end,
    case when s = any (array['ORDER_PICKUP', 'ORDER_PICKUP_AND_BUYING_NEW_PRODUCT', 'ORDER_PICKUP_AND_MAKING_NEW_ORDER']) then 'order_pickup' end,
    case when s = any (array['REPAIR_PLACED', 'REPAIR_PLACED_AND_BUYING_NEW_PRODUCT', 'REPAIR_PLACED_AND_MAKING_NEW_ORDER']) then 'repair_placed' end,
    case when s = any (array['REPAIR_PICKUP', 'REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT', 'REPAIR_PICKUP_AND_MAKING_NEW_ORDER']) then 'repair_pickup' end,
    case when s = any (array['REPAIR_PLACED_AND_BUYING_NEW_PRODUCT', 'REPAIR_PLACED_AND_MAKING_NEW_ORDER', 'REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT', 'REPAIR_PICKUP_AND_MAKING_NEW_ORDER',
                             'ORDER_PLACED_AND_BUYING_NEW_PRODUCT', 'ORDER_PLACED_AND_MAKING_NEW_ORDER', 'ORDER_PICKUP_AND_BUYING_NEW_PRODUCT', 'ORDER_PICKUP_AND_MAKING_NEW_ORDER']) then 'upsale' end,
    case when s = 'PRODUCT_RETURN' then 'product_return' end
  ], null)
  || case when s <> '' and not (s = any (array[
       'YES', 'YES_AND_ORDER_PLACED', 'NO', 'NOT_BOUGHT', 'NOT_BOUGHT_ANY_PRODUCT', 'CLIENT_NOT_BOUGHT_ANY_PRODUCT',
       'ORDER_PLACED', 'ORDER_PLACED_AND_BUYING_NEW_PRODUCT', 'ORDER_PLACED_AND_MAKING_NEW_ORDER',
       'ORDER_PICKUP', 'ORDER_PICKUP_AND_BUYING_NEW_PRODUCT', 'ORDER_PICKUP_AND_MAKING_NEW_ORDER',
       'REPAIR_PLACED', 'REPAIR_PLACED_AND_BUYING_NEW_PRODUCT', 'REPAIR_PLACED_AND_MAKING_NEW_ORDER',
       'REPAIR_PICKUP', 'REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT', 'REPAIR_PICKUP_AND_MAKING_NEW_ORDER',
       'PRODUCT_RETURN', 'PRODUCT_EXCHANGE', 'STORE_VISIT', 'PRICE_CALCULATION'])) then array['unclassified'] else '{}'::text[] end
  from (select customer.visit_status_norm(p_status) as s) x;
$$;

-- ---------------------------------------------------------------------------
-- 3. Shared helpers
-- ---------------------------------------------------------------------------
create function customer.india_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create function customer.crm_not_bought_from(p_tenant uuid) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce((select not_bought_from from customer.crm_settings where tenant_id = p_tenant), date '2026-09-09');
$$;

-- The days a filter covers; null bounds mean "no limit".
create function customer.crm_period(p_filters jsonb, out d_from date, out d_to date)
language plpgsql stable set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_today date := customer.india_today();
  v_week date := date_trunc('week', v_today)::date;
  v_month date := date_trunc('month', v_today)::date;
begin
  case coalesce(f ->> 'period', 'today')
    when 'today' then d_from := v_today; d_to := v_today;
    when 'yesterday' then d_from := v_today - 1; d_to := v_today - 1;
    when 'this_week' then d_from := v_week; d_to := v_today;
    when 'last_week' then d_from := v_week - 7; d_to := v_week - 1;
    when 'this_month' then d_from := v_month; d_to := v_today;
    when 'last_month' then d_from := (v_month - interval '1 month')::date; d_to := v_month - 1;
    when 'all' then d_from := null; d_to := null;
    when 'custom' then
      begin
        d_from := nullif(f ->> 'from', '')::date;
        d_to := nullif(f ->> 'to', '')::date;
      exception when others then
        raise exception 'Choose valid dates' using errcode = '22023';
      end;
      if d_from is not null and d_to is not null and d_to < d_from then
        raise exception 'The end date is before the start date' using errcode = '22023';
      end if;
    else raise exception 'Unknown period' using errcode = '22023';
  end case;
end $$;

create function customer.uuid_list(p_value jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) > 0
              then (select array_agg(x::uuid) from jsonb_array_elements_text(p_value) x where x ~ '^[0-9a-fA-F-]{36}$') end;
$$;

-- Walk-in visits the signed-in person may read, with their classes. Every
-- dashboard figure and drill-down list is counted from these rows.
create function customer.crm_visits(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table (
  interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text,
  occurred_at timestamptz, visit_day date, branch_id uuid, branch_label text,
  crm_key text, crm_label text, sales_key text, sales_label text, status_raw text, classes text[]
)
language sql stable security definer set search_path = '' as $$
  select i.id, i.interaction_code, c.id, c.client_code, c.primary_name,
         i.occurred_at, (i.occurred_at at time zone 'Asia/Kolkata')::date,
         i.branch_id, coalesce(b.name, nullif(btrim(i.store_name), ''), 'Not recorded'),
         coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none'),
         coalesce(cu.employee_name, nullif(btrim(i.recorded_by_name), ''), 'Not recorded'),
         coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none'),
         coalesce(su.employee_name, nullif(btrim(i.staff_name), ''), 'Not recorded'),
         i.outcome, customer.visit_status_classes(i.outcome)
    from customer.interactions i
    join customer.clients c on c.id = i.client_id
    left join public.branches b on b.id = i.branch_id
    left join public.user_profiles cu on cu.id = i.recorded_by_user_id
    left join public.user_profiles su on su.id = i.staff_user_id
   where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null
     and (p_from is null or i.occurred_at >= (p_from::timestamp at time zone 'Asia/Kolkata'))
     and (p_to is null or i.occurred_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))
     and (p_view is null or c.franchise_group_id = any (p_view))
     and (p_branches is null or i.branch_id = any (p_branches))
     and (p_crm is null or coalesce(i.recorded_by_user_id::text, 'name:' || upper(nullif(btrim(i.recorded_by_name), '')), 'none') = p_crm)
     and (p_sales is null or coalesce(i.staff_user_id::text, 'name:' || upper(nullif(btrim(i.staff_name), '')), 'none') = p_sales);
$$;

-- Every Not Bought visit since the lifecycle start, with the first completed
-- purchase after it (any branch) and the purchase before it.
create function customer.crm_not_bought_events(p_tenant uuid, p_view uuid[], p_branches uuid[], p_crm text, p_sales text)
returns table (
  interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text,
  occurred_at timestamptz, visit_day date, branch_id uuid, branch_label text, crm_label text, sales_label text,
  status_raw text, conversion_code text, conversion_at timestamptz, conversion_day date, days_to_convert integer
)
language sql stable security definer set search_path = '' as $$
  select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name,
         v.occurred_at, v.visit_day, v.branch_id, v.branch_label, v.crm_label, v.sales_label, v.status_raw,
         conv.interaction_code, conv.occurred_at, (conv.occurred_at at time zone 'Asia/Kolkata')::date,
         (conv.occurred_at at time zone 'Asia/Kolkata')::date - v.visit_day
    from customer.crm_visits(p_tenant, p_view, customer.crm_not_bought_from(p_tenant), null, p_branches, p_crm, p_sales) v
    left join lateral (
      select i.interaction_code, i.occurred_at from customer.interactions i
       where i.client_id = v.client_id and i.channel = 'walk_in' and i.archived_at is null
         and i.occurred_at > v.occurred_at and 'bought' = any (customer.visit_status_classes(i.outcome))
       order by i.occurred_at limit 1) conv on true
   where 'not_bought' = any (v.classes);
$$;

-- Purchases in the period with the same client's previous completed purchase.
create function customer.crm_repeat_purchases(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table (interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamptz,
               visit_day date, branch_label text, crm_label text, sales_label text, status_raw text, previous_day date, gap_days integer)
language sql stable security definer set search_path = '' as $$
  select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name, v.occurred_at, v.visit_day,
         v.branch_label, v.crm_label, v.sales_label, v.status_raw,
         (prev.occurred_at at time zone 'Asia/Kolkata')::date, v.visit_day - (prev.occurred_at at time zone 'Asia/Kolkata')::date
    from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
    join lateral (
      select i.occurred_at from customer.interactions i
       where i.client_id = v.client_id and i.channel = 'walk_in' and i.archived_at is null
         and i.occurred_at < v.occurred_at and 'bought' = any (customer.visit_status_classes(i.outcome))
       order by i.occurred_at desc limit 1) prev on true
   where 'bought' = any (v.classes);
$$;

-- The latest still-open Not Bought visit of each client (the ageing list).
create function customer.crm_open_not_bought(p_tenant uuid, p_view uuid[], p_branches uuid[], p_crm text, p_sales text)
returns table (interaction_id uuid, interaction_code text, client_id uuid, client_code text, client_name text, occurred_at timestamptz,
               visit_day date, branch_label text, crm_label text, sales_label text, status_raw text, age_days integer)
language sql stable security definer set search_path = '' as $$
  select distinct on (e.client_id) e.interaction_id, e.interaction_code, e.client_id, e.client_code, e.client_name, e.occurred_at,
         e.visit_day, e.branch_label, e.crm_label, e.sales_label, e.status_raw, greatest(0, customer.india_today() - e.visit_day)
    from customer.crm_not_bought_events(p_tenant, p_view, p_branches, p_crm, p_sales) e
   where e.conversion_at is null and e.visit_day <= customer.india_today()
   order by e.client_id, e.occurred_at desc;
$$;

create function customer.age_bucket(p_days integer) returns text
language sql immutable set search_path = '' as $$
  select case when p_days <= 30 then 'd0to30' when p_days <= 60 then 'd31to60' when p_days <= 90 then 'd61to90' else 'd90plus' end;
$$;

-- Clients visiting in the period, each with their first visit in it, and
-- whether the customer database knew them before that visit.
create function customer.crm_period_clients(p_tenant uuid, p_view uuid[], p_from date, p_to date, p_branches uuid[], p_crm text, p_sales text)
returns table (client_id uuid, client_code text, client_name text, interaction_id uuid, interaction_code text, occurred_at timestamptz,
               visit_day date, branch_label text, crm_label text, sales_label text, status_raw text, is_new boolean)
language sql stable security definer set search_path = '' as $$
  select f.client_id, f.client_code, f.client_name, f.interaction_id, f.interaction_code, f.occurred_at, f.visit_day,
         f.branch_label, f.crm_label, f.sales_label, f.status_raw,
         not exists (select 1 from customer.interactions i where i.client_id = f.client_id and i.archived_at is null and i.occurred_at < f.occurred_at)
           and (c.first_seen_at is null or c.first_seen_at >= (f.visit_day::timestamp at time zone 'Asia/Kolkata'))
    from (select distinct on (v.client_id) v.* from customer.crm_visits(p_tenant, p_view, p_from, p_to, p_branches, p_crm, p_sales) v
           order by v.client_id, v.occurred_at) f
    join customer.clients c on c.id = f.client_id;
$$;

-- The filters every dashboard read shares.
create function customer.crm_filter_view(p_filters jsonb) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select customer.franchises_in_view(coalesce(p_filters, '{}'::jsonb) ->> 'franchise');
$$;

create function customer.crm_assert_view() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Dashboard
-- ---------------------------------------------------------------------------
create function public.crm_dashboard(p_filters jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid;
  v_view uuid[];
  v_from date; v_to date;
  v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_crm text := nullif(f ->> 'crm', '');
  v_sales text := nullif(f ->> 'salesperson', '');
  v_today date := customer.india_today();
  v_monthly boolean;
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  select d_from, d_to into v_from, v_to from customer.crm_period(f);
  v_monthly := v_from is null or coalesce(v_to, v_today) - v_from > 92;

  with v as materialized (select * from customer.crm_visits(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales)),
       pc as materialized (select * from customer.crm_period_clients(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales)),
       e as materialized (select * from customer.crm_not_bought_events(v_tenant, v_view, v_branches, v_crm, v_sales)),
       cohort as (select * from e where (v_from is null or visit_day >= v_from) and (v_to is null or visit_day <= v_to)),
       conv as (select * from e where conversion_day is not null and (v_from is null or conversion_day >= v_from) and (v_to is null or conversion_day <= v_to)),
       rep as materialized (select * from customer.crm_repeat_purchases(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales)),
       op as materialized (select * from customer.crm_open_not_bought(v_tenant, v_view, v_branches, v_crm, v_sales))
  select jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to, 'today', v_today),
    'totals', (select jsonb_build_object(
        'walkins', count(*),
        'bought', count(*) filter (where 'bought' = any (classes)),
        'not_bought', count(*) filter (where 'not_bought' = any (classes)),
        'order_placed', count(*) filter (where 'order_placed' = any (classes)),
        'order_pickup', count(*) filter (where 'order_pickup' = any (classes)),
        'repair_placed', count(*) filter (where 'repair_placed' = any (classes)),
        'repair_pickup', count(*) filter (where 'repair_pickup' = any (classes)),
        'upsale', count(*) filter (where 'upsale' = any (classes)),
        'product_return', count(*) filter (where 'product_return' = any (classes)),
        'unclassified', count(*) filter (where 'unclassified' = any (classes)),
        'unique_clients', count(distinct client_id)) from v)
      || (select jsonb_build_object('new_clients', count(*) filter (where is_new), 'repeat_clients', count(*) filter (where not is_new)) from pc),
    'branches', (select coalesce(jsonb_agg(r order by (r ->> 'walkins')::int desc, r ->> 'label'), '[]') from (
        select jsonb_build_object('key', coalesce(branch_id::text, 'none'), 'label', min(branch_label), 'walkins', count(*),
                 'bought', count(*) filter (where 'bought' = any (classes)), 'not_bought', count(*) filter (where 'not_bought' = any (classes))) r
          from v group by coalesce(branch_id::text, 'none')) x),
    'crms', (select coalesce(jsonb_agg(r order by (r ->> 'walkins')::int desc, r ->> 'label'), '[]') from (
        select jsonb_build_object('key', crm_key, 'label', min(crm_label), 'walkins', count(*),
                 'bought', count(*) filter (where 'bought' = any (classes)), 'not_bought', count(*) filter (where 'not_bought' = any (classes))) r
          from v group by crm_key) x),
    'salespeople', (select coalesce(jsonb_agg(r order by (r ->> 'walkins')::int desc, r ->> 'label'), '[]') from (
        select jsonb_build_object('key', sales_key, 'label', min(sales_label), 'walkins', count(*),
                 'bought', count(*) filter (where 'bought' = any (classes)), 'not_bought', count(*) filter (where 'not_bought' = any (classes))) r
          from v group by sales_key) x),
    'trend', jsonb_build_object('by', case when v_monthly then 'month' else 'day' end, 'rows', (
        select coalesce(jsonb_agg(r order by r ->> 'day'), '[]') from (
          select jsonb_build_object('day', to_char(case when v_monthly then date_trunc('month', visit_day)::date else visit_day end, 'YYYY-MM-DD'),
                   'walkins', count(*), 'bought', count(*) filter (where 'bought' = any (classes)),
                   'not_bought', count(*) filter (where 'not_bought' = any (classes))) r
            from v group by case when v_monthly then date_trunc('month', visit_day)::date else visit_day end) x)),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('interaction_code', interaction_code, 'client_code', client_code, 'client_name', client_name,
                 'occurred_at', occurred_at, 'branch', branch_label, 'crm', crm_label, 'salesperson', sales_label, 'status', status_raw) order by occurred_at desc), '[]')
                 from (select * from v order by occurred_at desc limit 10) x),
    -- Lifecycle: the cohort is Not Bought visits in the period; conversions count by their own date.
    'lifecycle', jsonb_build_object(
        'open_today', (select count(*) from op where visit_day = v_today),
        'open_total', (select count(*) from op),
        'cohort_clients', (select count(distinct client_id) from cohort),
        'cohort_converted', (select count(distinct client_id) from cohort where conversion_at is not null),
        'conversion_pct', (select case when count(distinct client_id) = 0 then 0
                                       else round(100.0 * count(distinct client_id) filter (where conversion_at is not null) / count(distinct client_id), 1) end from cohort),
        'converted_clients', (select count(distinct client_id) from conv),
        'avg_days_to_convert', (select coalesce(round(avg(days_to_convert), 1), 0) from conv),
        'repeat_buyers', (select count(distinct client_id) from rep),
        'avg_days_between', (select coalesce(round(avg(gap_days), 1), 0) from rep),
        'buckets', (select jsonb_build_object(
            'd0to30', count(*) filter (where customer.age_bucket(age_days) = 'd0to30'),
            'd31to60', count(*) filter (where customer.age_bucket(age_days) = 'd31to60'),
            'd61to90', count(*) filter (where customer.age_bucket(age_days) = 'd61to90'),
            'd90plus', count(*) filter (where customer.age_bucket(age_days) = 'd90plus')) from op),
        'from', customer.crm_not_bought_from(v_tenant)),
    'options', jsonb_build_object('branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name), '[]')
        from public.branches b where b.tenant_id = v_tenant and b.is_active and (v_view is null or b.franchise_group_id = any (v_view)))))
    into v_out;
  return v_out;
end $$;

-- The rows behind one dashboard figure, a page at a time.
create function public.crm_dashboard_drill(p_filters jsonb, p_key text, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[]; v_from date; v_to date;
  v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_crm text := nullif(f ->> 'crm', '');
  v_sales text := nullif(f ->> 'salesperson', '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_today date := customer.india_today();
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  if p_key is null or p_key not in ('walkins', 'bought', 'not_bought', 'order_placed', 'order_pickup', 'repair_placed', 'repair_pickup', 'upsale',
      'product_return', 'unclassified', 'unique_clients', 'new_clients', 'repeat_clients', 'cohort', 'converted', 'repeat_buyers',
      'open_today', 'open_total', 'age_d0to30', 'age_d31to60', 'age_d61to90', 'age_d90plus') then
    raise exception 'Unknown figure' using errcode = '22023';
  end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  select d_from, d_to into v_from, v_to from customer.crm_period(f);

  with d as materialized (
    select v.client_id, v.client_code, v.client_name, v.interaction_code, v.occurred_at, v.visit_day, v.branch_label, v.crm_label, v.sales_label, v.status_raw, '{}'::jsonb as extra
      from customer.crm_visits(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales) v
     where p_key in ('walkins', 'bought', 'not_bought', 'order_placed', 'order_pickup', 'repair_placed', 'repair_pickup', 'upsale', 'product_return', 'unclassified')
       and (p_key = 'walkins' or p_key = any (v.classes))
    union all
    select c.client_id, c.client_code, c.client_name, c.interaction_code, c.occurred_at, c.visit_day, c.branch_label, c.crm_label, c.sales_label, c.status_raw,
           jsonb_build_object('is_new', c.is_new)
      from customer.crm_period_clients(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales) c
     where p_key in ('unique_clients', 'new_clients', 'repeat_clients')
       and (p_key = 'unique_clients' or (p_key = 'new_clients') = c.is_new)
    union all
    select * from (
      select distinct on (e.client_id) e.client_id, e.client_code, e.client_name, e.interaction_code, e.occurred_at, e.visit_day, e.branch_label, e.crm_label, e.sales_label, e.status_raw,
             jsonb_build_object('conversion_day', e.conversion_day, 'conversion_code', e.conversion_code, 'days_to_convert', e.days_to_convert) as extra
        from customer.crm_not_bought_events(v_tenant, v_view, v_branches, v_crm, v_sales) e
       where p_key in ('cohort', 'converted')
         and ((p_key = 'cohort' and (v_from is null or e.visit_day >= v_from) and (v_to is null or e.visit_day <= v_to))
          or (p_key = 'converted' and e.conversion_day is not null and (v_from is null or e.conversion_day >= v_from) and (v_to is null or e.conversion_day <= v_to)))
       order by e.client_id, case when p_key = 'converted' then e.conversion_at else e.occurred_at end desc) x
    union all
    select * from (
      select distinct on (r.client_id) r.client_id, r.client_code, r.client_name, r.interaction_code, r.occurred_at, r.visit_day, r.branch_label, r.crm_label, r.sales_label, r.status_raw,
             jsonb_build_object('previous_day', r.previous_day, 'gap_days', r.gap_days) as extra
        from customer.crm_repeat_purchases(v_tenant, v_view, v_from, v_to, v_branches, v_crm, v_sales) r
       where p_key = 'repeat_buyers'
       order by r.client_id, r.occurred_at desc) x
    union all
    select o.client_id, o.client_code, o.client_name, o.interaction_code, o.occurred_at, o.visit_day, o.branch_label, o.crm_label, o.sales_label, o.status_raw,
           jsonb_build_object('age_days', o.age_days)
      from customer.crm_open_not_bought(v_tenant, v_view, v_branches, v_crm, v_sales) o
     where p_key in ('open_today', 'open_total', 'age_d0to30', 'age_d31to60', 'age_d61to90', 'age_d90plus')
       and ((p_key = 'open_today' and o.visit_day = v_today) or p_key = 'open_total' or p_key = 'age_' || customer.age_bucket(o.age_days)))
  select jsonb_build_object('total', (select count(*) from d), 'rows', (
    select coalesce(jsonb_agg(jsonb_build_object(
             'client_code', r.client_code, 'client_name', r.client_name, 'phone', ph.phone, 'interaction_code', r.interaction_code,
             'occurred_at', r.occurred_at, 'visit_day', r.visit_day, 'branch', r.branch_label, 'crm', r.crm_label,
             'salesperson', r.sales_label, 'status', r.status_raw) || r.extra order by r.occurred_at desc, r.interaction_code), '[]')
      from (select * from d order by occurred_at desc, interaction_code offset v_offset limit v_limit) r
      left join lateral (select p.phone from customer.client_phones p where p.client_id = r.client_id
                          order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true))
    into v_out;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Not Bought and Purchase shifted lists
-- ---------------------------------------------------------------------------
create function public.crm_not_bought(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_branches uuid[] := customer.uuid_list(f -> 'branches');
  v_from date; v_to date;
  v_status text := coalesce(nullif(f ->> 'status', ''), 'open');
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  if v_status not in ('open', 'converted', 'all') then raise exception 'Unknown status' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_from := nullif(f ->> 'from', '')::date; v_to := nullif(f ->> 'to', '')::date;
  exception when others then raise exception 'Choose valid dates' using errcode = '22023';
  end;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');

  with e as materialized (
    select x.* from customer.crm_not_bought_events(v_tenant, v_view, v_branches, null, null) x
     where (v_from is null or x.visit_day >= v_from) and (v_to is null or x.visit_day <= v_to)
       and (v_q is null
            or x.client_name ilike '%' || v_q || '%' or x.client_code = upper(v_q) or x.interaction_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and exists (
                  select 1 from customer.client_phones p where p.client_id = x.client_id and p.phone like '%' || v_digits || '%')))),
       s as (select * from e where v_status = 'all' or (v_status = 'open') = (conversion_at is null))
  select jsonb_build_object(
    'total', (select count(*) from s),
    'counts', (select jsonb_build_object('all', count(*), 'open', count(*) filter (where conversion_at is null),
                       'converted', count(*) filter (where conversion_at is not null),
                       'open_clients', count(distinct client_id) filter (where conversion_at is null)) from e),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
        'interaction_code', r.interaction_code, 'client_code', r.client_code, 'client_name', r.client_name, 'phone', ph.phone,
        'occurred_at', r.occurred_at, 'visit_day', r.visit_day, 'branch', r.branch_label, 'crm', r.crm_label, 'salesperson', r.sales_label,
        'status', r.status_raw, 'reasons', rs.reasons,
        'lifecycle', case when r.conversion_at is null then 'open' else 'converted' end,
        'conversion_day', r.conversion_day, 'conversion_code', r.conversion_code, 'days_to_convert', r.days_to_convert,
        'age_days', case when r.conversion_at is null then greatest(0, customer.india_today() - r.visit_day) end) order by r.occurred_at desc, r.interaction_code), '[]')
      from (select * from s order by occurred_at desc, interaction_code offset v_offset limit v_limit) r
      left join lateral (select p.phone from customer.client_phones p where p.client_id = r.client_id order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true
      left join lateral (select string_agg(distinct fv.value, '; ') as reasons from customer.client_field_values fv
                          where fv.interaction_id = r.interaction_id and fv.field_key = 'not_bought_reasons') rs on true),
    'from', customer.crm_not_bought_from(v_tenant))
    into v_out;
  return v_out;
end $$;

-- A written store name as a branch: the legacy Bandra / Andheri / Zaveri Bazar
-- spellings first, then the general branch resolver.
create function customer.purchase_shift_branch(p_tenant uuid, p_value text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_key text := btrim(regexp_replace(upper(coalesce(p_value, '')), '[^A-Z0-9]+', ' ', 'g')); v_word text; v_id uuid; n integer;
begin
  if v_key = '' then return null; end if;
  v_key := regexp_replace(regexp_replace(v_key, '\mZAVARI\M', 'ZAVERI', 'g'), '\mBAZAAR\M', 'BAZAR', 'g');
  v_word := case when v_key like '%BANDRA%' then 'BANDRA' when v_key like '%ANDHERI%' then 'ANDHERI' when v_key like '%ZAVERI%' then 'ZAVERI' end;
  if v_word is not null then
    select count(*), (array_agg(b.id))[1] into n, v_id from public.branches b
     where b.tenant_id = p_tenant and b.is_active
       and regexp_replace(regexp_replace(upper(b.name), '\mZAVARI\M', 'ZAVERI', 'g'), '[^A-Z0-9]+', ' ', 'g') like '%' || v_word || '%';
    if n = 1 then return v_id; end if;
  end if;
  return customer.resolve_branch(p_tenant, p_value);
end $$;

create function public.crm_purchase_shifted(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_dest uuid;
  v_from date; v_to date;
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_dest := nullif(f ->> 'destination', '')::uuid;
    v_from := coalesce(nullif(f ->> 'from', '')::date, customer.india_today());
    v_to := nullif(f ->> 'to', '')::date;
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;

  with ps as materialized (
    select v.interaction_id, v.interaction_code, v.client_id, v.client_code, v.client_name, v.occurred_at, v.visit_day,
           v.branch_id as source_branch_id, v.branch_label as source_label, d.dest as dest_branch_id, db.name as dest_label, w.value as wanted,
           v.crm_label, v.sales_label
      from customer.crm_visits(v_tenant, v_view, v_from, v_to, null, null, null) v
      join lateral (select fv.value from customer.client_field_values fv
                     where fv.interaction_id = v.interaction_id and fv.field_key = 'other_store_wanted' order by fv.observed_at desc limit 1) w on true
      cross join lateral (select customer.purchase_shift_branch(v_tenant, w.value) as dest) d
      join public.branches db on db.id = d.dest
     where d.dest is distinct from v.branch_id
       and (v.branch_id is not null or customer.purchase_shift_branch(v_tenant, v.branch_label) is distinct from d.dest)
       and (v_q is null or v.client_name ilike '%' || v_q || '%' or v.client_code = upper(v_q) or v.interaction_code = upper(v_q))),
       s as (select * from ps where v_dest is null or dest_branch_id = v_dest)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'destinations', (select coalesce(jsonb_agg(jsonb_build_object('branch_id', dest_branch_id, 'name', dest_label, 'count', n) order by dest_label), '[]')
                       from (select dest_branch_id, min(dest_label) as dest_label, count(*) as n from ps group by dest_branch_id) x),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
        'interaction_id', r.interaction_id, 'interaction_code', r.interaction_code, 'client_code', r.client_code, 'client_name', r.client_name,
        'phone', ph.phone, 'occurred_at', r.occurred_at, 'visit_day', r.visit_day,
        'source_branch', r.source_label, 'destination_branch_id', r.dest_branch_id, 'destination_branch', r.dest_label, 'wanted', r.wanted,
        'crm', r.crm_label, 'salesperson', r.sales_label, 'requirement', req.value,
        'visited_code', seen.interaction_code, 'visited_at', seen.occurred_at,
        'queue_id', q.id, 'queue_status', q.status) order by r.occurred_at desc, r.interaction_code), '[]')
      from (select * from s order by occurred_at desc, interaction_code offset v_offset limit v_limit) r
      left join lateral (select p.phone from customer.client_phones p where p.client_id = r.client_id order by (p.kind = 'primary') desc, p.last_seen_at desc nulls last limit 1) ph on true
      left join lateral (select fv.value from customer.client_field_values fv where fv.interaction_id = r.interaction_id and fv.field_key = 'product_requirement' order by fv.observed_at desc limit 1) req on true
      -- Attended: a later walk-in of the same client at the destination store (real activity, never a status someone sets).
      left join lateral (select i.interaction_code, i.occurred_at from customer.interactions i
                          where i.client_id = r.client_id and i.channel = 'walk_in' and i.archived_at is null
                            and i.branch_id = r.dest_branch_id and i.occurred_at > r.occurred_at order by i.occurred_at limit 1) seen on true
      left join lateral (select w.id, w.status from customer.walkin_queue w where w.origin_interaction_id = r.interaction_id and w.status <> 'cancelled'
                          order by w.registered_at desc limit 1) q on true),
    'from', v_from, 'to', v_to)
    into v_out;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------
-- 6. CRM employees, availability and round robin
-- ---------------------------------------------------------------------------
create function customer.crm_user_eligible(p_user_id uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_profiles u join public.branches b on b.id = u.branch_id and b.tenant_id = u.tenant_id and b.is_active
     where u.id = p_user_id and u.tenant_id = p_tenant and u.removed_at is null
       and u.working_status = 'active' and u.account_status = 'active' and u.is_login_enabled);
$$;

-- The branch's CRM pool: the people saved for it, else every active CRM employee of the branch.
create function customer.crm_branch_pool_users(p_branch_id uuid) returns table (user_id uuid, name text, configured boolean)
language sql stable security definer set search_path = '' as $$
  with b as (select id, tenant_id from public.branches where id = p_branch_id),
       saved as (select p.user_id from customer.crm_branch_pool p join b on b.id = p.branch_id)
  select u.id, u.employee_name, true from saved s join public.user_profiles u on u.id = s.user_id
   where customer.crm_user_eligible(u.id, u.tenant_id)
  union all
  select u.id, u.employee_name, false from public.user_profiles u join b on b.tenant_id = u.tenant_id and u.branch_id = b.id
   left join public.departments d on d.id = u.department_id
   where not exists (select 1 from saved)
     and (u.user_role = 'crm' or d.name ilike '%crm%')
     and customer.crm_user_eligible(u.id, u.tenant_id);
$$;

-- Today's CRM on duty for a branch: today's saved choice (still eligible), else the pool.
create function customer.crm_on_duty(p_branch_id uuid, p_day date) returns table (user_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  with pool as (select * from customer.crm_branch_pool_users(p_branch_id)),
       today as (select unnest(a.user_ids) as user_id from customer.crm_daily_availability a where a.branch_id = p_branch_id and a.business_day = p_day),
       chosen as (select p.user_id, p.name from pool p join today t on t.user_id = p.user_id)
  select user_id, name from chosen
  union all
  select user_id, name from pool where not exists (select 1 from chosen);
$$;

-- The next CRM in turn for a branch, or null when nobody is available. Locks the branch's turn.
create function customer.crm_next_assignee(p_tenant uuid, p_branch_id uuid, p_day date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_last uuid; v_next uuid; v_last_key text;
begin
  insert into customer.crm_round_robin (tenant_id, branch_id) values (p_tenant, p_branch_id) on conflict (branch_id) do nothing;
  select last_user_id into v_last from customer.crm_round_robin where branch_id = p_branch_id for update;
  select lower(coalesce(u.employee_name, '')) || '|' || u.id::text into v_last_key from public.user_profiles u where u.id = v_last;
  with duty as (select d.user_id, lower(coalesce(d.name, '')) || '|' || d.user_id::text as k from customer.crm_on_duty(p_branch_id, p_day) d)
  select user_id into v_next from duty
   order by (v_last_key is not null and k > v_last_key) desc, k
   limit 1;
  if v_next is not null then
    update customer.crm_round_robin set last_user_id = v_next, last_assigned_at = now() where branch_id = p_branch_id;
  end if;
  return v_next;
end $$;

-- Branches a person registers walk-ins at, and branches whose queues they manage.
create function customer.crm_register_branches(p_actor uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(b.id), '{}') from public.branches b
   where b.is_active and b.id = any (public.org_scope_branch_ids(p_actor, false));
$$;
create function customer.crm_manage_branches(p_actor uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct b.id), '{}') from public.branches b
   where b.is_active and (b.id = any (public.org_scope_branch_ids(p_actor, true))
                          or b.id = (select p.branch_id from public.user_profiles p where p.id = p_actor));
$$;

create function public.crm_availability(p_branch_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid; v_tenant uuid; v_day date := customer.india_today(); v_saved customer.crm_daily_availability;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_actor, v_tenant from public.current_profile();
  if not exists (select 1 from public.branches b where b.id = p_branch_id and b.tenant_id = v_tenant) then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  select * into v_saved from customer.crm_daily_availability where branch_id = p_branch_id and business_day = v_day;
  return jsonb_build_object(
    'day', v_day,
    'can_manage', public.has_permission('crm.manage_queue') and p_branch_id = any (customer.crm_manage_branches(v_actor)),
    'pool', (select coalesce(jsonb_agg(jsonb_build_object('id', user_id, 'name', name) order by name), '[]') from customer.crm_branch_pool_users(p_branch_id)),
    'pool_configured', exists (select 1 from customer.crm_branch_pool where branch_id = p_branch_id),
    'on_duty', (select coalesce(jsonb_agg(jsonb_build_object('id', user_id, 'name', name) order by name), '[]') from customer.crm_on_duty(p_branch_id, v_day)),
    'saved_today', v_saved.branch_id is not null,
    'saved_at', v_saved.saved_at,
    'saved_by', (select employee_name from public.user_profiles where id = v_saved.saved_by),
    'candidates', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch_id', u.branch_id) order by u.employee_name), '[]')
                     from public.user_profiles u join public.branches b on b.id = u.branch_id
                    where u.tenant_id = v_tenant and customer.crm_user_eligible(u.id, v_tenant)
                      and b.franchise_group_id is not distinct from (select franchise_group_id from public.branches where id = p_branch_id)));
end $$;

create function public.crm_availability_save(p_branch_id uuid, p_user_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_tenant uuid; v_day date := customer.india_today(); v_ids uuid[];
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_queue') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_actor, v_tenant from public.current_profile();
  if not (p_branch_id = any (customer.crm_manage_branches(v_actor))) then raise exception 'You do not manage this branch' using errcode = '42501'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_user_ids, '{}')) x
   where x in (select user_id from customer.crm_branch_pool_users(p_branch_id));
  if cardinality(v_ids) <> cardinality(array(select distinct unnest(coalesce(p_user_ids, '{}')))) then
    raise exception 'Choose people from this branch''s CRM list' using errcode = '22023';
  end if;
  insert into customer.crm_daily_availability (tenant_id, branch_id, business_day, user_ids, saved_by, saved_at)
  values (v_tenant, p_branch_id, v_day, v_ids, v_actor, now())
  on conflict (branch_id, business_day) do update set user_ids = excluded.user_ids, saved_by = excluded.saved_by, saved_at = now();
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_actor, 'crm_availability_saved', 'crm', p_branch_id, jsonb_build_object('day', v_day, 'user_ids', to_jsonb(v_ids)));
  return public.crm_availability(p_branch_id);
end $$;

create function public.crm_branch_pool_save(p_branch_id uuid, p_user_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_tenant uuid; v_franchise uuid; v_bad integer;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_queue') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_actor, v_tenant from public.current_profile();
  if not (p_branch_id = any (customer.crm_manage_branches(v_actor))) then raise exception 'You do not manage this branch' using errcode = '42501'; end if;
  select franchise_group_id into v_franchise from public.branches where id = p_branch_id;
  select count(*) into v_bad from unnest(coalesce(p_user_ids, '{}')) x
   where not customer.crm_user_eligible(x, v_tenant)
      or (select b.franchise_group_id from public.user_profiles u join public.branches b on b.id = u.branch_id where u.id = x) is distinct from v_franchise;
  if v_bad > 0 then raise exception 'Choose active employees of this franchise' using errcode = '22023'; end if;
  delete from customer.crm_branch_pool where branch_id = p_branch_id;
  insert into customer.crm_branch_pool (tenant_id, branch_id, user_id, added_by)
  select distinct v_tenant, p_branch_id, x, v_actor from unnest(coalesce(p_user_ids, '{}')) x;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_actor, 'crm_branch_pool_saved', 'crm', p_branch_id, jsonb_build_object('user_ids', to_jsonb(coalesce(p_user_ids, '{}'))));
  return public.crm_availability(p_branch_id);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Walk-in registration and queue
-- ---------------------------------------------------------------------------
create function customer.walkin_entry_json(q customer.walkin_queue) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', q.id, 'token', q.token, 'branch_id', q.branch_id, 'branch', q.branch_name, 'business_day', q.business_day,
    'client_name', q.client_name, 'phone', q.phone, 'client_code', c.client_code, 'is_existing_client', q.is_existing_client,
    'assigned_user_id', q.assigned_user_id, 'assigned_name', q.assigned_name, 'status', q.status,
    'registered_at', q.registered_at, 'registered_by', q.registered_by_name,
    'has_draft', q.draft_answers is not null, 'draft_version', q.draft_version, 'draft_saved_at', q.draft_saved_at,
    'completed_at', q.completed_at, 'interaction_code', i.interaction_code, 'cancel_reason', q.cancel_reason,
    'origin_interaction_code', o.interaction_code)
    from (select 1) x
    left join customer.clients c on c.id = q.client_id
    left join customer.interactions i on i.id = q.interaction_id
    left join customer.interactions o on o.id = q.origin_interaction_id;
$$;

-- The same-day entries of a number and their fingerprint: any status, any branch of the franchise.
create function customer.walkin_same_day(p_tenant uuid, p_franchise uuid, p_phone text, p_day date, out entries jsonb, out fingerprint text)
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'token', q.token, 'branch', q.branch_name, 'client_name', q.client_name,
                                               'assigned_name', q.assigned_name, 'status', q.status, 'registered_at', q.registered_at)
                            order by q.registered_at), '[]'),
         md5(p_day::text || '|' || p_phone || '|' || coalesce(string_agg(q.id::text || '~' || q.status || '~' || coalesce(q.assigned_user_id::text, '-') || '~' || q.updated_at::text, '|' order by q.registered_at, q.id), ''))
    from customer.walkin_queue q
   where q.tenant_id = p_tenant and q.phone = p_phone and q.business_day = p_day
     and q.franchise_group_id is not distinct from p_franchise;
$$;

-- The customer of a number within a franchise, if any.
create function customer.client_by_phone_in(p_tenant uuid, p_franchise uuid, p_phone text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(c.merged_into_client_id, c.id) from customer.client_phones p join customer.clients c on c.id = p.client_id
   where p.tenant_id = p_tenant and p.phone = p_phone and p.franchise_group_id is not distinct from p_franchise
     and c.archived_at is null
   order by (p.kind = 'primary') desc limit 1;
$$;

create function public.crm_walkin_register(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_actor public.user_profiles;
  v_branch public.branches;
  v_name text := upper(regexp_replace(btrim(coalesce(r ->> 'client_name', '')), '\s+', ' ', 'g'));
  v_phone_raw text := btrim(coalesce(r ->> 'phone', ''));
  v_phone text;
  v_key uuid;
  v_origin uuid;
  v_confirm text := nullif(btrim(coalesce(r ->> 'confirmation_key', '')), '');
  v_day date := customer.india_today();
  v_same record;
  v_client uuid;
  v_assignee uuid;
  v_token_no integer;
  q customer.walkin_queue;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  begin
    v_key := (r ->> 'idempotency_key')::uuid;
    v_origin := nullif(r ->> 'origin_interaction_id', '')::uuid;
    select * into v_branch from public.branches where id = (r ->> 'branch_id')::uuid and tenant_id = v_actor.tenant_id and is_active;
  exception when others then raise exception 'Choose the branch' using errcode = '22023';
  end;
  if v_key is null then raise exception 'A request key is required' using errcode = '22023'; end if;

  -- A retry of a request already saved returns that entry.
  select * into q from customer.walkin_queue where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if q.id is not null then
    return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', true);
  end if;

  if v_branch.id is null then raise exception 'Choose the branch' using errcode = '22023'; end if;
  if not (v_branch.id = any (customer.crm_register_branches(v_actor.id))) then
    raise exception 'You cannot register walk-ins at this branch' using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'Enter the client''s name' using errcode = '22023'; end if;
  v_phone := customer.normalize_phone(v_phone_raw);
  if v_phone is null then raise exception 'Enter a valid mobile number' using errcode = '22023'; end if;
  if v_origin is not null and not exists (select 1 from customer.interactions i join customer.clients c on c.id = i.client_id
                                           where i.id = v_origin and i.tenant_id = v_actor.tenant_id and customer.franchise_visible(c.franchise_group_id)) then
    raise exception 'The earlier visit was not found' using errcode = 'P0002';
  end if;

  -- One number on one day is registered by one transaction at a time; nothing wider is locked.
  perform pg_advisory_xact_lock(hashtextextended('crm_walkin|' || v_actor.tenant_id || '|' || v_phone || '|' || v_day, 0));
  select * into q from customer.walkin_queue where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if q.id is not null then
    return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', true);
  end if;

  select * into v_same from customer.walkin_same_day(v_actor.tenant_id, v_branch.franchise_group_id, v_phone, v_day);
  if jsonb_array_length(v_same.entries) > 0 then
    if v_confirm is distinct from v_same.fingerprint then
      return jsonb_build_object('result', case when v_confirm is null then 'needs_confirmation' else 'confirmation_expired' end,
                                'entries', v_same.entries, 'confirmation_key', v_same.fingerprint);
    end if;
  elsif v_confirm is not null then
    return jsonb_build_object('result', 'confirmation_expired', 'entries', '[]'::jsonb, 'confirmation_key', null);
  end if;

  v_client := customer.client_by_phone_in(v_actor.tenant_id, v_branch.franchise_group_id, v_phone);
  v_assignee := customer.crm_next_assignee(v_actor.tenant_id, v_branch.id, v_day);

  perform pg_advisory_xact_lock(hashtextextended('crm_token|' || v_branch.id || '|' || v_day, 0));
  select coalesce(max(token_no), 0) + 1 into v_token_no from customer.walkin_queue where branch_id = v_branch.id and business_day = v_day;

  insert into customer.walkin_queue (tenant_id, franchise_group_id, branch_id, branch_name, business_day, token_no, token,
    client_name, phone, phone_as_entered, client_id, is_existing_client, assigned_user_id, assigned_name, idempotency_key,
    origin_interaction_id, registered_by, registered_by_name)
  values (v_actor.tenant_id, v_branch.franchise_group_id, v_branch.id, v_branch.name, v_day, v_token_no,
    coalesce(nullif(upper(v_branch.code), ''), upper(left(regexp_replace(v_branch.name, '[^A-Za-z]', '', 'g'), 3))) || '-' || lpad(v_token_no::text, 3, '0'),
    v_name, v_phone, v_phone_raw, v_client, v_client is not null, v_assignee,
    (select employee_name from public.user_profiles where id = v_assignee), v_key, v_origin, v_actor.id, v_actor.employee_name)
  returning * into q;

  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, to_user_id, to_name, actor_user_id, note)
  values (q.tenant_id, q.id, 'registered', q.assigned_user_id, q.assigned_name, v_actor.id,
          case when jsonb_array_length(v_same.entries) > 0 then 'Separate same-day visit confirmed' end);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_registered', 'crm', q.id,
          jsonb_build_object('branch_id', q.branch_id, 'token', q.token, 'assigned_user_id', q.assigned_user_id,
                             'client_id', q.client_id, 'same_day_confirmed', jsonb_array_length(v_same.entries) > 0));
  return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', false);
end $$;

-- Who may see and work on an entry: its CRM, its registrant, a CRM of its branch
-- while it is unassigned, and queue managers of its branch.
create function customer.walkin_can_work(q customer.walkin_queue, p_actor public.user_profiles) returns boolean
language sql stable security definer set search_path = '' as $$
  select q.tenant_id = p_actor.tenant_id and (
       q.assigned_user_id = p_actor.id or q.registered_by = p_actor.id
    or (q.assigned_user_id is null and q.branch_id = p_actor.branch_id)
    or (public.has_permission('crm.manage_queue') and q.branch_id = any (customer.crm_manage_branches(p_actor.id))));
$$;

create function public.crm_walkin_queue(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_actor public.user_profiles;
  v_scope text := coalesce(nullif(f ->> 'scope', ''), 'mine');
  v_status text := coalesce(nullif(f ->> 'status', ''), 'pending');
  v_branch uuid;
  v_day date;
  v_manage uuid[];
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  if v_scope not in ('mine', 'all') or v_status not in ('pending', 'completed', 'cancelled', 'all') then
    raise exception 'Unknown filter' using errcode = '22023';
  end if;
  begin
    v_branch := nullif(f ->> 'branch_id', '')::uuid;
    v_day := coalesce(nullif(f ->> 'day', '')::date, customer.india_today());
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;
  v_manage := case when public.has_permission('crm.manage_queue') then customer.crm_manage_branches(v_actor.id) else '{}' end;

  with e as materialized (
    select q.* from customer.walkin_queue q
     where q.tenant_id = v_actor.tenant_id and q.business_day = v_day
       and (v_branch is null or q.branch_id = v_branch)
       and (q.assigned_user_id = v_actor.id or q.registered_by = v_actor.id
            or (q.assigned_user_id is null and q.branch_id = v_actor.branch_id)
            or (v_scope = 'all' and q.branch_id = any (v_manage)))),
       s as (select * from e where v_status = 'all' or status = v_status)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'counts', (select jsonb_build_object('pending', count(*) filter (where status = 'pending'), 'completed', count(*) filter (where status = 'completed'),
                      'cancelled', count(*) filter (where status = 'cancelled'), 'unassigned', count(*) filter (where status = 'pending' and assigned_user_id is null)) from e),
    'rows', (select coalesce(jsonb_agg(customer.walkin_entry_json(x::customer.walkin_queue) order by x.registered_at, x.token_no), '[]')
               from (select * from s order by registered_at, token_no offset v_offset limit v_limit) x),
    'day', v_day, 'can_manage', cardinality(v_manage) > 0, 'manage_branches', to_jsonb(v_manage))
    into v_out;
  return v_out;
end $$;

create function public.crm_walkin_reassign(p_queue_id uuid, p_user_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor public.user_profiles; q customer.walkin_queue; v_name text;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_queue') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not (q.branch_id = any (customer.crm_manage_branches(v_actor.id))) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'Only a waiting entry can be reassigned' using errcode = '22023'; end if;
  if p_user_id is not null and not customer.crm_user_eligible(p_user_id, v_actor.tenant_id) then
    raise exception 'Choose an active employee' using errcode = '22023';
  end if;
  if p_user_id is not distinct from q.assigned_user_id then return customer.walkin_entry_json(q); end if;
  select employee_name into v_name from public.user_profiles where id = p_user_id;
  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, from_user_id, from_name, to_user_id, to_name, actor_user_id, note)
  values (q.tenant_id, q.id, 'reassigned', q.assigned_user_id, q.assigned_name, p_user_id, v_name, v_actor.id, nullif(btrim(coalesce(p_note, '')), ''));
  update customer.walkin_queue set assigned_user_id = p_user_id, assigned_name = v_name, updated_at = now() where id = q.id returning * into q;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_reassigned', 'crm', q.id, jsonb_build_object('assigned_user_id', p_user_id));
  return customer.walkin_entry_json(q);
end $$;

create function public.crm_walkin_cancel(p_queue_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor public.user_profiles; q customer.walkin_queue; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_queue') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if v_reason is null then raise exception 'Say why the entry is cancelled' using errcode = '22023'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not (q.branch_id = any (customer.crm_manage_branches(v_actor.id))) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'Only a waiting entry can be cancelled' using errcode = '22023'; end if;
  update customer.walkin_queue set status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor.id, cancel_reason = v_reason, updated_at = now()
   where id = q.id returning * into q;
  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, actor_user_id, note) values (q.tenant_id, q.id, 'cancelled', v_actor.id, v_reason);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_cancelled', 'crm', q.id, jsonb_build_object('reason', v_reason));
  return customer.walkin_entry_json(q);
end $$;

-- ---------------------------------------------------------------------------
-- 8. The walk-in form: binding, entry, draft and submission
-- ---------------------------------------------------------------------------
create function customer.published_template_of(p_tenant uuid, p_family uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select t.id from public.form_templates t where t.tenant_id = p_tenant and t.family_id = p_family and t.lifecycle = 'published' and t.archived_at is null
   order by t.version desc limit 1;
$$;

create function public.crm_form_binding() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; b customer.crm_form_bindings; v_template uuid;
begin
  perform customer.crm_assert_view();
  v_tenant := public.current_tenant_id();
  select * into b from customer.crm_form_bindings where tenant_id = v_tenant and purpose = 'walkin';
  if b.tenant_id is null then return jsonb_build_object('purpose', 'walkin', 'configured', false); end if;
  v_template := customer.published_template_of(v_tenant, b.form_family_id);
  return jsonb_build_object('purpose', 'walkin', 'configured', true, 'form_family_id', b.form_family_id, 'field_map', b.field_map,
    'published_template_id', v_template,
    'form_name', (select name from public.form_templates where id = coalesce(v_template, (select id from public.form_templates where family_id = b.form_family_id order by version desc limit 1))),
    'updated_at', b.updated_at, 'updated_by', (select employee_name from public.user_profiles where id = b.updated_by));
end $$;

create function public.crm_form_binding_save(p_form_family_id uuid, p_field_map jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_tenant uuid; v_template uuid; v_key text; v_missing text;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_forms') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_actor, v_tenant from public.current_profile();
  v_template := customer.published_template_of(v_tenant, p_form_family_id);
  if v_template is null then raise exception 'Publish the form in Forms Library first' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_field_map, 'null'::jsonb)) <> 'object' then raise exception 'Link the questions' using errcode = '22023'; end if;
  -- The answers a visit cannot be saved without.
  foreach v_key in array array['primary_name', 'primary_phone', 'visit_status'] loop
    if not (p_field_map ? v_key) then raise exception 'Link a question to %', v_key using errcode = '22023'; end if;
  end loop;
  select string_agg(k.key_text, ', ') into v_missing
    from jsonb_each(p_field_map) e
    cross join lateral (select x as key_text from jsonb_array_elements_text(case when jsonb_typeof(e.value) = 'array' then e.value else jsonb_build_array(e.value) end) x) k
   where not exists (select 1 from public.form_fields ff where ff.form_template_id = v_template and ff.field_key = k.key_text);
  if v_missing is not null then raise exception 'These questions are not in the published form: %', v_missing using errcode = '22023'; end if;
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, updated_by, updated_at)
  values (v_tenant, 'walkin', p_form_family_id, p_field_map, v_actor, now())
  on conflict (tenant_id, purpose) do update set form_family_id = excluded.form_family_id, field_map = excluded.field_map, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_actor, 'crm_form_binding_saved', 'crm', p_form_family_id, jsonb_build_object('purpose', 'walkin', 'field_map', p_field_map));
  return public.crm_form_binding();
end $$;

-- A queue entry with what its form needs.
create function public.crm_walkin_entry(p_queue_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor public.user_profiles; q customer.walkin_queue; v_stamp text; v_template uuid;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id;
  if q.id is null or not customer.walkin_can_work(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  v_template := customer.published_template_of(v_actor.tenant_id, (select form_family_id from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin'));
  select updated_at::text into v_stamp from public.form_templates where id = v_template;
  return customer.walkin_entry_json(q) || jsonb_build_object(
    'binding', public.crm_form_binding(),
    'template_stamp', v_stamp,
    'draft', case when q.draft_answers is null then null else jsonb_build_object(
        'answers', q.draft_answers, 'template_id', q.draft_template_id, 'template_stamp', q.draft_template_stamp,
        'version', q.draft_version, 'saved_at', q.draft_saved_at,
        'saved_by', (select employee_name from public.user_profiles where id = q.draft_saved_by)) end,
    'history', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_name, 'to', e.to_name, 'at', e.at, 'note', e.note,
                         'by', (select employee_name from public.user_profiles where id = e.actor_user_id)) order by e.at), '[]')
                  from customer.walkin_queue_events e where e.queue_id = q.id),
    'can_manage', public.has_permission('crm.manage_queue') and q.branch_id = any (customer.crm_manage_branches(v_actor.id)));
end $$;

create function public.crm_walkin_save_draft(p_queue_id uuid, p_template_id uuid, p_answers jsonb, p_expected_version integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor public.user_profiles; q customer.walkin_queue;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_answers, 'null'::jsonb)) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  if pg_column_size(p_answers) > 512 * 1024 then raise exception 'The draft is too large' using errcode = '22023'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not customer.walkin_can_work(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'This visit is already %', q.status using errcode = '22023'; end if;
  if q.draft_version <> coalesce(p_expected_version, -1) then
    return jsonb_build_object('result', 'conflict', 'version', q.draft_version, 'saved_at', q.draft_saved_at,
                              'saved_by', (select employee_name from public.user_profiles where id = q.draft_saved_by));
  end if;
  update customer.walkin_queue
     set draft_answers = p_answers, draft_template_id = p_template_id,
         draft_template_stamp = (select updated_at::text from public.form_templates where id = p_template_id and tenant_id = v_actor.tenant_id),
         draft_version = draft_version + 1, draft_saved_at = now(), draft_saved_by = v_actor.id, updated_at = now()
   where id = q.id returning * into q;
  return jsonb_build_object('result', 'saved', 'version', q.draft_version, 'saved_at', q.draft_saved_at);
end $$;

-- One answer as text: a choice's label, a branch's or person's name, a list joined.
create function customer.form_answer_text(p_template_id uuid, p_field_key text, p_answer jsonb) returns text
language plpgsql stable security definer set search_path = '' as $$
declare ff public.form_fields; v_tenant uuid; v_out text; v_item text; v_parts text[] := '{}'::text[];
begin
  if p_answer is null or jsonb_typeof(p_answer) in ('null', 'object') then return null; end if;
  select tenant_id into v_tenant from public.form_templates where id = p_template_id;
  select * into ff from public.form_fields where form_template_id = p_template_id and field_key = p_field_key;
  for v_item in select case when jsonb_typeof(p_answer) = 'array' then x else p_answer #>> '{}' end
                  from (select jsonb_array_elements_text(case when jsonb_typeof(p_answer) = 'array' then p_answer else '[null]'::jsonb end) x) s loop
    v_item := nullif(btrim(coalesce(v_item, '')), '');
    continue when v_item is null;
    v_out := null;
    if ff.field_type = 'branch_dropdown' and v_item ~ '^[0-9a-f-]{36}$' then
      select name into v_out from public.branches where id = v_item::uuid and tenant_id = v_tenant;
    elsif ff.field_type = 'user_dropdown' and v_item ~ '^[0-9a-f-]{36}$' then
      select employee_name into v_out from public.user_profiles where id = v_item::uuid and tenant_id = v_tenant;
    elsif ff.field_type = 'department_dropdown' and v_item ~ '^[0-9a-f-]{36}$' then
      select name into v_out from public.departments where id = v_item::uuid and tenant_id = v_tenant;
    elsif ff.option_source = 'dropdown_master' and ff.dropdown_master_type is not null then
      select label into v_out from public.dropdown_masters m
       where m.tenant_id = v_tenant
         and m.master_type = ff.dropdown_master_type and (m.value = v_item or m.id::text = v_item) limit 1;
    end if;
    if v_out is null and jsonb_typeof(ff.options) = 'array' then
      select coalesce(o ->> 'label', o #>> '{}') into v_out from jsonb_array_elements(ff.options) o
       where (jsonb_typeof(o) = 'object' and o ->> 'value' = v_item) or (jsonb_typeof(o) = 'string' and o #>> '{}' = v_item) limit 1;
    end if;
    v_parts := v_parts || coalesce(v_out, v_item);
  end loop;
  return nullif(array_to_string(v_parts, ', '), '');
end $$;

-- The answer for a CRM target: the first linked question answered (crmLinkedAnswer).
create function customer.walkin_target(p_template_id uuid, p_map jsonb, p_answers jsonb, p_target text) returns text
language sql stable security definer set search_path = '' as $$
  select customer.form_answer_text(p_template_id, k, p_answers -> k)
    from jsonb_array_elements_text(case jsonb_typeof(p_map -> p_target) when 'array' then p_map -> p_target when 'string' then jsonb_build_array(p_map -> p_target) else '[]'::jsonb end)
         with ordinality as e(k, n)
   where customer.form_answer_text(p_template_id, k, p_answers -> k) is not null
   order by n limit 1;
$$;

-- The question key behind a target that was answered (for raw values such as a person's id).
create function customer.walkin_target_raw(p_map jsonb, p_answers jsonb, p_target text) returns jsonb
language sql stable set search_path = '' as $$
  select p_answers -> k
    from jsonb_array_elements_text(case jsonb_typeof(p_map -> p_target) when 'array' then p_map -> p_target when 'string' then jsonb_build_array(p_map -> p_target) else '[]'::jsonb end)
         with ordinality as e(k, n)
   where p_answers ? k and jsonb_typeof(p_answers -> k) not in ('null') and coalesce(p_answers ->> k, '') <> ''
   order by n limit 1;
$$;

create function public.crm_walkin_submit(p_queue_id uuid, p_template_id uuid, p_answers jsonb, p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor public.user_profiles;
  q customer.walkin_queue;
  b customer.crm_form_bindings;
  v_map jsonb;
  v_submission uuid;
  v_phone text; v_name text; v_billing text;
  v_status text; v_classes text[];
  v_at timestamptz := now();
  v_client uuid; v_interaction uuid;
  v_staff uuid; v_staff_name text; v_raw jsonb;
  v_crm uuid; v_crm_name text;
  v_value text; v_due timestamptz;
  m record; v_item text;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_answers, 'null'::jsonb)) <> 'object' then raise exception 'The form has no answers' using errcode = '22023'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not customer.walkin_can_work(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;

  -- A retry after the visit was saved returns it.
  if q.status = 'completed' then
    return jsonb_build_object('result', 'completed', 'repeated_request', true, 'entry', customer.walkin_entry_json(q),
      'client_code', (select client_code from customer.clients where id = q.client_id), 'form_submission_id', q.form_submission_id);
  end if;
  if q.status <> 'pending' then raise exception 'This entry was cancelled' using errcode = '22023'; end if;

  select * into b from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin';
  if b.tenant_id is null then raise exception 'The walk-in form is not set up yet' using errcode = '22023'; end if;
  if p_template_id is distinct from customer.published_template_of(v_actor.tenant_id, b.form_family_id) then
    raise exception 'The walk-in form changed. Reopen the visit to use the current form; your answers are kept.' using errcode = '40001';
  end if;
  v_map := b.field_map;

  -- The form's own checks and its submission record (Forms Library).
  v_submission := public.submit_form_with_audit(p_template_id, p_answers, null, null);

  v_name := coalesce(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_name'), q.client_name);
  v_phone := coalesce(customer.normalize_phone(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_phone')), q.phone);
  v_billing := customer.walkin_target(p_template_id, v_map, p_answers, 'billing_phone');
  v_status := customer.walkin_target(p_template_id, v_map, p_answers, 'visit_status');
  if v_status is null then raise exception 'Answer "Client bought any product?"' using errcode = '22023'; end if;
  v_classes := customer.visit_status_classes(v_status);
  v_value := customer.walkin_target(p_template_id, v_map, p_answers, 'event_date');
  begin
    -- A date and time without a zone is India time.
    v_at := case when v_value is null then now()
                 when v_value ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' then v_value::timestamptz
                 else v_value::timestamp at time zone 'Asia/Kolkata' end;
  exception when others then v_at := now();
  end;
  if v_at > now() + interval '1 hour' then v_at := now(); end if;

  -- The customer: by number within the branch's franchise (one number is one client).
  perform set_config('customer.current_franchise', coalesce(q.franchise_group_id::text, ''), true);
  v_client := customer.find_or_create_client(v_actor.tenant_id, v_phone, v_name, 'crm_walkin', v_at, '{}'::text[], v_billing, v_actor.id, null);
  perform set_config('customer.current_franchise', '', true);
  select coalesce(merged_into_client_id, id) into v_client from customer.clients where id = v_client;

  -- People: an answered user question is a person; a typed name is matched as the importers do.
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'salesperson');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = v_actor.tenant_id) then
    v_staff := (v_raw #>> '{}')::uuid;
  end if;
  v_staff_name := customer.walkin_target(p_template_id, v_map, p_answers, 'salesperson');
  if v_staff is null and v_staff_name is not null then v_staff := customer.resolve_staff(v_actor.tenant_id, v_staff_name); end if;
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'crm_name');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = v_actor.tenant_id) then
    v_crm := (v_raw #>> '{}')::uuid;
  end if;
  v_crm := coalesce(v_crm, q.assigned_user_id, v_actor.id);
  select employee_name into v_crm_name from public.user_profiles where id = v_crm;

  v_interaction := customer.record_interaction(v_client, jsonb_strip_nulls(jsonb_build_object(
    'occurred_at', v_at, 'channel', 'walk_in', 'direction', 'in_person',
    'purpose', case when 'bought' = any (v_classes) then 'purchase' else 'visit' end,
    'source', 'crm_walkin', 'external_ref', q.id::text,
    'outcome', v_status, 'result', case when 'bought' = any (v_classes) then 'positive' else 'neutral' end, 'successful', true,
    'staff_user_id', v_staff, 'staff_name', coalesce(v_staff_name, (select employee_name from public.user_profiles where id = v_staff)),
    'branch_id', q.branch_id, 'store_name', q.branch_name, 'process_name', 'Walk-in form',
    'parent_interaction_id', q.origin_interaction_id,
    'notes', customer.walkin_target(p_template_id, v_map, p_answers, 'remark'))));
  update customer.interactions set recorded_by_user_id = v_crm, recorded_by_name = v_crm_name where id = v_interaction;

  -- Answers kept on the customer (a blank never erases a value; newer facts win by source and time).
  for m in select * from (values
      ('gender', 'gender', null), ('country', 'country', null), ('state', 'state', null), ('city', 'city', 'city_other'),
      ('pincode', 'pincode', null), ('address', 'address', null), ('community', 'community', 'community_other'),
      ('occupation', 'occupation', 'occupation_other'), ('marketing_message_sent', 'marketing_message', null),
      ('communication_preference', 'communication_preference', null), ('beverage', 'beverage', 'beverage_other'),
      ('sugar', 'sugar', 'sugar_other'), ('snack', 'snack', 'snack_other'), ('gift', 'gift_given', 'gift_other'),
      ('source_of_lead', 'lead_source', 'source_of_lead_other'), ('bridal_or_non_bridal', 'bridal', null),
      ('wedding_month', 'wedding_month', null), ('wedding_year', 'wedding_year', null),
      ('client_potential_category', 'potential', null), ('high_potential_reason', 'potential_reason', null),
      ('product_requirement', 'product_requirement', null), ('other_store_client_wants_to_visit', 'other_store_wanted', null),
      ('categories_client_wants_more', 'categories_wanted', null), ('repair_or_order_approach', 'repair_order_approach', null),
      ('new_things_choice', 'new_things_choice', null),
      ('engagement_instagram', 'instagram_follow', null), ('engagement_instagram_reason', 'instagram_follow_no_reason', null),
      ('engagement_google_review', 'google_review', null), ('engagement_google_review_reason', 'google_review_no_reason', null),
      ('engagement_testimonial', 'testimonial', null), ('engagement_testimonial_reason', 'testimonial_no_reason', null),
      ('engagement_feedback_form', 'feedback_form', null), ('engagement_feedback_form_reason', 'feedback_form_no_reason', null),
      ('engagement_thank_you_note', 'thank_you_note', null), ('engagement_thank_you_note_reason', 'thank_you_note_no_reason', null),
      ('engagement_referrals', 'referrals_asked', null), ('engagement_referrals_reason', 'referrals_no_reason', null),
      ('not_bought_reasons', 'not_bought_reasons', 'not_bought_other')) as t(target, field_key, other_target)
  loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    if m.other_target is not null then
      v_value := nullif(concat_ws('; ', v_value, customer.walkin_target(p_template_id, v_map, p_answers, m.other_target)), '');
    end if;
    if v_value is not null then
      perform customer.set_source_field(v_client, m.field_key, v_value, 'crm_walkin', v_at, null, v_interaction);
    end if;
  end loop;
  foreach v_item in array array['dob', 'anniversary'] loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, v_item);
    if v_value is not null then
      begin
        perform customer.set_source_field(v_client, v_item, v_value, 'crm_walkin', v_at, null, v_interaction);
      exception when others then
        perform customer.set_source_field(v_client, v_item || '_as_written', v_value, 'crm_walkin', v_at, null, v_interaction);
      end;
    end if;
  end loop;

  -- Product categories seen, bought and ordered.
  for m in select * from (values ('seen_categories', 'seen'), ('bought_categories', 'bought'), ('order_categories', 'ordered'),
                                 ('new_things_categories', 'ordered')) as t(target, interest) loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    continue when v_value is null;
    for v_item in select distinct btrim(x) from regexp_split_to_table(v_value, '\s*,\s*') x where btrim(x) <> '' loop
      perform customer.add_interaction_product(v_interaction, null, v_item, m.interest);
    end loop;
  end loop;

  -- The next visit the customer gave.
  begin
    v_due := (nullif(customer.walkin_target(p_template_id, v_map, p_answers, 'next_visit_date'), '')::date + time '11:00') at time zone 'Asia/Kolkata';
  exception when others then v_due := null;
  end;
  if v_due is not null and v_due > now() - interval '1 day' then
    perform customer.create_appointment(v_client, 'store', v_due, v_interaction, q.branch_id);
  end if;

  perform customer.refresh_client_stats(v_client);
  perform customer.close_follow_ups(v_client, v_interaction);

  update customer.walkin_queue
     set status = 'completed', completed_at = now(), completed_by = v_actor.id, interaction_id = v_interaction,
         form_submission_id = v_submission, client_id = v_client, updated_at = now()
   where id = q.id returning * into q;
  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, actor_user_id) values (q.tenant_id, q.id, 'completed', v_actor.id);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_submitted', 'crm', q.id,
          jsonb_build_object('interaction_id', v_interaction, 'client_id', v_client, 'form_submission_id', v_submission,
                             'idempotency_key', p_idempotency_key, 'classes', to_jsonb(v_classes)));

  return jsonb_build_object('result', 'completed', 'repeated_request', false, 'entry', customer.walkin_entry_json(q),
    'client_code', (select client_code from customer.clients where id = v_client),
    'interaction_code', (select interaction_code from customer.interactions where id = v_interaction),
    'form_submission_id', v_submission);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Referrals
-- ---------------------------------------------------------------------------
create function public.crm_add_referrals(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_actor public.user_profiles;
  v_branch public.branches;
  v_giver uuid; v_giver_name text;
  v_franchise uuid;
  v_crm uuid; v_sales uuid;
  v_row jsonb; v_name text; v_phone text; v_client uuid; v_id uuid;
  v_added integer := 0; v_skipped integer := 0; v_results jsonb := '[]'::jsonb;
  v_seen text[] := '{}'::text[]; v_dedupe text;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.referrals') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  if jsonb_typeof(r -> 'rows') <> 'array' or jsonb_array_length(r -> 'rows') not between 1 and 20 then
    raise exception 'Add between 1 and 20 referrals' using errcode = '22023';
  end if;
  begin
    select * into v_branch from public.branches where id = (r ->> 'branch_id')::uuid and tenant_id = v_actor.tenant_id and is_active;
    v_crm := nullif(r ->> 'crm_user_id', '')::uuid;
    v_sales := nullif(r ->> 'salesperson_user_id', '')::uuid;
  exception when others then raise exception 'Choose the branch and people' using errcode = '22023';
  end;
  if v_branch.id is null then raise exception 'Choose the branch' using errcode = '22023'; end if;
  if v_crm is not null and not customer.crm_user_eligible(v_crm, v_actor.tenant_id) then raise exception 'Choose an active CRM employee' using errcode = '22023'; end if;
  if v_sales is not null and not customer.crm_user_eligible(v_sales, v_actor.tenant_id) then raise exception 'Choose an active salesperson' using errcode = '22023'; end if;

  -- The giver: a customer chosen from the database, or found by number.
  if nullif(r ->> 'giver_client_code', '') is not null then
    select id, primary_name, franchise_group_id into v_giver, v_giver_name, v_franchise from customer.clients
     where tenant_id = v_actor.tenant_id and client_code = upper(btrim(r ->> 'giver_client_code')) and archived_at is null
       and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
    if v_giver is null then raise exception 'The referral giver was not found' using errcode = 'P0002'; end if;
  else
    v_franchise := v_branch.franchise_group_id;
    v_phone := customer.normalize_phone(r ->> 'giver_phone');
    v_giver_name := nullif(upper(regexp_replace(btrim(coalesce(r ->> 'giver_name', '')), '\s+', ' ', 'g')), '');
    if v_phone is null or v_giver_name is null then raise exception 'Choose the referral giver or enter their name and number' using errcode = '22023'; end if;
    v_giver := customer.client_by_phone_in(v_actor.tenant_id, v_franchise, v_phone);
    if v_giver is null then
      perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
      v_giver := customer.find_or_create_client(v_actor.tenant_id, v_phone, v_giver_name, 'crm_referral', now(), '{}'::text[], null, v_actor.id, null);
      perform set_config('customer.current_franchise', '', true);
    end if;
  end if;

  -- One giver's referrals are added by one request at a time.
  perform pg_advisory_xact_lock(hashtextextended('crm_referral|' || v_giver, 0));

  for v_row in select * from jsonb_array_elements(r -> 'rows') loop
    v_name := nullif(upper(regexp_replace(btrim(coalesce(v_row ->> 'name', '')), '\s+', ' ', 'g')), '');
    v_phone := customer.normalize_phone(v_row ->> 'phone');
    if v_name is null or v_phone is null then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_object('name', v_row ->> 'name', 'phone', v_row ->> 'phone', 'result', 'invalid');
      continue;
    end if;
    v_dedupe := v_phone || '|' || coalesce(customer.name_key(v_name), v_name);
    if v_dedupe = any (v_seen) then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_object('name', v_name, 'phone', v_phone, 'result', 'duplicate');
      continue;
    end if;
    v_seen := v_seen || v_dedupe;
    -- A known number keeps its customer and its name; a new number becomes a customer (a lead, not a buyer).
    v_client := customer.client_by_phone_in(v_actor.tenant_id, v_franchise, v_phone);
    if v_client is null then
      perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
      v_client := customer.find_or_create_client(v_actor.tenant_id, v_phone, v_name, 'crm_referral', now(), '{}'::text[], null, v_actor.id, null);
      perform set_config('customer.current_franchise', '', true);
    end if;
    if v_client = v_giver then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_object('name', v_name, 'phone', v_phone, 'result', 'same_as_giver');
      continue;
    end if;
    insert into customer.referrals (tenant_id, franchise_group_id, giver_client_id, giver_name_captured, referral_client_id,
      referral_name_captured, referral_name_key, referral_phone, branch_id, crm_user_id, crm_name, salesperson_user_id, salesperson_name, created_by)
    values (v_actor.tenant_id, v_franchise, v_giver, coalesce(nullif(r ->> 'giver_name', ''), v_giver_name), v_client,
      v_name, coalesce(customer.name_key(v_name), v_name), v_phone, v_branch.id,
      v_crm, (select employee_name from public.user_profiles where id = v_crm), v_sales, (select employee_name from public.user_profiles where id = v_sales), v_actor.id)
    on conflict (tenant_id, giver_client_id, referral_phone, referral_name_key) do nothing
    returning id into v_id;
    if v_id is null then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_object('name', v_name, 'phone', v_phone, 'result', 'duplicate');
      continue;
    end if;
    perform customer.set_referrer(v_client, v_giver);
    v_added := v_added + 1;
    v_results := v_results || jsonb_build_object('name', v_name, 'phone', v_phone, 'result', 'added',
                                                 'client_code', (select client_code from customer.clients where id = v_client));
  end loop;

  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_actor.tenant_id, v_actor.id, 'crm_referrals_added', 'crm', v_giver,
          jsonb_build_object('added', v_added, 'skipped', v_skipped, 'branch_id', v_branch.id));
  return jsonb_build_object('added', v_added, 'skipped', v_skipped, 'rows', v_results,
                            'giver_code', (select client_code from customer.clients where id = v_giver));
end $$;

create function public.crm_referrals(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint; v_rows jsonb;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.referrals') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with rows as (
    select x.*, g.client_code as giver_code, g.primary_name as giver_name, c.client_code as referral_code, c.primary_name as referral_current_name,
           c.first_purchase_at, b.name as branch_name
      from customer.referrals x
      join customer.clients g on g.id = x.giver_client_id
      join customer.clients c on c.id = x.referral_client_id
      left join public.branches b on b.id = x.branch_id
     where x.tenant_id = v_tenant and (v_view is null or x.franchise_group_id = any (v_view))
       and (v_q is null or x.referral_name_captured ilike '%' || v_q || '%' or g.primary_name ilike '%' || v_q || '%'
            or c.client_code = upper(v_q) or g.client_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and x.referral_phone like '%' || v_digits || '%')))
  select (select count(*) from rows),
         (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'created_at', created_at, 'giver_code', giver_code, 'giver_name', coalesce(giver_name_captured, giver_name),
                   'referral_code', referral_code, 'referral_name', referral_name_captured, 'phone', referral_phone, 'branch', branch_name,
                   'crm', crm_name, 'salesperson', salesperson_name, 'bought', first_purchase_at is not null and first_purchase_at > created_at) order by created_at desc), '[]')
            from (select * from rows order by created_at desc offset v_offset limit v_limit) p)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 10. Offer gift data
-- ---------------------------------------------------------------------------
create function customer.crm_assert_gifts() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.gift_entries') then raise exception 'Section access denied' using errcode = '42501'; end if;
end $$;

create function public.crm_gift_lookup(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_phone text := customer.normalize_phone(p_phone); c customer.clients;
begin
  perform customer.crm_assert_gifts();
  if v_phone is null then return null; end if;
  v_tenant := public.current_tenant_id();
  select k.* into c from customer.client_phones p join customer.clients k on k.id = p.client_id
   where p.tenant_id = v_tenant and p.phone = v_phone and k.archived_at is null and k.merged_into_client_id is null
     and customer.franchise_visible(k.franchise_group_id)
   order by (k.franchise_group_id = any (coalesce(customer.franchises_in_view('home'), '{}'))) desc, k.last_contacted_at desc nulls last
   limit 1;
  if c.id is null then return jsonb_build_object('found', false, 'phone', v_phone); end if;
  return jsonb_build_object('found', true, 'phone', v_phone, 'client_code', c.client_code, 'name', c.primary_name,
    'gift_entries', (select count(*) from customer.gift_entries g where g.client_id = c.id));
end $$;

create function public.crm_gift_save(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_actor public.user_profiles;
  v_branch public.branches;
  v_sales public.user_profiles;
  v_key uuid; v_amount numeric; v_phone text; v_name text;
  v_certs text[]; v_keys text[]; v_dup text;
  v_client uuid;
  g customer.gift_entries;
begin
  perform customer.crm_assert_gifts();
  select * into v_actor from public.current_profile();
  begin
    v_key := (r ->> 'idempotency_key')::uuid;
    select * into v_branch from public.branches where id = (r ->> 'branch_id')::uuid and tenant_id = v_actor.tenant_id and is_active;
    select * into v_sales from public.user_profiles where id = (r ->> 'salesperson_user_id')::uuid and tenant_id = v_actor.tenant_id;
    v_amount := (r ->> 'amount')::numeric;
  exception when others then raise exception 'Check the branch, salesperson and amount' using errcode = '22023';
  end;
  if v_key is null then raise exception 'A request key is required' using errcode = '22023'; end if;
  select * into g from customer.gift_entries where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if g.id is not null then return jsonb_build_object('result', 'saved', 'entry_code', g.entry_code, 'repeated_request', true); end if;

  v_name := nullif(upper(regexp_replace(btrim(coalesce(r ->> 'client_name', '')), '\s+', ' ', 'g')), '');
  v_phone := customer.normalize_phone(r ->> 'phone');
  if v_name is null then raise exception 'Enter the client''s name' using errcode = '22023'; end if;
  if v_phone is null then raise exception 'Enter a valid phone number' using errcode = '22023'; end if;
  if v_sales.id is null then raise exception 'Choose the salesperson' using errcode = '22023'; end if;
  if v_branch.id is null then raise exception 'Choose the branch' using errcode = '22023'; end if;
  if v_amount is null or v_amount < 0 or v_amount >= 1e12 then raise exception 'The amount must be zero or more' using errcode = '22023'; end if;
  if jsonb_typeof(r -> 'certificates') <> 'array' then raise exception 'Enter the certificate numbers' using errcode = '22023'; end if;
  select array_agg(btrim(x) order by n), array_agg(upper(regexp_replace(x, '\s+', '', 'g')) order by n)
    into v_certs, v_keys from jsonb_array_elements_text(r -> 'certificates') with ordinality as t(x, n);
  if coalesce(cardinality(v_keys), 0) not between 1 and 100 then raise exception 'Give between 1 and 100 gifts' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_keys) k where k = '') then raise exception 'Enter every certificate number' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_keys) k where length(k) > 40) then raise exception 'A certificate number is longer than 40 characters' using errcode = '22023'; end if;
  select k into v_dup from unnest(v_keys) k group by k having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'Certificate % is entered twice', v_dup using errcode = '22023'; end if;
  select c.certificate_key into v_dup from customer.gift_certificates c where c.tenant_id = v_actor.tenant_id and c.certificate_key = any (v_keys) limit 1;
  if v_dup is not null then raise exception 'Certificate % is already recorded', v_dup using errcode = '23505'; end if;

  -- The client: chosen by code, else found by number in a franchise the person reads; never created here.
  if nullif(r ->> 'client_code', '') is not null then
    select id into v_client from customer.clients where tenant_id = v_actor.tenant_id and client_code = upper(btrim(r ->> 'client_code'))
       and archived_at is null and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
    if v_client is null then raise exception 'The client was not found' using errcode = 'P0002'; end if;
  else
    v_client := customer.client_by_phone_in(v_actor.tenant_id, v_branch.franchise_group_id, v_phone);
  end if;

  insert into customer.gift_entries (tenant_id, franchise_group_id, client_id, client_name, phone, salesperson_user_id, salesperson_name,
    branch_id, branch_name, amount, gift_count, idempotency_key, entered_by, entered_by_name, resolved_at, resolved_by)
  values (v_actor.tenant_id, v_branch.franchise_group_id, v_client, v_name, v_phone, v_sales.id, v_sales.employee_name,
    v_branch.id, v_branch.name, round(v_amount, 2), cardinality(v_keys), v_key, v_actor.id, v_actor.employee_name,
    case when v_client is not null then now() end, case when v_client is not null then v_actor.id end)
  returning * into g;
  insert into customer.gift_certificates (tenant_id, entry_id, position, certificate, certificate_key)
  select v_actor.tenant_id, g.id, n, v_certs[n], v_keys[n] from generate_series(1, cardinality(v_keys)) n;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_actor.tenant_id, v_actor.id, 'crm_gift_entry_saved', 'crm', g.id,
          jsonb_build_object('entry_code', g.entry_code, 'client_id', v_client, 'amount', g.amount, 'gift_count', g.gift_count));
  return jsonb_build_object('result', 'saved', 'entry_code', g.entry_code, 'repeated_request', false, 'resolved', v_client is not null,
                            'client_code', (select client_code from customer.clients where id = v_client));
exception when unique_violation then
  -- The same request saved by a parallel retry, else a certificate another entry just took.
  select * into g from customer.gift_entries where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if g.id is not null then return jsonb_build_object('result', 'saved', 'entry_code', g.entry_code, 'repeated_request', true); end if;
  raise exception 'A certificate number is already recorded' using errcode = '23505';
end $$;

create function public.crm_gift_resolve(p_entry_code text, p_client_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor public.user_profiles; g customer.gift_entries; v_client uuid;
begin
  perform customer.crm_assert_gifts();
  select * into v_actor from public.current_profile();
  select * into g from customer.gift_entries where tenant_id = v_actor.tenant_id and entry_code = upper(btrim(p_entry_code)) for update;
  if g.id is null or not customer.franchise_visible(g.franchise_group_id) then raise exception 'Gift entry not found' using errcode = 'P0002'; end if;
  if g.client_id is not null then raise exception 'This entry is already linked to a client' using errcode = '22023'; end if;
  select id into v_client from customer.clients where tenant_id = v_actor.tenant_id and client_code = upper(btrim(p_client_code))
     and archived_at is null and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  if v_client is null then raise exception 'The client was not found' using errcode = 'P0002'; end if;
  update customer.gift_entries set client_id = v_client, resolved_at = now(), resolved_by = v_actor.id where id = g.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_actor.tenant_id, v_actor.id, 'crm_gift_entry_linked', 'crm', g.id, jsonb_build_object('client_id', v_client));
  return jsonb_build_object('entry_code', g.entry_code, 'client_code', upper(btrim(p_client_code)));
end $$;

create function public.crm_gifts(p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text; v_from date; v_to date; v_branch uuid; v_sales uuid; v_unresolved boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_gifts();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_from := nullif(f ->> 'from', '')::date; v_to := nullif(f ->> 'to', '')::date;
    v_branch := nullif(f ->> 'branch_id', '')::uuid; v_sales := nullif(f ->> 'salesperson_user_id', '')::uuid;
    v_unresolved := coalesce((f ->> 'unresolved')::boolean, false);
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with e as materialized (
    select g.* from customer.gift_entries g
     where g.tenant_id = v_tenant and (v_view is null or g.franchise_group_id = any (v_view))
       and (v_from is null or g.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
       and (v_to is null or g.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (v_branch is null or g.branch_id = v_branch) and (v_sales is null or g.salesperson_user_id = v_sales)
       and (not v_unresolved or g.client_id is null)
       and (v_q is null or g.client_name ilike '%' || v_q || '%' or g.entry_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and g.phone like '%' || v_digits || '%')
            or exists (select 1 from customer.gift_certificates c where c.entry_id = g.id and c.certificate_key = upper(regexp_replace(v_q, '\s+', '', 'g')))
            or exists (select 1 from customer.clients k where k.id = g.client_id and k.client_code = upper(v_q))))
  -- Each entry's amount counts once, however many certificates it has.
  select jsonb_build_object(
    'total', (select count(*) from e),
    'totals', (select jsonb_build_object('entries', count(*), 'certificates', coalesce(sum(gift_count), 0), 'amount', coalesce(sum(amount), 0),
                                         'unresolved', count(*) filter (where client_id is null)) from e),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('entry_code', g.entry_code, 'created_at', g.created_at, 'client_name', g.client_name, 'phone', g.phone,
               'client_code', k.client_code, 'salesperson', g.salesperson_name, 'branch', g.branch_name, 'amount', g.amount, 'gift_count', g.gift_count,
               'entered_by', g.entered_by_name,
               'certificates', (select jsonb_agg(c.certificate order by c.position) from customer.gift_certificates c where c.entry_id = g.id)) order by g.created_at desc), '[]')
      from (select * from e order by created_at desc offset v_offset limit v_limit) g
      left join customer.clients k on k.id = g.client_id))
    into v_out;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------
-- 11. The workspace's opening read and settings
-- ---------------------------------------------------------------------------
create function public.crm_workspace() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_actor public.user_profiles; v_view uuid[];
begin
  perform customer.crm_assert_view();
  select * into v_actor from public.current_profile();
  v_view := customer.franchises_in_view('all');
  return jsonb_build_object(
    'today', customer.india_today(),
    'home_branch_id', v_actor.branch_id,
    'not_bought_from', customer.crm_not_bought_from(v_actor.tenant_id),
    'register_branches', case when public.has_permission('crm.walkin') then (
        select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name), '[]') from public.branches b
         where b.id = any (customer.crm_register_branches(v_actor.id))) else '[]'::jsonb end,
    'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name), '[]') from public.branches b
                  where b.tenant_id = v_actor.tenant_id and b.is_active and (v_view is null or b.franchise_group_id = any (v_view))),
    'staff', case when public.has_permission('crm.walkin') or public.has_permission('crm.referrals') or public.has_permission('crm.gift_entries') then (
        select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch_id', u.branch_id, 'role', u.user_role,
                          'department', d.name) order by u.employee_name), '[]')
          from public.user_profiles u join public.branches b on b.id = u.branch_id left join public.departments d on d.id = u.department_id
         where u.tenant_id = v_actor.tenant_id and customer.crm_user_eligible(u.id, v_actor.tenant_id)
           and (v_view is null or b.franchise_group_id = any (v_view))) else '[]'::jsonb end,
    'walkin_form', public.crm_form_binding());
end $$;

create function public.crm_settings_save(p_not_bought_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_tenant uuid; v_old date;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.manage_forms') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if p_not_bought_from is null or p_not_bought_from > customer.india_today() then raise exception 'Choose a date up to today' using errcode = '22023'; end if;
  select id, tenant_id into v_actor, v_tenant from public.current_profile();
  v_old := customer.crm_not_bought_from(v_tenant);
  insert into customer.crm_settings (tenant_id, not_bought_from, updated_by, updated_at) values (v_tenant, p_not_bought_from, v_actor, now())
  on conflict (tenant_id) do update set not_bought_from = excluded.not_bought_from, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_tenant, v_actor, 'crm_settings_saved', 'crm', v_tenant, jsonb_build_object('not_bought_from', v_old), jsonb_build_object('not_bought_from', p_not_bought_from));
  return jsonb_build_object('not_bought_from', p_not_bought_from);
end $$;

-- ---------------------------------------------------------------------------
-- 12. Grants: the public functions to signed-in people; helpers to nobody.
-- ---------------------------------------------------------------------------
do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'customer' and p.proname in (
               'visit_status_norm', 'visit_status_classes', 'india_today', 'crm_not_bought_from', 'crm_period', 'uuid_list', 'crm_visits',
               'crm_not_bought_events', 'crm_repeat_purchases', 'crm_open_not_bought', 'age_bucket', 'crm_period_clients', 'crm_filter_view',
               'crm_assert_view', 'purchase_shift_branch', 'crm_user_eligible', 'crm_branch_pool_users', 'crm_on_duty', 'crm_next_assignee',
               'crm_register_branches', 'crm_manage_branches', 'walkin_entry_json', 'walkin_same_day', 'client_by_phone_in', 'walkin_can_work',
               'published_template_of', 'form_answer_text', 'walkin_target', 'walkin_target_raw', 'crm_assert_gifts') loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in (
               'crm_dashboard', 'crm_dashboard_drill', 'crm_not_bought', 'crm_purchase_shifted', 'crm_availability', 'crm_availability_save',
               'crm_branch_pool_save', 'crm_walkin_register', 'crm_walkin_queue', 'crm_walkin_reassign', 'crm_walkin_cancel', 'crm_form_binding',
               'crm_form_binding_save', 'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit', 'crm_add_referrals', 'crm_referrals',
               'crm_gift_lookup', 'crm_gift_save', 'crm_gift_resolve', 'crm_gifts', 'crm_workspace', 'crm_settings_save') loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end $$;

notify pgrst, 'reload schema';
