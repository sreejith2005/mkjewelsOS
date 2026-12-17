-- Marketing (0573-0576): who may see and do what. Every refusal here is the database's, whatever a screen shows.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
\ir helpers/marketing_fixture.psql
select no_plan();

-- Nothing is open by itself ------------------------------------------------------------------------------------------------
select is((select count(*)::int from pg_tables where schemaname = 'marketing' and not rowsecurity), 0, 'Every table has row level security');
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'marketing' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')), 0, 'and no table is granted to anyone');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'marketing'::regnamespace and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))), 0, 'Internal functions cannot be called');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'marketing\_%' and has_function_privilege('anon', p.oid, 'execute')), 0, 'Nothing is open before signing in');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%schedule_marketing_jobs' and has_function_privilege('authenticated', p.oid, 'execute')), 0, 'Staff cannot start or stop the job');
select is((select count(*)::int from pg_proc p where p.pronamespace in ('public'::regnamespace, 'marketing'::regnamespace) and p.prosecdef and (p.proname like 'marketing\_%' or p.pronamespace = 'marketing'::regnamespace) and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')), 0, 'Every privileged function pins its search path');
select is((select public from storage.buckets where id = 'marketing-evidence'), false, 'Evidence files are private');

-- Data ----------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('Planner');
select pg_temp.mk('c', 'campaign', jsonb_build_object('name', 'Mumbai stores', 'brand_id', pg_temp.lookup_id('brand', 'mk_jewels'), 'proposed_start', pg_temp.d(-5), 'proposed_end', pg_temp.d(20), 'owner_id', pg_temp.pid('Planner'), 'proposed_budget', 100000, 'objective', 'x', 'branch_ids', jsonb_build_array(pg_temp.g('bandra'), pg_temp.g('andheri'))));
select pg_temp.mk('cj', 'campaign', jsonb_build_object('name', 'Jewelista fair', 'brand_id', pg_temp.lookup_id('brand', 'jewelista'), 'proposed_start', pg_temp.d(-5), 'proposed_end', pg_temp.d(20), 'branch_ids', jsonb_build_array(pg_temp.g('ahmedabad'))));
select pg_temp.mk('ab', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Bandra window', 'workstream_id', pg_temp.stream('retail_footfall'), 'branch_id', pg_temp.g('bandra'), 'owner_id', pg_temp.pid('Doer'), 'planned_end', pg_temp.d(3), 'budget', 0));
select pg_temp.mk('aa', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'name', 'Andheri window', 'workstream_id', pg_temp.stream('retail_footfall'), 'branch_id', pg_temp.g('andheri'), 'owner_id', pg_temp.pid('StoreAndheri'), 'planned_end', pg_temp.d(3), 'budget', 5000));
select pg_temp.mk('aj', 'activity', jsonb_build_object('campaign_id', pg_temp.g('cj'), 'name', 'Stall', 'workstream_id', pg_temp.stream('jewelista_exhibitions'), 'branch_id', pg_temp.g('ahmedabad')));
select pg_temp.mk('d', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('ab'), 'name', 'Window')); select pg_temp.mk('d2', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('aa'), 'name', 'Window'));

-- No section, no Marketing ------------------------------------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select marketing_bootstrap() $$, '42501', null, 'Not signed in');
select pg_temp.login('NoAccess');
select throws_ok($$ select marketing_bootstrap() $$, '42501', null, 'Signed in without the section');
select throws_ok($$ select marketing_activity(pg_temp.g('ab')) $$, '42501', null, 'by direct call too');
select throws_ok($$ select marketing_export('activity_tracker') $$, '42501', null, 'and no export');
select pg_temp.login('Inactive');
select throws_ok($$ select marketing_dashboard() $$, '42501', null, 'A resigned administrator is out');
reset role; set local role anon;
select throws_ok($$ select public.marketing_bootstrap() $$, '42501', null, 'Anonymous calls are refused');
select throws_ok($$ select * from marketing.campaigns $$, '42501', null, 'and tables do not answer');
reset role; set local role authenticated;
select pg_temp.login('Super');
select throws_ok($$ select * from marketing.campaigns $$, '42501', null, 'not even a Super Admin reads a table directly');
select throws_ok($$ insert into marketing.approvals (tenant_id) values (null) $$, '42501', null, 'or writes an approval into one');

