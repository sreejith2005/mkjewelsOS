-- Marketing (0573-0576): money, results, reconciliation, planning, import, meetings, scorecards and reminders.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
\ir helpers/marketing_fixture.psql
select no_plan();
set local role authenticated;
select pg_temp.login('Planner');

-- The annual plan becomes a campaign once ------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.mk('plan', 'plan_item', jsonb_build_object('financial_year', 2027, 'month', 2, 'title', 'Valentine''s Day', 'brand_id', pg_temp.lookup_id('brand', 'mk_jewels'), 'estimated_budget', 300000, 'concept', 'Couples week', 'proposed_workstream_ids', jsonb_build_array(pg_temp.stream('influencer'), pg_temp.stream('outdoor')), 'proposed_agency_ids', jsonb_build_array(pg_temp.agency('Barcode Entertainment')))) $$, 'Plan a campaign a year ahead');
select pg_temp.keep('pa', marketing_request_approval('campaign_concept', 'plan_item', pg_temp.g('plan'))::text);
select throws_ok($$ select marketing_save('plan_item', pg_temp.g('plan'), null, '{"title":"x"}') $$, '42501', null, 'A plan waiting for approval is locked');
select pg_temp.login('Cmo'); select marketing_decide(pg_temp.g('pa'), 'approved'); select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.keep('vc', marketing_plan_convert(pg_temp.g('plan'), pg_temp.ver('plan_items', pg_temp.g('plan'))) ->> 'campaign_id') $$, 'It becomes a campaign');
select is(marketing_plan_convert(pg_temp.g('plan'), 1) ->> 'campaign_id', pg_temp.g('vc')::text, 'only once');
select is(pg_temp.look(format($$ select proposed_start || ' ' || financial_year from marketing.campaigns where id = %L $$, pg_temp.g('vc'))), '2028-02-01 2027', 'February of financial year 2027-28 is February 2028');
select is(pg_temp.look(format($$ select count(*) || ':' || count(*) filter (where scope_status = 'awaiting_proposal') from marketing.activities where campaign_id = %L $$, pg_temp.g('vc'))), '2:1', 'with its main activities, and the agency on the one it does');

