-- 0575: Marketing, part 3 of 4: everything that is read. Lists, figures, reports and exports come from the same three
-- filters (campaigns_in, activities_in, expenses_in), so a figure and the records behind it always agree.

-- 1. One definition of each derived state ------------------------------------------------------------------------------
create view marketing.v_activities as
select a.*, c.name as campaign_name, c.ref as campaign_ref, c.status as campaign_status, c.financial_year, c.is_template,
  coalesce(a.planned_end, c.proposed_end) as period_end,
  a.child_count = 0 as is_leaf,
  -- The unit everything is counted in: approved work that is done itself, never a heading above it.
  a.child_count = 0 and a.approval_status = 'approved' and a.execution_status <> 'cancelled' as is_eligible,
  -- Overdue is a flag beside the status. Work already sent for verification is not overdue.
  a.child_count = 0 and a.approval_status = 'approved' and a.execution_status not in ('completed', 'cancelled', 'submitted') and a.planned_end < marketing.today() as is_overdue,
  a.child_count = 0 and a.approval_status = 'approved' and a.execution_status not in ('completed', 'cancelled', 'submitted') and a.planned_end = marketing.today() as is_due_today,
  a.execution_status = 'completed' and a.actual_end <= coalesce(a.approved_end, a.planned_end) as is_on_time,
  (select r.status from marketing.reports r where r.activity_id = a.id and r.kind = 'completion' and r.archived_at is null) as report_status,
  case when not a.requires_performance then 'not_applicable'
       when a.execution_status = 'completed' and a.performance_status in ('not_due', 'partial') and exists (select 1 from marketing.performance_checkpoints k where k.activity_id = a.id and k.archived_at is null and k.due_on <= marketing.today()
            and not exists (select 1 from marketing.reports r where r.checkpoint_id = k.id and r.archived_at is null and r.status not in ('draft', 'corrections_required'))) then 'awaiting'
       else a.performance_status end as performance_state
from marketing.activities a join marketing.campaigns c on c.id = a.campaign_id
where a.archived_at is null and c.archived_at is null;

-- An expense once, split by its shares. A share in another campaign is no longer part of the first campaign's activity.
create view marketing.v_expense_shares as
select e.id as expense_id, e.tenant_id, e.ref, e.status, e.kind, e.agency_id, e.vendor_name, e.description, e.expense_month, e.incurred_on,
  case when x.id is null or x.campaign_id is not distinct from e.campaign_id then e.activity_id end as activity_id,
  case when x.id is null or x.campaign_id is not distinct from e.campaign_id then a.channel_id end as channel_id,
  case when x.id is null or x.campaign_id is not distinct from e.campaign_id then a.workstream_id end as workstream_id,
  coalesce(x.campaign_id, e.campaign_id) as campaign_id, coalesce(x.brand_id, e.brand_id) as brand_id, coalesce(x.branch_id, e.branch_id) as branch_id,
  coalesce(x.percent, 100) / 100 as share,
  e.committed_amount * coalesce(x.percent, 100) / 100 as committed, e.incurred_amount * coalesce(x.percent, 100) / 100 as incurred,
  coalesce(i.invoiced, 0) * coalesce(x.percent, 100) / 100 as invoiced, coalesce(i.paid, 0) * coalesce(x.percent, 100) / 100 as paid
from marketing.expenses e
left join marketing.expense_allocations x on x.expense_id = e.id
left join marketing.activities a on a.id = e.activity_id
left join lateral (select sum(case when i.credit_note_for is null then i.total else -i.total end) as invoiced, sum((select sum(p.amount) from marketing.payments p where p.invoice_id = i.id and p.archived_at is null)) as paid
  from marketing.invoices i where i.expense_id = e.id and i.archived_at is null) i on true
where e.archived_at is null;

-- The figure that counts for one activity and KPI. Running totals (reach after 7, 15, 30 days) are never added up: the latest
-- verified one counts. Figures not verified yet come along marked as such.
create view marketing.v_activity_kpis as
with m as (
  select m.*, k.is_cumulative, k.aggregation, r.status in ('approved', 'finalised') as ok, coalesce(r.period_end, r.completed_on, r.created_at::date) as at,
      (select c.due_on from marketing.performance_checkpoints c where c.id = r.checkpoint_id) as due_on
    from marketing.kpi_measurements m join marketing.reports r on r.id = m.report_id and r.archived_at is null and r.status not in ('draft', 'corrections_required') join marketing.kpis k on k.id = m.kpi_id where m.actual is not null)
select distinct on (m.activity_id, m.kpi_id) m.tenant_id, m.campaign_id, m.activity_id, m.kpi_id, m.ok as verified, m.at as measured_on,
  case when m.is_cumulative or m.aggregation <> 'sum' then m.actual else (select sum(x.actual) from m x where x.activity_id = m.activity_id and x.kpi_id = m.kpi_id and x.ok = m.ok) end as actual
from m order by m.activity_id, m.kpi_id, m.ok desc, m.at desc, m.due_on desc nulls last, m.created_at desc;

-- 2. The three filters ---------------------------------------------------------------------------------------------------
create function marketing.campaigns_in(s marketing.scope, f jsonb) returns setof marketing.campaigns language sql stable as $$
  select c.* from marketing.campaigns c
   where c.tenant_id = (s).tenant_id and c.archived_at is null and c.is_template = coalesce((f ->> 'templates')::boolean, false)
     and (c.id = any ((s).own_campaign_ids) or ((s).sees_all and ((s).brand_ids is null or c.brand_id is null or c.brand_id = any ((s).brand_ids)) and ((s).branch_ids is null or cardinality(c.branch_ids) = 0 or c.branch_ids && (s).branch_ids)))
     and (f ->> 'campaign_id' is null or c.id = (f ->> 'campaign_id')::uuid)
     and (f ->> 'brand_id' is null or c.brand_id = (f ->> 'brand_id')::uuid)
     and (f ->> 'category_id' is null or c.category_id = (f ->> 'category_id')::uuid)
     and (f ->> 'campaign_status' is null or c.status = any (string_to_array(f ->> 'campaign_status', ',')))
     and (f ->> 'kind' is null or c.kind = f ->> 'kind')
     and (f ->> 'branch_id' is null or cardinality(c.branch_ids) = 0 or (f ->> 'branch_id')::uuid = any (c.branch_ids))
     and (f ->> 'city' is null or (f ->> 'city') = any (c.cities) or exists (select 1 from public.branches b where b.id = any (c.branch_ids) and lower(b.city) = lower(f ->> 'city')))
     and (f ->> 'owner_id' is null or c.owner_id = (f ->> 'owner_id')::uuid or c.accountable_id = (f ->> 'owner_id')::uuid or exists (select 1 from marketing.activities a where a.campaign_id = c.id and a.archived_at is null and a.owner_id = (f ->> 'owner_id')::uuid))
     and (f ->> 'agency_id' is null or exists (select 1 from marketing.activities a where a.campaign_id = c.id and a.archived_at is null and a.agency_id = (f ->> 'agency_id')::uuid) or exists (select 1 from marketing.agency_assignments g where g.campaign_id = c.id and g.archived_at is null and g.agency_id = (f ->> 'agency_id')::uuid))
     and (coalesce(f ->> 'channel_id', f ->> 'workstream_id') is null or exists (select 1 from marketing.activities a where a.campaign_id = c.id and a.archived_at is null and (f ->> 'channel_id' is null or a.channel_id = (f ->> 'channel_id')::uuid) and (f ->> 'workstream_id' is null or a.workstream_id = (f ->> 'workstream_id')::uuid)))
     and (f ->> 'q' is null or c.name ilike '%' || (f ->> 'q') || '%' or c.ref ilike '%' || (f ->> 'q') || '%')
     -- A campaign belongs to a period when any of its days do. Without dates: by its financial year.
     and (f ->> 'from' is null or case when coalesce(c.actual_end, c.proposed_end) is null then make_date(c.financial_year + 1, 3, 31) else coalesce(c.actual_end, c.proposed_end) end >= (f ->> 'from')::date)
     and (f ->> 'to' is null or case when coalesce(c.actual_start, c.proposed_start) is null then make_date(c.financial_year, 4, 1) else coalesce(c.actual_start, c.proposed_start) end <= (f ->> 'to')::date)
$$;

create function marketing.activities_in(s marketing.scope, f jsonb) returns setof marketing.v_activities language sql stable as $$
  select a.* from marketing.v_activities a
   where marketing.sees(s, a.tenant_id, a.campaign_id, a.brand_id, a.branch_id, a.owner_id, a.accountable_id)
     and (f ->> 'campaign_id' is not null or not a.is_template)
     and (f ->> 'campaign_id' is null or a.campaign_id = (f ->> 'campaign_id')::uuid)
     and (f ->> 'under' is null or a.path @> array[(f ->> 'under')::uuid])
     and (f ->> 'brand_id' is null or a.brand_id = (f ->> 'brand_id')::uuid)
     and (f ->> 'branch_id' is null or a.branch_id = (f ->> 'branch_id')::uuid)
     and (f ->> 'city' is null or lower(a.city) = lower(f ->> 'city') or exists (select 1 from public.branches b where b.id = a.branch_id and lower(b.city) = lower(f ->> 'city')))
     and (f ->> 'channel_id' is null or a.channel_id = (f ->> 'channel_id')::uuid)
     and (f ->> 'workstream_id' is null or a.workstream_id = (f ->> 'workstream_id')::uuid)
     and (f ->> 'agency_id' is null or a.agency_id = (f ->> 'agency_id')::uuid)
     and (f ->> 'owner_id' is null or a.owner_id = (f ->> 'owner_id')::uuid or a.accountable_id = (f ->> 'owner_id')::uuid)
     and (f ->> 'execution_status' is null or a.execution_status = any (string_to_array(f ->> 'execution_status', ',')))
     and (f ->> 'approval_status' is null or a.approval_status = f ->> 'approval_status')
     and (f ->> 'scope_status' is null or a.scope_status = any (string_to_array(f ->> 'scope_status', ',')))
     and (f ->> 'report_status' is null or coalesce(a.report_status, 'none') = any (string_to_array(f ->> 'report_status', ',')))
     and (f ->> 'performance_state' is null or a.performance_state = any (string_to_array(f ->> 'performance_state', ',')))
     and (f ->> 'priority' is null or a.priority = f ->> 'priority')
     and (f ->> 'q' is null or a.name ilike '%' || (f ->> 'q') || '%' or a.ref ilike '%' || (f ->> 'q') || '%' or a.campaign_name ilike '%' || (f ->> 'q') || '%')
     and (f ->> 'from' is null or case coalesce(f ->> 'basis', 'due') when 'created' then (a.created_at at time zone 'Asia/Kolkata')::date when 'start' then coalesce(a.actual_start, a.planned_start) when 'completed' then a.actual_end else a.period_end end >= (f ->> 'from')::date)
     and (f ->> 'to' is null or case coalesce(f ->> 'basis', 'due') when 'created' then (a.created_at at time zone 'Asia/Kolkata')::date when 'start' then coalesce(a.actual_start, a.planned_start) when 'completed' then a.actual_end else a.period_end end <= (f ->> 'to')::date)
     and case f ->> 'state'
       when 'planned' then a.is_leaf and a.execution_status <> 'cancelled' when 'approved' then a.is_eligible when 'completed' then a.is_eligible and a.execution_status = 'completed'
       when 'in_progress' then a.is_eligible and a.execution_status = 'in_progress' when 'pending' then a.is_eligible and a.execution_status in ('not_started', 'pending')
       when 'waiting' then a.is_eligible and a.execution_status in ('awaiting_agency', 'awaiting_approval', 'submitted') when 'blocked' then a.is_eligible and a.execution_status = 'blocked'
       when 'overdue' then a.is_overdue when 'due_today' then a.is_due_today when 'on_time' then a.is_eligible and a.is_on_time
       when 'completion_pending' then a.is_eligible and (a.is_overdue or a.execution_status in ('in_progress', 'awaiting_agency', 'awaiting_approval', 'blocked')) and coalesce(a.report_status, 'draft') in ('draft', 'corrections_required')
       when 'performance_pending' then a.is_eligible and a.execution_status = 'completed' and a.performance_state not in ('final', 'not_applicable')
       when 'performance_done' then a.is_eligible and a.performance_state = 'final'
       when 'scope_pending' then a.is_leaf and a.execution_status <> 'cancelled' and a.approval_status <> 'approved' when 'main' then a.parent_id is null
       when 'leaf' then a.is_leaf else true end
$$;

create function marketing.activity_dims(f jsonb) returns boolean language sql immutable as $$ select f ?| array['channel_id', 'workstream_id', 'agency_id', 'branch_id', 'owner_id', 'city'] $$;

