-- Marketing (0573-0576): the whole Women's Day campaign, from a plan without agency details to the closed final report.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
\ir helpers/marketing_fixture.psql
select no_plan();

set local role authenticated;
select pg_temp.login('Planner');

-- Step 1: the campaign and its main activities, with nothing known from the agencies yet ---------------------------------
select lives_ok($$ select pg_temp.mk('c', 'campaign', jsonb_build_object('name', 'Women''s Day Campaign', 'brand_id', pg_temp.lookup_id('brand', 'mk_jewels'),
  'proposed_start', pg_temp.d(-20), 'proposed_end', pg_temp.d(10), 'owner_id', pg_temp.pid('Planner'), 'accountable_id', pg_temp.pid('Cmo'), 'proposed_budget', 500000,
  'branch_ids', jsonb_build_array(pg_temp.g('bandra'), pg_temp.g('andheri')))) $$, 'Step 1: create the campaign');
select matches(pg_temp.look($$ select ref from marketing.campaigns where name = 'Women''s Day Campaign' $$), '^MKT-\d{4}-0001$', 'It gets its own reference');
select lives_ok($$ select pg_temp.mk('m_inf', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Influencer Marketing', 'workstream_id', pg_temp.stream('influencer'), 'owner_id', pg_temp.pid('Planner'), 'sort_order', 1)) $$, 'Main activity: influencers');
select lives_ok($$ select pg_temp.mk('m_' || w, 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', n, 'workstream_id', pg_temp.stream(w))) from (values ('social_media', 'Instagram Marketing'), ('digital', 'Performance Marketing'), ('retail_footfall', 'Store Decoration'), ('in_store_events', 'In-Store Event'), ('whatsapp_calling', 'WhatsApp Marketing'), ('outdoor', 'Outdoor Advertising')) x(w, n) $$, 'and the other six, without scope, budget or quantities');
select is(public.marketing_activities(jsonb_build_object('campaign_id', pg_temp.g('c'))) ->> 'total', '7', 'All seven main activities are visible');
select is(pg_temp.look($$ select l.code from marketing.activities a join marketing.lookups l on l.id = a.channel_id where a.name = 'Outdoor Advertising' $$), 'offline', 'Outdoor advertising is offline marketing');
select is(public.marketing_campaign(pg_temp.g('c')) -> 'counts' ->> 'completion_pct', null, 'A campaign waiting for scope has no completion percentage, not 100');
select is(public.marketing_campaign(pg_temp.g('c')) -> 'counts' ->> 'scope_pending', '7', 'and shows seven activities still to plan');

select throws_ok($$ select marketing_request_approval('campaign_plan', 'campaign', pg_temp.g('c')) $$, '22023', 'Still to add before approval: the objective, a KPI target', 'A plan without an objective or a target is not sent for approval, and says all that is missing');
select marketing_save('campaign', pg_temp.g('c'), pg_temp.ver('campaigns', pg_temp.g('c')), '{"objective":"Bring 200 women into the stores","proposition":"A gift for every visitor"}');
select throws_ok($$ select marketing_request_approval('campaign_plan', 'campaign', pg_temp.g('c')) $$, '22023', 'Still to add before approval: a KPI target', 'nor without a KPI target');
select pg_temp.mk('t1', 'kpi_target', jsonb_build_object('campaign_id', pg_temp.g('c'), 'kpi_id', pg_temp.kpi('enquiries'), 'target', 200));
select throws_ok($$ select pg_temp.camp('c', 'go_live') $$, '22023', 'The campaign plan has to be approved before it goes live', 'It cannot go live unapproved');
select lives_ok($$ select pg_temp.keep('apr', marketing_request_approval('campaign_plan', 'campaign', pg_temp.g('c'))::text) $$, 'Send the plan for approval');
select is(pg_temp.look($$ select (payload ->> 'budget') || ' ' || (payload -> 'kpi_targets' ->> 'Enquiries') || ' ' || jsonb_array_length(payload -> 'main_activities') from marketing.approvals order by requested_at limit 1 $$), '500000.00 200.0000 7', 'The approver gets the budget, the target and the main activities to read');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), pg_temp.ver('campaigns', pg_temp.g('c')), '{"proposed_budget":900000}') $$, '42501', null, 'A plan waiting for approval is locked');
select throws_ok($$ select marketing_decide(pg_temp.g('apr'), 'approved') $$, '42501', null, 'The planner cannot approve the plan');
select pg_temp.login('Cmo');
select is(marketing_list('approval', '{"mine":true}') ->> 'total', '1', 'It waits for the CMO');
select throws_ok($$ select marketing_decide(pg_temp.g('apr'), 'rejected') $$, '22023', 'Write the reason', 'A rejection needs a reason');
select lives_ok($$ select marketing_decide(pg_temp.g('apr'), 'approved', 'Go ahead') $$, 'The CMO approves');
select throws_ok($$ select marketing_decide(pg_temp.g('apr'), 'rejected', 'Changed my mind') $$, 'PT409', null, 'and it is decided once');
select is(pg_temp.look(format($$ select status || ':' || approved_budget::int || ':' || original_budget::int from marketing.campaigns where id = %L $$, pg_temp.g('c'))), 'approved:500000:500000', 'The plan and budget are approved');

-- Steps 2-3: the agency and when its plan is due --------------------------------------------------------------------------
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.mk('asg', 'assignment', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('m_inf'), 'agency_id', pg_temp.agency('Barcode Entertainment'), 'internal_owner_id', pg_temp.pid('Doer'), 'proposal_requested_on', pg_temp.d(-19), 'proposal_due_on', pg_temp.d(-15))) $$, 'Step 2-3: assign Barcode with a due date');
select is(pg_temp.look(format($$ select scope_status from marketing.activities where id = %L $$, pg_temp.g('m_inf'))), 'awaiting_proposal', 'The main activity waits for the proposal');
select is(marketing_report_rows('pending_plans') -> 'rows' -> 0 ->> 'days_pending', '19', 'The pending plan report counts the days');
select is(marketing_report_rows('pending_plans') -> 'rows' -> 0 ->> 'overdue', 'true', 'and shows it late');

