-- Workflow Test Studio (0689): the copied engine behaves like the live one, writes nothing live, and is closed to others.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
\ir helpers/fms_visit_assignment_fixture.psql
reset role;
create function pg_temp.id(n text) returns uuid language sql stable as $$ select id from visit_assignment_fixture where name=n $$;

-- ------------------------------------------------------------------ building blocks
create function pg_temp.stage(k text,n integer,t text,nxt text,extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('key',k,'name',initcap(k),'type',t,'order',n,'required',true,'completionRule',case when t='approval' then 'manager_approval' else 'any_doer' end,
    'checklist','[]'::jsonb,'branchRules','[]'::jsonb,'parallelTargetStageKeys','[]'::jsonb,'joinRequiredStageKeys','[]'::jsonb,'defaultNextStageKey',nxt,
    'assigneeRules',case when t in ('form','task','approval') then jsonb_build_array(jsonb_build_object('type','specific_user','userProfileId',pg_temp.id(case when t='approval' then 'a' else 'b' end),'order',0)) else '[]'::jsonb end,
    'sla',case when t in ('form','task','approval') and n>0 then '{"deadlineEnabled":true,"timingMethod":"tat_hours","tatHours":4,"dueDate":"","assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb else '{"deadlineEnabled":false}'::jsonb end))
    ||case when n=0 and t='form' then jsonb_build_object('formTemplateId',pg_temp.id('form')) else '{}'::jsonb end||extra $$;
create function pg_temp.rule(src text,k text,op text,val text,target text,n integer) returns jsonb language sql as $$
  select jsonb_build_object('id',gen_random_uuid(),'source',src,'sourceKey',k,'operator',op,'value',val,'nextStageKey',target,'order',n,'label',target) $$;
create function pg_temp.flow(n text,stages jsonb,more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('name',n,'scope','tenant','assignmentVersion',2,'startMode','form','stages',stages)||more $$;
create function pg_temp.ans(client text,nxt text default 'b') returns jsonb language sql as $$ select jsonb_build_object('client_name',client,'next_employee',pg_temp.id(nxt)) $$;
create function pg_temp.be(n text) returns void language sql as $$ select set_config('request.jwt.claim.sub',(select id::text from visit_assignment_fixture where name=n||'_auth'),true) $$;

-- ------------------------------------------------------------------ the same script through live work and through a test
-- Read past RLS: the last actor of a script may not see every employee or rule.
create function pg_temp.live_trace(inst uuid) returns jsonb language sql security definer set search_path=public as $$
  select jsonb_build_object('status',(select status from fms_instances where id=inst),'outcome',(select outcome from fms_instance_outcomes where fms_instance_id=inst),
    'visits',(select jsonb_agg(jsonb_build_object('stage',d.stage_key,'visit',x.visit_number,'status',x.status,'outcome',x.outcome,'people',(select jsonb_agg(p.employee_name order by p.employee_name) from user_profiles p where p.id=any(x.assigned_to)),
        'due',to_char(x.planned_datetime at time zone 'Asia/Kolkata','YYYY-MM-DD HH24'),'to',(select jsonb_agg(t.stage_key order by t.stage_key) from fms_visit_transitions e join fms_stages t on t.id=e.target_stage_id where e.source_instance_stage_id=x.id),
        'rule',(select r.sort_order from fms_branch_rules r where r.id=x.branch_rule_id),'depth',cardinality(x.execution_path)) order by d.stage_key,x.visit_number) from fms_instance_stages x join fms_stages d on d.id=x.fms_stage_id where x.fms_instance_id=inst)) $$;
create function pg_temp.live(def jsonb,script jsonb) returns jsonb language plpgsql as $$
declare f uuid; starter uuid; s jsonb; req jsonb; pre jsonb; res jsonb; inst uuid; v fms_instance_stages; st fms_stages; errors jsonb:='[]';
begin
  perform pg_temp.be('a');
  f:=save_fms_flow_draft_with_audit(null,jsonb_build_object('assignment_version',2,'name',def->>'name','description','','scope_type','tenant','branch_id','','department_id','','trigger_type','manual','is_active',true),def->'stages');
  perform publish_fms_flow_with_audit(f);
  for s in select value from jsonb_array_elements(script) loop
    begin
      perform pg_temp.be(s->>'as');
      if inst is null then
        select id into starter from fms_starter_assignments where fms_flow_id=f and user_profile_id=pg_temp.id(s->>'as') and status='pending';
        req:=jsonb_build_object('kind','starter_form','starterAssignmentId',starter,'formTemplateId',pg_temp.id('form'),'answers',s->'answers');
      else
        select x.* into v from fms_instance_stages x join fms_stages d on d.id=x.fms_stage_id where x.fms_instance_id=inst and d.stage_key=s->>'at' and x.status in ('pending','in_progress','in_review','overdue') order by visit_number desc limit 1;
        select * into st from fms_stages where id=v.fms_stage_id;
        req:=jsonb_build_object('kind',case when st.step_type='approval' then 'review' when st.form_template_id is not null and s?'answers' then 'stage_form' else 'complete' end,'instanceStageId',v.id,'formTemplateId',st.form_template_id,
          'answers',coalesce(s->'answers','{}'),'outcome',coalesce(s->>'outcome',''),'decision',s->>'decision','remark',coalesce(s->>'remark',''),'checklist',coalesce(s->'checklist','{}'));
      end if;
      pre:=preview_fms_work_transition(req,'[]'); res:=transition_fms_work_with_audit(req,gen_random_uuid(),'[]',pre->>'fingerprint'); inst:=coalesce(inst,(res->>'instanceId')::uuid);
      errors:=errors||'null'::jsonb;
    exception when others then errors:=errors||to_jsonb(sqlerrm); end;
  end loop;
  perform pg_temp.be('a');
  return jsonb_build_object('errors',errors)||pg_temp.live_trace(inst);
end $$;
create function pg_temp.trace(run uuid) returns jsonb language sql security definer as $$
  select jsonb_build_object('status',(select status from fms_test.fms_instances where id=r.sandbox_instance_id),'outcome',(select outcome from fms_test.fms_instance_outcomes where fms_instance_id=r.sandbox_instance_id),
    'visits',(select jsonb_agg(jsonb_build_object('stage',d.stage_key,'visit',x.visit_number,'status',x.status,'outcome',x.outcome,'people',(select jsonb_agg(p.employee_name order by p.employee_name) from public.user_profiles p where p.id=any(x.assigned_to)),
        'due',to_char(x.planned_datetime at time zone 'Asia/Kolkata','YYYY-MM-DD HH24'),'to',(select jsonb_agg(t.stage_key order by t.stage_key) from fms_test.fms_visit_transitions e join fms_test.fms_stages t on t.id=e.target_stage_id where e.source_instance_stage_id=x.id),
        'rule',(select r.sort_order from fms_test.fms_branch_rules r where r.id=x.branch_rule_id),'depth',cardinality(x.execution_path)) order by d.stage_key,x.visit_number) from fms_test.fms_instance_stages x join fms_test.fms_stages d on d.id=x.fms_stage_id where x.fms_instance_id=r.sandbox_instance_id))
  from fms_test.runs r where id=run $$;
create temp table studio(name text primary key,run jsonb,last jsonb);
grant all on studio to authenticated;
create function pg_temp.act(n text,action jsonb) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform pg_temp.be('a');
  select advance_fms_test_run((run->>'id')::uuid,action,gen_random_uuid(),(run->>'lastSeq')::integer) into r from studio where name=n;
  update studio set run=r->'run',last=r where name=n; return r;
end $$;
create function pg_temp.open_visit(n text,k text) returns text language sql as $$
  select v->>'id' from studio,jsonb_array_elements(run->'visits') v where name=n and v->>'stageKey'=k and v->>'status' in ('pending','in_progress','in_review','overdue') order by (v->>'visit')::integer desc limit 1 $$;
create function pg_temp.test(n text,def jsonb,script jsonb) returns jsonb language plpgsql as $$
declare s jsonb; r jsonb; errors jsonb:='[]'; first boolean:=true; begin
  perform pg_temp.be('a');
  insert into studio select n,x->'run',x from create_fms_test_run(null,def,jsonb_build_object('starterId',pg_temp.id(script#>>'{0,as}'))) x;
  for s in select value from jsonb_array_elements(script) loop
    if first then r:=pg_temp.act(n,jsonb_build_object('kind','start','answers',s->'answers'));
    else r:=pg_temp.act(n,(s-'as'-'at')||jsonb_build_object('kind','submit','visitId',pg_temp.open_visit(n,s->>'at'),'actorId',pg_temp.id(s->>'as'))); end if;
    if not (first and r->'result' ? 'error') then first:=false; end if;
    errors:=errors||coalesce(r#>'{result,error}','null'::jsonb);
  end loop;
  return jsonb_build_object('errors',errors)||pg_temp.trace((r#>>'{run,id}')::uuid);
end $$;

-- ------------------------------------------------------------------ live tables before anything is tested
create function pg_temp.live_state() returns jsonb language plpgsql security definer as $$
declare t text; n bigint; h text; out jsonb:='{}'; begin
  for t in select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid=c.relnamespace where c.relkind='r' and s.nspname in ('public','customer','net','realtime','storage','fms_upload_private','attendance') and c.relname<>'audit_logs' loop
    execute format('select count(*),md5(coalesce(string_agg(md5(x::text),'''' order by md5(x::text)),'''')) from %s x',t) into n,h; out:=out||jsonb_build_object(t,n||':'||h);
  end loop;
  select out||jsonb_build_object('reference sequence',last_value::text) into out from public.fms_reference_sequence;
  return out||jsonb_build_object('audit besides tests',(select count(*) from public.audit_logs where module<>'fms_test'));
end $$;

do $$ declare r record; begin for r in select oid::regprocedure::text f from pg_proc where pronamespace=pg_my_temp_schema() loop execute 'grant execute on function '||r.f||' to authenticated'; end loop; end $$;
set local role authenticated;
create temp table flows(name text primary key,def jsonb,script jsonb);
create temp table sides(name text primary key,live jsonb,test jsonb);
insert into flows values
('one step',pg_temp.flow('One step',jsonb_build_array(pg_temp.stage('start',0,'form',null))),jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')))),
('two steps',pg_temp.flow('Two steps',jsonb_build_array(pg_temp.stage('start',0,'form','call'),pg_temp.stage('call',1,'task',null))),
  jsonb_build_array(jsonb_build_object('as','b','answers','{"client_name":"x"}'::jsonb),jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','call','as','c'),jsonb_build_object('at','call','as','b'))),
('decision',pg_temp.flow('Decision',jsonb_build_array(
    pg_temp.stage('start',0,'form','call'),
    pg_temp.stage('call',1,'task','again',jsonb_build_object('sla','{"deadlineEnabled":true,"timingMethod":"tat_hours","tatHours":2,"dueDate":"","decisionMode":"decision","decisionOptions":[{"key":"yes","label":"Yes"},{"key":"no","label":"No"},{"key":"later","label":"Later"}],"assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb,
      'branchRules',jsonb_build_array(pg_temp.rule('outcome',null,'equals','yes','won',0),pg_temp.rule('outcome',null,'equals','no','lost',1)))),
    pg_temp.stage('again',2,'task','call'),
    pg_temp.stage('won',3,'end',null,'{"sla":{"deadlineEnabled":false,"terminal":{"outcome":"won"}}}'),pg_temp.stage('lost',4,'end',null,'{"sla":{"deadlineEnabled":false,"terminal":{"outcome":"lost","reasonCode":"price_too_high"}}}'))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','call','as','b'),jsonb_build_object('at','call','as','b','outcome','later'),jsonb_build_object('at','again','as','b'),jsonb_build_object('at','call','as','b','outcome','maybe'),jsonb_build_object('at','call','as','b','outcome','no'))),
('form route',pg_temp.flow('Form route',jsonb_build_array(
    pg_temp.stage('start',0,'form','other',jsonb_build_object('branchRules',jsonb_build_array(pg_temp.rule('form_answer','client_name','equals','Yes','interested',0)))),
    pg_temp.stage('interested',1,'form',null,jsonb_build_object('formTemplateId',pg_temp.id('form'),'sla',jsonb_build_object('deadlineEnabled',false,'completionFormRequired',true,'assignment',jsonb_build_object('mode','previous_form','allowHandoff',true,'sources',jsonb_build_array(jsonb_build_object('sourceStageKey','start','formTemplateId',pg_temp.id('form'),'fieldKey','next_employee')))))),
    pg_temp.stage('other',2,'task',null))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('Yes','c')),jsonb_build_object('at','interested','as','b','answers',pg_temp.ans('y')),jsonb_build_object('at','interested','as','c','answers',pg_temp.ans('y')))),
('approval',pg_temp.flow('Approval',jsonb_build_array(pg_temp.stage('start',0,'form','check'),
    pg_temp.stage('check',1,'approval','gate','{"canReject":true,"canRequestRevision":true}'),
    pg_temp.stage('gate',4,'branch',null,jsonb_build_object('branchRules',jsonb_build_array(pg_temp.rule('outcome',null,'equals','rejected','redo',0),pg_temp.rule('outcome',null,'default',null,'done',1)))),
    pg_temp.stage('redo',2,'task','check',jsonb_build_object('requiresRemark',true,'checklist','[{"key":"photo","label":"Photo taken","required":true}]'::jsonb)),
    pg_temp.stage('done',3,'task',null,jsonb_build_object('completionRule','all_doers','allowMultipleDoers',true,'assigneeRules',jsonb_build_array(jsonb_build_object('type','specific_user','userProfileId',pg_temp.id('b'),'order',0),jsonb_build_object('type','specific_user','userProfileId',pg_temp.id('c'),'order',1)))))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','check','as','b','decision','approved'),jsonb_build_object('at','check','as','a','decision','rejected'),jsonb_build_object('at','redo','as','b'),
    jsonb_build_object('at','redo','as','b','remark','ok'),jsonb_build_object('at','redo','as','b','remark','ok','checklist','{"photo":true}'::jsonb),jsonb_build_object('at','check','as','a','decision','approved'),jsonb_build_object('at','done','as','b'),jsonb_build_object('at','done','as','c'))),
('parallel',pg_temp.flow('Parallel',jsonb_build_array(pg_temp.stage('start',0,'form','split'),
    pg_temp.stage('split',1,'parallel_start',null,'{"parallelTargetStageKeys":["inner","right"]}'),pg_temp.stage('inner',2,'parallel_start',null,'{"parallelTargetStageKeys":["left_a","left_b"]}'),
    pg_temp.stage('left_a',3,'task','inner_join'),pg_temp.stage('left_b',4,'task','inner_join'),pg_temp.stage('inner_join',5,'parallel_join','outer_join','{"joinRule":"all"}'),
    pg_temp.stage('right',6,'task','outer_join'),pg_temp.stage('outer_join',7,'parallel_join','last','{"joinRule":"all"}'),pg_temp.stage('last',8,'task',null))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','left_a','as','b'),jsonb_build_object('at','right','as','b'),jsonb_build_object('at','left_b','as','b'),jsonb_build_object('at','last','as','b'))),
('any join',pg_temp.flow('Any join',jsonb_build_array(pg_temp.stage('start',0,'form','split'),pg_temp.stage('split',1,'parallel_start',null,'{"parallelTargetStageKeys":["a","b"]}'),
    pg_temp.stage('a',2,'task','meet'),pg_temp.stage('b',3,'task','meet'),pg_temp.stage('meet',4,'parallel_join','stop','{"joinRule":"any"}'),pg_temp.stage('stop',5,'end',null,'{"sla":{"deadlineEnabled":false,"terminal":{"outcome":"won"}}}'))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','a','as','b'))),
('follow-up limit',pg_temp.flow('Follow-up limit',jsonb_build_array(pg_temp.stage('start',0,'form','call'),
    pg_temp.stage('call',1,'task','again',jsonb_build_object('sla','{"deadlineEnabled":true,"timingMethod":"tat_hours","tatHours":2,"dueDate":"","followUp":{"maxVisits":2,"onLimit":"escalate"},"assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb)),
    pg_temp.stage('again',2,'task','call',jsonb_build_object('sla','{"deadlineEnabled":false,"decisionMode":"yes_no","assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb,'branchRules',jsonb_build_array(pg_temp.rule('outcome',null,'equals','yes','bought',0)))),
    pg_temp.stage('bought',3,'task',null))),
  jsonb_build_array(jsonb_build_object('as','b','answers',pg_temp.ans('x')),jsonb_build_object('at','call','as','b'),jsonb_build_object('at','again','as','b','outcome','no'),jsonb_build_object('at','call','as','b'),jsonb_build_object('at','again','as','b','outcome','no')));

create temp table before_state as select pg_temp.live_state() s;
insert into sides(name,test) select name,pg_temp.test(name,def,script) from flows;
select is(pg_temp.live_state(),(select s from before_state),'eight complete tests change no live, customer, notification, storage, realtime or sequence state');
update sides set live=pg_temp.live(def,script) from flows where flows.name=sides.name;
select is(test,live,'parity with live work: '||name) from sides order by name;
select isnt(live->'visits',null,'the live side really ran: '||name) from sides order by name;
select is((select live->>'status' from sides where name=n),s,'live '||n||' ends '||s) from (values('decision','completed'),('approval','completed'),('parallel','completed'),('follow-up limit','on_hold'),('any join','completed')) x(n,s);

-- ------------------------------------------------------------------ what the tester is shown
select is((select run->>'finish' from studio where name='two steps'),'draft_boundary','a draft without an End Node stops at its draft boundary, not at "process complete"');
select is((select run->>'finish' from studio where name='decision'),'end_node','an End Node finishes the test');
select is((select run#>>'{outcome,reasonCode}' from studio where name='decision'),'price_too_high','the End Node outcome is reported');
create temp table ev as select s.name,e.* from studio s cross join lateral jsonb_to_recordset(get_fms_test_run((s.run->>'id')::uuid,0)->'events') e(seq integer,type text,"stageKey" text,"visitId" uuid,detail jsonb);
select is((select count(*)::integer from ev where type='stage_failed' and name='approval'),3,'each refused attempt is recorded with its reason');
select is((select array_agg(detail->>'targetKey' order by seq) from ev where name='decision' and type='route_selected'),array['call','again','call','lost'],'only the connections the engine crossed are reported');
select is((select jsonb_agg(jsonb_build_array(detail->'label',detail->'matched') order by seq) from ev where name='decision' and type='condition_evaluated' and detail->>'actual'='no'),'[["won",false],["lost",true]]','every route of a step is explained with its answer');
select ok((select count(*)=max(seq) from ev where name='parallel'),'events are numbered without gaps');
select ok(exists(select 1 from ev where name='parallel' and type='join_waiting' and jsonb_array_length(detail->'arrived')<jsonb_array_length(detail->'expected')),'a waiting join says which branches arrived');
select ok(exists(select 1 from ev where name='any join' and type='stage_cancelled' and "stageKey"='b'),'sibling work stopped by an End Node is cancelled, not completed');
select ok(exists(select 1 from ev where type='effect_simulated' and detail->>'effect'='create_task'),'a task is described, not created');

select is((select jsonb_path_query_array(run->'inputs','$[*].stageKey') from studio where name='decision'),'["start","call","again","call"]','accepted inputs are kept in order, so the test can be run again');
select is((select run->'reached' from studio where name='form route'),'["interested","start"]','a run lists the steps it reached, for coverage');
-- ------------------------------------------------------------------ test clock
insert into studio select 'clock',x->'run',x from create_fms_test_run(null,(select def from flows where name='two steps'),jsonb_build_object('starterId',pg_temp.id('b'))) x;
select lives_ok($$select pg_temp.act('clock',jsonb_build_object('kind','start','answers',pg_temp.ans('x')))$$,'clock test starts');
select lives_ok($$select pg_temp.act('clock','{"kind":"clock","minutes":4320}')$$,'the test clock moves three days');
select is((select v->>'overdue' from studio,jsonb_array_elements(run->'visits') v where name='clock' and v->>'stageKey'='call'),'true','an open step is overdue once the test clock passes its due time');
select ok((select last->'events' @> '[{"type":"stage_overdue"}]' from studio where name='clock'),'overdue is reported');
select lives_ok($$select pg_temp.act('clock',jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('clock','call'),'actorId',pg_temp.id('b')))$$,'late work can be completed');
select ok((select (e->'detail'->>'late')::boolean from studio,jsonb_array_elements(last->'events') e where name='clock' and e->>'type'='stage_completed'),'late completion is marked late');
select throws_ok($$select pg_temp.act('clock','{"kind":"clock","minutes":5}')$$,'23514',null,'a finished test cannot move on');

-- ------------------------------------------------------------------ hold, resume, cancel, evidence, idempotency, stale window
insert into studio select 'control',x->'run',x from create_fms_test_run(null,pg_temp.flow('Evidence',jsonb_build_array(pg_temp.stage('start',0,'form','call'),pg_temp.stage('call',1,'task',null,'{"requiresUpload":true}'))),jsonb_build_object('starterId',pg_temp.id('b'))) x;
select pg_temp.act('control',jsonb_build_object('kind','start','answers',pg_temp.ans('x')));
select pg_temp.act('control','{"kind":"hold","reason":"Waiting for the client"}');
select is((select run->>'status' from studio where name='control'),'on_hold','a test can be put on hold');
select is(pg_temp.act('control',jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('control','call'),'actorId',pg_temp.id('b')))#>>'{result,error}','FMS work is no longer actionable','held work cannot be completed');
select pg_temp.act('control','{"kind":"resume"}');
select is(pg_temp.act('control',jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('control','call'),'actorId',pg_temp.id('b')))#>>'{result,error}','Required evidence upload is missing','missing evidence is reported');
select pg_temp.act('control',jsonb_build_object('kind','evidence','visitId',pg_temp.open_visit('control','call'),'actorId',pg_temp.id('b')));
create temp table k as select gen_random_uuid() key,(run->>'lastSeq')::integer seq,(run->>'id')::uuid run from studio where name='control';
create temp table twice as select advance_fms_test_run(run,jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('control','call'),'actorId',pg_temp.id('b')),key,seq) r from k;
insert into twice select advance_fms_test_run(run,jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('control','call'),'actorId',pg_temp.id('b')),key,seq) from k;
select is((select count(distinct r)::integer from twice),1,'the same request key answers the same result once');
select is((select r#>>'{run,status}' from twice limit 1),'completed','stand-in evidence satisfies the step');
insert into studio select 'cancel',x->'run',x from create_fms_test_run(null,(select def from flows where name='two steps'),'{}') x;
select throws_ok($$select advance_fms_test_run((select (run->>'id')::uuid from studio where name='cancel'),'{"kind":"cancel"}',gen_random_uuid(),0)$$,'PT409',null,'a window that missed events cannot act');
select pg_temp.act('cancel','{"kind":"cancel"}');
select throws_ok($$select pg_temp.act('cancel',jsonb_build_object('kind','start','answers',pg_temp.ans('x')))$$,'23514',null,'nothing advances after Stop');

insert into studio select 'partial',x->'run',x from create_fms_test_run(null,pg_temp.flow('Partial',jsonb_build_array(pg_temp.stage('start',0,'form','call'),pg_temp.stage('call',1,'form',null,jsonb_build_object('formTemplateId',pg_temp.id('form'),'checklist','[{"key":"a","label":"A","required":true}]'::jsonb)))),jsonb_build_object('starterId',pg_temp.id('b'))) x;
select pg_temp.act('partial',jsonb_build_object('kind','start','answers',pg_temp.ans('x')));
select isnt(pg_temp.act('partial',jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('partial','call'),'actorId',pg_temp.id('b'),'answers',pg_temp.ans('x')))#>>'{result,requirements,0}',null,'a saved form says what the step still needs');
-- ------------------------------------------------------------------ incomplete and broken workflows
select is(create_fms_test_run(null,pg_temp.flow('',jsonb_build_array(pg_temp.stage('start',0,'form',null))))#>>'{run,status}','ready','an unnamed, unsaved workflow can be tested');
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x','[]'))$$,'22023',null,'an empty workflow is refused');
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('start',0,'form',null)||jsonb_build_object('formTemplateId',gen_random_uuid()))))$$,'42501',null,'a missing linked form is refused by name');
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('start',0,'form','gone'))))$$,'23514','"Start" continues to a step that no longer exists','a broken connection is named, not dropped');
insert into studio select 'nobody',x->'run',x from create_fms_test_run(null,pg_temp.flow('Nobody',jsonb_build_array(pg_temp.stage('start',0,'form','call'),pg_temp.stage('call',1,'task',null,'{"assigneeRules":[],"sla":{"deadlineEnabled":false,"assignment":{"mode":"manual_handoff","allowHandoff":true,"sources":[]}}}'))),jsonb_build_object('starterId',pg_temp.id('b'))) x;
select isnt(pg_temp.act('nobody',jsonb_build_object('kind','start','answers',pg_temp.ans('x')))#>'{result,choices,0,issue}',null,'no employee is ever picked to make a test pass');
select is(pg_temp.act('nobody',jsonb_build_object('kind','start','answers',pg_temp.ans('x'),'handoffs',jsonb_build_object('call',pg_temp.id('d'))))#>>'{run,visits,1,people,0,name}','EMPLOYEE D','the chosen handoff is used');

-- ------------------------------------------------------------------ manual start, and a workflow saved as it is being tested
insert into studio select 'manual',x->'run',x from create_fms_test_run(null,pg_temp.flow('Manual',jsonb_build_array(pg_temp.stage('call',0,'task',null)||jsonb_build_object('assigneeRules',jsonb_build_array(jsonb_build_object('type','specific_user','userProfileId',pg_temp.id('b'),'order',0)),'sla','{"deadlineEnabled":false,"assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb)),'{"startMode":"manual"}')) x;
select is(pg_temp.act('manual','{"kind":"start","title":"Walk-in"}')#>>'{run,visits,0,people,0,name}','EMPLOYEE B','a manual workflow starts');
-- data upload
insert into studio select 'upload',x->'run',x from create_fms_test_run(null,pg_temp.flow('Upload',jsonb_build_array(pg_temp.stage('call',0,'task',null)||jsonb_build_object('assigneeRules',jsonb_build_array(jsonb_build_object('type','specific_user','userProfileId',pg_temp.id('b'),'order',0)),'sla','{"deadlineEnabled":false,"assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb)),
  '{"startMode":"data_upload","uploadSchema":{"version":1,"titleField":"order_no","fields":[{"id":"order_no","label":"Order No","type":"identifier","unique":true,"required":true},{"id":"qty","label":"Qty","type":"number","condition":true}]}}')) x;
select ok(pg_temp.act('upload','{"kind":"start","row":{"qty":"4"}}')#>>'{result,error}' like 'Missing key%','a sample row without its key is explained');
select is(pg_temp.act('upload','{"kind":"start","row":{"order_no":"A-1","qty":"4"}}')#>>'{run,status}','waiting','a valid sample row starts the workflow');
-- automatic
insert into studio select 'auto',x->'run',x from create_fms_test_run(null,pg_temp.flow('Automatic',jsonb_build_array(pg_temp.stage('call',0,'task',null)||jsonb_build_object('assigneeRules',jsonb_build_array(jsonb_build_object('type','specific_user','userProfileId',pg_temp.id('b'),'order',0)),'sla','{"deadlineEnabled":false,"assignment":{"mode":"fixed_employee","allowHandoff":false,"sources":[]}}'::jsonb)),
  jsonb_build_object('startMode','automatic','startTrigger',jsonb_build_object('source',jsonb_build_object('type','jewelos_form','formFamilyId',(select family_id from form_templates where id=pg_temp.id('form'))),'conditions','{"kind":"group","id":"g","enabled":true,"combinator":"and","children":[{"kind":"rule","id":"r1","enabled":true,"field":"client_name","operator":"equals","value":"Priya"}]}'::jsonb,'assignment','{"mode":"stage_rules","onUnresolved":"stage_rules"}'::jsonb,'reentry','one_per_event','onCaseClosed','record_only','mapping','[]'::jsonb)))) x;
create temp table autos as select * from studio where name='auto';
select is(pg_temp.act('auto','{"kind":"start","event":{"client_name":"Meera"}}')#>>'{result,notStarted}','true','an entry the trigger does not accept starts nothing');
select ok((select last->'events' @> '[{"type":"trigger_evaluated","detail":{"matched":false,"rules":[{"id":"r1","passed":false}]}}]' from studio where name='auto'),'its conditions are explained');
insert into studio select 'auto2',x->'run',x from create_fms_test_run(null,(select run->'definition' from autos)) x;
select is(pg_temp.act('auto2','{"kind":"start","event":{"client_name":"Priya"}}')#>>'{run,status}','waiting','a matching entry starts the workflow');

-- ------------------------------------------------------------------ scenarios
create temp table sc as select save_fms_test_scenario(pg_temp.id('flow'),'Interested','{"steps":[]}','[{"kind":"reached","stageKey":"call"}]') id;
select is(jsonb_array_length(list_fms_test_scenarios(pg_temp.id('flow'))),1,'a scenario is kept with its workflow');
select throws_ok($$select save_fms_test_scenario(pg_temp.id('flow'),' interested ','{}')$$,'23505',null,'scenario names are unique');
select throws_ok($$select save_fms_test_scenario(gen_random_uuid(),'x','{}')$$,null,null,'an unknown workflow cannot hold a scenario');
select lives_ok($$select delete_fms_test_scenario(pg_temp.id('flow'),(select id from sc))$$,'a scenario can be removed');

-- ------------------------------------------------------------------ who may test
select pg_temp.be('b');
select throws_ok($$select create_fms_test_run(null,(select def from flows where name='two steps'))$$,'42501',null,'an ordinary employee cannot test');
select throws_ok($$select create_fms_test_run(pg_temp.id('flow'),(select def from flows where name='two steps'))$$,'42501',null,'nor by naming a real workflow');
select throws_ok($$select get_fms_test_run((select (run->>'id')::uuid from studio where name='decision'))$$,'42501',null,'nor read somebody''s test');
select throws_ok($$select list_fms_test_runs(pg_temp.id('flow'))$$,'42501',null,'nor list tests');
select throws_ok($$select advance_fms_test_run((select (run->>'id')::uuid from studio where name='clock'),'{"kind":"cancel"}',gen_random_uuid(),1)$$,'42501',null,'nor act in one');
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select create_fms_test_run(null,(select def from flows where name='two steps'))$$,'42501',null,'nobody signed in cannot test');
reset role;
-- B may edit workflows now, but is not A.
insert into user_permission_overrides(tenant_id,user_profile_id,permission_key,effect) values(pg_temp.id('tenant'),pg_temp.id('b'),'fms.manage','grant');
set local role authenticated;
select pg_temp.be('b');
select lives_ok($$select create_fms_test_run(null,(select def from flows where name='two steps'))$$,'a builder by permission can test');
select throws_ok($$select advance_fms_test_run((select (run->>'id')::uuid from studio where name='nobody'),'{"kind":"cancel"}',gen_random_uuid(),1)$$,'42501',null,'but not read or continue another builder''s unsaved test');
reset role;
-- another company
do $$ declare t uuid; b uuid; d uuid; au uuid:=gen_random_uuid(); u uuid; begin
  insert into tenants(name,slug) values('Other company','fms-test-other') returning id into t; insert into branches(tenant_id,name,code) values(t,'Main','OT') returning id into b; insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','OT') returning id into d;
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(au,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','other@test.local','x',now(),now());
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,account_status,is_login_enabled) values(t,au,b,d,'Other owner','OT-1','other@test.local','super_admin','active','active',true) returning id into u;
  insert into visit_assignment_fixture values('other_auth',au),('other',u);
end $$;
set local role authenticated;
select pg_temp.be('other');
select throws_ok($$select get_fms_test_run((select (run->>'id')::uuid from studio where name='decision'))$$,'42501',null,'another company cannot read a test');
select throws_ok($$select create_fms_test_run(pg_temp.id('flow'),(select def from flows where name='two steps'))$$,'42501',null,'another company cannot test this workflow');
select throws_ok($$select create_fms_test_run(null,(select def from flows where name='two steps'))$$,'42501',null,'another company cannot use this company''s form');
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('call',0,'task',null)),'{"startMode":"manual"}'),jsonb_build_object('starterId',pg_temp.id('b')))$$,'42501',null,'another company''s employee cannot be the test person');
select is(list_fms_test_runs(null),'[]','another company sees no tests');
select pg_temp.be('a');
insert into studio select 'forged',x->'run',x from create_fms_test_run(null,(select def from flows where name='two steps'),jsonb_build_object('starterId',pg_temp.id('b'))) x;
select pg_temp.act('forged',jsonb_build_object('kind','start','answers',pg_temp.ans('x')));
select throws_ok($$select pg_temp.act('forged',jsonb_build_object('kind','submit','visitId',pg_temp.open_visit('forged','call'),'actorId',pg_temp.id('other')))$$,'42501',null,'a forged employee is refused');
select is(pg_temp.act('forged',jsonb_build_object('kind','submit','visitId',(select v->>'id' from studio,jsonb_array_elements(run->'visits') v where name='clock' limit 1),'actorId',pg_temp.id('b')))#>>'{result,error}','This step is not part of the test','a step of another test is refused');
reset role;
-- Franchises kept apart: B builds in one of them only.
do $$ declare x uuid; y uuid; b2 uuid; f uuid; begin
  insert into franchise_groups(tenant_id,name,code) values(pg_temp.id('tenant'),'Franchise X','FTX') returning id into x; insert into franchise_groups(tenant_id,name,code) values(pg_temp.id('tenant'),'Franchise Y','FTY') returning id into y;
  perform set_config('jewelos.franchise_assignment','on',true);
  update branches set franchise_group_id=x where id=pg_temp.id('branch');
  insert into branches(tenant_id,name,code,franchise_group_id) values(pg_temp.id('tenant'),'Far','VB',y) returning id into b2;
  update user_profiles set branch_id=b2,department_id=(select id from departments where tenant_id=pg_temp.id('tenant') limit 1) where id=pg_temp.id('e');
  insert into form_templates(tenant_id,name,version,lifecycle,is_active,owner_franchise_group_id,created_by,updated_by) values(pg_temp.id('tenant'),'Far form',1,'draft',true,y,pg_temp.id('a'),pg_temp.id('a')) returning id into f;
  insert into form_fields(form_template_id,field_key,field_name,field_type,sort_order,is_required,is_shown) values(f,'x','X','text',0,true,true); update form_templates set lifecycle='published' where id=f;
  insert into visit_assignment_fixture values('far_form',f);
  insert into tenant_franchise_controls(tenant_id,enforcement_enabled,change_reason) values(pg_temp.id('tenant'),true,'test') on conflict(tenant_id) do update set enforcement_enabled=true;
end $$;
set local role authenticated;
select pg_temp.be('b'); select set_config('jewelos.org_scope_gen','2',true);
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('start',0,'form',null)||jsonb_build_object('formTemplateId',pg_temp.id('far_form')))))$$,'42501',null,'another franchise''s form is refused');
select throws_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('start',0,'form',null))),jsonb_build_object('starterId',pg_temp.id('e')))$$,'42501',null,'another franchise''s employee cannot be the test person');
select lives_ok($$select create_fms_test_run(null,pg_temp.flow('x',jsonb_build_array(pg_temp.stage('start',0,'form',null))),jsonb_build_object('starterId',pg_temp.id('c')))$$,'the builder''s own franchise still works');
select pg_temp.be('a');
reset role;
update user_profiles set is_login_enabled=false where id=pg_temp.id('a');
set local role authenticated;
select throws_ok($$select create_fms_test_run(null,(select def from flows where name='two steps'))$$,'42501',null,'an inactive account cannot test');
select throws_ok('select * from fms_test.runs','42501',null,'test storage is closed to the API');
select throws_ok('select fms_test.rebuild_engine()','42501',null,'so is the engine');
reset role;

-- ------------------------------------------------------------------ the boundary itself
select is((select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m') and n.nspname not in ('fms_test','information_schema') and n.nspname not in ('net','cron','storage','realtime','_realtime','vault','auth','graphql','graphql_public','pgbouncer','supabase_functions','supabase_migrations','extensions') and n.nspname not like 'pg_%'
  and (has_table_privilege('fms_test_engine',c.oid,'INSERT') or has_table_privilege('fms_test_engine',c.oid,'UPDATE') or has_table_privilege('fms_test_engine',c.oid,'DELETE') or has_table_privilege('fms_test_engine',c.oid,'TRUNCATE'))),0,'the engine role can write no JewelOS table outside fms_test');
select is((select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname<>'fms_test' and n.nspname not in ('net','cron','storage','realtime','_realtime','vault','auth','graphql','graphql_public','pgbouncer','supabase_functions','supabase_migrations','extensions') and n.nspname not like 'pg_%' and case when c.relkind='S' then has_sequence_privilege('fms_test_engine',c.oid,'USAGE') end),0,'nor take a live reference number');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not in ('fms_test','information_schema') and n.nspname not in ('net','cron','storage','realtime','_realtime','vault','auth','graphql','graphql_public','pgbouncer','supabase_functions','supabase_migrations','extensions') and n.nspname not like 'pg_%' and p.provolatile='v' and has_schema_privilege('fms_test_engine',n.oid,'USAGE') and has_function_privilege('fms_test_engine',p.oid,'EXECUTE')),0,'nor call a live function that could write');
-- Supabase lets every role into parts of its platform schemas, so for those the copies must not even name them.
select is((select string_agg(distinct p.proname||' names '||m[1],', ') from pg_proc p join pg_roles r on r.oid=p.proowner and r.rolname='fms_test_engine' cross join lateral regexp_matches(p.prosrc,'\m(net|cron|storage|realtime|vault|supabase_functions|dblink|lo_import|lo_export)\s*[.(]','g') m where p.pronamespace='fms_test'::regnamespace),null,'no copied function calls the network, the scheduler, file storage, realtime or the vault');
select is((select count(*)::integer from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname='fms_test_engine'),0,'nor borrow another role');
select is((select count(*)::integer from pg_proc where pronamespace='fms_test'::regnamespace and (has_function_privilege('authenticated',oid,'EXECUTE') or has_function_privilege('anon',oid,'EXECUTE'))),0,'no studio function is callable directly');
select is((select count(*)::integer from pg_class where relnamespace='fms_test'::regnamespace and relkind='r' and not relrowsecurity),0,'every test table has RLS');
select is((select string_agg(c.relname||'.'||t.tgname,', ') from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relnamespace='public'::regnamespace and c.relname=any(fms_test.shadow_tables())
  and t.tgname<>all(fms_test.engine_triggers()||fms_test.left_out_triggers())),null,'every trigger of a copied table is classified as engine or side effect');
select is(fms_test.engine_fingerprint(),(select hash from fms_test.engine_state),'the copy is the current live engine');

set constraints all immediate;
-- ------------------------------------------------------------------ a live change reaches the next test
do $$ declare s text; begin select pg_get_functiondef('public.fms_rule_matches(text,text,jsonb)'::regprocedure) into s; execute replace(s,'return v_text is not distinct from p_expected;','return lower(v_text) is not distinct from lower(p_expected);'); end $$;
select isnt(fms_test.engine_fingerprint(),(select hash from fms_test.engine_state),'a changed live rule is noticed');
select is(fms_test.current_engine(),fms_test.engine_fingerprint(),'and copied before the next test');
select ok(fms_test.fms_rule_matches('equals','Yes','"yes"'),'the copy has the new rule');

update fms_test.runs set started_at=now()-interval '31 days';
select ok(fms_test.purge()>10,'old tests are removed');
select is((select count(*)::integer from fms_test.fms_instances)+(select count(*)::integer from fms_test.events),0,'with everything they stored');
select lives_ok($$select fms_test.with_files(null,pg_temp.id('form'),'{"client_name":"x"}',null)$$,'forms without file questions pass through');
select * from finish();
rollback;
