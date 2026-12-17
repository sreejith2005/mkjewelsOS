-- Marketing made simple (owner brief 2026-12-17). One way of working for people who are not technical:
--   campaign -> Online or Offline -> activity (with its agency) -> item: what was promised, until when, and the proof.
-- No approval chain and no report forms. The tables of 0573 stay the one place for campaigns, activities, quantities, files
-- and money; this adds the list of activity kinds with their ready checklists, checklist steps and results.
-- The functions of 0574-0575 remain for the earlier screens; the app now calls marketing_simple_*.

-- 1. Tables --------------------------------------------------------------------------------------------------------------
-- What kinds of work there are: "Pole banners" is offline, its items are locations, each with a number of banners.
create table marketing.kinds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  side text not null check (side in ('online', 'offline')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  item_word text not null default 'Work' check (char_length(btrim(item_word)) between 1 and 40),
  per_store boolean not null default false, asks_place boolean not null default false, asks_visitors boolean not null default false,
  -- outputs: ["Reels", ...]. first_items: [{"name","from","days"}]. steps: [{"title","from","days"}]; from is start, key or end.
  outputs jsonb not null default '[]' check (jsonb_typeof(outputs) = 'array'),
  first_items jsonb not null default '[]' check (jsonb_typeof(first_items) = 'array'),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  due_from text not null default 'end' check (due_from in ('start', 'key', 'end')), due_days integer not null default 0 check (due_days between -365 and 365),
  workstream_id uuid, sort_order integer not null default 100, is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, workstream_id) references marketing.workstreams (tenant_id, id)
);
create unique index kinds_name_idx on marketing.kinds (tenant_id, side, lower(btrim(name))) where archived_at is null;

alter table marketing.campaigns add column key_date date;
alter table marketing.activities add column kind_id uuid, add column side text check (side in ('online', 'offline')), add column place text check (char_length(place) <= 300),
  add column link text check (link is null or link ~ '^https?://[^\s]+$'), add column expected_visitors integer check (expected_visitors >= 0),
  add constraint activities_kind_fk foreign key (tenant_id, kind_id) references marketing.kinds (tenant_id, id);
alter table marketing.expenses add column paid_on date;

-- A checklist step of an activity: one person, one date.
create table marketing.steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  owner_id uuid references public.user_profiles(id), due_on date,
  done_at timestamptz, done_by uuid references public.user_profiles(id), note text check (char_length(note) <= 1000),
  sort_order integer not null default 100,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id), foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id)
);
create index steps_activity_idx on marketing.steps (activity_id) where archived_at is null;
create index steps_owner_idx on marketing.steps (owner_id, due_on) where archived_at is null and done_at is null;

-- What came out of it: entered for the whole campaign, for one activity or for one item, each number once.
create table marketing.results (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid, result_on date not null,
  views bigint not null default 0 check (views >= 0), enquiries integer not null default 0 check (enquiries >= 0), visitors integer not null default 0 check (visitors >= 0),
  customers integer not null default 0 check (customers >= 0), sales numeric(14,2) not null default 0 check (sales >= 0),
  note text check (char_length(note) <= 1000),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), check (views + enquiries + visitors + customers + sales > 0),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id), foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id)
);
create index results_campaign_idx on marketing.results (campaign_id) where archived_at is null;

do $$ declare t text; begin
  foreach t in array array['kinds', 'steps', 'results'] loop
    execute format('alter table marketing.%I enable row level security', t);
    execute format('revoke all on marketing.%I from public, anon, authenticated, service_role', t);
    execute format('create trigger a_touch before insert or update on marketing.%I for each row execute function marketing.touch()', t);
  end loop;
end $$;

-- 2. Ready kinds and checklists --------------------------------------------------------------------------------------------
create function marketing.seed_kinds(p_tenant uuid) returns void language plpgsql security definer set search_path = '' as $seed$
begin
  if exists (select 1 from marketing.kinds where tenant_id = p_tenant) then return; end if;
  insert into marketing.kinds (tenant_id, side, name, item_word, per_store, asks_place, asks_visitors, outputs, first_items, steps, due_from, due_days, workstream_id, sort_order)
  select p_tenant, x.side, x.name, x.word, x.per_store, x.place, x.visitors, x.outputs::jsonb, x.items::jsonb, x.steps::jsonb, x.due_from, x.due_days,
    (select w.id from marketing.workstreams w where w.tenant_id = p_tenant and w.code = x.stream and w.archived_at is null), x.pos from (values
    (10, 'online', 'Influencer collaboration', 'Influencer', false, false, true, '["Videos","Reels","Stories","Posts"]', '[]', 'key', 0, 'influencer',
      '[{"title":"Choose the influencers for each store","from":"start","days":-14},{"title":"Agree on price, number of videos and posting dates","from":"start","days":-10},{"title":"Confirm we may use the videos in our own ads","from":"start","days":-10},{"title":"Store visit and shoot done","from":"start","days":-3},{"title":"Check every video before it is posted","from":"start","days":-1},{"title":"Collect the links of all posts","from":"end","days":0}]'),
    (20, 'online', 'Social media posts and reels', 'Post', false, false, false, '["Reels","Posts","Stories"]', '[]', 'end', 0, 'social_media',
      '[{"title":"Decide the idea and list of shots","from":"start","days":-14},{"title":"Choose products, model, place and photographer","from":"start","days":-12},{"title":"Shoot day","from":"start","days":-8},{"title":"Videos edited and checked","from":"start","days":-4},{"title":"Posting dates shared with the team","from":"start","days":-3}]'),
    (30, 'online', 'WhatsApp messages', 'Message', false, false, false, '["Customers messaged"]', '[{"name":"Offer message","from":"start","days":0},{"name":"Store invitation","from":"start","days":2},{"name":"Reminder: last days of the offer","from":"key","days":-2},{"name":"Festival wish","from":"key","days":0},{"name":"Thank-you message","from":"end","days":1}]', 'end', 1, 'whatsapp_calling',
      '[{"title":"Offer details and conditions are final","from":"start","days":-7},{"title":"Message and picture ready","from":"start","days":-4},{"title":"Customer list ready","from":"start","days":-2}]'),
    (40, 'online', 'Instagram and Facebook ads', 'Ad', false, false, false, '["Ads live"]', '[{"name":"Instagram and Facebook ads","from":"start","days":0}]', 'start', 0, 'digital',
      '[{"title":"Decide budget and area for each store","from":"start","days":-7},{"title":"Ad videos and pictures received","from":"start","days":-4},{"title":"Enquiries go to the store team the same day","from":"start","days":0},{"title":"Weekly check: spend and enquiries","from":"start","days":7},{"title":"Enter the final results","from":"end","days":2}]'),
    (50, 'online', 'Google and YouTube ads', 'Ad', false, false, false, '["Ads live"]', '[{"name":"Google and YouTube ads","from":"start","days":0}]', 'start', 0, 'digital',
      '[{"title":"Decide budget and places","from":"start","days":-7},{"title":"Ad text and video ready","from":"start","days":-4},{"title":"Weekly check: spend and enquiries","from":"start","days":7},{"title":"Enter the final results","from":"end","days":2}]'),
    (60, 'online', 'Other online work', 'Work', false, false, false, '[]', '[]', 'end', 0, 'online_presence', '[]'),
    (110, 'offline', 'Pole banners', 'Location', false, true, false, '["Banners"]', '[]', 'start', 0, 'outdoor',
      '[{"title":"Locations and number of poles are final","from":"start","days":-12},{"title":"Price agreed","from":"start","days":-10},{"title":"Design ready: logo, address and offer easy to read","from":"start","days":-8},{"title":"Permission received","from":"start","days":-6},{"title":"Banners printed","from":"start","days":-3},{"title":"Photo of every location received","from":"start","days":1},{"title":"Banners removed or renewed","from":"end","days":1}]'),
    (120, 'offline', 'Screens (LED, society, lift)', 'Location', false, true, false, '["Screens"]', '[]', 'start', 0, 'building_screens',
      '[{"title":"List of buildings and screens is final","from":"start","days":-10},{"title":"Booking and dates confirmed","from":"start","days":-7},{"title":"Video sent in the right size","from":"start","days":-3},{"title":"Seen running at the place","from":"start","days":1},{"title":"Proof of play received","from":"end","days":1}]'),
    (130, 'offline', 'Store decor', 'Store', true, false, false, '["Entrance decor","Window display","Inside decor"]', '[]', 'start', -1, 'retail_footfall',
      '[{"title":"Decor theme and design are final","from":"start","days":-10},{"title":"Price agreed","from":"start","days":-8},{"title":"Material ready","from":"start","days":-4},{"title":"Photo of each store received","from":"start","days":0},{"title":"Decor removed after the offer","from":"end","days":2}]'),
    (140, 'offline', 'In-store event', 'Event', true, false, true, '[]', '[]', 'key', 0, 'in_store_events',
      '[{"title":"Theme, date and number of guests decided","from":"key","days":-21},{"title":"Guest list ready","from":"key","days":-14},{"title":"Invitations sent","from":"key","days":-10},{"title":"Guests called to confirm","from":"key","days":-3},{"title":"Desk ready to note every guest","from":"key","days":-1},{"title":"Thank-you message sent","from":"key","days":1},{"title":"Guests who did not buy are called","from":"key","days":5}]'),
    (150, 'offline', 'Customer calling', 'Store', true, false, true, '["Customers called"]', '[]', 'key', 0, 'whatsapp_calling',
      '[{"title":"Customer list for each store ready","from":"start","days":-3},{"title":"What to say on the call is ready","from":"start","days":-2},{"title":"Customers divided between the staff","from":"start","days":-1},{"title":"Visitors who did not buy are called again","from":"end","days":2}]'),
    (160, 'offline', 'Offers and gifts', 'Work', false, false, false, '[]', '[{"name":"Offer cards in all stores","from":"start","days":-1},{"name":"Gifts in all stores","from":"start","days":-2}]', 'start', 0, 'monthly_offers',
      '[{"title":"Offer and conditions are final","from":"start","days":-14},{"title":"Gift chosen and ordered","from":"start","days":-12},{"title":"Store teams know the offer","from":"start","days":-1}]'),
    (170, 'offline', 'Exhibition', 'Stall', false, true, true, '[]', '[]', 'start', 0, 'mk_exhibitions',
      '[{"title":"Stall booked","from":"start","days":-30},{"title":"Stall design and branding ready","from":"start","days":-10},{"title":"Jewellery, security and insurance arranged","from":"start","days":-7},{"title":"Staff and travel arranged","from":"start","days":-7},{"title":"Every visitor noted at the stall","from":"end","days":0},{"title":"Visitors called after the exhibition","from":"end","days":3}]'),
    (180, 'offline', 'Other offline work', 'Work', false, false, false, '[]', '[]', 'end', 0, 'retail_footfall', '[]')
  ) x(pos, side, name, word, per_store, place, visitors, outputs, items, due_from, due_days, stream, steps);