-- Expenses of the campaigns in the filter, and those outside any campaign (retainers) that fall in its dates.
create function marketing.expenses_in(s marketing.scope, f jsonb) returns setof marketing.v_expense_shares language sql stable as $$
  select e.* from marketing.v_expense_shares e
   where e.tenant_id = (s).tenant_id and (s).sees_money
     and (f ->> 'agency_id' is null or e.agency_id = (f ->> 'agency_id')::uuid) and (f ->> 'channel_id' is null or e.channel_id = (f ->> 'channel_id')::uuid)
     and (f ->> 'workstream_id' is null or e.workstream_id = (f ->> 'workstream_id')::uuid) and (f ->> 'branch_id' is null or e.branch_id = (f ->> 'branch_id')::uuid)
     and (f ->> 'city' is null or exists (select 1 from public.branches b where b.id = e.branch_id and lower(b.city) = lower(f ->> 'city')))
     and (f ->> 'owner_id' is null or exists (select 1 from marketing.activities a where a.id = e.activity_id and (a.owner_id = (f ->> 'owner_id')::uuid or a.accountable_id = (f ->> 'owner_id')::uuid)))
     and (f ->> 'brand_id' is null or e.brand_id = (f ->> 'brand_id')::uuid)
     and ((s).branch_ids is null or e.branch_id is null or e.branch_id = any ((s).branch_ids)) and ((s).brand_ids is null or e.brand_id is null or e.brand_id = any ((s).brand_ids))
     and case when e.campaign_id is not null then coalesce(f ->> 'expense_scope', 'campaign') = 'campaign' and e.campaign_id in (select c.id from marketing.campaigns_in(s, f - array['agency_id', 'channel_id', 'workstream_id', 'branch_id', 'owner_id', 'city', 'brand_id', 'q', 'state', 'basis']) c)
         else coalesce(f ->> 'expense_scope', 'other') = 'other' and f ->> 'campaign_id' is null and (f ->> 'from' is null or e.expense_month >= date_trunc('month', (f ->> 'from')::date)) and (f ->> 'to' is null or e.expense_month <= (f ->> 'to')::date) end
$$;

-- 3. Figures -----------------------------------------------------------------------------------------------------------------
create function marketing.pct(a numeric, b numeric) returns numeric language sql immutable as $$ select case when b is null or b = 0 or a is null then null else round(a * 100 / b, 1) end $$;
create function marketing.div(a numeric, b numeric) returns numeric language sql immutable as $$ select case when b is null or b = 0 or a is null then null else round(a / b, 2) end $$;

create function marketing.activity_counts(s marketing.scope, f jsonb) returns jsonb language sql stable security definer set search_path = '' as $$
  -- Read once: the report and performance states are looked up per activity.
  with a as materialized (select is_leaf, is_eligible, is_overdue, is_due_today, is_on_time, execution_status, approval_status, report_status, performance_state from marketing.activities_in(s, f - 'state'))
  select jsonb_build_object('planned', count(*) filter (where is_leaf and execution_status <> 'cancelled'), 'approved', count(*) filter (where is_eligible), 'completed', count(*) filter (where is_eligible and execution_status = 'completed'),
    'in_progress', count(*) filter (where is_eligible and execution_status = 'in_progress'), 'pending', count(*) filter (where is_eligible and execution_status in ('not_started', 'pending')),
    'waiting', count(*) filter (where is_eligible and execution_status in ('awaiting_agency', 'awaiting_approval', 'submitted')), 'blocked', count(*) filter (where is_eligible and execution_status = 'blocked'),
    'overdue', count(*) filter (where is_overdue), 'due_today', count(*) filter (where is_due_today), 'on_time', count(*) filter (where is_eligible and is_on_time), 'scope_pending', count(*) filter (where is_leaf and execution_status <> 'cancelled' and approval_status <> 'approved'),
    'completion_pct', marketing.pct(count(*) filter (where is_eligible and execution_status = 'completed'), count(*) filter (where is_eligible)),
    'on_time_pct', marketing.pct(count(*) filter (where is_eligible and is_on_time), count(*) filter (where is_eligible and execution_status = 'completed')),
    'completion_pending', count(*) filter (where is_eligible and (is_overdue or execution_status in ('in_progress', 'awaiting_agency', 'awaiting_approval', 'blocked')) and coalesce(report_status, 'draft') in ('draft', 'corrections_required')),
    'reports_submitted', count(*) filter (where is_eligible and report_status in ('submitted', 'resubmitted', 'under_verification', 'approved', 'finalised')), 'reports_to_verify', count(*) filter (where is_eligible and report_status in ('submitted', 'resubmitted', 'under_verification')),
    'reports_corrections', count(*) filter (where is_eligible and report_status = 'corrections_required'), 'reports_approved', count(*) filter (where is_eligible and report_status in ('approved', 'finalised')),
    'performance_pending', count(*) filter (where is_eligible and execution_status = 'completed' and performance_state not in ('final', 'not_applicable')), 'performance_done', count(*) filter (where is_eligible and performance_state = 'final'))
    from a
$$;

-- Approved budget and what was spent of it, over the same campaigns or, when the filter names a channel, agency, store
-- or person, over the same activities.
create function marketing.money(s marketing.scope, f jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_budget numeric; m record; o numeric; w numeric;
begin
  if not s.sees_money then return null; end if;
  if marketing.activity_dims(f) then select sum(approved_budget) into v_budget from marketing.activities_in(s, f - 'state' - 'basis') where is_eligible;
  else select sum(approved_budget) into v_budget from marketing.campaigns_in(s, f) where status <> 'cancelled'; end if;
  select coalesce(sum(committed), 0) as committed, coalesce(sum(incurred), 0) as incurred, coalesce(sum(invoiced), 0) as invoiced, coalesce(sum(paid), 0) as paid into m from marketing.expenses_in(s, f || '{"expense_scope":"campaign"}') where status = 'approved';
  select coalesce(sum(incurred), 0) into o from marketing.expenses_in(s, f || '{"expense_scope":"other"}') where status = 'approved';
  select coalesce(sum(greatest(committed, incurred)), 0) into w from marketing.expenses_in(s, f) where status = 'pending';
  return jsonb_build_object('basis', case when marketing.activity_dims(f) then 'activities' else 'campaigns' end, 'approved_budget', round(v_budget, 2), 'committed', round(m.committed, 2), 'actual', round(m.incurred, 2), 'remaining', round(v_budget - m.incurred, 2),
    'invoiced', round(m.invoiced, 2), 'paid', round(m.paid, 2), 'outstanding', round(m.invoiced - m.paid, 2), 'utilisation', marketing.pct(m.incurred, v_budget), 'other', round(o, 2), 'waiting', round(w, 2));
end $$;

-- KPIs over a set of activities, each with the one method that is right for it.
create function marketing.kpi_totals(p_tenant uuid, p_activities uuid[], p_campaign uuid default null) returns table (kpi_id uuid, key text, name text, unit text, category text, direction text, aggregation text, target numeric, actual numeric, activities integer, unverified integer, note text)
language sql stable security definer set search_path = '' as $$
  with v as (select x.*, k.key from marketing.v_activity_kpis x join marketing.kpis k on k.id = x.kpi_id where x.activity_id in (select unnest(p_activities))),
  g as (select v.kpi_id, v.key, sum(v.actual) filter (where v.verified) as total, min(v.actual) filter (where v.verified) as lo, max(v.actual) filter (where v.verified) as hi, (array_agg(v.actual order by v.measured_on desc) filter (where v.verified))[1] as last,
      count(*) filter (where v.verified)::integer as n, count(*) filter (where not v.verified)::integer as waiting from v group by 1, 2),
  t as (select x.kpi_id, sum(x.target) as target from marketing.kpi_targets x where x.archived_at is null and x.activity_id in (select unnest(p_activities)) group by 1),
  c as (select x.kpi_id, x.target from marketing.kpi_targets x where x.archived_at is null and x.activity_id is null and x.campaign_id = p_campaign)
  select k.id, k.key, k.name, k.unit, k.category, k.target_direction, k.aggregation,
    coalesce(c.target, case when k.aggregation in ('sum') or coalesce(g.n, 0) + coalesce(g.waiting, 0) <= 1 then t.target end),
    case k.aggregation when 'sum' then g.total when 'min' then g.lo when 'max' then g.hi when 'latest' then g.last
      when 'unique' then case when g.n = 1 then g.total end when 'none' then case when g.n = 1 then g.total end
      when 'weighted_average' then (select round(sum(x.actual * w.actual) / nullif(sum(w.actual), 0), 4) from v x join v w on w.activity_id = x.activity_id and w.key = k.weight_key and w.verified where x.kpi_id = k.id and x.verified)
      -- Only activities that report both parts, so the two sums cover the same work.
      when 'ratio' then (select round(sum(x.actual) * k.multiplier / nullif(sum(w.actual), 0), 4) from v x join v w on w.activity_id = x.activity_id and w.key = k.denominator_key and w.verified where x.key = k.numerator_key and x.verified) end,
    coalesce(g.n, (select count(*)::integer from v x where x.key = k.numerator_key and x.verified), 0), coalesce(g.waiting, 0),
    case when k.aggregation in ('unique', 'none') and g.n > 1 then 'Counted separately in ' || g.n || ' activities. It cannot be added up.' end
  from marketing.kpis k left join g on g.kpi_id = k.id left join t on t.kpi_id = k.id left join c on c.kpi_id = k.id
  where k.tenant_id = p_tenant and k.archived_at is null and (g.kpi_id is not null or t.kpi_id is not null or c.kpi_id is not null
    or (k.aggregation = 'ratio' and exists (select 1 from v x where x.key = k.numerator_key) and exists (select 1 from v x where x.key = k.denominator_key)))
  order by array_position(array['business', 'acquisition', 'financial', 'engagement', 'operational', 'retention', 'agency'], k.category), k.name
$$;

-- Results linked to a person, visit or order: each counted once, through its primary credit. What agencies only report
-- as a number stays in the KPIs and is shown apart.
create function marketing.outcomes(s marketing.scope, f jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; v_spend numeric; v_ads numeric; v_ad_rev numeric; v_ids uuid[];
begin
  with x as (select a.*, a.classification in ('directly_confirmed', 'internally_verified') as ok from marketing.attributions a
     where a.archived_at is null and a.is_primary and a.campaign_id in (select c.id from marketing.campaigns_in(s, f - array['agency_id', 'channel_id', 'workstream_id', 'branch_id', 'owner_id', 'city']) c)
       and (not marketing.activity_dims(f) or a.activity_id in (select y.id from marketing.activities_in(s, f - 'state' - 'from' - 'to') y)))
  select count(*) filter (where ok and outcome = 'lead') as leads, count(*) filter (where ok and outcome = 'qualified_lead') as qualified, count(*) filter (where ok and outcome = 'appointment') as appointments, count(*) filter (where ok and outcome = 'store_visit') as visits,
    count(*) filter (where ok and outcome = 'new_customer') as new_customers, count(*) filter (where ok and outcome in ('purchase', 'repeat_purchase')) as orders, count(distinct coalesce(client_id::text, upper(subject_key))) filter (where ok and outcome in ('purchase', 'repeat_purchase')) as buyers,
    count(*) filter (where ok and outcome = 'b2b_dealer') as dealers, sum(amount) filter (where ok and outcome in ('purchase', 'repeat_purchase')) as revenue,
    count(*) filter (where not ok) as unverified, sum(amount) filter (where classification = 'agency_reported' and outcome in ('purchase', 'repeat_purchase')) as revenue_reported, sum(amount) filter (where classification = 'estimated' and outcome in ('purchase', 'repeat_purchase')) as revenue_estimated, count(*) as total into r from x;
  if s.sees_money then
    select sum(incurred), sum(incurred) filter (where kind = 'ad_spend') into v_spend, v_ads from marketing.expenses_in(s, f || '{"expense_scope":"campaign"}') where status = 'approved';
    select sum(a.amount) into v_ad_rev from marketing.attributions a where a.archived_at is null and a.is_primary and a.outcome in ('purchase', 'repeat_purchase') and a.classification in ('directly_confirmed', 'internally_verified')
      and a.activity_id in (select e.activity_id from marketing.expenses_in(s, f || '{"expense_scope":"campaign"}') e where e.kind = 'ad_spend' and e.status = 'approved');
  end if;
  return jsonb_build_object('recorded', r.total, 'unverified', r.unverified, 'leads', r.leads, 'qualified_leads', r.qualified, 'appointments', r.appointments, 'store_visits', r.visits, 'new_customers', r.new_customers, 'buyers', r.buyers, 'orders', r.orders, 'dealers', r.dealers,
    'revenue', case when s.sees_money then r.revenue end, 'revenue_reported', case when s.sees_money then r.revenue_reported end, 'revenue_estimated', case when s.sees_money then r.revenue_estimated end,
    'cost_per_lead', marketing.div(v_spend, r.leads), 'cost_per_qualified_lead', marketing.div(v_spend, r.qualified), 'cac', marketing.div(v_spend, r.new_customers), 'roas', marketing.div(v_ad_rev, v_ads), 'ad_spend', v_ads, 'ad_revenue', v_ad_rev);
end $$;

-- One row per campaign, agency, channel, workstream, store, city, brand, person or period.
create function marketing.summary_by(s marketing.scope, f jsonb, p_dim text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_key text; v_money text; v_label text; v_out jsonb;
begin
  v_key := case p_dim when 'campaign' then 'a.campaign_id::text' when 'agency' then 'a.agency_id::text' when 'channel' then 'a.channel_id::text' when 'workstream' then 'a.workstream_id::text' when 'branch' then 'a.branch_id::text' when 'brand' then 'a.brand_id::text' when 'owner' then 'a.owner_id::text'
    when 'city' then 'coalesce((select b.city from public.branches b where b.id = a.branch_id), a.city)' when 'month' then 'to_char(a.period_end, ''YYYY-MM'')'
    when 'quarter' then 'marketing.fy_of(a.period_end) || ''-Q'' || (((extract(month from a.period_end)::integer + 8) % 12) / 3 + 1)' when 'year' then 'marketing.fy_of(a.period_end)::text' end;
  if v_key is null then raise exception 'Unknown summary' using errcode = '22023'; end if;
  v_money := case p_dim when 'month' then 'to_char(e.expense_month, ''YYYY-MM'')' when 'quarter' then 'marketing.fy_of(e.expense_month) || ''-Q'' || (((extract(month from e.expense_month)::integer + 8) % 12) / 3 + 1)' when 'year' then 'marketing.fy_of(e.expense_month)::text'
    when 'city' then '(select b.city from public.branches b where b.id = e.branch_id)' when 'owner' then '(select x.owner_id::text from marketing.activities x where x.id = e.activity_id)' else 'e.' || p_dim || '_id::text' end;
  v_label := case p_dim when 'campaign' then '(select c.name from marketing.campaigns c where c.id::text = g.key)' when 'agency' then '(select c.name from marketing.agencies c where c.id::text = g.key)' when 'workstream' then '(select c.name from marketing.workstreams c where c.id::text = g.key)'
    when 'channel' then '(select c.name from marketing.lookups c where c.id::text = g.key)' when 'brand' then 'coalesce((select c.name from marketing.lookups c where c.id::text = g.key), ''Shared'')' when 'branch' then '(select c.name from public.branches c where c.id::text = g.key)'
    when 'owner' then '(select c.employee_name from public.user_profiles c where c.id::text = g.key)' when 'year' then 'g.key || ''-'' || right((g.key::integer + 1)::text, 2)' else 'g.key' end;
  execute format($q$
    with a as materialized (select a.*, %1$s as k, (select sum(d.approved_qty) from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null) as qty, (select sum(d.accepted_qty) from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null) as ok_qty from marketing.activities_in($1, $2 - 'state') a where a.is_leaf),
    n as (select k as key, count(*) filter (where execution_status <> 'cancelled') as planned, count(*) filter (where is_eligible) as approved, count(*) filter (where is_eligible and execution_status = 'completed') as completed, count(*) filter (where is_eligible and execution_status = 'in_progress') as in_progress,
      count(*) filter (where is_eligible and execution_status in ('not_started', 'pending')) as pending, count(*) filter (where is_eligible and execution_status in ('awaiting_agency', 'awaiting_approval', 'submitted')) as waiting, count(*) filter (where is_eligible and execution_status = 'blocked') as blocked,
      count(*) filter (where is_overdue) as overdue, count(*) filter (where is_eligible and is_on_time) as on_time, sum(qty) filter (where is_eligible) as approved_qty, sum(ok_qty) filter (where is_eligible) as accepted_qty, sum(approved_budget) filter (where is_eligible) as budget from a group by 1),
    e as (select %2$s as key, sum(e.committed) as committed, sum(e.incurred) as incurred, sum(e.invoiced) as invoiced, sum(e.paid) as paid from marketing.expenses_in($1, $2) e where e.status = 'approved' group by 1),
    g as (select coalesce(n.key, e.key) as key, n.planned, n.approved, n.completed, n.in_progress, n.pending, n.waiting, n.blocked, n.overdue, n.on_time, n.approved_qty, n.accepted_qty, n.budget, e.committed, e.incurred, e.invoiced, e.paid from n full join e on coalesce(e.key, '') = coalesce(n.key, '')),
    h as (select g.*, %4$s as approved_budget, coalesce(%3$s, 'Not set') as label from g)
    select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'label', h.label, 'planned', coalesce(planned, 0), 'approved', coalesce(approved, 0), 'completed', coalesce(completed, 0), 'in_progress', coalesce(in_progress, 0), 'pending', coalesce(pending, 0), 'waiting', coalesce(waiting, 0), 'blocked', coalesce(blocked, 0), 'overdue', coalesce(overdue, 0),
      'completion_pct', marketing.pct(completed, approved), 'on_time_pct', marketing.pct(on_time, completed), 'approved_qty', approved_qty, 'accepted_qty', accepted_qty, 'pending_qty', approved_qty - accepted_qty, 'fulfilment_pct', marketing.pct(accepted_qty, approved_qty))
      || case when ($1).sees_money then jsonb_build_object('approved_budget', approved_budget, 'committed', round(coalesce(committed, 0), 2), 'actual', round(coalesce(incurred, 0), 2), 'variance', round(approved_budget - coalesce(incurred, 0), 2), 'utilisation', marketing.pct(coalesce(incurred, 0), approved_budget),
        'invoiced', round(coalesce(invoiced, 0), 2), 'paid', round(coalesce(paid, 0), 2), 'outstanding', round(coalesce(invoiced, 0) - coalesce(paid, 0), 2)) else '{}' end order by (h.key is null), %5$s), '[]') from h $q$,
    v_key, v_money, v_label, case when p_dim = 'campaign' then '(select c.approved_budget from marketing.campaigns c where c.id::text = g.key)' else 'g.budget' end, case when p_dim in ('month', 'quarter', 'year') then 'h.key' else 'h.label' end) into v_out using s, f;
  return v_out;