-- An approved campaign to spend on ---------------------------------------------------------------------------------------------
select pg_temp.mk('c', 'campaign', jsonb_build_object('name', 'Diwali', 'brand_id', pg_temp.lookup_id('brand', 'mk_jewels'), 'proposed_start', pg_temp.d(-30), 'proposed_end', pg_temp.d(30), 'owner_id', pg_temp.pid('Planner'), 'proposed_budget', 100000, 'objective', 'Sell'));
select pg_temp.mk('m', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Advertising', 'workstream_id', pg_temp.stream('digital')));
select pg_temp.mk('a', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'parent_id', pg_temp.g('m'), 'name', 'Meta ads', 'workstream_id', pg_temp.stream('digital'), 'agency_id', pg_temp.agency('Harisha'), 'owner_id', pg_temp.pid('Doer'), 'planned_start', pg_temp.d(-20), 'planned_end', pg_temp.d(-5), 'budget', 60000));
select pg_temp.mk('s', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Store decoration', 'workstream_id', pg_temp.stream('retail_footfall'), 'owner_id', pg_temp.pid('StoreBandra'), 'branch_id', pg_temp.g('bandra'), 'planned_end', pg_temp.d(5), 'budget', 20000));
select throws_ok($$ select pg_temp.act('a', 'approve') $$, '42501', null, 'A budgeted activity needs an approver');
select pg_temp.login('Cmo');
select throws_ok($$ select pg_temp.act('a', 'approve') $$, '22023', null, 'and something to deliver');
select pg_temp.login('Planner');
select pg_temp.mk('d1', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('a'), 'name', 'Ad sets', 'approved_qty', 4)); select pg_temp.mk('d2', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('s'), 'name', 'Window'));
select throws_ok($$ select pg_temp.mk('x', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('m'), 'name', 'On a heading')) $$, '22023', null, 'A heading has no deliverables of its own');
select throws_ok($$ select pg_temp.mk('x', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'parent_id', pg_temp.g('a'), 'name', 'Below counted work')) $$, '22023', null, 'and counted work does not become a heading, so nothing is counted twice');
select throws_ok($$ select marketing_save('activity', pg_temp.g('m'), null, jsonb_build_object('parent_id', pg_temp.g('a'))) $$, '22023', 'An activity cannot be placed under itself or under its own sub-activity', 'No loops');
select throws_ok($$ select pg_temp.mk('x', 'activity', jsonb_build_object('campaign_id', pg_temp.g('vc'), 'parent_id', pg_temp.g('m'), 'name', 'Wrong campaign')) $$, '22023', 'The parent activity belongs to another campaign', 'No child of another campaign');
select is(marketing_set_dependencies(pg_temp.g('s'), array[pg_temp.g('a')]), 1, 'The decoration waits for the ads');
select throws_ok($$ select marketing_set_dependencies(pg_temp.g('a'), array[pg_temp.g('s')]) $$, '22023', 'These activities would wait for each other', 'but not the other way round too');
select pg_temp.mk('t', 'kpi_target', jsonb_build_object('campaign_id', pg_temp.g('c'), 'kpi_id', pg_temp.kpi('leads'), 'target', 100));
select pg_temp.mk('t2', 'kpi_target', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('a'), 'kpi_id', pg_temp.kpi('leads'), 'target', 80));
select pg_temp.keep('ap', marketing_request_approval('campaign_plan', 'campaign', pg_temp.g('c'))::text);
select pg_temp.login('Cmo'); select marketing_decide(pg_temp.g('ap'), 'approved'); select pg_temp.act('a', 'approve'); select pg_temp.act('s', 'approve');
select pg_temp.login('Planner');
select throws_ok($$ select marketing_save('kpi_target', pg_temp.g('t2'), null, '{"target":10}') $$, '22023', 'Give the reason for changing an approved target', 'An approved target does not shrink silently');
select pg_temp.camp('c', 'go_live', jsonb_build_object('date', pg_temp.d(-30)));
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), null, '{"proposed_budget":200000}') $$, '42501', null, 'An approved budget is not edited');