end $seed$;
do $$ declare t record; begin for t in select id from public.tenants loop perform marketing.seed_kinds(t.id); end loop; end $$;

-- Work that names no store belongs to the stores of its campaign. Until now a director of one franchise also saw such work in
-- the other franchise's campaigns, because only the store of the work itself was compared.
create or replace function marketing.sees(s marketing.scope, p_tenant uuid, p_campaign uuid, p_brand uuid, p_branch uuid, p_owner uuid, p_accountable uuid) returns boolean language sql stable as $$
  select p_tenant = (s).tenant_id and (
    p_owner = (s).profile_id or p_accountable = (s).profile_id or p_campaign = any ((s).own_campaign_ids)
    or (((s).sees_all or p_branch = any ((s).own_branch_ids))
        and ((s).brand_ids is null or p_brand is null or p_brand = any ((s).brand_ids))
        and ((s).branch_ids is null or p_branch = any ((s).branch_ids)
          or (p_branch is null and (p_campaign is null or exists (select 1 from marketing.campaigns c where c.id = p_campaign and (cardinality(c.branch_ids) = 0 or c.branch_ids && (s).branch_ids)))))))
$$;

-- 3. What every screen reads -----------------------------------------------------------------------------------------------
-- An item is work with nothing below it. A main activity without items is a heading that still waits for its plan.
create view marketing.v_items as
select a.id, a.version, a.tenant_id, a.campaign_id, a.path[1] as main_id, a.name, a.branch_id, a.brand_id, a.owner_id, a.accountable_id, coalesce(a.agency_id, m.agency_id) as agency_id,
  coalesce(a.side, m.side, case when l.code = 'offline' then 'offline' else 'online' end) as side, m.kind_id, m.name as main_name, a.place, a.link, a.description as note, a.budget as fee, a.expected_visitors,
  a.planned_end as due_on, a.approved_end as first_due, a.actual_end as done_on, a.execution_status, a.blocker, a.remarks, a.sort_order, a.created_at, q.promised, q.delivered,
  a.execution_status = 'completed' as is_done, a.execution_status = 'completed' and q.delivered < q.promised as is_short,
  a.execution_status = 'completed' and (a.planned_end is null or a.actual_end <= a.planned_end) as on_time,
  a.execution_status <> 'completed' and a.planned_end < (now() at time zone 'Asia/Kolkata')::date as is_late, a.execution_status = 'blocked' as has_problem
from marketing.activities a join marketing.campaigns c on c.id = a.campaign_id and c.archived_at is null and not c.is_template
join marketing.activities m on m.id = a.path[1] and m.archived_at is null and m.execution_status <> 'cancelled'
left join marketing.lookups l on l.id = coalesce(a.channel_id, m.channel_id)
cross join lateral (select coalesce(sum(d.approved_qty), 0) as promised, coalesce(sum(least(d.delivered_qty, d.approved_qty)), 0) as delivered from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null) q
where a.archived_at is null and a.child_count = 0 and a.execution_status <> 'cancelled' and (a.parent_id is not null or q.promised > 0 or a.execution_status = 'completed');
-- The heading that still waits: what exactly will be done is not written yet. It is needed by the first day of the campaign.
create view marketing.v_waiting as
select m.id, m.version, m.tenant_id, m.campaign_id, m.name, m.branch_id, m.brand_id, m.owner_id, m.accountable_id, m.agency_id, coalesce(m.side, 'online') as side, least(c.proposed_start, m.planned_end) as due_on
from marketing.activities m join marketing.campaigns c on c.id = m.campaign_id and c.archived_at is null and not c.is_template and c.status not in ('closed', 'cancelled')
where m.parent_id is null and m.archived_at is null and m.child_count = 0 and m.execution_status not in ('completed', 'cancelled') and not exists (select 1 from marketing.deliverables d where d.activity_id = m.id and d.archived_at is null);
revoke all on marketing.v_items, marketing.v_waiting from public, anon, authenticated, service_role;

-- Plain on purpose, like marketing.sees: the planner then works it into the query instead of calling it for each row.
create function marketing.simple_sees(s marketing.scope, i marketing.v_items) returns boolean language sql stable as $$
  select marketing.sees(s, i.tenant_id, i.campaign_id, i.brand_id, i.branch_id, i.owner_id, i.accountable_id)
$$;
-- Who may change an activity or item: whoever plans the campaign, its own people, and the person in charge of the activity above it.
create function marketing.simple_may(s marketing.scope, p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select marketing.may_work(s, a) or m.owner_id = s.profile_id from marketing.activities a join marketing.activities m on m.id = a.path[1] where a.id = p_id and a.tenant_id = s.tenant_id), false)
$$;
-- The people of a store also confirm the work at their store.
create function marketing.simple_may_confirm(s marketing.scope, p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select marketing.simple_may(s, p_id) or exists (select 1 from marketing.activities a where a.id = p_id and a.tenant_id = s.tenant_id and a.branch_id = any (s.own_branch_ids) and marketing.sees_activity(s, a.id))
$$;
create function marketing.simple_need(p_ok boolean) returns void language plpgsql immutable as $$
begin if p_ok is not true then raise exception 'You cannot change this. Ask the person in charge of the campaign.' using errcode = '42501'; end if; end $$;
create function marketing.simple_same(p_now integer, p_given integer) returns void language plpgsql immutable as $$
begin if p_given is distinct from p_now then raise exception 'Someone else changed this just now. Close it, open it again and repeat your change.' using errcode = 'PT409'; end if; end $$;
create function marketing.simple_date(c marketing.campaigns, p_from text, p_days integer) returns date language sql immutable as $$
  select case p_from when 'key' then coalesce(c.key_date, c.proposed_start) when 'end' then c.proposed_end else c.proposed_start end + coalesce(p_days, 0)
$$;
create function marketing.simple_open() returns void language sql as $$ select marketing.allow('campaign_flow|activity_flow|scope_change|verify|expense_flow') $$;

create function marketing.simple_campaign_rows(s marketing.scope, p_ids uuid[]) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'start', c.proposed_start, 'end', c.proposed_end, 'key_date', c.key_date, 'branch_ids', c.branch_ids, 'owner_id', c.owner_id,
      'state', case when c.status = 'cancelled' then 'cancelled' when c.status = 'closed' or c.proposed_end < marketing.today() then 'finished' when c.proposed_start > marketing.today() then 'upcoming' else 'running' end,
      'items', i.items, 'done', i.done, 'late', i.late, 'problems', i.problems, 'short', i.short, 'on_time', i.on_time, 'online', i.online, 'online_done', i.online_done, 'offline', i.offline, 'offline_done', i.offline_done,
      'waiting', (select count(*) from marketing.v_waiting m where m.campaign_id = c.id and marketing.sees(s, m.tenant_id, m.campaign_id, m.brand_id, m.branch_id, m.owner_id, m.accountable_id)),
      'views', r.views, 'enquiries', r.enquiries, 'visitors', r.visitors, 'customers', r.customers, 'sales', case when s.sees_money then r.sales end,
      'budget', case when s.sees_money then coalesce(c.approved_budget, c.proposed_budget) end, 'spent', case when s.sees_money then e.spent end) order by c.proposed_start desc nulls last, c.created_at desc), '[]')
  from marketing.campaigns c
  cross join lateral (select count(*) as items, count(*) filter (where x.is_done) as done, count(*) filter (where x.is_late) as late, count(*) filter (where x.has_problem) as problems, count(*) filter (where x.is_short) as short, count(*) filter (where x.on_time) as on_time,
      count(*) filter (where x.side = 'online') as online, count(*) filter (where x.side = 'online' and x.is_done) as online_done, count(*) filter (where x.side = 'offline') as offline, count(*) filter (where x.side = 'offline' and x.is_done) as offline_done
      from marketing.v_items x where x.campaign_id = c.id and marketing.simple_sees(s, x)) i
  cross join lateral (select coalesce(sum(x.views), 0) as views, coalesce(sum(x.enquiries), 0) as enquiries, coalesce(sum(x.visitors), 0) as visitors, coalesce(sum(x.customers), 0) as customers, coalesce(sum(x.sales), 0) as sales
      from marketing.results x where x.campaign_id = c.id and x.archived_at is null and (marketing.sees_campaign(s, c.id) or (x.activity_id is not null and marketing.sees_activity(s, x.activity_id)))) r
  cross join lateral (select coalesce(sum(x.incurred_amount), 0) as spent from marketing.expenses x where x.campaign_id = c.id and x.archived_at is null and x.status <> 'rejected') e
  where c.id = any (p_ids)
$$;
create function marketing.simple_visible(s marketing.scope) returns setof marketing.campaigns language sql stable security definer set search_path = '' as $$
  select c.* from marketing.campaigns c where c.tenant_id = s.tenant_id and c.archived_at is null and not c.is_template and marketing.sees_campaign_outline(s, c.id)
$$;

