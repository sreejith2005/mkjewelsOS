-- 0574: Marketing, part 2 of 4: every write. Each function checks the person, the record they may touch and the version
-- they started from, and records what changed in audit_logs in the same transaction.

-- 1. Alerts ------------------------------------------------------------------------------------------------------------
-- One inbox row per person and key, however often it is asked for, and only for people who may open Marketing.
create function marketing.notify(p_tenant uuid, p_people uuid[], p_title text, p_message text, p_link text, p_record uuid, p_key text, p_priority text default 'medium') returns integer
language plpgsql security definer set search_path = '' as $$
declare v_event uuid; v_people uuid[]; v_n integer;
begin
  select coalesce(array_agg(distinct x.id), '{}') into v_people from unnest(p_people) x(id) where x.id is not null and marketing.person_ok(p_tenant, x.id);
  if cardinality(v_people) = 0 then return 0; end if;
  insert into public.notification_events (tenant_id, event_type, source_module, source_record_id, actor_profile_id, payload, idempotency_key, occurred_at, status, processed_at)
  values (p_tenant, 'marketing_alert', 'marketing', p_record, (select id from public.current_profile()),
    jsonb_build_object('title', p_title, '_assigned_user_ids', to_jsonb(v_people), '_link_url', p_link, '_direct_inbox', true), lower('marketing:' || p_key), now(), 'processed', now())
  on conflict (tenant_id, idempotency_key) do nothing returning id into v_event;
  if v_event is null then return 0; end if;
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url, channel, delivered_status, priority, source_module, source_record_id, delivered_at, event_id)
  select p_tenant, x.id, 'marketing_alert', left(p_title, 200), left(p_message, 4000), p_link, 'in_app', 'delivered', p_priority::public.task_priority, 'marketing', p_record, now(), v_event from unnest(v_people) x(id)
  on conflict (event_id, user_profile_id) where event_id is not null do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function marketing.people_who(p_tenant uuid, p_action text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.user_profiles p where p.tenant_id = p_tenant and public.org_profile_is_active(p.id)
    and public.permission_effective_for(p.id, 'marketing.' || p_action) and public.permission_effective_for(p.id, 'marketing.view')
$$;

-- 2. One way to save a record --------------------------------------------------------------------------------------------
create table marketing.entities (
  entity text primary key, table_name text not null, permission text not null, label text not null,
  -- The columns a person may write. Status, approved amounts and verification are never here.
  fields text[] not null, money_fields text[] not null default '{}',
  -- How a row is tied to a campaign: campaign, activity, proposal, meeting, expense or none.
  link text not null default 'none'
);
alter table marketing.entities enable row level security;
insert into marketing.entities (entity, table_name, permission, label, link, fields, money_fields) values
('lookup', 'lookups', 'settings', 'List value', 'none', '{kind,name,code,sort_order,is_active}', '{}'),
('workstream', 'workstreams', 'settings', 'Workstream', 'none', '{name,code,description,channel_id,brand_id,template_id,sort_order,is_active}', '{}'),
('activity_type', 'activity_types', 'settings', 'Activity type', 'none', '{name,workstream_id,channel_id,template_id,requires_performance,sort_order,is_active}', '{}'),
('kpi', 'kpis', 'settings', 'KPI', 'none', '{key,name,description,category,unit,aggregation,numerator_key,denominator_key,weight_key,multiplier,is_cumulative,target_direction,data_source,calculation,evidence_required,verification_required,reporting_frequency,workstream_ids,is_active}', '{}'),
('report_template', 'report_templates', 'settings', 'Report template', 'none', '{name,code,description,min_evidence,approval_required,draft_schema,is_default,is_active}', '{}'),
('approval_rule', 'approval_rules', 'settings', 'Approval rule', 'none', '{category,approver_ids,required_for_live}', '{}'),
('agency', 'agencies', 'manage', 'Agency', 'none', '{name,agency_type_id,brand_ids,workstream_ids,cities,services,contact_person,phone,email,relationship_owner_id,contract_start,contract_end,renewal_date,monthly_retainer,commercials,payment_terms,scope_of_work,service_levels,remarks,status}', '{monthly_retainer,commercials,payment_terms}'),
('influencer', 'influencers', 'manage', 'Influencer', 'none', '{name,instagram_handle,profile_links,city,content_category,audience_demographics,followers,average_views,engagement_rate,agency_id,contact_details,remarks,status}', '{}'),
('plan_item', 'plan_items', 'manage', 'Plan', 'none', '{financial_year,month,title,brand_id,category_id,branch_ids,estimated_budget,proposed_workstream_ids,proposed_agency_ids,proposed_activities,expected_results,planning_progress,brainstormed_on,concept,customer_motivation,visit_reason,offer,commercial_feasibility,margin_inventory,strategy,expected_leads,expected_appointments,expected_footfall,expected_revenue,decisions}', '{estimated_budget}'),
('campaign', 'campaigns', 'manage', 'Campaign', 'self', '{name,kind,is_template,brand_id,category_id,description,financial_year,campaign_month,proposed_start,proposed_end,reach,branch_ids,cities,target_audience,customer_segment,customer_insight,customer_motivation,objective,proposition,offer_details,product_focus,owner_id,accountable_id,proposed_budget,expected_leads,expected_qualified,expected_appointments,expected_footfall,expected_new_customers,expected_sales,commercial_feasibility,inventory_readiness,risks,dependencies,review_dates,management_remarks,learnings,recommendations}', '{proposed_budget}'),
('campaign_profit', 'campaigns', 'finance', 'Contribution profit', 'self', '{contribution_profit,contribution_note}', '{contribution_profit}'),
('activity', 'activities', 'manage', 'Activity', 'campaign', '{campaign_id,parent_id,name,description,objective,channel_id,also_channel_ids,workstream_id,activity_type_id,branch_id,city,agency_id,agency_contact,execution_type,owner_id,accountable_id,planned_start,planned_end,priority,frequency,budget,risks,remarks,next_action,scope_status,requires_performance,sort_order}', '{budget}'),
('deliverable', 'deliverables', 'manage', 'Deliverable', 'activity', '{activity_id,name,unit,is_checklist,approved_qty,due_on,sort_order}', '{}'),
('assignment', 'agency_assignments', 'manage', 'Agency assignment', 'campaign', '{campaign_id,activity_id,agency_id,scope,internal_owner_id,proposal_requested_on,proposal_due_on}', '{}'),
('proposal', 'proposals', 'manage', 'Proposal', 'campaign', '{campaign_id,activity_id,agency_id,title,submitted_on,timeline,commercials,commercial_notes,kpi_notes,dependencies,reviewer_id,remarks}', '{commercials,commercial_notes}'),
('proposal_item', 'proposal_items', 'manage', 'Proposal line', 'proposal', '{proposal_id,group_name,deliverable,quantity,unit,amount,starts_on,due_on,branch_id,owner_id,influencer_id,notes,sort_order}', '{amount}'),
('collaboration', 'collaborations', 'manage', 'Collaboration', 'campaign', '{campaign_id,activity_id,influencer_id,proposed_commercial,creative_brief,content_concept,usage_rights,usage_rights_expiry,shoot_location,shoot_date,publishing_date,published_urls,assessment,rating}', '{proposed_commercial}'),
('kpi_target', 'kpi_targets', 'manage', 'KPI target', 'campaign', '{campaign_id,activity_id,kpi_id,target,change_reason}', '{}'),
('checkpoint', 'performance_checkpoints', 'manage', 'Performance date', 'activity', '{activity_id,label,due_on,is_final}', '{}'),
('tracking_code', 'tracking_codes', 'manage', 'Tracking code', 'campaign', '{campaign_id,activity_id,kind,code,destination,utm_source,utm_medium,notes}', '{}'),
('attribution', 'attributions', 'manage', 'Result', 'campaign', '{campaign_id,activity_id,tracking_code_id,branch_id,outcome,subject_kind,subject_key,occurred_on,amount,classification,source,is_primary,window_exception,remarks}', '{}'),
('budget', 'budgets', 'finance', 'Budget', 'none', '{financial_year,level,brand_id,channel_id,workstream_id,agency_id,branch_id,proposed,notes}', '{proposed}'),
('expense', 'expenses', 'finance', 'Expense', 'campaign', '{campaign_id,activity_id,agency_id,brand_id,branch_id,vendor_name,kind,description,committed_amount,incurred_amount,incurred_on,expense_month,is_unplanned,over_budget_reason}', '{committed_amount,incurred_amount}'),
('invoice', 'invoices', 'finance', 'Invoice', 'expense', '{expense_id,agency_id,vendor_name,invoice_no,invoice_date,due_on,amount,tax,credit_note_for,remarks}', '{amount,tax}'),
('payment', 'payments', 'finance', 'Payment', 'none', '{invoice_id,amount,paid_on,mode,reference,remarks}', '{amount}'),
('corrective_action', 'corrective_actions', 'manage', 'Corrective action', 'none', '{agency_id,title,owner_id,due_on,completed_on,outcome,status}', '{}'),
('meeting', 'meetings', 'meetings', 'Meeting', 'none', '{name,recurrence,starts_at,participant_ids,campaign_ids,agenda,discussion,decisions,open_decisions,follow_up_on,status}', '{}'),
('meeting_action', 'meeting_actions', 'meetings', 'Action', 'none', '{meeting_id,title,owner_id,due_on,status}', '{}');

-- May this person plan this campaign: anyone who manages Marketing and can see it, or the campaign's own owner.
create function marketing.may_plan(s marketing.scope, p_campaign uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select p_campaign = any (s.own_campaign_ids) or (marketing.can('manage') and marketing.sees_campaign(s, p_campaign))
$$;
-- May this person work on this activity: its owner, the accountable person, or whoever plans the campaign.
create function marketing.may_work(s marketing.scope, a marketing.activities) returns boolean language sql stable security definer set search_path = '' as $$
  select a.tenant_id = s.tenant_id and (a.owner_id = s.profile_id or a.accountable_id = s.profile_id or marketing.may_plan(s, a.campaign_id))
$$;

create function marketing.friendly(p_constraint text) returns text language sql immutable as $$
  select case p_constraint
    when 'agencies_name_idx' then 'An agency with this name already exists'
    when 'influencers_handle_idx' then 'This influencer already has a profile. Use it for the new collaboration.'
    when 'agency_assignments_once_idx' then 'This agency is already on this activity'
    when 'collaborations_activity_idx' then 'This activity already has its influencer'
    when 'kpi_targets_campaign_idx' then 'This KPI already has a target here' when 'kpi_targets_activity_idx' then 'This KPI already has a target here'
    when 'invoices_number_idx' then 'This invoice number is already recorded for this agency or vendor'
    when 'payments_reference_idx' then 'This payment reference is already recorded on the invoice'
    when 'tracking_codes_code_idx' then 'This code is already in use'
    when 'attributions_primary_idx' then 'This result is already credited. Record it here as a supporting touch instead, so it is not counted twice.'
    when 'budgets_once_idx' then 'There is already a budget for this year'
    when 'activity_types_name_idx' then 'This activity type already exists in the workstream'
    when 'approvals_open_once_idx' then 'This is already waiting for approval'
    when 'approval_rules_tenant_id_category_key' then 'This approval already has its rule'
    when 'lookups_tenant_id_kind_code_key' then 'This code is already in use' when 'workstreams_tenant_id_code_key' then 'This code is already in use'
    when 'kpis_tenant_id_key_key' then 'This KPI key is already in use' when 'report_templates_tenant_id_code_key' then 'This code is already in use'
    when 'report_templates_default_idx' then 'Another template is already the default'
    else 'This already exists' end
$$;

create function marketing.conflict() returns void language plpgsql as $$ begin raise exception 'Someone else changed this since you opened it. Refresh and try again.' using errcode = 'PT409'; end $$;

create function marketing.write(p_entity text, p_id uuid, p_version integer, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.entities; v_data jsonb := '{}'; k text; v jsonb; v_id uuid; v_old jsonb; v_new jsonb; v_campaign uuid; v_cols text; v_constraint text;
  a marketing.activities; v_ok boolean; v_version integer;
begin
  select * into e from marketing.entities where entity = p_entity;
  if e.entity is null then raise exception 'Unknown record type' using errcode = '22023'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_data) loop
    if not k = any (e.fields) then raise exception '% cannot be changed here', k using errcode = '22023'; end if;
    if k = any (e.money_fields) and not s.sees_money then raise exception 'You cannot see or change amounts' using errcode = '42501'; end if;
    if jsonb_typeof(v) = 'string' then v := to_jsonb(nullif(btrim(v #>> '{}'), '')); end if;
    if k = 'instagram_handle' and v is not null then v := to_jsonb(lower(ltrim(v #>> '{}', '@'))); end if;
    if k ~ '(owner_id|reviewer_id)$' and v is not null and jsonb_typeof(v) <> 'null' then perform marketing.check_people(s.tenant_id, (v #>> '{}')::uuid); end if;
    v_data := v_data || jsonb_build_object(k, v);
  end loop;
  if p_id is not null then
    execute format('select to_jsonb(t) from marketing.%I t where id = $1 and tenant_id = $2 for update', e.table_name) into v_old using p_id, s.tenant_id;
    if v_old is null then raise exception '% not found', e.label using errcode = 'P0002'; end if;
    if v_old ->> 'archived_at' is not null then raise exception 'This % is archived', lower(e.label) using errcode = '22023'; end if;
  end if;
  -- The record it belongs to decides who may write it.
  v_new := coalesce(v_old, '{}') || v_data;
  v_campaign := case e.link when 'self' then p_id when 'campaign' then (v_new ->> 'campaign_id')::uuid
    when 'activity' then (select x.campaign_id from marketing.activities x where x.id = (v_new ->> 'activity_id')::uuid and x.tenant_id = s.tenant_id)
    when 'proposal' then (select x.campaign_id from marketing.proposals x where x.id = (v_new ->> 'proposal_id')::uuid and x.tenant_id = s.tenant_id) end;
  if e.permission = 'manage' and v_campaign is not null then v_ok := marketing.may_plan(s, v_campaign); else v_ok := marketing.can(e.permission); end if;
  if v_old is not null and e.link = 'campaign' and v_old ->> 'campaign_id' is distinct from v_new ->> 'campaign_id' and p_entity <> 'expense' then raise exception 'This stays with its campaign' using errcode = '22023'; end if;
  -- Results are also recorded by people who work on the campaign or verify reports.
  if not v_ok and p_entity = 'attribution' then v_ok := marketing.can('verify') or marketing.sees_campaign_outline(s, v_campaign); end if;
  if not v_ok then raise exception 'You do not have permission for this in Marketing' using errcode = '42501'; end if;
  if v_campaign is not null and not marketing.sees_campaign_outline(s, v_campaign) then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  if e.link in ('activity', 'proposal') and v_campaign is null then raise exception 'Choose an activity' using errcode = '22023'; end if;
  if v_data = '{}' then return jsonb_build_object('id', p_id, 'version', v_old -> 'version'); end if;

  begin
    if p_id is null then
      v_id := gen_random_uuid();
      select string_agg(quote_ident(x), ', ') into v_cols from jsonb_object_keys(v_data) x;
      execute format('insert into marketing.%1$I (id, tenant_id, %2$s) select $1, $2, %2$s from jsonb_populate_record(null::marketing.%1$I, $3)', e.table_name, v_cols) using v_id, s.tenant_id, v_data;
    else
      v_id := p_id;
      if p_version is not null and (v_old ->> 'version')::integer <> p_version then perform marketing.conflict(); end if;
      select string_agg(format('%1$I = r.%1$I', x), ', ') into v_cols from jsonb_object_keys(v_data) x;
      execute format('update marketing.%1$I t set %2$s from jsonb_populate_record(null::marketing.%1$I, $2) r where t.id = $1', e.table_name, v_cols) using v_id, v_data;
    end if;
  exception
    when unique_violation then get stacked diagnostics v_constraint = constraint_name; raise exception '%', marketing.friendly(v_constraint) using errcode = '23505';
    when foreign_key_violation then raise exception 'One of the chosen records does not exist or belongs to another campaign' using errcode = '23503';
    when check_violation or not_null_violation then
      get stacked diagnostics v_constraint = constraint_name;
      raise exception '%', case when v_constraint ~ 'approval_status' then 'Choose an owner and a deadline first' when sqlstate = '23502' then 'A required field is empty' else 'One of the values is not allowed: ' || coalesce(v_constraint, '') end using errcode = '23514';
  end;
  execute format('select to_jsonb(t) from marketing.%I t where id = $1', e.table_name) into v_new using v_id;
  perform marketing.audit('marketing_' || p_entity || case when p_id is null then '_created' else '_updated' end, v_id,
    case when v_old is not null then (select jsonb_object_agg(key, value) from jsonb_each(v_old) where key = any (e.fields) and value is distinct from v_new -> key) end,
    case when v_old is null then (select jsonb_object_agg(key, value) from jsonb_each(v_new) where key = any (e.fields || '{ref}'::text[]) and value <> 'null')
         else (select jsonb_object_agg(key, value) from jsonb_each(v_new) where key = any (e.fields) and value is distinct from v_old -> key) end);
  return jsonb_build_object('id', v_id, 'version', v_new -> 'version', 'ref', v_new -> 'ref');
end $$;

-- 3. Scope ----------------------------------------------------------------------------------------------------------------
create function marketing.scope_snapshot(p_activity uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', a.name, 'planned_end', a.planned_end, 'budget', coalesce(a.approved_budget, a.budget), 'agency_id', a.agency_id,
    'deliverables', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'unit', d.unit, 'quantity', d.approved_qty, 'due_on', d.due_on) order by d.sort_order, d.created_at)
      from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null), '[]'::jsonb)) from marketing.activities a where a.id = p_activity
$$;
create function marketing.save_scope_version(p_activity uuid, p_kind text, p_reason text, p_change jsonb, p_budget numeric, p_deadline date, p_approval uuid) returns void language sql security definer set search_path = '' as $$
  insert into marketing.scope_versions (tenant_id, activity_id, version_no, kind, reason, snapshot, change, additional_budget, new_deadline, approval_id, created_by)
  select a.tenant_id, a.id, coalesce((select max(version_no) from marketing.scope_versions where activity_id = a.id), 0) + 1, p_kind, p_reason, marketing.scope_snapshot(a.id), p_change, p_budget, p_deadline, p_approval, (select id from public.current_profile())
    from marketing.activities a where a.id = p_activity
$$;

-- The approved amount, deadline and quantities become the baseline. Needs an owner, a deadline and something to deliver.
create function marketing.approve_activity(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare a marketing.activities; v_gap text;
begin
  select * into a from marketing.activities where id = p_id for update;
  if a.approval_status = 'approved' then return; end if;
  v_gap := marketing.activity_gap(a.id);
  if v_gap is not null then raise exception '%', v_gap using errcode = '22023'; end if;
  perform marketing.allow('activity_flow');
  update marketing.activities set approval_status = 'approved', scope_status = 'approved', approved_at = now(), approved_by = (select id from public.current_profile()),
    approved_budget = budget, original_budget = coalesce(original_budget, budget), approved_end = planned_end where id = a.id;
  perform marketing.allow(null);
  perform marketing.save_scope_version(a.id, 'baseline', null, null, null, null, null);
  perform marketing.audit('marketing_activity_approved', a.id, null, jsonb_build_object('budget', a.budget, 'deadline', a.planned_end, 'owner_id', a.owner_id));
  perform marketing.notify(a.tenant_id, array[a.owner_id], 'New marketing activity', a.name || ' is due on ' || to_char(a.planned_end, 'DD Mon YYYY'), '/marketing/activities/' || a.id, a.id, 'assigned:' || a.id || ':' || a.owner_id || ':' || a.planned_end);
end $$;

-- What an approver is asked to approve. A request is refused when the activity no longer matches it.
create function marketing.activity_request(p_activity uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('start', a.planned_start, 'end', a.planned_end, 'budget', a.budget, 'owner_id', a.owner_id, 'agency_id', a.agency_id, 'deliverables', (select jsonb_agg(d.name || ': ' || trim_scale(d.approved_qty) || ' ' || d.unit || coalesce(' by ' || to_char(d.due_on, 'DD Mon YYYY'), '') order by d.sort_order, d.created_at, d.id)
      from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null))) from marketing.activities a where a.id = p_activity
$$;
-- Why an activity cannot be approved yet, or null.
create function marketing.activity_gap(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select case when a.child_count > 0 then format('"%s" is done through its sub-activities. Approve those.', a.name)
    when a.execution_status = 'cancelled' or a.archived_at is not null then format('"%s" is cancelled', a.name)
    when a.owner_id is null or a.planned_end is null then format('"%s" needs an internal owner and a deadline first', a.name)
    when a.scope_status in ('awaiting_proposal', 'proposal_received', 'under_review', 'revision_requested') then format('"%s" is waiting for the agency''s plan. Approve the proposal first.', a.name)
    when not exists (select 1 from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null) then format('Add at least one deliverable to "%s" first', a.name) end from marketing.activities a where a.id = p_id
$$;

-- A main activity's scope status follows the agencies on it.
create function marketing.refresh_scope(p_activity uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_rank integer; v_allow text := current_setting('marketing.allow', true);
begin
  select min(case x.status when 'draft' then 2 when 'revision_requested' then 3 when 'rejected' then 3 when 'under_review' then 4 when 'pending_approval' then 4 when 'approved' then 5 else 1 end) into v_rank
    from marketing.agency_assignments g left join lateral (select p.status from marketing.proposals p where p.activity_id = g.activity_id and p.agency_id = g.agency_id and p.archived_at is null and p.status <> 'replaced' order by p.version_no desc, p.created_at desc limit 1) x on true
   where g.activity_id = p_activity and g.archived_at is null;
  if v_rank is null then return; end if;
  perform marketing.allow('activity_flow');
  update marketing.activities set scope_status = (array['awaiting_proposal', 'proposal_received', 'revision_requested', 'under_review', 'approved'])[v_rank]
   where id = p_activity and approval_status <> 'approved' and scope_status <> (array['awaiting_proposal', 'proposal_received', 'revision_requested', 'under_review', 'approved'])[v_rank];
  perform set_config('marketing.allow', coalesce(v_allow, ''), true);
end $$;

-- Everything agreed in an approved proposal becomes activities, once. A later approved version adds and changes, never repeats.
create function marketing.convert_proposal(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p marketing.proposals; m marketing.activities; g record; i marketing.proposal_items; v_me uuid := (select id from public.current_profile()); v_activity uuid; v_made integer := 0; v_changed integer := 0; v_ready integer := 0;
  v_owner uuid; v_existing marketing.activities; d marketing.deliverables; v_touched boolean;
begin
  select * into p from marketing.proposals where id = p_id for update;
  if p.status <> 'approved' then raise exception 'Only an approved proposal becomes activities' using errcode = '22023'; end if;
  if p.converted_at is not null then
    return jsonb_build_object('created', 0, 'changed', 0, 'already_converted', true);
  end if;
  select * into m from marketing.activities where id = p.activity_id for update;
  if not exists (select 1 from marketing.proposal_items x where x.proposal_id = p.id and x.archived_at is null) then raise exception 'This proposal has no deliverables' using errcode = '22023'; end if;
  for g in select lower(btrim(x.group_name)) as key, min(btrim(x.group_name)) as name, sum(x.amount) as amount, min(x.starts_on) as starts_on, max(x.due_on) as due_on,
        (array_agg(x.owner_id order by x.sort_order) filter (where x.owner_id is not null))[1] as owner_id, (array_agg(x.branch_id order by x.sort_order) filter (where x.branch_id is not null))[1] as branch_id,
        (array_agg(x.influencer_id order by x.sort_order) filter (where x.influencer_id is not null))[1] as influencer_id, min(x.sort_order) as sort_order
      from marketing.proposal_items x where x.proposal_id = p.id and x.archived_at is null group by 1 order by min(x.sort_order), 2 loop
    select x.* into v_existing from marketing.activities x join marketing.proposals q on q.id = x.proposal_id where q.tenant_id = p.tenant_id and q.ref = p.ref and lower(x.proposal_group) = g.key limit 1;
    if v_existing.id is null then
      v_owner := coalesce(g.owner_id, (select internal_owner_id from marketing.agency_assignments where activity_id = m.id and agency_id = p.agency_id and archived_at is null), m.owner_id);
      perform marketing.allow('activity_flow');
      insert into marketing.activities (tenant_id, campaign_id, parent_id, name, channel_id, workstream_id, activity_type_id, branch_id, agency_id, execution_type, owner_id, accountable_id, planned_start, planned_end,
        budget, scope_status, requires_performance, proposal_id, proposal_group, sort_order)
      values (p.tenant_id, p.campaign_id, m.id, g.name, m.channel_id, m.workstream_id, m.activity_type_id, coalesce(g.branch_id, m.branch_id), p.agency_id, 'agency', v_owner, m.accountable_id, g.starts_on, coalesce(g.due_on, m.planned_end),
        g.amount, 'not_defined', m.requires_performance, p.id, g.key, g.sort_order) returning id into v_activity;
      perform marketing.allow(null);
      insert into marketing.deliverables (tenant_id, activity_id, name, unit, approved_qty, due_on, sort_order)
      select p.tenant_id, v_activity, btrim(x.deliverable), x.unit, x.quantity, x.due_on, x.sort_order from marketing.proposal_items x where x.proposal_id = p.id and x.archived_at is null and lower(btrim(x.group_name)) = g.key;
      if g.influencer_id is not null then
        perform marketing.allow('collaboration_flow');
        insert into marketing.collaborations (tenant_id, campaign_id, activity_id, influencer_id, proposed_commercial, approved_commercial, selection_status, commercial_status)
        values (p.tenant_id, p.campaign_id, v_activity, g.influencer_id, g.amount, g.amount, 'approved', 'approved');
        perform marketing.allow(null);
      end if;
      v_made := v_made + 1;
      if v_owner is not null and coalesce(g.due_on, m.planned_end) is not null then perform marketing.approve_activity(v_activity); v_ready := v_ready + 1; end if;
    else
      v_touched := false;
      perform marketing.allow('scope_change');
      for i in select * from marketing.proposal_items x where x.proposal_id = p.id and x.archived_at is null and lower(btrim(x.group_name)) = g.key order by x.sort_order loop
        select * into d from marketing.deliverables x where x.activity_id = v_existing.id and x.archived_at is null and lower(x.name) = lower(btrim(i.deliverable));
        if d.id is null then
          insert into marketing.deliverables (tenant_id, activity_id, name, unit, approved_qty, due_on, sort_order) values (p.tenant_id, v_existing.id, btrim(i.deliverable), i.unit, i.quantity, i.due_on, i.sort_order); v_touched := true;
        elsif d.approved_qty <> i.quantity then
          update marketing.deliverables set approved_qty = i.quantity, due_on = coalesce(i.due_on, due_on) where id = d.id; v_touched := true;
        end if;
      end loop;
      perform marketing.allow('activity_flow');
      if v_existing.execution_status not in ('completed', 'cancelled') and (g.amount is distinct from v_existing.approved_budget or g.due_on is distinct from v_existing.planned_end) then
        update marketing.activities set budget = coalesce(g.amount, budget), approved_budget = case when approval_status = 'approved' then coalesce(g.amount, approved_budget) end, planned_end = coalesce(g.due_on, planned_end) where id = v_existing.id;
        v_touched := true;
      end if;
      perform marketing.allow(null);
      if v_touched then
        perform marketing.save_scope_version(v_existing.id, 'change', 'Proposal ' || p.ref || ' version ' || p.version_no, null, g.amount - coalesce(v_existing.approved_budget, 0), g.due_on, null);
        v_changed := v_changed + 1;
      end if;
    end if;
  end loop;
  perform marketing.allow('proposal_flow');
  update marketing.proposals set converted_at = now(), converted_by = v_me where id = p.id;
  perform marketing.allow(null);
  perform marketing.audit('marketing_proposal_converted', p.id, null, jsonb_build_object('created', v_made, 'changed', v_changed, 'approved_for_execution', v_ready));
  return jsonb_build_object('created', v_made, 'changed', v_changed, 'approved', v_ready, 'already_converted', false);
end $$;

-- 4. Money checks -----------------------------------------------------------------------------------------------------------
-- What the campaign (or the activity) would have spent or promised, compared with what was approved. Null: within budget.
create function marketing.over_budget(p_campaign uuid, p_activity uuid, p_except uuid, p_amount numeric, p_unplanned boolean) returns text language plpgsql stable security definer set search_path = '' as $$
declare c marketing.campaigns; a marketing.activities; v_used numeric;
begin
  if p_unplanned then return 'Not in the approved plan'; end if;
  if p_campaign is null then return null; end if;
  select * into c from marketing.campaigns where id = p_campaign;
  if c.approved_at is null then return 'The campaign is not approved yet'; end if;
  select coalesce(sum(greatest(e.committed, e.incurred)), 0) into v_used from marketing.v_expense_shares e where e.campaign_id = p_campaign and e.status = 'approved' and e.expense_id is distinct from p_except;
  if v_used + p_amount > coalesce(c.approved_budget, 0) then return 'Beyond the campaign''s approved budget by ' || to_char(v_used + p_amount - coalesce(c.approved_budget, 0), 'FM99,99,99,99,990.00'); end if;
  if p_activity is not null then
    select * into a from marketing.activities where id = p_activity;
    if a.approved_budget is not null then
      select coalesce(sum(greatest(e.committed_amount, e.incurred_amount)), 0) into v_used from marketing.expenses e where e.activity_id = p_activity and e.status = 'approved' and e.archived_at is null and e.id is distinct from p_except;
      if v_used + p_amount > a.approved_budget then return 'Beyond the activity''s approved budget by ' || to_char(v_used + p_amount - a.approved_budget, 'FM99,99,99,99,990.00'); end if;
    end if;
  end if;
  return null;
end $$;

-- 5. Approvals ----------------------------------------------------------------------------------------------------------------
create function marketing.open_approval(p_category text, p_entity text, p_id uuid, p_campaign uuid, p_activity uuid, p_title text, p_payload jsonb, p_reason text, p_version integer) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me public.user_profiles; r marketing.approval_rules; v_id uuid; v_to uuid; v_tenant uuid;
begin
  select * into v_me from public.current_profile(); v_tenant := v_me.tenant_id;
  select * into r from marketing.approval_rules where tenant_id = v_tenant and category = p_category and archived_at is null;
  v_to := (r.approver_ids)[1];
  begin
    insert into marketing.approvals (tenant_id, ref, category, entity, entity_id, entity_version, campaign_id, activity_id, title, payload, reason, levels, assigned_to, requested_by)
    values (v_tenant, marketing.next_ref(v_tenant, 'APR'), p_category, p_entity, p_id, p_version, p_campaign, p_activity, left(p_title, 300), coalesce(p_payload, '{}'), nullif(btrim(p_reason), ''), greatest(1, coalesce(cardinality(r.approver_ids), 1)), v_to, v_me.id) returning id into v_id;
  exception when unique_violation then raise exception 'This is already waiting for approval' using errcode = '23505';
  end;
  perform marketing.audit('marketing_approval_requested', v_id, null, jsonb_build_object('category', p_category, 'entity', p_entity, 'entity_id', p_id, 'reason', p_reason));
  perform marketing.notify(v_tenant, case when v_to is not null then array[v_to] else array_remove(marketing.people_who(v_tenant, 'approve'), v_me.id) end,
    'Approval needed', p_title, '/marketing/approvals?approval=' || v_id, v_id, 'approval:' || v_id || ':1', 'high');
  return v_id;
end $$;

create function marketing.campaign_open_work(p_campaign uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'open_activities', count(*) filter (where a.child_count = 0 and a.approval_status = 'approved' and a.execution_status not in ('completed', 'cancelled')),
    'unapproved_activities', count(*) filter (where a.child_count = 0 and a.approval_status <> 'approved' and a.execution_status <> 'cancelled'),
    'pending_performance', count(*) filter (where a.child_count = 0 and a.execution_status = 'completed' and a.requires_performance and a.performance_status <> 'final'),
    'pending_approvals', (select count(*) from marketing.approvals x where x.campaign_id = p_campaign and x.status = 'pending' and x.category <> 'campaign_closure'))
    from marketing.activities a where a.campaign_id = p_campaign and a.archived_at is null
$$;

create function marketing.request_approval(p_category text, p_entity text, p_id uuid, p_payload jsonb, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; a marketing.activities; p marketing.proposals; l marketing.plan_items; o marketing.collaborations; b marketing.budgets; v jsonb := coalesce(p_payload, '{}'); k text; i jsonb; v_id uuid; v_open jsonb;
  v_reason text := nullif(btrim(p_reason), ''); v_missing text[];
begin
  if p_entity = 'campaign' then
    select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id for update;
    if c.id is null or not marketing.may_plan(s, c.id) then raise exception 'Campaign not found or not yours to change' using errcode = '42501'; end if;
    if c.archived_at is not null or c.is_template then raise exception 'This is not a live campaign' using errcode = '22023'; end if;
    if p_category = 'campaign_plan' and c.approved_at is null then
      if c.status not in ('draft', 'planning') then raise exception 'This plan cannot be sent for approval now' using errcode = '22023'; end if;
      v_missing := array_remove(array[case when nullif(btrim(c.objective), '') is null then 'the objective' end, case when c.proposed_start is null or c.proposed_end is null then 'the dates' end, case when c.owner_id is null then 'the campaign owner' end,
        case when not exists (select 1 from marketing.kpi_targets t where t.campaign_id = c.id and t.archived_at is null) then 'a KPI target' end,
        case when not exists (select 1 from marketing.activities x where x.campaign_id = c.id and x.archived_at is null) then 'the main activities' end], null);
      if cardinality(v_missing) > 0 then raise exception 'Still to add before approval: %', array_to_string(v_missing, ', ') using errcode = '22023'; end if;
      perform marketing.allow('campaign_flow');
      update marketing.campaigns set held_from = c.status, status = 'awaiting_approval' where id = c.id;
      perform marketing.allow(null);
      -- What the approver reads. Nothing is applied from it: the decision approves the locked plan itself.
      v := jsonb_strip_nulls(jsonb_build_object('objective', c.objective, 'start', c.proposed_start, 'end', c.proposed_end, 'budget', c.proposed_budget, 'stores', c.branch_ids, 'cities', c.cities, 'accountable_id', c.accountable_id,
        'main_activities', (select jsonb_agg(x.name order by x.sort_order, x.created_at) from marketing.activities x where x.campaign_id = c.id and x.parent_id is null and x.archived_at is null),
        'kpi_targets', (select jsonb_object_agg(k.name, t.target) from marketing.kpi_targets t join marketing.kpis k on k.id = t.kpi_id where t.campaign_id = c.id and t.activity_id is null and t.archived_at is null)));
    elsif p_category in ('campaign_plan', 'campaign_budget') then
      if c.status in ('closed', 'cancelled', 'awaiting_final_review', 'awaiting_approval') then raise exception 'This campaign cannot change now' using errcode = '22023'; end if;
      if p_category = 'campaign_budget' then
        if not s.sees_money then raise exception 'You cannot see or change amounts' using errcode = '42501'; end if;
        if c.approved_at is null then raise exception 'The first budget is approved with the campaign plan' using errcode = '22023'; end if;
        if v - 'approved_budget' <> '{}' or jsonb_typeof(v -> 'approved_budget') is distinct from 'number' or (v ->> 'approved_budget')::numeric < 0 then raise exception 'Enter the new budget' using errcode = '22023'; end if;
      else
        for k in select jsonb_object_keys(v) loop
          if k not in ('name', 'brand_id', 'proposed_start', 'proposed_end', 'reach', 'branch_ids', 'cities', 'objective', 'proposition', 'offer_details', 'expected_leads', 'expected_qualified', 'expected_appointments', 'expected_footfall', 'expected_new_customers', 'expected_sales') then
            raise exception '% is not part of the approved plan', k using errcode = '22023'; end if;
        end loop;
        if v = '{}' then raise exception 'Nothing to change' using errcode = '22023'; end if;
      end if;
      if v_reason is null then raise exception 'Give the reason for the change' using errcode = '22023'; end if;
      v := jsonb_build_object('patch', v, 'before', (select jsonb_object_agg(key, value) from jsonb_each(to_jsonb(c)) where v ? key));
    elsif p_category = 'campaign_concept' then null;
    elsif p_category = 'campaign_closure' then
      if c.status not in ('execution_completed', 'awaiting_performance') then raise exception 'Complete the execution first' using errcode = '22023'; end if;
      v_open := marketing.campaign_open_work(c.id);
      if ((v_open ->> 'open_activities')::integer + (v_open ->> 'unapproved_activities')::integer + (v_open ->> 'pending_performance')::integer + (v_open ->> 'pending_approvals')::integer) > 0 and v_reason is null then
        raise exception 'Some work or reports are still open. Write the exceptions to close with them.' using errcode = '22023'; end if;
      v := jsonb_build_object('open', v_open);
      perform marketing.allow('campaign_flow');
      update marketing.campaigns set held_from = c.status, status = 'awaiting_final_review', completion_exceptions = v_reason where id = c.id;
      perform marketing.allow(null);
    else raise exception 'This approval is not for a campaign' using errcode = '22023'; end if;
    select version into c.version from marketing.campaigns where id = c.id;
    return marketing.open_approval(p_category, 'campaign', c.id, c.id, null, c.name, v, p_reason, c.version);

  elsif p_entity = 'plan_item' and p_category = 'campaign_concept' then
    perform marketing.need('manage');
    select * into l from marketing.plan_items where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    if l.id is null then raise exception 'Plan not found' using errcode = 'P0002'; end if;
    if l.approval_status in ('pending', 'approved') then raise exception 'This plan is already %', l.approval_status using errcode = '22023'; end if;
    perform marketing.allow('plan_flow'); update marketing.plan_items set approval_status = 'pending' where id = l.id; perform marketing.allow(null);
    return marketing.open_approval(p_category, 'plan_item', l.id, null, null, l.title, '{}', p_reason, l.version + 1);

  elsif p_entity = 'proposal' and p_category = 'agency_proposal' then
    select * into p from marketing.proposals where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    if p.id is null or not marketing.may_plan(s, p.campaign_id) then raise exception 'Proposal not found or not yours to change' using errcode = '42501'; end if;
    if p.status not in ('draft', 'under_review', 'revision_requested') then raise exception 'This proposal is %', replace(p.status, '_', ' ') using errcode = '22023'; end if;
    if not exists (select 1 from marketing.proposal_items x where x.proposal_id = p.id and x.archived_at is null) then raise exception 'Add the proposed deliverables first' using errcode = '22023'; end if;
    perform marketing.allow('proposal_flow'); update marketing.proposals set status = 'pending_approval' where id = p.id; perform marketing.allow(null);
    perform marketing.refresh_scope(p.activity_id);
    return marketing.open_approval(p_category, 'proposal', p.id, p.campaign_id, p.activity_id, p.title, '{}', p_reason, p.version + 1);

  elsif p_entity = 'collaboration' and p_category in ('influencer_selection', 'agency_commercials', 'creative_concept', 'final_creative') then
    select * into o from marketing.collaborations where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    select * into a from marketing.activities where id = o.activity_id;
    if o.id is null or not marketing.may_work(s, a) then raise exception 'Collaboration not found or not yours to change' using errcode = '42501'; end if;
    if p_category = 'agency_commercials' then
      if not s.sees_money then raise exception 'You cannot see or change amounts' using errcode = '42501'; end if;
      if coalesce((v ->> 'amount')::numeric, o.proposed_commercial) is null then raise exception 'Enter the commercial amount' using errcode = '22023'; end if;
      v := jsonb_build_object('amount', coalesce((v ->> 'amount')::numeric, o.proposed_commercial), 'before', o.approved_commercial);
    else v := '{}'; end if;
    perform marketing.allow('collaboration_flow');
    update marketing.collaborations set selection_status = case when p_category = 'influencer_selection' then 'pending' else selection_status end, commercial_status = case when p_category = 'agency_commercials' then 'pending' else commercial_status end,
      content_status = case when p_category in ('creative_concept', 'final_creative') then 'pending' else content_status end where id = o.id;
    perform marketing.allow(null);
    return marketing.open_approval(p_category, 'collaboration', o.id, o.campaign_id, o.activity_id, (select i2.name from marketing.influencers i2 where i2.id = o.influencer_id) || ' · ' || a.name, v, p_reason, o.version + 1);

  elsif p_entity = 'activity' then
    select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    if a.id is null or not marketing.may_work(s, a) then raise exception 'Activity not found or not yours to change' using errcode = '42501'; end if;
    if p_category = 'additional_scope' then
      if a.approval_status <> 'approved' then raise exception 'This scope is not approved yet. Change it directly.' using errcode = '22023'; end if;
      if a.execution_status in ('completed', 'cancelled', 'submitted') then raise exception 'Reopen the activity to change its scope' using errcode = '22023'; end if;
      if v_reason is null then raise exception 'Give the reason for the change' using errcode = '22023'; end if;
      if v - array['items', 'additional_budget', 'new_deadline'] <> '{}' then raise exception 'Unknown scope change' using errcode = '22023'; end if;
      if v ? 'additional_budget' and not s.sees_money then raise exception 'You cannot see or change amounts' using errcode = '42501'; end if;
      for i in select * from jsonb_array_elements(coalesce(v -> 'items', '[]')) loop
        if coalesce((i ->> 'quantity')::numeric, 0) <= 0 then raise exception 'Enter a quantity for every line' using errcode = '22023'; end if;
        if i ? 'deliverable_id' then
          if not exists (select 1 from marketing.deliverables d where d.id = (i ->> 'deliverable_id')::uuid and d.activity_id = a.id and d.archived_at is null and (i ->> 'quantity')::numeric >= d.accepted_qty) then raise exception 'A quantity cannot go below what is already accepted' using errcode = '22023'; end if;
        elsif nullif(btrim(i ->> 'name'), '') is null then raise exception 'Name every new deliverable' using errcode = '22023'; end if;
      end loop;
      if jsonb_array_length(coalesce(v -> 'items', '[]')) = 0 and (v ->> 'additional_budget') is null and (v ->> 'new_deadline') is null then raise exception 'Nothing to change' using errcode = '22023'; end if;
      if (v ->> 'new_deadline')::date < a.planned_start then raise exception 'The deadline is before the start' using errcode = '22023'; end if;
      perform marketing.allow('activity_flow'); update marketing.activities set scope_status = 'change_requested' where id = a.id; perform marketing.allow(null);
    elsif p_category = 'activity_plan' then
      if not marketing.may_plan(s, a.campaign_id) then raise exception 'This activity is not yours to plan' using errcode = '42501'; end if;
      if a.approval_status = 'approved' then raise exception 'This activity is already approved' using errcode = '22023'; end if;
      v_reason := marketing.activity_gap(a.id); if v_reason is not null then raise exception '%', v_reason using errcode = '22023'; end if;
      v := marketing.activity_request(a.id);
    elsif p_category not in ('creative_concept', 'final_creative', 'agency_commercials') then raise exception 'This approval is not for an activity' using errcode = '22023';
    end if;
    return marketing.open_approval(p_category, 'activity', a.id, a.campaign_id, a.id, a.name, v, p_reason, a.version);

  elsif p_entity = 'budget' and p_category = 'campaign_budget' then
    perform marketing.need('finance');
    select * into b from marketing.budgets where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
    if b.id is null then raise exception 'Budget not found' using errcode = 'P0002'; end if;
    if b.approved is not null and v_reason is null then raise exception 'Give the reason for the change' using errcode = '22023'; end if;
    perform marketing.allow('budget_flow'); update marketing.budgets set approval_status = 'pending' where id = b.id; perform marketing.allow(null);
    return marketing.open_approval(p_category, 'budget', b.id, null, null, 'Budget ' || b.financial_year || '-' || right((b.financial_year + 1)::text, 2) || ' · ' || b.level, jsonb_build_object('proposed', b.proposed, 'before', b.approved), p_reason, b.version + 1);
  end if;
  raise exception 'This cannot be sent for this approval' using errcode = '22023';
end $$;

create function marketing.apply_decision(p marketing.approvals, p_decision text, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select id from public.current_profile()); c marketing.campaigns; a marketing.activities; i jsonb; v_cols text; v_yes boolean := p_decision = 'approved';
begin
  if p.entity = 'campaign' then
    select * into c from marketing.campaigns where id = p.entity_id for update;
    perform marketing.allow('campaign_flow');
    if p.category = 'campaign_plan' and not p.payload ? 'patch' then
      if v_yes then update marketing.campaigns set status = 'approved', held_from = null, approved_at = now(), approved_by = v_me, approved_budget = coalesce(proposed_budget, 0), original_budget = coalesce(proposed_budget, 0) where id = c.id;
      else update marketing.campaigns set status = coalesce(held_from, 'planning'), held_from = null where id = c.id; end if;
    elsif p.category in ('campaign_plan', 'campaign_budget') and v_yes then
      select string_agg(format('%1$I = r.%1$I', x), ', ') into v_cols from jsonb_object_keys(p.payload -> 'patch') x;
      execute format('update marketing.campaigns t set %s from jsonb_populate_record(null::marketing.campaigns, $2) r where t.id = $1', v_cols) using c.id, p.payload -> 'patch';
      perform marketing.audit(case when p.category = 'campaign_budget' then 'marketing_campaign_budget_changed' else 'marketing_campaign_plan_changed' end, c.id, p.payload -> 'before', p.payload -> 'patch');
    elsif p.category = 'campaign_closure' then
      if v_yes then
        update marketing.campaigns set status = 'closed', held_from = null, closed_at = now() where id = c.id;
        perform marketing.close_campaign(c.id);
      else update marketing.campaigns set status = coalesce(held_from, 'execution_completed'), held_from = null where id = c.id; end if;
    end if;
    perform marketing.allow(null);
  elsif p.entity = 'plan_item' then
    perform marketing.allow('plan_flow'); update marketing.plan_items set approval_status = case p_decision when 'withdrawn' then 'not_requested' else p_decision end where id = p.entity_id; perform marketing.allow(null);
  elsif p.entity = 'proposal' then
    perform marketing.allow('proposal_flow');
    update marketing.proposals set status = case p_decision when 'approved' then 'approved' when 'rejected' then 'rejected' when 'correction' then 'revision_requested' else 'under_review' end, approved_at = case when v_yes then now() end where id = p.entity_id;
    perform marketing.allow(null);
    perform marketing.refresh_scope(p.activity_id);
  elsif p.entity = 'collaboration' then
    perform marketing.allow('collaboration_flow');
    update marketing.collaborations set
      selection_status = case when p.category = 'influencer_selection' then case p_decision when 'withdrawn' then 'not_requested' else p_decision end else selection_status end,
      commercial_status = case when p.category = 'agency_commercials' then case p_decision when 'withdrawn' then 'not_requested' else p_decision end else commercial_status end,
      approved_commercial = case when p.category = 'agency_commercials' and v_yes then (p.payload ->> 'amount')::numeric else approved_commercial end,
      content_status = case when p.category in ('creative_concept', 'final_creative') then case p_decision when 'withdrawn' then 'not_requested' else p_decision end else content_status end where id = p.entity_id;
    perform marketing.allow(null);
  elsif p.entity = 'activity' and p.category = 'activity_plan' then
    if v_yes then
      if p.payload is distinct from marketing.activity_request(p.entity_id) and not exists (select 1 from marketing.activities x where x.id = p.entity_id and x.approval_status = 'approved') then raise exception 'The activity changed after it was sent. Send it back and ask again.' using errcode = '22023'; end if;
      perform marketing.approve_activity(p.entity_id);
    end if;
  elsif p.entity = 'activity' and p.category = 'additional_scope' then
    select * into a from marketing.activities where id = p.entity_id for update;
    if v_yes then
      perform marketing.allow('scope_change');
      for i in select * from jsonb_array_elements(coalesce(p.payload -> 'items', '[]')) loop
        if i ? 'deliverable_id' then update marketing.deliverables set approved_qty = (i ->> 'quantity')::numeric, due_on = coalesce((i ->> 'due_on')::date, due_on) where id = (i ->> 'deliverable_id')::uuid;
        else insert into marketing.deliverables (tenant_id, activity_id, name, unit, approved_qty, due_on, sort_order, added_by_change) values (a.tenant_id, a.id, btrim(i ->> 'name'), coalesce(nullif(btrim(i ->> 'unit'), ''), 'item'), (i ->> 'quantity')::numeric, (i ->> 'due_on')::date, 500, p.id); end if;
      end loop;
      perform marketing.allow('activity_flow');
      update marketing.activities set scope_status = 'approved', approved_budget = case when p.payload ->> 'additional_budget' is not null then greatest(0, coalesce(approved_budget, 0) + (p.payload ->> 'additional_budget')::numeric) else approved_budget end,
        planned_end = coalesce((p.payload ->> 'new_deadline')::date, planned_end) where id = a.id;
      perform marketing.allow(null);
      perform marketing.save_scope_version(a.id, 'change', p.reason, p.payload, (p.payload ->> 'additional_budget')::numeric, (p.payload ->> 'new_deadline')::date, p.id);
      perform marketing.audit('marketing_scope_changed', a.id, jsonb_build_object('approved_budget', a.approved_budget, 'planned_end', a.planned_end), p.payload);
    else
      perform marketing.allow('activity_flow'); update marketing.activities set scope_status = 'approved' where id = a.id; perform marketing.allow(null);
    end if;
  elsif p.entity = 'expense' then
    perform marketing.allow('expense_flow');
    if p.payload ? 'patch' then
      if v_yes then update marketing.expenses set committed_amount = coalesce((p.payload -> 'patch' ->> 'committed_amount')::numeric, committed_amount), incurred_amount = coalesce((p.payload -> 'patch' ->> 'incurred_amount')::numeric, incurred_amount),
        incurred_on = coalesce((p.payload -> 'patch' ->> 'incurred_on')::date, incurred_on) where id = p.entity_id; end if;
    else update marketing.expenses set status = case when v_yes then 'approved' else 'rejected' end where id = p.entity_id; end if;
    perform marketing.allow(null);
  elsif p.entity = 'budget' then
    perform marketing.allow('budget_flow');
    update marketing.budgets set approval_status = case p_decision when 'withdrawn' then 'not_requested' else p_decision end, approved = case when v_yes then (p.payload ->> 'proposed')::numeric else approved end,
      original_approved = case when v_yes then coalesce(original_approved, (p.payload ->> 'proposed')::numeric) else original_approved end where id = p.entity_id;
    perform marketing.allow(null);
  elsif p.entity = 'report' then
    if v_yes then perform marketing.accept_report(p.entity_id); else perform marketing.return_report(p.entity_id, coalesce(p_note, 'Approval withdrawn'), case when p_decision = 'withdrawn' then 'withdrawn' else 'approval' end); end if;
  end if;
end $$;

create function marketing.decide(p_id uuid, p_decision text, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.user_profiles := marketing.actor(); s marketing.scope := marketing.scope(); p marketing.approvals; v_next uuid; v_self boolean; r marketing.approval_rules; v_note text := nullif(btrim(p_note), '');
begin
  select * into p from marketing.approvals where id = p_id and tenant_id = a.tenant_id for update;
  if p.id is null then raise exception 'Approval not found' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then raise exception 'This is already %', p.status using errcode = 'PT409'; end if;
  if p_decision = 'withdrawn' then
    if p.requested_by <> a.id and not (p.campaign_id is not null and marketing.may_plan(s, p.campaign_id)) then raise exception 'Only the person who asked can withdraw this' using errcode = '42501'; end if;
  elsif p_decision in ('approved', 'rejected', 'correction') then
    -- A named approver decides; a Super Admin can step in. Nobody named: anyone who approves and can see the record.
    if not (case when p.assigned_to is not null then p.assigned_to = a.id or a.user_role = 'super_admin'
                 else marketing.can('approve') and (p.campaign_id is null or marketing.sees_campaign(s, p.campaign_id)) end) then raise exception 'This is not yours to approve' using errcode = '42501'; end if;
    select coalesce((select allow_self_approval from marketing.settings where tenant_id = a.tenant_id), false) into v_self;
    if p.requested_by = a.id and not v_self then raise exception 'Someone else has to approve what you asked for' using errcode = '42501'; end if;
    if p_decision <> 'approved' and v_note is null then raise exception 'Write the reason' using errcode = '22023'; end if;
  else raise exception 'Unknown decision' using errcode = '22023'; end if;
  update marketing.approvals set status = p_decision, decided_by = a.id, decided_at = now(), remarks = v_note where id = p.id;
  perform marketing.audit('marketing_approval_' || p_decision, p.id, null, jsonb_build_object('category', p.category, 'entity', p.entity, 'entity_id', p.entity_id, 'level', p.level, 'remarks', v_note));
  if p_decision = 'approved' and p.level < p.levels then
    select * into r from marketing.approval_rules where tenant_id = p.tenant_id and category = p.category and archived_at is null;
    if (r.approver_ids)[p.level + 1] is not null then
      insert into marketing.approvals (tenant_id, ref, category, entity, entity_id, entity_version, campaign_id, activity_id, title, payload, reason, level, levels, assigned_to, requested_by)
      values (p.tenant_id, marketing.next_ref(p.tenant_id, 'APR'), p.category, p.entity, p.entity_id, p.entity_version, p.campaign_id, p.activity_id, p.title, p.payload, p.reason, p.level + 1, p.levels, (r.approver_ids)[p.level + 1], p.requested_by) returning id into v_next;
      perform marketing.notify(p.tenant_id, array[(r.approver_ids)[p.level + 1]], 'Approval needed', p.title, '/marketing/approvals?approval=' || v_next, v_next, 'approval:' || v_next || ':1', 'high');
      return jsonb_build_object('status', 'next_level', 'approval_id', v_next);
    end if;
  end if;
  perform marketing.apply_decision(p, p_decision, v_note);
  if p.requested_by <> a.id then
    perform marketing.notify(p.tenant_id, array[p.requested_by], case p_decision when 'approved' then 'Approved' when 'rejected' then 'Rejected' when 'correction' then 'Correction requested' else 'Request withdrawn' end,
      p.title || coalesce(' · ' || v_note, ''), '/marketing/approvals?approval=' || p.id, p.id, 'decision:' || p.id, case when p_decision = 'approved' then 'medium' else 'high' end);
  end if;
  return jsonb_build_object('status', p_decision);
end $$;

-- 6. Reports --------------------------------------------------------------------------------------------------------------------
create function marketing.template_for(a marketing.activities) returns uuid language sql stable security definer set search_path = '' as $$
  select v.id from marketing.report_templates t join marketing.report_template_versions v on v.template_id = t.id and v.version_no = t.published_version
   where t.tenant_id = a.tenant_id and t.archived_at is null and t.is_active and (t.is_default or t.id in ((select template_id from marketing.activity_types where id = a.activity_type_id), (select template_id from marketing.workstreams where id = a.workstream_id)))
   order by (t.id = (select template_id from marketing.activity_types where id = a.activity_type_id)) desc nulls last, (t.id = (select template_id from marketing.workstreams where id = a.workstream_id)) desc nulls last, t.is_default desc limit 1
$$;

create function marketing.schema_problem(p_tenant uuid, p_schema jsonb) returns text language plpgsql stable security definer set search_path = '' as $$
declare x jsonb; f jsonb; v_keys text[] := '{}'; t text;
begin
  if jsonb_typeof(p_schema -> 'sections') is distinct from 'array' or jsonb_array_length(p_schema -> 'sections') = 0 then return 'Add at least one section'; end if;
  for x in select * from jsonb_array_elements(p_schema -> 'sections') loop
    if nullif(btrim(x ->> 'title'), '') is null then return 'Every section needs a title'; end if;
    if coalesce(x ->> 'stage', 'completion') not in ('completion', 'performance') then return 'A section belongs to the completion or the performance report'; end if;
    for f in select * from jsonb_array_elements(coalesce(x -> 'fields', '[]')) loop
      t := f ->> 'type';
      if coalesce(f ->> 'key', '') !~ '^[a-z0-9_]{1,60}$' then return 'A field has no valid key'; end if;
      if f ->> 'key' = any (v_keys) then return 'Two fields share the key ' || (f ->> 'key'); end if;
      v_keys := v_keys || (f ->> 'key');
      if nullif(btrim(f ->> 'label'), '') is null then return 'Every field needs a label'; end if;
      if t is null or t not in ('text', 'long_text', 'number', 'currency', 'percent', 'date', 'time', 'select', 'multi_select', 'checkbox', 'url', 'evidence', 'table', 'kpi', 'derived', 'signature', 'record') then return 'Unknown field type for ' || (f ->> 'label'); end if;
      if t in ('select', 'multi_select') and coalesce(jsonb_array_length(f -> 'options'), 0) = 0 then return 'Add the choices for ' || (f ->> 'label'); end if;
      if t = 'table' and coalesce(jsonb_array_length(f -> 'columns'), 0) = 0 then return 'Add the columns of ' || (f ->> 'label'); end if;
      if t = 'kpi' and not exists (select 1 from marketing.kpis k where k.tenant_id = p_tenant and k.key = f ->> 'key' and k.aggregation <> 'ratio') then return (f ->> 'label') || ' is not a KPI that is entered'; end if;
      if t = 'derived' and (f ->> 'numerator' is null or f ->> 'denominator' is null) then return 'Choose what ' || (f ->> 'label') || ' is calculated from'; end if;
      if f ? 'show_if' and not (f -> 'show_if' ->> 'field') = any (v_keys) then return (f ->> 'label') || ' depends on a field that comes later or does not exist'; end if;
    end loop;
  end loop;
  return null;
end $$;

-- What is still missing before this report can be sent: the template's own rules, checked here whatever the screen did.
create function marketing.report_problems(p_report uuid) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare r marketing.reports; a marketing.activities; v marketing.report_template_versions; x jsonb; f jsonb; d jsonb; o text[] := '{}'; t text; v_value jsonb; v_shown boolean; v_n integer; c jsonb; w jsonb;
begin
  select * into r from marketing.reports where id = p_report; select * into a from marketing.activities where id = r.activity_id; select * into v from marketing.report_template_versions where id = r.template_version_id; d := r.data;
  if r.kind = 'completion' then
    if nullif(btrim(r.execution_summary), '') is null then o := o || 'Execution summary'::text; end if;
    if r.completed_on is null then o := o || 'Completion date'::text; elsif r.completed_on > marketing.today() then o := o || 'The completion date is in the future'::text; end if;
    if r.completed_on > a.planned_end and nullif(btrim(r.delay_reason), '') is null then o := o || 'Reason for the delay'::text; end if;
    if r.scope_fulfilled is null then o := o || 'Was the approved scope fulfilled?'::text; end if;
    if r.quality_satisfactory is null then o := o || 'Was the quality satisfactory?'::text; end if;
    select o || coalesce(array_agg('Reason for the difference in "' || n.name || '"'), '{}') into o from marketing.report_lines l join marketing.deliverables n on n.id = l.deliverable_id
     where l.report_id = r.id and l.delivered_qty <> l.approved_qty and nullif(btrim(l.variance_reason), '') is null;
    if exists (select 1 from marketing.expenses e where e.activity_id = a.id and e.archived_at is null and e.status = 'approved' having sum(e.incurred_amount) > a.approved_budget) and nullif(btrim(r.additional_expense_reason), '') is null then o := o || 'Reason for the additional expense'::text; end if;
    select count(*) into v_n from marketing.evidence e where e.activity_id = a.id and e.archived_at is null and e.status <> 'rejected' and e.audience = 'work';
    if v_n < v.min_evidence then o := o || format('Proof of execution: %s of %s added', v_n, v.min_evidence); end if;
  else
    if r.period_start is null or r.period_end is null then o := o || 'Measurement period'::text; end if;
  end if;
  for x in select * from jsonb_array_elements(v.schema -> 'sections') loop
    continue when coalesce(x ->> 'stage', 'completion') <> r.kind;
    for f in select * from jsonb_array_elements(coalesce(x -> 'fields', '[]')) loop
      t := f ->> 'type'; v_value := d -> (f ->> 'key');
      v_shown := not f ? 'show_if' or coalesce(d ->> (f -> 'show_if' ->> 'field'), '') = coalesce(f -> 'show_if' ->> 'equals', '');
      continue when not v_shown or t in ('derived', 'record');
      if t = 'evidence' then
        select count(*) into v_n from marketing.evidence e where e.activity_id = a.id and e.category = f ->> 'key' and e.archived_at is null and e.status <> 'rejected';
        if v_n < coalesce((f ->> 'min')::integer, case when (f ->> 'required')::boolean then 1 else 0 end) then o := o || (f ->> 'label'); end if;
        continue;
      elsif t = 'kpi' then
        if coalesce((f ->> 'required')::boolean, false) and not coalesce(d -> '_unavailable', '[]') ? (f ->> 'key')
           and not exists (select 1 from marketing.kpi_measurements m join marketing.kpis k on k.id = m.kpi_id where m.report_id = r.id and k.key = f ->> 'key' and m.actual is not null) then o := o || (f ->> 'label'); end if;
        continue;
      end if;
      -- A row or a text with nothing in it is not an answer.
      if t = 'table' and jsonb_typeof(v_value) = 'array' then
        select jsonb_agg(line.item) into v_value from jsonb_array_elements(v_value) line(item) where jsonb_typeof(line.item) <> 'object' or exists (select 1 from jsonb_each_text(line.item) part where btrim(part.value) <> '');
      end if;
      if v_value is null or v_value in ('null', '[]') or (jsonb_typeof(v_value) = 'string' and btrim(v_value #>> '{}') = '') or (t = 'checkbox' and v_value = 'false') then
        -- Notes kept for a verifier or approver are theirs to fill, not the submitter's.
        if coalesce((f ->> 'required')::boolean, false) and coalesce(f ->> 'editable_by', 'anyone') = 'anyone' then o := o || (f ->> 'label'); end if;
        continue;
      end if;
      if t in ('number', 'currency', 'percent') then
        if jsonb_typeof(v_value) <> 'number' then o := o || ((f ->> 'label') || ' must be a number');
        elsif (f ? 'min' and (v_value #>> '{}')::numeric < (f ->> 'min')::numeric) or (f ? 'max' and (v_value #>> '{}')::numeric > (f ->> 'max')::numeric) or ((v_value #>> '{}')::numeric < 0 and not f ? 'min') then o := o || ((f ->> 'label') || ' is out of range'); end if;
      elsif t = 'date' and (v_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then o := o || ((f ->> 'label') || ' must be a date');
      elsif t = 'url' and (v_value #>> '{}') !~ '^https?://[^\s]+$' then o := o || ((f ->> 'label') || ' must be a link');
      elsif t = 'select' and not (f -> 'options') @> jsonb_build_array(v_value) then o := o || ((f ->> 'label') || ' is not one of the choices');
      elsif t = 'multi_select' and not (f -> 'options') @> v_value then o := o || ((f ->> 'label') || ' is not one of the choices');
      elsif t = 'table' then
        if jsonb_typeof(v_value) <> 'array' then o := o || ((f ->> 'label') || ' is not a table');
        else for w in select * from jsonb_array_elements(v_value) loop for c in select * from jsonb_array_elements(f -> 'columns') loop
          if coalesce((c ->> 'required')::boolean, false) and nullif(w ->> (c ->> 'key'), '') is null then o := o || ((f ->> 'label') || ': ' || (c ->> 'label')); exit; end if;
        end loop; end loop; end if;
      end if;
    end loop;
  end loop;
  return o;
end $$;

create function marketing.report_snapshot(p_report uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) || jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('name', d.name, 'unit', d.unit) order by d.sort_order) from marketing.report_lines l join marketing.deliverables d on d.id = l.deliverable_id where l.report_id = r.id), '[]'::jsonb),
    'kpis', coalesce((select jsonb_agg(jsonb_build_object('key', k.key, 'name', k.name, 'target', m.target, 'actual', m.actual, 'source', m.source) order by k.name) from marketing.kpi_measurements m join marketing.kpis k on k.id = m.kpi_id where m.report_id = r.id), '[]'::jsonb),
    'evidence', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', coalesce(e.title, e.file_name, e.url), 'status', e.status)) from marketing.evidence e where e.activity_id = r.activity_id and e.archived_at is null and r.kind = 'completion'), '[]'::jsonb))
    from marketing.reports r where r.id = p_report
$$;
create function marketing.keep_revision(p_report uuid, p_action text, p_note text) returns void language sql security definer set search_path = '' as $$
  insert into marketing.report_revisions (tenant_id, report_id, revision, action, note, snapshot, created_by) select r.tenant_id, r.id, r.revision, p_action, nullif(btrim(p_note), ''), marketing.report_snapshot(r.id), (select id from public.current_profile()) from marketing.reports r where r.id = p_report
$$;

create function marketing.open_report(p_activity uuid, p_kind text, p_checkpoint uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; v_id uuid; v_template uuid; k marketing.performance_checkpoints;
begin
  select * into a from marketing.activities where id = p_activity and tenant_id = s.tenant_id for update;
  if a.id is null or not marketing.sees_activity(s, a.id) then raise exception 'Activity not found' using errcode = 'P0002'; end if;
  if p_kind = 'completion' then select id into v_id from marketing.reports where activity_id = a.id and kind = 'completion' and archived_at is null;
  elsif p_kind = 'performance' then
    select * into k from marketing.performance_checkpoints where id = p_checkpoint and activity_id = a.id and archived_at is null;
    if k.id is null then raise exception 'Choose the performance date to report' using errcode = '22023'; end if;
    select id into v_id from marketing.reports where checkpoint_id = k.id and archived_at is null;
  else raise exception 'Unknown report' using errcode = '22023'; end if;
  if v_id is not null then return v_id; end if;
  if not marketing.may_work(s, a) then raise exception 'Only the people on this activity can report it' using errcode = '42501'; end if;
  if a.child_count > 0 then raise exception 'This activity''s report is made from its sub-activities' using errcode = '22023'; end if;
  if a.approval_status <> 'approved' then raise exception 'This activity is not approved for execution yet' using errcode = '22023'; end if;
  if p_kind = 'completion' and a.execution_status in ('completed', 'cancelled') then raise exception 'This activity is %', a.execution_status using errcode = '22023'; end if;
  if p_kind = 'performance' and a.execution_status <> 'completed' then raise exception 'Complete the activity first' using errcode = '22023'; end if;
  -- Both reports of an activity use one version of its template, also when a newer one was published in between.
  v_template := coalesce((select r.template_version_id from marketing.reports r where r.activity_id = a.id and r.kind = 'completion' and r.archived_at is null), marketing.template_for(a));
  if v_template is null then raise exception 'No published report template. Ask for one in Marketing Settings.' using errcode = '22023'; end if;
  insert into marketing.reports (tenant_id, kind, campaign_id, activity_id, template_version_id, checkpoint_id, reported_by, actual_start, completed_on, period_start, period_end)
  values (a.tenant_id, p_kind, a.campaign_id, a.id, v_template, case when p_kind = 'performance' then p_checkpoint end, s.profile_id, case when p_kind = 'completion' then coalesce(a.actual_start, a.planned_start) end, case when p_kind = 'completion' then marketing.today() end,
    case when p_kind = 'performance' then a.actual_end end, case when p_kind = 'performance' then least(k.due_on, marketing.today()) end) returning id into v_id;
  if p_kind = 'completion' then
    insert into marketing.report_lines (report_id, deliverable_id, tenant_id, approved_qty, delivered_qty, completed_on)
    select v_id, d.id, d.tenant_id, d.approved_qty, d.delivered_qty, null from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null;
  end if;
  insert into marketing.kpi_measurements (tenant_id, report_id, campaign_id, activity_id, kpi_id, target)
  select a.tenant_id, v_id, a.campaign_id, a.id, t.kpi_id, t.target from marketing.kpi_targets t join marketing.kpis q on q.id = t.kpi_id and q.aggregation <> 'ratio' where t.activity_id = a.id and t.archived_at is null and p_kind = 'performance';
  perform marketing.audit('marketing_report_started', v_id, null, jsonb_build_object('kind', p_kind, 'activity_id', a.id));
  return v_id;
end $$;

create function marketing.save_report(p_id uuid, p_version integer, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); r marketing.reports; a marketing.activities; v marketing.report_template_versions; v_cols text; l jsonb; k jsonb; v_kpi uuid; f jsonb; v_data jsonb; v_fields text[] := '{actual_start,completed_on,period_start,period_end,delay_reason,execution_summary,additional_expense_reason,scope_fulfilled,deadline_met,quality_satisfactory,targets_achieved,repeat_activity,reuse_agency,not_completed,additional_work,challenges,corrective_actions,worked_well,improvements}';
  v_core jsonb := coalesce(p_data -> 'fields', '{}'); x text; v_open boolean;
begin
  select * into r from marketing.reports where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if r.id is null or not marketing.sees_activity(s, r.activity_id) then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if r.version <> p_version then perform marketing.conflict(); end if;
  select * into a from marketing.activities where id = r.activity_id; select * into v from marketing.report_template_versions where id = r.template_version_id;
  v_open := r.status in ('draft', 'corrections_required') and marketing.may_work(s, a);
  if r.status in ('approved', 'finalised') then raise exception 'This report is %. Reopen it with a reason to change it.', r.status using errcode = '42501'; end if;
  if v_core ? 'owner_remarks' and not (a.owner_id = s.profile_id or a.accountable_id = s.profile_id or marketing.may_plan(s, a.campaign_id)) then raise exception 'Owner remarks are for the internal owner' using errcode = '42501'; end if;
  if v_core ? 'mis_remarks' and not marketing.can('verify') then raise exception 'MIS remarks are for the person who verifies' using errcode = '42501'; end if;
  if v_core ? 'cmo_remarks' and not marketing.can('approve') then raise exception 'CMO remarks are for the approver' using errcode = '42501'; end if;
  if not v_open and (v_core - array['owner_remarks', 'mis_remarks', 'cmo_remarks'] <> '{}' or p_data ? 'lines' or p_data ? 'kpis') then raise exception 'This report is with the verifiers. Ask for corrections to change it.' using errcode = '42501'; end if;
  for x in select jsonb_object_keys(v_core) loop if not x = any (v_fields || '{owner_remarks,mis_remarks,cmo_remarks}'::text[]) then raise exception '% cannot be changed here', x using errcode = '22023'; end if; end loop;
  -- Answers to the template's questions: only questions that exist, and only by those allowed to answer them.
  v_data := r.data;
  for x in select jsonb_object_keys(coalesce(p_data -> 'data', '{}')) loop
    if x = '_unavailable' then
      if not v_open then raise exception 'This report is with the verifiers' using errcode = '42501'; end if;
    else
      select q into f from jsonb_array_elements(v.schema -> 'sections') y, jsonb_array_elements(coalesce(y -> 'fields', '[]')) q where q ->> 'key' = x and coalesce(y ->> 'stage', 'completion') = r.kind;
      if f is null or f ->> 'type' in ('kpi', 'derived', 'evidence', 'record') then raise exception 'Unknown question: %', x using errcode = '22023'; end if;
      if not (case coalesce(f ->> 'editable_by', 'anyone') when 'verifier' then marketing.can('verify') when 'approver' then marketing.can('approve') else v_open end) then raise exception '% is not yours to fill', f ->> 'label' using errcode = '42501'; end if;
    end if;
    v_data := v_data || jsonb_build_object(x, p_data -> 'data' -> x);
  end loop;
  if octet_length(v_data::text) > 200000 then raise exception 'This report is too long' using errcode = '22023'; end if;
  for x in select jsonb_object_keys(v_core) loop if jsonb_typeof(v_core -> x) = 'string' then v_core := v_core || jsonb_build_object(x, nullif(btrim(v_core ->> x), '')); end if; end loop;
  select string_agg(format('%1$I = q.%1$I', y), ', ') into v_cols from jsonb_object_keys(v_core) y;
  execute format('update marketing.reports t set data = $3 %s from jsonb_populate_record(null::marketing.reports, $2) q where t.id = $1', coalesce(', ' || v_cols, '')) using r.id, v_core, v_data;
  for l in select * from jsonb_array_elements(coalesce(p_data -> 'lines', '[]')) loop
    update marketing.report_lines set delivered_qty = coalesce((l ->> 'delivered_qty')::numeric, 0), accepted_qty = 0, rejected_qty = 0, completed_on = (l ->> 'completed_on')::date, variance_reason = nullif(btrim(l ->> 'variance_reason'), '')
     where report_id = r.id and deliverable_id = (l ->> 'deliverable_id')::uuid;
    if not found then raise exception 'That deliverable is not on this report' using errcode = '22023'; end if;
  end loop;
  for k in select * from jsonb_array_elements(coalesce(p_data -> 'kpis', '[]')) loop
    select id into v_kpi from marketing.kpis where tenant_id = s.tenant_id and key = k ->> 'key' and aggregation <> 'ratio';
    if v_kpi is null then raise exception 'Unknown KPI: %', k ->> 'key' using errcode = '22023'; end if;
    -- The target comes from the approved plan, never from the report.
    insert into marketing.kpi_measurements (tenant_id, report_id, campaign_id, activity_id, kpi_id, target, actual, source)
    values (s.tenant_id, r.id, r.campaign_id, r.activity_id, v_kpi, (select t.target from marketing.kpi_targets t where t.activity_id = r.activity_id and t.kpi_id = v_kpi and t.archived_at is null), (k ->> 'actual')::numeric, nullif(btrim(k ->> 'source'), ''))
    on conflict (report_id, kpi_id) do update set actual = excluded.actual, source = excluded.source, target = excluded.target;
  end loop;
  perform marketing.audit('marketing_report_saved', r.id, null, jsonb_build_object('revision', r.revision, 'fields', (select jsonb_agg(y) from jsonb_object_keys(v_core) y)));
  return jsonb_build_object('id', r.id, 'version', (select version from marketing.reports where id = r.id), 'missing', to_jsonb(marketing.report_problems(r.id)));
end $$;

-- The performance status of an activity, from its checkpoints and their reports.
create function marketing.refresh_performance(p_activity uuid) returns void language plpgsql security definer set search_path = '' as $$
declare a marketing.activities; v_new text; v_final boolean; v_open integer; v_waiting integer; v_verified integer; v_allow text := current_setting('marketing.allow', true);
begin
  select * into a from marketing.activities where id = p_activity;
  select bool_or(k.is_final and r.status in ('approved', 'finalised')), count(*) filter (where r.id is null or r.status in ('draft', 'corrections_required')), count(*) filter (where r.status in ('submitted', 'resubmitted', 'under_verification')), count(*) filter (where r.status in ('approved', 'finalised'))
    into v_final, v_open, v_waiting, v_verified from marketing.performance_checkpoints k left join marketing.reports r on r.checkpoint_id = k.id and r.archived_at is null where k.activity_id = a.id and k.archived_at is null;
  v_new := case when not a.requires_performance then 'not_applicable' when coalesce(v_final, false) then 'final' when v_waiting > 0 then 'submitted' when v_verified > 0 and v_open > 0 then 'partial' when v_verified > 0 then 'verified' else 'not_due' end;
  perform marketing.allow('activity_flow');
  update marketing.activities set performance_status = v_new where id = a.id and performance_status <> v_new;
  -- Nothing more to collect: the approved reports of this activity are final.
  if v_new in ('final', 'not_applicable') then perform marketing.allow('report_flow'); update marketing.reports set status = 'finalised' where activity_id = a.id and status = 'approved' and archived_at is null; end if;
  perform set_config('marketing.allow', coalesce(v_allow, ''), true);
end $$;

create function marketing.accept_report(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare r marketing.reports; a marketing.activities; v_days integer[]; n integer; v_me uuid := (select id from public.current_profile());
begin
  select * into r from marketing.reports where id = p_id for update; select * into a from marketing.activities where id = r.activity_id for update;
  perform marketing.allow('report_flow');
  update marketing.reports set status = 'approved', approved_by = v_me, approved_at = now(), correction_note = null where id = r.id;
  if r.kind = 'completion' then
    perform marketing.allow('verify');
    update marketing.deliverables d set delivered_qty = l.delivered_qty, accepted_qty = l.accepted_qty, rejected_qty = l.rejected_qty from marketing.report_lines l where l.report_id = r.id and l.deliverable_id = d.id;
    perform marketing.allow('activity_flow');
    update marketing.activities set execution_status = 'completed', actual_start = least(coalesce(r.actual_start, actual_start, r.completed_on), r.completed_on), actual_end = r.completed_on, blocker = null where id = a.id;
    if a.requires_performance and not exists (select 1 from marketing.performance_checkpoints k where k.activity_id = a.id and k.archived_at is null) then
      v_days := coalesce((select performance_days from marketing.settings where tenant_id = a.tenant_id), '{7,15,30}');
      foreach n in array v_days loop
        insert into marketing.performance_checkpoints (tenant_id, activity_id, label, due_on, is_final) values (a.tenant_id, a.id, n || '-day report', r.completed_on + n, n = (select max(y) from unnest(v_days) y));
      end loop;
    end if;
  end if;
  perform marketing.allow(null);
  perform marketing.keep_revision(r.id, 'approved', null);
  perform marketing.refresh_performance(a.id);
  perform marketing.audit('marketing_report_approved', r.id, null, jsonb_build_object('kind', r.kind, 'activity_id', a.id));
end $$;

create function marketing.return_report(p_id uuid, p_note text, p_from text) returns void language plpgsql security definer set search_path = '' as $$
declare r marketing.reports; a marketing.activities;
begin
  select * into r from marketing.reports where id = p_id for update; select * into a from marketing.activities where id = r.activity_id;
  perform marketing.keep_revision(r.id, case when p_from = 'reopen' then 'reopened' else 'corrections_requested' end, p_note);
  perform marketing.allow('report_flow');
  update marketing.reports set status = 'corrections_required', correction_note = p_note, revision = revision + 1, owner_verified_by = null, owner_verified_at = null, mis_verified_by = null, mis_verified_at = null, approved_by = null, approved_at = null where id = r.id;
  if r.kind = 'completion' then
    perform marketing.allow('verify'); update marketing.deliverables set accepted_qty = 0, rejected_qty = 0 where activity_id = a.id and archived_at is null and (accepted_qty > 0 or rejected_qty > 0);
    perform marketing.allow('activity_flow'); update marketing.activities set execution_status = 'in_progress', actual_end = null where id = a.id;
  end if;
  perform marketing.allow(null);
  perform marketing.refresh_performance(a.id);
  perform marketing.notify(r.tenant_id, array[r.submitted_by, a.owner_id], 'Report needs corrections', a.name || ' · ' || p_note, '/marketing/activities/' || a.id || '?report=' || r.id, r.id, 'corrections:' || r.id || ':' || r.revision, 'high');
end $$;

create function marketing.report_action(p_id uuid, p_version integer, p_action text, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); r marketing.reports; a marketing.activities; v marketing.report_template_versions; v_missing text[]; l jsonb; v_note text := nullif(btrim(p_data ->> 'note'), ''); v_n integer; v_category text; v_rule boolean;
begin
  select * into r from marketing.reports where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if r.id is null or not marketing.sees_activity(s, r.activity_id) then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if r.version <> p_version then perform marketing.conflict(); end if;
  select * into a from marketing.activities where id = r.activity_id for update; select * into v from marketing.report_template_versions where id = r.template_version_id;
  if (select status from marketing.campaigns where id = r.campaign_id) = 'closed' then raise exception 'This campaign is closed. Its reports cannot change unless the campaign is reopened.' using errcode = '42501'; end if;
  if p_action = 'submit' then
    if r.status not in ('draft', 'corrections_required') then raise exception 'This report is already sent' using errcode = '22023'; end if;
    if not marketing.may_work(s, a) then raise exception 'Only the people on this activity can report it' using errcode = '42501'; end if;
    v_missing := marketing.report_problems(r.id);
    if cardinality(v_missing) > 0 then raise exception 'Still needed: %', array_to_string(v_missing, '; ') using errcode = '22023'; end if;
    perform marketing.allow('report_flow');
    update marketing.reports set status = case when r.revision > 1 then 'resubmitted' else 'submitted' end, submitted_by = s.profile_id, submitted_at = now(),
      deadline_met = case when kind = 'completion' then completed_on <= a.planned_end else deadline_met end where id = r.id;
    if r.kind = 'completion' then
      update marketing.deliverables d set delivered_qty = greatest(x.delivered_qty, d.accepted_qty + d.rejected_qty) from marketing.report_lines x where x.report_id = r.id and x.deliverable_id = d.id;
      perform marketing.allow('activity_flow'); update marketing.activities set execution_status = 'submitted', actual_start = coalesce(actual_start, least(r.actual_start, r.completed_on)) where id = a.id;
    end if;
    perform marketing.allow(null);
    perform marketing.keep_revision(r.id, 'submitted', null);
    perform marketing.refresh_performance(a.id);
    perform marketing.notify(r.tenant_id, case when r.kind = 'completion' then array_remove(array[a.owner_id, a.accountable_id], s.profile_id) else array_remove(marketing.people_who(r.tenant_id, 'verify'), s.profile_id) end, 'Report to verify', a.name, '/marketing/activities/' || a.id || '?report=' || r.id, r.id, 'verify:' || r.id || ':' || r.revision);
  elsif p_action = 'owner_verify' then
    if r.kind <> 'completion' or r.status not in ('submitted', 'resubmitted') then raise exception 'There is nothing to verify' using errcode = '22023'; end if;
    if not marketing.may_work(s, a) then raise exception 'The internal owner verifies the work' using errcode = '42501'; end if;
    for l in select * from jsonb_array_elements(coalesce(p_data -> 'lines', '[]')) loop
      update marketing.report_lines set accepted_qty = coalesce((l ->> 'accepted_qty')::numeric, 0), rejected_qty = coalesce((l ->> 'rejected_qty')::numeric, 0) where report_id = r.id and deliverable_id = (l ->> 'deliverable_id')::uuid and coalesce((l ->> 'accepted_qty')::numeric, 0) + coalesce((l ->> 'rejected_qty')::numeric, 0) <= delivered_qty;
      if not found then raise exception 'Accepted and rejected cannot be more than what was delivered' using errcode = '22023'; end if;
    end loop;
    if exists (select 1 from marketing.report_lines x where x.report_id = r.id and x.accepted_qty + x.rejected_qty <> x.delivered_qty) then raise exception 'Accept or reject everything that was delivered' using errcode = '22023'; end if;
    perform marketing.allow('report_flow');
    update marketing.reports set status = 'under_verification', owner_verified_by = s.profile_id, owner_verified_at = now(), owner_remarks = coalesce(v_note, owner_remarks) where id = r.id;
    perform marketing.allow(null);
    perform marketing.notify(r.tenant_id, array_remove(marketing.people_who(r.tenant_id, 'verify'), s.profile_id), 'Report to verify', a.name, '/marketing/activities/' || a.id || '?report=' || r.id, r.id, 'mis-verify:' || r.id || ':' || r.revision);
  elsif p_action = 'mis_verify' then
    perform marketing.need('verify');
    if r.status <> (case when r.kind = 'completion' then 'under_verification' end) and r.kind = 'completion' then raise exception 'The internal owner verifies the work first' using errcode = '22023'; end if;
    if r.kind = 'performance' and r.status not in ('submitted', 'resubmitted') then raise exception 'There is nothing to verify' using errcode = '22023'; end if;
    if r.submitted_by = s.profile_id and not coalesce((select allow_self_approval from marketing.settings where tenant_id = r.tenant_id), false) then raise exception 'Someone else has to verify a report you sent' using errcode = '42501'; end if;
    if r.kind = 'completion' then
      if exists (select 1 from marketing.evidence e where e.activity_id = a.id and e.archived_at is null and e.audience = 'work' and e.status in ('submitted', 'under_review')) then raise exception 'Accept or reject the evidence first' using errcode = '22023'; end if;
      select count(*) into v_n from marketing.evidence e where e.activity_id = a.id and e.archived_at is null and e.audience = 'work' and e.status = 'accepted';
      if v_n < v.min_evidence then raise exception 'This report needs % accepted evidence, it has %', v.min_evidence, v_n using errcode = '22023'; end if;
      -- Proof that was rejected or removed after sending is missing again.
      v_missing := marketing.report_problems(r.id);
      if cardinality(v_missing) > 0 then raise exception 'Request corrections. Still needed: %', array_to_string(v_missing, '; ') using errcode = '22023'; end if;
    end if;
    perform marketing.allow('report_flow');
    update marketing.reports set mis_verified_by = s.profile_id, mis_verified_at = now(), mis_remarks = coalesce(v_note, mis_remarks), status = 'under_verification' where id = r.id;
    perform marketing.allow(null);
    v_category := r.kind || '_report';
    select exists (select 1 from marketing.approval_rules x where x.tenant_id = r.tenant_id and x.category = v_category and x.archived_at is null and cardinality(x.approver_ids) > 0) into v_rule;
    if v.approval_required or v_rule then
      perform marketing.open_approval(v_category, 'report', r.id, r.campaign_id, r.activity_id, (case when r.kind = 'completion' then 'Completion report · ' else 'Performance report · ' end) || a.name, '{}', null, r.version);
    else perform marketing.accept_report(r.id); end if;
  elsif p_action = 'request_corrections' then
    if r.status not in ('submitted', 'resubmitted', 'under_verification') then raise exception 'There is nothing to correct' using errcode = '22023'; end if;
    if not (marketing.can('verify') or marketing.can('approve') or (marketing.may_work(s, a) and r.submitted_by <> s.profile_id)) then raise exception 'This is not yours to verify' using errcode = '42501'; end if;
    if v_note is null then raise exception 'Write what has to be corrected' using errcode = '22023'; end if;
    if exists (select 1 from marketing.approvals x where x.entity = 'report' and x.entity_id = r.id and x.status = 'pending') then raise exception 'This report is waiting for approval. Decide it in Approvals.' using errcode = '22023'; end if;
    perform marketing.return_report(r.id, v_note, 'verify');
  elsif p_action = 'reopen' then
    if r.status not in ('approved', 'finalised') then raise exception 'This report is not approved' using errcode = '22023'; end if;
    if not (marketing.can('approve') or marketing.can('verify')) then raise exception 'Only a verifier or approver can reopen a report' using errcode = '42501'; end if;
    if v_note is null then raise exception 'Write the reason for reopening' using errcode = '22023'; end if;
    perform marketing.return_report(r.id, v_note, 'reopen');
  else raise exception 'Unknown action' using errcode = '22023'; end if;
  perform marketing.audit('marketing_report_' || p_action, r.id, jsonb_build_object('status', r.status, 'revision', r.revision), jsonb_build_object('status', (select status from marketing.reports where id = r.id), 'note', v_note));
  return (select jsonb_build_object('id', id, 'version', version, 'status', status) from marketing.reports where id = r.id);
end $$;

-- 7. Actions on activities ------------------------------------------------------------------------------------------------------
create function marketing.activity_action(p_id uuid, p_version integer, p_action text, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; c marketing.campaigns; v_note text := nullif(btrim(p_data ->> 'note'), ''); v_wait text; v_to text; l jsonb; v_report marketing.reports; v_limit numeric;
begin
  select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id for update;
  if a.id is null or not marketing.sees_activity(s, a.id) then raise exception 'Activity not found' using errcode = 'P0002'; end if;
  if p_version is not null and a.version <> p_version then perform marketing.conflict(); end if;
  if a.archived_at is not null then raise exception 'This activity is archived' using errcode = '22023'; end if;
  select * into c from marketing.campaigns where id = a.campaign_id;
  if c.status in ('closed', 'cancelled') then raise exception 'This campaign is %', c.status using errcode = '42501'; end if;
  if p_action in ('start', 'progress', 'wait_agency', 'wait_approval', 'block', 'unblock') then
    if not marketing.may_work(s, a) then raise exception 'Only the people on this activity can update it' using errcode = '42501'; end if;
    if a.child_count > 0 then raise exception 'This activity is done through its sub-activities' using errcode = '22023'; end if;
    if a.approval_status <> 'approved' then raise exception 'This activity is not approved for execution yet' using errcode = '22023'; end if;
    if a.execution_status in ('submitted', 'completed', 'cancelled') then raise exception 'This activity is %', a.execution_status using errcode = '22023'; end if;
    if c.approved_at is null then raise exception 'The campaign is not approved yet' using errcode = '22023'; end if;
    if c.status = 'on_hold' then raise exception 'The campaign is on hold' using errcode = '22023'; end if;
  end if;
  perform marketing.allow('activity_flow');
  case p_action
  when 'approve' then
    v_limit := coalesce((select routine_activity_limit from marketing.settings where tenant_id = a.tenant_id), 0);
    -- Routine work within the limit needs no separate approver.
    if not (marketing.can('approve') or (marketing.may_plan(s, a.campaign_id) and coalesce(a.budget, 0) <= v_limit)) then raise exception 'An approver has to approve this activity' using errcode = '42501'; end if;
    if not marketing.sees_activity(s, a.id) then raise exception 'Activity not found' using errcode = 'P0002'; end if;
    perform marketing.approve_activity(a.id);
  when 'start' then
    select b.name into v_wait from marketing.activity_dependencies d join marketing.activities b on b.id = d.depends_on_id where d.activity_id = a.id and b.archived_at is null and b.execution_status not in ('completed', 'cancelled') limit 1;
    if v_wait is not null and not (v_note is not null and marketing.may_plan(s, a.campaign_id)) then raise exception 'This waits for "%". Finish it first, or write why it can start now.', v_wait using errcode = '22023'; end if;
    update marketing.activities set execution_status = 'in_progress', actual_start = coalesce(actual_start, (p_data ->> 'actual_start')::date, marketing.today()), blocker = null, blocked_from = null where id = a.id;
  when 'progress' then
    update marketing.activities set next_action = case when p_data ? 'next_action' then nullif(btrim(p_data ->> 'next_action'), '') else next_action end, remarks = case when p_data ? 'remarks' then nullif(btrim(p_data ->> 'remarks'), '') else remarks end where id = a.id;
    for l in select * from jsonb_array_elements(coalesce(p_data -> 'lines', '[]')) loop
      update marketing.deliverables set delivered_qty = (l ->> 'delivered_qty')::numeric where id = (l ->> 'deliverable_id')::uuid and activity_id = a.id and archived_at is null and (l ->> 'delivered_qty')::numeric >= accepted_qty + rejected_qty;
      if not found then raise exception 'That quantity is not possible' using errcode = '22023'; end if;
    end loop;
    if a.execution_status = 'not_started' and jsonb_array_length(coalesce(p_data -> 'lines', '[]')) > 0 then update marketing.activities set execution_status = 'in_progress', actual_start = coalesce(actual_start, marketing.today()) where id = a.id; end if;
  when 'wait_agency' then update marketing.activities set execution_status = 'awaiting_agency', next_action = coalesce(v_note, next_action) where id = a.id;
  when 'wait_approval' then update marketing.activities set execution_status = 'awaiting_approval', next_action = coalesce(v_note, next_action) where id = a.id;
  when 'block' then
    if v_note is null then raise exception 'Write what is blocking it' using errcode = '22023'; end if;
    update marketing.activities set blocked_from = case when execution_status = 'blocked' then blocked_from else execution_status end, execution_status = 'blocked', blocker = v_note where id = a.id;
    perform marketing.notify(a.tenant_id, array_remove(array[c.owner_id, a.accountable_id] || marketing.people_who(a.tenant_id, 'verify'), s.profile_id), 'Activity blocked', a.name || ' · ' || v_note, '/marketing/activities/' || a.id, a.id, 'blocked:' || a.id || ':' || a.version, 'high');
  when 'unblock' then
    if a.execution_status <> 'blocked' then raise exception 'This activity is not blocked' using errcode = '22023'; end if;
    update marketing.activities set execution_status = coalesce(blocked_from, 'in_progress'), blocked_from = null, blocker = null where id = a.id;
  when 'cancel' then
    if not marketing.may_plan(s, a.campaign_id) then raise exception 'Only the campaign''s planners can cancel an activity' using errcode = '42501'; end if;
    if v_note is null then raise exception 'Write the reason for cancelling' using errcode = '22023'; end if;
    if a.execution_status in ('completed', 'cancelled') then raise exception 'This activity is %', a.execution_status using errcode = '22023'; end if;
    if a.execution_status = 'submitted' then raise exception 'Decide its completion report first' using errcode = '22023'; end if;
    update marketing.activities set execution_status = 'cancelled', cancel_reason = v_note where path @> array[a.id] and archived_at is null and execution_status not in ('completed', 'cancelled', 'submitted');
    update marketing.approvals set status = 'withdrawn', decided_at = now(), decided_by = s.profile_id, remarks = 'Activity cancelled' where status = 'pending' and activity_id in (select id from marketing.activities where path @> array[a.id]) and category <> 'agency_proposal';
  when 'reopen' then
    if v_note is null then raise exception 'Write the reason for reopening' using errcode = '22023'; end if;
    if a.execution_status = 'completed' then
      if not (marketing.can('verify') or marketing.can('approve')) then raise exception 'Only a verifier or approver can reopen completed work' using errcode = '42501'; end if;
      select * into v_report from marketing.reports where activity_id = a.id and kind = 'completion' and archived_at is null for update;
      perform marketing.return_report(v_report.id, v_note, 'reopen');
    elsif a.execution_status = 'cancelled' then
      if not marketing.may_plan(s, a.campaign_id) then raise exception 'Only the campaign''s planners can reopen an activity' using errcode = '42501'; end if;
      update marketing.activities set execution_status = 'not_started', cancel_reason = null where id = a.id;
    else raise exception 'This activity is open' using errcode = '22023'; end if;
  else perform marketing.allow(null); raise exception 'Unknown action' using errcode = '22023';
  end case;
  perform marketing.allow(null);
  select execution_status into v_to from marketing.activities where id = a.id;
  if p_action <> 'approve' then perform marketing.audit('marketing_activity_' || p_action, a.id, jsonb_build_object('execution_status', a.execution_status), jsonb_strip_nulls(jsonb_build_object('execution_status', v_to, 'note', v_note, 'lines', p_data -> 'lines'))); end if;
  return (select jsonb_build_object('id', id, 'version', version, 'execution_status', execution_status) from marketing.activities where id = a.id);
end $$;

-- 8. Actions on campaigns --------------------------------------------------------------------------------------------------------
create function marketing.campaign_action(p_id uuid, p_version integer, p_action text, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v_note text := nullif(btrim(p_data ->> 'note'), ''); v_open jsonb; v_rule text;
begin
  select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id for update;
  if c.id is null or not marketing.may_plan(s, c.id) then raise exception 'Campaign not found or not yours to change' using errcode = '42501'; end if;
  if c.version <> p_version then perform marketing.conflict(); end if;
  if c.is_template then raise exception 'A template is not carried out. Make a campaign from it.' using errcode = '22023'; end if;
  perform marketing.allow('campaign_flow');
  case p_action
  when 'plan' then if c.status <> 'draft' then raise exception 'This campaign is not a draft' using errcode = '22023'; end if; update marketing.campaigns set status = 'planning' where id = c.id;
  when 'schedule' then if c.status <> 'approved' then raise exception 'Only an approved campaign is scheduled' using errcode = '22023'; end if; update marketing.campaigns set status = 'scheduled' where id = c.id;
  when 'go_live' then
    if c.status not in ('approved', 'scheduled') or c.approved_at is null then raise exception 'The campaign plan has to be approved before it goes live' using errcode = '22023'; end if;
    select r.category into v_rule from marketing.approval_rules r where r.tenant_id = c.tenant_id and r.required_for_live and r.archived_at is null
      and not exists (select 1 from marketing.approvals x where x.campaign_id = c.id and x.category = r.category and x.status = 'approved' and x.level = x.levels) and not (r.category in ('campaign_plan', 'campaign_budget')) limit 1;
    if v_rule is not null then raise exception 'This campaign still needs its % approval', replace(v_rule, '_', ' ') using errcode = '22023'; end if;
    update marketing.campaigns set status = 'live', actual_start = coalesce(actual_start, (p_data ->> 'date')::date, marketing.today()) where id = c.id;
  when 'hold' then if c.status not in ('approved', 'scheduled', 'live') then raise exception 'This campaign is not running' using errcode = '22023'; end if; if v_note is null then raise exception 'Write the reason' using errcode = '22023'; end if;
    update marketing.campaigns set held_from = status, status = 'on_hold' where id = c.id;
  when 'resume' then if c.status <> 'on_hold' then raise exception 'This campaign is not on hold' using errcode = '22023'; end if; update marketing.campaigns set status = coalesce(held_from, 'live'), held_from = null where id = c.id;
  when 'complete_execution' then
    if c.status <> 'live' then raise exception 'Only a live campaign is completed' using errcode = '22023'; end if;
    v_open := marketing.campaign_open_work(c.id);
    if (v_open ->> 'open_activities')::integer + (v_open ->> 'unapproved_activities')::integer > 0 and v_note is null then raise exception '% activities are not complete. Finish or cancel them, or write why the campaign is complete without them.', (v_open ->> 'open_activities')::integer + (v_open ->> 'unapproved_activities')::integer using errcode = '22023'; end if;
    update marketing.campaigns set status = case when (v_open ->> 'pending_performance')::integer > 0 then 'awaiting_performance' else 'execution_completed' end, actual_end = coalesce((p_data ->> 'date')::date, marketing.today()), completion_exceptions = v_note where id = c.id;
  when 'cancel' then if c.status in ('closed', 'cancelled') then raise exception 'This campaign is %', c.status using errcode = '22023'; end if; if v_note is null then raise exception 'Write the reason for cancelling' using errcode = '22023'; end if;
    update marketing.campaigns set held_from = null, status = 'cancelled', completion_exceptions = v_note where id = c.id;
    update marketing.approvals set status = 'withdrawn', decided_at = now(), decided_by = s.profile_id, remarks = 'Campaign cancelled' where campaign_id = c.id and status = 'pending';
    perform marketing.allow('activity_flow'); update marketing.activities set execution_status = 'cancelled', cancel_reason = v_note where campaign_id = c.id and archived_at is null and execution_status not in ('completed', 'cancelled');
  when 'reopen' then perform marketing.need('approve'); if v_note is null then raise exception 'Write the reason for reopening' using errcode = '22023'; end if;
    if c.status in ('closed', 'execution_completed', 'awaiting_performance') then update marketing.campaigns set status = 'live', actual_end = null, closed_at = null where id = c.id;
    elsif c.status = 'cancelled' then update marketing.campaigns set status = case when approved_at is null then 'planning' else 'approved' end, completion_exceptions = null where id = c.id;
    else raise exception 'This campaign is open' using errcode = '22023'; end if;
  else perform marketing.allow(null); raise exception 'Unknown action' using errcode = '22023';
  end case;
  perform marketing.allow(null);
  perform marketing.audit('marketing_campaign_' || p_action, c.id, jsonb_build_object('status', c.status), jsonb_strip_nulls(jsonb_build_object('status', (select status from marketing.campaigns where id = c.id), 'note', v_note)));
  return (select jsonb_build_object('id', id, 'version', version, 'status', status) from marketing.campaigns where id = c.id);
end $$;

-- 9. Copies ------------------------------------------------------------------------------------------------------------------------
-- A copy of an activity and everything under it: what is planned, never what was done, spent or reported.
create function marketing.copy_activities(p_from uuid, p_campaign uuid, p_parent uuid, p_shift integer, p_branch uuid, p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare a marketing.activities; v_id uuid; x record;
begin
  select * into a from marketing.activities where id = p_from;
  insert into marketing.activities (tenant_id, campaign_id, parent_id, name, description, objective, channel_id, also_channel_ids, workstream_id, activity_type_id, branch_id, city, agency_id, agency_contact, execution_type, owner_id, accountable_id, planned_start, planned_end, priority, frequency, budget, risks, requires_performance, sort_order)
  values (a.tenant_id, p_campaign, p_parent, coalesce(p_name, a.name), a.description, a.objective, a.channel_id, a.also_channel_ids, a.workstream_id, a.activity_type_id, coalesce(p_branch, a.branch_id), a.city, a.agency_id, a.agency_contact, a.execution_type,
    case when marketing.person_ok(a.tenant_id, a.owner_id) then a.owner_id end, case when marketing.person_ok(a.tenant_id, a.accountable_id) then a.accountable_id end, a.planned_start + p_shift, coalesce(a.approved_end, a.planned_end) + p_shift, a.priority, a.frequency, coalesce(a.original_budget, a.budget), a.risks, a.requires_performance, a.sort_order) returning id into v_id;
  insert into marketing.deliverables (tenant_id, activity_id, name, unit, is_checklist, approved_qty, due_on, sort_order) select d.tenant_id, v_id, d.name, d.unit, d.is_checklist, d.approved_qty, d.due_on + p_shift, d.sort_order from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null;
  insert into marketing.agency_assignments (tenant_id, campaign_id, activity_id, agency_id, scope, internal_owner_id) select g.tenant_id, p_campaign, v_id, g.agency_id, g.scope, g.internal_owner_id from marketing.agency_assignments g where g.activity_id = a.id and g.archived_at is null;
  insert into marketing.kpi_targets (tenant_id, campaign_id, activity_id, kpi_id, target) select t.tenant_id, p_campaign, v_id, t.kpi_id, t.target from marketing.kpi_targets t where t.activity_id = a.id and t.archived_at is null;
  for x in select id from marketing.activities where parent_id = a.id and archived_at is null and execution_status <> 'cancelled' order by sort_order, created_at loop perform marketing.copy_activities(x.id, p_campaign, v_id, p_shift, p_branch, null); end loop;
  return v_id;
end $$;

create function marketing.duplicate_campaign(p_id uuid, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v_id uuid; v_shift integer; v_start date; x record; v_ref text; v_template boolean := coalesce((p_data ->> 'as_template')::boolean, false);
begin
  perform marketing.need('manage');
  select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id;
  if c.id is null or not marketing.sees_campaign(s, c.id) then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  v_start := coalesce((p_data ->> 'start')::date, c.proposed_start); v_shift := coalesce(v_start - c.proposed_start, 0);
  insert into marketing.campaigns (tenant_id, name, kind, is_template, brand_id, category_id, description, financial_year, campaign_month, proposed_start, proposed_end, reach, branch_ids, cities, target_audience, customer_segment, customer_insight, customer_motivation,
    objective, proposition, offer_details, product_focus, owner_id, accountable_id, proposed_budget, expected_leads, expected_qualified, expected_appointments, expected_footfall, expected_new_customers, expected_sales, commercial_feasibility, inventory_readiness, risks, dependencies)
  values (c.tenant_id, coalesce(nullif(btrim(p_data ->> 'name'), ''), c.name || ' (copy)'), c.kind, v_template, c.brand_id, c.category_id, c.description, case when v_start is null then c.financial_year else marketing.fy_of(v_start) end, date_trunc('month', v_start)::date, v_start, c.proposed_end + v_shift, c.reach, c.branch_ids, c.cities,
    c.target_audience, c.customer_segment, c.customer_insight, c.customer_motivation, c.objective, c.proposition, c.offer_details, c.product_focus, case when marketing.person_ok(c.tenant_id, c.owner_id) then c.owner_id end, case when marketing.person_ok(c.tenant_id, c.accountable_id) then c.accountable_id end,
    coalesce(c.original_budget, c.proposed_budget), c.expected_leads, c.expected_qualified, c.expected_appointments, c.expected_footfall, c.expected_new_customers, c.expected_sales, c.commercial_feasibility, null, c.risks, c.dependencies) returning id, ref into v_id, v_ref;
  insert into marketing.kpi_targets (tenant_id, campaign_id, kpi_id, target) select t.tenant_id, v_id, t.kpi_id, t.target from marketing.kpi_targets t where t.campaign_id = c.id and t.activity_id is null and t.archived_at is null;
  for x in select id from marketing.activities where campaign_id = c.id and parent_id is null and archived_at is null and execution_status <> 'cancelled' order by sort_order, created_at loop perform marketing.copy_activities(x.id, v_id, null, v_shift, null, null); end loop;
  perform marketing.audit('marketing_campaign_duplicated', v_id, null, jsonb_build_object('from', c.id, 'as_template', v_template));
  return jsonb_build_object('id', v_id, 'ref', v_ref);
end $$;

-- The next occurrence of recurring work, once. It carries the approval of the work it repeats.
create function marketing.create_next(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare a marketing.activities; c marketing.campaigns; v_next date; v_step interval; v_id uuid;
begin
  select * into a from marketing.activities where id = p_id for update; select * into c from marketing.campaigns where id = a.campaign_id;
  v_step := case a.frequency when 'weekly' then interval '7 days' when 'fortnightly' then interval '14 days' when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months' end;
  if v_step is null or a.child_count > 0 or a.approval_status <> 'approved' or a.archived_at is not null or a.execution_status = 'cancelled' or c.status in ('closed', 'cancelled', 'on_hold', 'execution_completed', 'awaiting_performance', 'awaiting_final_review') then return null; end if;
  v_next := (coalesce(a.approved_end, a.planned_end) + v_step)::date;
  if v_next > c.proposed_end or not marketing.person_ok(a.tenant_id, a.owner_id) or exists (select 1 from marketing.activities where repeated_from = a.id) then return null; end if;
  v_id := marketing.copy_activities(a.id, a.campaign_id, a.parent_id, 0, null, null);
  perform marketing.allow('activity_flow');
  update marketing.activities set repeated_from = a.id, planned_start = (a.planned_start + v_step)::date, planned_end = v_next, budget = a.approved_budget where id = v_id;
  update marketing.deliverables set due_on = null where activity_id = v_id;
  perform marketing.allow(null);
  perform marketing.approve_activity(v_id);
  return v_id;
end $$;

-- 10. Plans, proposals, evidence, meetings and the rest --------------------------------------------------------------------------------
create function public.marketing_save(p_entity text, p_id uuid, p_version integer, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v jsonb; v_data jsonb := p_data; e marketing.expenses; v_over text; v_amount numeric; v_key text; cl record; v_approval uuid; n record; v_old marketing.activities;
begin
  if p_entity = 'campaign' and p_id is null and not v_data ? 'financial_year' then v_data := v_data || jsonb_build_object('financial_year', marketing.fy_of(coalesce((v_data ->> 'proposed_start')::date, marketing.today()))); end if;
  if p_entity = 'campaign' and v_data ? 'proposed_start' and not v_data ? 'campaign_month' then v_data := v_data || jsonb_build_object('campaign_month', date_trunc('month', (nullif(v_data ->> 'proposed_start', ''))::date)::date); end if;
  if p_entity = 'attribution' and (p_id is null or v_data ? 'subject_key') then
    v_key := upper(btrim(v_data ->> 'subject_key'));
    if v_data ->> 'subject_kind' in ('client', 'interaction') then
      -- The CRM is read only to confirm that the code exists and where it belongs. Nothing is copied but the code.
      if not public.has_permission('crm.view') or (v_key like 'MKV%' and not public.has_permission('crm.version_two')) then raise exception 'You need CRM access to link a CRM record' using errcode = '42501'; end if;
      if v_data ->> 'subject_kind' = 'client' then
        select c.id, c.book, null::date as happened, null::uuid as branch_id into cl from customer.clients_all c where c.tenant_id = s.tenant_id and c.client_code = v_key and c.archived_at is null and c.merged_into_client_id is null and customer.franchise_visible(c.franchise_group_id);
      else
        select i.client_id as id, i.book, (i.occurred_at at time zone 'Asia/Kolkata')::date as happened, i.branch_id into cl from customer.interactions_all i join customer.clients_all c on c.id = i.client_id where i.tenant_id = s.tenant_id and i.interaction_code = v_key and i.archived_at is null and customer.franchise_visible(c.franchise_group_id);
      end if;
      if cl.id is null then raise exception 'No CRM record has the code %', v_key using errcode = 'P0002'; end if;
      v_data := v_data || jsonb_build_object('subject_key', v_key) || case when cl.happened is not null then jsonb_build_object('occurred_on', cl.happened) else '{}' end || case when cl.branch_id is not null and not v_data ? 'branch_id' then jsonb_build_object('branch_id', cl.branch_id) else '{}' end;
    end if;
  end if;
  if p_entity = 'expense' then
    perform marketing.need('finance');
    if p_id is not null then
      select * into e from marketing.expenses where id = p_id and tenant_id = s.tenant_id for update;
      v_amount := greatest(coalesce((v_data ->> 'committed_amount')::numeric, e.committed_amount), coalesce((v_data ->> 'incurred_amount')::numeric, e.incurred_amount));
      if e.status = 'rejected' then raise exception 'This expense was rejected. Record a new one.' using errcode = '22023'; end if;
      if exists (select 1 from marketing.approvals x where x.entity = 'expense' and x.entity_id = e.id and x.status = 'pending') then raise exception 'This expense is waiting for approval' using errcode = '42501'; end if;
      -- A higher amount beyond the budget waits for approval. Until then the approved amount stands.
      if e.status = 'approved' and v_amount > greatest(e.committed_amount, e.incurred_amount) then
        v_over := marketing.over_budget(e.campaign_id, e.activity_id, e.id, v_amount, false);
        if v_over is not null then
          if nullif(btrim(v_data ->> 'over_budget_reason'), '') is null then raise exception '%. Give the reason to ask for approval.', v_over using errcode = '22023'; end if;
          v_approval := marketing.open_approval('additional_expense', 'expense', e.id, e.campaign_id, e.activity_id, e.description, jsonb_build_object('patch', jsonb_strip_nulls(jsonb_build_object('committed_amount', v_data -> 'committed_amount', 'incurred_amount', v_data -> 'incurred_amount', 'incurred_on', v_data -> 'incurred_on')),
            'before', jsonb_build_object('committed_amount', e.committed_amount, 'incurred_amount', e.incurred_amount), 'why', v_over), v_data ->> 'over_budget_reason', e.version);
          return jsonb_build_object('id', e.id, 'version', e.version, 'approval_id', v_approval, 'waiting', v_over);
        end if;
      end if;
    end if;
  end if;
  if p_entity = 'activity' and p_id is not null then select * into v_old from marketing.activities where id = p_id; end if;
  v := marketing.write(p_entity, p_id, p_version, v_data);
  if p_entity = 'expense' and p_id is null then
    select * into e from marketing.expenses where id = (v ->> 'id')::uuid;
    v_over := marketing.over_budget(e.campaign_id, e.activity_id, e.id, greatest(e.committed_amount, e.incurred_amount), e.is_unplanned);
    if v_over is not null then
      if nullif(btrim(e.over_budget_reason), '') is null then raise exception '%. Give the reason to ask for approval.', v_over using errcode = '22023'; end if;
      perform marketing.allow('expense_flow'); update marketing.expenses set status = 'pending' where id = e.id; perform marketing.allow(null);
      v_approval := marketing.open_approval('additional_expense', 'expense', e.id, e.campaign_id, e.activity_id, e.description, jsonb_build_object('committed_amount', e.committed_amount, 'incurred_amount', e.incurred_amount, 'why', v_over), e.over_budget_reason, e.version + 1);
      v := v || jsonb_build_object('approval_id', v_approval, 'waiting', v_over, 'version', e.version + 1);
    end if;
  elsif p_entity = 'assignment' then perform marketing.refresh_scope((select activity_id from marketing.agency_assignments where id = (v ->> 'id')::uuid));
  elsif p_entity = 'proposal' then
    update marketing.agency_assignments g set proposal_received_on = coalesce(p.submitted_on, marketing.today()) from marketing.proposals p where p.id = (v ->> 'id')::uuid and g.activity_id = p.activity_id and g.agency_id = p.agency_id and g.archived_at is null and g.proposal_received_on is null;
    insert into marketing.agency_assignments (tenant_id, campaign_id, activity_id, agency_id, proposal_received_on) select p.tenant_id, p.campaign_id, p.activity_id, p.agency_id, coalesce(p.submitted_on, marketing.today()) from marketing.proposals p where p.id = (v ->> 'id')::uuid on conflict (activity_id, agency_id) where archived_at is null do nothing;
    perform marketing.refresh_scope((select activity_id from marketing.proposals where id = (v ->> 'id')::uuid));
  elsif p_entity = 'checkpoint' then perform marketing.refresh_performance((select activity_id from marketing.performance_checkpoints where id = (v ->> 'id')::uuid));
  elsif p_entity = 'activity' and p_id is not null and v_old.approval_status = 'approved' then
    select * into n from marketing.activities where id = p_id;
    if n.owner_id is distinct from v_old.owner_id then perform marketing.notify(n.tenant_id, array[n.owner_id], 'New marketing activity', n.name || ' is due on ' || to_char(n.planned_end, 'DD Mon YYYY'), '/marketing/activities/' || n.id, n.id, 'assigned:' || n.id || ':' || n.owner_id || ':' || n.planned_end); end if;
  elsif p_entity = 'meeting_action' and p_id is not null then
    if exists (select 1 from marketing.meeting_actions x where x.id = p_id and x.task_instance_id is not null and (v_data ? 'title' or v_data ? 'owner_id' or v_data ? 'due_on')) then raise exception 'This action is a task now. Change the task.' using errcode = '22023'; end if;
  end if;
  return v;
end $$;

create function public.marketing_archive(p_entity text, p_id uuid, p_version integer, p_reason text, p_restore boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.entities; r jsonb; v_campaign uuid; v_note text := nullif(btrim(p_reason), '');
begin
  select * into e from marketing.entities where entity = p_entity;
  if e.entity is null then raise exception 'Unknown record type' using errcode = '22023'; end if;
  execute format('select to_jsonb(t) from marketing.%I t where id = $1 and tenant_id = $2 for update', e.table_name) into r using p_id, s.tenant_id;
  if r is null then raise exception '% not found', e.label using errcode = 'P0002'; end if;
  if (r ->> 'version')::integer <> p_version then perform marketing.conflict(); end if;
  v_campaign := case e.link when 'self' then p_id when 'campaign' then (r ->> 'campaign_id')::uuid when 'activity' then (select campaign_id from marketing.activities where id = (r ->> 'activity_id')::uuid) when 'proposal' then (select campaign_id from marketing.proposals where id = (r ->> 'proposal_id')::uuid) end;
  if not (case when e.permission = 'manage' and v_campaign is not null then marketing.may_plan(s, v_campaign) else marketing.can(e.permission) end) then raise exception 'You do not have permission for this in Marketing' using errcode = '42501'; end if;
  if v_note is null and p_entity in ('campaign', 'activity', 'agency', 'influencer', 'expense', 'invoice', 'payment', 'kpi_target') then raise exception 'Write the reason' using errcode = '22023'; end if;
  if not p_restore then
    if p_entity = 'campaign' and r ->> 'status' not in ('draft', 'planning', 'closed', 'cancelled') then raise exception 'Cancel or close the campaign first' using errcode = '22023'; end if;
    if p_entity = 'activity' then
      if exists (select 1 from marketing.activities x where x.path @> array[p_id] and x.archived_at is null and (x.execution_status in ('in_progress', 'submitted', 'completed', 'blocked', 'awaiting_agency', 'awaiting_approval')
          or exists (select 1 from marketing.expenses y where y.activity_id = x.id and y.archived_at is null))) then raise exception 'This activity or one under it has work, reports or expenses. Cancel it instead.' using errcode = '22023'; end if;
    end if;
    if p_entity = 'attribution' and r ->> 'classification' in ('directly_confirmed', 'internally_verified') then perform marketing.need('verify'); end if;
    if p_entity = 'proposal' and r ->> 'status' in ('approved', 'pending_approval') then raise exception 'This proposal is %', replace(r ->> 'status', '_', ' ') using errcode = '22023'; end if;
    if p_entity = 'checkpoint' and exists (select 1 from marketing.reports x where x.checkpoint_id = p_id and x.archived_at is null) then raise exception 'This date already has a report' using errcode = '22023'; end if;
  end if;
  if p_entity = 'activity' then perform marketing.allow('activity_flow'); elsif p_entity = 'campaign' then perform marketing.allow('campaign_flow'); elsif p_entity = 'budget' then perform marketing.allow('budget_flow'); end if;
  begin
    if p_entity = 'activity' and not p_restore then update marketing.activities set archived_at = now() where path @> array[p_id] and archived_at is null;
    elsif p_entity = 'kpi_target' then update marketing.kpi_targets set archived_at = case when p_restore then null else now() end, change_reason = case when p_restore then 'Restored: ' else 'Removed: ' end || v_note where id = p_id;
    else execute format('update marketing.%I set archived_at = case when $2 then null else now() end where id = $1', e.table_name) using p_id, p_restore; end if;
  exception when unique_violation then raise exception 'Another record has taken its place' using errcode = '23505';
  end;
  perform marketing.allow(null);
  if p_entity = 'assignment' then perform marketing.refresh_scope((r ->> 'activity_id')::uuid); elsif p_entity = 'checkpoint' then perform marketing.refresh_performance((r ->> 'activity_id')::uuid); end if;
  perform marketing.audit('marketing_' || p_entity || case when p_restore then '_restored' else '_archived' end, p_id, null, jsonb_build_object('reason', v_note));
  return jsonb_build_object('id', p_id);
end $$;

create function public.marketing_campaign_action(p_id uuid, p_version integer, p_action text, p_data jsonb default '{}') returns jsonb language sql security definer set search_path = '' as $$ select marketing.campaign_action(p_id, p_version, p_action, coalesce(p_data, '{}')) $$;
create function public.marketing_activity_action(p_id uuid, p_version integer, p_action text, p_data jsonb default '{}') returns jsonb language sql security definer set search_path = '' as $$ select marketing.activity_action(p_id, p_version, p_action, coalesce(p_data, '{}')) $$;
create function public.marketing_request_approval(p_category text, p_entity text, p_id uuid, p_payload jsonb default '{}', p_reason text default null) returns uuid language sql security definer set search_path = '' as $$ select marketing.request_approval(p_category, p_entity, p_id, p_payload, p_reason) $$;
create function public.marketing_decide(p_id uuid, p_decision text, p_note text default null) returns jsonb language sql security definer set search_path = '' as $$ select marketing.decide(p_id, p_decision, p_note) $$;
create function public.marketing_report_open(p_activity uuid, p_kind text, p_checkpoint uuid default null) returns uuid language sql security definer set search_path = '' as $$ select marketing.open_report(p_activity, p_kind, p_checkpoint) $$;
create function public.marketing_report_save(p_id uuid, p_version integer, p_data jsonb) returns jsonb language sql security definer set search_path = '' as $$ select marketing.save_report(p_id, p_version, p_data) $$;
create function public.marketing_report_action(p_id uuid, p_version integer, p_action text, p_data jsonb default '{}') returns jsonb language sql security definer set search_path = '' as $$ select marketing.report_action(p_id, p_version, p_action, coalesce(p_data, '{}')) $$;
create function public.marketing_duplicate_campaign(p_id uuid, p_data jsonb default '{}') returns jsonb language sql security definer set search_path = '' as $$ select marketing.duplicate_campaign(p_id, coalesce(p_data, '{}')) $$;

-- The same work for several stores at once, or one copy beside the original.
create function public.marketing_duplicate_activity(p_id uuid, p_branch_ids uuid[] default '{}') returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; b record; n integer := 0;
begin
  select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null;
  if a.id is null or not marketing.may_plan(s, a.campaign_id) then raise exception 'Activity not found or not yours to change' using errcode = '42501'; end if;
  if cardinality(coalesce(p_branch_ids, '{}')) = 0 then perform marketing.copy_activities(a.id, a.campaign_id, a.parent_id, 0, null, left(a.name, 190) || ' (copy)'); n := 1;
  else
    perform marketing.check_branches(s.tenant_id, p_branch_ids);
    for b in select x.id, x.name from public.branches x where x.id = any (p_branch_ids) order by x.name loop perform marketing.copy_activities(a.id, a.campaign_id, a.parent_id, 0, b.id, left(a.name, 150) || ' · ' || b.name); n := n + 1; end loop;
  end if;
  perform marketing.audit('marketing_activity_duplicated', a.id, null, jsonb_build_object('copies', n));
  return n;
end $$;

create function public.marketing_bulk_activities(p_ids uuid[], p_action text, p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_id uuid; v_done integer := 0; v_failed jsonb := '[]'; v_message text; a marketing.activities;
begin
  if cardinality(p_ids) not between 1 and 200 then raise exception 'Choose 1 to 200 activities' using errcode = '22023'; end if;
  if p_action = 'update' and p_data - array['owner_id', 'accountable_id', 'agency_id', 'priority', 'planned_start', 'planned_end'] <> '{}' then raise exception 'Those fields are not changed in bulk' using errcode = '22023'; end if;
  foreach v_id in array p_ids loop
    select * into a from marketing.activities where id = v_id and tenant_id = s.tenant_id;
    begin
      if p_action = 'update' then perform public.marketing_save('activity', v_id, null, p_data);
      elsif p_action in ('approve', 'cancel') then perform marketing.activity_action(v_id, null, p_action, p_data);
      elsif p_action = 'archive' then perform public.marketing_archive('activity', v_id, a.version, p_data ->> 'note');
      else raise exception 'Unknown action' using errcode = '22023'; end if;
      v_done := v_done + 1;
    exception when others then
      get stacked diagnostics v_message = message_text;
      v_failed := v_failed || jsonb_build_object('id', v_id, 'ref', case when marketing.sees_activity(s, v_id) then a.ref end, 'message', v_message);
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed);
end $$;

-- Rows from an agency's sheet. With p_commit false nothing is written: every problem is listed by row. With true it is all or nothing.
create function public.marketing_import_activities(p_campaign uuid, p_parent uuid, p_rows jsonb, p_commit boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); x record; r jsonb; v_errors jsonb := '[]'; v_parent uuid; v_activity uuid; v_owner uuid; v_agency uuid; v_branch uuid; v_type uuid; v_stream uuid; v_made integer := 0; v_lines integer := 0; v_seen jsonb := '{}'; v_key text; v_start date; v_due date; v_qty numeric; v_budget numeric; v_n integer; m jsonb; v_mains jsonb := '{}'; v_row jsonb := '[]';
begin
  if not marketing.may_plan(s, p_campaign) then raise exception 'Campaign not found or not yours to change' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then raise exception 'The sheet must have 1 to 1,000 rows' using errcode = '22023'; end if;
  if p_parent is not null and not exists (select 1 from marketing.activities where id = p_parent and campaign_id = p_campaign and archived_at is null) then raise exception 'Choose a main activity of this campaign' using errcode = '22023'; end if;
  for x in select value, ordinality as n from jsonb_array_elements(p_rows) with ordinality loop
    r := x.value; v_owner := null; v_agency := null; v_branch := null; v_type := null; v_stream := null; v_start := null; v_due := null; v_qty := 1; v_budget := null; m := '[]';
    if nullif(btrim(r ->> 'activity'), '') is null then m := m || '"Activity is empty"'; end if;
    begin v_start := nullif(btrim(r ->> 'start_date'), '')::date; exception when others then m := m || '"Start date is not a date"'; end;
    begin v_due := nullif(btrim(r ->> 'due_date'), '')::date; exception when others then m := m || '"Due date is not a date"'; end;
    if v_due < v_start then m := m || '"Due date is before the start date"'; end if;
    begin v_qty := coalesce(nullif(btrim(r ->> 'quantity'), '')::numeric, 1); exception when others then m := m || '"Quantity is not a number"'; end;
    if v_qty <= 0 then m := m || '"Quantity must be more than zero"'; end if;
    begin v_budget := nullif(btrim(r ->> 'budget'), '')::numeric; exception when others then m := m || '"Budget is not a number"'; end;
    if v_budget < 0 then m := m || '"Budget is negative"'; elsif v_budget is not null and not s.sees_money then m := m || '"You cannot set budgets"'; end if;
    if nullif(btrim(r ->> 'owner'), '') is not null then
      select count(*), (array_agg(p.id))[1] into v_n, v_owner from public.user_profiles p where p.tenant_id = s.tenant_id and p.removed_at is null and (lower(p.employee_name) = lower(btrim(r ->> 'owner')) or lower(p.email) = lower(btrim(r ->> 'owner')) or lower(p.employee_code) = lower(btrim(r ->> 'owner')));
      if v_n = 0 then m := m || to_jsonb('No person is called "' || btrim(r ->> 'owner') || '"'); elsif v_n > 1 then m := m || to_jsonb('More than one person is called "' || btrim(r ->> 'owner') || '". Use the employee code.'); v_owner := null;
      elsif not marketing.person_ok(s.tenant_id, v_owner) then m := m || to_jsonb(btrim(r ->> 'owner') || ' cannot open Marketing'); end if;
    end if;
    if nullif(btrim(r ->> 'agency'), '') is not null then select g.id into v_agency from marketing.agencies g where g.tenant_id = s.tenant_id and g.archived_at is null and lower(g.name) = lower(btrim(r ->> 'agency')); if v_agency is null then m := m || to_jsonb('No agency is called "' || btrim(r ->> 'agency') || '"'); end if; end if;
    if nullif(btrim(r ->> 'store'), '') is not null then select b.id into v_branch from public.branches b where b.tenant_id = s.tenant_id and (lower(b.name) = lower(btrim(r ->> 'store')) or lower(b.code) = lower(btrim(r ->> 'store'))) limit 1; if v_branch is null then m := m || to_jsonb('No store is called "' || btrim(r ->> 'store') || '"'); end if; end if;
    if nullif(btrim(r ->> 'workstream'), '') is not null then select w.id into v_stream from marketing.workstreams w where w.tenant_id = s.tenant_id and w.archived_at is null and lower(w.name) = lower(btrim(r ->> 'workstream')); if v_stream is null then m := m || to_jsonb('No workstream is called "' || btrim(r ->> 'workstream') || '"'); end if; end if;
    if nullif(btrim(r ->> 'activity_type'), '') is not null then select t.id into v_type from marketing.activity_types t where t.tenant_id = s.tenant_id and t.archived_at is null and lower(t.name) = lower(btrim(r ->> 'activity_type')) and (v_stream is null or t.workstream_id = v_stream) limit 1; if v_type is null then m := m || to_jsonb('No activity type is called "' || btrim(r ->> 'activity_type') || '"'); end if; end if;
    if p_parent is null and nullif(btrim(r ->> 'main_activity'), '') is null then m := m || '"Main activity is empty"'; end if;
    -- The same name already under the same main activity: the sheet was imported before.
    if exists (select 1 from marketing.activities a where a.campaign_id = p_campaign and a.archived_at is null and lower(btrim(a.name)) = lower(btrim(r ->> 'activity'))
         and a.parent_id is not distinct from coalesce(p_parent, (select b.id from marketing.activities b where b.campaign_id = p_campaign and b.parent_id is null and b.archived_at is null and lower(b.name) = lower(btrim(r ->> 'main_activity')) limit 1)) and a.parent_id is not null) then m := m || '"This activity is already in the campaign"'; end if;
    if jsonb_array_length(m) > 0 then v_errors := v_errors || jsonb_build_object('row', x.n, 'problems', m); end if;
    v_row := v_row || jsonb_build_object('r', r, 'owner', v_owner, 'agency', v_agency, 'branch', v_branch, 'type', v_type, 'stream', v_stream, 'start', v_start, 'due', v_due, 'qty', v_qty, 'budget', v_budget);
  end loop;
  if jsonb_array_length(v_errors) > 0 or not p_commit then return jsonb_build_object('rows', jsonb_array_length(p_rows), 'errors', v_errors, 'created', 0); end if;
  for m in select * from jsonb_array_elements(v_row) loop
    r := m -> 'r'; v_parent := p_parent;
    if v_parent is null then
      v_key := lower(btrim(r ->> 'main_activity'));
      v_parent := coalesce((v_mains ->> v_key)::uuid, (select b.id from marketing.activities b where b.campaign_id = p_campaign and b.parent_id is null and b.archived_at is null and lower(b.name) = v_key limit 1));
      if v_parent is null then v_parent := (public.marketing_save('activity', null, null, jsonb_strip_nulls(jsonb_build_object('campaign_id', p_campaign, 'name', btrim(r ->> 'main_activity'), 'workstream_id', m -> 'stream'))) ->> 'id')::uuid; v_made := v_made + 1; end if;
      v_mains := v_mains || jsonb_build_object(v_key, v_parent);
    end if;
    v_key := v_parent || ':' || lower(btrim(r ->> 'activity'));
    v_activity := (v_seen ->> v_key)::uuid;
    if v_activity is null then
      v_activity := (public.marketing_save('activity', null, null, jsonb_strip_nulls(jsonb_build_object('campaign_id', p_campaign, 'parent_id', v_parent, 'name', btrim(r ->> 'activity'), 'description', nullif(btrim(r ->> 'description'), ''), 'workstream_id', coalesce(nullif(m -> 'stream', 'null'), (select to_jsonb(workstream_id) from marketing.activities where id = v_parent)),
        'activity_type_id', m -> 'type', 'branch_id', m -> 'branch', 'agency_id', m -> 'agency', 'execution_type', case when m ->> 'agency' is not null then 'agency' end, 'owner_id', m -> 'owner', 'planned_start', m -> 'start', 'planned_end', m -> 'due', 'budget', m -> 'budget', 'remarks', nullif(btrim(r ->> 'remarks'), '')))) ->> 'id')::uuid;
      v_seen := v_seen || jsonb_build_object(v_key, v_activity); v_made := v_made + 1;
    end if;
    perform public.marketing_save('deliverable', null, null, jsonb_strip_nulls(jsonb_build_object('activity_id', v_activity, 'name', coalesce(nullif(btrim(r ->> 'deliverable'), ''), btrim(r ->> 'activity')), 'unit', coalesce(nullif(btrim(r ->> 'unit'), ''), 'item'), 'approved_qty', m -> 'qty', 'due_on', m -> 'due')));
    v_lines := v_lines + 1;
  end loop;
  perform marketing.audit('marketing_activities_imported', p_campaign, null, jsonb_build_object('rows', jsonb_array_length(p_rows), 'activities', v_made, 'deliverables', v_lines));
  return jsonb_build_object('rows', jsonb_array_length(p_rows), 'errors', '[]'::jsonb, 'created', v_made, 'deliverables', v_lines);
end $$;

create function public.marketing_proposal_action(p_id uuid, p_version integer, p_action text, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); p marketing.proposals; v_id uuid; v_out jsonb := '{}';
begin
  select * into p from marketing.proposals where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if p.id is null or not marketing.may_plan(s, p.campaign_id) then raise exception 'Proposal not found or not yours to change' using errcode = '42501'; end if;
  if p.version <> p_version and p_action <> 'convert' then perform marketing.conflict(); end if;
  perform marketing.allow('proposal_flow');
  if p_action = 'review' then
    if p.status not in ('draft', 'revision_requested') then raise exception 'This proposal is %', replace(p.status, '_', ' ') using errcode = '22023'; end if;
    update marketing.proposals set status = 'under_review' where id = p.id;
  elsif p_action = 'request_revision' then
    if p.status not in ('draft', 'under_review') then raise exception 'This proposal is %', replace(p.status, '_', ' ') using errcode = '22023'; end if;
    if nullif(btrim(p_note), '') is null then raise exception 'Write what has to change' using errcode = '22023'; end if;
    update marketing.proposals set status = 'revision_requested', remarks = btrim(p_note) where id = p.id;
  elsif p_action = 'new_version' then
    if p.status = 'pending_approval' then raise exception 'Decide or withdraw the approval first' using errcode = '22023'; end if;
    if exists (select 1 from marketing.proposals x where x.tenant_id = p.tenant_id and x.ref = p.ref and x.version_no > p.version_no) then raise exception 'There is already a newer version' using errcode = '22023'; end if;
    insert into marketing.proposals (tenant_id, ref, campaign_id, activity_id, agency_id, version_no, previous_id, title, submitted_on, timeline, commercials, commercial_notes, kpi_notes, dependencies, reviewer_id, remarks)
    values (p.tenant_id, p.ref, p.campaign_id, p.activity_id, p.agency_id, p.version_no + 1, p.id, p.title, marketing.today(), p.timeline, p.commercials, p.commercial_notes, p.kpi_notes, p.dependencies, p.reviewer_id, nullif(btrim(p_note), '')) returning id into v_id;
    insert into marketing.proposal_items (tenant_id, proposal_id, group_name, deliverable, quantity, unit, amount, starts_on, due_on, branch_id, owner_id, influencer_id, notes, sort_order)
    select i.tenant_id, v_id, i.group_name, i.deliverable, i.quantity, i.unit, i.amount, i.starts_on, i.due_on, i.branch_id, i.owner_id, i.influencer_id, i.notes, i.sort_order from marketing.proposal_items i where i.proposal_id = p.id and i.archived_at is null;
    if p.status <> 'approved' then update marketing.proposals set status = 'replaced' where id = p.id; end if;
    v_out := jsonb_build_object('new_id', v_id);
  elsif p_action = 'convert' then perform marketing.allow(null); return marketing.convert_proposal(p.id);
  else perform marketing.allow(null); raise exception 'Unknown action' using errcode = '22023'; end if;
  perform marketing.allow(null);
  perform marketing.refresh_scope(p.activity_id);
  perform marketing.audit('marketing_proposal_' || p_action, p.id, jsonb_build_object('status', p.status), jsonb_build_object('note', p_note) || v_out);
  return v_out || jsonb_build_object('id', p.id);
end $$;

create function public.marketing_plan_convert(p_id uuid, p_version integer) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); l marketing.plan_items; v_campaign uuid; v_start date; w record; v_activity uuid; n integer := 0;
begin
  perform marketing.need('manage');
  select * into l from marketing.plan_items where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if l.id is null then raise exception 'Plan not found' using errcode = 'P0002'; end if;
  if l.campaign_id is not null then return jsonb_build_object('campaign_id', l.campaign_id, 'already', true); end if;
  if l.version <> p_version then perform marketing.conflict(); end if;
  if l.approval_status = 'pending' then raise exception 'This plan is waiting for approval' using errcode = '22023'; end if;
  v_start := make_date(l.financial_year + case when l.month < 4 then 1 else 0 end, l.month, 1);
  insert into marketing.campaigns (tenant_id, name, brand_id, category_id, description, financial_year, campaign_month, proposed_start, proposed_end, branch_ids, reach, customer_motivation, proposition, offer_details, commercial_feasibility, inventory_readiness, proposed_budget, expected_leads, expected_appointments, expected_footfall, expected_sales)
  values (l.tenant_id, l.title, l.brand_id, l.category_id, concat_ws(E'\n\n', l.concept, l.strategy, l.proposed_activities), l.financial_year, v_start, v_start, (v_start + interval '1 month - 1 day')::date, l.branch_ids, case when cardinality(l.branch_ids) > 0 then 'branches' else 'nationwide' end, l.customer_motivation, l.visit_reason, l.offer, l.commercial_feasibility, l.margin_inventory,
    l.estimated_budget, l.expected_leads, l.expected_appointments, l.expected_footfall, l.expected_revenue) returning id into v_campaign;
  for w in select x.* from marketing.workstreams x where x.id = any (l.proposed_workstream_ids) and x.tenant_id = l.tenant_id order by x.sort_order loop
    insert into marketing.activities (tenant_id, campaign_id, name, workstream_id, channel_id, sort_order) values (l.tenant_id, v_campaign, w.name, w.id, w.channel_id, w.sort_order) returning id into v_activity; n := n + 1;
    insert into marketing.agency_assignments (tenant_id, campaign_id, activity_id, agency_id) select l.tenant_id, v_campaign, v_activity, g.id from marketing.agencies g where g.id = any (l.proposed_agency_ids) and g.tenant_id = l.tenant_id and w.id = any (g.workstream_ids);
    perform marketing.refresh_scope(v_activity);
  end loop;
  perform marketing.allow('plan_flow'); update marketing.plan_items set campaign_id = v_campaign, planning_progress = 100 where id = l.id; perform marketing.allow(null);
  perform marketing.audit('marketing_plan_converted', l.id, null, jsonb_build_object('campaign_id', v_campaign, 'main_activities', n));
  return jsonb_build_object('campaign_id', v_campaign, 'already', false);
end $$;

create function public.marketing_set_dependencies(p_activity uuid, p_depends_on uuid[]) returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.activities; v_old jsonb;
begin
  select * into a from marketing.activities where id = p_activity and tenant_id = s.tenant_id for update;
  if a.id is null or not marketing.may_plan(s, a.campaign_id) then raise exception 'Activity not found or not yours to change' using errcode = '42501'; end if;
  if exists (select 1 from unnest(p_depends_on) x(id) where not exists (select 1 from marketing.activities b where b.id = x.id and b.campaign_id = a.campaign_id)) then raise exception 'Choose activities of the same campaign' using errcode = '22023'; end if;
  select jsonb_agg(depends_on_id) into v_old from marketing.activity_dependencies where activity_id = a.id;
  delete from marketing.activity_dependencies where activity_id = a.id;
  insert into marketing.activity_dependencies (tenant_id, activity_id, depends_on_id, created_by) select distinct a.tenant_id, a.id, x.id, s.profile_id from unnest(p_depends_on) x(id);
  perform marketing.audit('marketing_dependencies_saved', a.id, jsonb_build_object('depends_on', v_old), jsonb_build_object('depends_on', to_jsonb(p_depends_on)));
  return cardinality(p_depends_on);
end $$;

-- Who carries a shared expense. The shares replace the earlier ones and must add up to exactly 100 percent.
create function public.marketing_save_allocations(p_expense uuid, p_rows jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.expenses; v_old jsonb; v_sum numeric; n integer;
begin
  perform marketing.need('finance');
  select * into e from marketing.expenses where id = p_expense and tenant_id = s.tenant_id and archived_at is null for update;
  if e.id is null or (e.campaign_id is not null and not marketing.sees_campaign(s, e.campaign_id)) then raise exception 'Expense not found' using errcode = 'P0002'; end if;
  select coalesce(sum((x ->> 'percent')::numeric), 0), count(*) into v_sum, n from jsonb_array_elements(p_rows) x;
  if n > 0 and v_sum <> 100 then raise exception 'The shares add up to %, not 100', v_sum using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x where coalesce(x ->> 'brand_id', x ->> 'campaign_id', x ->> 'branch_id') is null) then raise exception 'Choose a brand, campaign or store for every share' using errcode = '22023'; end if;
  select jsonb_agg(to_jsonb(x)) into v_old from marketing.expense_allocations x where x.expense_id = e.id;
  delete from marketing.expense_allocations where expense_id = e.id;
  insert into marketing.expense_allocations (tenant_id, expense_id, brand_id, campaign_id, branch_id, percent, created_by)
  select s.tenant_id, e.id, coalesce((x ->> 'brand_id')::uuid, (select c.brand_id from marketing.campaigns c where c.id = (x ->> 'campaign_id')::uuid)), coalesce((x ->> 'campaign_id')::uuid, e.campaign_id), (x ->> 'branch_id')::uuid, (x ->> 'percent')::numeric, s.profile_id from jsonb_array_elements(p_rows) x;
  perform marketing.audit('marketing_expense_allocated', e.id, jsonb_build_object('shares', v_old), jsonb_build_object('shares', p_rows));
  return n;
end $$;

create function public.marketing_evidence_add(p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_kind text := p_data ->> 'target'; v_target uuid := (p_data ->> 'target_id')::uuid; v_id uuid := gen_random_uuid(); o storage.objects; a marketing.activities; v_path text := nullif(p_data ->> 'storage_path', ''); p marketing.proposals; old marketing.evidence; v_campaign uuid;
begin
  if p_data - array['target', 'target_id', 'category', 'title', 'url', 'storage_path', 'file_name', 'report_id', 'replaces_id'] <> '{}' then raise exception 'Unknown evidence details' using errcode = '22023'; end if;
  if not coalesce(marketing.evidence_target_ok(s, v_kind, v_target, true), false) then raise exception 'You cannot add files here' using errcode = '42501'; end if;
  if v_kind = 'activity' then
    select * into a from marketing.activities where id = v_target; v_campaign := a.campaign_id;
    if not (marketing.may_work(s, a) or marketing.can('verify')) then raise exception 'Only the people on this activity can add evidence' using errcode = '42501'; end if;
    if a.execution_status = 'completed' and exists (select 1 from marketing.reports r where r.activity_id = a.id and r.kind = 'completion' and r.status in ('approved', 'finalised')) and not exists (select 1 from marketing.reports r where r.activity_id = a.id and r.kind = 'performance' and r.status in ('draft', 'corrections_required')) then
      raise exception 'The report of this activity is approved. Reopen it to add evidence.' using errcode = '42501'; end if;
  elsif v_kind = 'campaign' then v_campaign := v_target; if not marketing.may_plan(s, v_target) then raise exception 'Only the campaign''s planners can add documents' using errcode = '42501'; end if;
  elsif v_kind = 'proposal' then select * into p from marketing.proposals where id = v_target; v_campaign := p.campaign_id; end if;
  if (select status from marketing.campaigns where id = v_campaign) = 'closed' and v_kind <> 'invoice' then raise exception 'This campaign is closed' using errcode = '42501'; end if;
  if p_data ->> 'replaces_id' is not null then
    select * into old from marketing.evidence where id = (p_data ->> 'replaces_id')::uuid and tenant_id = s.tenant_id and archived_at is null for update;
    if old.id is null or old.status = 'accepted' or old.activity_id is distinct from a.id then raise exception 'Only evidence that is not accepted yet can be replaced' using errcode = '22023'; end if;
  end if;
  if v_path is not null then
    -- The file itself says what it is; the name and size sent by the screen are not trusted.
    select * into o from storage.objects where bucket_id = 'marketing-evidence' and name = v_path;
    if o.id is null or o.owner_id is distinct from auth.uid()::text or (storage.foldername(v_path))[2] <> v_kind or (storage.foldername(v_path))[3] <> v_target::text then raise exception 'Upload the file first' using errcode = '22023'; end if;
    if not (o.metadata ->> 'mimetype') = any ((select allowed_mime_types from storage.buckets where id = 'marketing-evidence')::text[]) or coalesce((o.metadata ->> 'size')::bigint, 0) not between 1 and 52428800 then raise exception 'This file type or size is not allowed' using errcode = '22023'; end if;
  elsif coalesce(p_data ->> 'url', '') !~ '^https?://[^\s]+$' then raise exception 'Add a file or a link that starts with http' using errcode = '22023'; end if;
  insert into marketing.evidence (id, tenant_id, campaign_id, activity_id, report_id, agency_id, proposal_id, invoice_id, audience, category, title, kind, storage_path, url, file_name, mime_type, size_bytes, version_no, replaces_id)
  values (v_id, s.tenant_id, v_campaign, case when v_kind = 'activity' then v_target end, case when v_kind = 'activity' then (select r.id from marketing.reports r where r.id = (p_data ->> 'report_id')::uuid and r.activity_id = v_target) end, case when v_kind = 'agency' then v_target end, case when v_kind = 'proposal' then v_target end, case when v_kind = 'invoice' then v_target end,
    case when v_kind in ('agency', 'proposal', 'invoice') then 'money' else 'work' end, coalesce(nullif(btrim(p_data ->> 'category'), ''), 'other'), nullif(btrim(p_data ->> 'title'), ''), case when v_path is null then 'link' else 'file' end, v_path, case when v_path is null then p_data ->> 'url' end,
    case when v_path is not null then left(regexp_replace(coalesce(p_data ->> 'file_name', 'file'), '[\\/:*?"<>|[:cntrl:]]', '_', 'g'), 200) end, o.metadata ->> 'mimetype', (o.metadata ->> 'size')::bigint, coalesce(old.version_no, 0) + 1, old.id);
  if old.id is not null then update marketing.evidence set archived_at = now() where id = old.id; end if;
  perform marketing.audit('marketing_evidence_added', v_id, null, jsonb_build_object('target', v_kind, 'target_id', v_target, 'category', p_data ->> 'category', 'replaces', old.id));
  return v_id;
end $$;

create function public.marketing_evidence_review(p_ids uuid[], p_decision text, p_reason text default null) returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.evidence; n integer := 0;
begin
  perform marketing.need('verify');
  if p_decision not in ('under_review', 'accepted', 'rejected') then raise exception 'Unknown decision' using errcode = '22023'; end if;
  if p_decision = 'rejected' and nullif(btrim(p_reason), '') is null then raise exception 'Write why it is rejected' using errcode = '22023'; end if;
  if cardinality(p_ids) not between 1 and 100 then raise exception 'Choose 1 to 100 files' using errcode = '22023'; end if;
  for e in select * from marketing.evidence where id = any (p_ids) and tenant_id = s.tenant_id and archived_at is null for update loop
    if e.activity_id is null or not marketing.sees_activity(s, e.activity_id) then raise exception 'Evidence not found' using errcode = 'P0002'; end if;
    if exists (select 1 from marketing.reports r where r.activity_id = e.activity_id and r.kind = 'completion' and r.status in ('approved', 'finalised')) and e.status = 'accepted' then raise exception 'The report using this evidence is approved. Reopen it first.' using errcode = '42501'; end if;
    update marketing.evidence set status = p_decision, reviewed_by = s.profile_id, reviewed_at = now(), rejection_reason = case when p_decision = 'rejected' then btrim(p_reason) end where id = e.id;
    perform marketing.audit('marketing_evidence_' || p_decision, e.id, jsonb_build_object('status', e.status), jsonb_build_object('status', p_decision, 'reason', p_reason));
    if p_decision = 'rejected' then perform marketing.notify(e.tenant_id, array[e.created_by], 'Evidence rejected', coalesce(e.title, e.file_name, 'Evidence') || ' · ' || btrim(p_reason), '/marketing/activities/' || e.activity_id, e.id, 'evidence-rejected:' || e.id || ':' || e.version, 'high'); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.marketing_evidence_remove(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.evidence;
begin
  select * into e from marketing.evidence where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if e.id is null or not (e.created_by = s.profile_id or marketing.can('manage')) then raise exception 'Evidence not found or not yours to remove' using errcode = '42501'; end if;
  if e.status = 'accepted' then raise exception 'Accepted evidence is kept' using errcode = '42501'; end if;
  update marketing.evidence set archived_at = now() where id = e.id;
  perform marketing.audit('marketing_evidence_removed', e.id, jsonb_build_object('status', e.status), null);
end $$;

create function public.marketing_evidence_path(p_id uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); e marketing.evidence;
begin
  select * into e from marketing.evidence where id = p_id and tenant_id = s.tenant_id and kind = 'file';
  if e.id is null or not public.marketing_evidence_object_readable(e.storage_path) then raise exception 'File not found' using errcode = 'P0002'; end if;
  return e.storage_path;
end $$;

create function public.marketing_template_publish(p_id uuid, p_version integer) returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); t marketing.report_templates; v_problem text; n integer;
begin
  perform marketing.need('settings');
  select * into t from marketing.report_templates where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if t.id is null then raise exception 'Template not found' using errcode = 'P0002'; end if;
  if t.version <> p_version then perform marketing.conflict(); end if;
  v_problem := marketing.schema_problem(s.tenant_id, t.draft_schema);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  n := coalesce((select max(version_no) from marketing.report_template_versions where template_id = t.id), 0) + 1;
  insert into marketing.report_template_versions (tenant_id, template_id, version_no, schema, min_evidence, approval_required, published_by) values (s.tenant_id, t.id, n, t.draft_schema, t.min_evidence, t.approval_required, s.profile_id);
  update marketing.report_templates set published_version = n where id = t.id;
  perform marketing.audit('marketing_template_published', t.id, jsonb_build_object('version', t.published_version), jsonb_build_object('version', n));
  return n;
end $$;

-- The next meeting of a series, with what is still open from this one.
create function public.marketing_meeting_next(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); m marketing.meetings; v_id uuid;
begin
  perform marketing.need('meetings');
  select * into m from marketing.meetings where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if m.id is null then raise exception 'Meeting not found' using errcode = 'P0002'; end if;
  select id into v_id from marketing.meetings where previous_id = m.id and archived_at is null;
  if v_id is not null then return v_id; end if;
  if m.recurrence = 'none' then raise exception 'This meeting does not repeat' using errcode = '22023'; end if;
  insert into marketing.meetings (tenant_id, name, series_id, previous_id, recurrence, starts_at, participant_ids, campaign_ids, agenda, open_decisions)
  values (m.tenant_id, m.name, m.series_id, m.id, m.recurrence, ((m.starts_at at time zone 'Asia/Kolkata') + case m.recurrence when 'weekly' then interval '7 days' when 'fortnightly' then interval '14 days' when 'monthly' then interval '1 month' else interval '3 months' end) at time zone 'Asia/Kolkata', m.participant_ids, m.campaign_ids, m.agenda, m.open_decisions) returning id into v_id;
  perform marketing.audit('marketing_meeting_scheduled', v_id, null, jsonb_build_object('previous', m.id));
  return v_id;
end $$;

-- An action point becomes a task in Tasks, once, through the existing audited task function and its own rules.
create function public.marketing_action_task(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); x marketing.meeting_actions; m marketing.meetings; p public.user_profiles; v_task uuid;
begin
  perform marketing.need('meetings');
  select * into x from marketing.meeting_actions where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  if x.id is null then raise exception 'Action not found' using errcode = 'P0002'; end if;
  if x.task_instance_id is not null then return x.task_instance_id; end if;
  if x.owner_id is null or x.due_on is null then raise exception 'Choose an owner and a due date first' using errcode = '22023'; end if;
  select * into m from marketing.meetings where id = x.meeting_id; select * into p from public.user_profiles where id = x.owner_id;
  v_task := public.create_delegation_task_with_audit(jsonb_build_object('title', x.title, 'description', 'From ' || m.name || ' on ' || to_char(m.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' (' || m.ref || ')', 'planned_datetime', (x.due_on + time '18:00') at time zone 'Asia/Kolkata', 'priority', 'medium', 'branch_id', p.branch_id, 'department_id', p.department_id), array[x.owner_id]);
  update marketing.meeting_actions set task_instance_id = v_task where id = x.id;
  perform marketing.audit('marketing_action_task_created', x.id, null, jsonb_build_object('task_id', v_task));
  return v_task;
end $$;

create function public.marketing_save_settings(p_version integer, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_old jsonb; v_cols text; k text; v_fields text[] := '{due_soon_days,escalate_manager_days,escalate_mis_days,escalate_cmo_days,mis_profile_id,cmo_profile_id,approval_reminder_days,contract_renewal_days,payment_due_days,budget_alert_percent,performance_days,attribution_window_days,routine_activity_limit,allow_self_approval,scorecard_weights,reminders_enabled}'; w record; v_sum numeric := 0;
begin
  perform marketing.need('settings');
  insert into marketing.settings (tenant_id) values (s.tenant_id) on conflict do nothing;
  select to_jsonb(x) into v_old from marketing.settings x where tenant_id = s.tenant_id for update;
  if (v_old ->> 'version')::integer <> p_version then perform marketing.conflict(); end if;
  for k in select jsonb_object_keys(p_data) loop if not k = any (v_fields) then raise exception '% cannot be changed here', k using errcode = '22023'; end if; end loop;
  perform marketing.check_people(s.tenant_id, (p_data ->> 'mis_profile_id')::uuid, (p_data ->> 'cmo_profile_id')::uuid);
  if p_data ? 'performance_days' and (jsonb_array_length(p_data -> 'performance_days') not between 1 and 8 or exists (select 1 from jsonb_array_elements_text(p_data -> 'performance_days') d where d::integer not between 0 and 365)) then raise exception 'Choose 1 to 8 days between 0 and 365' using errcode = '22023'; end if;
  if p_data ? 'scorecard_weights' then
    for w in select * from jsonb_each_text(p_data -> 'scorecard_weights') loop
      if w.key not in ('scope', 'delivery', 'timeliness', 'quality', 'performance', 'responsiveness', 'commercial_value', 'creative_initiative', 'reporting', 'budget', 'corrective') or w.value::numeric < 0 then raise exception 'Unknown scoring area' using errcode = '22023'; end if; v_sum := v_sum + w.value::numeric;
    end loop;
    if v_sum <> 100 then raise exception 'The weights add up to %, not 100', v_sum using errcode = '22023'; end if;
  end if;
  select string_agg(format('%1$I = r.%1$I', x), ', ') into v_cols from jsonb_object_keys(p_data) x;
  if v_cols is null then return v_old; end if;
  begin execute format('update marketing.settings t set %s from jsonb_populate_record(null::marketing.settings, $2) r where t.tenant_id = $1', v_cols) using s.tenant_id, p_data;
  exception when check_violation or not_null_violation then raise exception 'One of the numbers is out of range' using errcode = '22023'; end;
  perform marketing.audit('marketing_settings_updated', null, (select jsonb_object_agg(key, value) from jsonb_each(v_old) where p_data ? key), p_data);
  return (select to_jsonb(x) from marketing.settings x where tenant_id = s.tenant_id);
end $$;

create function public.marketing_save_brand_access(p_profile uuid, p_brand_ids uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_old jsonb; b uuid;
begin
  perform marketing.need('settings');
  if not exists (select 1 from public.user_profiles p where p.id = p_profile and p.tenant_id = s.tenant_id) then raise exception 'Person not found' using errcode = 'P0002'; end if;
  foreach b in array p_brand_ids loop perform marketing.lookup_is(s.tenant_id, b, 'brand'); end loop;
  select jsonb_agg(brand_id) into v_old from marketing.brand_access where user_profile_id = p_profile;
  delete from marketing.brand_access where user_profile_id = p_profile;
  insert into marketing.brand_access (tenant_id, user_profile_id, brand_id, created_by) select distinct s.tenant_id, p_profile, x, s.profile_id from unnest(p_brand_ids) x;
  perform marketing.audit('marketing_brand_access_saved', p_profile, jsonb_build_object('brands', v_old), jsonb_build_object('brands', to_jsonb(p_brand_ids)));
end $$;