end $$;

-- 4. An agency's month ---------------------------------------------------------------------------------------------------------
create function marketing.scorecard(p_agency uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; g marketing.agencies; r record; v jsonb; w jsonb; t record; v_sum numeric := 0; v_weight numeric := 0; sc marketing.scorecards; v_kpi numeric; v_budget numeric; v_spent numeric; v_prop record; v_act record; v_assessment text;
begin
  select * into g from marketing.agencies where id = p_agency;
  select * into sc from marketing.scorecards where agency_id = p_agency and month = v_from;
  w := case when sc.status = 'approved' then sc.weights else coalesce((select scorecard_weights from marketing.settings where tenant_id = g.tenant_id), '{"delivery":25,"timeliness":20,"quality":20,"performance":20,"responsiveness":10,"commercial_value":5}') end;
  -- The work that was due this month.
  select count(*) as due, count(*) filter (where a.execution_status = 'completed') as completed, count(*) filter (where a.is_on_time) as on_time, count(*) filter (where a.report_status in ('submitted', 'resubmitted', 'under_verification', 'approved', 'finalised')) as reported,
      sum((select sum(d.approved_qty) from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null)) as qty, sum((select sum(least(d.accepted_qty, d.approved_qty)) from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null)) as ok_qty, array_agg(a.id) as ids, sum(a.approved_budget) as budget
    into r from marketing.v_activities a where a.agency_id = p_agency and a.is_eligible and not a.is_template and a.planned_end between v_from and v_to;
  select avg(least(100, case when k.direction = 'lower' then case when k.actual = 0 then 100 else k.target * 100 / k.actual end else k.actual * 100 / k.target end)) into v_kpi from marketing.kpi_totals(g.tenant_id, coalesce(r.ids, '{}')) k where k.target > 0 and k.actual is not null;
  select sum(e.incurred) into v_spent from marketing.v_expense_shares e where e.activity_id = any (coalesce(r.ids, '{}')) and e.status = 'approved';
  select count(*) as asked, count(*) filter (where x.proposal_received_on <= x.proposal_due_on) as met into v_prop from marketing.agency_assignments x where x.agency_id = p_agency and x.archived_at is null and x.proposal_due_on between v_from and v_to;
  select count(*) as due, count(*) filter (where x.status = 'done' and x.completed_on <= x.due_on) as met into v_act from marketing.corrective_actions x where x.agency_id = p_agency and x.archived_at is null and x.status <> 'dropped' and x.due_on between v_from and v_to;
  v := jsonb_build_object('scope', marketing.pct(r.completed, r.due), 'delivery', marketing.pct(r.ok_qty, r.qty), 'timeliness', marketing.pct(r.on_time, r.due), 'reporting', marketing.pct(r.reported, r.due), 'performance', round(v_kpi, 1),
    'budget', case when r.budget > 0 and v_spent is not null then round(least(100, r.budget * 100 / greatest(v_spent, 0.01)), 1) end, 'proposals', marketing.pct(v_prop.met, v_prop.asked), 'corrective', marketing.pct(v_act.met, v_act.due));
  if sc.status = 'approved' then v := sc.calculated; end if;
  -- An area without data takes no part; it never counts as zero.
  for t in select x.key, x.value::numeric as weight, coalesce((sc.ratings -> x.key ->> 'score')::numeric * 20, (v ->> x.key)::numeric) as score from jsonb_each_text(w) x loop
    if t.score is not null then v_sum := v_sum + t.score * t.weight; v_weight := v_weight + t.weight; end if;
  end loop;
  return jsonb_build_object('agency_id', p_agency, 'month', v_from, 'calculated', v, 'weights', w, 'ratings', coalesce(sc.ratings, '{}'), 'total', case when sc.status = 'approved' then sc.total when v_weight > 0 then round(v_sum / v_weight, 1) end, 'weight_used', v_weight,
    'activities_due', r.due, 'activities_completed', r.completed, 'status', coalesce(sc.status, 'draft'), 'assessment', sc.assessment, 'remarks', sc.remarks, 'version', sc.version, 'approved_by', sc.approved_by, 'approved_at', sc.approved_at);
end $$;

create function public.marketing_scorecard_save(p_agency uuid, p_month date, p_ratings jsonb, p_assessment text, p_remarks text, p_approve boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v_month date := date_trunc('month', p_month)::date; r record; v jsonb; sc marketing.scorecards;
begin
  perform marketing.need(case when p_approve then 'approve' else 'manage' end);
  if not exists (select 1 from marketing.agencies where id = p_agency and tenant_id = s.tenant_id) then raise exception 'Agency not found' using errcode = 'P0002'; end if;
  if v_month > marketing.today() then raise exception 'This month has not started' using errcode = '22023'; end if;
  for r in select * from jsonb_each(coalesce(p_ratings, '{}')) loop
    if r.key not in ('quality', 'responsiveness', 'commercial_value', 'creative_initiative') or coalesce((r.value ->> 'score')::numeric, 0) not between 1 and 5 then raise exception 'Rate from 1 to 5' using errcode = '22023'; end if;
    if nullif(btrim(r.value ->> 'remark'), '') is null then raise exception 'Write the reason for every rating' using errcode = '22023'; end if;
  end loop;
  insert into marketing.scorecards (tenant_id, agency_id, month) values (s.tenant_id, p_agency, v_month) on conflict (agency_id, month) do nothing;
  select * into sc from marketing.scorecards where agency_id = p_agency and month = v_month for update;
  if sc.status = 'approved' then raise exception 'This scorecard is approved' using errcode = '42501'; end if;
  update marketing.scorecards set ratings = coalesce(p_ratings, '{}'), assessment = p_assessment, remarks = nullif(btrim(p_remarks), '') where id = sc.id;
  if p_approve then
    if p_assessment is null then raise exception 'Choose the assessment' using errcode = '22023'; end if;
    v := marketing.scorecard(p_agency, v_month);
    update marketing.scorecards set status = 'approved', calculated = v -> 'calculated', weights = v -> 'weights', total = (v ->> 'total')::numeric, approved_by = s.profile_id, approved_at = now() where id = sc.id;
  end if;
  perform marketing.audit('marketing_scorecard_' || case when p_approve then 'approved' else 'saved' end, sc.id, jsonb_build_object('ratings', sc.ratings, 'assessment', sc.assessment), jsonb_build_object('ratings', p_ratings, 'assessment', p_assessment));
  return marketing.scorecard(p_agency, v_month);
end $$;

-- 5. The final report ------------------------------------------------------------------------------------------------------------
create function marketing.activity_line(a marketing.v_activities, p_money boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', (a).id, 'ref', (a).ref, 'name', (a).name, 'parent_id', (a).parent_id, 'main', (select m.name from marketing.activities m where m.id = (a).path[1]), 'main_id', (a).path[1], 'campaign_id', (a).campaign_id, 'campaign', (a).campaign_name, 'campaign_status', (a).campaign_status,
    'brand_id', (a).brand_id, 'channel_id', (a).channel_id, 'workstream_id', (a).workstream_id, 'activity_type_id', (a).activity_type_id, 'branch_id', (a).branch_id, 'city', (a).city, 'agency_id', (a).agency_id, 'owner_id', (a).owner_id, 'accountable_id', (a).accountable_id,
    'planned_start', (a).planned_start, 'planned_end', (a).planned_end, 'approved_end', (a).approved_end, 'actual_start', (a).actual_start, 'actual_end', (a).actual_end, 'priority', (a).priority, 'scope_status', (a).scope_status, 'approval_status', (a).approval_status, 'execution_status', (a).execution_status,
    'report_status', (a).report_status, 'performance_state', (a).performance_state, 'is_leaf', (a).is_leaf, 'is_eligible', (a).is_eligible, 'is_overdue', (a).is_overdue, 'is_due_today', (a).is_due_today, 'is_on_time', (a).is_on_time, 'next_action', (a).next_action, 'blocker', (a).blocker, 'sort_order', (a).sort_order, 'version', (a).version, 'frequency', (a).frequency,
    'approved_qty', q.approved, 'delivered_qty', q.delivered, 'accepted_qty', q.accepted, 'evidence', (select count(*) from marketing.evidence e where e.activity_id = (a).id and e.archived_at is null and e.audience = 'work'))
    || case when p_money then jsonb_build_object('budget', coalesce((a).approved_budget, (a).budget), 'actual', (select round(coalesce(sum(e.incurred), 0), 2) from marketing.v_expense_shares e where e.status = 'approved' and e.activity_id in (select y.id from marketing.activities y where y.path @> array[(a).id])),
        'settlement', (select case when coalesce(sum(e.incurred), 0) = 0 and coalesce(sum(e.invoiced), 0) = 0 then 'no_expense' when coalesce(sum(e.invoiced), 0) = 0 then 'not_invoiced' when sum(e.paid) >= sum(e.invoiced) then 'settled' when coalesce(sum(e.paid), 0) > 0 then 'part_paid' else 'unpaid' end from marketing.v_expense_shares e where e.status = 'approved' and e.activity_id = (a).id)) else '{}' end
    || case when (a).child_count = 0 then '{}' else (select jsonb_build_object('children', count(*) filter (where y.is_leaf and y.execution_status <> 'cancelled'), 'children_approved', count(*) filter (where y.is_eligible), 'children_completed', count(*) filter (where y.is_eligible and y.execution_status = 'completed'), 'children_overdue', count(*) filter (where y.is_overdue)) from marketing.v_activities y where y.path @> array[(a).id]) end
  from (select sum(d.approved_qty) as approved, sum(d.delivered_qty) as delivered, sum(d.accepted_qty) as accepted from marketing.deliverables d where d.activity_id = (a).id and d.archived_at is null) q
$$;

-- Built only from recorded figures. The scope is the whole campaign, so a closed campaign's report does not depend on who closed it.
create function marketing.final_report(p_campaign uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c marketing.campaigns; s marketing.scope; f jsonb := jsonb_build_object('campaign_id', p_campaign); v_leaves uuid[];
begin
  select * into c from marketing.campaigns where id = p_campaign;
  s.tenant_id := c.tenant_id; s.sees_all := true; s.sees_money := true; s.own_branch_ids := '{}'; s.own_campaign_ids := array[c.id];
  select coalesce(array_agg(id), '{}') into v_leaves from marketing.v_activities where campaign_id = c.id and is_eligible;
  return jsonb_build_object('generated_at', now(), 'campaign', to_jsonb(c) || jsonb_build_object('brand', (select name from marketing.lookups where id = c.brand_id), 'category', (select name from marketing.lookups where id = c.category_id), 'owner', (select employee_name from public.user_profiles where id = c.owner_id),
      'accountable', (select employee_name from public.user_profiles where id = c.accountable_id), 'branches', (select jsonb_agg(b.name order by b.name) from public.branches b where b.id = any (c.branch_ids))),
    'counts', marketing.activity_counts(s, f), 'money', marketing.money(s, f), 'outcomes', marketing.outcomes(s, f), 'kpis', (select coalesce(jsonb_agg(to_jsonb(k)), '[]') from marketing.kpi_totals(c.tenant_id, v_leaves, c.id) k),
    'by_channel', marketing.summary_by(s, f, 'channel'), 'by_workstream', marketing.summary_by(s, f, 'workstream'), 'by_agency', marketing.summary_by(s, f, 'agency'), 'by_branch', marketing.summary_by(s, f, 'branch'),
    'plan_changes', (select coalesce(jsonb_agg(jsonb_build_object('ref', p.ref, 'category', p.category, 'payload', p.payload, 'reason', p.reason, 'decided_at', p.decided_at, 'title', p.title) order by p.decided_at), '[]') from marketing.approvals p where p.campaign_id = c.id and p.status = 'approved' and p.category in ('campaign_plan', 'campaign_budget', 'additional_scope', 'additional_expense') and (p.payload ? 'patch' or p.category like 'additional%')),
    'activities', (select coalesce(jsonb_agg(marketing.activity_line(a, true) || jsonb_build_object('channel', (select name from marketing.lookups where id = a.channel_id), 'workstream', (select name from marketing.workstreams where id = a.workstream_id), 'agency', (select name from marketing.agencies where id = a.agency_id), 'owner', (select employee_name from public.user_profiles where id = a.owner_id), 'branch', (select name from public.branches where id = a.branch_id),
        'report', (select jsonb_build_object('id', r.id, 'ref', r.ref, 'status', r.status, 'summary', r.execution_summary, 'delay_reason', r.delay_reason, 'challenges', r.challenges, 'worked_well', r.worked_well, 'improvements', r.improvements, 'not_completed', r.not_completed, 'corrective_actions', r.corrective_actions) from marketing.reports r where r.activity_id = a.id and r.kind = 'completion' and r.archived_at is null)) order by a.path), '[]') from marketing.v_activities a where a.campaign_id = c.id and a.is_leaf),
    'deliverables', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', a.id, 'activity', a.name, 'name', d.name, 'unit', d.unit, 'original', d.original_qty, 'approved', d.approved_qty, 'delivered', d.delivered_qty, 'accepted', d.accepted_qty, 'rejected', d.rejected_qty, 'pending', greatest(d.approved_qty - d.accepted_qty, 0)) order by a.path, d.sort_order), '[]') from marketing.deliverables d join marketing.v_activities a on a.id = d.activity_id where a.campaign_id = c.id and a.is_eligible and d.archived_at is null),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('vendor', coalesce(g.name, i.vendor_name), 'invoice_no', i.invoice_no, 'invoice_date', i.invoice_date, 'total', case when i.credit_note_for is null then i.total else -i.total end, 'credit_note', i.credit_note_for is not null, 'balance', case when i.credit_note_for is null then marketing.invoice_balance(i.id) end) order by i.invoice_date), '[]') from marketing.invoices i join marketing.expenses e on e.id = i.expense_id left join marketing.agencies g on g.id = i.agency_id where e.campaign_id = c.id and i.archived_at is null and e.archived_at is null),
    'evidence', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'activity_id', e.activity_id, 'title', coalesce(e.title, e.file_name, e.url), 'kind', e.kind, 'url', e.url, 'mime_type', e.mime_type, 'status', e.status) order by e.created_at), '[]') from marketing.evidence e where e.campaign_id = c.id and e.archived_at is null and e.audience = 'work' and e.status = 'accepted'),
    'assessments', (select coalesce(jsonb_agg(jsonb_build_object('agency', g.name, 'month', x.month, 'total', x.total, 'assessment', x.assessment, 'remarks', x.remarks) order by g.name, x.month), '[]') from marketing.scorecards x join marketing.agencies g on g.id = x.agency_id where x.status = 'approved' and x.agency_id in (select a.agency_id from marketing.v_activities a where a.campaign_id = c.id)
        and x.month between date_trunc('month', coalesce(c.actual_start, c.proposed_start)) and coalesce(c.actual_end, c.proposed_end)),
    'roi', case when c.contribution_profit is not null and (marketing.money(s, f) ->> 'actual')::numeric > 0 then round((c.contribution_profit - (marketing.money(s, f) ->> 'actual')::numeric) * 100 / (marketing.money(s, f) ->> 'actual')::numeric, 1) end,
    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('category', p.category, 'title', p.title, 'status', p.status, 'by', (select employee_name from public.user_profiles where id = p.decided_by), 'at', p.decided_at, 'remarks', p.remarks) order by p.decided_at), '[]') from marketing.approvals p where p.campaign_id = c.id and p.entity = 'campaign' and p.status <> 'pending'));