-- Everything that has a date: items, plans still to be written and checklist steps, as one list.
create function marketing.simple_work(s marketing.scope) returns table (what text, id uuid, version integer, title text, campaign_id uuid, campaign text, activity_id uuid, activity text, side text, agency_id uuid, owner_id uuid, branch_id uuid,
  due_on date, done_on date, is_done boolean, is_late boolean, has_problem boolean, problem text, promised numeric, delivered numeric, can_open boolean, can_do boolean) language sql stable security definer set search_path = '' as $$
  -- What the person may do is worked out once for each campaign, not for each line.
  with c as materialized (select x.id, x.name, x.status, marketing.may_plan(s, x.id) as plans, marketing.sees_campaign_outline(s, x.id) as opens from marketing.campaigns x where x.tenant_id = s.tenant_id and x.archived_at is null and not x.is_template and x.status <> 'cancelled')
  select 'item', i.id, i.version, i.name, i.campaign_id, c.name, i.main_id, i.main_name, i.side, i.agency_id, i.owner_id, i.branch_id, i.due_on, i.done_on, i.is_done, i.is_late, i.has_problem, i.blocker, i.promised, i.delivered, true,
    c.plans or coalesce(s.profile_id in (i.owner_id, i.accountable_id, m.owner_id), false) or coalesce(i.branch_id = any (s.own_branch_ids), false)
    from marketing.v_items i join c on c.id = i.campaign_id join marketing.activities m on m.id = i.main_id where i.tenant_id = s.tenant_id and (i.is_done or c.status <> 'closed') and marketing.sees(s, i.tenant_id, i.campaign_id, i.brand_id, i.branch_id, i.owner_id, i.accountable_id)
  union all
  select 'plan', m.id, m.version, m.name, m.campaign_id, c.name, m.id, m.name, m.side, m.agency_id, m.owner_id, m.branch_id, m.due_on, null, false, m.due_on < marketing.today(), false, null, 0, 0, true, c.plans or coalesce(s.profile_id in (m.owner_id, m.accountable_id), false)
    from marketing.v_waiting m join c on c.id = m.campaign_id where m.tenant_id = s.tenant_id and marketing.sees(s, m.tenant_id, m.campaign_id, m.brand_id, m.branch_id, m.owner_id, m.accountable_id)
  union all
  select 'step', t.id, t.version, t.title, t.campaign_id, c.name, t.activity_id, a.name, coalesce(a.side, 'online'), a.agency_id, t.owner_id, a.branch_id, t.due_on, (t.done_at at time zone 'Asia/Kolkata')::date, t.done_at is not null,
    t.done_at is null and t.due_on < (now() at time zone 'Asia/Kolkata')::date, false, null, 0, 0, c.opens, c.plans or coalesce(s.profile_id in (t.owner_id, a.owner_id, a.accountable_id), false)
    from marketing.steps t join c on c.id = t.campaign_id join marketing.activities a on a.id = t.activity_id and a.archived_at is null and a.execution_status <> 'cancelled'
    where t.tenant_id = s.tenant_id and t.archived_at is null and (t.owner_id = s.profile_id or marketing.sees(s, a.tenant_id, a.campaign_id, a.brand_id, a.branch_id, a.owner_id, a.accountable_id))
$$;

-- 4. Reads ---------------------------------------------------------------------------------------------------------------
create function public.marketing_simple_start() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return jsonb_build_object('me', s.profile_id, 'today', marketing.today(), 'sees_all', s.sees_all, 'sees_money', s.sees_money,
    'can', (select jsonb_object_agg(x, marketing.can(x)) from unnest(array['manage', 'finance', 'export', 'settings']) x),
    'reminders', (select x.reminders_enabled from marketing.settings x where x.tenant_id = s.tenant_id),
    'kinds', (select coalesce(jsonb_agg(to_jsonb(k) - array['tenant_id', 'created_by', 'created_at', 'updated_by', 'updated_at', 'archived_at', 'workstream_id'] order by k.sort_order, k.name), '[]') from marketing.kinds k where k.tenant_id = s.tenant_id and k.archived_at is null),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', archived_at is null and status <> 'ended') order by name), '[]') from marketing.agencies where tenant_id = s.tenant_id),
    'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'active', coalesce(b.is_active, true) and (s.branch_ids is null or b.id = any (s.branch_ids))) order by b.name), '[]') from public.branches b where b.tenant_id = s.tenant_id),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.employee_name, 'active', public.org_profile_is_active(p.id) and public.permission_effective_for(p.id, 'marketing.view')) order by p.employee_name), '[]') from public.user_profiles p where p.tenant_id = s.tenant_id and p.removed_at is null));
end $$;

create function public.marketing_simple_campaigns(p_show text default 'all') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return marketing.simple_campaign_rows(s, array(select c.id from marketing.simple_visible(s) c
    where p_show = 'all' or (p_show = 'current' and c.status <> 'cancelled' and c.proposed_end >= marketing.today() - 14) order by c.proposed_start desc nulls last limit 300));
end $$;

create function public.marketing_simple_home() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return (with w as materialized (select * from marketing.simple_work(s) x where not x.is_done) select jsonb_build_object(
    'campaigns', marketing.simple_campaign_rows(s, array(select c.id from marketing.simple_visible(s) c where c.status not in ('closed', 'cancelled') and c.proposed_end >= marketing.today() order by c.proposed_start limit 60)),
    'late', (select count(*) from w where w.is_late), 'today', (select count(*) from w where w.due_on = marketing.today()), 'week', (select count(*) from w where w.due_on > marketing.today() and w.due_on <= marketing.today() + 7), 'problems', (select count(*) from w where w.has_problem),
    'attention', (select coalesce(jsonb_agg(to_jsonb(q) order by q.due_on), '[]') from (select * from w where w.what <> 'step' and (w.is_late or w.has_problem) order by w.due_on limit 8) q)));
end $$;

-- p_id is a campaign, or any activity or item of it (a notification names the item).
create function public.marketing_simple_campaign(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v_plan boolean; v_whole boolean;
begin
  select * into c from marketing.simple_visible(s) x where x.id = coalesce((select a.campaign_id from marketing.activities a where a.id = p_id), p_id);
  if c.id is null then raise exception 'This campaign was not found, or it is not shared with you' using errcode = 'P0002'; end if;
  v_plan := marketing.may_plan(s, c.id); v_whole := marketing.sees_campaign(s, c.id);
  return marketing.simple_campaign_rows(s, array[c.id]) -> 0 || jsonb_build_object('version', c.version, 'offer', c.offer_details, 'can_plan', v_plan, 'found', p_id,
    'activities', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'version', m.version, 'name', m.name, 'kind_id', m.kind_id, 'side', coalesce(m.side, (select case when l.code = 'offline' then 'offline' end from marketing.lookups l where l.id = m.channel_id), 'online'),
        'agency_id', m.agency_id, 'owner_id', m.owner_id, 'due_on', m.planned_end, 'note', m.description, 'budget', case when s.sees_money then m.budget end, 'can_edit', marketing.simple_may(s, m.id),
        'spent', case when s.sees_money then (select coalesce(sum(e.incurred_amount), 0) from marketing.expenses e join marketing.activities y on y.id = e.activity_id where y.path[1] = m.id and e.archived_at is null and e.status <> 'rejected') end,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'version', i.version, 'name', i.name, 'branch_id', i.branch_id, 'place', i.place, 'link', i.link, 'owner_id', i.owner_id, 'due_on', i.due_on, 'first_due', i.first_due, 'done_on', i.done_on,
            'is_done', i.is_done, 'is_short', i.is_short, 'is_late', i.is_late, 'on_time', i.on_time, 'has_problem', i.has_problem, 'problem', i.blocker, 'done_note', i.remarks, 'note', i.note, 'fee', case when s.sees_money then i.fee end, 'visitors_expected', i.expected_visitors,
            'can_edit', marketing.simple_may(s, i.id), 'can_do', marketing.simple_may_confirm(s, i.id),
            'outputs', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'qty', d.approved_qty, 'done', d.delivered_qty) order by d.sort_order, d.created_at, d.id), '[]') from marketing.deliverables d where d.activity_id = i.id and d.archived_at is null),
            'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'title', coalesce(f.title, f.file_name, f.url), 'url', f.url, 'mime', f.mime_type, 'mine', f.created_by = s.profile_id) order by f.created_at), '[]') from marketing.evidence f where f.activity_id = i.id and f.archived_at is null and (f.audience = 'work' or s.sees_money))
          ) order by i.sort_order, i.due_on, i.created_at, i.name), '[]') from marketing.v_items i where i.main_id = m.id and marketing.simple_sees(s, i)),
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'version', t.version, 'title', t.title, 'owner_id', t.owner_id, 'due_on', t.due_on, 'done', t.done_at is not null, 'late', t.done_at is null and t.due_on < marketing.today(), 'can_do', t.owner_id = s.profile_id or marketing.simple_may(s, m.id)) order by t.due_on nulls last, t.sort_order, t.created_at), '[]')
          from marketing.steps t where t.activity_id = m.id and t.archived_at is null)) order by m.sort_order, m.created_at, m.name), '[]')
      from marketing.activities m where m.campaign_id = c.id and m.parent_id is null and m.archived_at is null and m.execution_status <> 'cancelled'
        and (v_whole or marketing.sees_activity(s, m.id) or exists (select 1 from marketing.v_items i where i.main_id = m.id and marketing.simple_sees(s, i)))),
    'results', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'activity_id', r.activity_id, 'on', r.result_on, 'views', r.views, 'enquiries', r.enquiries, 'visitors', r.visitors, 'customers', r.customers, 'sales', case when s.sees_money then r.sales end, 'note', r.note,
        'can_edit', v_plan or r.created_by = s.profile_id) order by r.result_on desc, r.created_at desc), '[]') from marketing.results r where r.campaign_id = c.id and r.archived_at is null and (v_whole or (r.activity_id is not null and marketing.sees_activity(s, r.activity_id)))));
end $$;

create function public.marketing_simple_work(p_from date default null, p_to date default null, p_mine boolean default false, p_done boolean default false) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return (with w as materialized (select * from marketing.simple_work(s) x where (not p_mine or x.owner_id = s.profile_id) and (p_done or not x.is_done) and (p_to is null or x.due_on <= p_to) and (p_from is null or x.due_on >= p_from))
    select jsonb_build_object('total', (select count(*) from w), 'rows', (select coalesce(jsonb_agg(to_jsonb(q) order by q.due_on nulls last, q.campaign, q.title), '[]') from (select * from w order by w.due_on nulls last, w.campaign, w.title limit 600) q)));