-- Money ---------------------------------------------------------------------------------------------------------------------------
select throws_ok($$ select pg_temp.mk('x', 'expense', '{"description":"x","incurred_amount":1}') $$, '42501', null, 'Planners do not record expenses');
select pg_temp.login('Finance');
select lives_ok($$ select pg_temp.mk('e1', 'expense', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('a'), 'kind', 'ad_spend', 'description', 'Meta spend', 'committed_amount', 50000, 'incurred_amount', 45000, 'incurred_on', pg_temp.d(-6))) $$, 'An expense within the budget');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'money' ->> 'remaining', '55000.00', '1,00,000 less 45,000: the commitment is not added on top');
select throws_ok($$ select pg_temp.mk('e2', 'expense', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('a'), 'description', 'More ads', 'incurred_amount', 30000, 'incurred_on', pg_temp.d(-4))) $$, '22023', null, 'Beyond the activity''s budget needs a reason');
select ok((pg_temp.look($$ select 1 $$) is not null) and (marketing_save('expense', null, null, jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('a'), 'description', 'More ads', 'incurred_amount', 30000, 'incurred_on', pg_temp.d(-4), 'over_budget_reason', 'Clicks cost more')) ->> 'waiting') like 'Beyond the activity%', 'and then waits for approval');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'money' ->> 'actual', '45000.00', 'It is not spent yet');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'money' ->> 'waiting', '30000.00', 'but shown as waiting');
select pg_temp.keep('e2', pg_temp.look($$ select id from marketing.expenses where description = 'More ads' $$));
select throws_ok($$ select pg_temp.mk('x', 'invoice', jsonb_build_object('expense_id', pg_temp.g('e2'), 'invoice_no', 'H-0', 'invoice_date', pg_temp.d(0), 'amount', 1)) $$, '22023', 'This expense is not approved yet', 'No invoice before it is approved');
select pg_temp.login('Cmo');
select lives_ok($$ select marketing_decide((marketing_list('approval', '{"mine":true}') -> 'rows' -> 0 ->> 'id')::uuid, 'approved') $$, 'The CMO approves the extra');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'money' ->> 'actual', '75000.00', 'and now it counts');
select pg_temp.login('Finance');
select lives_ok($$ select pg_temp.mk('inv1', 'invoice', jsonb_build_object('expense_id', pg_temp.g('e1'), 'invoice_no', 'H-101', 'invoice_date', pg_temp.d(-3), 'due_on', pg_temp.d(2), 'amount', 20000, 'tax', 3600)) $$, 'First invoice');
select lives_ok($$ select pg_temp.mk('inv2', 'invoice', jsonb_build_object('expense_id', pg_temp.g('e1'), 'invoice_no', 'H-102', 'invoice_date', pg_temp.d(-2), 'amount', 25000, 'tax', 4500)) $$, 'A second invoice for the same expense');
select throws_ok($$ select pg_temp.mk('x', 'invoice', jsonb_build_object('expense_id', pg_temp.g('e1'), 'invoice_no', ' h-101 ', 'invoice_date', pg_temp.d(0), 'amount', 5)) $$, '23505', 'This invoice number is already recorded for this agency or vendor', 'The same number is refused, however it is typed');
select lives_ok($$ select pg_temp.mk('pay1', 'payment', jsonb_build_object('invoice_id', pg_temp.g('inv1'), 'amount', 10000, 'paid_on', pg_temp.d(0), 'reference', 'UTR1')) $$, 'Part payment');
select is((select (r ->> 'balance')::numeric from jsonb_array_elements(marketing_list('invoice') -> 'rows') r where r ->> 'invoice_no' = 'H-101'), 13600.00, '23,600 less 10,000 is left');
select throws_ok($$ select pg_temp.mk('x', 'payment', jsonb_build_object('invoice_id', pg_temp.g('inv1'), 'amount', 13600.01, 'paid_on', pg_temp.d(0))) $$, '22023', 'This is more than what is left to pay on the invoice', 'Not a paisa more');
select throws_ok($$ select pg_temp.mk('x', 'payment', jsonb_build_object('invoice_id', pg_temp.g('inv1'), 'amount', 5, 'paid_on', pg_temp.d(0), 'reference', 'utr1')) $$, '23505', null, 'One reference, one payment');
select lives_ok($$ select pg_temp.mk('cn', 'invoice', jsonb_build_object('expense_id', pg_temp.g('e1'), 'credit_note_for', pg_temp.g('inv1'), 'invoice_no', 'H-101-CN', 'invoice_date', pg_temp.d(0), 'amount', 3600)) $$, 'A credit note');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'money' ->> 'outstanding', '39500.00', 'Outstanding: 53,100 invoiced, less 3,600 credited and 10,000 paid');
select throws_ok($$ select marketing_archive('expense', pg_temp.g('e1'), pg_temp.ver('expenses', pg_temp.g('e1')), 'mistake') $$, '22023', 'This expense has invoices', 'An invoiced expense stays');