-- Steps 4-6: the proposal with three influencers --------------------------------------------------------------------------
select lives_ok($$ select pg_temp.mk('p', 'proposal', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('m_inf'), 'agency_id', pg_temp.agency('Barcode Entertainment'), 'title', 'Three influencers', 'submitted_on', pg_temp.d(-14))) $$, 'Step 4: record the proposal');
select pg_temp.mk('i' || n, 'influencer', jsonb_build_object('name', 'Influencer ' || n, 'instagram_handle', '@Influencer_' || n)) from generate_series(1, 3) n;
select is(pg_temp.look($$ select instagram_handle from marketing.influencers where name = 'Influencer 1' $$), 'influencer_1', 'Handles are kept in one form');
select throws_ok($$ select pg_temp.mk('dup', 'influencer', '{"name":"Same person","instagram_handle":"INFLUENCER_1"}') $$, '23505', null, 'so a repeat collaboration cannot duplicate the profile');
select lives_ok($$ select pg_temp.mk('pi' || n || k, 'proposal_item', jsonb_build_object('proposal_id', pg_temp.g('p'), 'group_name', 'Influencer ' || n, 'deliverable', d, 'quantity', q, 'unit', u, 'amount', a, 'due_on', pg_temp.d(-2 - n), 'influencer_id', pg_temp.g('i' || n), 'sort_order', n * 10))
  from generate_series(1, 3) n, (values (1, 'Collaboration reel', 2, 'reel', 40000), (2, 'Instagram story', 3, 'story', 10000)) x(k, d, q, u, a) $$, 'Step 5: three influencers with their deliverables');