end $$;

create function public.marketing_simple_agencies() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return (with i as materialized (select x.* from marketing.v_items x join marketing.campaigns c on c.id = x.campaign_id and c.status <> 'cancelled' where x.tenant_id = s.tenant_id and x.agency_id is not null and marketing.simple_sees(s, x))
    select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'version', g.version, 'name', g.name, 'services', g.services, 'contact_person', case when s.sees_all or marketing.can('manage') then g.contact_person end, 'phone', case when s.sees_all or marketing.can('manage') then g.phone end,
        'email', case when s.sees_all or marketing.can('manage') then g.email end, 'remarks', case when s.sees_money then g.remarks end, 'ended', g.status = 'ended', 'items', n.items, 'done', n.done, 'late', n.late, 'short', n.short, 'on_time', n.on_time, 'open', n.open) order by g.status = 'ended', n.items = 0, g.name), '[]')
    from marketing.agencies g cross join lateral (select count(*) as items, count(*) filter (where i.is_done) as done, count(*) filter (where i.is_late) as late, count(*) filter (where i.is_short) as short, count(*) filter (where i.on_time) as on_time,
        (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'activity', o.main_name, 'campaign_id', o.campaign_id, 'campaign', (select c.name from marketing.campaigns c where c.id = o.campaign_id), 'due_on', o.due_on, 'late', o.is_late) order by o.due_on), '[]') from (select * from i where i.agency_id = g.id and not i.is_done order by i.due_on limit 50) o) as open
        from i where i.agency_id = g.id) n
    where g.tenant_id = s.tenant_id and g.archived_at is null and (s.sees_all or marketing.can('manage') or n.items > 0));
end $$;

create function public.marketing_simple_results(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_ids uuid[];
begin
  v_ids := array(select c.id from marketing.simple_visible(s) c where c.status <> 'cancelled' and (p_to is null or c.proposed_start <= p_to) and (p_from is null or c.proposed_end >= p_from) order by c.proposed_start desc limit 300);
  return jsonb_build_object('campaigns', marketing.simple_campaign_rows(s, v_ids),
    'kinds', (with i as materialized (select x.* from marketing.v_items x where x.campaign_id = any (v_ids) and marketing.simple_sees(s, x)),
        r as materialized (select coalesce(k.name, m.name) as name, sum(x.views) as views, sum(x.enquiries) as enquiries, sum(x.visitors) as visitors, sum(x.customers) as customers, sum(x.sales) as sales from marketing.results x join marketing.activities a on a.id = x.activity_id
            join marketing.activities m on m.id = a.path[1] left join marketing.kinds k on k.id = m.kind_id where x.campaign_id = any (v_ids) and x.archived_at is null and marketing.sees_activity(s, x.activity_id) group by 1),
        e as materialized (select coalesce(k.name, m.name) as name, sum(x.incurred_amount) as spent from marketing.expenses x join marketing.activities a on a.id = x.activity_id join marketing.activities m on m.id = a.path[1] left join marketing.kinds k on k.id = m.kind_id
            where x.campaign_id = any (v_ids) and x.archived_at is null and x.status <> 'rejected' group by 1),
        n as (select coalesce(k.name, i.main_name) as name, min(i.side) as side, count(*) as items, count(*) filter (where i.is_done) as done, count(*) filter (where i.is_late) as late, count(*) filter (where i.on_time) as on_time from i left join marketing.kinds k on k.id = i.kind_id group by 1)
      select coalesce(jsonb_agg(jsonb_build_object('name', n.name, 'side', n.side, 'items', n.items, 'done', n.done, 'late', n.late, 'on_time', n.on_time, 'views', coalesce(r.views, 0), 'enquiries', coalesce(r.enquiries, 0), 'visitors', coalesce(r.visitors, 0), 'customers', coalesce(r.customers, 0),
          'sales', case when s.sees_money then coalesce(r.sales, 0) end, 'spent', case when s.sees_money then coalesce(e.spent, 0) end) order by n.side desc, n.name), '[]') from n left join r on r.name = n.name left join e on e.name = n.name));
end $$;

create function public.marketing_simple_spend(p_campaign uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  if not s.sees_money then raise exception 'You do not have permission to see amounts' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'version', e.version, 'campaign_id', e.campaign_id, 'campaign', c.name, 'activity_id', m.id, 'activity', m.name, 'agency_id', e.agency_id, 'vendor', e.vendor_name, 'title', e.description, 'amount', greatest(e.incurred_amount, case when e.incurred_amount = 0 then e.committed_amount else 0 end), 'on', coalesce(e.incurred_on, e.created_at::date),
      'paid_on', coalesce(e.paid_on, (select max(p.paid_on) from marketing.payments p join marketing.invoices v on v.id = p.invoice_id where v.expense_id = e.id and p.archived_at is null and v.archived_at is null and not exists (select 1 from marketing.invoices w where w.expense_id = e.id and w.archived_at is null and w.credit_note_for is null and marketing.invoice_balance(w.id) > 0)))) order by coalesce(e.incurred_on, e.created_at::date) desc, e.created_at desc), '[]')
    from (select * from marketing.expenses x where x.tenant_id = s.tenant_id and x.archived_at is null and x.status <> 'rejected' and (p_campaign is null or x.campaign_id = p_campaign) and (x.campaign_id is null or marketing.sees_campaign(s, x.campaign_id)) order by x.created_at desc limit 1000) e
    left join marketing.campaigns c on c.id = e.campaign_id left join marketing.activities a on a.id = e.activity_id left join marketing.activities m on m.id = a.path[1]);
end $$;

-- The screen makes the file from what it already shows; this checks the permission and records who took it.
create function public.marketing_simple_export(p_what text, p_id uuid default null) returns boolean language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  perform marketing.need('export');
  if p_what not in ('campaign', 'results', 'spend') or (p_id is not null and not marketing.sees_campaign_outline(s, p_id)) then raise exception 'This cannot be exported' using errcode = '22023'; end if;
  perform marketing.audit('marketing_exported', p_id, null, jsonb_build_object('what', p_what));
  return true;
end $$;

-- 5. Changes ---------------------------------------------------------------------------------------------------------------
create function marketing.simple_txt(d jsonb, k text) returns text language sql immutable as $$ select nullif(btrim(d ->> k), '') $$;

-- One message to each person who was given work, however many things it is.
create function marketing.simple_tell(s marketing.scope, p_campaign uuid, p_people uuid[], p_text text, p_key text) returns void language plpgsql security definer set search_path = '' as $$
declare v_to uuid[] := array(select distinct x from unnest(p_people) x where x is not null and x <> s.profile_id);
begin
  if cardinality(v_to) > 0 then perform marketing.notify(s.tenant_id, v_to, 'Marketing work for you', p_text, '/marketing/todo', p_campaign, 'simple:' || p_key); end if;
end $$;