end $$;

create function marketing.close_campaign(p_campaign uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_report jsonb;
begin
  update marketing.campaigns set settlement_open = exists (select 1 from marketing.v_expense_shares e where e.campaign_id = p_campaign and e.status = 'approved' and (e.invoiced > e.paid or e.incurred > e.invoiced)) where id = p_campaign;
  v_report := marketing.final_report(p_campaign);
  insert into marketing.final_reports (tenant_id, campaign_id, version_no, snapshot, exceptions, approved_by)
  select c.tenant_id, c.id, coalesce((select max(version_no) from marketing.final_reports where campaign_id = c.id), 0) + 1, v_report, c.completion_exceptions, (select id from public.current_profile()) from marketing.campaigns c where c.id = p_campaign;
end $$;

-- 6. Reading ----------------------------------------------------------------------------------------------------------------------
create function public.marketing_bootstrap() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return jsonb_build_object('me', s.profile_id, 'today', marketing.today(), 'sees_all', s.sees_all, 'sees_money', s.sees_money,
    'can', (select jsonb_object_agg(x, marketing.can(x)) from unnest(array['manage', 'approve', 'verify', 'finance', 'meetings', 'export', 'settings']) x),
    'settings', (select to_jsonb(x) from marketing.settings x where x.tenant_id = s.tenant_id),
    'lookups', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name, 'code', code, 'active', is_active and archived_at is null) order by sort_order, name), '[]') from marketing.lookups where tenant_id = s.tenant_id),
    'workstreams', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', code, 'channel_id', channel_id, 'active', is_active and archived_at is null) order by sort_order, name), '[]') from marketing.workstreams where tenant_id = s.tenant_id),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'workstream_id', workstream_id, 'channel_id', channel_id, 'active', is_active and archived_at is null) order by sort_order, name), '[]') from marketing.activity_types where tenant_id = s.tenant_id),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'status', status, 'active', archived_at is null and status <> 'ended') order by name), '[]') from marketing.agencies where tenant_id = s.tenant_id),
    'kpis', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'name', name, 'unit', unit, 'aggregation', aggregation, 'active', is_active and archived_at is null) order by name), '[]') from marketing.kpis where tenant_id = s.tenant_id),
    'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'city', b.city, 'active', coalesce(b.is_active, true)) order by b.name), '[]') from public.branches b where b.tenant_id = s.tenant_id and (s.branch_ids is null or b.id = any (s.branch_ids))),
    -- "ok" is someone who can be given Marketing work. Others are named only where they already appear.
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.employee_name, 'active', public.org_profile_is_active(p.id) and public.permission_effective_for(p.id, 'marketing.view')) order by p.employee_name), '[]') from public.user_profiles p where p.tenant_id = s.tenant_id and p.removed_at is null),
    'campaigns', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'ref', c.ref, 'status', c.status, 'active', c.status not in ('closed', 'cancelled')) order by c.created_at desc), '[]') from (select * from marketing.campaigns c where c.tenant_id = s.tenant_id and c.archived_at is null and not c.is_template and marketing.sees_campaign_outline(s, c.id) order by c.created_at desc limit 500) c),
    'waiting', jsonb_build_object('approvals', (select count(*) from marketing.approvals p where p.tenant_id = s.tenant_id and p.status = 'pending' and p.requested_by <> s.profile_id and (p.assigned_to = s.profile_id or (p.assigned_to is null and marketing.can('approve') and (p.campaign_id is null or marketing.sees_campaign(s, p.campaign_id)))))));
end $$;

