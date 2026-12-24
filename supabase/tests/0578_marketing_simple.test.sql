-- Marketing made simple (0578): one festival campaign from the first plan to the report, and who may see or change what.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
\ir helpers/marketing_fixture.psql
select no_plan();
select marketing.seed_kinds(pg_temp.g('company')); select marketing.seed_kinds(pg_temp.g('outsider'));
create function pg_temp.kind(p_name text) returns text language sql as $$ select pg_temp.look(format('select id from marketing.kinds where tenant_id = %L and name = %L', pg_temp.g('company'), p_name)) $$;
create function pg_temp.put(p_k text, p_what text, p_data jsonb) returns uuid language sql as $$ select pg_temp.keep(p_k, public.marketing_simple_save(p_what, null, null, p_data)::text)::uuid $$;
create function pg_temp.edit(p_k text, p_what text, p_table text, p_data jsonb) returns uuid language sql as $$ select public.marketing_simple_save(p_what, pg_temp.g(p_k), pg_temp.ver(p_table, pg_temp.g(p_k)), p_data) $$;
create function pg_temp.go(p_k text, p_action text, p_data jsonb default '{}') returns integer language sql as $$ select public.marketing_simple_progress(pg_temp.g(p_k), pg_temp.ver('activities', pg_temp.g(p_k)), p_action, p_data) $$;
create function pg_temp.out(p_k text, p_name text) returns text language sql as $$ select pg_temp.look(format('select id from marketing.deliverables where activity_id = %L and name = %L and archived_at is null', pg_temp.g(p_k), p_name)) $$;
create function pg_temp.find(p_k text, p_sql text) returns text language sql as $$ select pg_temp.keep(p_k, pg_temp.look(p_sql)) $$;
do $$ declare f record; begin for f in select p.oid::regprocedure s from pg_proc p where p.pronamespace = pg_my_temp_schema() loop execute 'grant execute on function ' || f.s || ' to authenticated, anon'; end loop; end $$;

set local role authenticated;
select pg_temp.login('Planner');
select is(jsonb_array_length(marketing_simple_start() -> 'kinds'), 14, 'Every kind of activity is ready to choose');

-- The campaign first, with its online and offline activities; the agencies have not sent anything yet ----------------------
select lives_ok($$ select pg_temp.put('c', 'campaign', jsonb_build_object('name', 'Akshaya Tritiya Offer', 'offer', 'Making charges off', 'branch_ids', jsonb_build_array(pg_temp.g('bandra'), pg_temp.g('andheri')), 'start', pg_temp.d(5), 'end', pg_temp.d(20), 'key_date', pg_temp.d(15), 'budget', 500000,
  'activities', jsonb_build_array(jsonb_build_object('kind_id', pg_temp.kind('Influencer collaboration'), 'agency_id', pg_temp.agency('Barcode Entertainment'), 'owner_id', pg_temp.pid('Doer')), jsonb_build_object('kind_id', pg_temp.kind('Pole banners'), 'agency_id', pg_temp.agency('Total Display')), jsonb_build_object('kind_id', pg_temp.kind('Store decor'))))) $$, 'A campaign is created with its activities in one step');