create function marketing.simple_outputs(p_tenant uuid, p_item uuid, p_outputs jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_pos integer := 0; v_keep uuid[] := '{}'; v_id uuid; v_qty numeric; d marketing.deliverables;
begin
  for x in select value from jsonb_array_elements(coalesce(p_outputs, '[]')) loop
    v_qty := coalesce((x ->> 'qty')::numeric, 0); v_pos := v_pos + 10;
    if marketing.simple_txt(x, 'name') is null or v_qty <= 0 then continue; end if;
    v_id := (x ->> 'id')::uuid;
    if v_id is null then
      insert into marketing.deliverables (tenant_id, activity_id, name, approved_qty, sort_order) values (p_tenant, p_item, marketing.simple_txt(x, 'name'), v_qty, v_pos) returning id into v_id;
    else
      update marketing.deliverables set name = marketing.simple_txt(x, 'name'), approved_qty = v_qty, sort_order = v_pos where id = v_id and activity_id = p_item and archived_at is null;
      if not found then raise exception 'This line was removed. Open it again.' using errcode = 'PT409'; end if;
    end if;
    v_keep := v_keep || v_id;
  end loop;
  for d in select * from marketing.deliverables where activity_id = p_item and archived_at is null and not (id = any (v_keep)) loop
    if d.delivered_qty > 0 then raise exception '% "%" already received. Set it to 0 before you remove the line.', trim_scale(d.delivered_qty), d.name using errcode = '22023'; end if;
    update marketing.deliverables set archived_at = now() where id = d.id;
  end loop;
end $$;

create function marketing.simple_put_item(s marketing.scope, m marketing.activities, p_id uuid, p_version integer, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a marketing.activities; v_id uuid; v_branch uuid := (d ->> 'branch_id')::uuid; v_owner uuid; v_due date := (d ->> 'due_on')::date; v_link text := marketing.simple_txt(d, 'link'); v_name text := marketing.simple_txt(d, 'name');
begin
  if d - array['activity_id', 'name', 'branch_id', 'place', 'link', 'owner_id', 'due_on', 'visitors_expected', 'note', 'fee', 'outputs'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
  if v_link is not null and v_link !~ '^https?://' then v_link := 'https://' || v_link; end if;
  if v_branch is not null and s.branch_ids is not null and not v_branch = any (s.branch_ids) and v_branch is distinct from (select x.branch_id from marketing.activities x where x.id = p_id) then raise exception 'Choose only your own stores' using errcode = '42501'; end if;
  if p_id is null then
    v_name := coalesce(v_name, (select b.name from public.branches b where b.id = v_branch), marketing.simple_txt(d, 'place'));
    if v_name is null then raise exception 'Write a name' using errcode = '22023'; end if;
    -- Work at a store belongs to the store's manager when nobody else is named.
    v_owner := coalesce((d ->> 'owner_id')::uuid, (select b.manager_id from public.branches b where b.id = v_branch and marketing.person_ok(s.tenant_id, b.manager_id)), m.owner_id);
    v_due := coalesce(v_due, m.planned_end);
    if v_owner is null or v_due is null then raise exception 'Choose who is in charge and the date' using errcode = '22023'; end if;
    insert into marketing.activities (tenant_id, ref, campaign_id, parent_id, name, side, kind_id, channel_id, workstream_id, branch_id, place, link, agency_id, execution_type, owner_id, accountable_id, planned_end, approved_end, budget, original_budget, approved_budget,
      expected_visitors, description, requires_performance, scope_status, approval_status, approved_at, approved_by, sort_order)
    values (s.tenant_id, null, m.campaign_id, m.id, v_name, m.side, m.kind_id, m.channel_id, m.workstream_id, v_branch, marketing.simple_txt(d, 'place'), v_link, m.agency_id, m.execution_type, v_owner, m.owner_id, v_due, v_due, (d ->> 'fee')::numeric, (d ->> 'fee')::numeric, (d ->> 'fee')::numeric,
      (d ->> 'visitors_expected')::integer, marketing.simple_txt(d, 'note'), false, 'approved', 'approved', now(), s.profile_id, 100) returning id into v_id;
  else
    select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    if a.id is null then raise exception 'This was removed' using errcode = 'P0002'; end if;
    perform marketing.simple_same(a.version, p_version);
    v_id := a.id;
    update marketing.activities set name = coalesce(v_name, name), branch_id = case when d ? 'branch_id' then v_branch else branch_id end, place = case when d ? 'place' then marketing.simple_txt(d, 'place') else place end, link = case when d ? 'link' then v_link else link end,
      owner_id = coalesce((d ->> 'owner_id')::uuid, owner_id), planned_start = case when planned_start > coalesce(v_due, planned_end) then null else planned_start end, planned_end = coalesce(v_due, planned_end), expected_visitors = case when d ? 'visitors_expected' then (d ->> 'visitors_expected')::integer else expected_visitors end,
      description = case when d ? 'note' then marketing.simple_txt(d, 'note') else description end, budget = case when d ? 'fee' then (d ->> 'fee')::numeric else budget end where id = a.id;
  end if;
  if d ? 'outputs' then perform marketing.simple_outputs(s.tenant_id, v_id, d -> 'outputs'); end if;
  return v_id;
end $$;

create function marketing.simple_put_activity(s marketing.scope, c marketing.campaigns, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare k marketing.kinds; m marketing.activities; v_owner uuid := coalesce((d ->> 'owner_id')::uuid, c.owner_id, s.profile_id); v_due date; x jsonb; v_side text; v_pos integer := 0;
begin
  if d - array['campaign_id', 'kind_id', 'name', 'side', 'agency_id', 'owner_id', 'due_on', 'budget', 'note'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
  if d ->> 'kind_id' is not null then select * into k from marketing.kinds where id = (d ->> 'kind_id')::uuid and tenant_id = s.tenant_id and archived_at is null; if k.id is null then raise exception 'Choose the activity again' using errcode = '22023'; end if; end if;
  v_side := coalesce(k.side, d ->> 'side', 'online');
  v_due := coalesce((d ->> 'due_on')::date, marketing.simple_date(c, coalesce(k.due_from, 'end'), k.due_days));
  if coalesce(marketing.simple_txt(d, 'name'), k.name) is null then raise exception 'Write the name of the activity' using errcode = '22023'; end if;
  insert into marketing.activities (tenant_id, ref, campaign_id, name, side, kind_id, channel_id, workstream_id, agency_id, execution_type, owner_id, planned_end, budget, description, requires_performance, sort_order)
  values (s.tenant_id, null, c.id, coalesce(marketing.simple_txt(d, 'name'), k.name), v_side, k.id, (select l.id from marketing.lookups l where l.tenant_id = s.tenant_id and l.kind = 'channel' and l.code = v_side), k.workstream_id,
    (d ->> 'agency_id')::uuid, case when d ->> 'agency_id' is null then 'internal' else 'agency' end, v_owner, v_due, (d ->> 'budget')::numeric, marketing.simple_txt(d, 'note'), false, coalesce(k.sort_order, 500)) returning * into m;
  if k.per_store then
    for x in select jsonb_build_object('name', b.name, 'branch_id', b.id, 'due_on', v_due) from public.branches b where b.id = any (c.branch_ids) order by b.name loop perform marketing.simple_put_item(s, m, null, null, x); end loop;
  end if;
  for x in select value from jsonb_array_elements(coalesce(k.first_items, '[]')) loop
    perform marketing.simple_put_item(s, m, null, null, jsonb_build_object('name', x ->> 'name', 'due_on', greatest(marketing.simple_date(c, x ->> 'from', (x ->> 'days')::integer), marketing.today())));
  end loop;
  -- A step that should have happened before the campaign was entered is due today, not late at once.
  for x in select value from jsonb_array_elements(coalesce(k.steps, '[]')) loop
    v_pos := v_pos + 10;
    insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order) values (s.tenant_id, c.id, m.id, x ->> 'title', v_owner, greatest(marketing.simple_date(c, x ->> 'from', (x ->> 'days')::integer), marketing.today()), v_pos);
  end loop;
  return m.id;
end $$;

-- The same plan for other dates: activities, items, promised numbers and steps, with nothing done yet.
create function marketing.simple_copy(s marketing.scope, p_from uuid, c marketing.campaigns) returns void language plpgsql security definer set search_path = '' as $$
declare o marketing.campaigns; v_shift integer; m marketing.activities; n marketing.activities; i marketing.activities; v_item uuid;
begin
  select * into o from marketing.simple_visible(s) x where x.id = p_from;
  if o.id is null or not marketing.sees_campaign(s, o.id) then raise exception 'The campaign to copy was not found' using errcode = 'P0002'; end if;
  v_shift := c.proposed_start - o.proposed_start;
  for m in select * from marketing.activities a where a.campaign_id = o.id and a.parent_id is null and a.archived_at is null and a.execution_status <> 'cancelled' order by a.sort_order, a.created_at loop
    insert into marketing.activities (tenant_id, ref, campaign_id, name, side, kind_id, channel_id, workstream_id, agency_id, execution_type, owner_id, planned_end, budget, description, requires_performance, sort_order)
    values (s.tenant_id, null, c.id, m.name, m.side, m.kind_id, m.channel_id, m.workstream_id, (select g.id from marketing.agencies g where g.id = m.agency_id and g.archived_at is null), m.execution_type, case when marketing.person_ok(s.tenant_id, m.owner_id) then m.owner_id else c.owner_id end, m.planned_end + v_shift, m.budget, m.description, false, m.sort_order) returning * into n;
    for i in select a.* from marketing.activities a join marketing.v_items v on v.id = a.id where v.main_id = m.id and a.id <> m.id and (a.branch_id is null or cardinality(c.branch_ids) = 0 or a.branch_id = any (c.branch_ids)) order by a.sort_order, a.created_at loop
      v_item := marketing.simple_put_item(s, n, null, null, jsonb_strip_nulls(jsonb_build_object('name', i.name, 'branch_id', i.branch_id, 'place', i.place, 'link', i.link, 'owner_id', case when marketing.person_ok(s.tenant_id, i.owner_id) then i.owner_id end, 'due_on', i.planned_end + v_shift, 'visitors_expected', i.expected_visitors, 'note', i.description, 'fee', i.budget,
        'outputs', (select jsonb_agg(jsonb_build_object('name', d.name, 'qty', d.approved_qty) order by d.sort_order, d.created_at) from marketing.deliverables d where d.activity_id = i.id and d.archived_at is null))));
    end loop;
    insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order)
      select s.tenant_id, c.id, n.id, t.title, case when marketing.person_ok(s.tenant_id, t.owner_id) then t.owner_id else n.owner_id end, t.due_on + v_shift, t.sort_order from marketing.steps t where t.activity_id = m.id and t.archived_at is null;
  end loop;
end $$;

create function public.marketing_simple_save(p_what text, p_id uuid, p_version integer, p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); d jsonb := coalesce(p_data, '{}'); v_id uuid := p_id; c marketing.campaigns; m marketing.activities; a marketing.activities; t marketing.steps; r marketing.results; e marketing.expenses; g marketing.agencies; k marketing.kinds; x jsonb; v_old jsonb; v_n integer;
begin
  if jsonb_typeof(d) <> 'object' then raise exception 'Unknown details' using errcode = '22023'; end if;
  perform marketing.simple_open();
  if p_what = 'campaign' then
    if d - array['name', 'offer', 'branch_ids', 'start', 'end', 'key_date', 'budget', 'owner_id', 'activities', 'copy_from', 'cancelled'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    if p_id is null then
      perform marketing.need('manage');
      if marketing.simple_txt(d, 'name') is null or d ->> 'start' is null or d ->> 'end' is null then raise exception 'Write the name, the first day and the last day' using errcode = '22023'; end if;
      if (d ->> 'end')::date < (d ->> 'start')::date then raise exception 'The last day is before the first day' using errcode = '22023'; end if;
      insert into marketing.campaigns (tenant_id, ref, name, offer_details, branch_ids, proposed_start, proposed_end, key_date, proposed_budget, owner_id, financial_year, brand_id)
      values (s.tenant_id, null, marketing.simple_txt(d, 'name'), marketing.simple_txt(d, 'offer'), coalesce(array(select jsonb_array_elements_text(d -> 'branch_ids'))::uuid[], '{}'), (d ->> 'start')::date, (d ->> 'end')::date, (d ->> 'key_date')::date, (d ->> 'budget')::numeric, coalesce((d ->> 'owner_id')::uuid, s.profile_id), marketing.fy_of((d ->> 'start')::date),
        case when cardinality(s.brand_ids) = 1 then s.brand_ids[1] end) returning * into c;
      if not (s.branch_ids is null or (cardinality(c.branch_ids) > 0 and c.branch_ids <@ s.branch_ids)) then raise exception 'Choose only your own stores' using errcode = '42501'; end if;
      update marketing.campaigns set status = 'live', approved_at = now(), approved_by = s.profile_id, original_budget = proposed_budget, approved_budget = proposed_budget where id = c.id returning * into c;
      v_id := c.id;
      if d ->> 'copy_from' is not null then perform marketing.simple_copy(s, (d ->> 'copy_from')::uuid, c); end if;
      for x in select value from jsonb_array_elements(coalesce(d -> 'activities', '[]')) loop perform marketing.simple_put_activity(s, c, x); end loop;
      perform marketing.simple_tell(s, c.id, array(select w.owner_id from marketing.steps w where w.campaign_id = c.id union select w.owner_id from marketing.activities w where w.campaign_id = c.id), 'You have work in ' || c.name || '. Open To Do to see it.', 'campaign:' || c.id);
    else
      select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(c.id is not null and marketing.may_plan(s, c.id)); perform marketing.simple_same(c.version, p_version);
      if coalesce((d ->> 'end')::date, c.proposed_end) < coalesce((d ->> 'start')::date, c.proposed_start) then raise exception 'The last day is before the first day' using errcode = '22023'; end if;
      v_old := jsonb_build_object('name', c.name, 'start', c.proposed_start, 'end', c.proposed_end, 'budget', c.approved_budget, 'status', c.status);
      if d ? 'branch_ids' and s.branch_ids is not null and not (array(select jsonb_array_elements_text(d -> 'branch_ids'))::uuid[] <@ (s.branch_ids || c.branch_ids)) then raise exception 'Choose only your own stores' using errcode = '42501'; end if;
      update marketing.campaigns set name = coalesce(marketing.simple_txt(d, 'name'), name), offer_details = case when d ? 'offer' then marketing.simple_txt(d, 'offer') else offer_details end, branch_ids = case when d ? 'branch_ids' then array(select jsonb_array_elements_text(d -> 'branch_ids'))::uuid[] else branch_ids end,
        proposed_start = coalesce((d ->> 'start')::date, proposed_start), proposed_end = coalesce((d ->> 'end')::date, proposed_end), key_date = case when d ? 'key_date' then (d ->> 'key_date')::date else key_date end,
        proposed_budget = case when d ? 'budget' then (d ->> 'budget')::numeric else proposed_budget end, approved_budget = case when d ? 'budget' then (d ->> 'budget')::numeric else approved_budget end, owner_id = coalesce((d ->> 'owner_id')::uuid, owner_id),
        financial_year = marketing.fy_of(coalesce((d ->> 'start')::date, proposed_start)), status = case (d ->> 'cancelled')::boolean when true then 'cancelled' when false then 'live' else status end where id = c.id;
    end if;
  elsif p_what = 'activity' then
    if p_id is null then
      select * into c from marketing.campaigns where id = (d ->> 'campaign_id')::uuid and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(c.id is not null and marketing.may_plan(s, c.id));
      v_id := marketing.simple_put_activity(s, c, d);
      perform marketing.simple_tell(s, c.id, array(select w.owner_id from marketing.steps w where w.activity_id = v_id union select w.owner_id from marketing.activities w where w.path[1] = v_id), 'You have new work in ' || c.name || '. Open To Do to see it.', 'activity:' || v_id);
    else
      select * into m from marketing.activities where id = p_id and tenant_id = s.tenant_id and parent_id is null and archived_at is null for update;
      perform marketing.simple_need(m.id is not null and marketing.simple_may(s, m.id)); perform marketing.simple_same(m.version, p_version);
      if d - array['name', 'agency_id', 'owner_id', 'due_on', 'budget', 'note'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
      v_old := jsonb_build_object('name', m.name, 'agency_id', m.agency_id, 'owner_id', m.owner_id, 'due_on', m.planned_end, 'budget', m.budget);
      update marketing.activities set name = coalesce(marketing.simple_txt(d, 'name'), name), agency_id = case when d ? 'agency_id' then (d ->> 'agency_id')::uuid else agency_id end, execution_type = case when d ->> 'agency_id' is not null then 'agency' when d ? 'agency_id' then 'internal' else execution_type end,
        owner_id = coalesce((d ->> 'owner_id')::uuid, owner_id), planned_start = case when planned_start > coalesce((d ->> 'due_on')::date, planned_end) then null else planned_start end, planned_end = coalesce((d ->> 'due_on')::date, planned_end), budget = case when d ? 'budget' then (d ->> 'budget')::numeric else budget end, description = case when d ? 'note' then marketing.simple_txt(d, 'note') else description end where id = m.id returning * into a;
      -- What is still open follows the new agency and person; what is done keeps who did it.
      update marketing.activities set agency_id = a.agency_id, execution_type = a.execution_type where path[1] = m.id and id <> m.id and archived_at is null and execution_status not in ('completed', 'cancelled') and agency_id is distinct from a.agency_id;
      if a.owner_id is distinct from m.owner_id then
        update marketing.activities set owner_id = a.owner_id where path[1] = m.id and id <> m.id and archived_at is null and execution_status not in ('completed', 'cancelled') and owner_id is not distinct from m.owner_id;
        update marketing.activities set accountable_id = a.owner_id where path[1] = m.id and id <> m.id and archived_at is null and accountable_id is not distinct from m.owner_id;
        update marketing.steps set owner_id = a.owner_id where activity_id = m.id and archived_at is null and done_at is null and owner_id is not distinct from m.owner_id;
        perform marketing.simple_tell(s, m.campaign_id, array[a.owner_id], a.name || ' is now yours. Open To Do to see it.', 'activity:' || m.id || ':' || a.version);
      end if;
    end if;
  elsif p_what = 'item' then
    if p_id is null then
      select * into m from marketing.activities where id = (d ->> 'activity_id')::uuid and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(m.id is not null and marketing.simple_may(s, m.id));
      if m.parent_id is not null then raise exception 'Add this to the activity itself' using errcode = '22023'; end if;
      -- Several names at once: one item each, with the same promise and date.
      if jsonb_typeof(d -> 'names') = 'array' then
        if jsonb_array_length(d -> 'names') > 100 then raise exception 'Add at most 100 at once' using errcode = '22023'; end if;
        for x in select value from jsonb_array_elements(d -> 'names') loop v_id := marketing.simple_put_item(s, m, null, null, (d - 'names') || jsonb_build_object('name', x)); end loop;
      end if;
      v_id := coalesce(v_id, marketing.simple_put_item(s, m, null, null, d - 'names'));
    else
      select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null;
      perform marketing.simple_need(a.id is not null and marketing.simple_may(s, a.id));
      v_old := jsonb_build_object('name', a.name, 'due_on', a.planned_end, 'owner_id', a.owner_id, 'fee', a.budget, 'outputs', (select jsonb_agg(jsonb_build_object('name', y.name, 'qty', y.approved_qty)) from marketing.deliverables y where y.activity_id = a.id and y.archived_at is null));
      v_id := marketing.simple_put_item(s, null, p_id, p_version, d - 'activity_id');
    end if;
    select * into m from marketing.activities where id = v_id;
    if m.owner_id is distinct from a.owner_id then perform marketing.simple_tell(s, m.campaign_id, array[m.owner_id], m.name || ' is now yours, until ' || to_char(m.planned_end, 'DD Mon') || '.', 'item:' || m.id || ':' || m.version); end if;
  elsif p_what = 'step' then
    if d - array['activity_id', 'title', 'owner_id', 'due_on', 'note'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    perform marketing.check_people(s.tenant_id, (d ->> 'owner_id')::uuid);
    if p_id is null then
      select * into m from marketing.activities where id = (d ->> 'activity_id')::uuid and tenant_id = s.tenant_id and archived_at is null;
      perform marketing.simple_need(m.id is not null and marketing.simple_may(s, m.id));
      if marketing.simple_txt(d, 'title') is null then raise exception 'Write what has to be done' using errcode = '22023'; end if;
      insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, note, sort_order) values (s.tenant_id, m.campaign_id, m.path[1], marketing.simple_txt(d, 'title'), coalesce((d ->> 'owner_id')::uuid, m.owner_id), coalesce((d ->> 'due_on')::date, m.planned_end), marketing.simple_txt(d, 'note'), 900) returning * into t;
      v_id := t.id;
    else
      select * into t from marketing.steps where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(t.id is not null and marketing.simple_may(s, t.activity_id)); perform marketing.simple_same(t.version, p_version);
      v_old := jsonb_build_object('title', t.title, 'owner_id', t.owner_id, 'due_on', t.due_on); e.created_by := t.owner_id;
      update marketing.steps set title = coalesce(marketing.simple_txt(d, 'title'), title), owner_id = coalesce((d ->> 'owner_id')::uuid, owner_id), due_on = coalesce((d ->> 'due_on')::date, due_on), note = case when d ? 'note' then marketing.simple_txt(d, 'note') else note end where id = t.id returning * into t;
    end if;
    if t.owner_id is distinct from e.created_by then perform marketing.simple_tell(s, t.campaign_id, array[t.owner_id], t.title, 'step:' || t.id || ':' || t.version); end if;
  elsif p_what = 'result' then
    if d - array['campaign_id', 'activity_id', 'on', 'views', 'enquiries', 'visitors', 'customers', 'sales', 'note'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    if p_id is null then
      select * into c from marketing.campaigns where id = (d ->> 'campaign_id')::uuid and tenant_id = s.tenant_id and archived_at is null;
      perform marketing.simple_need(c.id is not null and case when d ->> 'activity_id' is null then marketing.may_plan(s, c.id) else marketing.simple_may_confirm(s, (d ->> 'activity_id')::uuid) end);
      insert into marketing.results (tenant_id, campaign_id, activity_id, result_on, views, enquiries, visitors, customers, sales, note) values (s.tenant_id, c.id, (d ->> 'activity_id')::uuid, coalesce((d ->> 'on')::date, marketing.today()), coalesce((d ->> 'views')::bigint, 0), coalesce((d ->> 'enquiries')::integer, 0),
        coalesce((d ->> 'visitors')::integer, 0), coalesce((d ->> 'customers')::integer, 0), coalesce((d ->> 'sales')::numeric, 0), marketing.simple_txt(d, 'note')) returning * into r;
      v_id := r.id;
    else
      select * into r from marketing.results where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(r.id is not null and (marketing.may_plan(s, r.campaign_id) or r.created_by = s.profile_id)); perform marketing.simple_same(r.version, p_version);
      v_old := to_jsonb(r) - array['tenant_id', 'created_at', 'updated_at'];
      update marketing.results set result_on = coalesce((d ->> 'on')::date, result_on), views = coalesce((d ->> 'views')::bigint, case when d ? 'views' then 0 else views end), enquiries = coalesce((d ->> 'enquiries')::integer, case when d ? 'enquiries' then 0 else enquiries end), visitors = coalesce((d ->> 'visitors')::integer, case when d ? 'visitors' then 0 else visitors end),
        customers = coalesce((d ->> 'customers')::integer, case when d ? 'customers' then 0 else customers end), sales = coalesce((d ->> 'sales')::numeric, case when d ? 'sales' then 0 else sales end), note = case when d ? 'note' then marketing.simple_txt(d, 'note') else note end where id = r.id;
    end if;
    if coalesce((d ->> 'on')::date, marketing.today()) > marketing.today() then raise exception 'The date is in the future' using errcode = '22023'; end if;
  elsif p_what = 'spend' then
    perform marketing.need('finance');
    if d - array['campaign_id', 'activity_id', 'agency_id', 'vendor', 'title', 'amount', 'on', 'paid_on'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    if coalesce((d ->> 'paid_on')::date, marketing.today()) > marketing.today() or coalesce((d ->> 'on')::date, marketing.today()) > marketing.today() then raise exception 'The date is in the future' using errcode = '22023'; end if;
    if p_id is null then
      if marketing.simple_txt(d, 'title') is null or coalesce((d ->> 'amount')::numeric, 0) <= 0 then raise exception 'Write what it was for and the amount' using errcode = '22023'; end if;
      if d ->> 'campaign_id' is not null and not marketing.sees_campaign(s, (d ->> 'campaign_id')::uuid) then raise exception 'Choose the campaign again' using errcode = '42501'; end if;
      insert into marketing.expenses (tenant_id, ref, campaign_id, activity_id, agency_id, vendor_name, description, committed_amount, incurred_amount, incurred_on, paid_on)
      values (s.tenant_id, null, (d ->> 'campaign_id')::uuid, (d ->> 'activity_id')::uuid, (d ->> 'agency_id')::uuid, marketing.simple_txt(d, 'vendor'), marketing.simple_txt(d, 'title'), (d ->> 'amount')::numeric, (d ->> 'amount')::numeric, coalesce((d ->> 'on')::date, marketing.today()), (d ->> 'paid_on')::date) returning * into e;
      v_id := e.id;
    else
      select * into e from marketing.expenses where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(e.id is not null and (e.campaign_id is null or marketing.sees_campaign(s, e.campaign_id))); perform marketing.simple_same(e.version, p_version);
      v_old := jsonb_build_object('title', e.description, 'amount', e.incurred_amount, 'on', e.incurred_on, 'paid_on', e.paid_on);
      update marketing.expenses set description = coalesce(marketing.simple_txt(d, 'title'), description), agency_id = case when d ? 'agency_id' then (d ->> 'agency_id')::uuid else agency_id end, vendor_name = case when d ? 'vendor' then marketing.simple_txt(d, 'vendor') else vendor_name end,
        committed_amount = greatest(coalesce((d ->> 'amount')::numeric, committed_amount), 0), incurred_amount = coalesce((d ->> 'amount')::numeric, incurred_amount), incurred_on = coalesce((d ->> 'on')::date, incurred_on), paid_on = case when d ? 'paid_on' then (d ->> 'paid_on')::date else paid_on end where id = e.id;
    end if;
  elsif p_what = 'agency' then
    perform marketing.need('manage');
    if d - array['name', 'services', 'contact_person', 'phone', 'email', 'remarks', 'ended'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    if p_id is null then
      if marketing.simple_txt(d, 'name') is null then raise exception 'Write the name of the agency' using errcode = '22023'; end if;
      insert into marketing.agencies (tenant_id, ref, name, services, contact_person, phone, email, remarks, status) values (s.tenant_id, null, marketing.simple_txt(d, 'name'), marketing.simple_txt(d, 'services'), marketing.simple_txt(d, 'contact_person'), marketing.simple_txt(d, 'phone'), marketing.simple_txt(d, 'email'), marketing.simple_txt(d, 'remarks'), 'active') returning id into v_id;
    else
      select * into g from marketing.agencies where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(g.id is not null); perform marketing.simple_same(g.version, p_version);
      v_old := jsonb_build_object('name', g.name, 'phone', g.phone, 'email', g.email, 'contact_person', g.contact_person, 'status', g.status);
      update marketing.agencies set name = coalesce(marketing.simple_txt(d, 'name'), name), services = case when d ? 'services' then marketing.simple_txt(d, 'services') else services end, contact_person = case when d ? 'contact_person' then marketing.simple_txt(d, 'contact_person') else contact_person end, phone = case when d ? 'phone' then marketing.simple_txt(d, 'phone') else phone end,
        email = case when d ? 'email' then marketing.simple_txt(d, 'email') else email end, remarks = case when d ? 'remarks' then marketing.simple_txt(d, 'remarks') else remarks end, status = case when (d ->> 'ended')::boolean then 'ended' else 'active' end where id = g.id;
    end if;
  elsif p_what = 'kind' then
    perform marketing.need('settings');
    if d - array['name', 'side', 'item_word', 'per_store', 'asks_place', 'asks_visitors', 'outputs', 'steps', 'is_active'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(d -> 'steps', '[]')) y where marketing.simple_txt(y, 'title') is null or coalesce(y ->> 'from', '') not in ('start', 'key', 'end') or coalesce(y ->> 'days', '') !~ '^-?\d{1,3}$') then raise exception 'Each step needs a text and a day' using errcode = '22023'; end if;
    if p_id is null then
      insert into marketing.kinds (tenant_id, side, name, item_word, per_store, asks_place, asks_visitors, outputs, steps, sort_order) values (s.tenant_id, d ->> 'side', marketing.simple_txt(d, 'name'), coalesce(marketing.simple_txt(d, 'item_word'), 'Work'), coalesce((d ->> 'per_store')::boolean, false), coalesce((d ->> 'asks_place')::boolean, false), coalesce((d ->> 'asks_visitors')::boolean, false), coalesce(d -> 'outputs', '[]'), coalesce(d -> 'steps', '[]'), 300) returning id into v_id;
    else
      select * into k from marketing.kinds where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
      perform marketing.simple_need(k.id is not null); perform marketing.simple_same(k.version, p_version);
      v_old := jsonb_build_object('name', k.name, 'steps', k.steps, 'outputs', k.outputs, 'is_active', k.is_active);
      update marketing.kinds set name = coalesce(marketing.simple_txt(d, 'name'), name), item_word = coalesce(marketing.simple_txt(d, 'item_word'), item_word), per_store = coalesce((d ->> 'per_store')::boolean, per_store), asks_place = coalesce((d ->> 'asks_place')::boolean, asks_place), asks_visitors = coalesce((d ->> 'asks_visitors')::boolean, asks_visitors),
        outputs = coalesce(d -> 'outputs', outputs), steps = coalesce(d -> 'steps', steps), is_active = coalesce((d ->> 'is_active')::boolean, is_active) where id = k.id;
    end if;
  elsif p_what = 'reminders' then
    perform marketing.need('settings');
    insert into marketing.settings (tenant_id, reminders_enabled) values (s.tenant_id, coalesce((d ->> 'on')::boolean, false)) on conflict (tenant_id) do update set reminders_enabled = excluded.reminders_enabled;
    v_id := s.tenant_id;
  else raise exception 'Unknown record' using errcode = '22023'; end if;
  perform marketing.allow(null);
  perform marketing.audit('marketing_' || p_what || case when p_id is null then '_added' else '_changed' end, v_id, v_old, d);
  return v_id;
exception when unique_violation then raise exception 'This name is already in the list' using errcode = '23505';
end $$;

-- What happened with one item: how much came, done, a problem, cancelled, or open again.
create function public.marketing_simple_progress(p_id uuid, p_version integer, p_action text, p_data jsonb default '{}') returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; x jsonb; v_note text := marketing.simple_txt(p_data, 'note'); v_on date := coalesce((p_data ->> 'on')::date, marketing.today()); v_short text; v_version integer;
begin
  select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null and child_count = 0 for update;
  perform marketing.simple_need(a.id is not null and case when p_action in ('cancel', 'reopen') then marketing.simple_may(s, a.id) else marketing.simple_may_confirm(s, a.id) end);
  perform marketing.simple_same(a.version, p_version);
  if a.execution_status in ('completed', 'cancelled') and p_action <> 'reopen' then raise exception 'This is already finished. Open it again to change it.' using errcode = '22023'; end if;
  perform marketing.simple_open();
  for x in select value from jsonb_array_elements(coalesce(p_data -> 'outputs', '[]')) loop
    if coalesce((x ->> 'done')::numeric, 0) < 0 then raise exception 'A number cannot be below zero' using errcode = '22023'; end if;
    update marketing.deliverables set delivered_qty = coalesce((x ->> 'done')::numeric, 0), accepted_qty = coalesce((x ->> 'done')::numeric, 0), rejected_qty = 0 where id = (x ->> 'id')::uuid and activity_id = a.id and archived_at is null;
    if not found then raise exception 'This line was removed. Open it again.' using errcode = 'PT409'; end if;
  end loop;
  if p_action = 'save' then
    update marketing.activities set execution_status = case when execution_status = 'blocked' then 'blocked' else 'in_progress' end, actual_start = coalesce(actual_start, marketing.today()) where id = a.id;
  elsif p_action = 'done' then
    if v_on > marketing.today() then raise exception 'The date is in the future' using errcode = '22023'; end if;
    select string_agg(trim_scale(d.delivered_qty) || ' of ' || trim_scale(d.approved_qty) || ' ' || d.name, ', ') into v_short from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null and d.delivered_qty < d.approved_qty;
    if v_short is not null and v_note is null then raise exception 'Only % received. Write why, then it can be closed.', v_short using errcode = '22023'; end if;
    if v_note is null and not exists (select 1 from marketing.evidence e where e.activity_id = a.id and e.archived_at is null) then raise exception 'Add a photo, a link or a note as proof' using errcode = '22023'; end if;
    update marketing.activities set execution_status = 'completed', actual_start = least(coalesce(actual_start, v_on), v_on), actual_end = v_on, remarks = v_note, blocker = null where id = a.id;
  elsif p_action = 'problem' then
    if v_note is null then raise exception 'Write what the problem is' using errcode = '22023'; end if;
    update marketing.activities set execution_status = 'blocked', blocker = v_note where id = a.id;
    perform marketing.notify(s.tenant_id, array_remove(array[a.owner_id, a.accountable_id, (select c.owner_id from marketing.campaigns c where c.id = a.campaign_id)], s.profile_id), 'Problem: ' || a.name, v_note, '/marketing/campaigns/' || a.id, a.id, 'simple:problem:' || a.id || ':' || a.version, 'high');
  elsif p_action = 'solved' then update marketing.activities set execution_status = 'in_progress', blocker = null where id = a.id;
  elsif p_action = 'cancel' then
    if v_note is null then raise exception 'Write why it will not happen' using errcode = '22023'; end if;
    update marketing.activities set execution_status = 'cancelled', cancel_reason = v_note where id = a.id;
  elsif p_action = 'reopen' then update marketing.activities set execution_status = 'in_progress', actual_end = null, cancel_reason = null where id = a.id;
  else raise exception 'Unknown action' using errcode = '22023'; end if;
  perform marketing.allow(null);
  perform marketing.audit('marketing_item_' || p_action, a.id, jsonb_build_object('status', a.execution_status), p_data);
  select version into v_version from marketing.activities where id = a.id;
  return v_version;
end $$;

-- A photo, file or link that shows the work. The file is uploaded first, to the private folder of its item.
create function public.marketing_simple_proof(p_item uuid, p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; o storage.objects; v_path text := marketing.simple_txt(p_data, 'path'); v_url text := marketing.simple_txt(p_data, 'url'); v_id uuid := gen_random_uuid();
begin
  select * into a from marketing.activities where id = p_item and tenant_id = s.tenant_id and archived_at is null;
  perform marketing.simple_need(a.id is not null and marketing.simple_may_confirm(s, a.id));
  if v_path is not null then
    -- The stored file says what it is; what the screen says about it is not trusted.
    select * into o from storage.objects where bucket_id = 'marketing-evidence' and name = v_path;
    if o.id is null or o.owner_id is distinct from auth.uid()::text or (storage.foldername(v_path))[2] <> 'activity' or (storage.foldername(v_path))[3] <> a.id::text then raise exception 'Upload the file first' using errcode = '22023'; end if;
    if not (o.metadata ->> 'mimetype') = any ((select allowed_mime_types from storage.buckets where id = 'marketing-evidence')::text[]) or coalesce((o.metadata ->> 'size')::bigint, 0) not between 1 and 52428800 then raise exception 'This file type or size is not allowed' using errcode = '22023'; end if;
  else
    if v_url !~ '^https?://' then v_url := 'https://' || v_url; end if;
    if coalesce(v_url, '') !~ '^https?://[^\s]+\.[^\s]+$' then raise exception 'This is not a link' using errcode = '22023'; end if;
  end if;
  insert into marketing.evidence (id, tenant_id, campaign_id, activity_id, audience, category, title, kind, storage_path, url, file_name, mime_type, size_bytes)
  values (v_id, s.tenant_id, a.campaign_id, a.id, 'work', 'other', marketing.simple_txt(p_data, 'title'), case when v_path is null then 'link' else 'file' end, v_path, v_url,
    case when v_path is not null then left(regexp_replace(coalesce(p_data ->> 'file_name', 'file'), '[\\/:*?"<>|[:cntrl:]]', '_', 'g'), 200) end, o.metadata ->> 'mimetype', (o.metadata ->> 'size')::bigint);
  perform marketing.audit('marketing_proof_added', v_id, null, jsonb_build_object('item', a.id));
  return v_id;
end $$;

create function public.marketing_simple_tick(p_id uuid, p_done boolean) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); t marketing.steps;
begin
  select * into t from marketing.steps where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  perform marketing.simple_need(t.id is not null and (t.owner_id = s.profile_id or marketing.simple_may(s, t.activity_id)));
  if (t.done_at is not null) = p_done then return; end if;
  update marketing.steps set done_at = case when p_done then now() end, done_by = case when p_done then s.profile_id end where id = t.id;
  perform marketing.audit(case when p_done then 'marketing_step_done' else 'marketing_step_reopened' end, t.id, null, jsonb_build_object('title', t.title));
end $$;

create function public.marketing_simple_remove(p_what text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_ids uuid[]; v_name text;
begin
  perform marketing.simple_open();
  if p_what = 'campaign' then
    perform marketing.simple_need(marketing.may_plan(s, p_id));
    if exists (select 1 from marketing.expenses where campaign_id = p_id and archived_at is null) or exists (select 1 from marketing.results where campaign_id = p_id and archived_at is null) or exists (select 1 from marketing.v_items where campaign_id = p_id and (is_done or delivered > 0)) then
      raise exception 'Work, spend or results are already entered here. Cancel the campaign instead, so they are kept.' using errcode = '22023'; end if;
    update marketing.campaigns set archived_at = now() where id = p_id and tenant_id = s.tenant_id and archived_at is null returning name into v_name;
  elsif p_what in ('activity', 'item') then
    perform marketing.simple_need(marketing.simple_may(s, p_id));
    v_ids := array(select id from marketing.activities where path @> array[p_id] and archived_at is null);
    if exists (select 1 from marketing.expenses where activity_id = any (v_ids) and archived_at is null) or exists (select 1 from marketing.results where activity_id = any (v_ids) and archived_at is null) or exists (select 1 from marketing.v_items where id = any (v_ids) and (is_done or delivered > 0)) then
      raise exception 'Something is already done, spent or entered here, so it is kept.' using errcode = '22023'; end if;
    select name into v_name from marketing.activities where id = p_id;
    update marketing.steps set archived_at = now() where activity_id = any (v_ids) and archived_at is null;
    update marketing.activities set archived_at = now() where id = any (v_ids) and id <> p_id; update marketing.activities set archived_at = now() where id = p_id;
  elsif p_what = 'step' then
    perform marketing.simple_need((select marketing.simple_may(s, t.activity_id) from marketing.steps t where t.id = p_id and t.tenant_id = s.tenant_id));
    update marketing.steps set archived_at = now() where id = p_id and archived_at is null returning title into v_name;
  elsif p_what = 'result' then
    perform marketing.simple_need((select marketing.may_plan(s, r.campaign_id) or r.created_by = s.profile_id from marketing.results r where r.id = p_id and r.tenant_id = s.tenant_id));
    update marketing.results set archived_at = now() where id = p_id and archived_at is null;
  elsif p_what = 'spend' then
    perform marketing.need('finance');
    perform marketing.simple_need((select e.campaign_id is null or marketing.sees_campaign(s, e.campaign_id) from marketing.expenses e where e.id = p_id and e.tenant_id = s.tenant_id));
    update marketing.expenses set archived_at = now() where id = p_id and archived_at is null returning description into v_name;
  else raise exception 'Unknown record' using errcode = '22023'; end if;
  perform marketing.allow(null);
  perform marketing.audit('marketing_' || p_what || '_removed', p_id, jsonb_build_object('name', v_name), null);
end $$;

-- For a company that has no Marketing yet.
create function public.marketing_simple_setup() returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  perform marketing.need('settings');
  perform marketing.seed_defaults(s.tenant_id); perform marketing.seed_kinds(s.tenant_id);
  perform marketing.audit('marketing_set_up', null, null, '{}');
end $$;

-- 6. Reminders: one short message a day to each person, not one per item. Same job and same switch as before.
create or replace function marketing.run_reminders(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t marketing.settings; v_now timestamp := p_now at time zone 'Asia/Kolkata'; v_today date := v_now::date; x record; n integer := 0;
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if v_now::time < time '09:00' then return jsonb_build_object('alerts', 0); end if;
  for t in select * from marketing.settings where reminders_enabled loop
    for x in with w as (
        select i.owner_id, i.due_on from marketing.v_items i join marketing.campaigns c on c.id = i.campaign_id and c.status not in ('closed', 'cancelled') where i.tenant_id = t.tenant_id and not i.is_done
        union all select m.owner_id, m.due_on from marketing.v_waiting m where m.tenant_id = t.tenant_id
        union all select y.owner_id, y.due_on from marketing.steps y join marketing.campaigns c on c.id = y.campaign_id and c.status not in ('closed', 'cancelled') and c.archived_at is null join marketing.activities a on a.id = y.activity_id and a.archived_at is null and a.execution_status <> 'cancelled'
          where y.tenant_id = t.tenant_id and y.archived_at is null and y.done_at is null)
      select w.owner_id, count(*) filter (where w.due_on < v_today) as late, count(*) filter (where w.due_on = v_today) as today, count(*) filter (where w.due_on = v_today + 1) as tomorrow from w where w.owner_id is not null and w.due_on <= v_today + 1 group by w.owner_id loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Your marketing work today', concat_ws(', ', case when x.late > 0 then x.late || ' late' end, case when x.today > 0 then x.today || ' due today' end, case when x.tomorrow > 0 then x.tomorrow || ' due tomorrow' end) || '.', '/marketing/todo', x.owner_id, 'simple:day:' || x.owner_id || ':' || v_today, case when x.late > 0 then 'high' else 'medium' end);
    end loop;
    -- The person in charge of a campaign hears what is late in it, whoever it belongs to.
    for x in select c.id, c.name, c.owner_id, count(*) as late from marketing.v_items i join marketing.campaigns c on c.id = i.campaign_id and c.status not in ('closed', 'cancelled') where i.tenant_id = t.tenant_id and i.is_late and i.owner_id is distinct from c.owner_id group by c.id, c.name, c.owner_id loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Late in ' || x.name, x.late || case when x.late = 1 then ' thing is late.' else ' things are late.' end, '/marketing/campaigns/' || x.id, x.id, 'simple:late:' || x.id || ':' || v_today, 'high');
    end loop;
  end loop;
  return jsonb_build_object('alerts', n);
end $$;

-- 7. Who may call what -------------------------------------------------------------------------------------------------------
do $$ declare f record; begin
  revoke all on all functions in schema marketing from public, anon, authenticated, service_role;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'marketing\_simple\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
notify pgrst, 'reload schema';
