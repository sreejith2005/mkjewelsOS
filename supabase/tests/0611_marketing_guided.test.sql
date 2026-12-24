-- Marketing as one guided campaign (0611): the owner's festival scenario, the earlier long checklist, and who may do what.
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
create function pg_temp.rec(p_k text, p_data jsonb) returns integer language sql as $$ select public.marketing_simple_record(pg_temp.g(p_k), pg_temp.ver('activities', pg_temp.g(p_k)), p_data) $$;
create function pg_temp.came(p_k text, variadic p text[]) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('id', pg_temp.out(p_k, p[i]), 'done', p[i + 1]::numeric)) from generate_series(1, cardinality(p), 2) i $$;
create function pg_temp.step(p_c text, p_code text) returns uuid language sql as $$ select pg_temp.look(format('select id from marketing.steps where campaign_id = %L and code = %L and archived_at is null', pg_temp.g(p_c), p_code))::uuid $$;
create function pg_temp.st(p_c text, p_code text, p_action text, p_note text default null) returns void language sql as $$ select public.marketing_simple_step(pg_temp.step(p_c, p_code), pg_temp.ver('steps', pg_temp.step(p_c, p_code)), p_action, p_note) $$;
create function pg_temp.shut(p_c text, p_close boolean, p_note text default null, p_none text default null) returns void language sql as $$ select public.marketing_simple_close(pg_temp.g(p_c), pg_temp.ver('campaigns', pg_temp.g(p_c)), p_close, p_note, p_none) $$;
create function pg_temp.line(p_c text) returns jsonb language sql as $$ select c from jsonb_array_elements(public.marketing_simple_campaigns()) c where c ->> 'id' = pg_temp.g(p_c)::text $$;
create function pg_temp.work(p_k text) returns jsonb language sql as $$ select w from jsonb_array_elements(public.marketing_simple_work(null, null, false, true) -> 'rows') w where w ->> 'id' = pg_temp.g(p_k)::text $$;
-- A line of an activity by name, or the activity itself.
create function pg_temp.child(p_k text, p_c text, p_kind text, p_name text) returns text language sql as $$ select pg_temp.find(p_k, format('select a.id from marketing.activities a join marketing.activities m on m.id = a.path[1] where a.campaign_id = %L and m.name = %L and a.name = %L and (a.parent_id is null) = %L and a.archived_at is null', pg_temp.g(p_c), p_kind, coalesce(p_name, p_kind), p_name is null)) $$;
do $$ declare f record; begin for f in select p.oid::regprocedure s from pg_proc p where p.pronamespace = pg_my_temp_schema() loop execute 'grant execute on function ' || f.s || ' to authenticated, anon'; end loop; end $$;