select pg_temp.keep('view', marketing_simple_campaign(pg_temp.g('c'))::text);
select is((select v::jsonb ->> 'state' from kept where k = 'view'), 'upcoming', 'It is upcoming until its first day');
select is((select (v::jsonb ->> 'waiting')::int from kept where k = 'view'), 2, 'Two activities wait for the agency''s plan');
select is((select (v::jsonb ->> 'items')::int from kept where k = 'view'), 2, 'Store decor has one line for each store');
select is((select count(*)::int from kept, jsonb_array_elements(v::jsonb -> 'activities') a, jsonb_array_elements(a -> 'steps') t where k = 'view' and t ->> 'level' <> 'tip'), 7, 'Each activity has its short checklist (0611)');
select is((select count(*)::int from kept, jsonb_array_elements(v::jsonb -> 'activities') a, jsonb_array_elements(a -> 'steps') t where k = 'view' and (t ->> 'due_on')::date < pg_temp.d(0)), 0, 'No step is late on the day the campaign is entered');
select is((select string_agg(distinct pg_temp.look(format('select employee_name from user_profiles where id = %L', i ->> 'owner_id')), ',') from kept, jsonb_array_elements(v::jsonb -> 'activities') a, jsonb_array_elements(a -> 'items') i where k = 'view'), 'PLANNER', 'Store lines belong to the person in charge when the store has no manager');
select pg_temp.find('infl', format('select id from marketing.activities where campaign_id = %L and parent_id is null and name like ''Influencer%%''', pg_temp.g('c')));
select pg_temp.find('pole', format('select id from marketing.activities where campaign_id = %L and parent_id is null and name like ''Pole%%''', pg_temp.g('c')));
select pg_temp.find('decor', format('select id from marketing.activities where campaign_id = %L and parent_id is null and name like ''Store decor%%''', pg_temp.g('c')));
select pg_temp.find('decorA', format('select id from marketing.activities where parent_id = %L and branch_id = %L', pg_temp.g('decor'), pg_temp.g('andheri')));
select pg_temp.find('decorB', format('select id from marketing.activities where parent_id = %L and branch_id = %L', pg_temp.g('decor'), pg_temp.g('bandra')));

select is((select string_agg(w ->> 'title', ',' order by w ->> 'title') from jsonb_array_elements(marketing_simple_work(null, pg_temp.d(5)) -> 'rows') w where w ->> 'what' = 'plan'), 'Influencer collaboration,Pole banners', 'To Do asks for the missing plans by the first day');

