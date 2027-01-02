begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

-- Grants: the browser gets the named contracts, the worker its own, helpers stay internal.
select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f)
 from unnest(array['recording_set_outcome(uuid,text)','recording_mark_action(uuid,integer,boolean)','recording_rate_note(uuid,text,boolean)','recording_delete_session(uuid,text)','recording_download_audio(uuid)',
  'recorder_report_device(uuid,integer,boolean)','recording_name_device(uuid,text)','recording_chats_page(jsonb,integer,integer)','recording_action_items(jsonb,integer,integer)','recording_devices_overview(jsonb,text,integer,integer)']) f;
select ok(not has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute'),'internal: '||f)
 from unnest(array['recording_worker_ingest(text,jsonb)','recording_open_session(uuid)','recording_action_scope(uuid)','recording_staff_outcome(uuid)','recording_output_v2_ok(uuid,jsonb)','recording_coaching_alert()']) f;
select ok(has_function_privilege('service_role','recording_worker_ingest(text,jsonb)','execute'),'the worker may erase audio');
select ok((select bool_and(relrowsecurity) from pg_class where relname in ('recording_outcomes','recording_action_marks','recording_note_feedback')),'new tables have RLS');
select ok(not has_table_privilege('authenticated','recording_outcomes','select') and not has_table_privilege('authenticated','recording_outcomes','insert'),'no direct access to outcomes');
select is((select default_roles::text[] from permission_catalog where key='recording.delete'),'{super_admin}'::text[],'deleting defaults to Super Admin');
select is((select default_roles::text[] from permission_catalog where key='recording.download_audio'),'{super_admin}'::text[],'downloading defaults to Super Admin');

-- Rubric steps.
select ok(recording_valid_rubric_dimensions(recording_default_rubric_dimensions()),'the default rubric with steps is valid');
select ok(recording_valid_rubric_dimensions('[{"key":"only","label":"Only","weight":100}]'),'a rubric without steps stays valid');
select ok(not recording_valid_rubric_dimensions('[{"key":"only","label":"Only","weight":100,"checks":[{"key":"twice","label":"A"},{"key":"twice","label":"B"}]}]'),'a step key is used once');
select ok(not recording_valid_rubric_dimensions('[{"key":"only","label":"Only","weight":100,"checks":[{"key":"Bad Key","label":"A"}]}]'),'a step key is checked');
select is(array[recording_ai_outcome('reported_purchase'),recording_ai_outcome('enquiry'),recording_ai_outcome('no_purchase'),recording_ai_outcome('unknown')],array['converted','follow_up','lost',null],'AI words become one of three outcomes or unknown');

create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role;
do $$ declare t uuid; t2 uuid; b uuid; b2 uuid; b3 uuid; d uuid; d3 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); dev2 uuid:=gen_random_uuid(); begin
 insert into tenants(name,slug) values('SI2 fixture','si2-fixture') returning id into t; insert into tenants(name,slug) values('SI2 other','si2-other') returning id into t2;
 insert into branches(tenant_id,name,code) values(t,'Main','SI2A') returning id into b; insert into branches(tenant_id,name,code) values(t,'Second','SI2B') returning id into b2;
 insert into branches(tenant_id,name,code) values(t2,'Foreign','SI2C') returning id into b3;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','SI2') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b3,'Sales','SI2') returning id into d3;
 foreach person in array array['owner','manager','rep','peer','farmanager','away','foreign'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-si2@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'foreign' then b3 else b end,case when person='foreign' then d3 else d end,initcap(person),'SI2-'||person,person||'-si2@test.local',
    (case when person in ('owner','foreign') then 'super_admin' when person in ('manager','farmanager','away') then 'manager' else 'staff' end)::user_role,(case when person='away' then 'on_leave' else 'active' end)::working_status,true,'active') returning id into u;
  insert into f values(person,u),(person||'_auth',a);
 end loop;
 insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select id,t,'module.sales_recording','grant' from f where name in ('rep','peer');
 insert into recorder_config(tenant_id,enabled,employee_ids,branch_ids,analysis_enabled,coaching_enabled) values(t,true,array[(select id from f where name='rep')],array[b],true,true);
 insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b,(select id from f where name='rep'),now()),(dev2,t,b2,(select id from f where name='farmanager'),now()-interval '2 days');
 insert into f values('tenant',t),('b',b),('b2',b2),('dev',dev),('dev2',dev2);
