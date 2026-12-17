-- 0573: Marketing, part 1 of 4: the section, its permissions, its tables and the rules the tables keep.
--
-- Everything lives in the private schema `marketing` (like `customer`): no table is granted to a browser role, so the
-- only way in is the audited public.marketing_* functions of 0574 and 0575. Approved plans, budgets, quantities and
-- reports are protected by triggers here, so no write path can change them silently.
-- docs/architecture/marketing.md describes the module.

-- 1. The section and its permissions ----------------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('marketing.view', 'module', 'marketing', '{super_admin,admin,manager}', 1500),
('marketing.view_all', 'action', null, '{super_admin,admin}', 1510),
('marketing.manage', 'action', null, '{super_admin,admin}', 1520),
('marketing.approve', 'action', null, '{super_admin,admin}', 1530),
('marketing.verify', 'action', null, '{super_admin,admin}', 1540),
('marketing.finance', 'action', null, '{super_admin,admin}', 1550),
('marketing.meetings', 'action', null, '{super_admin,admin}', 1560),
('marketing.export', 'action', null, '{super_admin,admin}', 1570),
('marketing.settings', 'action', null, '{super_admin}', 1580);
-- permission-catalog:end

do $$ declare d text; begin
  d := pg_get_functiondef('public.default_section_availability()'::regprocedure);
  if position('''marketing''' in d) = 0 then
    if position('''home'', true,' in d) = 0 then raise exception '0573: default_section_availability has changed'; end if;
    execute replace(d, '''home'', true,', '''marketing'', true, ''home'', true,');
  end if;
  d := pg_get_functiondef('public.validated_section_availability(jsonb)'::regprocedure);
  if position('''marketing''' in d) = 0 then
    if position('''sales_recording''' in d) = 0 then raise exception '0573: validated_section_availability has changed'; end if;
    execute replace(d, '''sales_recording''', '''sales_recording'',''marketing''');
  end if;
end $$;

-- Marketing alerts use the existing notification tables. Only the two allow-lists grow.
alter table public.notification_events drop constraint notification_events_source_module_check;
alter table public.notification_events add constraint notification_events_source_module_check
  check (source_module = any (array['tasks', 'forms', 'fms', 'crm', 'system', 'marketing']));
do $$ declare v_def text; begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'notification_events_event_type_check' and conrelid = 'public.notification_events'::regclass;
  if v_def is null or position('''followup_completed''::text' in v_def) = 0 then raise exception '0573: notification event types have changed'; end if;
  alter table public.notification_events drop constraint notification_events_event_type_check;
  execute 'alter table public.notification_events add constraint notification_events_event_type_check '
    || replace(v_def, '''followup_completed''::text', '''followup_completed''::text, ''marketing_alert''::text');
end $$;

create schema marketing;
revoke all on schema marketing from public, anon, authenticated;
comment on schema marketing is 'Migration 0573: Marketing plans, campaigns, activities, agencies, reports, money and results. Reached only through public.marketing_* functions.';

-- 2. Master data ------------------------------------------------------------------------------------------------------
create table marketing.settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  due_soon_days integer not null default 2 check (due_soon_days between 0 and 30),
  escalate_manager_days integer not null default 1 check (escalate_manager_days between 0 and 60),
  escalate_mis_days integer not null default 3 check (escalate_mis_days between 0 and 60),
  escalate_cmo_days integer not null default 5 check (escalate_cmo_days between 0 and 60),
  mis_profile_id uuid references public.user_profiles(id),
  cmo_profile_id uuid references public.user_profiles(id),
  approval_reminder_days integer not null default 2 check (approval_reminder_days between 1 and 30),
  contract_renewal_days integer not null default 30 check (contract_renewal_days between 1 and 180),
  payment_due_days integer not null default 5 check (payment_due_days between 0 and 60),
  budget_alert_percent integer not null default 90 check (budget_alert_percent between 1 and 200),
  performance_days integer[] not null default '{7,15,30}',
  attribution_window_days integer not null default 30 check (attribution_window_days between 0 and 365),
  routine_activity_limit numeric(14,2) not null default 0 check (routine_activity_limit >= 0),
  allow_self_approval boolean not null default false,
  scorecard_weights jsonb not null default '{"delivery":25,"timeliness":20,"quality":20,"performance":20,"responsiveness":10,"commercial_value":5}',
  reminders_enabled boolean not null default false,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now()
);

create table marketing.lookups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('brand', 'channel', 'campaign_category', 'agency_type', 'evidence_category')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  code text not null check (code ~ '^[a-z0-9_]{1,40}$'),
  sort_order integer not null default 100,
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, kind, code)
);

create table marketing.report_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  code text not null check (code ~ '^[a-z0-9_]{1,60}$'),
  description text,
  min_evidence integer not null default 1 check (min_evidence between 0 and 50),
  approval_required boolean not null default false,
  draft_schema jsonb not null default '{"sections":[]}' check (jsonb_typeof(draft_schema) = 'object'),
  published_version integer,
  is_default boolean not null default false,
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, code)
);
create unique index report_templates_default_idx on marketing.report_templates (tenant_id) where is_default and archived_at is null;

create table marketing.report_template_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  template_id uuid not null, version_no integer not null check (version_no > 0),
  schema jsonb not null, min_evidence integer not null, approval_required boolean not null,
  published_by uuid references public.user_profiles(id), published_at timestamptz not null default now(),
  unique (tenant_id, id), unique (template_id, version_no),
  foreign key (tenant_id, template_id) references marketing.report_templates (tenant_id, id)
);

create table marketing.workstreams (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  code text not null check (code ~ '^[a-z0-9_]{1,60}$'),
  description text,
  channel_id uuid, brand_id uuid, template_id uuid,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, code),
  foreign key (tenant_id, channel_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, template_id) references marketing.report_templates (tenant_id, id)
);

create table marketing.activity_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  workstream_id uuid not null, channel_id uuid, template_id uuid,
  requires_performance boolean not null default true,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, workstream_id) references marketing.workstreams (tenant_id, id),
  foreign key (tenant_id, channel_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, template_id) references marketing.report_templates (tenant_id, id)
);
create unique index activity_types_name_idx on marketing.activity_types (tenant_id, workstream_id, lower(btrim(name))) where archived_at is null;

create table marketing.kpis (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]{1,60}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text,
  category text not null check (category in ('operational', 'business', 'financial', 'engagement', 'acquisition', 'retention', 'agency')),
  unit text not null default 'number' check (unit in ('number', 'currency', 'percent', 'ratio', 'days')),
  aggregation text not null default 'sum' check (aggregation in ('sum', 'unique', 'latest', 'min', 'max', 'weighted_average', 'ratio', 'none')),
  -- For ratio: numerator / denominator x multiplier. For weighted_average: weight_key is the KPI it is weighted by.
  numerator_key text, denominator_key text, weight_key text, multiplier numeric not null default 1,
  is_cumulative boolean not null default true,
  target_direction text not null default 'higher' check (target_direction in ('higher', 'lower')),
  data_source text, calculation text,
  evidence_required boolean not null default false,
  verification_required boolean not null default true,
  reporting_frequency text not null default 'checkpoint' check (reporting_frequency in ('checkpoint', 'weekly', 'monthly', 'once')),
  workstream_ids uuid[] not null default '{}',
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, key),
  check (aggregation <> 'ratio' or (numerator_key is not null and denominator_key is not null)),
  check (aggregation <> 'weighted_average' or weight_key is not null)
);

create table marketing.approval_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  category text not null check (category in ('campaign_concept', 'campaign_plan', 'campaign_budget', 'agency_proposal', 'activity_plan', 'influencer_selection',
    'agency_commercials', 'creative_concept', 'final_creative', 'additional_scope', 'additional_expense', 'completion_report', 'performance_report', 'campaign_closure')),
  -- One approver per level; an empty list means anyone with marketing.approve.
  approver_ids uuid[] not null default '{}' check (cardinality(approver_ids) <= 4),
  -- Needed before a campaign goes live (concept, budget and creative only: the plan is always needed).
  required_for_live boolean not null default false,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, category)
);

-- A person with rows here sees only those brands (and what is shared). No rows: every brand.
create table marketing.brand_access (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  brand_id uuid not null,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  primary key (user_profile_id, brand_id),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id) on delete cascade
);

create table marketing.counters (tenant_id uuid not null references public.tenants(id) on delete cascade, prefix text not null, last_no integer not null default 0, primary key (tenant_id, prefix));

-- 3. Agencies and influencers -----------------------------------------------------------------------------------------
create table marketing.agencies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  agency_type_id uuid,
  brand_ids uuid[] not null default '{}', workstream_ids uuid[] not null default '{}', cities text[] not null default '{}',
  services text, contact_person text, phone text, email text,
  relationship_owner_id uuid references public.user_profiles(id),
  contract_start date, contract_end date, renewal_date date,
  monthly_retainer numeric(14,2) check (monthly_retainer >= 0), commercials text, payment_terms text,
  scope_of_work text, service_levels text, remarks text,
  status text not null default 'draft' check (status in ('draft', 'active', 'on_hold', 'ended')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  check (contract_end is null or contract_start is null or contract_end >= contract_start),
  foreign key (tenant_id, agency_type_id) references marketing.lookups (tenant_id, id)
);
create unique index agencies_name_idx on marketing.agencies (tenant_id, lower(btrim(name))) where archived_at is null;