-- The agency's plan arrives: influencer by influencer, location by location -------------------------------------------------
select pg_temp.login('Doer');
select lives_ok($$ select pg_temp.put('i1', 'item', jsonb_build_object('activity_id', pg_temp.g('infl'), 'name', 'Influencer One', 'due_on', pg_temp.d(0), 'visitors_expected', 40, 'fee', 25000, 'link', 'instagram.com/one', 'outputs', '[{"name":"Videos","qty":3},{"name":"Reels","qty":2},{"name":"Posts","qty":0}]'::jsonb)) $$, 'The person in charge adds what the agency promised');
select is(pg_temp.look(format('select string_agg(name || approved_qty, '','' order by sort_order) from marketing.deliverables where activity_id = %L', pg_temp.g('i1'))), 'Videos3.00,Reels2.00', 'A line of zero is not kept');
select is(pg_temp.look(format('select link from marketing.activities where id = %L', pg_temp.g('i1'))), 'https://instagram.com/one', 'A link typed without https is completed');
select throws_ok($$ select pg_temp.put('x', 'item', jsonb_build_object('activity_id', pg_temp.g('pole'), 'name', 'Not mine')) $$, '42501', null, 'but not to an activity of someone else');
select throws_ok($$ select pg_temp.edit('c', 'campaign', 'campaigns', '{"name":"Mine"}') $$, '42501', null, 'and cannot change the campaign');
select throws_ok($$ select pg_temp.put('x', 'campaign', jsonb_build_object('name', 'X', 'start', pg_temp.d(1), 'end', pg_temp.d(2))) $$, '42501', null, 'or create one');
select is((select jsonb_array_length(marketing_simple_campaign(pg_temp.g('c')) -> 'activities')), 1, 'A person sees only the activities they work on');
select is((select marketing_simple_campaign(pg_temp.g('i1')) #>> '{activities,0,items,0,fee}'), null, 'without amounts');
select is((select marketing_simple_campaign(pg_temp.g('i1')) ->> 'budget'), null, 'and without the budget');
select lives_ok($$ select pg_temp.put('several', 'item', jsonb_build_object('activity_id', pg_temp.g('infl'), 'names', jsonb_build_array('Influencer Two', 'Influencer Three'), 'outputs', '[{"name":"Reels","qty":1}]'::jsonb)) $$, 'Several can be added at once');
select is(pg_temp.look(format('select string_agg(a.name || d.approved_qty, '','' order by a.name) from marketing.activities a join marketing.deliverables d on d.activity_id = a.id where a.parent_id = %L and a.name like ''%%T%%''', pg_temp.g('infl'))), 'Influencer Three1.00,Influencer Two1.00', 'each with the same promise');
select lives_ok($$ select marketing_simple_remove('item', a.id) from marketing_simple_campaign(pg_temp.g('infl')) v, jsonb_to_recordset(v -> 'activities' -> 0 -> 'items') a(id uuid, name text) where a.name like '%T%' $$, 'and removed while nothing is done');
select is((select marketing_simple_campaign(pg_temp.g('i1')) ->> 'id'), pg_temp.g('c')::text, 'A link to one item opens its campaign');

-- What was promised against what came --------------------------------------------------------------------------------------
select is((select count(*)::int from jsonb_array_elements(marketing_simple_work() -> 'rows') w where w ->> 'what' = 'plan' and w ->> 'id' = pg_temp.g('infl')::text), 0, 'With the plan written it is not asked for again');
select lives_ok($$ select pg_temp.go('i1', 'save', jsonb_build_object('outputs', jsonb_build_array(jsonb_build_object('id', pg_temp.out('i1', 'Videos'), 'done', 2)))) $$, 'Two of three videos came');
select throws_ok($$ select pg_temp.go('i1', 'done') $$, '22023', 'Only 2 of 3 Videos, 0 of 2 Reels received. Write why, then it can be closed.', 'It cannot be closed as if everything came');
select throws_ok($$ select marketing_simple_progress(pg_temp.g('i1'), 1, 'done') $$, 'PT409', null, 'An old screen cannot overwrite a newer change');
select lives_ok($$ select pg_temp.go('i1', 'problem', '{"note":"Influencer is unwell"}') $$, 'A problem is reported');
select pg_temp.login('Planner');
select ok((select (marketing_simple_home() ->> 'problems')::int = 1 and marketing_simple_home() #>> '{attention,0,title}' = 'Influencer One'), 'and the overview shows it');
select is(pg_temp.look(format('select count(*) from notifications where user_profile_id = %L and title = ''Problem: Influencer One''', pg_temp.pid('Planner'))), '1', 'and the person in charge of the campaign is told');
select pg_temp.login('Doer');
select lives_ok($$ select pg_temp.go('i1', 'save', jsonb_build_object('outputs', jsonb_build_array(jsonb_build_object('id', pg_temp.out('i1', 'Videos'), 'done', 3), jsonb_build_object('id', pg_temp.out('i1', 'Reels'), 'done', 2)))) $$, 'Everything came');
select throws_ok($$ select pg_temp.go('i1', 'done') $$, '22023', 'Add a photo, a link or a note as proof', 'Done needs a proof');
select throws_ok($$ select marketing_simple_proof(pg_temp.g('i1'), '{"url":"posted"}') $$, '22023', 'This is not a link', 'which is a real link');
select lives_ok($$ select marketing_simple_proof(pg_temp.g('i1'), '{"url":"instagram.com/reel/1"}') $$, 'The link of the post is the proof');
select throws_ok($$ select marketing_simple_proof(pg_temp.g('decorB'), '{"url":"instagram.com/reel/1"}') $$, '42501', null, 'not on the work of someone else');
select lives_ok($$ select pg_temp.go('i1', 'done') $$, 'and then it is done');
select throws_ok($$ select pg_temp.go('i1', 'save') $$, '22023', null, 'A finished item is not changed by accident');
select pg_temp.login('Planner');
select is((select concat_ws('|', g ->> 'items', g ->> 'done', g ->> 'on_time', g ->> 'short') from jsonb_array_elements(marketing_simple_agencies()) g where g ->> 'name' = 'Barcode Entertainment'), '1|1|1|0', 'The agency shows what it promised, did, and did on time');
select lives_ok($$ select pg_temp.put('p1', 'item', jsonb_build_object('activity_id', pg_temp.g('pole'), 'name', 'SV Road', 'place', 'SV Road, Bandra', 'due_on', pg_temp.d(-2), 'outputs', '[{"name":"Banners","qty":20}]'::jsonb)) $$, 'A location with its number of banners');
select is((select concat_ws('|', g ->> 'items', g ->> 'late', g #>> '{open,0,name}') from jsonb_array_elements(marketing_simple_agencies()) g where g ->> 'name' = 'Total Display'), '1|1|SV Road', 'A date that passed is late, against the agency');
select lives_ok($$ select pg_temp.go('p1', 'done', jsonb_build_object('note', 'Only 15 poles were free', 'outputs', jsonb_build_array(jsonb_build_object('id', pg_temp.out('p1', 'Banners'), 'done', 15)))) $$, 'It can be closed with less when the reason is written');
select is((select concat_ws('|', g ->> 'done', g ->> 'late', g ->> 'on_time', g ->> 'short') from jsonb_array_elements(marketing_simple_agencies()) g where g ->> 'name' = 'Total Display'), '1|0|0|1', 'and counts as done, not on time, and less than promised');
select throws_ok($$ select marketing_simple_remove('item', pg_temp.g('p1')) $$, '22023', null, 'Finished work is not removed');
select lives_ok($$ select pg_temp.go('p1', 'reopen') $$, 'A finished item can be opened again');
select lives_ok($$ select pg_temp.edit('p1', 'item', 'activities', jsonb_build_object('due_on', pg_temp.d(3), 'outputs', jsonb_build_array(jsonb_build_object('id', pg_temp.out('p1', 'Banners'), 'name', 'Banners', 'qty', 15)))) $$, 'The promise is corrected');
select is((select concat_ws('|', i ->> 'due_on', i ->> 'first_due') from jsonb_array_elements(marketing_simple_campaign(pg_temp.g('c')) -> 'activities') a, jsonb_array_elements(a -> 'items') i where i ->> 'id' = pg_temp.g('p1')::text), pg_temp.d(3) || '|' || pg_temp.d(-2), 'and the first date is still shown beside the new one');

-- The store's own people ---------------------------------------------------------------------------------------------------
select pg_temp.login('StoreAndheri');
select is((select string_agg(i ->> 'name', ',') from jsonb_array_elements(marketing_simple_campaign(pg_temp.g('c')) -> 'activities') a, jsonb_array_elements(a -> 'items') i), 'Andheri', 'A store manager sees only their own store');
select pg_temp.keep('photo', pg_temp.g('company') || '/activity/' || pg_temp.g('decorA') || '/' || gen_random_uuid() || '.jpg');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner_id, metadata) select 'marketing-evidence', v, auth.uid()::text, '{"mimetype":"image/jpeg","size":1000}' from kept where k = 'photo' $$, 'can upload a photo of it');
select lives_ok($$ select marketing_simple_proof(pg_temp.g('decorA'), jsonb_build_object('path', (select v from kept where k = 'photo'), 'file_name', 'front.jpg')) $$, 'and add it as the proof');
select throws_ok($$ select marketing_simple_proof(pg_temp.g('decorB'), jsonb_build_object('path', (select v from kept where k = 'photo'))) $$, '42501', null, 'for their own store only');
select lives_ok($$ select pg_temp.go('decorA', 'done') $$, 'and confirms the work there');
select throws_ok($$ select pg_temp.go('decorB', 'done', '{"note":"Not mine"}') $$, '42501', null, 'not at another store');
select throws_ok($$ select pg_temp.edit('decorA', 'item', 'activities', jsonb_build_object('due_on', pg_temp.d(30))) $$, '42501', null, 'and cannot move a date');
select lives_ok($$ select pg_temp.put('r0', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('decorA'), 'visitors', 12)) $$, 'A store enters its own result');
select throws_ok($$ select pg_temp.put('x', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'), 'visitors', 12)) $$, '42501', null, 'not one for the whole campaign');

-- Checklist, results and spend ----------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.put('s1', 'step', jsonb_build_object('activity_id', pg_temp.g('pole'), 'title', 'Call the printer', 'owner_id', pg_temp.pid('Doer'), 'due_on', pg_temp.d(0))) $$, 'A task is given to one person');
select is(pg_temp.look(format('select count(*) from notifications where user_profile_id = %L and message = ''Call the printer'' and link_url = ''/marketing/todo''', pg_temp.pid('Doer'))), '1', 'who is told');
select throws_ok($$ select pg_temp.put('x', 'step', jsonb_build_object('activity_id', pg_temp.g('pole'), 'title', 'X', 'owner_id', pg_temp.pid('NoAccess'))) $$, '22023', null, 'Someone who cannot open Marketing is not given work');
select pg_temp.login('Doer');
select ok(exists (select 1 from jsonb_array_elements(marketing_simple_work(null, null, true) -> 'rows') w where w ->> 'id' = pg_temp.g('s1')::text and (w ->> 'can_do')::boolean), 'It is in their To Do');
select lives_ok($$ select marketing_simple_tick(pg_temp.g('s1'), true) $$, 'and they tick it');
select throws_ok($$ select pg_temp.edit('s1', 'step', 'steps', jsonb_build_object('due_on', pg_temp.d(9))) $$, '42501', null, 'but cannot change the task itself');
select pg_temp.login('StoreBandra');
select throws_ok($$ select marketing_simple_tick(pg_temp.g('s1'), false) $$, '42501', null, 'Nobody else ticks it');
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.put('r1', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('i1'), 'views', 100000, 'enquiries', 50, 'visitors', 30, 'customers', 10, 'sales', 900000)) $$, 'What came out of one influencer');
select throws_ok($$ select pg_temp.put('x', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'))) $$, '23514', null, 'An empty result is not kept');
select throws_ok($$ select pg_temp.put('x', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'), 'visitors', 1, 'on', pg_temp.d(1))) $$, '22023', null, 'nor one in the future');
select throws_ok($$ select pg_temp.put('x', 'spend', jsonb_build_object('campaign_id', pg_temp.g('c'), 'title', 'X', 'amount', 1)) $$, '42501', null, 'Spend needs its own permission');
select pg_temp.login('Finance');
select lives_ok($$ select pg_temp.put('e1', 'spend', jsonb_build_object('campaign_id', pg_temp.g('c'), 'activity_id', pg_temp.g('infl'), 'title', 'Influencer fee', 'amount', 25000)) $$, 'Finance enters the spend');
select is((select concat_ws('|', e ->> 'amount', e ->> 'paid_on', pg_temp.look(format('select name from marketing.agencies where id = %L', e ->> 'agency_id'))) from jsonb_array_elements(marketing_simple_spend(pg_temp.g('c'))) e), '25000.00|Barcode Entertainment', 'with the agency of the activity, not paid yet');
select lives_ok($$ select pg_temp.edit('e1', 'spend', 'expenses', jsonb_build_object('paid_on', pg_temp.d(0))) $$, 'and marks it paid');
select is((select concat_ws('|', c ->> 'budget', c ->> 'spent', c ->> 'visitors', c ->> 'sales', c ->> 'items', c ->> 'done') from jsonb_array_elements(marketing_simple_campaigns()) c where c ->> 'id' = pg_temp.g('c')::text), '500000.00|25000.00|42|900000.00|4|2', 'The campaign shows budget, spend, results and work');
select is((select concat_ws('|', k ->> 'items', k ->> 'visitors', k ->> 'spent') from jsonb_array_elements(marketing_simple_results(null, null) -> 'kinds') k where k ->> 'name' = 'Influencer collaboration'), '1|30|25000.00', 'Results are also shown for each kind of activity');
select throws_ok($$ select marketing_simple_export('campaign', pg_temp.g('c')) $$, '42501', null, 'A file needs the export permission');
select pg_temp.login('Doer');
select throws_ok($$ select marketing_simple_spend() $$, '42501', null, 'Amounts are closed to people without the permission');
select is((select concat_ws('|', c ->> 'spent', c ->> 'sales', c ->> 'visitors') from jsonb_array_elements(marketing_simple_campaigns()) c), '30', 'in the campaign list too');
select is((select count(*)::int from jsonb_array_elements(marketing_simple_results(null, null) -> 'kinds') k where k ->> 'spent' is not null or k ->> 'sales' is not null), 0, 'and in the results');
select is((select string_agg(g ->> 'name', ',') from jsonb_array_elements(marketing_simple_agencies()) g where g ->> 'phone' is null), 'Barcode Entertainment', 'An agency''s contact is for the people who manage it');

-- The same campaign next year ------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.put('c2', 'campaign', jsonb_build_object('name', 'Next year', 'branch_ids', jsonb_build_array(pg_temp.g('bandra')), 'start', pg_temp.d(370), 'end', pg_temp.d(385), 'copy_from', pg_temp.g('c'))) $$, 'A past campaign is copied to new dates');
select is((select concat_ws('|', c ->> 'items', c ->> 'done', c ->> 'spent', c ->> 'visitors') from jsonb_array_elements(marketing_simple_campaigns()) c where c ->> 'id' = pg_temp.g('c2')::text), '3|0|0|0', 'with its plan for the chosen store, nothing done and nothing spent');
select lives_ok($$ select marketing_simple_remove('campaign', pg_temp.g('c2')) $$, 'A campaign with nothing in it can be removed');
select throws_ok($$ select marketing_simple_remove('campaign', pg_temp.g('c')) $$, '22023', null, 'one with work in it cannot');
select lives_ok($$ select pg_temp.edit('infl', 'activity', 'activities', jsonb_build_object('owner_id', pg_temp.pid('Planner'), 'agency_id', pg_temp.agency('Creo Buzz'))) $$, 'An activity gets another person and agency');
select is(pg_temp.look(format('select name from marketing.agencies where id = (select agency_id from marketing.activities where id = %L)', pg_temp.g('i1'))), 'Barcode Entertainment', 'What is done stays with the agency that did it');
select throws_ok($$ select pg_temp.put('x', 'agency', '{"name":"barcode entertainment"}') $$, '23505', 'This name is already in the list', 'An agency is in the list once');
select throws_ok($$ select marketing_simple_save('kind', pg_temp.kind('Pole banners')::uuid, 1, '{"name":"X"}') $$, '42501', null, 'The ready lists need the settings permission');
select pg_temp.login('Super');
select lives_ok($$ select marketing_simple_save('kind', pg_temp.kind('Pole banners')::uuid, pg_temp.ver('kinds', pg_temp.kind('Pole banners')::uuid), '{"steps":[{"title":"Only one step","from":"start","days":-1}]}') $$, 'An administrator changes a checklist');
select throws_ok($$ select marketing_simple_save('kind', pg_temp.kind('Pole banners')::uuid, pg_temp.ver('kinds', pg_temp.kind('Pole banners')::uuid), '{"steps":[{"title":"X","from":"never","days":1}]}') $$, '22023', null, 'with a real day');
select lives_ok($$ select marketing_simple_export('campaign', pg_temp.g('c')) $$, 'and takes a file');

-- A director of one store ----------------------------------------------------------------------------------------------------
select pg_temp.login('Planner');
select pg_temp.put('cA', 'campaign', jsonb_build_object('name', 'Ahmedabad only', 'branch_ids', jsonb_build_array(pg_temp.g('ahmedabad')), 'start', pg_temp.d(1), 'end', pg_temp.d(9), 'budget', 70000, 'activities', jsonb_build_array(jsonb_build_object('kind_id', pg_temp.kind('Pole banners')))));
reset role;
insert into org_scope_grants (tenant_id, user_profile_id, authority, scope_level, branch_id, reason) values (pg_temp.g('company'), pg_temp.pid('Mis'), 'director', 'branch', pg_temp.g('ahmedabad'), 'test');
update public.user_profiles set branch_id = pg_temp.g('ahmedabad') where id = pg_temp.pid('Mis');
set local role authenticated;
select pg_temp.login('Mis');
select is((select string_agg(c ->> 'name', ',') from jsonb_array_elements(marketing_simple_campaigns()) c), 'Ahmedabad only', 'A director of one store sees the campaigns there only');
select is((select string_agg(distinct w ->> 'campaign', ',') from jsonb_array_elements(marketing_simple_work() -> 'rows') w), 'Ahmedabad only', 'in To Do too');
select throws_ok($$ select marketing_simple_campaign(pg_temp.g('c')) $$, 'P0002', null, 'and not another by its address');
select throws_ok($$ select pg_temp.put('x', 'campaign', jsonb_build_object('name', 'X', 'start', pg_temp.d(1), 'end', pg_temp.d(2), 'branch_ids', jsonb_build_array(pg_temp.g('bandra')))) $$, '42501', 'Choose only your own stores', 'creates none for another store');
select pg_temp.find('poleA', format('select id from marketing.activities where campaign_id = %L and parent_id is null', pg_temp.g('cA')));
select throws_ok($$ select pg_temp.put('x', 'item', jsonb_build_object('activity_id', pg_temp.g('poleA'), 'name', 'X', 'branch_id', pg_temp.g('bandra'))) $$, '42501', 'Choose only your own stores', 'and adds no work there');
select lives_ok($$ select pg_temp.put('iA', 'item', jsonb_build_object('activity_id', pg_temp.g('poleA'), 'name', 'CG Road', 'branch_id', pg_temp.g('ahmedabad'))) $$, 'but plans their own');

-- Nobody else ------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Outsider');
select is(jsonb_array_length(marketing_simple_campaigns()), 0, 'Another company sees nothing');
select throws_ok($$ select marketing_simple_campaign(pg_temp.g('c')) $$, 'P0002', null, 'not even with the address');
select throws_ok($$ select pg_temp.go('decorB', 'done', '{"note":"x"}') $$, '42501', null, 'and changes nothing');
select throws_ok($$ select pg_temp.put('x', 'activity', jsonb_build_object('campaign_id', pg_temp.g('c'), 'kind_id', pg_temp.kind('Pole banners'))) $$, '42501', null, 'or adds');
select throws_ok($$ select marketing_simple_remove('step', pg_temp.g('s1')) $$, '42501', null, 'or removes');
select pg_temp.login('NoAccess');
select throws_ok($$ select marketing_simple_home() $$, '42501', null, 'Someone without Marketing cannot open it');
select pg_temp.login('Inactive');
select throws_ok($$ select marketing_simple_home() $$, '42501', null, 'nor someone who left');
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select marketing_simple_home() $$, '42501', null, 'nor someone signed out');
select throws_ok($$ select * from marketing.steps $$, '42501', null, 'The tables are closed');
set local role anon;
select throws_ok($$ select public.marketing_simple_start() $$, '42501', null, 'and so are the functions for visitors');
set local role service_role;
select throws_ok($$ select public.marketing_simple_start() $$, '42501', null, 'and for the service key');
reset role;

-- Reminders: one message a day ----------------------------------------------------------------------------------------------
update marketing.settings set reminders_enabled = true where tenant_id = pg_temp.g('company');
select marketing.allow('activity_flow'); update marketing.activities set planned_end = pg_temp.d(-1) where id = pg_temp.g('decorB'); select marketing.allow(null);
create function pg_temp.at(p text) returns timestamptz language sql as $$ select (pg_temp.d(0) || ' ' || p)::timestamp at time zone 'Asia/Kolkata' $$;
select is((marketing.run_reminders(pg_temp.at('08:00')) ->> 'alerts')::int, 0, 'Nothing is sent early in the morning');
select ok((marketing.run_reminders(pg_temp.at('10:00')) ->> 'alerts')::int > 0, 'One message at nine');
select is((marketing.run_reminders(pg_temp.at('12:00')) ->> 'alerts')::int, 0, 'and only one that day');
select is((select max(n) from (select count(*) n from notifications where tenant_id = pg_temp.g('company') and title = 'Your marketing work today' group by user_profile_id) q)::int, 1, 'for each person');
select ok((select bool_and(actor_user_id is not null) and count(distinct action) > 12 from audit_logs where module = 'marketing' and tenant_id = pg_temp.g('company')), 'Every change is in the audit log with who did it');
select * from finish();
rollback;