end $$;
create function pg_temp.i(n text) returns uuid language sql as $$select id from f where name=n$$;
create function pg_temp.act(n text) returns void language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.i(n||'_auth'),'role','authenticated')::text,true),set_config('request.jwt.claim.sub',pg_temp.i(n||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true)$$;
create function pg_temp.srv() returns void language sql as $$select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)$$;
create function pg_temp.today() returns jsonb language sql as $$select jsonb_build_object('from',(now() at time zone 'Asia/Kolkata')::date-1,'to',(now() at time zone 'Asia/Kolkata')::date)$$;

-- A conversation with a finished transcript and a leased analysis job, submitted through the real worker contract.
create function pg_temp.conversation(n text) returns uuid language plpgsql as $$
declare s uuid; v uuid; w uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); j uuid; begin
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,last_sequence,capture_ended_at,created_at)
  values(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'),pg_temp.i('dev'),gen_random_uuid(),'pilot-v1','ready',2,1,now(),now()-interval '1 minute') returning id into s;
 insert into recorder_chunks select s,g,repeat(to_hex(g),64),64000,'recordings/'||s||'/'||g,now() from generate_series(0,1) g;
 insert into recording_transcript_revisions(tenant_id,session_id,revision,source,content_sha256) values(pg_temp.i('tenant'),s,1,'machine',repeat('a',64)) returning id into v;
 insert into recording_transcript_segments(revision_id,session_id,segment_id,ordinal,source_sequence,source_offset_ms,start_ms,end_ms,speaker,speaker_confidence,speaker_source,raw_text) values
  (v,s,'00000000-0000-4000-8000-00000000000a',0,0,0,0,1900,'employee',0.95,'diarization','Welcome to MK Jewels please sit down and have some water while I show you our rings today'),
  (v,s,'00000000-0000-4000-8000-00000000000b',1,1,0,2000,3900,'customer',0.95,'diarization','I want a diamond ring for my wedding my cousin told me about you but this is too expensive for us');
 insert into recording_analysis_jobs(tenant_id,session_id,transcript_revision_id,rubric_version_id,job_version,reason,state,attempts,worker_id,lease_token,lease_until)
  values(pg_temp.i('tenant'),s,v,(recording_active_rubric(pg_temp.i('tenant'))).id,'mk-sales-v1','initial','leased',1,w,l,now()+interval '5 minutes') returning id into j;
 insert into f values(n,s),(n||'_job',j),(n||'_worker',w),(n||'_lease',l);
 return s; end $$;
create function pg_temp.ev(who text) returns jsonb language sql as $$select case who when 'rep' then '[{"segment_id":"00000000-0000-4000-8000-00000000000a","quote":"please sit down"}]' else '[{"segment_id":"00000000-0000-4000-8000-00000000000b","quote":"diamond ring for my wedding"}]' end::jsonb$$;
create function pg_temp.output(extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('summary','Wedding ring enquiry.','key_points',jsonb_build_array(jsonb_build_object('text','a','evidence',pg_temp.ev('c')),jsonb_build_object('text','b','evidence',pg_temp.ev('c')),jsonb_build_object('text','c','evidence',pg_temp.ev('c'))),
  'product_interests',jsonb_build_array(jsonb_build_object('text','Diamond ring','evidence',pg_temp.ev('c'))),'customer_requirements','{"budget":null,"occasion":null,"requirements":[]}'::jsonb,
  'customer_concerns','[]'::jsonb,'competitor_mentions','[]'::jsonb,'purchase_blockers',jsonb_build_array(jsonb_build_object('text','Price above budget','evidence',pg_temp.ev('c'))),'coaching_strengths','[]'::jsonb,'coaching_gaps','[]'::jsonb,
  'coaching_interventions',jsonb_build_array(jsonb_build_object('text','Show value first','reason','Price came up','evidence',pg_temp.ev('c'))),
  'next_best_actions',jsonb_build_array(jsonb_build_object('action','Send ring photos','reason','Asked for options','evidence',pg_temp.ev('c'),'channel','whatsapp','timing','today'),jsonb_build_object('action','Call next week','reason','Deciding','evidence',pg_temp.ev('c'))),
  'signals',(select jsonb_object_agg(k,'{"detected":false,"confidence":0.8,"reason":"No.","evidence":[]}'::jsonb) from unnest(array['objection','price_concern','stock_gap','competitor_mention','customer_questions','conversion_signal','next_step','drop_off','upsell_opportunity']) k)
   ||jsonb_build_object('sales_outcome',jsonb_build_object('value','follow_up','confidence',0.8,'reason','Deciding.','evidence',pg_temp.ev('c'))),
  'policy_findings','[]'::jsonb,'analyzer_confidence',0.9)||extra$$;
create function pg_temp.v2() returns jsonb language sql as $$
 select jsonb_build_object('title','Diamond wedding ring','tip','Send two rings inside the budget today.',
  'customer',jsonb_build_object('visit',jsonb_build_object('value','first_visit','text','First visit','evidence',pg_temp.ev('c')),'buying_for',null,'occasion',jsonb_build_object('value','wedding','text','Own wedding','evidence',pg_temp.ev('c')),
   'how_found',jsonb_build_object('value','referral','text','Through a cousin','evidence',pg_temp.ev('c'))),
  'preferences',jsonb_build_array(jsonb_build_object('text','Diamond','evidence',pg_temp.ev('c'))),'customer_questions',jsonb_build_array(jsonb_build_object('text','Is there one in our budget?','evidence',pg_temp.ev('c'))),
  'checks',jsonb_build_array(jsonb_build_object('area','greeting_sop','key','hospitality','label','Offered water or seating','rating',9,'gap',null,'coach',null,'evidence',pg_temp.ev('rep')),
   jsonb_build_object('area','needs_discovery','key','budget_asked','label','Asked the budget','rating',2,'gap','Never asked the budget.','coach','Ask for a range early.','evidence','[]'::jsonb),
   jsonb_build_object('area','objection_handling','key','concern_answered','label','Answered it with facts','rating',null,'gap',null,'coach',null,'evidence','[]'::jsonb)))$$;
create function pg_temp.submit(n text,o jsonb) returns jsonb language plpgsql as $$ declare r jsonb; begin
 perform pg_temp.srv();
 r:=recording_analysis_ingest('analysis_submit',jsonb_build_object('job_id',pg_temp.i(n||'_job'),'worker_id',pg_temp.i(n||'_worker'),'lease_token',pg_temp.i(n||'_lease'),'result',jsonb_build_object('status_hint','scored',
  'analyzer','{"provider":"test","model":"m","prompt_version":"mk-sales-prompt-v2","fallback_used":false,"fallback_reason":null}'::jsonb,'output',o,
  'dimensions',(select jsonb_agg(jsonb_build_object('key',x->>'key','status','assessed','rating',8,'reason','Seen.','evidence',pg_temp.ev('rep'))) from jsonb_array_elements(recording_default_rubric_dimensions()) x))));
 return r; end $$;
select pg_temp.conversation('s1'); select pg_temp.conversation('s2'); select pg_temp.conversation('s3');

-- Output v2: accepted whole, refused in part, and the older shape still works.
select is(recording_output_ok((select transcript_revision_id from recording_analysis_jobs where id=pg_temp.i('s1_job')),pg_temp.output(),null),true,'the older output is still accepted');
select is(recording_output_ok((select transcript_revision_id from recording_analysis_jobs where id=pg_temp.i('s1_job')),pg_temp.output(x.bad),null),false,x.why) from (values
 ('{"title":""}'::jsonb,'an empty title is refused'),('{"age":"25"}','an unknown key such as age is refused'),
 (jsonb_build_object('customer',(pg_temp.v2()->'customer')||'{"gender":"female"}'),'gender is refused in the customer facts'),
 (jsonb_build_object('customer',jsonb_set(pg_temp.v2()->'customer','{occasion,value}','"divorce"')),'an occasion outside the list is refused'),
 (jsonb_build_object('customer',jsonb_set(pg_temp.v2()->'customer','{occasion,evidence,0,quote}','"never said"')),'a fact needs words that were said'),
 (jsonb_build_object('checks',jsonb_set(pg_temp.v2()->'checks','{0,rating}','11')),'a rating above 10 is refused'),
 (jsonb_build_object('checks',(pg_temp.v2()->'checks')||(pg_temp.v2()->'checks'->0)),'a step rated twice is refused'),
 (jsonb_build_object('next_best_actions',jsonb_build_array(jsonb_build_object('action','x','reason','y','evidence',pg_temp.ev('c'),'timing','someday'))),'an unknown timing is refused')) x(bad,why);
select is(pg_temp.submit('s1',pg_temp.output(pg_temp.v2()))->>'status','scored','the worker submits the new output');
select is(pg_temp.submit('s2',pg_temp.output())->>'status','scored','and an older worker the old one');

-- Released to the salesperson only after the manager approves; then the panel fields are there.
select pg_temp.act('rep');
select is(recording_chats_page()#>>'{summary,total}','3','the salesperson sees their own conversations');
select is((select count(*) from jsonb_array_elements(recording_chats_page()->'rows') r where r->'analysis'<>'null'::jsonb),0::bigint,'but no unreleased review');
select is(recording_chats_page()#>>'{summary,average_score}',null,'nor its score in the totals');
select is(recording_chats_page()#>>'{summary,follow_up}','0','nor what the AI heard');
select is(recording_action_items()#>>'{counts,open}','0','nor its suggestions');
select throws_ok($$select recording_mark_action((select id from recording_analyses where session_id=pg_temp.i('s1')),0,true)$$,'42501','recording_action_denied','and cannot act on them');
select pg_temp.act('manager');
select lives_ok($$select recording_review_analysis((select id from recording_analyses where session_id=pg_temp.i('s1')),'approve',null,null)$$,'the manager approves');
select is((select r#>>'{analysis,title}'||'|'||(r#>>'{analysis,occasion}')||'|'||(r#>>'{analysis,blocker}')||'|'||(r->>'outcome')||'|'||(r->>'outcome_source') from jsonb_array_elements(recording_chats_page()->'rows') r where (r->>'id')::uuid=pg_temp.i('s1')),
 'Diamond wedding ring|wedding|Price above budget|follow_up|ai','the list carries what its side panel shows');
select is((select r#>>'{analysis,title}' from jsonb_array_elements(recording_chats_page()->'rows') r where (r->>'id')::uuid=pg_temp.i('s2')),'Diamond ring','an older analysis is named after its first product');
select pg_temp.act('rep');
select is(recording_chats_page()#>>'{summary,average_score}','80.0','an approved score reaches the salesperson');
select is(recording_action_items()#>>'{counts,open}','2','and its suggestions');

-- Filters, order and pages.
select pg_temp.act('manager');
select is(recording_chats_page(x.f)#>>'{summary,total}',x.n,x.why) from (values
 ('{"outcome":"follow_up"}'::jsonb,'2','outcome'),('{"outcome":"unknown"}','1','no outcome yet'),('{"min_score":81}','0','score'),('{"q":"wedding ring"}','1','title search'),('{"q":"rep"}','3','name search'),
 ('{"review":"waiting"}','1','waiting for review'),('{"sort":"best"}','2','only scored ones are ranked'),('{"max_minutes":0}','0','length')) x(f,n,why);
select is(recording_chats_page(jsonb_build_object('q',left(pg_temp.i('s3')::text,8)))#>>'{rows,0,id}',pg_temp.i('s3')::text,'found by the start of its id');
select is(jsonb_array_length(recording_chats_page('{}',2,2)->'rows'),1,'the last page holds the rest');
select throws_ok($$select recording_chats_page('{"sql":"x"}')$$,'22023','recording_invalid_filter','unknown filters are refused');
select throws_ok($$select recording_chats_page('{"outcome":"maybe"}')$$,'22023','recording_invalid_filter','unknown outcomes are refused');

-- Who sees what: another store, another company, on leave, signed out.
select pg_temp.act('farmanager');
select is(recording_chats_page()#>>'{summary,total}','0','another store''s manager sees none of these');
select throws_ok($$select recording_set_outcome(pg_temp.i('s1'),'lost')$$,'42501','recorder_session_denied','and cannot set their outcome');
select throws_ok($$select recording_conversation_card(pg_temp.i('s1'))$$,'42501','recorder_session_denied','or open one');
select pg_temp.act('foreign');
select is(recording_chats_page()#>>'{summary,total}','0','another company sees nothing');
select throws_ok($$select recording_delete_session(pg_temp.i('s1'),'not mine')$$,'42501','recording_delete_denied','and deletes nothing');
select pg_temp.act('peer');
select is(recording_chats_page()#>>'{summary,total}','0','a colleague sees none');
select throws_ok($$select recording_set_outcome(pg_temp.i('s1'),'lost')$$,'42501','recorder_session_denied','nor changes any');
select pg_temp.act('away');
select throws_ok($$select recording_chats_page()$$,'42501','recorder_actor_denied','someone on leave is refused');
select set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','',true);
select throws_ok($$select recording_chats_page()$$,'42501',null,'signed out is refused');
select pg_temp.act('owner');
select is(recording_chats_page()#>>'{summary,total}','3','the owner sees every store');

-- Outcome: a person's choice wins, is audited once, and is what conversion counts.
select pg_temp.act('rep');
select is(recording_set_outcome(pg_temp.i('s1'),'converted')->>'source','staff','the salesperson marks a sale');
select lives_ok($$select recording_set_outcome(pg_temp.i('s1'),'converted')$$,'saying it again');
select is((select count(*) from recording_outcomes where session_id=pg_temp.i('s1')),1::bigint,'changes nothing');
select is((select count(*) from audit_logs where record_id=pg_temp.i('s1') and action='recording_outcome_set'),1::bigint,'and is audited once');
select throws_ok($$select recording_set_outcome(pg_temp.i('s1'),'sold')$$,'22023','recording_invalid_outcome','only the three outcomes exist');
select pg_temp.act('manager');
select is(recording_analytics(pg_temp.today())#>'{current,outcome}','{"known":2,"converted":1,"follow_up":1,"lost":0,"unknown":1,"staff":1}'::jsonb,'analytics count the set outcome');
select is(recording_conversation_card(pg_temp.i('s1'))->>'outcome_by','REP','the card names who set it');
select is((select v->>'converted' from jsonb_array_elements(recording_analytics(pg_temp.today())->'visits') v where v->>'kind'='occasion' and v->>'key'='wedding'),'1','visit facts carry conversion');
select is((select w->>'sessions' from jsonb_array_elements(recording_analytics(pg_temp.today())->'by_week') w where w->>'branch_id' is null),'3','weekly totals');
select is((select c#>>'{questions,0}' from jsonb_array_elements(recording_analytics(pg_temp.today())->'categories') c where c->>'key'='ring'),'is there one in our budget?','a product type shows what customers ask');
select is(jsonb_array_length(recording_analytics_sessions(pg_temp.today(),'outcome:staff')->'rows'),1,'drill-down to outcomes set by staff');
select throws_ok($$select recording_analytics_sessions(pg_temp.today(),'crm:confirmed')$$,'22023',null,'the retired CRM figure is refused');

-- Action items: tick, reopen, and a task made from one.
select is(recording_action_items()#>>'{rows,0,action}','Send ring photos','"today" comes first');
select lives_ok($$select recording_mark_action((select id from recording_analyses where session_id=pg_temp.i('s1')),0,true)$$,'ticked off');
select is(recording_action_items()->'counts','{"open":3,"assigned":0,"done":1,"overdue":0}'::jsonb,'moves to done');
select lives_ok($$select recording_mark_action((select id from recording_analyses where session_id=pg_temp.i('s1')),0,false)$$,'reopened');
select is(recording_action_items()#>>'{counts,open}','4','and is open again');
select throws_ok($$select recording_mark_action((select id from recording_analyses where session_id=pg_temp.i('s1')),9,true)$$,'22023','recording_action_not_found','an action that does not exist is refused');
select lives_ok($$select recording_create_follow_up(jsonb_build_object('analysis_id',(select id from recording_analyses where session_id=pg_temp.i('s1')),'action_index',1,'request_key',gen_random_uuid(),'channel','call'))$$,'a task is made from a suggestion');
select is(recording_action_items('{"state":"assigned"}')#>>'{rows,0,action}','Call next week','and shows as assigned');
select is((select string_agg((r->>'action')||':'||(r->>'state')||':'||coalesce(r->>'channel','-'),' ' order by (r->>'action_index')::int) from jsonb_array_elements(recording_action_items(jsonb_build_object('session_id',pg_temp.i('s1')))->'rows') r),'Send ring photos:open:whatsapp Call next week:assigned:-','one conversation''s actions, in every state');
select throws_ok($$select recording_action_items('{"state":"all"}')$$,'22023','recording_invalid_filter','unknown states are refused');

-- Was a coaching note useful.
select lives_ok($$select recording_rate_note((select id from recording_analyses where session_id=pg_temp.i('s1')),'budget_asked',true)$$,'a note is rated');
select is(recording_conversation_card(pg_temp.i('s1'))->'my_notes','{"budget_asked":true}'::jsonb,'and remembered for that person');
select throws_ok($$select recording_rate_note((select id from recording_analyses where session_id=pg_temp.i('s1')),'made_up',true)$$,'22023','recording_note_not_found','a step that was not reviewed is refused');

-- Devices.
select pg_temp.act('rep');
select lives_ok($$select recorder_report_device(pg_temp.i('dev'),64,false)$$,'the phone reports its battery');
select throws_ok($$select recorder_report_device(pg_temp.i('dev'),164,false)$$,'22023',null,'an impossible level is refused');
select throws_ok($$select recording_devices_overview(pg_temp.today())$$,'42501','recording_review_denied','a salesperson has no device list');
select throws_ok($$select recording_name_device(pg_temp.i('dev'),'Mine')$$,'42501','recording_review_denied','and names nothing');
select pg_temp.act('peer');
select lives_ok($$select recorder_report_device(pg_temp.i('dev'),1,false)$$,'a report for someone else''s phone');
select pg_temp.act('manager');
select lives_ok($$select recording_name_device(pg_temp.i('dev'),'Counter 1')$$,'the manager names the phone');
select is((select (d->>'name')||'|'||(d->>'battery_percent')||'|'||(d->>'online')||'|'||(d->>'recorded_ms') from jsonb_array_elements(recording_devices_overview(pg_temp.today())->'rows') d),'Counter 1|64|true|12000','changes nothing there; the list shows name, battery, state and time');
select is(recording_devices_overview(pg_temp.today())->'summary','{"devices":1,"active":0,"moderate":1,"none":0,"average_recorded_ms":12000,"online":1,"interrupted":0,"top":"Counter 1"}'::jsonb,'the totals');
select throws_ok($$select recording_name_device(pg_temp.i('dev2'),'Theirs')$$,'42501','recording_review_denied','another store''s phone is refused');
select pg_temp.act('owner');
select is(recording_devices_overview(pg_temp.today(),'offline')->>'total','1','the owner filters offline phones across stores');

-- Download: its own permission, audited.
select pg_temp.act('manager');
select throws_ok($$select recording_download_audio(pg_temp.i('s1'))$$,'42501','recording_download_denied','a manager cannot save audio by default');
select pg_temp.act('owner');
select lives_ok($$select recording_download_audio(pg_temp.i('s1'))$$,'the owner can');
select is((select count(*) from audit_logs where record_id=pg_temp.i('s1') and action='recording_audio_downloaded'),1::bigint,'and it is audited');

-- Coaching alert: only for a serious SOP finding, only to the store's managers.
select is((select count(*) from notification_events where source_record_id in (pg_temp.i('s1'),pg_temp.i('s2'))),0::bigint,'ordinary reviews alert no one');
select is(pg_temp.submit('s3',pg_temp.output())->>'accepted','true','a third review');
select is(pg_temp.submit('s3',pg_temp.output())->>'accepted','false','sent again after a lost answer, it is not stored twice');
insert into recording_analysis_jobs(id,tenant_id,session_id,transcript_revision_id,rubric_version_id,job_version,reason,state) select gen_random_uuid(),tenant_id,session_id,transcript_revision_id,rubric_version_id,'mk-sales-v9','rescore','done' from recording_analysis_jobs where id=pg_temp.i('s3_job');
insert into recording_analyses(tenant_id,session_id,job_id,transcript_revision_id,rubric_version_id,job_version,analyzer_provider,analyzer_model,prompt_version,status,status_reasons,raw_total,assessed_weight,output,quality)
 select j.tenant_id,j.session_id,j.id,j.transcript_revision_id,j.rubric_version_id,j.job_version,'test','m','p1','needs_review',array['high_policy_finding'],40,100,pg_temp.output(),'{}' from recording_analysis_jobs j where j.session_id=pg_temp.i('s3') and j.job_version='mk-sales-v9';
select is((select jsonb_agg(x order by x) from notification_events,jsonb_array_elements(payload->'_assigned_user_ids') x where source_record_id=pg_temp.i('s3')),(select jsonb_agg(x order by x) from jsonb_array_elements(jsonb_build_array(pg_temp.i('owner'),pg_temp.i('manager'))) x),'the store''s leaders are alerted, not the salesperson or another store');

-- Retention: text goes, a set outcome and made tasks stay, and a follow-up no longer blocks the clean-up.
update recorder_sessions set expires_at=now()-interval '1 minute' where id=pg_temp.i('s1');
select pg_temp.srv();
select lives_ok($$select recording_analysis_ingest('analysis_reconcile','{}')$$,'the retention job runs although a follow-up was made');
select is((select count(*) from recording_analyses where session_id=pg_temp.i('s1')),0::bigint,'the analysis is gone');
select is((select count(*) from recording_follow_ups where session_id=pg_temp.i('s1')),1::bigint,'the follow-up is kept');
select pg_temp.act('manager');
select is((select (r->>'outcome')||'|'||coalesce(r->>'analysis','none') from jsonb_array_elements(recording_chats_page()->'rows') r where (r->>'id')::uuid=pg_temp.i('s1')),'converted|none','the outcome a person set outlives the text');
select is(recording_analytics(pg_temp.today())#>>'{current,outcome,converted}','1','and still counts');

-- Delete.
select throws_ok($$select recording_delete_session(pg_temp.i('s2'),'Customer asked')$$,'42501','recording_delete_denied','a manager cannot delete by default');
select pg_temp.act('owner');
select throws_ok($$select recording_delete_session(pg_temp.i('s2'),'')$$,'22023','recording_reason_required','a reason is needed');
select lives_ok($$select recording_delete_session(pg_temp.i('s2'),'Customer asked')$$,'the owner deletes');
select is((select (select count(*) from recording_analyses where session_id=pg_temp.i('s2'))+(select count(*) from recording_transcript_segments where session_id=pg_temp.i('s2'))+(select count(*) from recording_analysis_jobs where session_id=pg_temp.i('s2'))),0::bigint,'text, review and jobs go at once');
select throws_ok($$select recording_conversation_card(pg_temp.i('s2'))$$,'42501','recorder_session_denied','it cannot be opened');
select is(recording_chats_page()#>>'{summary,total}','2','it leaves the list');
select is(recording_analytics(pg_temp.today())#>>'{current,sessions}','2','and every figure');
select throws_ok($$select recording_playback_ticket(pg_temp.i('s2'),0,2000)$$,'22023','recording_retention_expired','it cannot be played');
select throws_ok($$select recording_delete_session(pg_temp.i('s2'),'again')$$,'42501','recording_delete_denied','or deleted twice');
select throws_ok($$select recording_worker_ingest('purge_claim','{}')$$,'42501','recording_service_only','people cannot call the eraser');
select pg_temp.srv();
select is(jsonb_array_length(recording_worker_ingest('purge_claim','{}')->'keys'),2,'the worker gets the audio files to erase');
select is(recording_worker_ingest('purge_claim','{}')->>'session_id',pg_temp.i('s2')::text,'again until it reports them gone');
select throws_ok($$select recording_worker_ingest('purge_done',jsonb_build_object('session_id',pg_temp.i('s3')))$$,'42501','recording_purge_denied','a conversation nobody deleted is never erased');
select lives_ok($$select recording_worker_ingest('purge_done',jsonb_build_object('session_id',pg_temp.i('s2')))$$,'erased');
select is((select count(*) from recorder_chunks where session_id=pg_temp.i('s2')),0::bigint,'the file receipts go too');
select is(recording_worker_ingest('purge_claim','{}')->>'session_id',null,'nothing is left to erase');

-- Long conversations: the lease is kept by its holder only, text arrives in one call, and live text can be left out.
do $$ declare s uuid; begin
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,last_sequence,capture_ended_at,created_at)
  values(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'),pg_temp.i('dev'),gen_random_uuid(),'pilot-v1','processing',2,1,now(),now()-interval '1 minute') returning id into s;
 insert into recorder_chunks select s,g,repeat(to_hex(g),64),64000,'recordings/'||s||'/'||g,now() from generate_series(0,1) g;
 insert into recorder_jobs(session_id,kind,sequence) values(s,'provisional',0),(s,'provisional',1),(s,'final',-1); insert into f values('long',s),('w',gen_random_uuid());
end $$;
create temporary table held(j jsonb); grant all on held to service_role;
insert into held select recording_worker_ingest('claim_final',jsonb_build_object('worker_id',pg_temp.i('w')))->'job';
select is((select j->>'kind' from held),'final','without live text the whole conversation comes first');
create function pg_temp.held(extra jsonb default '{}') returns jsonb language sql as $$select jsonb_build_object('job_id',j->>'id','worker_id',j->>'worker_id','lease_token',j->>'lease_token')||extra from held$$;
update recorder_jobs set lease_until=now()+interval '5 seconds' where id=(select (j->>'id')::uuid from held);
select ok((recording_worker_ingest('lease_extend',pg_temp.held())->>'lease_until')::timestamptz>now()+interval '100 seconds','its holder keeps the job');
select throws_ok($$select recording_worker_ingest('lease_extend',pg_temp.held('{"lease_token":"00000000-0000-4000-8000-000000000000"}'))$$,'42501','recorder_job_lease_denied','another worker cannot');
select throws_ok($$select recording_worker_ingest('lease_extend',pg_temp.held('{"queue":"analysis"}'))$$,'42501','recorder_job_lease_denied','nor under the other queue');
select is(recording_worker_ingest('event_batch',pg_temp.held()||(select jsonb_build_object('session_id',s.id,'tenant_id',s.tenant_id,'branch_id',s.branch_id,'employee_id',s.employee_id,'device_id',s.device_id) from recorder_sessions s where s.id=pg_temp.i('long'))
 ||jsonb_build_object('events',(select jsonb_agg(jsonb_build_object('segment_id',gen_random_uuid(),'sequence',g,'revision',2,'is_final',true,'text','Line '||g,'started_ms',g*2000,'ended_ms',g*2000+1900)) from generate_series(0,1) g)))->>'accepted','2','the text arrives in one call');
select lives_ok($$select recorder_ingest('finish_job',pg_temp.held('{"success":true}'))$$,'and completes the conversation');
select is((select status from recorder_sessions where id=pg_temp.i('long')),'ready','ready');
select throws_ok($$select recording_worker_ingest('event_batch','{"events":[]}')$$,'22023','recording_invalid_batch','an empty batch is refused');
select is((select string_agg(action,',' order by created_at,action) from audit_logs where record_id=pg_temp.i('s2') and action in ('recording_deleted','recording_audio_erased')),'recording_audio_erased,recording_deleted','both steps are in the audit log');

-- One upload lease lasts the whole recording, so the right to record is checked again every minute of audio.
select pg_temp.srv();
create function pg_temp.piece(n integer,action text default 'chunk') returns text language plpgsql as $$ declare s recorder_sessions; h text:=repeat(to_hex(n%16),64); begin
 select * into s from recorder_sessions where id=pg_temp.i('locked');
 return recorder_ingest(action,jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id,'sequence',n,'sha256',h,'byte_count',64000,
  'object_key','recordings/'||s.tenant_id||'/'||s.branch_id||'/'||s.employee_id||'/'||s.device_id||'/'||s.id||'/'||lpad(n::text,8,'0')||'-'||h||'.pcm'))->>'next_sequence'; end $$;
with x as (insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,created_at)
 select pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'),pg_temp.i('dev'),gen_random_uuid(),'pilot-v1','recording',29,now() returning id) insert into f select 'locked',id from x;
update recorder_config set employee_ids=array_append(employee_ids,pg_temp.i('rep')) where tenant_id=pg_temp.i('tenant');
insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) values(pg_temp.i('rep'),pg_temp.i('tenant'),'recording.capture','grant') on conflict do nothing;
select is(pg_temp.piece(29),'30','audio is accepted');
select is(pg_temp.piece(30),'31','and at the start of a minute while the person may record');
update recorder_sessions set next_sequence=59 where id=pg_temp.i('locked');
update recorder_config set enabled=false where tenant_id=pg_temp.i('tenant');
select is(pg_temp.piece(59),'60','inside the minute nothing is asked again');
select throws_ok($$select pg_temp.piece(60,'check_chunk')$$,'42501','recorder_session_denied','switched off: refused at the next minute, before the audio is stored');
update recorder_config set enabled=true where tenant_id=pg_temp.i('tenant');
select is(pg_temp.piece(60),'61','switched on again: it goes on');
update user_profiles set working_status='on_leave' where id=pg_temp.i('rep');
update recorder_sessions set next_sequence=90 where id=pg_temp.i('locked');
select throws_ok($$select pg_temp.piece(90)$$,'42501','recorder_session_denied','someone no longer active cannot go on recording');

select * from finish();
rollback;