-- Another company -------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Outsider');
select is(marketing_campaigns() ->> 'total', '0', 'Another company sees no campaign');
select throws_ok($$ select marketing_campaign(pg_temp.g('c')) $$, 'P0002', 'Campaign not found', 'nor opens one');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), null, '{"name":"Taken"}') $$, 'P0002', null, 'nor changes one');
select throws_ok($$ select marketing_save('campaign', null, null, jsonb_build_object('name', 'Mixed', 'brand_id', pg_temp.lookup_id('brand', 'mk_jewels'))) $$, '22023', null, 'nor uses another company''s lists');
select is(marketing_report_rows('summary_campaign', jsonb_build_object('campaign_id', pg_temp.g('c'))) -> 'rows', '[]'::jsonb, 'nor reports on it');

-- Own work only ---------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Doer');
select is(marketing_activities() ->> 'total', '1', 'A person on one activity sees that one');
select throws_ok($$ select marketing_activity(pg_temp.g('aa')) $$, 'P0002', null, 'not the next store''s, by its address');
select is(marketing_activity(pg_temp.g('ab')) -> 'activity' -> 'budget', null, 'without amounts');
select is(marketing_list('expense') ->> 'hidden', 'true', 'No expenses');
select is((select count(*)::int from jsonb_array_elements(marketing_list('agency', '{"q":"Barcode"}') -> 'rows') r where r ? 'monthly_retainer' or r ? 'commercials'), 0, 'An agency''s commercials are not sent');
select throws_ok($$ select marketing_save('activity', pg_temp.g('ab'), null, '{"name":"Mine now"}') $$, '42501', null, 'The owner does not replan the activity');
select throws_ok($$ select pg_temp.act('ab', 'approve') $$, '42501', null, 'or approve it');
select throws_ok($$ select marketing_save('campaign', null, null, '{"name":"My campaign"}') $$, '42501', null, 'or start campaigns');
select throws_ok($$ select marketing_save('lookup', null, null, '{"kind":"brand","name":"X","code":"x"}') $$, '42501', null, 'or change settings');
select throws_ok($$ select marketing_final_report(pg_temp.g('c')) $$, '42501', null, 'or read the campaign report');
select throws_ok($$ select marketing_scorecard(pg_temp.agency('Harisha'), current_date) $$, '42501', null, 'or agency scores');
select throws_ok($$ select marketing_export('activity_tracker') $$, '42501', null, 'or export');

-- A store manager sees their own store ----------------------------------------------------------------------------------------------------
select pg_temp.login('StoreBandra');
select is((select jsonb_agg(r -> 'name') from jsonb_array_elements(marketing_activities() -> 'rows') r), '["Bandra window"]'::jsonb, 'Bandra sees Bandra');
select pg_temp.login('StoreAndheri');
select is((select jsonb_agg(r -> 'name') from jsonb_array_elements(marketing_activities() -> 'rows') r), '["Andheri window"]'::jsonb, 'Andheri sees Andheri');
select is(marketing_campaigns() ->> 'total', '0', 'and no campaign plans');

-- A brand --------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Super');
select lives_ok($$ select marketing_save_brand_access(pg_temp.pid('Finance'), array[pg_temp.lookup_id('brand', 'jewelista')]) $$, 'Limit a person to Jewelista');
select pg_temp.login('Finance');
select is((select jsonb_agg(r -> 'name') from jsonb_array_elements(marketing_campaigns() -> 'rows') r), '["Jewelista fair"]'::jsonb, 'They see Jewelista only');
select throws_ok($$ select marketing_campaign(pg_temp.g('c')) $$, 'P0002', null, 'MK JEWELS is closed by its address too');
select throws_ok($$ select marketing_save('expense', null, null, jsonb_build_object('campaign_id', pg_temp.g('c'), 'description', 'x', 'incurred_amount', 1, 'incurred_on', pg_temp.d(0))) $$, 'P0002', null, 'and for expenses');