-- The ready checklists -------------------------------------------------------------------------------------------------------
select is((select count(*)::int from marketing.first_steps()), 60, 'The first ready checklists asked for 60 things');
select is((select count(*)::int from marketing.ready_steps() where level <> 'tip'), 31, 'the ones from now on for 31');
select is((select string_agg(f.code, ',') from marketing.first_steps() f where f.level = 'must' and not exists (select 1 from marketing.ready_steps() r where r.code = f.code and r.level = 'must')), null, 'and every fact that must be confirmed is still asked for');
select is((select string_agg(x, ',') from marketing.ready_steps() r cross join unnest(r.replaces) x where not exists (select 1 from marketing.first_steps() f where f.code = x)), null, 'An entry replaces only entries that existed');
select is((select count(*)::int from marketing.kinds where tenant_id = pg_temp.g('company') and exists (select 1 from jsonb_array_elements(steps) x where x ? 'code')), 12, 'A new company starts with the short ones');
update marketing.kinds set steps = '[{"title":"Our own list","from":"start","days":-3}]' where tenant_id = pg_temp.g('outsider') and name = 'Pole banners';
select is(marketing.use_ready_steps(pg_temp.g('outsider')), 0, 'A checklist that a company changed is never replaced');
select is((select steps #>> '{0,title}' from marketing.kinds where tenant_id = pg_temp.g('outsider') and name = 'Pole banners'), 'Our own list', 'and stays as it is');

-- 1. Creating the campaign -----------------------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('Planner');
select lives_ok($$ select pg_temp.put('c', 'campaign', jsonb_build_object('name', 'Akshaya Tritiya', 'offer', 'Making charges off', 'objective', 'Bring brides to the stores', 'wanted_action', 'Book a visit', 'targets', '{"visitors":200,"customers":40}'::jsonb, 'branch_ids', jsonb_build_array(pg_temp.g('bandra'), pg_temp.g('andheri'), pg_temp.g('ahmedabad')), 'start', pg_temp.d(-6), 'key_date', pg_temp.d(-2), 'end', pg_temp.d(0),
  'activities', jsonb_build_array(jsonb_build_object('kind_id', pg_temp.kind('Influencer collaboration'), 'agency_id', pg_temp.agency('Barcode Entertainment'), 'owner_id', pg_temp.pid('Doer')), jsonb_build_object('kind_id', pg_temp.kind('Instagram and Facebook ads')), jsonb_build_object('kind_id', pg_temp.kind('Store decor')), jsonb_build_object('kind_id', pg_temp.kind('Pole banners'), 'agency_id', pg_temp.agency('Total Display'))))) $$, 'The campaign is created with its goal and its activities');
select is(pg_temp.line('c') -> 'targets', '{"visitors":200,"customers":40}'::jsonb, 'with only the goals that were set');
select is((select concat_ws('|', r ->> 'waiting', r ->> 'items', r ->> 'ready', r ->> 'run_steps', r ->> 'close_steps', r ->> 'must_open', r ->> 'closed') from pg_temp.line('c') r), '2|4|7|0|2|2|false', 'Two plans are missing; nine things are asked for instead of 23');
select is((select count(*)::int from jsonb_array_elements(marketing_simple_work() -> 'rows') w where w ->> 'level' = 'tip'), 0, 'Guidance is never work');
select throws_ok($$ select pg_temp.edit('c', 'campaign', 'campaigns', '{"targets":{"likes":5}}') $$, '22023', null, 'A goal is one of the results that are recorded');
select pg_temp.login('Doer');
select throws_ok($$ select pg_temp.edit('c', 'campaign', 'campaigns', '{"targets":{"visitors":5}}') $$, '42501', null, 'and set by whoever plans the campaign');
select pg_temp.login('Planner');

-- 2. The plan, and what holds it back ----------------------------------------------------------------------------------------
select pg_temp.child('infl', 'c', 'Influencer collaboration', null); select pg_temp.child('pole', 'c', 'Pole banners', null); select pg_temp.child('decorA', 'c', 'Store decor', 'Andheri'); select pg_temp.child('decorB', 'c', 'Store decor', 'Bandra'); select pg_temp.child('decorH', 'c', 'Store decor', 'Ahmedabad'); select pg_temp.child('ad', 'c', 'Instagram and Facebook ads', 'Instagram and Facebook ads');
select pg_temp.put('many', 'item', jsonb_build_object('activity_id', pg_temp.g('infl'), 'names', jsonb_build_array('Riya', 'Tara'), 'due_on', pg_temp.d(-1), 'outputs', '[{"name":"Reels","qty":3},{"name":"Stories","qty":2}]'::jsonb));
select pg_temp.child('riya', 'c', 'Influencer collaboration', 'Riya'); select pg_temp.child('tara', 'c', 'Influencer collaboration', 'Tara');
select pg_temp.put('b1', 'item', jsonb_build_object('activity_id', pg_temp.g('pole'), 'name', 'SV Road', 'owner_id', pg_temp.pid('Doer'), 'due_on', pg_temp.d(0), 'outputs', '[{"name":"Banners","qty":30}]'::jsonb));
select is((select r ->> 'waiting' from pg_temp.line('c') r), '0', 'Every plan is written');
select is((select concat_ws('|', w ->> 'held', w ->> 'held_by') from pg_temp.work('b1') w), 'Permission received|' || pg_temp.pid('Planner'), 'The banners wait for the permission, and it says whose turn it is');
select is((select w ->> 'held' from pg_temp.work('ad') w), null, 'while the ads can go ahead');
select throws_ok($$ select pg_temp.st('c', 'pole.permission', 'skip') $$, '22023', 'Write why this is not needed', 'Leaving out a fact that must be confirmed needs a reason');
select throws_ok($$ select marketing_simple_step(pg_temp.step('c', 'pole.permission'), 99, 'done') $$, 'PT409', null, 'An old screen changes nothing');
select lives_ok($$ select pg_temp.st('c', 'pole.permission', 'done', 'BMC letter 12/4') $$, 'The permission is confirmed by a person');
select is((select w ->> 'held' from pg_temp.work('b1') w), null, 'and the banners can go up');
select is(pg_temp.look(format('select count(*) from notifications where user_profile_id = %L and message = ''Pole banners can go ahead: Permission received.''', pg_temp.pid('Doer'))), '1', 'The person who puts them up hears it once');
select pg_temp.login('Doer');
select throws_ok($$ select pg_temp.st('c', 'pole.made', 'skip', 'No') $$, '42501', null, 'A person of one line does not decide what the activity needs');
select lives_ok($$ select pg_temp.st('c', 'influencer.rights', 'done') $$, 'but confirms what is theirs');
select throws_ok($$ select marketing_simple_tick(pg_temp.step('c', 'influencer.tip'), true) $$, '22023', 'This is guidance. There is nothing to tick.', 'Guidance cannot be ticked');

-- 3. One save for one update -------------------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.rec('b1', jsonb_build_object('outputs', pg_temp.came('b1', 'Banners', '20'), 'links', '["photos.example.com/svroad"]'::jsonb)) $$, '20 of 30 banners and a proof in one save');
select is((select concat_ws('|', w ->> 'is_done', w ->> 'started', w #>> '{units,0,done}', w #>> '{units,0,qty}') from pg_temp.work('b1') w), 'false|true|20.00|30.00', 'It is partly delivered, not done');
select is((select concat_ws('|', i ->> 'started', i #>> '{outputs,0,done}', jsonb_array_length(i -> 'files')) from jsonb_array_elements(marketing_simple_campaign(pg_temp.g('b1')) -> 'activities') a, jsonb_array_elements(a -> 'items') i where i ->> 'id' = pg_temp.g('b1')::text), 'true|20.00|1', 'the same in the campaign');
select throws_ok($$ select pg_temp.rec('b1', '{"finish":true}') $$, '22023', 'Only 20 of 30 Banners received. Save the progress, or close it with less and write why.', 'It is not confirmed as complete while some are missing');
select throws_ok($$ select marketing_simple_record(pg_temp.g('b1'), 1, '{}') $$, 'PT409', null, 'A second save from the same screen is refused');
select is(pg_temp.look(format('select count(*) from marketing.evidence where activity_id = %L', pg_temp.g('b1'))), '1', 'and adds no second proof');
select throws_ok($$ select pg_temp.rec('b1', jsonb_build_object('outputs', pg_temp.came('b1', 'Banners', '30'), 'finish', true, 'links', '["photos.example.com/2"]'::jsonb, 'files', '[{"path":"nowhere/activity/x/y.jpg","file_name":"y.jpg"}]'::jsonb)) $$, '22023', 'Upload the file first', 'A file that did not arrive refuses the whole save');
select is(pg_temp.look(format('select d.delivered_qty || ''|'' || (select count(*) from marketing.evidence e where e.activity_id = d.activity_id) from marketing.deliverables d where d.activity_id = %L', pg_temp.g('b1'))), '20.00|1', 'and nothing of it is kept');
select pg_temp.keep('photo', pg_temp.g('company') || '/activity/' || pg_temp.g('b1') || '/' || gen_random_uuid() || '.jpg');
insert into storage.objects (bucket_id, name, owner_id, metadata) select 'marketing-evidence', v, auth.uid()::text, '{"mimetype":"image/jpeg","size":1000}' from kept where k = 'photo';
select lives_ok($$ select pg_temp.rec('b1', jsonb_build_object('outputs', pg_temp.came('b1', 'Banners', '30'), 'finish', true, 'files', jsonb_build_array(jsonb_build_object('path', (select v from kept where k = 'photo'), 'file_name', 'sv.jpg')))) $$, 'The last ten, the photo and the confirmation in one save');
select is((select concat_ws('|', w ->> 'is_done', w ->> 'is_short', w ->> 'on_time') from pg_temp.work('b1') w), 'true|false|true', 'and it is done, on time');
select throws_ok($$ select pg_temp.rec('decorA', '{"note":"x","finish":true}') $$, '42501', null, 'not the work of another person');
select throws_ok($$ select pg_temp.rec('riya', '{"hello":1}') $$, '22023', 'Unknown details', 'nor details it does not know');

-- 4. Less than promised ----------------------------------------------------------------------------------------------------------
select throws_ok($$ select pg_temp.rec('riya', jsonb_build_object('outputs', pg_temp.came('riya', 'Reels', '2', 'Stories', '5'), 'finish', true, 'links', '["instagram.com/r"]'::jsonb)) $$, '22023', 'Only 2 of 3 Reels received. Save the progress, or close it with less and write why.', 'More stories do not make up for a missing reel');
select throws_ok($$ select pg_temp.rec('riya', jsonb_build_object('outputs', pg_temp.came('riya', 'Reels', '2', 'Stories', '2'), 'finish', true, 'short', true, 'links', '["instagram.com/r"]'::jsonb)) $$, '22023', null, 'Closing with less needs the reason');
select lives_ok($$ select pg_temp.rec('riya', jsonb_build_object('outputs', pg_temp.came('riya', 'Reels', '2', 'Stories', '2'), 'finish', true, 'short', true, 'note', 'She was travelling', 'on', pg_temp.d(-1), 'links', '["instagram.com/r"]'::jsonb, 'result', '{"visitors":30,"enquiries":0}'::jsonb)) $$, 'With the reason, the link and the result it closes in one save');
select is((select concat_ws('|', w ->> 'is_done', w ->> 'is_short', w ->> 'done_on') from pg_temp.work('riya') w), 'true|true|' || pg_temp.d(-1), 'Done, less than promised, on its real day');
select pg_temp.login('Planner');
select is((select concat_ws('|', g ->> 'done', g ->> 'short') from jsonb_array_elements(marketing_simple_agencies()) g where g ->> 'name' = 'Barcode Entertainment'), '1|1', 'and it counts against the agency');
select is(pg_temp.line('c') -> 'recorded', '["enquiries", "visitors"]'::jsonb, 'No enquiries is a result; buyers are not recorded yet');

-- 5. The stores, and a problem that stops only its own work --------------------------------------------------------------------
select lives_ok($$ select pg_temp.go('tara', 'problem', '{"note":"Unwell"}') $$, 'One influencer has a problem');
select is((select w ->> 'has_problem' from pg_temp.work('ad') w), 'false', 'the ads go on');
select pg_temp.login('StoreAndheri');
select is((select string_agg(w ->> 'title', ',' order by w ->> 'title') from jsonb_array_elements(marketing_simple_work(null, null, false, true) -> 'rows') w), 'Andheri', 'A store manager sees the work of the store only');
select is((select concat_ws('|', r ->> 'items', r ->> 'whole', r ->> 'budget', r ->> 'visitors') from pg_temp.line('c') r), '1|false|0', 'also in the totals, which say that they are only a part');
select lives_ok($$ select pg_temp.rec('decorA', '{"note":"Done before opening","finish":true}') $$, 'and confirms it in one step');
select throws_ok($$ select pg_temp.rec('decorB', '{"note":"x","finish":true}') $$, '42501', null, 'not for another store');
select throws_ok($$ select pg_temp.shut('c', true) $$, '42501', null, 'and does not close the campaign');
select throws_ok($$ select marketing_simple_shorten(pg_temp.g('c'), 1, false) $$, '42501', null, 'or change its checklist');

-- 6. The last day has passed: ended, not closed ----------------------------------------------------------------------------------
select pg_temp.login('Planner');
select throws_ok($$ select pg_temp.shut('c', true) $$, '22023', 'Not finished yet: 4 to deliver. Finish it, or write why it will not happen.', 'It is not closed with work open');
select pg_temp.go('tara', 'cancel', '{"note":"Did not happen"}'); select pg_temp.rec('ad', jsonb_build_object('outputs', '[]'::jsonb, 'note', 'Live since Monday', 'finish', true)); select pg_temp.rec('decorB', '{"note":"ok","finish":true}');
select lives_ok($$ select pg_temp.rec('decorH', '{"note":"ok","finish":true}') $$, 'Everything is delivered or explained');
select throws_ok($$ select pg_temp.shut('c', true) $$, '22023', '7 tasks are still open. Write why the campaign can be closed.', 'Tasks nobody did are explained, not ticked');
select lives_ok($$ select pg_temp.shut('c', true, 'Decor comes down on Monday') $$, 'Then it is closed by a person');
select is((select concat_ws('|', r ->> 'closed', r ->> 'state', r ->> 'ready_done', r ->> 'ready') from pg_temp.line('c') r), 'true|finished|2|7', 'and the open tasks still say that they were not done');
select is((select count(*)::int from jsonb_array_elements(marketing_simple_work() -> 'rows') w where w ->> 'campaign_id' = pg_temp.g('c')::text), 0, 'Nobody is asked for them any more');
select throws_ok($$ select pg_temp.go('b1', 'reopen') $$, '22023', 'This campaign is closed. Open it again first.', 'What was reviewed does not change by accident');
select lives_ok($$ select pg_temp.put('late', 'result', jsonb_build_object('campaign_id', pg_temp.g('c'), 'customers', 12)) $$, 'A result that comes later is still entered');
select lives_ok($$ select pg_temp.shut('c', false) $$, 'It can be opened again');
select is((select concat_ws('|', r ->> 'closed', r ->> 'done', r ->> 'customers') from pg_temp.line('c') r), 'false|6|12', 'with everything as it was');
select lives_ok($$ select pg_temp.put('c0', 'campaign', jsonb_build_object('name', 'Nothing measured', 'start', pg_temp.d(-3), 'end', pg_temp.d(-1))) $$, 'A campaign without results');
select throws_ok($$ select pg_temp.shut('c0', true) $$, '22023', 'Enter the results, or write why there are none', 'is not closed as if they were zero');
select lives_ok($$ select pg_temp.shut('c0', true, null, 'Only a wish, nothing to measure') $$, 'but with the reason');
select is((select concat_ws('|', r -> 'recorded', r ->> 'no_results_reason') from pg_temp.line('c0') r), '[]|Only a wish, nothing to measure', 'which is shown');
select pg_temp.put('cf', 'campaign', jsonb_build_object('name', 'Still running', 'start', pg_temp.d(-3), 'end', pg_temp.d(9)));
select throws_ok($$ select pg_temp.shut('cf', true, 'x', 'x') $$, '22023', null, 'A campaign is not closed before its last day');

-- 7. A copy --------------------------------------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.put('c2', 'campaign', jsonb_build_object('name', 'Next year', 'branch_ids', jsonb_build_array(pg_temp.g('bandra')), 'start', pg_temp.d(359), 'end', pg_temp.d(365), 'copy_from', pg_temp.g('c'))) $$, 'The campaign is copied');
select is((select concat_ws('|', r ->> 'done', r ->> 'ready', r ->> 'ready_done', r ->> 'visitors', r -> 'recorded', r ->> 'started') from pg_temp.line('c2') r), '0|7|0|0|[]|0', 'with its short checklist, nothing done and no results');

-- 8. A campaign that still has the long checklist -------------------------------------------------------------------------------
reset role;
update marketing.kinds k set steps = f.steps from (select side, kind, jsonb_agg(jsonb_build_object('title', title, 'from', due_from, 'days', due_days) order by pos) as steps from marketing.first_steps() group by 1, 2) f where k.tenant_id = pg_temp.g('company') and k.side = f.side and k.name = f.kind;
set local role authenticated;
select pg_temp.login('Planner');
select pg_temp.put('old', 'campaign', jsonb_build_object('name', 'Earlier campaign', 'branch_ids', jsonb_build_array(pg_temp.g('bandra')), 'start', pg_temp.d(-10), 'end', pg_temp.d(-1), 'activities', jsonb_build_array(jsonb_build_object('kind_id', pg_temp.kind('Pole banners')), jsonb_build_object('kind_id', pg_temp.kind('Instagram and Facebook ads')))));
select pg_temp.child('opole', 'old', 'Pole banners', null);
select pg_temp.put('mine', 'step', jsonb_build_object('activity_id', pg_temp.g('opole'), 'title', 'Price agreed', 'due_on', pg_temp.d(0)));
reset role;
-- What the migration did to campaigns that were there.
update marketing.steps t set code = f.code, stage = f.stage, level = f.level, auto = case when t.done_at is null then f.auto end from marketing.first_steps() f, marketing.activities a, marketing.kinds k
 where t.campaign_id = pg_temp.g('old') and a.id = t.activity_id and k.id = a.kind_id and k.side = f.side and k.name = f.kind and t.title = f.title and t.sort_order = f.pos * 10;
select marketing.use_ready_steps(pg_temp.g('company'));
set local role authenticated;
select pg_temp.login('Planner');
select is(pg_temp.look(format('select count(*) || ''|'' || count(code) from marketing.steps where campaign_id = %L', pg_temp.g('old'))), '13|12', 'The person''s own task with the same words is not taken for a ready one');
select is((select (marketing_simple_campaign(pg_temp.g('old')) ->> 'can_shorten')), 'true', 'The shorter checklist is offered');
select pg_temp.st('old', 'pole.design', 'done');
select is((select string_agg((x ->> 'what') || ':' || (x ->> 'title'), ', ' order by x ->> 'what', x ->> 'title') from jsonb_array_elements(marketing_simple_shorten(pg_temp.g('old'), null)) x where x ->> 'activity' = 'Pole banners' and x ->> 'what' <> 'drop'), 'add:Banners designed and printed, add:Logo, address and offer must be easy to read from the road, keep:Banners removed or renewed, keep:Permission received', 'It is shown first: what is added and what stays');
select is(pg_temp.look(format('select count(*) from marketing.steps where campaign_id = %L and level = ''tip''', pg_temp.g('old'))), '0', 'and looking changes nothing');
select throws_ok($$ select marketing_simple_shorten(pg_temp.g('old'), 99, true) $$, 'PT409', null, 'Someone else''s change is not overwritten');
select lives_ok($$ select marketing_simple_shorten(pg_temp.g('old'), pg_temp.ver('campaigns', pg_temp.g('old')), true) $$, 'Then it is applied');
select is(pg_temp.look(format('select count(*) filter (where done_at is not null) || ''|'' || count(*) filter (where level <> ''tip'' and done_at is null) from marketing.steps where campaign_id = %L', pg_temp.g('old'))), '1|6', 'Only what was done is done; 6 things are open instead of 12');
select is(pg_temp.look(format('select count(*) from marketing.steps where campaign_id = %L and title = ''Permission received'' and level = ''must'' and done_at is null', pg_temp.g('old'))), '1', 'The permission is still asked for');
select is((select marketing_simple_campaign(pg_temp.g('old')) ->> 'can_shorten'), 'false', 'It is offered once');
select is(pg_temp.look(format('select count(*) from audit_logs where action = ''marketing_checklist_shortened'' and record_id = %L', pg_temp.g('old'))), '1', 'and is in the audit log');

-- 9. What the record proves by itself ---------------------------------------------------------------------------------------------
select pg_temp.put('ob', 'item', jsonb_build_object('activity_id', pg_temp.g('opole'), 'name', 'Link Road', 'outputs', '[{"name":"Banners","qty":2}]'::jsonb));
reset role;
update marketing.steps set code = null where campaign_id = pg_temp.g('old') and code = 'pole.photos';
insert into marketing.steps (tenant_id, campaign_id, activity_id, title, code, stage, auto, due_on, owner_id) values (pg_temp.g('company'), pg_temp.g('old'), pg_temp.g('opole'), 'Photo of every location received', 'pole.photos', 'run', 'photos', pg_temp.d(0), pg_temp.pid('Planner'));
set local role authenticated;
select pg_temp.rec('ob', jsonb_build_object('outputs', pg_temp.came('ob', 'Banners', '2'), 'finish', true, 'links', '["photos.example.com/x"]'::jsonb));
select is(pg_temp.look(format('select done_at is null from marketing.steps where id = %L', pg_temp.step('old', 'pole.photos'))), 'true', 'A link is not a photo: the entry stays open');
select pg_temp.go('ob', 'reopen');
select pg_temp.keep('photo2', pg_temp.g('company') || '/activity/' || pg_temp.g('ob') || '/' || gen_random_uuid() || '.jpg');
insert into storage.objects (bucket_id, name, owner_id, metadata) select 'marketing-evidence', v, auth.uid()::text, '{"mimetype":"image/jpeg","size":1000}' from kept where k = 'photo2';
select pg_temp.rec('ob', jsonb_build_object('finish', true, 'files', jsonb_build_array(jsonb_build_object('path', (select v from kept where k = 'photo2'), 'file_name', 'x.jpg'))));
select is(pg_temp.look(format('select auto_done || ''|'' || (done_by = %L) from marketing.steps where id = %L', pg_temp.pid('Planner'), pg_temp.step('old', 'pole.photos'))), 'true|true', 'A photo at every location satisfies it, in the name of whoever recorded it');
select is(pg_temp.look(format('select done_at is null from marketing.steps where id = %L', pg_temp.step('old', 'pole.permission'))), 'true', 'A photo is no permission');
select pg_temp.go('ob', 'reopen');
select is(pg_temp.look(format('select done_at is null from marketing.steps where id = %L', pg_temp.step('old', 'pole.photos'))), 'true', 'Opened again, it is open again');
select is(pg_temp.look(format('select done_at is not null from marketing.steps where id = %L', pg_temp.step('old', 'pole.design'))), 'true', 'What a person confirmed is never undone');

-- 10. More than 600 lines -------------------------------------------------------------------------------------------------------------
select pg_temp.put('big', 'activity', jsonb_build_object('campaign_id', pg_temp.g('cf'), 'name', 'Many places', 'side', 'offline'));
select pg_temp.put('x' || n, 'item', jsonb_build_object('activity_id', pg_temp.g('big'), 'due_on', pg_temp.d(7), 'names', (select jsonb_agg('Place ' || n || '-' || i) from generate_series(1, 100) i))) from generate_series(1, 7) n;
select is((select concat_ws('|', w ->> 'total', jsonb_array_length(w -> 'rows')) from marketing_simple_work(pg_temp.d(7), pg_temp.d(7)) w), '700|600', 'The total is true');
select is((select count(distinct x ->> 'id')::int from (select marketing_simple_work(pg_temp.d(7), pg_temp.d(7)) -> 'rows' r union all select marketing_simple_work(pg_temp.d(7), pg_temp.d(7), false, false, 600) -> 'rows') q, jsonb_array_elements(q.r) x), 700, 'and the second part has the rest');

-- 11. Nobody else ----------------------------------------------------------------------------------------------------------------------
select pg_temp.login('Outsider');
select throws_ok($$ select pg_temp.rec('ob', '{"note":"x"}') $$, '42501', null, 'Another company records nothing');
select throws_ok($$ select pg_temp.st('old', 'pole.permission', 'done') $$, '42501', null, 'confirms nothing');
select throws_ok($$ select pg_temp.shut('c', true, 'x', 'x') $$, '42501', null, 'closes nothing');
select throws_ok($$ select marketing_simple_shorten(pg_temp.g('old'), 1, true) $$, '42501', null, 'and changes no checklist');
select pg_temp.login('NoAccess'); select throws_ok($$ select marketing_simple_record(pg_temp.g('ob'), 1, '{}') $$, '42501', null, 'Someone without Marketing cannot');
select pg_temp.login('Inactive'); select throws_ok($$ select marketing_simple_close(pg_temp.g('c'), 1, true) $$, '42501', null, 'nor someone who left');
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select marketing_simple_step(pg_temp.g('ob'), 1, 'done') $$, '42501', null, 'nor someone signed out');
select throws_ok($$ select * from marketing.v_steps $$, '42501', null, 'The tables stay closed');
set local role anon; select throws_ok($$ select public.marketing_simple_record(null, 1, '{}') $$, '42501', null, 'for visitors too');
set local role service_role; select throws_ok($$ select public.marketing_simple_close(null, 1, true) $$, '42501', null, 'and the service key');
reset role;

-- 12. The daily message --------------------------------------------------------------------------------------------------------------------
update marketing.settings set reminders_enabled = true where tenant_id = pg_temp.g('company');
delete from notifications where tenant_id = pg_temp.g('company');
select marketing.run_reminders((pg_temp.d(0) || ' 10:00')::timestamp at time zone 'Asia/Kolkata');
select is((select max(n) from (select count(*) n from notifications where tenant_id = pg_temp.g('company') and title = 'Your marketing work today' group by user_profile_id) q)::int, 1, 'One message a day to each person, as before');
select * from finish();
rollback;