create table marketing.influencers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  instagram_handle text check (instagram_handle is null or instagram_handle ~ '^[a-z0-9._]{1,60}$'),
  profile_links text[] not null default '{}',
  city text, content_category text, audience_demographics text,
  followers bigint check (followers >= 0), average_views bigint check (average_views >= 0), engagement_rate numeric(7,3) check (engagement_rate >= 0),
  agency_id uuid, contact_details text, remarks text,
  status text not null default 'active' check (status in ('prospect', 'active', 'paused', 'do_not_use')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
-- One master profile per person: a repeat collaboration reuses it.
create unique index influencers_handle_idx on marketing.influencers (tenant_id, instagram_handle) where instagram_handle is not null and archived_at is null;

-- 4. Plans and campaigns ----------------------------------------------------------------------------------------------
create table marketing.campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  -- 'ongoing' is recurring marketing work outside a campaign (monthly Instagram, SEO, Google Business Profile).
  kind text not null default 'campaign' check (kind in ('campaign', 'ongoing')),
  is_template boolean not null default false,
  -- No brand: a shared campaign. Its expenses are split by explicit allocation.
  brand_id uuid, category_id uuid, description text,
  financial_year integer not null check (financial_year between 2000 and 2100),
  campaign_month date check (extract(day from campaign_month) = 1),
  proposed_start date, proposed_end date, actual_start date, actual_end date,
  reach text not null default 'branches' check (reach in ('branches', 'cities', 'nationwide', 'segment')),
  branch_ids uuid[] not null default '{}', cities text[] not null default '{}',
  target_audience text, customer_segment text, customer_insight text, customer_motivation text,
  objective text, proposition text, offer_details text, product_focus text,
  owner_id uuid references public.user_profiles(id), accountable_id uuid references public.user_profiles(id),
  proposed_budget numeric(14,2) check (proposed_budget >= 0),
  original_budget numeric(14,2) check (original_budget >= 0), approved_budget numeric(14,2) check (approved_budget >= 0),
  expected_leads integer check (expected_leads >= 0), expected_qualified integer check (expected_qualified >= 0),
  expected_appointments integer check (expected_appointments >= 0), expected_footfall integer check (expected_footfall >= 0),
  expected_new_customers integer check (expected_new_customers >= 0), expected_sales numeric(14,2) check (expected_sales >= 0),
  commercial_feasibility text, inventory_readiness text, risks text, dependencies text,
  review_dates date[] not null default '{}', management_remarks text,
  learnings text, recommendations text,
  -- Entered by Finance with its source. Without it there is no ROI, and none is shown.
  contribution_profit numeric(14,2), contribution_note text,
  status text not null default 'draft' check (status in ('draft', 'planning', 'awaiting_approval', 'approved', 'scheduled', 'live', 'on_hold',
    'execution_completed', 'awaiting_performance', 'awaiting_final_review', 'closed', 'cancelled')),
  held_from text, approved_at timestamptz, approved_by uuid references public.user_profiles(id),
  completion_exceptions text, closed_at timestamptz, settlement_open boolean not null default false,
  check (contribution_profit is null or nullif(btrim(contribution_note), '') is not null),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  check (proposed_end is null or proposed_start is null or proposed_end >= proposed_start),
  check (actual_end is null or actual_start is null or actual_end >= actual_start),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, category_id) references marketing.lookups (tenant_id, id)
);
create index campaigns_list_idx on marketing.campaigns (tenant_id, financial_year, status) where archived_at is null;
create index campaigns_branches_idx on marketing.campaigns using gin (branch_ids);

create table marketing.plan_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  financial_year integer not null check (financial_year between 2000 and 2100),
  month integer not null check (month between 1 and 12),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  brand_id uuid, category_id uuid, branch_ids uuid[] not null default '{}',
  estimated_budget numeric(14,2) check (estimated_budget >= 0),
  proposed_workstream_ids uuid[] not null default '{}', proposed_agency_ids uuid[] not null default '{}',
  proposed_activities text, expected_results text,
  planning_progress integer not null default 0 check (planning_progress between 0 and 100),
  -- The monthly brainstorming record.
  brainstormed_on date, concept text, customer_motivation text, visit_reason text, offer text, commercial_feasibility text, margin_inventory text, strategy text,
  expected_leads integer check (expected_leads >= 0), expected_appointments integer check (expected_appointments >= 0),
  expected_footfall integer check (expected_footfall >= 0), expected_revenue numeric(14,2) check (expected_revenue >= 0),
  decisions text,
  approval_status text not null default 'not_requested' check (approval_status in ('not_requested', 'pending', 'approved', 'rejected', 'correction')),
  campaign_id uuid,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, category_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id)
);
create unique index plan_items_campaign_idx on marketing.plan_items (campaign_id) where campaign_id is not null;
create index plan_items_year_idx on marketing.plan_items (tenant_id, financial_year, month);

-- 5. Proposals, activities and deliverables ---------------------------------------------------------------------------
create table marketing.activities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  campaign_id uuid not null, parent_id uuid,
  -- Kept by trigger: ancestors and itself, the number of live children, the campaign's brand.
  path uuid[] not null default '{}', child_count integer not null default 0, brand_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  description text, objective text,
  channel_id uuid, also_channel_ids uuid[] not null default '{}', workstream_id uuid, activity_type_id uuid,
  branch_id uuid, city text,
  agency_id uuid, agency_contact text,
  execution_type text not null default 'internal' check (execution_type in ('internal', 'agency', 'vendor', 'freelancer', 'internal_and_agency')),
  owner_id uuid references public.user_profiles(id), accountable_id uuid references public.user_profiles(id),
  planned_start date, planned_end date, actual_start date, actual_end date,
  -- The deadline first approved; planned_end moves only through an approved change.
  approved_end date,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  frequency text not null default 'once' check (frequency in ('once', 'weekly', 'fortnightly', 'monthly', 'quarterly')),
  repeated_from uuid,
  budget numeric(14,2) check (budget >= 0), original_budget numeric(14,2) check (original_budget >= 0), approved_budget numeric(14,2) check (approved_budget >= 0),
  risks text, blocker text, remarks text, next_action text,
  scope_status text not null default 'not_defined' check (scope_status in ('not_defined', 'awaiting_proposal', 'proposal_received', 'under_review', 'revision_requested', 'approved', 'change_requested')),
  approval_status text not null default 'not_requested' check (approval_status in ('not_requested', 'approved')),
  approved_at timestamptz, approved_by uuid references public.user_profiles(id),
  execution_status text not null default 'not_started' check (execution_status in ('not_started', 'pending', 'in_progress', 'awaiting_agency', 'awaiting_approval', 'blocked', 'submitted', 'completed', 'cancelled')),
  blocked_from text,
  requires_performance boolean not null default true,
  performance_status text not null default 'not_due' check (performance_status in ('not_applicable', 'not_due', 'partial', 'submitted', 'verified', 'final')),
  cancel_reason text, sort_order integer not null default 100,
  proposal_id uuid, proposal_group text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref), unique (campaign_id, id),
  check (parent_id is distinct from id),
  check (planned_end is null or planned_start is null or planned_end >= planned_start),
  check (actual_end is null or actual_start is null or actual_end >= actual_start),
  check (execution_status <> 'completed' or actual_end is not null),
  -- A named owner and a deadline before anything is approved for execution.
  check (approval_status <> 'approved' or (owner_id is not null and planned_end is not null)),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  -- A child always belongs to its parent's campaign.
  foreign key (campaign_id, parent_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, channel_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, workstream_id) references marketing.workstreams (tenant_id, id),
  foreign key (tenant_id, activity_type_id) references marketing.activity_types (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
create index activities_campaign_idx on marketing.activities (campaign_id, parent_id, sort_order);
create index activities_path_idx on marketing.activities using gin (path);
create index activities_due_idx on marketing.activities (tenant_id, planned_end) where archived_at is null;
create index activities_owner_idx on marketing.activities (owner_id) where archived_at is null;
create index activities_agency_idx on marketing.activities (agency_id) where archived_at is null;
create index activities_branch_idx on marketing.activities (branch_id) where archived_at is null;
-- A recurring activity makes its next occurrence once.
create unique index activities_repeat_once_idx on marketing.activities (repeated_from) where repeated_from is not null;

create table marketing.activity_dependencies (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  activity_id uuid not null, depends_on_id uuid not null,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  primary key (activity_id, depends_on_id), check (activity_id <> depends_on_id),
  foreign key (tenant_id, activity_id) references marketing.activities (tenant_id, id),
  foreign key (tenant_id, depends_on_id) references marketing.activities (tenant_id, id)
);

-- Which agencies work on a main activity, and whether their detailed plan has come.
create table marketing.agency_assignments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid not null, agency_id uuid not null,
  scope text, internal_owner_id uuid references public.user_profiles(id),
  proposal_requested_on date, proposal_due_on date, proposal_received_on date,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (proposal_due_on is null or proposal_requested_on is null or proposal_due_on >= proposal_requested_on),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
create unique index agency_assignments_once_idx on marketing.agency_assignments (activity_id, agency_id) where archived_at is null;

create table marketing.proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  campaign_id uuid not null, activity_id uuid not null, agency_id uuid not null,
  version_no integer not null default 1 check (version_no > 0), previous_id uuid references marketing.proposals(id),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  submitted_on date, timeline text, commercials numeric(14,2) check (commercials >= 0), commercial_notes text, kpi_notes text, dependencies text,
  reviewer_id uuid references public.user_profiles(id), remarks text,
  status text not null default 'draft' check (status in ('draft', 'under_review', 'pending_approval', 'revision_requested', 'approved', 'rejected', 'replaced')),
  approved_at timestamptz, converted_at timestamptz, converted_by uuid references public.user_profiles(id),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref, version_no),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