select throws_ok($$ select marketing_proposal_action(pg_temp.g('p'), pg_temp.ver('proposals', pg_temp.g('p')), 'convert') $$, '22023', 'Only an approved proposal becomes activities', 'An unapproved proposal makes nothing');
select pg_temp.keep('apr2', marketing_request_approval('agency_proposal', 'proposal', pg_temp.g('p'))::text);
select pg_temp.login('Cmo');
select lives_ok($$ select marketing_decide(pg_temp.g('apr2'), 'approved') $$, 'Step 6: scope, commercials and dates are approved');
select pg_temp.login('Planner');
select is(marketing_proposal_action(pg_temp.g('p'), pg_temp.ver('proposals', pg_temp.g('p')), 'convert') ->> 'created', '3', 'It becomes three activities');
select is(marketing_proposal_action(pg_temp.g('p'), pg_temp.ver('proposals', pg_temp.g('p')), 'convert') ->> 'already_converted', 'true', 'Processing it again makes none');
select is(pg_temp.look(format($$ select count(*) from marketing.activities where parent_id = %L $$, pg_temp.g('m_inf'))), '3', 'so there are still three');
select is(pg_temp.look(format($$ select count(*) from marketing.collaborations where campaign_id = %L and commercial_status = 'approved' and approved_commercial = 50000 $$, pg_temp.g('c'))), '3', 'each with its influencer and approved commercial');
select pg_temp.keep('a' || n, pg_temp.look(format($$ select id from marketing.activities where parent_id = %L and name = 'Influencer %s' $$, pg_temp.g('m_inf'), n))) from generate_series(1, 3) n;
select is(pg_temp.look(format($$ select approval_status || ':' || scope_status || ':' || approved_budget::int from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'approved:approved:50000', 'and is approved for execution');
select throws_ok($$ select pg_temp.mk('x', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('a1'), 'name', 'Extra reel')) $$, '42501', null, 'Nobody adds to an approved scope silently');
select throws_ok($$ select marketing_save('deliverable', (select (d ->> 'id')::uuid from jsonb_array_elements(marketing_activity(pg_temp.g('a1')) -> 'deliverables') d limit 1), 1, '{"approved_qty":1}') $$, '42501', null, 'nor lowers an approved quantity');
select throws_ok($$ select marketing_save('activity', pg_temp.g('a1'), pg_temp.ver('activities', pg_temp.g('a1')), jsonb_build_object('planned_end', pg_temp.d(30))) $$, '42501', null, 'nor moves an approved deadline');

-- A later version of the proposal adds to what exists -----------------------------------------------------------------------
select pg_temp.keep('p2', marketing_proposal_action(pg_temp.g('p'), pg_temp.ver('proposals', pg_temp.g('p')), 'new_version', 'One more story each') ->> 'new_id');
select marketing_save('proposal_item', id::uuid, null, '{"quantity":4}') from (select x ->> 'id' as id from jsonb_array_elements(marketing_list('proposal_item', jsonb_build_object('proposal_id', pg_temp.g('p2'))) -> 'rows') x where x ->> 'deliverable' = 'Instagram story' and x ->> 'group_name' = 'Influencer 3') y;
select pg_temp.keep('apr3', marketing_request_approval('agency_proposal', 'proposal', pg_temp.g('p2'))::text);
select pg_temp.login('Cmo'); select marketing_decide(pg_temp.g('apr3'), 'approved'); select pg_temp.login('Planner');
select is(marketing_proposal_action(pg_temp.g('p2'), pg_temp.ver('proposals', pg_temp.g('p2')), 'convert') - 'approved', '{"created":0,"changed":1,"already_converted":false}'::jsonb, 'Version 2 changes one activity and repeats none');
select is(pg_temp.look(format($$ select approved_qty::int || ' was ' || original_qty::int from marketing.deliverables where activity_id = %L and name = 'Instagram story' $$, pg_temp.g('a3'))), '4 was 3', 'The original quantity is kept beside the new one');
select is(pg_temp.look(format($$ select count(*) from marketing.scope_versions where activity_id = %L $$, pg_temp.g('a3'))), '2', 'as two scope versions');

-- Step 7: execution ----------------------------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.camp('c', 'go_live', jsonb_build_object('date', pg_temp.d(-18))) $$, 'Step 7: the campaign goes live');
select pg_temp.login('Doer');
select is((select count(*) from jsonb_array_elements(marketing_campaign(pg_temp.g('c')) -> 'activities'))::int, 3, 'The internal owner sees their own three activities');
select is(marketing_campaign(pg_temp.g('c')) -> 'money', 'null'::jsonb, 'and no money');
select lives_ok($$ select pg_temp.act('a' || n, 'start', jsonb_build_object('actual_start', pg_temp.d(-12))) from generate_series(1, 3) n $$, 'They start the work');
select is(marketing_activities('{"state":"overdue"}') ->> 'total', '3', 'Three are overdue');
select is(marketing_activities('{"state":"in_progress"}') ->> 'total', '3', 'and in progress at the same time');
select throws_ok($$ select pg_temp.act('a1', 'block') $$, '22023', 'Write what is blocking it', 'A blocker is named');
select lives_ok($$ select pg_temp.act('a1', 'block', '{"note":"Influencer is ill"}') $$, 'Mark blocked');
select lives_ok($$ select pg_temp.act('a1', 'unblock') $$, 'and unblock');
select is(pg_temp.look(format($$ select execution_status from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'in_progress', 'returns to where it was');

-- Steps 8-10: the completion report ------------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.keep('r1', marketing_report_open(pg_temp.g('a1'), 'completion')::text) $$, 'Step 8: Mark as completed opens the report');
select is(marketing_report_open(pg_temp.g('a1'), 'completion'), pg_temp.g('r1'), 'and opens the same one again');
select matches(marketing_report(pg_temp.g('r1')) ->> 'template', '^Influencer collaboration', 'with the influencer template');
select is(pg_temp.look(format($$ select execution_status from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'in_progress', 'Opening it does not complete the activity');
select throws_ok($$ select pg_temp.rep('r1', 'submit') $$, '22023', null, 'An empty report is refused');
select throws_ok($$ select pg_temp.repsave('r1', '{"data":{"nonsense":1}}') $$, '22023', null, 'Only the template''s questions are answered');
select throws_ok($$ select pg_temp.repsave('r1', '{"fields":{"mis_remarks":"Fine"}}') $$, '42501', null, 'The owner cannot write MIS remarks');
select lives_ok($$ select pg_temp.repsave('r1', jsonb_build_object('fields', jsonb_build_object('execution_summary', 'Reels and stories are live', 'completed_on', pg_temp.d(-3), 'scope_fulfilled', false, 'quality_satisfactory', true),
  'lines', (select jsonb_agg(jsonb_build_object('deliverable_id', l ->> 'deliverable_id', 'delivered_qty', case when l ->> 'unit' = 'reel' then 1 else 3 end, 'completed_on', pg_temp.d(-3))) from jsonb_array_elements(marketing_report(pg_temp.g('r1')) -> 'lines') l),
  'data', jsonb_build_object('published_content', jsonb_build_array(jsonb_build_object('type', 'Reel', 'link', 'https://instagram.com/reel/1'))))) $$, 'Fill it in');
select pg_temp.repsave('r1', '{"data":{"published_content":[{},{"type":"  "}]}}');
select ok((marketing_report(pg_temp.g('r1')) -> 'missing')::text ~ 'Published', 'An empty row does not fill a required table');
select pg_temp.repsave('r1', '{"data":{"published_content":[{"type":"Reel","link":"https://instagram.com/reel/1"}]}}');
select ok((marketing_report(pg_temp.g('r1')) -> 'missing')::text !~ 'Published', 'a real one does');
select ok(marketing_report(pg_temp.g('r1')) -> 'missing' @> '["Reason for the difference in \"Collaboration reel\"", "Proof of execution: 0 of 1 added"]', 'It asks for the variance reason and the proof');
select pg_temp.repsave('r1', jsonb_build_object('lines', (select jsonb_agg(l || '{"variance_reason":"Second reel not shot"}'::jsonb) from jsonb_array_elements(marketing_report(pg_temp.g('r1')) -> 'lines') l where l ->> 'unit' = 'reel')));
select lives_ok($$ select pg_temp.keep('e1', marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('a1'), 'url', 'https://instagram.com/reel/1', 'title', 'Reel'))::text) $$, 'Step 9: add the link as evidence');
select lives_ok($$ select pg_temp.keep('e2', marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('a1'), 'url', 'https://example.com/blurred', 'title', 'Story'))::text) $$, 'and a second file');
select lives_ok($$ select pg_temp.rep('r1', 'submit') $$, 'Submit');
select is(pg_temp.look(format($$ select execution_status from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'submitted', 'The activity is submitted, not completed');
select throws_ok($$ select pg_temp.repsave('r1', '{"fields":{"execution_summary":"Changed"}}') $$, '42501', null, 'A submitted report is locked for its writer');
select throws_ok($$ select pg_temp.rep('r1', 'mis_verify') $$, '42501', null, 'and cannot be verified by them');
select pg_temp.login('Mis');
select throws_ok($$ select pg_temp.rep('r1', 'mis_verify') $$, '22023', 'The internal owner verifies the work first', 'MIS waits for the internal owner');
select lives_ok($$ select pg_temp.rep('r1', 'request_corrections', '{"note":"Second reel link is missing"}') $$, 'MIS asks for a correction');
select is(pg_temp.look(format($$ select status || ':' || revision from marketing.reports where id = %L $$, pg_temp.g('r1'))), 'corrections_required:2', 'as revision 2');
select pg_temp.login('Doer');
select is((select count(*) from notifications where title = 'Report needs corrections')::int, 1, 'The owner is told');
select lives_ok($$ select pg_temp.rep('r1', 'submit') $$, 'Resubmit');
select is(pg_temp.look(format($$ select status from marketing.reports where id = %L $$, pg_temp.g('r1'))), 'resubmitted', 'as resubmitted');
select throws_ok($$ select pg_temp.rep('r1', 'owner_verify', jsonb_build_object('lines', (select jsonb_agg(jsonb_build_object('deliverable_id', l ->> 'deliverable_id', 'accepted_qty', 9)) from jsonb_array_elements(marketing_report(pg_temp.g('r1')) -> 'lines') l))) $$, '22023', null, 'Nobody accepts more than was delivered');
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.rep('r1', 'owner_verify', jsonb_build_object('note', 'Checked on Instagram', 'lines', (select jsonb_agg(jsonb_build_object('deliverable_id', l ->> 'deliverable_id', 'accepted_qty', l -> 'delivered_qty')) from jsonb_array_elements(marketing_report(pg_temp.g('r1')) -> 'lines') l))) $$, 'The internal side accepts the quantities');
select pg_temp.login('Mis');
select throws_ok($$ select pg_temp.rep('r1', 'mis_verify') $$, '22023', 'Accept or reject the evidence first', 'Evidence is reviewed first');
select throws_ok($$ select marketing_evidence_review(array[pg_temp.g('e2')], 'rejected') $$, '22023', 'Write why it is rejected', 'A rejection says why');
select is(marketing_evidence_review(array[pg_temp.g('e1')], 'accepted') + marketing_evidence_review(array[pg_temp.g('e2')], 'rejected', 'Blurred'), 2, 'One accepted, one rejected');
select lives_ok($$ select pg_temp.rep('r1', 'mis_verify', '{"note":"Figures match"}') $$, 'Step 10: MIS verifies');
select is(pg_temp.look(format($$ select execution_status || ':' || performance_status || ':' || actual_end from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'completed:not_due:' || pg_temp.d(-3), 'Execution is completed while performance stays open');
select is(pg_temp.look(format($$ select string_agg(approved_qty::int || '/' || delivered_qty::int || '/' || accepted_qty::int, ' ' order by name) from marketing.deliverables where activity_id = %L $$, pg_temp.g('a1'))), '2/1/1 3/3/3', 'Planned, delivered and accepted are separate');
select is(pg_temp.look(format($$ select string_agg(label || ' ' || (due_on - %L::date), ', ' order by due_on) from marketing.performance_checkpoints where activity_id = %L $$, pg_temp.d(-3), pg_temp.g('a1'))), '7-day report 7, 15-day report 15, 30-day report 30', 'Performance is due after 7, 15 and 30 days');

-- An approved report is history -------------------------------------------------------------------------------------------------
select throws_ok($$ select pg_temp.repsave('r1', '{"fields":{"mis_remarks":"Changed later"}}') $$, '42501', null, 'An approved report is not edited, even by MIS');
reset role;
select throws_ok(format($$ update marketing.reports set execution_summary = 'x' where id = %L $$, pg_temp.g('r1')), '42501', null, 'nor directly in the database');
select throws_ok(format($$ update marketing.report_lines set delivered_qty = 2 where report_id = %L $$, pg_temp.g('r1')), '42501', null, 'nor its quantities');
select throws_ok(format($$ delete from marketing.report_revisions where report_id = %L $$, pg_temp.g('r1')), '42501', 'Approved history cannot be changed', 'nor its earlier versions');
set local role authenticated;
select pg_temp.login('Mis');
select throws_ok($$ select pg_temp.rep('r1', 'reopen') $$, '22023', 'Write the reason for reopening', 'Reopening needs a reason');
select pg_temp.login('Doer');
select throws_ok($$ select pg_temp.rep('r1', 'reopen', '{"note":"I forgot something"}') $$, '42501', null, 'and a verifier');

-- A changed template leaves this report as it was -----------------------------------------------------------------------------------
select pg_temp.login('Super');
select pg_temp.keep('tp', pg_temp.look(format($$ select id from marketing.report_templates where tenant_id = %L and code = 'influencer' $$, pg_temp.g('company'))));
select marketing_save('report_template', pg_temp.g('tp'), pg_temp.ver('report_templates', pg_temp.g('tp')), '{"draft_schema":{"sections":[{"title":"New","stage":"completion","fields":[{"key":"brand_new","label":"Brand new","type":"text","required":true}]}]}}');
select is(marketing_template_publish(pg_temp.g('tp'), pg_temp.ver('report_templates', pg_temp.g('tp'))), 2, 'Publish version 2 of the template');
select ok(marketing_report(pg_temp.g('r1')) ->> 'template' like '%version 1', 'The old report still uses version 1');
select pg_temp.login('Doer');
select pg_temp.keep('r2', marketing_report_open(pg_temp.g('a2'), 'completion')::text);
select ok(marketing_report(pg_temp.g('r2')) ->> 'template' like '%version 2', 'A new report uses version 2');
select ok(marketing_report(pg_temp.g('r2')) -> 'missing' @> '["Brand new"]', 'and its new question is required');
select throws_ok(format($$ select marketing_template_publish(%L, 1) $$, pg_temp.g('tp')), '42501', null, 'Only Marketing Settings publishes templates');

-- Steps 11-13: performance after the measurement period -------------------------------------------------------------------------------
select pg_temp.keep('k7', marketing_activity(pg_temp.g('a1')) -> 'checkpoints' -> 0 ->> 'id'); select pg_temp.keep('k30', marketing_activity(pg_temp.g('a1')) -> 'checkpoints' -> 2 ->> 'id');
select lives_ok($$ select pg_temp.keep('f7', marketing_report_open(pg_temp.g('a1'), 'performance', pg_temp.g('k7'))::text) $$, 'Step 11: the 7-day report');
select ok((select bool_or(m like 'Reach%') from jsonb_array_elements_text(marketing_report(pg_temp.g('f7')) -> 'missing') m), 'asks for reach');
select pg_temp.repsave('f7', '{"kpis":[{"key":"reach","actual":10000},{"key":"views","actual":12000},{"key":"engagements","actual":800},{"key":"enquiries","actual":10}],"data":{"performance_assessment":"Good"}}');
select pg_temp.keep('e3', marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('a1'), 'category', 'insights', 'url', 'https://example.com/insights7'))::text);
select lives_ok($$ select pg_temp.rep('f7', 'submit') $$, 'Step 12: submitted');
select is((select k ->> 'actual' from jsonb_array_elements(marketing_activity(pg_temp.g('a1')) -> 'kpis') k where k ->> 'key' = 'enquiries'), null, 'An unverified figure is not counted');
select is((select k ->> 'unverified' from jsonb_array_elements(marketing_activity(pg_temp.g('a1')) -> 'kpis') k where k ->> 'key' = 'enquiries'), '1', 'but is shown as waiting');
select pg_temp.login('Mis');
select lives_ok($$ select pg_temp.rep('f7', 'mis_verify') $$, 'Step 13: MIS verifies it');
select is(pg_temp.look(format($$ select performance_status from marketing.activities where id = %L $$, pg_temp.g('a1'))), 'partial', 'Partially reported');
select pg_temp.login('Doer');
select pg_temp.keep('f30', marketing_report_open(pg_temp.g('a1'), 'performance', pg_temp.g('k30'))::text);
select pg_temp.repsave('f30', '{"kpis":[{"key":"reach","actual":15000},{"key":"views","actual":21000},{"key":"engagements","actual":1500},{"key":"enquiries","actual":25}],"data":{"performance_assessment":"Good"}}');
select pg_temp.rep('f30', 'submit');
select pg_temp.login('Mis'); select pg_temp.rep('f30', 'mis_verify');
select is((select (k ->> 'actual')::numeric from jsonb_array_elements(marketing_activity(pg_temp.g('a1')) -> 'kpis') k where k ->> 'key' = 'enquiries'), 25::numeric, 'The 30-day figure counts alone: 25, not 10 + 25');
select is((select (k ->> 'actual')::numeric from jsonb_array_elements(marketing_activity(pg_temp.g('a1')) -> 'kpis') k where k ->> 'key' = 'engagement_rate'), 10::numeric, 'Engagement rate is 1,500 / 15,000');
select is(pg_temp.look(format($$ select a.performance_status || ':' || string_agg(distinct r.status, ',') from marketing.activities a join marketing.reports r on r.activity_id = a.id where a.id = %L group by a.performance_status $$, pg_temp.g('a1'))), 'final:finalised', 'The final report finalises the activity''s reports');
select is(pg_temp.look(format($$ select count(*) from marketing.kpi_measurements m join marketing.reports r on r.id = m.report_id where r.activity_id = %L and m.kpi_id = %L $$, pg_temp.g('a1'), pg_temp.kpi('reach'))), '2', 'Both snapshots are kept');

-- Steps 14-16: consolidation -----------------------------------------------------------------------------------------------------------
select pg_temp.login('Doer');
select pg_temp.repsave('r2', jsonb_build_object('fields', jsonb_build_object('execution_summary', 'All live', 'completed_on', pg_temp.d(-4), 'scope_fulfilled', true, 'quality_satisfactory', true), 'data', '{"brand_new":"yes"}'::jsonb,
  'lines', (select jsonb_agg(jsonb_build_object('deliverable_id', l ->> 'deliverable_id', 'delivered_qty', l -> 'approved_qty')) from jsonb_array_elements(marketing_report(pg_temp.g('r2')) -> 'lines') l)));
select pg_temp.keep('e4', marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('a2'), 'url', 'https://instagram.com/reel/2'))::text);
select pg_temp.rep('r2', 'submit');
select pg_temp.login('Planner');
select pg_temp.rep('r2', 'owner_verify', jsonb_build_object('lines', (select jsonb_agg(jsonb_build_object('deliverable_id', l ->> 'deliverable_id', 'accepted_qty', l -> 'delivered_qty')) from jsonb_array_elements(marketing_report(pg_temp.g('r2')) -> 'lines') l)));
select pg_temp.login('Mis'); select marketing_evidence_review(array[pg_temp.g('e4')], 'accepted'); select pg_temp.rep('r2', 'mis_verify');
select is(marketing_activity(pg_temp.g('m_inf')) -> 'consolidated' -> 'counts' ->> 'completion_pct', '66.7', 'Step 14: the Influencer Marketing report is put together: 2 of 3');
select is((select d - 'unit' from jsonb_array_elements(marketing_activity(pg_temp.g('m_inf')) -> 'consolidated' -> 'deliverables') d where d ->> 'name' = 'Collaboration reel'), '{"name":"Collaboration reel","approved":6.00,"delivered":3.00,"accepted":3.00,"rejected":0.00}'::jsonb, 'with its quantities added up');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'activities' ->> 'approved', '3', 'Step 16: the dashboard counts three activities, not their headings');
select is(marketing_dashboard(jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'agencies' ->> 'deliverables_completed', '9.00', 'and nine accepted agency deliverables');

-- Step 17: closing with an exception ------------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select throws_ok($$ select pg_temp.camp('c', 'complete_execution') $$, '22023', null, 'Open work is not ignored');
select lives_ok($$ select pg_temp.act('a3', 'cancel', '{"note":"Influencer withdrew"}') $$, 'Cancel what will not happen');
select lives_ok($$ select pg_temp.camp('c', 'complete_execution', '{"note":"Offline part moved to next month"}') $$, 'Complete the execution with the exception written down');
select is(pg_temp.look(format($$ select status from marketing.campaigns where id = %L $$, pg_temp.g('c'))), 'awaiting_performance', 'It waits for performance, and is not closed');
select throws_ok($$ select marketing_request_approval('campaign_closure', 'campaign', pg_temp.g('c')) $$, '22023', null, 'Closing with open reports needs the exceptions');
select pg_temp.keep('apr9', marketing_request_approval('campaign_closure', 'campaign', pg_temp.g('c'), '{}', 'Influencer 2 insights never came')::text);
select pg_temp.login('Cmo');
select lives_ok($$ select marketing_decide(pg_temp.g('apr9'), 'approved') $$, 'Step 17: the CMO closes the campaign');
select is(marketing_final_report(pg_temp.g('c')) ->> 'exceptions', 'Influencer 2 insights never came', 'The final report keeps the exception');
select is((marketing_final_report(pg_temp.g('c')) -> 'kpis' -> 0 ->> 'target')::numeric, 200::numeric, 'and the campaign target beside the result');
select throws_ok($$ select pg_temp.rep('r1', 'reopen', '{"note":"After closing"}') $$, '42501', null, 'A closed campaign''s reports cannot change');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), pg_temp.ver('campaigns', pg_temp.g('c')), '{"learnings":"x"}') $$, '42501', null, 'nor the campaign');
reset role;
select throws_ok(format($$ update marketing.final_reports set snapshot = '{}' where campaign_id = %L $$, pg_temp.g('c')), '42501', 'Approved history cannot be changed', 'nor the final report');
set local role authenticated;
select pg_temp.login('Cmo');
select throws_ok($$ select pg_temp.camp('c', 'reopen') $$, '22023', 'Write the reason for reopening', 'Reopening a campaign needs a reason');
select lives_ok($$ select pg_temp.camp('c', 'reopen', '{"note":"Insights arrived"}') $$, 'and is possible');
select is((marketing_final_report(pg_temp.g('c'), 1) ->> 'version_no'), '1', 'Version 1 of the final report stays');