-- Every figure here reads the whole period. The filters hide how many rows that is, so the planner is told to join in bulk.
create function public.marketing_dashboard(p_filters jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = '' set enable_nestloop = off as $$
declare s marketing.scope := marketing.scope(); f jsonb := coalesce(p_filters, '{}') - 'state'; v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids from marketing.activities_in(s, f) where is_eligible;
  return jsonb_build_object(
    'campaigns', (select jsonb_build_object('total', count(*), 'planning', count(*) filter (where status in ('draft', 'planning', 'awaiting_approval')), 'approved', count(*) filter (where status in ('approved', 'scheduled')), 'active', count(*) filter (where status in ('live', 'on_hold')),
        'upcoming', count(*) filter (where status in ('approved', 'scheduled') and proposed_start > marketing.today()), 'completed', count(*) filter (where status in ('execution_completed', 'awaiting_performance', 'awaiting_final_review')), 'closed', count(*) filter (where status = 'closed'), 'cancelled', count(*) filter (where status = 'cancelled')) from marketing.campaigns_in(s, f)),
    'activities', marketing.activity_counts(s, f), 'money', marketing.money(s, f), 'outcomes', marketing.outcomes(s, f),
    'kpis', (select coalesce(jsonb_agg(to_jsonb(k)), '[]') from marketing.kpi_totals(s.tenant_id, v_ids, (f ->> 'campaign_id')::uuid) k),
    'agencies', case when s.sees_all then (select jsonb_build_object('active', (select count(*) from marketing.agencies g where g.tenant_id = s.tenant_id and g.archived_at is null and g.status = 'active'),
        'plans_pending', (select count(*) from marketing.pending_plans(s, f)), 'proposals_approved', (select count(*) from marketing.proposals p where p.tenant_id = s.tenant_id and p.status = 'approved' and p.archived_at is null and p.campaign_id in (select c.id from marketing.campaigns_in(s, f) c) and (f ->> 'agency_id' is null or p.agency_id = (f ->> 'agency_id')::uuid)),
        'deliverables_pending', coalesce(sum(greatest(d.approved_qty - d.accepted_qty, 0)), 0), 'deliverables_completed', coalesce(sum(d.accepted_qty), 0), 'deliverables_delayed', coalesce(sum(greatest(d.approved_qty - d.accepted_qty, 0)) filter (where a.is_overdue), 0))
        from marketing.activities_in(s, f) a join marketing.deliverables d on d.activity_id = a.id and d.archived_at is null where a.is_eligible and a.agency_id is not null) end,
    'by_channel', marketing.summary_by(s, f, 'channel'), 'by_workstream', marketing.summary_by(s, f, 'workstream'),
    'attention', (select coalesce(jsonb_agg(marketing.activity_line(a, false) order by a.planned_end), '[]') from (select * from marketing.activities_in(s, f) x where x.is_overdue or x.execution_status = 'blocked' order by x.planned_end limit 8) a));
end $$;

create function marketing.pending_plans(s marketing.scope, f jsonb) returns table (id uuid, agency_id uuid, campaign_id uuid, activity_id uuid, requested_on date, due_on date, days_pending integer, overdue boolean, owner_id uuid, scope_status text) language sql stable as $$
  select g.id, g.agency_id, g.campaign_id, g.activity_id, g.proposal_requested_on, g.proposal_due_on, marketing.today() - coalesce(g.proposal_requested_on, g.created_at::date), coalesce(g.proposal_due_on < marketing.today(), false), coalesce(g.internal_owner_id, a.owner_id), a.scope_status
    from marketing.agency_assignments g join marketing.activities_in(s, f - 'state' - 'agency_id') a on a.id = g.activity_id
   where g.archived_at is null and a.execution_status <> 'cancelled' and a.campaign_status not in ('closed', 'cancelled') and (f ->> 'agency_id' is null or g.agency_id = (f ->> 'agency_id')::uuid)
     and not exists (select 1 from marketing.proposals p where p.activity_id = g.activity_id and p.agency_id = g.agency_id and p.archived_at is null and p.status in ('under_review', 'pending_approval', 'approved', 'draft'))
$$;

create function public.marketing_campaigns(p_filters jsonb default '{}', p_limit integer default 25, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); f jsonb := coalesce(p_filters, '{}'); v_total integer; v_rows jsonb;
begin
  if p_limit not between 1 and 200 or p_offset < 0 then raise exception 'Invalid page' using errcode = '22023'; end if;
  select count(*) into v_total from marketing.campaigns_in(s, f);
  select coalesce(jsonb_agg(x.r order by x.o), '[]') into v_rows from (select row_number() over () as o, jsonb_build_object('id', c.id, 'ref', c.ref, 'name', c.name, 'kind', c.kind, 'is_template', c.is_template, 'brand_id', c.brand_id, 'category_id', c.category_id, 'status', c.status, 'proposed_start', c.proposed_start, 'proposed_end', c.proposed_end, 'actual_start', c.actual_start, 'actual_end', c.actual_end, 'owner_id', c.owner_id, 'version', c.version, 'settlement_open', c.settlement_open)
      || (select jsonb_build_object('planned', count(*) filter (where a.is_leaf and a.execution_status <> 'cancelled'), 'approved', count(*) filter (where a.is_eligible), 'completed', count(*) filter (where a.is_eligible and a.execution_status = 'completed'), 'overdue', count(*) filter (where a.is_overdue)) from marketing.v_activities a where a.campaign_id = c.id)
      || case when s.sees_money then jsonb_build_object('approved_budget', c.approved_budget, 'proposed_budget', c.proposed_budget, 'actual', (select round(coalesce(sum(e.incurred), 0), 2) from marketing.v_expense_shares e where e.campaign_id = c.id and e.status = 'approved')) else '{}' end as r
    from (select * from marketing.campaigns_in(s, f) z order by coalesce(z.proposed_start, make_date(z.financial_year, 4, 1)) desc, z.name limit p_limit offset p_offset) c) x;
  return jsonb_build_object('rows', v_rows, 'total', v_total);
end $$;

create function public.marketing_campaign(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v_full boolean; f jsonb := jsonb_build_object('campaign_id', p_id); v_row jsonb;
begin
  select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id;
  if c.id is null or not marketing.sees_campaign_outline(s, c.id) then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  v_full := marketing.sees_campaign(s, c.id);
  v_row := to_jsonb(c) - case when s.sees_money then array['tenant_id'] else array['tenant_id', 'proposed_budget', 'approved_budget', 'original_budget', 'contribution_profit', 'contribution_note', 'expected_sales'] end;
  -- People with only some work in a campaign see its outline and their own activities.
  if not v_full then v_row := jsonb_build_object('id', c.id, 'ref', c.ref, 'name', c.name, 'status', c.status, 'kind', c.kind, 'brand_id', c.brand_id, 'category_id', c.category_id, 'financial_year', c.financial_year, 'proposed_start', c.proposed_start, 'proposed_end', c.proposed_end, 'actual_start', c.actual_start, 'actual_end', c.actual_end, 'owner_id', c.owner_id, 'version', c.version, 'branch_ids', c.branch_ids, 'objective', c.objective); end if;
  return jsonb_build_object('campaign', v_row, 'full', v_full, 'may_plan', marketing.may_plan(s, c.id), 'open', marketing.campaign_open_work(c.id), 'counts', marketing.activity_counts(s, f), 'money', case when v_full then marketing.money(s, f) end, 'outcomes', case when v_full then marketing.outcomes(s, f) end,
    'activities', (select coalesce(jsonb_agg(marketing.activity_line(a, s.sees_money) order by a.sort_order, a.created_at), '[]') from marketing.activities_in(s, f) a),
    'kpis', case when v_full then (select coalesce(jsonb_agg(to_jsonb(k)), '[]') from marketing.kpi_totals(c.tenant_id, array(select a.id from marketing.activities_in(s, f) a where a.is_eligible), c.id) k) end,
    'targets', case when v_full then (select coalesce(jsonb_agg(to_jsonb(t) - 'tenant_id' order by t.created_at), '[]') from marketing.kpi_targets t where t.campaign_id = c.id and t.archived_at is null) end,
    'assignments', (select coalesce(jsonb_agg(to_jsonb(g) - 'tenant_id' order by g.created_at), '[]') from marketing.agency_assignments g where g.campaign_id = c.id and g.archived_at is null and marketing.sees_activity(s, g.activity_id)),
    'final_reports', case when v_full and s.sees_money then (select coalesce(jsonb_agg(jsonb_build_object('version_no', r.version_no, 'created_at', r.created_at, 'exceptions', r.exceptions) order by r.version_no desc), '[]') from marketing.final_reports r where r.campaign_id = c.id) end,
    -- All walk-ins of the stores in the campaign's days, beside the same number of days before. Not credited to the campaign.
    'walkins', case when v_full and public.has_permission('crm.view') and coalesce(c.actual_start, c.proposed_start) is not null then (
      with d as (select coalesce(c.actual_start, c.proposed_start) as a, least(coalesce(c.actual_end, c.proposed_end), marketing.today()) as b)
      select jsonb_build_object('from', d.a, 'to', d.b, 'during', count(*) filter (where x.day between d.a and d.b), 'before', count(*) filter (where x.day between d.a - (d.b - d.a + 1) and d.a - 1)) from d left join lateral (select (i.occurred_at at time zone 'Asia/Kolkata')::date as day from customer.interactions_all i
        where i.tenant_id = c.tenant_id and i.book = 'main' and i.channel = 'walk_in' and i.archived_at is null and i.branch_id is not null and (cardinality(c.branch_ids) = 0 or i.branch_id = any (c.branch_ids)) and (s.branch_ids is null or i.branch_id = any (s.branch_ids))
          and i.occurred_at >= (d.a - (d.b - d.a + 1))::timestamp at time zone 'Asia/Kolkata' and i.occurred_at < (d.b + 1)::timestamp at time zone 'Asia/Kolkata') x on true where d.b >= d.a group by d.a, d.b) end);
end $$;

create function public.marketing_activities(p_filters jsonb default '{}', p_sort text default 'planned_end', p_desc boolean default false, p_limit integer default 25, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); f jsonb := coalesce(p_filters, '{}'); v_total integer; v_rows jsonb;
begin
  if p_limit not between 1 and 200 or p_offset < 0 or p_sort not in ('planned_end', 'planned_start', 'name', 'ref', 'campaign_name', 'execution_status', 'priority', 'created_at', 'approved_budget') then raise exception 'Invalid page' using errcode = '22023'; end if;
  select count(*) into v_total from marketing.activities_in(s, f);
  execute format('select coalesce(jsonb_agg(marketing.activity_line(a, $5) order by a.%1$I %2$s nulls last, a.id), ''[]'') from (select * from marketing.activities_in($1, $2) z order by z.%1$I %2$s nulls last, z.id limit $3 offset $4) a', p_sort, case when p_desc then 'desc' else 'asc' end) into v_rows using s, f, p_limit, p_offset, s.sees_money;
  return jsonb_build_object('rows', v_rows, 'total', v_total);
end $$;

create function marketing.evidence_rows(p_activity uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(e) - array['tenant_id', 'storage_path'] order by e.created_at desc), '[]') from marketing.evidence e where e.activity_id = p_activity and e.archived_at is null and e.audience = 'work'
$$;

create function public.marketing_activity(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); a marketing.v_activities; b marketing.activities;
begin
  select * into b from marketing.activities where id = p_id and tenant_id = s.tenant_id;
  if b.id is null or not marketing.sees_activity(s, p_id) then raise exception 'Activity not found' using errcode = 'P0002'; end if;
  select * into a from marketing.v_activities where id = p_id;
  if a.id is null then raise exception 'This activity is archived' using errcode = 'P0002'; end if;
  return jsonb_build_object('activity', (to_jsonb(a) - array['tenant_id', 'approved_budget', 'original_budget', 'budget']) || marketing.activity_line(a, s.sees_money) || case when s.sees_money then jsonb_build_object('proposed_budget', a.budget, 'approved_budget', a.approved_budget, 'original_budget', a.original_budget) else '{}' end,
    'parents', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by array_position(a.path, p.id)), '[]') from marketing.activities p where p.id = any (a.path) and p.id <> a.id),
    'children', (select coalesce(jsonb_agg(marketing.activity_line(x, s.sees_money) order by x.sort_order, x.created_at), '[]') from marketing.v_activities x where x.parent_id = a.id and marketing.sees(s, x.tenant_id, x.campaign_id, x.brand_id, x.branch_id, x.owner_id, x.accountable_id)),
    'may_plan', marketing.may_plan(s, a.campaign_id), 'may_work', marketing.may_work(s, b), 'may_approve', marketing.can('approve') or (marketing.may_plan(s, a.campaign_id) and coalesce(a.budget, 0) <= coalesce((select routine_activity_limit from marketing.settings where tenant_id = a.tenant_id), 0)),
    'deliverables', (select coalesce(jsonb_agg(to_jsonb(d) - 'tenant_id' order by d.sort_order, d.created_at), '[]') from marketing.deliverables d where d.activity_id = a.id and d.archived_at is null),
    'assignments', (select coalesce(jsonb_agg(to_jsonb(g) - 'tenant_id' order by g.created_at), '[]') from marketing.agency_assignments g where g.activity_id = a.id and g.archived_at is null),
    'proposals', case when s.sees_money then (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'ref', p.ref, 'version_no', p.version_no, 'title', p.title, 'agency_id', p.agency_id, 'status', p.status, 'converted_at', p.converted_at) order by p.ref, p.version_no desc), '[]') from marketing.proposals p where p.activity_id = a.id and p.archived_at is null) end,
    'collaboration', (select to_jsonb(o) - case when s.sees_money then array['tenant_id'] else array['tenant_id', 'proposed_commercial', 'approved_commercial'] end || jsonb_build_object('influencer', (select i.name from marketing.influencers i where i.id = o.influencer_id)) from marketing.collaborations o where o.activity_id = a.id and o.archived_at is null),
    'scope_versions', (select coalesce(jsonb_agg(to_jsonb(v) - case when s.sees_money then array['tenant_id'] else array['tenant_id', 'additional_budget', 'snapshot', 'change'] end order by v.version_no desc), '[]') from marketing.scope_versions v where v.activity_id = a.id),
    'dependencies', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'execution_status', x.execution_status)), '[]') from marketing.activity_dependencies d join marketing.activities x on x.id = d.depends_on_id where d.activity_id = a.id),
    'targets', (select coalesce(jsonb_agg(to_jsonb(t) - 'tenant_id' order by t.created_at), '[]') from marketing.kpi_targets t where t.activity_id = a.id and t.archived_at is null),
    'kpis', (select coalesce(jsonb_agg(to_jsonb(k)), '[]') from marketing.kpi_totals(a.tenant_id, case when a.is_leaf then array[a.id] else array(select x.id from marketing.v_activities x where x.path @> array[a.id] and x.is_eligible) end) k),
    'report', (select jsonb_build_object('id', r.id, 'ref', r.ref, 'status', r.status) from marketing.reports r where r.activity_id = a.id and r.kind = 'completion' and r.archived_at is null),
    'checkpoints', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'due_on', k.due_on, 'is_final', k.is_final, 'version', k.version, 'report', (select jsonb_build_object('id', r.id, 'ref', r.ref, 'status', r.status) from marketing.reports r where r.checkpoint_id = k.id and r.archived_at is null)) order by k.due_on), '[]') from marketing.performance_checkpoints k where k.activity_id = a.id and k.archived_at is null),
    'evidence', marketing.evidence_rows(a.id),
    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'ref', p.ref, 'category', p.category, 'status', p.status, 'requested_at', p.requested_at, 'decided_at', p.decided_at, 'remarks', p.remarks) order by p.requested_at desc), '[]') from marketing.approvals p where p.activity_id = a.id),
    -- A heading's report is put together from the approved reports under it; nobody types it again.
    'consolidated', case when not a.is_leaf then (select jsonb_build_object('counts', marketing.activity_counts(s, jsonb_build_object('campaign_id', a.campaign_id, 'under', a.id)), 'deliverables', (select coalesce(jsonb_agg(jsonb_build_object('name', q.name, 'unit', q.unit, 'approved', q.a, 'delivered', q.d, 'accepted', q.k, 'rejected', q.r) order by q.name), '[]') from (select d.name, d.unit, sum(d.approved_qty) a, sum(d.delivered_qty) d, sum(d.accepted_qty) k, sum(d.rejected_qty) r
        from marketing.deliverables d join marketing.v_activities x on x.id = d.activity_id where x.path @> array[a.id] and x.is_eligible and d.archived_at is null group by 1, 2) q))) end);