create table marketing.proposal_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  proposal_id uuid not null,
  -- Items with the same group become one activity (for example one influencer) with these deliverables.
  group_name text not null check (char_length(btrim(group_name)) between 1 and 200),
  deliverable text not null check (char_length(btrim(deliverable)) between 1 and 200),
  quantity numeric(12,2) not null default 1 check (quantity > 0), unit text not null default 'item',
  amount numeric(14,2) check (amount >= 0), starts_on date, due_on date,
  branch_id uuid, owner_id uuid references public.user_profiles(id), influencer_id uuid, notes text, sort_order integer not null default 100,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (due_on is null or starts_on is null or due_on >= starts_on),
  foreign key (tenant_id, proposal_id) references marketing.proposals (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id),
  foreign key (tenant_id, influencer_id) references marketing.influencers (tenant_id, id)
);
create index proposal_items_proposal_idx on marketing.proposal_items (proposal_id);
alter table marketing.activities add foreign key (tenant_id, proposal_id) references marketing.proposals (tenant_id, id);
-- An approved proposal makes each activity once, however often it is processed.
create unique index activities_proposal_once_idx on marketing.activities (proposal_id, lower(proposal_group)) where proposal_id is not null;

create table marketing.deliverables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  activity_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  unit text not null default 'item', is_checklist boolean not null default false,
  approved_qty numeric(12,2) not null default 1 check (approved_qty > 0),
  original_qty numeric(12,2),
  delivered_qty numeric(12,2) not null default 0 check (delivered_qty >= 0),
  accepted_qty numeric(12,2) not null default 0 check (accepted_qty >= 0),
  rejected_qty numeric(12,2) not null default 0 check (rejected_qty >= 0),
  due_on date, sort_order integer not null default 100, added_by_change uuid,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  check (accepted_qty + rejected_qty <= delivered_qty),
  foreign key (tenant_id, activity_id) references marketing.activities (tenant_id, id)
);
create index deliverables_activity_idx on marketing.deliverables (activity_id, sort_order);

-- What was agreed, version by version: the baseline and every approved change after it.
create table marketing.scope_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  activity_id uuid not null, version_no integer not null,
  kind text not null check (kind in ('baseline', 'change')),
  reason text, snapshot jsonb not null, change jsonb,
  additional_budget numeric(14,2), new_deadline date, approval_id uuid,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  unique (activity_id, version_no),
  foreign key (tenant_id, activity_id) references marketing.activities (tenant_id, id)
);

create table marketing.collaborations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  campaign_id uuid not null, activity_id uuid not null, influencer_id uuid not null,
  proposed_commercial numeric(14,2) check (proposed_commercial >= 0), approved_commercial numeric(14,2) check (approved_commercial >= 0),
  creative_brief text, content_concept text, usage_rights text, usage_rights_expiry date,
  shoot_location text, shoot_date date, publishing_date date, published_urls text[] not null default '{}',
  selection_status text not null default 'not_requested' check (selection_status in ('not_requested', 'pending', 'approved', 'rejected', 'correction')),
  commercial_status text not null default 'not_requested' check (commercial_status in ('not_requested', 'pending', 'approved', 'rejected', 'correction')),
  content_status text not null default 'not_requested' check (content_status in ('not_requested', 'pending', 'approved', 'rejected', 'correction')),
  assessment text, rating integer check (rating between 1 and 5),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, influencer_id) references marketing.influencers (tenant_id, id)
);
create unique index collaborations_activity_idx on marketing.collaborations (activity_id) where archived_at is null;
create index collaborations_influencer_idx on marketing.collaborations (influencer_id);

-- 6. Reports, evidence and KPIs ---------------------------------------------------------------------------------------
create table marketing.reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  kind text not null check (kind in ('completion', 'performance')),
  campaign_id uuid not null, activity_id uuid not null, template_version_id uuid not null,
  checkpoint_id uuid,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'under_verification', 'corrections_required', 'resubmitted', 'approved', 'finalised')),
  revision integer not null default 1,
  reported_by uuid references public.user_profiles(id),
  actual_start date, completed_on date, period_start date, period_end date,
  delay_reason text, execution_summary text, additional_expense_reason text,
  scope_fulfilled boolean, deadline_met boolean, quality_satisfactory boolean, targets_achieved boolean, repeat_activity boolean, reuse_agency boolean,
  not_completed text, additional_work text, challenges text, corrective_actions text, worked_well text, improvements text,
  owner_remarks text, mis_remarks text, cmo_remarks text,
  -- Answers to the template's own questions. Quantities, KPIs, money and dates have their own columns and tables.
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  submitted_by uuid references public.user_profiles(id), submitted_at timestamptz,
  owner_verified_by uuid references public.user_profiles(id), owner_verified_at timestamptz,
  mis_verified_by uuid references public.user_profiles(id), mis_verified_at timestamptz,
  approved_by uuid references public.user_profiles(id), approved_at timestamptz,
  correction_note text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  check (period_end is null or period_start is null or period_end >= period_start),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, template_version_id) references marketing.report_template_versions (tenant_id, id)
);
create unique index reports_one_completion_idx on marketing.reports (activity_id) where kind = 'completion' and archived_at is null;
create unique index reports_one_checkpoint_idx on marketing.reports (checkpoint_id) where checkpoint_id is not null and archived_at is null;
create index reports_activity_idx on marketing.reports (activity_id, kind);
create index reports_status_idx on marketing.reports (tenant_id, kind, status) where archived_at is null;

create table marketing.performance_checkpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  activity_id uuid not null, label text not null, due_on date not null, is_final boolean not null default false,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, activity_id) references marketing.activities (tenant_id, id)
);
create index performance_checkpoints_activity_idx on marketing.performance_checkpoints (activity_id, due_on);
alter table marketing.reports add foreign key (tenant_id, checkpoint_id) references marketing.performance_checkpoints (tenant_id, id);

create table marketing.report_lines (
  report_id uuid not null references marketing.reports(id) on delete cascade,
  deliverable_id uuid not null references marketing.deliverables(id),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  approved_qty numeric(12,2) not null,
  delivered_qty numeric(12,2) not null default 0 check (delivered_qty >= 0),
  accepted_qty numeric(12,2) not null default 0 check (accepted_qty >= 0),
  rejected_qty numeric(12,2) not null default 0 check (rejected_qty >= 0),
  completed_on date, variance_reason text,
  primary key (report_id, deliverable_id),
  check (accepted_qty + rejected_qty <= delivered_qty)
);

create table marketing.report_revisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  report_id uuid not null references marketing.reports(id), revision integer not null,
  action text not null, note text, snapshot jsonb not null,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now()
);
create index report_revisions_report_idx on marketing.report_revisions (report_id, created_at);

create table marketing.kpi_targets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid, kpi_id uuid not null,
  target numeric(16,4) not null check (target >= 0), original_target numeric(16,4),
  change_reason text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, kpi_id) references marketing.kpis (tenant_id, id)
);
create unique index kpi_targets_campaign_idx on marketing.kpi_targets (campaign_id, kpi_id) where activity_id is null and archived_at is null;
create unique index kpi_targets_activity_idx on marketing.kpi_targets (activity_id, kpi_id) where activity_id is not null and archived_at is null;

-- One figure from one report. An absent row or a null actual means "not reported", never zero.
create table marketing.kpi_measurements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  report_id uuid not null references marketing.reports(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid not null, kpi_id uuid not null,
  target numeric(16,4), actual numeric(18,4) check (actual >= 0),
  source text, created_at timestamptz not null default now(),
  unique (report_id, kpi_id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, kpi_id) references marketing.kpis (tenant_id, id)
);
create index kpi_measurements_activity_idx on marketing.kpi_measurements (activity_id, kpi_id);

create table marketing.evidence (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid, activity_id uuid, report_id uuid, agency_id uuid, proposal_id uuid, invoice_id uuid,
  -- 'money' files (contracts, invoices, payment proofs) are only for people who may see amounts.
  audience text not null default 'work' check (audience in ('work', 'money')),
  category text not null default 'other', title text,
  kind text not null check (kind in ('file', 'link')),
  storage_path text unique, url text check (url is null or url ~ '^https?://[^\s]+$'),
  file_name text, mime_type text, size_bytes bigint check (size_bytes > 0),
  status text not null default 'submitted' check (status in ('submitted', 'under_review', 'accepted', 'rejected')),
  version_no integer not null default 1, replaces_id uuid references marketing.evidence(id),
  reviewed_by uuid references public.user_profiles(id), reviewed_at timestamptz, rejection_reason text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check ((kind = 'file') = (storage_path is not null)), check ((kind = 'link') = (url is not null)),
  check (status <> 'rejected' or nullif(btrim(rejection_reason), '') is not null),
  check (campaign_id is not null or agency_id is not null or invoice_id is not null),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, report_id) references marketing.reports (tenant_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id),
  foreign key (tenant_id, proposal_id) references marketing.proposals (tenant_id, id)
);
create index evidence_activity_idx on marketing.evidence (activity_id, created_at desc);
create index evidence_campaign_idx on marketing.evidence (campaign_id, created_at desc);