-- The trail ------------------------------------------------------------------------------------------------------------------------------------
-- An activity above the planner's own limit goes to an approver.
select pg_temp.login('Planner');
select pg_temp.mk('own', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Gift hampers', 'workstream_id', pg_temp.stream('retail_footfall'), 'owner_id', pg_temp.pid('Doer'), 'planned_end', pg_temp.d(5), 'budget', 90000));
select throws_ok($$ select marketing_request_approval('activity_plan', 'activity', pg_temp.g('own')) $$, '22023', 'Add at least one deliverable to "Gift hampers" first', 'An activity without deliverables is not sent for approval');
select pg_temp.mk('own_d', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('own'), 'name', 'Hamper', 'approved_qty', 60, 'unit', 'piece'));
select throws_ok($$ select pg_temp.act('own', 'approve') $$, '42501', 'An approver has to approve this activity', 'The planner cannot approve it');
select lives_ok($$ select pg_temp.keep('own_apr', marketing_request_approval('activity_plan', 'activity', pg_temp.g('own'))::text) $$, 'and sends it to an approver');
select throws_ok($$ select marketing_request_approval('activity_plan', 'activity', pg_temp.g('own')) $$, '23505', null, 'once');
select marketing_save('deliverable', pg_temp.g('own_d'), pg_temp.ver('deliverables', pg_temp.g('own_d')), '{"approved_qty":80}');
select pg_temp.login('Cmo');
select throws_ok($$ select marketing_decide(pg_temp.g('own_apr'), 'approved') $$, '22023', 'The activity changed after it was sent. Send it back and ask again.', 'What changed after it was sent is never approved unseen');
select pg_temp.login('Planner');
select marketing_save('deliverable', pg_temp.g('own_d'), pg_temp.ver('deliverables', pg_temp.g('own_d')), '{"approved_qty":60}');
select pg_temp.login('Cmo');
select lives_ok($$ select marketing_decide(pg_temp.g('own_apr'), 'approved') $$, 'The same plan is approved');
select is(pg_temp.look(format('select approval_status || approved_budget from marketing.activities where id = %L', pg_temp.g('own'))), 'approved90000.00', 'and its budget is fixed');

reset role;
select ok((select count(distinct action) from audit_logs where module = 'marketing' and tenant_id = pg_temp.g('company')) >= 25, 'Every kind of change is in the audit log');
select is((select count(*) from audit_logs where module = 'marketing' and tenant_id = pg_temp.g('company') and actor_user_id is null)::int, 0, 'with who did it');
select * from finish();
rollback;