end $$;

create function public.marketing_report(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); r marketing.reports; a marketing.v_activities; b marketing.activities; v marketing.report_template_versions;
begin
  select * into r from marketing.reports where id = p_id and tenant_id = s.tenant_id;
  if r.id is null or not marketing.sees_activity(s, r.activity_id) then raise exception 'Report not found' using errcode = 'P0002'; end if;
  select * into a from marketing.v_activities where id = r.activity_id; select * into b from marketing.activities where id = r.activity_id; select * into v from marketing.report_template_versions where id = r.template_version_id;
  return jsonb_build_object('report', to_jsonb(r) - 'tenant_id', 'schema', v.schema, 'min_evidence', v.min_evidence, 'template', (select t.name || ' · version ' || v.version_no from marketing.report_templates t where t.id = v.template_id), 'activity', marketing.activity_line(a, s.sees_money) || jsonb_build_object('objective', a.objective, 'description', a.description),
    'may_work', marketing.may_work(s, b), 'may_verify', marketing.can('verify'), 'may_approve', marketing.can('approve'), 'missing', case when r.status in ('draft', 'corrections_required') then to_jsonb(marketing.report_problems(r.id)) else '[]' end,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) - array['tenant_id', 'report_id'] || jsonb_build_object('name', d.name, 'unit', d.unit, 'is_checklist', d.is_checklist) order by d.sort_order, d.created_at), '[]') from marketing.report_lines l join marketing.deliverables d on d.id = l.deliverable_id where l.report_id = r.id),
    'kpis', (select coalesce(jsonb_agg(jsonb_build_object('key', k.key, 'name', k.name, 'unit', k.unit, 'target', m.target, 'actual', m.actual, 'source', m.source, 'direction', k.target_direction) order by k.name), '[]') from marketing.kpi_measurements m join marketing.kpis k on k.id = m.kpi_id where m.report_id = r.id),
    'money', case when s.sees_money then (select jsonb_build_object('original_budget', a.original_budget, 'approved_budget', a.approved_budget, 'committed', round(coalesce(sum(e.committed), 0), 2), 'actual', round(coalesce(sum(e.incurred), 0), 2), 'invoiced', round(coalesce(sum(e.invoiced), 0), 2), 'paid', round(coalesce(sum(e.paid), 0), 2), 'outstanding', round(coalesce(sum(e.invoiced) - sum(e.paid), 0), 2), 'variance', round(a.approved_budget - coalesce(sum(e.incurred), 0), 2),
        'tax', (select coalesce(sum(case when i.credit_note_for is null then i.tax else -i.tax end), 0) from marketing.invoices i join marketing.expenses x on x.id = i.expense_id where x.activity_id = a.id and i.archived_at is null), 'approvals', (select jsonb_agg(p.ref) from marketing.approvals p where p.activity_id = a.id and p.status = 'approved' and p.category in ('additional_expense', 'additional_scope', 'agency_commercials')))
        from marketing.v_expense_shares e where e.activity_id = a.id and e.status = 'approved') end,
    'record', jsonb_build_object('influencer', (select jsonb_build_object('name', i.name, 'instagram_handle', i.instagram_handle, 'commercial', case when s.sees_money then o.approved_commercial end, 'shoot_date', o.shoot_date, 'content_concept', o.content_concept, 'links', o.published_urls) from marketing.collaborations o join marketing.influencers i on i.id = o.influencer_id where o.activity_id = a.id and o.archived_at is null)),
    'evidence', marketing.evidence_rows(a.id),
    'revisions', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'revision', x.revision, 'action', x.action, 'note', x.note, 'at', x.created_at, 'by', x.created_by, 'snapshot', case when s.sees_all or marketing.can('verify') then x.snapshot - 'tenant_id' end) order by x.created_at desc), '[]') from marketing.report_revisions x where x.report_id = r.id),
    'approval', (select jsonb_build_object('id', p.id, 'status', p.status) from marketing.approvals p where p.entity = 'report' and p.entity_id = r.id order by p.requested_at desc limit 1));
end $$;

-- Lists of the simpler records, a page at a time.
create function public.marketing_list(p_entity text, p_filters jsonb default '{}', p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); f jsonb := coalesce(p_filters, '{}'); v_table text; v_link text; v_money text[]; v_where text; v_order text; v_cols text[]; v_total integer; v_rows jsonb; k text; v text; v_search text; v_extra text := '''{}''::jsonb';
begin
  if p_limit not between 1 and 500 or p_offset < 0 then raise exception 'Invalid page' using errcode = '22023'; end if;
  select table_name, link, money_fields into v_table, v_link, v_money from marketing.entities where entity = p_entity;
  if v_table is null then select x.t, x.l, '{}'::text[] into v_table, v_link, v_money from (values ('approval', 'approvals', 'approval'), ('report', 'reports', 'campaign'), ('evidence', 'evidence', 'evidence'), ('escalation', 'escalations', 'campaign')) x(e, t, l) where x.e = p_entity; end if;
  if v_table is null or p_entity in ('campaign', 'activity') then raise exception 'Unknown list' using errcode = '22023'; end if;
  if p_entity in ('expense', 'invoice', 'payment', 'budget', 'proposal', 'proposal_item') and not s.sees_money then return jsonb_build_object('rows', '[]'::jsonb, 'total', 0, 'hidden', true); end if;
  select array_agg(column_name::text) into v_cols from information_schema.columns where table_schema = 'marketing' and table_name = v_table;
  v_where := 't.tenant_id = ($1).tenant_id' || case when 'archived_at' = any (v_cols) then case when coalesce((f ->> 'archived')::boolean, false) then ' and t.archived_at is not null' else ' and t.archived_at is null' end else '' end;
  v_where := v_where || case
    when p_entity = 'meeting' then ' and (($1).sees_all or marketing.can(''meetings'') or ($1).profile_id = any (t.participant_ids))'
    when p_entity = 'meeting_action' then ' and (($1).sees_all or marketing.can(''meetings'') or t.owner_id = ($1).profile_id)'
    when v_link = 'approval' then ' and (t.assigned_to = ($1).profile_id or t.requested_by = ($1).profile_id or (($1).sees_all and (t.campaign_id is null or marketing.sees_campaign($1, t.campaign_id))))'
    when v_link = 'evidence' then ' and ((t.audience = ''work'' and (marketing.sees_activity($1, t.activity_id) or (t.activity_id is null and marketing.sees_campaign($1, t.campaign_id)))) or (t.audience = ''money'' and ($1).sees_money))'
    when p_entity = 'expense' then ' and (t.campaign_id is null or marketing.sees_campaign($1, t.campaign_id))'
    when v_link = 'campaign' then ' and (marketing.sees_campaign($1, t.campaign_id)' || case when 'activity_id' = any (v_cols) then ' or marketing.sees_activity($1, t.activity_id)' else '' end || ')'
    when v_link = 'activity' then ' and marketing.sees_activity($1, t.activity_id)' when v_link = 'proposal' then ' and exists (select 1 from marketing.proposals p where p.id = t.proposal_id and marketing.sees_campaign($1, p.campaign_id))'
    when v_link = 'expense' then ' and exists (select 1 from marketing.expenses e where e.id = t.expense_id and (e.campaign_id is null or marketing.sees_campaign($1, e.campaign_id)))' else '' end;
  for k, v in select * from jsonb_each_text(f - array['q', 'archived', 'from', 'to', 'mine', 'open', 'brand_shared']) loop
    if not k = any (v_cols) or k in ('tenant_id') then raise exception 'Unknown filter: %', k using errcode = '22023'; end if;
    v_where := v_where || case when v is null then format(' and t.%I is null', k) else format(' and t.%I::text = any (string_to_array(%L, '',''))', k, v) end;
  end loop;
  if f ->> 'q' is not null then
    select string_agg(format('t.%I ilike %L', c, '%' || (f ->> 'q') || '%'), ' or ') into v_search from unnest(v_cols) c where c in ('name', 'title', 'ref', 'instagram_handle', 'description', 'invoice_no', 'vendor_name', 'code', 'subject_key', 'file_name', 'city', 'contact_person');
    v_where := v_where || ' and (' || coalesce(v_search, 'false') || ')';
  end if;
  if p_entity = 'approval' and coalesce((f ->> 'mine')::boolean, false) then v_where := v_where || ' and t.status = ''pending'' and t.requested_by <> ($1).profile_id and (t.assigned_to = ($1).profile_id or (t.assigned_to is null and marketing.can(''approve'')))'; end if;
  if p_entity = 'escalation' and coalesce((f ->> 'open')::boolean, false) then v_where := v_where || ' and t.resolved_at is null and exists (select 1 from marketing.v_activities x where x.id = t.activity_id and x.is_overdue)'; end if;
  v_order := case when p_entity in ('lookup', 'workstream', 'activity_type', 'deliverable', 'proposal_item') then 't.sort_order, t.created_at' when p_entity in ('agency', 'influencer', 'kpi', 'report_template') then 't.name' when p_entity = 'plan_item' then 't.financial_year, (t.month + 8) % 12, t.title' when p_entity = 'meeting' then 't.starts_at desc'
    when p_entity = 'invoice' then 't.invoice_date desc, t.created_at desc' when p_entity = 'payment' then 't.paid_on desc, t.created_at desc' when p_entity = 'approval' then '(t.status <> ''pending''), t.requested_at desc' else 't.created_at desc' end;
  v_extra := case p_entity
    when 'invoice' then 'jsonb_build_object(''balance'', case when t.credit_note_for is null then marketing.invoice_balance(t.id) end, ''campaign_id'', (select e.campaign_id from marketing.expenses e where e.id = t.expense_id), ''description'', (select e.description from marketing.expenses e where e.id = t.expense_id))'
    when 'payment' then '(select jsonb_build_object(''invoice_no'', i.invoice_no, ''agency_id'', i.agency_id, ''vendor_name'', i.vendor_name) from marketing.invoices i where i.id = t.invoice_id)'
    when 'expense' then '(select jsonb_build_object(''invoiced'', round(sum(x.invoiced), 2), ''paid'', round(sum(x.paid), 2)) from marketing.v_expense_shares x where x.expense_id = t.id) || jsonb_build_object(''activity'', (select a.name from marketing.activities a where a.id = t.activity_id), ''shares'', (select coalesce(jsonb_agg(jsonb_build_object(''brand_id'', y.brand_id, ''campaign_id'', y.campaign_id, ''branch_id'', y.branch_id, ''percent'', y.percent)), ''[]'') from marketing.expense_allocations y where y.expense_id = t.id))'
    when 'proposal' then 'jsonb_build_object(''activity'', (select a.name from marketing.activities a where a.id = t.activity_id), ''items'', (select count(*) from marketing.proposal_items i where i.proposal_id = t.id and i.archived_at is null), ''amount'', (select sum(i.amount) from marketing.proposal_items i where i.proposal_id = t.id and i.archived_at is null))'
    when 'influencer' then '(select jsonb_build_object(''collaborations'', count(*), ''rating'', round(avg(o.rating), 1)) from marketing.collaborations o where o.influencer_id = t.id and o.archived_at is null)'
    when 'collaboration' then 'jsonb_build_object(''influencer'', (select i.name from marketing.influencers i where i.id = t.influencer_id), ''activity'', (select jsonb_build_object(''name'', a.name, ''execution_status'', a.execution_status, ''agency_id'', a.agency_id) from marketing.activities a where a.id = t.activity_id))'
    when 'report' then 'jsonb_build_object(''activity'', (select jsonb_build_object(''name'', a.name, ''ref'', a.ref, ''agency_id'', a.agency_id, ''owner_id'', a.owner_id, ''branch_id'', a.branch_id, ''planned_end'', a.planned_end) from marketing.activities a where a.id = t.activity_id), ''checkpoint'', (select k.label from marketing.performance_checkpoints k where k.id = t.checkpoint_id))'
    when 'escalation' then 'jsonb_build_object(''activity'', (select jsonb_build_object(''name'', a.name, ''ref'', a.ref, ''owner_id'', a.owner_id, ''agency_id'', a.agency_id, ''execution_status'', a.execution_status, ''planned_end'', a.planned_end) from marketing.activities a where a.id = t.activity_id))'
    when 'evidence' then 'jsonb_build_object(''activity'', (select a.name from marketing.activities a where a.id = t.activity_id))'
    when 'meeting' then '(select jsonb_build_object(''actions_open'', count(*) filter (where marketing.action_state(x) = ''open''), ''actions'', count(*)) from marketing.meeting_actions x where x.meeting_id = t.id and x.archived_at is null)'
    when 'meeting_action' then 'jsonb_build_object(''state'', marketing.action_state(t), ''meeting'', (select m.name from marketing.meetings m where m.id = t.meeting_id))'
    when 'approval' then 'jsonb_build_object(''can_decide'', t.status = ''pending'' and (t.assigned_to = ($1).profile_id or (t.assigned_to is null and marketing.can(''approve''))) and (t.requested_by <> ($1).profile_id or coalesce((select x.allow_self_approval from marketing.settings x where x.tenant_id = t.tenant_id), false)))'
    else '''{}''::jsonb' end;
  if not s.sees_money then v_money := v_money || case when p_entity = 'plan_item' then array['expected_revenue'] when p_entity = 'attribution' then array['amount'] when p_entity = 'collaboration' then array['approved_commercial'] when p_entity = 'approval' then array['payload'] else '{}'::text[] end; else v_money := '{}'; end if;
  execute format('select count(*) from marketing.%I t where %s', v_table, v_where) into v_total using s;
  execute format('select coalesce(jsonb_agg(q.r order by q.o), ''[]'') from (select row_number() over (order by %3$s) as o, (to_jsonb(t) - $2) || coalesce(%4$s, ''{}'') as r from marketing.%1$I t where %2$s order by %3$s limit $3 offset $4) q', v_table, v_where, v_order, v_extra)
    into v_rows using s, v_money || array['tenant_id', 'storage_path'], p_limit, p_offset;
  return jsonb_build_object('rows', v_rows, 'total', v_total);