-- A shared expense, split explicitly ----------------------------------------------------------------------------------------------------
select pg_temp.mk('sh', 'expense', jsonb_build_object('description', 'Agency retainer', 'kind', 'retainer', 'incurred_amount', 1000, 'incurred_on', pg_temp.d(0)));
select throws_ok($$ select marketing_save_allocations(pg_temp.g('sh'), jsonb_build_array(jsonb_build_object('brand_id', pg_temp.lookup_id('brand', 'mk_jewels'), 'percent', 60), jsonb_build_object('brand_id', pg_temp.lookup_id('brand', 'jewelista'), 'percent', 39.99))) $$, '22023', 'The shares add up to 99.99, not 100', 'Shares must add up');
select is(marketing_save_allocations(pg_temp.g('sh'), jsonb_build_array(jsonb_build_object('brand_id', pg_temp.lookup_id('brand', 'mk_jewels'), 'percent', 66.6667), jsonb_build_object('brand_id', pg_temp.lookup_id('brand', 'jewelista'), 'percent', 33.3333))), 2, 'Two brands share it');
select is((select sum((r ->> 'actual')::numeric) from jsonb_array_elements(marketing_report_rows('summary_brand') -> 'rows') r), 76000.00, 'The brands add up to every rupee spent, once');
select is((select (r ->> 'actual')::numeric from jsonb_array_elements(marketing_report_rows('summary_brand') -> 'rows') r where r ->> 'label' = 'Jewelista'), 333.33, 'and Jewelista carries its share');

-- Results: each counted once ---------------------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.mk('o1', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('a'), 'outcome', 'purchase', 'subject_kind', 'order', 'subject_key', 'INV-77', 'occurred_on', pg_temp.d(-3), 'amount', 180000)) $$, 'A sale reported by the agency');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'outcomes' ->> 'revenue', null, 'is not confirmed revenue');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'outcomes' ->> 'revenue_reported', '180000.00', 'and is shown apart as reported');
select throws_ok($$ select pg_temp.mk('x', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('s'), 'outcome', 'purchase', 'subject_kind', 'order', 'subject_key', 'inv-77 ', 'occurred_on', pg_temp.d(-2), 'amount', 180000)) $$, '23505', null, 'The same sale is not credited to a second channel');
select lives_ok($$ select pg_temp.mk('o2', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('s'), 'outcome', 'purchase', 'subject_kind', 'order', 'subject_key', 'INV-77', 'occurred_on', pg_temp.d(-2), 'is_primary', false)) $$, 'but can be noted as a supporting touch');
select throws_ok($$ select marketing_save('attribution', pg_temp.g('o1'), null, '{"classification":"directly_confirmed"}') $$, '42501', null, 'The planner cannot confirm it');
select throws_ok($$ select pg_temp.mk('x', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'outcome', 'lead', 'subject_kind', 'external', 'subject_key', 'L-1', 'occurred_on', pg_temp.d(-60))) $$, '22023', null, 'A result before the campaign needs a reason');
select throws_ok($$ select pg_temp.mk('x', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'outcome', 'lead', 'subject_kind', 'client', 'subject_key', 'MKC-1', 'occurred_on', pg_temp.d(-2))) $$, '42501', 'You need CRM access to link a CRM record', 'CRM records need CRM access');
select pg_temp.login('Mis');
select throws_ok($$ select pg_temp.mk('x', 'attribution', jsonb_build_object('campaign_id', pg_temp.g('c'), 'outcome', 'lead', 'subject_kind', 'client', 'subject_key', 'MKC-404', 'occurred_on', pg_temp.d(-2))) $$, 'P0002', null, 'and have to exist');
select lives_ok($$ select marketing_save('attribution', pg_temp.g('o1'), null, '{"classification":"directly_confirmed"}') $$, 'MIS confirms the sale');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'outcomes' ->> 'roas', '4.00', 'ROAS: 1,80,000 over 45,000 of advertising');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'outcomes' ->> 'cac', null, 'No new customers recorded: no acquisition cost, not zero');
select is(marketing_report_rows('roi') -> 'rows' -> 0 ->> 'roi', null, 'No ROI without a contribution profit');
select pg_temp.login('Finance');
select throws_ok($$ select marketing_save('campaign_profit', pg_temp.g('c'), null, '{"contribution_profit":150000}') $$, '23514', null, 'which needs its source');
select lives_ok($$ select marketing_save('campaign_profit', pg_temp.g('c'), null, '{"contribution_profit":150000,"contribution_note":"Tally, December"}') $$, 'Finance enters it');
select is((select r ->> 'roi' from jsonb_array_elements(marketing_report_rows('roi') -> 'rows') r where r ->> 'campaign_id' = pg_temp.g('c')::text), '100.0', 'ROI: (1,50,000 - 75,000) / 75,000');