-- 7. Money ------------------------------------------------------------------------------------------------------------
-- Yearly budgets above or beside campaigns: a brand, channel, workstream, agency or branch. Never added to campaign budgets.
create table marketing.budgets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  financial_year integer not null check (financial_year between 2000 and 2100),
  level text not null check (level in ('brand', 'channel', 'workstream', 'agency', 'branch')),
  brand_id uuid, channel_id uuid, workstream_id uuid, agency_id uuid, branch_id uuid,
  proposed numeric(14,2) not null check (proposed >= 0), original_approved numeric(14,2), approved numeric(14,2) check (approved >= 0),
  notes text, approval_status text not null default 'not_requested' check (approval_status in ('not_requested', 'pending', 'approved', 'rejected', 'correction')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (case level when 'brand' then brand_id is not null when 'channel' then channel_id is not null when 'workstream' then workstream_id is not null
    when 'agency' then agency_id is not null else branch_id is not null end),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, channel_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, workstream_id) references marketing.workstreams (tenant_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id)
);
create unique index budgets_once_idx on marketing.budgets (tenant_id, financial_year, level,
  coalesce(channel_id, workstream_id, agency_id, branch_id, brand_id), coalesce(brand_id, '00000000-0000-0000-0000-000000000000')) where archived_at is null;

create table marketing.expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  campaign_id uuid, activity_id uuid, agency_id uuid, brand_id uuid, branch_id uuid, vendor_name text,
  kind text not null default 'vendor' check (kind in ('retainer', 'campaign_fee', 'vendor', 'ad_spend', 'production', 'influencer', 'reimbursement', 'printing', 'media', 'installation', 'other')),
  description text not null check (char_length(btrim(description)) between 1 and 400),
  committed_amount numeric(14,2) not null default 0 check (committed_amount >= 0),
  incurred_amount numeric(14,2) not null default 0 check (incurred_amount >= 0),
  incurred_on date, expense_month date not null default date_trunc('month', now() at time zone 'Asia/Kolkata')::date,
  is_unplanned boolean not null default false, over_budget_reason text,
  -- 'pending' is beyond the approved budget and is not counted as spent until it is approved.
  status text not null default 'approved' check (status in ('approved', 'pending', 'rejected')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref),
  check (committed_amount > 0 or incurred_amount > 0), check (incurred_amount = 0 or incurred_on is not null),
  check (activity_id is null or campaign_id is not null),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id),
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id)
);
create index expenses_campaign_idx on marketing.expenses (campaign_id) where archived_at is null;
create index expenses_activity_idx on marketing.expenses (activity_id) where archived_at is null;
create index expenses_agency_idx on marketing.expenses (agency_id) where archived_at is null;

-- Who carries a shared expense, in percent. The rows of one expense always add up to 100.
create table marketing.expense_allocations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  expense_id uuid not null, brand_id uuid, campaign_id uuid, branch_id uuid,
  percent numeric(8,4) not null check (percent > 0 and percent <= 100),
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  foreign key (tenant_id, expense_id) references marketing.expenses (tenant_id, id) on delete cascade,
  foreign key (tenant_id, brand_id) references marketing.lookups (tenant_id, id),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id)
);
create index expense_allocations_expense_idx on marketing.expense_allocations (expense_id);
create index expense_allocations_campaign_idx on marketing.expense_allocations (campaign_id);

create table marketing.invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  expense_id uuid not null, agency_id uuid, vendor_name text,
  invoice_no text not null check (char_length(btrim(invoice_no)) between 1 and 80),
  invoice_date date not null, due_on date,
  amount numeric(14,2) not null check (amount >= 0), tax numeric(14,2) not null default 0 check (tax >= 0),
  total numeric(14,2) generated always as (amount + tax) stored,
  credit_note_for uuid references marketing.invoices(id), remarks text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), check (amount + tax > 0), check (agency_id is not null or nullif(btrim(vendor_name), '') is not null),
  foreign key (tenant_id, expense_id) references marketing.expenses (tenant_id, id),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
create unique index invoices_number_idx on marketing.invoices (tenant_id, coalesce(agency_id::text, lower(btrim(vendor_name))), lower(btrim(invoice_no))) where archived_at is null;
create index invoices_expense_idx on marketing.invoices (expense_id);
alter table marketing.evidence add foreign key (tenant_id, invoice_id) references marketing.invoices (tenant_id, id);

create table marketing.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  invoice_id uuid not null, amount numeric(14,2) not null check (amount > 0), paid_on date not null,
  mode text not null default 'bank_transfer' check (mode in ('bank_transfer', 'upi', 'cheque', 'cash', 'card', 'other')),
  reference text, remarks text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, invoice_id) references marketing.invoices (tenant_id, id)
);
create unique index payments_reference_idx on marketing.payments (invoice_id, lower(btrim(reference))) where reference is not null and archived_at is null;
create index payments_invoice_idx on marketing.payments (invoice_id);

-- 8. Results, approvals, agencies' scores and meetings ------------------------------------------------------------------
create table marketing.tracking_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid,
  kind text not null check (kind in ('utm', 'qr', 'referral')),
  code text not null check (code ~ '^[A-Za-z0-9_-]{3,60}$'), destination text check (destination is null or destination ~ '^https?://[^\s]+$'),
  utm_source text, utm_medium text, notes text,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id)
);
create unique index tracking_codes_code_idx on marketing.tracking_codes (tenant_id, lower(code));

create table marketing.attributions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, activity_id uuid, tracking_code_id uuid, branch_id uuid,
  outcome text not null check (outcome in ('lead', 'qualified_lead', 'appointment', 'store_visit', 'new_customer', 'purchase', 'repeat_purchase', 'b2b_dealer')),
  -- What was counted: a CRM client or visit code, an order number. One outcome of one subject counts once.
  subject_kind text not null check (subject_kind in ('client', 'interaction', 'order', 'external')),
  subject_key text not null check (char_length(btrim(subject_key)) between 2 and 120),
  crm_store text check (crm_store in ('main', 'v2')), client_id uuid,
  occurred_on date not null, amount numeric(14,2) check (amount >= 0),
  classification text not null default 'agency_reported' check (classification in ('directly_confirmed', 'internally_verified', 'agency_reported', 'estimated', 'unattributed')),
  source text not null default 'manual', is_primary boolean not null default true, window_exception text, remarks text,
  verified_by uuid references public.user_profiles(id), verified_at timestamptz,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id),
  foreign key (tenant_id, tracking_code_id) references marketing.tracking_codes (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id)
);
-- The primary credit for one outcome of one subject exists once, whatever the number of campaigns and channels.
create unique index attributions_primary_idx on marketing.attributions (tenant_id, outcome, upper(btrim(subject_key)),
  (case when outcome in ('lead', 'new_customer', 'b2b_dealer', 'purchase', 'repeat_purchase') then date '2000-01-01' else occurred_on end)) where is_primary and archived_at is null;
create index attributions_campaign_idx on marketing.attributions (campaign_id) where archived_at is null;

create table marketing.approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null, category text not null,
  entity text not null check (entity in ('campaign', 'plan_item', 'activity', 'proposal', 'collaboration', 'expense', 'report', 'budget')),
  entity_id uuid not null, entity_version integer not null,
  campaign_id uuid, activity_id uuid, title text not null,
  payload jsonb not null default '{}', reason text,
  level integer not null default 1, levels integer not null default 1, assigned_to uuid references public.user_profiles(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'correction', 'withdrawn')),
  requested_by uuid not null references public.user_profiles(id), requested_at timestamptz not null default now(),
  decided_by uuid references public.user_profiles(id), decided_at timestamptz, remarks text,
  unique (tenant_id, id), unique (tenant_id, ref)
);
create unique index approvals_open_once_idx on marketing.approvals (entity, entity_id, category) where status = 'pending';
create index approvals_status_idx on marketing.approvals (tenant_id, status, requested_at desc);
create index approvals_entity_idx on marketing.approvals (entity_id);

create table marketing.scorecards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  agency_id uuid not null, month date not null check (extract(day from month) = 1),
  ratings jsonb not null default '{}', calculated jsonb not null default '{}', weights jsonb not null default '{}', total numeric(6,2),
  assessment text check (assessment in ('excellent', 'good', 'satisfactory', 'needs_improvement', 'unsatisfactory')),
  remarks text, status text not null default 'draft' check (status in ('draft', 'approved')),
  approved_by uuid references public.user_profiles(id), approved_at timestamptz,
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (agency_id, month),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);
create table marketing.corrective_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  agency_id uuid not null, title text not null check (char_length(btrim(title)) between 1 and 300),
  owner_id uuid references public.user_profiles(id), due_on date, completed_on date, outcome text,
  status text not null default 'open' check (status in ('open', 'done', 'dropped')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (status <> 'done' or completed_on is not null),
  foreign key (tenant_id, agency_id) references marketing.agencies (tenant_id, id)
);