end $$;

-- An action that became a task is done when the task is.
create function marketing.action_state(x marketing.meeting_actions) returns text language sql stable security definer set search_path = '' as $$
  select case when (x).task_instance_id is null then (x).status else coalesce((select case when t.deleted_at is not null or t.status = 'rejected' then 'dropped' when t.status = 'completed' then 'done' else 'open' end from public.task_instances t where t.id = (x).task_instance_id), 'open') end
$$;

-- 7. Reports: one function for the screen and the export -------------------------------------------------------------------------------
create function marketing.report_rows(s marketing.scope, p_key text, f jsonb, p_limit integer, p_offset integer) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb; v_dim text; r record; v_total integer;
begin
  f := coalesce(f, '{}') - 'state';
  if p_key like 'summary\_%' then
    v_rows := marketing.summary_by(s, f, substr(p_key, 9));
    return jsonb_build_object('rows', v_rows, 'total', jsonb_array_length(v_rows));
  elsif p_key like 'kpi\_%' then
    v_dim := substr(p_key, 5); v_rows := '[]';
    if v_dim not in ('campaign', 'agency', 'workstream', 'channel', 'branch') then raise exception 'Unknown report' using errcode = '22023'; end if;
    for r in execute format('select %1$I as key, array_agg(id) as ids from marketing.activities_in($1, $2) where is_eligible group by 1', v_dim || '_id') using s, f loop
      v_rows := v_rows || coalesce((select jsonb_agg(to_jsonb(k) || jsonb_build_object('group_id', r.key, 'achievement', case when k.target > 0 and k.actual is not null then round(k.actual * 100 / k.target, 1) end, 'variance', k.actual - k.target)) from marketing.kpi_totals(s.tenant_id, r.ids, case when v_dim = 'campaign' then r.key end) k), '[]');
    end loop;
    return jsonb_build_object('rows', v_rows, 'total', jsonb_array_length(v_rows));
  elsif p_key in ('activity_tracker', 'overdue', 'pending_completion', 'pending_performance', 'completed') then
    f := f || jsonb_build_object('state', case p_key when 'overdue' then 'overdue' when 'pending_completion' then 'completion_pending' when 'pending_performance' then 'performance_pending' when 'completed' then 'completed' else 'leaf' end);
    select count(*) into v_total from marketing.activities_in(s, f);
    select coalesce(jsonb_agg(marketing.activity_line(a, s.sees_money) || jsonb_build_object('days_overdue', case when a.is_overdue then marketing.today() - a.planned_end end) order by a.planned_end, a.id), '[]') into v_rows from (select * from marketing.activities_in(s, f) x order by x.planned_end, x.id limit p_limit offset p_offset) a;
  elsif p_key = 'deliverables' then
    select count(*) into v_total from marketing.activities_in(s, f) a join marketing.deliverables d on d.activity_id = a.id and d.archived_at is null where a.is_eligible;
    select coalesce(jsonb_agg(to_jsonb(x)), '[]') into v_rows from (select a.agency_id, a.campaign_id, a.id as activity_id, a.name as activity, d.name as deliverable, d.unit, d.approved_qty, d.delivered_qty, d.accepted_qty, d.rejected_qty, greatest(d.approved_qty - d.accepted_qty, 0) as pending_qty, marketing.pct(d.accepted_qty, d.approved_qty) as fulfilment_pct, coalesce(d.due_on, a.planned_end) as due_on, a.execution_status, a.is_overdue
      from marketing.activities_in(s, f) a join marketing.deliverables d on d.activity_id = a.id and d.archived_at is null where a.is_eligible order by a.agency_id, a.planned_end, d.id limit p_limit offset p_offset) x;
  elsif p_key = 'pending_plans' then
    select count(*) into v_total from marketing.pending_plans(s, f);
    select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('activity', (select name from marketing.activities where id = x.activity_id))), '[]') into v_rows from (select * from marketing.pending_plans(s, f) order by days_pending desc, id limit p_limit offset p_offset) x;
  elsif p_key = 'acquisition' then
    select coalesce(jsonb_agg(marketing.outcomes(s, jsonb_build_object('campaign_id', c.id)) || jsonb_build_object('campaign_id', c.id, 'actual', marketing.money(s, jsonb_build_object('campaign_id', c.id)) -> 'actual') order by c.name), '[]'), count(*) into v_rows, v_total from marketing.campaigns_in(s, f) c;
  elsif p_key = 'roi' then
    if not s.sees_money then return jsonb_build_object('rows', '[]'::jsonb, 'total', 0, 'hidden', true); end if;
    select coalesce(jsonb_agg(jsonb_build_object('campaign_id', c.id, 'contribution_profit', c.contribution_profit, 'contribution_note', c.contribution_note, 'actual', m.a, 'roi', case when c.contribution_profit is not null and m.a > 0 then round((c.contribution_profit - m.a) * 100 / m.a, 1) end) order by c.name), '[]'), count(*) into v_rows, v_total from marketing.campaigns_in(s, f) c, lateral (select (marketing.money(s, jsonb_build_object('campaign_id', c.id)) ->> 'actual')::numeric as a) m;
  elsif p_key = 'revenue' then
    select count(*) into v_total from marketing.attributions x where x.tenant_id = s.tenant_id and x.archived_at is null and x.campaign_id in (select c.id from marketing.campaigns_in(s, f) c);
    select coalesce(jsonb_agg(to_jsonb(x) - array['tenant_id', 'client_id'] - case when s.sees_money then '{}'::text[] else array['amount'] end), '[]') into v_rows from (select * from marketing.attributions x where x.tenant_id = s.tenant_id and x.archived_at is null and x.campaign_id in (select c.id from marketing.campaigns_in(s, f) c) order by x.occurred_on desc, x.id limit p_limit offset p_offset) x;
  elsif p_key = 'learnings' then
    select coalesce(jsonb_agg(jsonb_build_object('campaign_id', c.id, 'status', c.status, 'learnings', c.learnings, 'recommendations', c.recommendations, 'worked_well', w.good, 'improvements', w.better) order by c.name), '[]'), count(*) into v_rows, v_total from marketing.campaigns_in(s, f) c,
      lateral (select string_agg(r2.worked_well, E'\n' order by r2.created_at) as good, string_agg(r2.improvements, E'\n' order by r2.created_at) as better from marketing.reports r2 where r2.campaign_id = c.id and r2.kind = 'completion' and r2.status in ('approved', 'finalised') and r2.archived_at is null) w;
  elsif p_key = 'scorecards' then
    if not s.sees_all then raise exception 'You do not have permission for this in Marketing' using errcode = '42501'; end if;
    select coalesce(jsonb_agg(marketing.scorecard(g.id, m.month::date) order by m.month, g.name), '[]'), count(*) into v_rows, v_total from marketing.agencies g, generate_series(date_trunc('month', coalesce((f ->> 'from')::date, marketing.today())), least(date_trunc('month', coalesce((f ->> 'to')::date, marketing.today())), date_trunc('month', marketing.today()::timestamp)), interval '1 month') m(month)
     where g.tenant_id = s.tenant_id and g.archived_at is null and g.status in ('active', 'on_hold') and (f ->> 'agency_id' is null or g.id = (f ->> 'agency_id')::uuid) and m.month > marketing.today() - interval '13 months';
  else raise exception 'Unknown report' using errcode = '22023'; end if;
  return jsonb_build_object('rows', v_rows, 'total', v_total);
end $$;

create function public.marketing_report_rows(p_key text, p_filters jsonb default '{}', p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_limit not between 1 and 200 or p_offset < 0 then raise exception 'Invalid page' using errcode = '22023'; end if;
  return marketing.report_rows(marketing.scope(), p_key, p_filters, p_limit, p_offset);
end $$;

-- The same rows for a file: only with the export permission, at most 10,000, and recorded with its filters.
create function public.marketing_export(p_key text, p_filters jsonb default '{}') returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); v jsonb;
begin
  perform marketing.need('export');
  v := marketing.report_rows(s, p_key, p_filters, 10000, 0);
  perform marketing.audit('marketing_exported', null, null, jsonb_build_object('report', p_key, 'filters', p_filters, 'rows', jsonb_array_length(v -> 'rows')));
  return v;
end $$;

create function public.marketing_final_report(p_campaign uuid, p_version integer default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); r marketing.final_reports;
begin
  if not marketing.sees_campaign(s, p_campaign) or not s.sees_money then raise exception 'You do not have permission for this report' using errcode = '42501'; end if;
  select * into r from marketing.final_reports where campaign_id = p_campaign and (p_version is null or version_no = p_version) order by version_no desc limit 1;
  -- A closed campaign shows what was approved when it closed, not today's figures.
  if r.id is not null and (p_version is not null or (select status from marketing.campaigns where id = p_campaign) = 'closed') then return r.snapshot || jsonb_build_object('version_no', r.version_no, 'closed_at', r.created_at, 'exceptions', r.exceptions); end if;
  return marketing.final_report(p_campaign) || jsonb_build_object('version_no', null);
end $$;