-- Scope change ---------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select throws_ok($$ select marketing_request_approval('additional_scope', 'activity', pg_temp.g('s'), '{"items":[{"name":"Entrance arch","quantity":1}]}') $$, '22023', 'Give the reason for the change', 'More scope needs a reason');
select pg_temp.keep('sc', marketing_request_approval('additional_scope', 'activity', pg_temp.g('s'), jsonb_build_object('items', '[{"name":"Entrance arch","quantity":1}]'::jsonb, 'additional_budget', null, 'new_deadline', pg_temp.d(9)), 'Store asked for it')::text);
select is(pg_temp.look(format($$ select scope_status || ' ' || execution_status from marketing.activities where id = %L $$, pg_temp.g('s'))), 'change_requested not_started', 'Scope and execution status are separate');
select is(pg_temp.look(format($$ select count(*) from marketing.deliverables where activity_id = %L $$, pg_temp.g('s'))), '1', 'Nothing changes before the decision');
select pg_temp.login('Cmo'); select marketing_decide(pg_temp.g('sc'), 'approved');
select is(pg_temp.look(format($$ select planned_end - approved_end || ' ' || (select count(*) from marketing.deliverables where activity_id = a.id) from marketing.activities a where id = %L $$, pg_temp.g('s'))), '4 2', 'Then the scope grows, beside the original deadline');

-- Counts agree everywhere ------------------------------------------------------------------------------------------------------------------------
select is((select string_agg(k, ',') from unnest(array['planned', 'approved', 'completed', 'in_progress', 'pending', 'waiting', 'blocked', 'overdue', 'due_today', 'on_time', 'scope_pending', 'completion_pending', 'performance_pending', 'performance_done']) k
  where (marketing_dashboard() -> 'activities' ->> k)::int <> (marketing_activities(jsonb_build_object('state', k)) ->> 'total')::int), null, 'Every activity figure opens exactly its records');
select is((select string_agg(d, ',') from unnest(array['campaign', 'agency', 'channel', 'workstream', 'branch', 'city', 'brand', 'owner', 'month', 'quarter', 'year']) d
  where (select sum((r ->> 'approved')::int) from jsonb_array_elements(marketing_report_rows('summary_' || d) -> 'rows') r) <> (marketing_dashboard() -> 'activities' ->> 'approved')::int), null, 'Every summary adds up to the same number of activities');
select is((select string_agg(d, ',') from unnest(array['campaign', 'agency', 'channel', 'workstream', 'branch', 'city', 'brand', 'owner', 'month', 'quarter', 'year']) d
  where (select sum((r ->> 'actual')::numeric) from jsonb_array_elements(marketing_report_rows('summary_' || d) -> 'rows') r) <> 76000), null, 'and to the same money');
select is((marketing_campaigns('{"campaign_status":"live,on_hold"}') ->> 'total')::int, (marketing_dashboard() -> 'campaigns' ->> 'active')::int, 'Campaign figures open their records too');
select is((select count(*)::int from jsonb_array_elements(marketing_activities('{"state":"overdue"}') -> 'rows')), 1, 'One is overdue');
select is((select string_agg(k, ',') from unnest(array['activity_tracker', 'overdue', 'completed', 'pending_completion', 'pending_performance', 'deliverables', 'pending_plans', 'acquisition', 'roi', 'revenue', 'learnings', 'scorecards', 'kpi_campaign', 'kpi_agency', 'kpi_workstream', 'kpi_channel', 'kpi_branch']) k where jsonb_typeof(marketing_report_rows(k) -> 'rows') <> 'array'), null, 'Every report runs');
select is((marketing_report_rows('activity_tracker', jsonb_build_object('campaign_id', pg_temp.g('c'))) ->> 'total')::int, 2, 'Reports follow the filter');
select is((marketing_export('activity_tracker', jsonb_build_object('campaign_id', pg_temp.g('c'))) ->> 'total')::int, 2, 'and so do exports');
select lives_ok($$ select marketing_final_report(pg_temp.g('c')) $$, 'The campaign report is ready before it closes');