create table marketing.meetings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ref text not null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  series_id uuid, previous_id uuid references marketing.meetings(id),
  recurrence text not null default 'none' check (recurrence in ('none', 'weekly', 'fortnightly', 'monthly', 'quarterly')),
  starts_at timestamptz not null, participant_ids uuid[] not null default '{}', campaign_ids uuid[] not null default '{}',
  agenda text, discussion text, decisions text, open_decisions text, follow_up_on date,
  status text not null default 'scheduled' check (status in ('scheduled', 'held', 'cancelled')),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, ref)
);
create unique index meetings_next_once_idx on marketing.meetings (previous_id) where previous_id is not null and archived_at is null;
create index meetings_when_idx on marketing.meetings (tenant_id, starts_at);
create table marketing.meeting_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  meeting_id uuid not null, title text not null check (char_length(btrim(title)) between 1 and 200),
  owner_id uuid references public.user_profiles(id), due_on date,
  status text not null default 'open' check (status in ('open', 'done', 'dropped')),
  task_instance_id uuid unique references public.task_instances(id),
  version integer not null default 1,
  created_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles(id), updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, meeting_id) references marketing.meetings (tenant_id, id)
);
create index meeting_actions_meeting_idx on marketing.meeting_actions (meeting_id);

create table marketing.escalations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid, activity_id uuid not null, level text not null check (level in ('manager', 'mis', 'cmo')),
  deadline date not null, escalated_to uuid not null references public.user_profiles(id),
  created_at timestamptz not null default now(), resolved_at timestamptz,
  unique (activity_id, level, deadline),
  foreign key (campaign_id, activity_id) references marketing.activities (campaign_id, id)
);
create index escalations_open_idx on marketing.escalations (tenant_id, created_at desc) where resolved_at is null;

create table marketing.final_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  campaign_id uuid not null, version_no integer not null, snapshot jsonb not null, exceptions text,
  approved_by uuid references public.user_profiles(id), created_at timestamptz not null default now(),
  unique (campaign_id, version_no),
  foreign key (tenant_id, campaign_id) references marketing.campaigns (tenant_id, id)
);

-- 9. Private, always ----------------------------------------------------------------------------------------------------
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'marketing' loop
    execute format('alter table marketing.%I enable row level security', t.tablename);
    execute format('revoke all on marketing.%I from public, anon, authenticated, service_role', t.tablename);
  end loop;
end $$;

-- 10. Who is asking, and what they may see ------------------------------------------------------------------------------
create type marketing.scope as (profile_id uuid, tenant_id uuid, sees_all boolean, sees_money boolean, brand_ids uuid[], branch_ids uuid[], own_branch_ids uuid[], own_campaign_ids uuid[]);

create function marketing.can(p_action text) returns boolean language sql stable security definer set search_path = '' as $$ select public.has_permission('marketing.' || p_action) $$;

create function marketing.need(p_action text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not marketing.can(p_action) then raise exception 'You do not have permission for this in Marketing' using errcode = '42501'; end if;
end $$;

create function marketing.actor() returns public.user_profiles language plpgsql stable security definer set search_path = '' as $$
declare a public.user_profiles;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  a := public.assert_reporting_actor();
  perform public.assert_module_access('marketing');
  return a;
end $$;

create function marketing.scope() returns marketing.scope language plpgsql stable security definer set search_path = '' as $$
declare a public.user_profiles := marketing.actor(); s marketing.scope;
begin
  s.profile_id := a.id; s.tenant_id := a.tenant_id;
  s.sees_all := marketing.can('view_all');
  s.sees_money := s.sees_all or marketing.can('finance');
  select array_agg(brand_id) into s.brand_ids from marketing.brand_access where user_profile_id = a.id;
  if public.org_scope_enforced(a.tenant_id) and not public.org_has_company_scope(a.id) then s.branch_ids := public.org_scope_branch_ids(a.id, false); end if;
  -- A store manager sees the work at their own store.
  select coalesce(array_agg(b.id), '{}') into s.own_branch_ids from public.branches b
   where b.tenant_id = a.tenant_id and (b.manager_id = a.id or (a.user_role = 'manager' and b.id = a.branch_id));
  select coalesce(array_agg(c.id), '{}') into s.own_campaign_ids from marketing.campaigns c where c.tenant_id = a.tenant_id and (c.owner_id = a.id or c.accountable_id = a.id);
  return s;
end $$;

-- Arrays only and no sub-select, so the planner can put it inside every list query.
create function marketing.sees(s marketing.scope, p_tenant uuid, p_campaign uuid, p_brand uuid, p_branch uuid, p_owner uuid, p_accountable uuid) returns boolean language sql stable as $$
  select p_tenant = (s).tenant_id and (
    p_owner = (s).profile_id or p_accountable = (s).profile_id or p_campaign = any ((s).own_campaign_ids)
    or (((s).sees_all or p_branch = any ((s).own_branch_ids))
        and ((s).brand_ids is null or p_brand is null or p_brand = any ((s).brand_ids))
        and ((s).branch_ids is null or p_branch is null or p_branch = any ((s).branch_ids))))
$$;

create function marketing.sees_activity(s marketing.scope, p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select marketing.sees(s, a.tenant_id, a.campaign_id, a.brand_id, a.branch_id, a.owner_id, a.accountable_id) from marketing.activities a where a.id = p_id), false)
$$;

-- The whole campaign: its plan, budget and every activity.
create function marketing.sees_campaign(s marketing.scope, p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select c.tenant_id = s.tenant_id and (c.id = any (s.own_campaign_ids)
    or (s.sees_all and (s.brand_ids is null or c.brand_id is null or c.brand_id = any (s.brand_ids))
        and (s.branch_ids is null or cardinality(c.branch_ids) = 0 or c.branch_ids && s.branch_ids))) from marketing.campaigns c where c.id = p_id), false)
$$;

-- The campaign's name and dates, for people with work in it.
create function marketing.sees_campaign_outline(s marketing.scope, p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select marketing.sees_campaign(s, p_id) or exists (select 1 from marketing.activities a where a.campaign_id = p_id and a.archived_at is null
    and marketing.sees(s, a.tenant_id, a.campaign_id, a.brand_id, a.branch_id, a.owner_id, a.accountable_id))
$$;

-- Someone who can be given Marketing work: active, in the company, and allowed to open the section.
create function marketing.person_ok(p_tenant uuid, p_profile uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_profiles p where p.id = p_profile and p.tenant_id = p_tenant and public.org_profile_is_active(p.id))
    and public.permission_effective_for(p_profile, 'marketing.view')
$$;

create function marketing.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
-- April to March: the year the financial year starts in.
create function marketing.fy_of(p_date date) returns integer language sql immutable as $$ select extract(year from p_date)::integer - case when extract(month from p_date) < 4 then 1 else 0 end $$;

create function marketing.audit(p_action text, p_record uuid, p_old jsonb, p_new jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  select p.tenant_id, p.id, p_action, 'marketing', p_record, p_old, p_new from public.current_profile() p
$$;

create function marketing.next_ref(p_tenant uuid, p_prefix text) returns text language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into marketing.counters (tenant_id, prefix, last_no) values (p_tenant, p_prefix, 1)
  on conflict (tenant_id, prefix) do update set last_no = marketing.counters.last_no + 1 returning last_no into n;
  return p_prefix || '-' || lpad(n::text, 4, '0');
end $$;

-- A protected column changes only inside an approved action, which sets this for its own transaction.
create function marketing.allowed(p_what text) returns boolean language sql stable as $$ select coalesce(current_setting('marketing.allow', true), '') like '%|' || p_what || '|%' $$;
create function marketing.allow(p_what text) returns void language sql as $$ select set_config('marketing.allow', case when p_what is null then '' else '|' || p_what || '|' end, true) $$;

-- 11. What the tables keep true ------------------------------------------------------------------------------------------
create function marketing.touch() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select id from public.current_profile()); v_row jsonb := to_jsonb(new); v_prefix text;
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, v_me); new.updated_by := new.created_by;
    if v_row ? 'ref' and v_row ->> 'ref' is null then
      v_prefix := case tg_table_name when 'campaigns' then 'MKT-' || lpad((((v_row ->> 'financial_year')::integer) % 100)::text, 2, '0') || lpad((((v_row ->> 'financial_year')::integer + 1) % 100)::text, 2, '0')
        when 'activities' then 'ACT' when 'agencies' then 'AGY' when 'influencers' then 'INF' when 'plan_items' then 'PLN' when 'proposals' then 'PRP' when 'collaborations' then 'COL'
        when 'reports' then case when v_row ->> 'kind' = 'completion' then 'CR' else 'PR' end when 'expenses' then 'EXP' when 'meetings' then 'MOM' else upper(left(tg_table_name, 3)) end;
      new := jsonb_populate_record(new, jsonb_build_object('ref', marketing.next_ref(new.tenant_id, v_prefix)));
    end if;
  else
    if new.tenant_id <> old.tenant_id then raise exception 'A record cannot move to another company' using errcode = '42501'; end if;
    new.version := old.version + 1; new.updated_at := now(); new.updated_by := coalesce(v_me, old.updated_by); new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  return new;
end $$;
do $$ declare t record; begin
  for t in select c.table_name from information_schema.columns c where c.table_schema = 'marketing' and c.column_name = 'version' loop
    execute format('create trigger a_touch before insert or update on marketing.%I for each row execute function marketing.touch()', t.table_name);
  end loop;