create function public.marketing_scorecard(p_agency uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  if not s.sees_all or not exists (select 1 from marketing.agencies where id = p_agency and tenant_id = s.tenant_id) then raise exception 'You do not have permission for this in Marketing' using errcode = '42501'; end if;
  return marketing.scorecard(p_agency, p_month);
end $$;

create function public.marketing_calendar(p_from date, p_to date, p_filters jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); f jsonb := coalesce(p_filters, '{}') - array['from', 'to', 'state']; v jsonb;
begin
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Choose at most 400 days' using errcode = '22023'; end if;
  with c as materialized (select * from marketing.campaigns_in(s, f) where status <> 'cancelled'), a as materialized (select * from marketing.activities_in(s, f) where execution_status <> 'cancelled' and campaign_status <> 'cancelled'),
  i(day, kind, title, link, done) as (
    select coalesce(actual_start, proposed_start), 'campaign_start', name, '/marketing/campaigns/' || id, actual_start is not null from c union all select coalesce(actual_end, proposed_end), 'campaign_end', name, '/marketing/campaigns/' || id, actual_end is not null from c
    union all select d, 'review', c.name || ' · review', '/marketing/campaigns/' || c.id, false from c, unnest(c.review_dates) d
    union all select a.planned_end, case w.code when 'in_store_events' then 'event' when 'mk_exhibitions' then 'exhibition' when 'jewelista_exhibitions' then 'exhibition' when 'outdoor' then 'installation' else 'activity' end, a.name, '/marketing/activities/' || a.id, a.execution_status in ('completed', 'submitted') from a left join marketing.workstreams w on w.id = a.workstream_id where a.is_leaf and a.planned_end is not null
    union all select g.proposal_due_on, 'proposal', (select x.name from marketing.agencies x where x.id = g.agency_id) || ' · plan due', '/marketing/activities/' || a.id, g.proposal_received_on is not null from a join marketing.agency_assignments g on g.activity_id = a.id and g.archived_at is null where g.proposal_due_on is not null
    union all select o.shoot_date, 'shoot', a.name || ' · shoot', '/marketing/activities/' || a.id, o.shoot_date < marketing.today() from a join marketing.collaborations o on o.activity_id = a.id and o.archived_at is null where o.shoot_date is not null
    union all select o.publishing_date, 'publishing', a.name || ' · publish', '/marketing/activities/' || a.id, cardinality(o.published_urls) > 0 from a join marketing.collaborations o on o.activity_id = a.id and o.archived_at is null where o.publishing_date is not null
    union all select (p.requested_at at time zone 'Asia/Kolkata')::date, 'approval', p.title || ' · approval', '/marketing/approvals?approval=' || p.id, p.status <> 'pending' from marketing.approvals p where p.tenant_id = s.tenant_id and p.category in ('creative_concept', 'final_creative') and p.activity_id in (select id from a)
    union all select k.due_on, 'performance', a.name || ' · ' || k.label, '/marketing/activities/' || a.id, exists (select 1 from marketing.reports r where r.checkpoint_id = k.id and r.archived_at is null and r.status not in ('draft', 'corrections_required')) from a join marketing.performance_checkpoints k on k.activity_id = a.id and k.archived_at is null
    union all select n.due_on, 'payment', coalesce(g.name, n.vendor_name) || ' · ' || n.invoice_no, '/marketing/money?tab=invoices', marketing.invoice_balance(n.id) <= 0 from marketing.invoices n join marketing.expenses e on e.id = n.expense_id left join marketing.agencies g on g.id = n.agency_id where n.tenant_id = s.tenant_id and s.sees_money and n.archived_at is null and n.credit_note_for is null and n.due_on is not null and (case when e.campaign_id is null then s.sees_all and f = '{}' else e.campaign_id in (select id from c) end)
    union all select coalesce(g.renewal_date, g.contract_end), 'renewal', g.name || ' · contract renewal', '/marketing/agencies?agency=' || g.id, false from marketing.agencies g where g.tenant_id = s.tenant_id and s.sees_all and g.archived_at is null and g.status <> 'ended' and f = '{}'
    union all select (m.starts_at at time zone 'Asia/Kolkata')::date, 'meeting', m.name, '/marketing/meetings?meeting=' || m.id, m.status = 'held' from marketing.meetings m where m.tenant_id = s.tenant_id and m.archived_at is null and m.status <> 'cancelled' and f = '{}' and (s.sees_all or marketing.can('meetings') or s.profile_id = any (m.participant_ids)))
  select coalesce(jsonb_agg(jsonb_build_object('day', day, 'kind', kind, 'title', title, 'link', link, 'done', done) order by day, kind, title), '[]') into v from (select * from i where day between p_from and p_to order by day limit 3000) i;
  return v;
end $$;

create function public.marketing_history(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  if not (marketing.sees_campaign(s, p_id) or marketing.sees_activity(s, p_id) or (s.sees_all and exists (select 1 from marketing.agencies where id = p_id and tenant_id = s.tenant_id))) then raise exception 'Record not found' using errcode = 'P0002'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'by', l.actor_user_id, 'action', l.action, 'old', case when s.sees_money then l.old_value end, 'new', case when s.sees_money then l.new_value end) order by l.created_at desc), '[]') from (select * from public.audit_logs l where l.tenant_id = s.tenant_id and l.module = 'marketing'
    and (l.record_id = p_id or l.record_id in (select r.id from marketing.reports r where r.activity_id = p_id union all select d.id from marketing.deliverables d where d.activity_id = p_id union all select p.id from marketing.approvals p where p.entity_id = p_id)) order by l.created_at desc limit 100) l);
end $$;

-- 8. Reminders and escalations -----------------------------------------------------------------------------------------------------------
-- Every alert has a key, so running this twice, or every ten minutes, never sends one twice.
create function marketing.run_reminders(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t marketing.settings; v_today date := (p_now at time zone 'Asia/Kolkata')::date; x record; n integer := 0; v_to uuid; v_days integer; l record; v_esc integer := 0; v_next integer := 0;
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin') then raise exception 'Not authorised' using errcode = '42501'; end if;
  for t in select * from marketing.settings where reminders_enabled loop
    for x in select a.* from marketing.v_activities a where a.tenant_id = t.tenant_id and not a.is_template and a.is_eligible and a.execution_status not in ('completed', 'cancelled', 'submitted') and a.campaign_status not in ('closed', 'cancelled', 'on_hold') and a.planned_end <= v_today + t.due_soon_days loop
      v_days := v_today - x.planned_end;
      if v_days < 0 then n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Activity due soon', x.name || ' is due on ' || to_char(x.planned_end, 'DD Mon'), '/marketing/activities/' || x.id, x.id, 'due-soon:' || x.id || ':' || x.planned_end);
      elsif v_days = 0 then n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Activity due today', x.name, '/marketing/activities/' || x.id, x.id, 'due-today:' || x.id || ':' || x.planned_end, 'high');
      else
        n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Activity overdue', x.name || ' was due on ' || to_char(x.planned_end, 'DD Mon'), '/marketing/activities/' || x.id, x.id, 'overdue:' || x.id || ':' || x.planned_end, 'high');
        for l in select * from (values ('manager', t.escalate_manager_days, (select p.reports_to_user_id from public.user_profiles p where p.id = x.owner_id)), ('mis', t.escalate_mis_days, t.mis_profile_id), ('cmo', t.escalate_cmo_days, t.cmo_profile_id)) q(level, days, person) loop
          if v_days >= l.days and l.days > 0 and l.person is not null and l.person <> x.owner_id and marketing.person_ok(t.tenant_id, l.person) then
            insert into marketing.escalations (tenant_id, campaign_id, activity_id, level, deadline, escalated_to) values (t.tenant_id, x.campaign_id, x.id, l.level, x.planned_end, l.person) on conflict (activity_id, level, deadline) do nothing;
            if found then v_esc := v_esc + 1; n := n + marketing.notify(t.tenant_id, array[l.person], 'Escalated: activity overdue', x.name || ' is ' || v_days || ' days late', '/marketing/activities/' || x.id, x.id, 'escalated:' || x.id || ':' || l.level || ':' || x.planned_end, 'high'); end if;
          end if;
        end loop;
      end if;
    end loop;
    update marketing.escalations e set resolved_at = p_now where e.tenant_id = t.tenant_id and e.resolved_at is null and not exists (select 1 from marketing.v_activities a where a.id = e.activity_id and a.is_overdue and a.planned_end = e.deadline);
    for x in select g.*, a.name, a.owner_id, (select z.name from marketing.agencies z where z.id = g.agency_id) as agency from marketing.agency_assignments g join marketing.v_activities a on a.id = g.activity_id and not a.is_template and a.campaign_status not in ('closed', 'cancelled') where g.tenant_id = t.tenant_id and g.archived_at is null and g.proposal_received_on is null and g.proposal_due_on <= v_today + t.due_soon_days loop
      n := n + marketing.notify(t.tenant_id, array[coalesce(x.internal_owner_id, x.owner_id)], case when x.proposal_due_on < v_today then 'Agency plan overdue' else 'Agency plan due' end, x.agency || ' · ' || x.name, '/marketing/activities/' || x.activity_id, x.activity_id, 'plan:' || x.id || ':' || x.proposal_due_on || ':' || (x.proposal_due_on < v_today));
    end loop;
    for x in select p.* from marketing.approvals p where p.tenant_id = t.tenant_id and p.status = 'pending' and p.requested_at < p_now - make_interval(days => t.approval_reminder_days) loop
      n := n + marketing.notify(t.tenant_id, case when x.assigned_to is not null then array[x.assigned_to] else array_remove(marketing.people_who(t.tenant_id, 'approve'), x.requested_by) end, 'Approval still waiting', x.title, '/marketing/approvals?approval=' || x.id, x.id, 'approval-waiting:' || x.id || ':' || ((v_today - (x.requested_at at time zone 'Asia/Kolkata')::date) / t.approval_reminder_days), 'high');
    end loop;
    for x in select k.*, a.name, a.owner_id from marketing.performance_checkpoints k join marketing.v_activities a on a.id = k.activity_id and a.campaign_status not in ('closed', 'cancelled') where k.tenant_id = t.tenant_id and k.archived_at is null and k.due_on <= v_today and not exists (select 1 from marketing.reports r where r.checkpoint_id = k.id and r.archived_at is null and r.status not in ('draft', 'corrections_required')) loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Performance report due', x.name || ' · ' || x.label, '/marketing/activities/' || x.activity_id, x.activity_id, 'performance:' || x.id || ':' || x.due_on);
    end loop;
    for x in select c.*, e.used from marketing.campaigns c join lateral (select sum(y.incurred) as used from marketing.v_expense_shares y where y.campaign_id = c.id and y.status = 'approved') e on true where c.tenant_id = t.tenant_id and c.archived_at is null and c.approved_budget > 0 and c.status not in ('closed', 'cancelled') and e.used * 100 >= c.approved_budget * t.budget_alert_percent loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id] || marketing.people_who(t.tenant_id, 'finance'), 'Budget alert', x.name || ' has used ' || round(x.used * 100 / x.approved_budget) || '% of its budget', '/marketing/campaigns/' || x.id, x.id, 'budget:' || x.id || ':' || x.approved_budget, 'high');
    end loop;
    for x in select i.*, coalesce(g.name, i.vendor_name) as payee from marketing.invoices i left join marketing.agencies g on g.id = i.agency_id where i.tenant_id = t.tenant_id and i.archived_at is null and i.credit_note_for is null and i.due_on <= v_today + t.payment_due_days and marketing.invoice_balance(i.id) > 0 loop
      n := n + marketing.notify(t.tenant_id, marketing.people_who(t.tenant_id, 'finance'), case when x.due_on < v_today then 'Payment overdue' else 'Payment due' end, x.payee || ' · invoice ' || x.invoice_no, '/marketing/money?tab=invoices', x.id, 'payment:' || x.id || ':' || x.due_on || ':' || (x.due_on < v_today));
    end loop;
    for x in select g.*, coalesce(g.renewal_date, g.contract_end) as at from marketing.agencies g where g.tenant_id = t.tenant_id and g.archived_at is null and g.status <> 'ended' and coalesce(g.renewal_date, g.contract_end) between v_today and v_today + t.contract_renewal_days loop
      n := n + marketing.notify(t.tenant_id, case when x.relationship_owner_id is not null then array[x.relationship_owner_id] else marketing.people_who(t.tenant_id, 'manage') end, 'Agency contract renewal', x.name || ' · ' || to_char(x.at, 'DD Mon YYYY'), '/marketing/agencies?agency=' || x.id, x.id, 'renewal:' || x.id || ':' || x.at);
    end loop;
    for x in select c.* from marketing.campaigns c where c.tenant_id = t.tenant_id and c.archived_at is null and not c.is_template and c.kind = 'campaign' and ((c.status = 'live' and c.proposed_end < v_today) or c.status = 'execution_completed') loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Campaign to close', x.name, '/marketing/campaigns/' || x.id, x.id, 'closure:' || x.id || ':' || x.status);
    end loop;
    -- An action that is a task is reminded by Tasks, not here.
    for x in select y.*, m.name as meeting from marketing.meeting_actions y join marketing.meetings m on m.id = y.meeting_id where y.tenant_id = t.tenant_id and y.archived_at is null and y.status = 'open' and y.task_instance_id is null and y.due_on < v_today loop
      n := n + marketing.notify(t.tenant_id, array[x.owner_id], 'Meeting action overdue', x.title || ' · ' || x.meeting, '/marketing/meetings?meeting=' || x.meeting_id, x.id, 'action:' || x.id || ':' || x.due_on);
    end loop;
    for x in select m.* from marketing.meetings m where m.tenant_id = t.tenant_id and m.archived_at is null and m.status = 'scheduled' and m.starts_at between p_now and p_now + interval '30 minutes' loop
      n := n + marketing.notify(t.tenant_id, x.participant_ids, 'Meeting in 30 minutes', x.name, '/marketing/meetings?meeting=' || x.id, x.id, 'meeting:' || x.id || ':' || x.starts_at);
    end loop;
    for x in select a.id from marketing.v_activities a where a.tenant_id = t.tenant_id and not a.is_template and a.is_eligible and a.frequency <> 'once' and a.planned_end <= v_today + 3 and not exists (select 1 from marketing.activities y where y.repeated_from = a.id) loop
      if marketing.create_next(x.id) is not null then v_next := v_next + 1; end if;
    end loop;
  end loop;
  return jsonb_build_object('alerts', n, 'escalations', v_esc, 'repeated', v_next);
end $$;

-- Run by the owner in the SQL editor, like schedule_notification_jobs(). Nothing is scheduled by this migration.
create function public.schedule_marketing_jobs() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('cron.job') is null then raise exception 'pg_cron is not installed' using errcode = '23514'; end if;
  perform cron.schedule('marketing-reminders', '*/10 * * * *', 'set statement_timeout = ''120s''; select marketing.run_reminders();');
  return jsonb_build_object('scheduled', 'marketing-reminders');
end $$;
create function public.unschedule_marketing_jobs() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('cron.job') is not null then perform cron.unschedule(jobid) from cron.job where jobname = 'marketing-reminders'; end if;
  return jsonb_build_object('unscheduled', 'marketing-reminders');
end $$;
