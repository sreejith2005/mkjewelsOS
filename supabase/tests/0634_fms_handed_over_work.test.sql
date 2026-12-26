begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir helpers/fms_visit_assignment_fixture.psql

-- a (workflow owner) started the run and chose b for "Call". b passes "Demo" to c.
-- To test a plain employee as the person handing over, b is that employee (staff).
create temporary table run(request jsonb,preview jsonb,result jsonb);
grant all on run to authenticated;
create function pg_temp.fx(text) returns uuid language sql as $$ select id from visit_assignment_fixture where name=$1 $$;
create function pg_temp.act_as(text) returns void language sql as $$ select set_config('request.jwt.claim.sub',pg_temp.fx($1||'_auth')::text,true) $$;
create function pg_temp.visit(text) returns uuid language sql security definer as $$
  select w.id from fms_instance_stages w join fms_stages s on s.id=w.fms_stage_id
  where w.fms_instance_id=(select id from visit_assignment_fixture where name='instance') and s.stage_key=$1 $$;
create function pg_temp.listed() returns jsonb language sql as $$ select get_fms_handed_over_work() $$;

select pg_temp.act_as('b');
insert into run(request) values(jsonb_build_object('kind','stage_form','instanceStageId',pg_temp.visit('call'),'formTemplateId',pg_temp.fx('form'),
  'answers',jsonb_build_object('next_employee',pg_temp.fx('c'))));
update run set preview=preview_fms_work_transition(request);
update run set result=transition_fms_work_with_audit(request,gen_random_uuid(),'[]',preview->>'fingerprint');

select is((pg_temp.listed()->>'total')::int,1,'the employee who passed the step on still sees it');
select is(pg_temp.listed()#>>'{records,0,assignees,0}','EMPLOYEE C','with the person now holding it');
select is(pg_temp.listed()#>>'{records,0,canFill}','false','an unmarked step is view only');
select lives_ok(format('select get_fms_assigned_stage(%L,%L)',pg_temp.fx('instance'),pg_temp.visit('demo')),'and can be opened');
update run set request=jsonb_build_object('kind','stage_form','instanceStageId',pg_temp.visit('demo'),'formTemplateId',pg_temp.fx('form'),
  'answers',jsonb_build_object('next_employee',pg_temp.fx('d')));
select throws_ok('select preview_fms_work_transition((select request from run))','42501',null,'but not filled');

select pg_temp.act_as('d');
select is((pg_temp.listed()->>'total')::int,0,'an unrelated employee sees nothing');
select is(fms_can_fill_for_assignee(pg_temp.visit('demo')),false,'and cannot fill it');

reset role;
-- Publishing a later version with the mark covers this already-running visit.
select pg_temp.act_as('a');
set local role authenticated;
insert into visit_assignment_fixture select 'marked',create_fms_revision_with_audit(pg_temp.fx('flow'));
reset role;
update fms_stages set planned_time_rule=planned_time_rule||'{"assignerCanFill":true}' where fms_flow_id=pg_temp.fx('marked') and stage_key='demo';
set local role authenticated;
select lives_ok($$select publish_fms_flow_with_audit(pg_temp.fx('marked'))$$,'a marked workflow publishes');

select pg_temp.act_as('d');
select is(fms_can_fill_for_assignee(pg_temp.visit('demo')),false,'the mark alone gives nobody else access');
select pg_temp.act_as('b');
select is(pg_temp.listed()#>>'{records,0,canFill}','true','the person who handed it over may now fill it');
update run set preview=preview_fms_work_transition(request);
select is((select preview#>>'{destinations,0,selectedUserId}' from run),pg_temp.fx('d')::text,'the next owner comes from the answers');
update run set result=transition_fms_work_with_audit(request,gen_random_uuid(),'[]',preview->>'fingerprint');
reset role;
select is((select status::text from fms_instance_stages where id=pg_temp.visit('demo')),'completed','filling on behalf completes the step');
select is((select completed_by from fms_instance_stages where id=pg_temp.visit('demo')),pg_temp.fx('b'),'recorded as completed by the person who filled it');
select is((select assigned_to from fms_instance_stages where id=pg_temp.visit('negotiation')),array[pg_temp.fx('d')],'the workflow moves on to the chosen employee');
set local role authenticated;
select is((pg_temp.listed()->>'total')::int,1,'the next step, passed on by that completion, is listed');
select is(pg_temp.listed()#>>'{records,0,canFill}','false','and is view only because it is not marked');

reset role;
select is(has_function_privilege('authenticated','fms_handed_over_by_me(uuid)','EXECUTE'),false,'the helper has no client grant');
select is(has_function_privilege('anon','get_fms_handed_over_work(text,integer,integer)','EXECUTE'),false,'signed-out callers cannot list');
select ok(position('checklist_tasks.fms.handed_over' in (select prosrc from pg_proc where proname='get_fms_handed_over_work'))>0,'the list checks its Developer Mode part');
select ok(exists(select 1 from feature_registry() where id='checklist_tasks.fms.handed_over'),'the part is registered');
select * from finish();
rollback;