end $$;

create function marketing.check_people(p_tenant uuid, variadic p_people uuid[]) returns void language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  foreach v_id in array p_people loop
    if v_id is not null and not marketing.person_ok(p_tenant, v_id) then
      select employee_name into v_name from public.user_profiles where id = v_id and tenant_id = p_tenant;
      raise exception '% cannot open Marketing. Give them the Marketing section first, or choose someone else.', coalesce(v_name, 'This person') using errcode = '22023';
    end if;
  end loop;
end $$;
create function marketing.check_branches(p_tenant uuid, p_branches uuid[]) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from unnest(p_branches) b(id) where not exists (select 1 from public.branches x where x.id = b.id and x.tenant_id = p_tenant)) then
    raise exception 'Choose stores of this company' using errcode = '22023';
  end if;
end $$;
create function marketing.lookup_is(p_tenant uuid, p_id uuid, p_kind text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_id is not null and not exists (select 1 from marketing.lookups where id = p_id and tenant_id = p_tenant and kind = p_kind) then
    raise exception 'That is not a %', replace(p_kind, '_', ' ') using errcode = '22023';
  end if;
end $$;

create function marketing.guard_campaign() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform marketing.lookup_is(new.tenant_id, new.brand_id, 'brand'); perform marketing.lookup_is(new.tenant_id, new.category_id, 'campaign_category');
  perform marketing.check_branches(new.tenant_id, new.branch_ids);
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.approved_budget is not null or new.approved_at is not null then raise exception 'A new campaign starts as a draft' using errcode = '22023'; end if;
    perform marketing.check_people(new.tenant_id, new.owner_id, new.accountable_id);
    return new;
  end if;
  if new.owner_id is distinct from old.owner_id then perform marketing.check_people(new.tenant_id, new.owner_id); end if;
  if new.accountable_id is distinct from old.accountable_id then perform marketing.check_people(new.tenant_id, new.accountable_id); end if;
  if not marketing.allowed('campaign_flow') then
    if (new.status, new.approved_budget, new.original_budget, new.approved_at, new.closed_at, new.actual_start, new.actual_end)
       is distinct from (old.status, old.approved_budget, old.original_budget, old.approved_at, old.closed_at, old.actual_start, old.actual_end) then
      raise exception 'Use the campaign''s actions to change its status, dates of execution or approved budget' using errcode = '42501';
    end if;
    if old.status in ('closed', 'cancelled') then raise exception 'This campaign is %. Reopen it first.', old.status using errcode = '42501'; end if;
    if old.status in ('awaiting_approval', 'awaiting_final_review') then raise exception 'This campaign is waiting for approval. Withdraw the request to change it.' using errcode = '42501'; end if;
    if old.approved_at is not null and (new.name, new.brand_id, new.proposed_start, new.proposed_end, new.reach, new.branch_ids, new.cities, new.objective, new.proposition, new.offer_details, new.proposed_budget,
         new.expected_leads, new.expected_qualified, new.expected_appointments, new.expected_footfall, new.expected_new_customers, new.expected_sales, new.financial_year, new.kind)
       is distinct from (old.name, old.brand_id, old.proposed_start, old.proposed_end, old.reach, old.branch_ids, old.cities, old.objective, old.proposition, old.offer_details, old.proposed_budget,
         old.expected_leads, old.expected_qualified, old.expected_appointments, old.expected_footfall, old.expected_new_customers, old.expected_sales, old.financial_year, old.kind) then
      raise exception 'This plan is approved. Request a plan change instead.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.campaigns for each row execute function marketing.guard_campaign();

create function marketing.campaign_brand_moved() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_allow text := current_setting('marketing.allow', true);
begin
  perform marketing.allow('activity_flow');
  update marketing.activities set brand_id = new.brand_id where campaign_id = new.id and brand_id is distinct from new.brand_id;
  perform set_config('marketing.allow', coalesce(v_allow, ''), true);
  return null;
end $$;
create trigger c_brand after update of brand_id on marketing.campaigns for each row when (new.brand_id is distinct from old.brand_id) execute function marketing.campaign_brand_moved();

create function marketing.guard_activity() returns trigger language plpgsql security definer set search_path = '' as $$
declare c marketing.campaigns; p marketing.activities;
begin
  select * into c from marketing.campaigns where id = new.campaign_id;
  if tg_op = 'INSERT' then
    if c.status in ('closed', 'cancelled') then raise exception 'This campaign is %', c.status using errcode = '42501'; end if;
    if not marketing.allowed('activity_flow') and (new.approval_status <> 'not_requested' or new.execution_status <> 'not_started' or new.approved_budget is not null) then
      raise exception 'A new activity starts unapproved' using errcode = '22023';
    end if;
    if new.activity_type_id is not null then
      select coalesce(new.workstream_id, t.workstream_id), coalesce(new.channel_id, t.channel_id) into new.workstream_id, new.channel_id from marketing.activity_types t where t.id = new.activity_type_id;
    end if;
    new.channel_id := coalesce(new.channel_id, (select w.channel_id from marketing.workstreams w where w.id = new.workstream_id));
    if not new.requires_performance and new.performance_status = 'not_due' then new.performance_status := 'not_applicable'; end if;
  elsif new.campaign_id <> old.campaign_id then raise exception 'An activity cannot move to another campaign. Duplicate it there.' using errcode = '22023';
  end if;
  new.brand_id := c.brand_id;
  perform marketing.lookup_is(new.tenant_id, new.channel_id, 'channel');
  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then perform marketing.check_people(new.tenant_id, new.owner_id); end if;
  if tg_op = 'INSERT' or new.accountable_id is distinct from old.accountable_id then perform marketing.check_people(new.tenant_id, new.accountable_id); end if;
  -- Where it sits. A trigger keeps the path, so a loop is seen here however the parent was set.
  if tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id then
    if new.parent_id is null then new.path := array[new.id];
    else
      select * into p from marketing.activities where id = new.parent_id for update;
      if p.id is null or p.campaign_id <> new.campaign_id then raise exception 'The parent activity belongs to another campaign' using errcode = '22023'; end if;
      if new.id = any (p.path) then raise exception 'An activity cannot be placed under itself or under its own sub-activity' using errcode = '22023'; end if;
      if cardinality(p.path) >= 6 then raise exception 'Activities can be at most six levels deep' using errcode = '22023'; end if;
      if p.archived_at is not null or p.execution_status = 'cancelled' then raise exception 'The parent activity is archived or cancelled' using errcode = '22023'; end if;
      if p.child_count = 0 and (p.execution_status in ('submitted', 'completed') or exists (select 1 from marketing.deliverables d where d.activity_id = p.id and d.archived_at is null)
          or exists (select 1 from marketing.reports r where r.activity_id = p.id and r.archived_at is null)) then
        raise exception '"%" has deliverables or a report of its own. Move that work into a sub-activity first, so it is not counted twice.', p.name using errcode = '22023';
      end if;
      new.path := p.path || new.id;
    end if;
  end if;
  if tg_op = 'UPDATE' and not marketing.allowed('activity_flow') then
    if (new.approval_status, new.execution_status, new.approved_budget, new.original_budget, new.approved_end, new.performance_status, new.actual_start, new.actual_end, new.child_count)
       is distinct from (old.approval_status, old.execution_status, old.approved_budget, old.original_budget, old.approved_end, old.performance_status, old.actual_start, old.actual_end, old.child_count) then
      raise exception 'Use the activity''s actions to change its status, dates of execution or approved budget' using errcode = '42501';
    end if;
    if old.execution_status in ('submitted', 'completed', 'cancelled') then raise exception 'This activity is %. Reopen it to change it.', old.execution_status using errcode = '42501'; end if;
    if c.status in ('closed', 'cancelled') then raise exception 'This campaign is %', c.status using errcode = '42501'; end if;
    if old.approval_status = 'approved' and (new.planned_end, new.budget, new.agency_id) is distinct from (old.planned_end, old.budget, old.agency_id) then
      raise exception 'The deadline, budget and agency of an approved activity change through a scope change request' using errcode = '42501';
    end if;
    if new.scope_status is distinct from old.scope_status and (old.scope_status in ('approved', 'change_requested') or new.scope_status in ('approved', 'change_requested')) then
      raise exception 'Scope is approved and changed through approvals' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.activities for each row execute function marketing.guard_activity();

create function marketing.activity_moved() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_allow text := current_setting('marketing.allow', true); v_parent uuid;
begin
  perform marketing.allow('activity_flow');
  if tg_op = 'UPDATE' and new.path is distinct from old.path then
    if exists (select 1 from marketing.activities x where x.path @> array[new.id] and cardinality(x.path) - cardinality(old.path) + cardinality(new.path) > 6) then
      raise exception 'Activities can be at most six levels deep' using errcode = '22023';
    end if;
    update marketing.activities x set path = new.path || x.path[cardinality(old.path) + 1:] where x.path @> array[new.id] and x.id <> new.id;
  end if;
  foreach v_parent in array array_remove(array[new.parent_id, case when tg_op = 'UPDATE' then old.parent_id end], null) loop
    update marketing.activities p set child_count = n.n from (select count(*)::integer n from marketing.activities x where x.parent_id = v_parent and x.archived_at is null) n
     where p.id = v_parent and p.child_count <> n.n;
  end loop;
  perform set_config('marketing.allow', coalesce(v_allow, ''), true);
  return null;
end $$;
create trigger c_tree after insert or update of parent_id, archived_at on marketing.activities for each row execute function marketing.activity_moved();

create function marketing.guard_dependency() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (with recursive up as (select new.depends_on_id as id union select d.depends_on_id from marketing.activity_dependencies d join up on d.activity_id = up.id)
             select 1 from up where id = new.activity_id) then
    raise exception 'These activities would wait for each other' using errcode = '22023';
  end if;
  if exists (select 1 from marketing.activities a join marketing.activities b on b.id = new.depends_on_id where a.id = new.activity_id and (a.path @> array[b.id] or b.path @> array[a.id])) then
    raise exception 'An activity cannot wait for its own parent or sub-activity' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger b_guard before insert on marketing.activity_dependencies for each row execute function marketing.guard_dependency();

create function marketing.guard_deliverable() returns trigger language plpgsql security definer set search_path = '' as $$
declare a marketing.activities;
begin
  select * into a from marketing.activities where id = new.activity_id;
  if tg_op = 'INSERT' then
    if a.child_count > 0 then raise exception 'This activity has sub-activities. Add the deliverable to one of them.' using errcode = '22023'; end if;
    if (a.scope_status in ('approved', 'change_requested') or a.approval_status = 'approved') and not marketing.allowed('scope_change') then
      raise exception 'This scope is approved. Request a scope change to add to it.' using errcode = '42501';
    end if;
    if new.delivered_qty + new.accepted_qty + new.rejected_qty > 0 then raise exception 'A new deliverable starts with nothing delivered' using errcode = '22023'; end if;
    new.original_qty := new.approved_qty;
  else
    if new.activity_id <> old.activity_id then raise exception 'A deliverable stays with its activity' using errcode = '22023'; end if;
    if (a.scope_status in ('approved', 'change_requested') or a.approval_status = 'approved') and (new.approved_qty, new.name, new.archived_at) is distinct from (old.approved_qty, old.name, old.archived_at)
       and not marketing.allowed('scope_change') then
      raise exception 'Approved quantities change only through an approved scope change' using errcode = '42501';
    end if;
    if a.approval_status <> 'approved' and not marketing.allowed('scope_change') then new.original_qty := new.approved_qty; else new.original_qty := old.original_qty; end if;
    if (new.accepted_qty, new.rejected_qty) is distinct from (old.accepted_qty, old.rejected_qty) and not marketing.allowed('verify') then
      raise exception 'Quantities are accepted when the completion report is verified' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.deliverables for each row execute function marketing.guard_deliverable();

create function marketing.guard_proposal() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' and not marketing.allowed('proposal_flow') then raise exception 'A new proposal starts as a draft' using errcode = '22023'; end if;
  elsif not marketing.allowed('proposal_flow') then
    if (new.status, new.version_no, new.approved_at, new.converted_at) is distinct from (old.status, old.version_no, old.approved_at, old.converted_at) then raise exception 'Use the proposal''s actions to change its status' using errcode = '42501'; end if;
    if old.status not in ('draft', 'under_review', 'revision_requested') then raise exception 'This proposal is %. Add a new version instead.', replace(old.status, '_', ' ') using errcode = '42501'; end if;
    if (new.agency_id, new.activity_id) is distinct from (old.agency_id, old.activity_id) then raise exception 'A proposal stays with its agency and main activity' using errcode = '22023'; end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.proposals for each row execute function marketing.guard_proposal();
create function marketing.guard_proposal_item() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not marketing.allowed('proposal_flow') and not exists (select 1 from marketing.proposals p where p.id = new.proposal_id and p.status in ('draft', 'under_review', 'revision_requested')) then
    raise exception 'This proposal is no longer open for changes. Add a new version instead.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.proposal_items for each row execute function marketing.guard_proposal_item();

create function marketing.guard_report() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and not marketing.allowed('report_flow') then
    if new.status <> old.status or new.revision <> old.revision then raise exception 'Use the report''s actions to change its status' using errcode = '42501'; end if;
    if old.status in ('approved', 'finalised') then raise exception 'This report is %. Reopen it with a reason to change it.', old.status using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create trigger b_guard before update on marketing.reports for each row execute function marketing.guard_report();
create function marketing.guard_report_child() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_report uuid := case when tg_op = 'DELETE' then old.report_id else new.report_id end;
begin
  if not marketing.allowed('report_flow') and exists (select 1 from marketing.reports r where r.id = v_report and r.status in ('approved', 'finalised')) then
    raise exception 'This report is approved. Reopen it with a reason to change it.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger b_guard before insert or update or delete on marketing.report_lines for each row execute function marketing.guard_report_child();
create trigger b_guard before insert or update or delete on marketing.kpi_measurements for each row execute function marketing.guard_report_child();

-- History that nobody edits, whatever the write path.
create function marketing.keep_history() returns trigger language plpgsql as $$ begin raise exception 'Approved history cannot be changed' using errcode = '42501'; end $$;
create trigger b_keep before update or delete on marketing.report_revisions for each row execute function marketing.keep_history();
create trigger b_keep before update or delete on marketing.scope_versions for each row execute function marketing.keep_history();
create trigger b_keep before update or delete on marketing.final_reports for each row execute function marketing.keep_history();
create trigger b_keep before update or delete on marketing.report_template_versions for each row execute function marketing.keep_history();

create function marketing.guard_target() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_approved boolean;
begin
  if tg_op = 'INSERT' then new.original_target := new.target; return new; end if;
  if (new.campaign_id, new.activity_id, new.kpi_id) is distinct from (old.campaign_id, old.activity_id, old.kpi_id) then raise exception 'Add a new target instead' using errcode = '22023'; end if;
  select case when new.activity_id is null then exists (select 1 from marketing.campaigns c where c.id = new.campaign_id and c.approved_at is not null)
    else exists (select 1 from marketing.activities a where a.id = new.activity_id and a.approval_status = 'approved') end into v_approved;
  if not v_approved then new.original_target := new.target; return new; end if;
  new.original_target := old.original_target;
  if (new.target, new.archived_at) is distinct from (old.target, old.archived_at) and (nullif(btrim(new.change_reason), '') is null or new.change_reason is not distinct from old.change_reason) then
    raise exception 'Give the reason for changing an approved target' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.kpi_targets for each row execute function marketing.guard_target();

create function marketing.guard_expense() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.status <> old.status and not marketing.allowed('expense_flow') then raise exception 'An expense is approved through Approvals' using errcode = '42501'; end if;
  if new.activity_id is not null then
    select coalesce(new.agency_id, a.agency_id), coalesce(new.branch_id, a.branch_id) into new.agency_id, new.branch_id from marketing.activities a where a.id = new.activity_id;
  end if;
  if new.campaign_id is not null then new.brand_id := (select c.brand_id from marketing.campaigns c where c.id = new.campaign_id); end if;
  perform marketing.lookup_is(new.tenant_id, new.brand_id, 'brand');
  new.expense_month := date_trunc('month', coalesce(new.incurred_on, new.expense_month))::date;
  if tg_op = 'UPDATE' and new.archived_at is not null and old.archived_at is null and exists (select 1 from marketing.invoices i where i.expense_id = new.id and i.archived_at is null) then
    raise exception 'This expense has invoices' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.expenses for each row execute function marketing.guard_expense();

create function marketing.invoice_balance(p_invoice uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select i.total - coalesce((select sum(c.total) from marketing.invoices c where c.credit_note_for = i.id and c.archived_at is null), 0)
    - coalesce((select sum(p.amount) from marketing.payments p where p.invoice_id = i.id and p.archived_at is null), 0) from marketing.invoices i where i.id = p_invoice
$$;
create function marketing.guard_invoice() returns trigger language plpgsql security definer set search_path = '' as $$
declare e marketing.expenses; o marketing.invoices;
begin
  select * into e from marketing.expenses where id = new.expense_id;
  if e.status <> 'approved' then raise exception 'This expense is not approved yet' using errcode = '22023'; end if;
  if new.agency_id is null and nullif(btrim(new.vendor_name), '') is null then new.agency_id := e.agency_id; new.vendor_name := e.vendor_name; end if;
  if new.credit_note_for is not null then
    select * into o from marketing.invoices where id = new.credit_note_for and tenant_id = new.tenant_id for update;
    if o.id is null or o.credit_note_for is not null or o.expense_id <> new.expense_id then raise exception 'A credit note is for an invoice of the same expense' using errcode = '22023'; end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.invoices for each row execute function marketing.guard_invoice();
create function marketing.check_invoice_balance() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_invoice uuid := case when tg_table_name = 'payments' then (to_jsonb(new) ->> 'invoice_id')::uuid else coalesce((to_jsonb(new) ->> 'credit_note_for')::uuid, new.id) end;
begin
  -- The invoice row is locked, so two payments at once cannot both fit into the same balance.
  perform 1 from marketing.invoices where id = v_invoice for update;
  if marketing.invoice_balance(v_invoice) < 0 then raise exception 'This is more than what is left to pay on the invoice' using errcode = '22023'; end if;
  if tg_table_name = 'invoices' and (to_jsonb(new) ->> 'archived_at') is not null and (exists (select 1 from marketing.payments p where p.invoice_id = new.id and p.archived_at is null)
       or exists (select 1 from marketing.invoices c where c.credit_note_for = new.id and c.archived_at is null)) then
    raise exception 'This invoice has payments or a credit note' using errcode = '22023';
  end if;
  return null;
end $$;
create trigger c_balance after insert or update on marketing.payments for each row execute function marketing.check_invoice_balance();
create trigger c_balance after insert or update on marketing.invoices for each row execute function marketing.check_invoice_balance();
create function marketing.guard_payment() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from marketing.invoices i where i.id = new.invoice_id and i.archived_at is null and i.credit_note_for is null) then raise exception 'Choose an open invoice' using errcode = '22023'; end if;
  perform 1 from marketing.invoices where id = new.invoice_id for update;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.payments for each row execute function marketing.guard_payment();

create function marketing.guard_budget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not marketing.allowed('budget_flow') then
    if tg_op = 'INSERT' then new.approved := null; new.original_approved := null; new.approval_status := 'not_requested';
    elsif (new.approved, new.original_approved, new.approval_status) is distinct from (old.approved, old.original_approved, old.approval_status) then raise exception 'A budget is approved through Approvals' using errcode = '42501';
    elsif old.approval_status = 'pending' then raise exception 'This budget is waiting for approval' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.budgets for each row execute function marketing.guard_budget();

create function marketing.guard_collaboration() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not marketing.allowed('collaboration_flow') and tg_op = 'UPDATE'
     and (new.approved_commercial, new.selection_status, new.commercial_status, new.content_status) is distinct from (old.approved_commercial, old.selection_status, old.commercial_status, old.content_status) then
    raise exception 'Selection, commercials and content are approved through Approvals' using errcode = '42501';
  elsif not marketing.allowed('collaboration_flow') and tg_op = 'INSERT' then
    new.approved_commercial := null; new.selection_status := 'not_requested'; new.commercial_status := 'not_requested'; new.content_status := 'not_requested';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.collaborations for each row execute function marketing.guard_collaboration();

create function marketing.guard_plan_item() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform marketing.check_branches(new.tenant_id, new.branch_ids);
  perform marketing.lookup_is(new.tenant_id, new.brand_id, 'brand'); perform marketing.lookup_is(new.tenant_id, new.category_id, 'campaign_category');
  if marketing.allowed('plan_flow') then return new; end if;
  if tg_op = 'INSERT' then new.approval_status := 'not_requested'; new.campaign_id := null; return new; end if;
  if (new.approval_status, new.campaign_id) is distinct from (old.approval_status, old.campaign_id) then raise exception 'Use the plan''s actions' using errcode = '42501'; end if;
  if old.approval_status = 'pending' then raise exception 'This plan is waiting for approval' using errcode = '42501'; end if;
  if old.campaign_id is not null then raise exception 'This plan is already a campaign. Change the campaign.' using errcode = '42501'; end if;
  -- A changed plan needs a fresh approval.
  if old.approval_status = 'approved' and (new.title, new.month, new.financial_year, new.brand_id, new.estimated_budget, new.concept, new.offer, new.branch_ids)
     is distinct from (old.title, old.month, old.financial_year, old.brand_id, old.estimated_budget, old.concept, old.offer, old.branch_ids) then new.approval_status := 'not_requested'; end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.plan_items for each row execute function marketing.guard_plan_item();

create function marketing.guard_attribution() returns trigger language plpgsql security definer set search_path = '' as $$
declare c marketing.campaigns; v_days integer; v_start date;
begin
  if new.classification in ('directly_confirmed', 'internally_verified') and (tg_op = 'INSERT' or new.classification <> old.classification) then
    if not marketing.can('verify') then raise exception 'Only someone who verifies reports can mark a result as confirmed' using errcode = '42501'; end if;
    new.verified_by := (select id from public.current_profile()); new.verified_at := now();
  end if;
  if tg_op = 'UPDATE' and old.classification in ('directly_confirmed', 'internally_verified') and not marketing.can('verify') then raise exception 'This result is verified' using errcode = '42501'; end if;
  if new.outcome in ('purchase', 'repeat_purchase') and new.subject_kind not in ('order', 'external', 'interaction') then raise exception 'A purchase is recorded by its order number or CRM visit' using errcode = '22023'; end if;
  select * into c from marketing.campaigns where id = new.campaign_id;
  select coalesce((select attribution_window_days from marketing.settings where tenant_id = new.tenant_id), 30) into v_days;
  v_start := coalesce(c.actual_start, c.proposed_start);
  if v_start is not null and (new.occurred_on < v_start or new.occurred_on > coalesce(c.actual_end, c.proposed_end, v_start) + v_days) and nullif(btrim(new.window_exception), '') is null then
    raise exception 'This is outside the campaign and its % days after. Give the reason to count it.', v_days using errcode = '22023';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.attributions for each row execute function marketing.guard_attribution();

create function marketing.guard_kpi() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.key <> old.key then raise exception 'A KPI keeps its key' using errcode = '22023'; end if;
  if new.aggregation = 'ratio' and exists (select 1 from unnest(array[new.numerator_key, new.denominator_key]) k(key)
       where k.key = new.key or not exists (select 1 from marketing.kpis x where x.tenant_id = new.tenant_id and x.key = k.key and x.aggregation <> 'ratio')) then
    raise exception 'A ratio is made of two existing KPIs that are not ratios' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger b_guard before insert or update on marketing.kpis for each row execute function marketing.guard_kpi();

create function marketing.guard_meeting() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.participant_ids) x(id) where not exists (select 1 from public.user_profiles p where p.id = x.id and p.tenant_id = new.tenant_id)) then raise exception 'Choose people of this company' using errcode = '22023'; end if;
  new.series_id := coalesce(new.series_id, new.id);
  return new;