-- Duplicates ------------------------------------------------------------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.keep('cc', marketing_duplicate_campaign(pg_temp.g('c'), jsonb_build_object('name', 'Diwali next year', 'start', pg_temp.d(335))) ->> 'id') $$, 'Copy the campaign');
select is(pg_temp.look(format($$ select status || ' ' || coalesce(approved_budget, 0) || ' ' || (select count(*) || ' ' || count(*) filter (where approval_status = 'approved' or actual_start is not null) from marketing.activities where campaign_id = c.id) || ' ' || (select count(*) from marketing.expenses where campaign_id = c.id) || ' ' || (select count(*) from marketing.attributions where campaign_id = c.id) from marketing.campaigns c where id = %L $$, pg_temp.g('cc'))), 'draft 0 3 0 0 0', 'with the plan and none of the results, approvals or spending');
select is(marketing_duplicate_activity(pg_temp.g('s'), array[pg_temp.g('andheri'), pg_temp.g('ahmedabad')]), 2, 'Copy the decoration for two more stores');

-- Import ----------------------------------------------------------------------------------------------------------------------------------------------------
select is((select jsonb_agg(e -> 'row') from jsonb_array_elements(marketing_import_activities(pg_temp.g('cc'), null, jsonb_build_array(jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Teaser', 'owner', 'Doer', 'due_date', '2027-10-01', 'quantity', '2'), jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Offer', 'owner', 'Nobody', 'due_date', 'soon', 'quantity', '-1'))) -> 'errors') e), '[2]'::jsonb, 'An import lists its problems by row');
select is((marketing_import_activities(pg_temp.g('cc'), null, jsonb_build_array(jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Teaser'), jsonb_build_object('activity', '')), true) ->> 'created')::int, 0, 'One bad row and nothing is written');
select is((marketing_import_activities(pg_temp.g('cc'), null, jsonb_build_array(jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Teaser', 'deliverable', 'Image', 'owner', 'MT-Doer'), jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Teaser', 'deliverable', 'Video', 'quantity', 2)), true) - 'errors')::text, '{"rows": 2, "created": 2, "deliverables": 2}', 'Two rows of one activity make one activity with two deliverables');
select is((marketing_import_activities(pg_temp.g('cc'), null, jsonb_build_array(jsonb_build_object('main_activity', 'WhatsApp', 'activity', 'Teaser')), true) ->> 'created')::int, 0, 'The same sheet twice adds nothing');

-- Meetings and tasks ---------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Cmo');
select pg_temp.mk('mt', 'meeting', jsonb_build_object('name', 'Weekly Marketing Execution Review', 'recurrence', 'weekly', 'starts_at', '2026-12-14T11:00:00+05:30', 'participant_ids', jsonb_build_array(pg_temp.pid('Planner'), pg_temp.pid('Doer')), 'open_decisions', 'Choose the venue'));
select pg_temp.mk('ma', 'meeting_action', jsonb_build_object('meeting_id', pg_temp.g('mt'), 'title', 'Send the venue list', 'owner_id', pg_temp.pid('Doer'), 'due_on', pg_temp.d(2)));
select lives_ok($$ select pg_temp.keep('task', marketing_action_task(pg_temp.g('ma'))::text) $$, 'An action becomes a task');
select is(marketing_action_task(pg_temp.g('ma')), pg_temp.g('task'), 'once');
select is(pg_temp.look($$ select count(*) from task_instances where title = 'Send the venue list' $$), '1', 'in Tasks');
select pg_temp.keep('mt2', marketing_meeting_next(pg_temp.g('mt'))::text);
select is(marketing_meeting_next(pg_temp.g('mt')), pg_temp.g('mt2'), 'The next meeting is made once');
select is(pg_temp.look(format($$ select to_char(starts_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' ' || open_decisions from marketing.meetings where id = %L $$, pg_temp.g('mt2'))), '2026-12-21 11:00 Choose the venue', 'a week later with the open decision');
select ok(jsonb_array_length(marketing_calendar(pg_temp.d(-40), pg_temp.d(60))) > 5, 'The calendar shows it all');

-- Scorecard -------------------------------------------------------------------------------------------------------------------------------------------------------------
select is(marketing_scorecard(pg_temp.agency('Harisha'), pg_temp.d(-5)) -> 'calculated' ->> 'delivery', '0.0', 'Nothing accepted yet: delivery is 0 of 4');
select is(marketing_scorecard(pg_temp.agency('RUNO'), pg_temp.d(-5)) ->> 'total', null, 'An agency without work has no score, not zero');
select throws_ok($$ select marketing_scorecard_save(pg_temp.agency('Harisha'), pg_temp.d(-5), '{"quality":{"score":4}}', 'good', null) $$, '22023', 'Write the reason for every rating', 'A rating needs a remark');
select lives_ok($$ select marketing_scorecard_save(pg_temp.agency('Harisha'), pg_temp.d(-5), '{"quality":{"score":4,"remark":"Clean set-up"}}', 'needs_improvement', 'Late', true) $$, 'The CMO approves it');
select throws_ok($$ select marketing_scorecard_save(pg_temp.agency('Harisha'), pg_temp.d(-5), '{}', 'good', null) $$, '42501', 'This scorecard is approved', 'and it stays');

-- Reminders ----------------------------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Super');
select throws_ok($$ select marketing_save_settings(1, '{"scorecard_weights":{"delivery":50}}') $$, '22023', 'The weights add up to 50, not 100', 'Weights add up to 100');
select lives_ok($$ select marketing_save_settings(1, jsonb_build_object('reminders_enabled', true, 'mis_profile_id', pg_temp.pid('Mis'), 'cmo_profile_id', pg_temp.pid('Cmo'))) $$, 'Switch reminders on');
select throws_ok($$ select marketing_save_settings(2, jsonb_build_object('mis_profile_id', pg_temp.pid('NoAccess'))) $$, '22023', null, 'Nobody without Marketing is escalated to');
reset role;
-- Since 0578 the job sends one short message a day to each person; that test has the details.
select pg_temp.keep('run', marketing.run_reminders((pg_temp.d(0) || ' 10:00')::timestamp at time zone 'Asia/Kolkata')::text);
select ok((select (v::jsonb ->> 'alerts')::int from kept where k = 'run') > 0, 'The job sends alerts');
select is((marketing.run_reminders((pg_temp.d(0) || ' 11:00')::timestamp at time zone 'Asia/Kolkata') ->> 'alerts')::int, 0, 'Running it again sends nothing twice');
select is((select count(*)::int from notifications n join fixture f on f.profile_id = n.user_profile_id where n.source_module = 'marketing' and f.name in ('NoAccess', 'Inactive', 'Outsider')), 0, 'Nobody without access is told anything');
select is((select count(*)::int from notifications where source_module = 'marketing' and (link_url is null or link_url not like '/marketing/%')), 0, 'Every alert links to its record');
select is(pg_temp.look($$ select string_agg(key, ',' order by key) from marketing.kpis where tenant_id = pg_temp.g('company') and aggregation = 'sum' and target_direction = 'lower' $$), 'calls_not_connected,calls_pending,messages_failed,not_interested,opt_outs,platform_spend', 'Failures and costs count as better when lower');
select * from finish();
rollback;