-- Protected columns, by any path -------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Super');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), null, '{"status":"live"}') $$, '22023', null, 'Status is not a field');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), null, '{"approved_budget":9999999}') $$, '22023', null, 'nor is the approved budget');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('c'), null, jsonb_build_object('tenant_id', pg_temp.g('outsider'))) $$, '22023', null, 'nor the company');
select throws_ok($$ select marketing_save('activity', pg_temp.g('ab'), null, '{"execution_status":"completed"}') $$, '22023', null, 'An activity is not completed by editing it');
select throws_ok($$ select marketing_list('agency', '{"name) or true --":"x"}') $$, '22023', null, 'Filters are names of columns and nothing else');
select is(marketing_list('agency', jsonb_build_object('q', ''' or true --')) ->> 'total', '0', 'A search is only text');
reset role;
select throws_ok(format($$ update marketing.campaigns set status = 'live' where id = %L $$, pg_temp.g('c')), '42501', null, 'The tables keep the rule when the functions are passed by');
select throws_ok(format($$ update marketing.activities set execution_status = 'completed', actual_end = current_date where id = %L $$, pg_temp.g('ab')), '42501', null, 'for activities too');
select throws_ok(format($$ insert into marketing.activities (tenant_id, campaign_id, parent_id, name) values (%L, %L, %L, 'x') $$, pg_temp.g('company'), pg_temp.g('cj'), pg_temp.g('ab')), '22023', null, 'and no child moves between campaigns');
set local role authenticated;

-- Work without an owner, or with one who cannot open Marketing -----------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select throws_ok($$ select marketing_save('activity', pg_temp.g('aj'), null, jsonb_build_object('owner_id', pg_temp.pid('NoAccess'))) $$, '22023', null, 'An owner must be able to open Marketing');
select pg_temp.login('Cmo');
select pg_temp.mk('dj', 'deliverable', jsonb_build_object('activity_id', pg_temp.g('aj'), 'name', 'Stall'));
select throws_ok($$ select pg_temp.act('aj', 'approve') $$, '22023', '"Stall" needs an internal owner and a deadline first', 'and there must be one');
select is((marketing_bulk_activities(array[pg_temp.g('ab'), pg_temp.g('aj')], 'approve') ->> 'done')::int, 1, 'In bulk the good ones go through');
select is(marketing_bulk_activities(array[pg_temp.g('aj')], 'approve') -> 'failed' -> 0 ->> 'ref', pg_temp.look(format($$ select ref from marketing.activities where id = %L $$, pg_temp.g('aj'))), 'and the others say which and why');

-- Two people at once -------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select marketing_save('campaign', pg_temp.g('cj'), 1, '{"description":"First"}');
select throws_ok($$ select marketing_save('campaign', pg_temp.g('cj'), 1, '{"description":"Second"}') $$, 'PT409', null, 'The second person is told, and overwrites nothing');

-- Evidence files ----------------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Doer');
select pg_temp.keep('path', pg_temp.g('company') || '/activity/' || pg_temp.g('ab') || '/' || gen_random_uuid() || '.jpg');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner_id, metadata) select 'marketing-evidence', v, auth.uid()::text, '{"mimetype":"image/jpeg","size":1000}' from kept where k = 'path' $$, 'Upload to your own activity');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner_id, metadata) values ('marketing-evidence', pg_temp.g('company') || '/activity/' || pg_temp.g('aa') || '/' || gen_random_uuid() || '.jpg', auth.uid()::text, '{}') $$, '42501', null, 'not to someone else''s');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner_id, metadata) values ('marketing-evidence', pg_temp.g('company') || '/activity/' || pg_temp.g('ab') || '/../../x.html', auth.uid()::text, '{}') $$, '42501', null, 'nor outside the folder');
select throws_ok($$ select marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('ab'), 'storage_path', pg_temp.g('company') || '/activity/' || pg_temp.g('ab') || '/' || gen_random_uuid() || '.jpg')) $$, '22023', 'Upload the file first', 'Evidence needs its file');
select lives_ok($$ select pg_temp.keep('ev', marketing_evidence_add(jsonb_build_object('target', 'activity', 'target_id', pg_temp.g('ab'), 'file_name', '../../etc/<b>.jpg', 'storage_path', (select v from kept where k = 'path')))::text) $$, 'Register it');
select is(pg_temp.look(format($$ select file_name || ' ' || mime_type || ' ' || size_bytes from marketing.evidence where id = %L $$, pg_temp.g('ev'))), '.._.._etc__b_.jpg image/jpeg 1000', 'with a safe name and the file''s own type and size');
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 1, 'The owner can open it');
select throws_ok($$ select marketing_evidence_review(array[pg_temp.g('ev')], 'accepted') $$, '42501', null, 'but not accept it');
-- The Storage API sets this; without it Supabase refuses every direct delete and the policy would not be tested.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'marketing-evidence';
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 1, 'or remove it from storage once registered');
select pg_temp.login('StoreAndheri');
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 0, 'Another store cannot');
select throws_ok($$ select marketing_evidence_path(pg_temp.g('ev')) $$, 'P0002', 'File not found', 'nor get its address');
select pg_temp.login('NoAccess');
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 0, 'nor can anyone without Marketing');
select pg_temp.login('Outsider');
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 0, 'nor another company');

-- Approvals -----------------------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select pg_temp.mk('t', 'kpi_target', jsonb_build_object('campaign_id', pg_temp.g('c'), 'kpi_id', pg_temp.kpi('leads'), 'target', 1));
select pg_temp.keep('ap', marketing_request_approval('campaign_plan', 'campaign', pg_temp.g('c'))::text);
select pg_temp.login('Super');
select lives_ok($$ select marketing_save('approval_rule', null, null, jsonb_build_object('category', 'campaign_budget', 'approver_ids', jsonb_build_array(pg_temp.pid('Mis'), pg_temp.pid('Cmo')))) $$, 'Budgets need MIS, then the CMO');
select pg_temp.login('Doer');
select throws_ok($$ select marketing_decide(pg_temp.g('ap'), 'approved') $$, '42501', 'This is not yours to approve', 'Staff cannot approve by calling the function');
select pg_temp.login('Cmo'); select marketing_decide(pg_temp.g('ap'), 'approved');
select pg_temp.keep('ab1', marketing_request_approval('campaign_budget', 'campaign', pg_temp.g('c'), '{"approved_budget":150000}', 'Extra store')::text);
select pg_temp.login('Planner');
select throws_ok($$ select marketing_decide(pg_temp.g('ab1'), 'approved') $$, '42501', null, 'Only the named approver decides');
select pg_temp.login('Mis');
select is(marketing_decide(pg_temp.g('ab1'), 'approved') ->> 'status', 'next_level', 'First level');
select is(pg_temp.look(format($$ select approved_budget::int from marketing.campaigns where id = %L $$, pg_temp.g('c'))), '100000', 'changes nothing yet');
select pg_temp.login('Cmo');
select throws_ok($$ select marketing_decide((marketing_list('approval', '{"category":"campaign_budget","status":"pending"}') -> 'rows' -> 0 ->> 'id')::uuid, 'approved') $$, '42501', 'Someone else has to approve what you asked for', 'Nobody approves their own request');
select pg_temp.login('Super');
select lives_ok($$ select marketing_decide((marketing_list('approval', '{"category":"campaign_budget","status":"pending"}') -> 'rows' -> 0 ->> 'id')::uuid, 'approved') $$, 'A Super Admin can step in');
select is(pg_temp.look(format($$ select approved_budget::int || ' was ' || original_budget::int from marketing.campaigns where id = %L $$, pg_temp.g('c'))), '150000 was 100000', 'and the first budget is remembered');

-- A director of one store or franchise -------------------------------------------------------------------------------------------------------------------------------------
reset role;
insert into org_scope_grants (tenant_id, user_profile_id, authority, scope_level, branch_id, reason) values (pg_temp.g('company'), pg_temp.pid('Mis'), 'director', 'branch', pg_temp.g('ahmedabad'), 'test');
set local role authenticated;
select pg_temp.login('Planner');
select pg_temp.mk('cah', 'campaign', jsonb_build_object('name', 'Ahmedabad only', 'proposed_start', pg_temp.d(1), 'proposed_end', pg_temp.d(9), 'owner_id', pg_temp.pid('Planner'), 'proposed_budget', 7000, 'branch_ids', jsonb_build_array(pg_temp.g('ahmedabad'))));
reset role; update public.user_profiles set branch_id = pg_temp.g('ahmedabad') where id = pg_temp.pid('Mis'); set local role authenticated;
select pg_temp.login('Mis');
select is((select string_agg(x ->> 'name', ',' order by x ->> 'name') from jsonb_array_elements(marketing_campaigns() -> 'rows') x), 'Ahmedabad only,Jewelista fair', 'A director of Ahmedabad sees its campaigns and the one for no particular store, even as an admin');
select is((select count(*)::int from jsonb_array_elements(marketing_activities('{}') -> 'rows') x where x ->> 'branch_id' in (pg_temp.g('bandra')::text, pg_temp.g('andheri')::text)), 0, 'no Mumbai activity');
select throws_ok($$ select marketing_campaign(pg_temp.g('c')) $$, null, null, 'not by its address');
select throws_ok($$ select marketing_activity(pg_temp.g('ab')) $$, null, null, 'nor an activity');
select is(marketing_dashboard() -> 'campaigns' ->> 'total', '2', 'The overview counts the same');
select is(marketing_report_rows('summary_campaign', '{}') ->> 'total', '1', 'and so do the reports and exports');
select is((select count(*)::int from storage.objects where bucket_id = 'marketing-evidence'), 0, 'Mumbai files stay closed');

-- The section switch ------------------------------------------------------------------------------------------------------------------------------------------------------
reset role;
insert into tenant_section_controls (tenant_id, section_availability) values (pg_temp.g('company'), '{"marketing":false}') on conflict (tenant_id) do update set section_availability = excluded.section_availability;
set local role authenticated;
select pg_temp.login('Cmo');
select throws_ok($$ select marketing_dashboard() $$, '42501', 'This section is currently unavailable', 'Developer Mode closes the section');
select * from finish();
rollback;