end $$;
create trigger b_guard before insert or update on marketing.meetings for each row execute function marketing.guard_meeting();

-- 12. Evidence files ----------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('marketing-evidence', 'marketing-evidence', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4', 'video/quicktime', 'video/webm', 'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- A path is tenant / kind of record / record / random name. Kind: activity, campaign, agency, invoice, proposal.
create function marketing.evidence_target_ok(s marketing.scope, p_kind text, p_id uuid, p_write boolean) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return case p_kind
    when 'activity' then marketing.sees_activity(s, p_id)
    when 'campaign' then marketing.sees_campaign(s, p_id)
    when 'proposal' then exists (select 1 from marketing.proposals p where p.id = p_id and marketing.sees_activity(s, p.activity_id)) and (not p_write or marketing.can('manage')) and s.sees_money
    when 'agency' then s.sees_money and (not p_write or marketing.can('manage')) and exists (select 1 from marketing.agencies g where g.id = p_id and g.tenant_id = s.tenant_id)
    when 'invoice' then s.sees_money and (not p_write or marketing.can('finance')) and exists (select 1 from marketing.invoices i where i.id = p_id and i.tenant_id = s.tenant_id)
    else false end;
end $$;

create function public.marketing_evidence_object_writable(p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare f text[] := storage.foldername(p_name); s marketing.scope;
begin
  if cardinality(f) <> 3 or f[2] not in ('activity', 'campaign', 'proposal', 'agency', 'invoice') or storage.filename(p_name) !~ '^[0-9a-f-]{36}\.[a-z0-9]{2,5}$' then return false; end if;
  s := marketing.scope();
  return f[1] = s.tenant_id::text and marketing.evidence_target_ok(s, f[2], f[3]::uuid, true);
exception when insufficient_privilege or invalid_text_representation then return false;
end $$;
create function public.marketing_evidence_object_readable(p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare f text[] := storage.foldername(p_name); s marketing.scope;
begin
  if cardinality(f) <> 3 then return false; end if;
  s := marketing.scope();
  return f[1] = s.tenant_id::text and marketing.evidence_target_ok(s, f[2], f[3]::uuid, false)
    and not exists (select 1 from marketing.evidence e where e.storage_path = p_name and e.audience = 'money' and not s.sees_money);
exception when insufficient_privilege or invalid_text_representation then return false;
end $$;
revoke all on function public.marketing_evidence_object_writable(text), public.marketing_evidence_object_readable(text) from public, anon;
grant execute on function public.marketing_evidence_object_writable(text), public.marketing_evidence_object_readable(text) to authenticated;
create policy marketing_evidence_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'marketing-evidence' and owner_id = (auth.uid())::text and public.marketing_evidence_object_writable(name));
create policy marketing_evidence_select on storage.objects for select to authenticated
  using (bucket_id = 'marketing-evidence' and public.marketing_evidence_object_readable(name));
-- An upload that was never registered can be removed by whoever made it. Registered evidence stays.
create function public.marketing_evidence_registered(p_name text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from marketing.evidence e where e.storage_path = p_name) $$;
revoke all on function public.marketing_evidence_registered(text) from public, anon;
grant execute on function public.marketing_evidence_registered(text) to authenticated;
create policy marketing_evidence_cleanup on storage.objects for delete to authenticated
  using (bucket_id = 'marketing-evidence' and owner_id = (auth.uid())::text and not public.marketing_evidence_registered(name));

revoke all on all functions in schema marketing from public, anon, authenticated, service_role;
notify pgrst, 'reload schema';
