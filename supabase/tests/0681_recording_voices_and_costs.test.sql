begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f)
 from unnest(array['recording_name_voices(uuid,uuid,jsonb)','recording_ai_costs(uuid)']) f;
select ok(not has_function_privilege('authenticated','recording_keep_usage(uuid,uuid,jsonb)','execute') and not has_function_privilege('service_role','recording_keep_usage(uuid,uuid,jsonb)','execute'),'the cost writer is internal');
select ok(not has_function_privilege('authenticated','recording_analysis_ingest(text,jsonb)','execute') and has_function_privilege('service_role','recording_analysis_ingest(text,jsonb)','execute'),'the worker contract keeps its grants');
select ok((select relrowsecurity from pg_class where relname='recording_ai_usage') and not has_table_privilege('authenticated','recording_ai_usage','select') and not has_table_privilege('anon','recording_ai_usage','select'),'costs are not readable directly');

create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role;
do $$ declare t uuid; t2 uuid; b uuid; b2 uuid; b3 uuid; d uuid; d3 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); s uuid; begin
 insert into tenants(name,slug) values('Voices fixture','voices-fixture') returning id into t; insert into tenants(name,slug) values('Voices other','voices-other') returning id into t2;
 insert into branches(tenant_id,name,code) values(t,'Main','VO1') returning id into b; insert into branches(tenant_id,name,code) values(t,'Second','VO2') returning id into b2; insert into branches(tenant_id,name,code) values(t2,'Foreign','VO3') returning id into b3;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','VO') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b3,'Sales','VO') returning id into d3;
 foreach person in array array['owner','manager','rep','farmanager','foreign'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-vo@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'foreign' then b3 else b end,case when person='foreign' then d3 else d end,initcap(person),'VO-'||person,person||'-vo@test.local',
    (case when person in ('owner','foreign') then 'super_admin' when person in ('manager','farmanager') then 'manager' else 'staff' end)::user_role,'active'::working_status,true,'active') returning id into u;
  insert into f values(person,u),(person||'_auth',a);
 end loop;
 insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select id,t,'module.sales_recording','grant' from f where name='rep';
 insert into recorder_config(tenant_id,enabled,employee_ids,branch_ids,analysis_enabled) values(t,true,array[(select id from f where name='rep')],array[b],true);
 insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b,(select id from f where name='rep'),now());
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,last_sequence,capture_ended_at,created_at)
  values(t,b,(select id from f where name='rep'),dev,gen_random_uuid(),'pilot-v1','processing',4,3,now(),now()-interval '1 minute') returning id into s;
 insert into recorder_chunks select s,g,repeat(to_hex(g),64),64000,'recordings/'||s||'/'||g,now() from generate_series(0,3) g;
 insert into recorder_jobs(session_id,kind,state,attempts,worker_id,lease_token,lease_until) values(s,'final','leased',1,gen_random_uuid(),gen_random_uuid(),now()+interval '2 minutes');
 insert into f values('s',s),('tenant',t);
end $$;
create function pg_temp.i(n text) returns uuid language sql as $$select id from f where name=n$$;
create function pg_temp.act(n text) returns void language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.i(n||'_auth'),'role','authenticated')::text,true),set_config('request.jwt.claim.sub',pg_temp.i(n||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true)$$;
create function pg_temp.srv() returns void language sql as $$select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)$$;
create function pg_temp.claims() returns jsonb language sql as $$select jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id,'job_id',j.id,'worker_id',j.worker_id,'lease_token',j.lease_token)
 from recorder_sessions s join recorder_jobs j on j.session_id=s.id and j.kind='final' where s.id=pg_temp.i('s')$$;
create function pg_temp.line(n int,voice text,words text) returns jsonb language sql as $$select jsonb_strip_nulls(jsonb_build_object('voice',voice))||jsonb_build_object('segment_id','20000000-0000-4000-8000-00000000000'||n,'source_sequence',n,'source_offset_ms',0,
 'start_ms',n*2000,'end_ms',n*2000+1500,'speaker','unknown','speaker_confidence',null,'speaker_source','none','language','hi-IN','raw_text',words,'display_text',null,'translation_en','English '||n,'stt_confidence',null)$$;
create function pg_temp.lines() returns jsonb language sql as $$select jsonb_build_array(pg_temp.line(0,'1','Namaste sir kya dikhaun aapko aaj'),pg_temp.line(1,'2','Mujhe ek haar chahiye shaadi ke liye bahut sundar'),pg_temp.line(2,'1','Aapka budget kitna hai sir batayiye zara'),pg_temp.line(3,null,'Awaaz'))$$;
create function pg_temp.usage() returns jsonb language sql as $$select '[{"stage":"speech","provider":"sarvam","model":"saaras:v4","seconds":51.1,"calls":1,"cost_inr":0.5025},{"stage":"read","provider":"amazon-bedrock","model":"m","input_tokens":900,"output_tokens":80,"calls":1,"cost_inr":0.0105},
 {"stage":"party","cost_inr":5},{"stage":"read","cost_inr":-1},{"stage":"read","seconds":"many","cost_inr":"lots","model":"odd"},7]'::jsonb$$;

grant execute on function pg_temp.i(text) to authenticated;

-- The worker stores voices and costs. An older worker sends neither and still works; an odd voice is refused.
select pg_temp.srv();
select is(recording_analysis_ingest('analysis_health','{}')->>'voices','true','the worker can ask whether voices are kept');
select throws_ok($$select recording_analysis_ingest('transcript_finalize',pg_temp.claims()||jsonb_build_object('segments',jsonb_build_array(pg_temp.line(0,'Ravi','x'))))$$,'22023','recording_invalid_transcript','a voice is a number, never a name');
select is((select count(*)::int from recording_ai_usage),0,'nothing is charged to a refused transcript without figures');
select lives_ok($$select recording_analysis_ingest('transcript_finalize',pg_temp.claims()||jsonb_build_object('stt_provider','sarvam','stt_model','saaras:v4','segments',pg_temp.lines(),'usage',pg_temp.usage()))$$,'transcript with voices and costs');
insert into f select 'rev1',id from recording_transcript_revisions where session_id=pg_temp.i('s');
select is((select array_agg(coalesce(voice,'-') order by ordinal) from recording_transcript_segments where revision_id=pg_temp.i('rev1')),array['1','2','1','-'],'every line knows its voice');
select is((select count(*)||' '||sum(cost_inr) from recording_ai_usage where session_id=pg_temp.i('s')),'3 0.5130','odd rows are left out or kept without an amount');

-- A reviewer names the voices once; nobody else can.
select pg_temp.act('rep'); set local role authenticated;
select throws_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"employee"}')$$,'42501',null,'the recorded person cannot');
select throws_ok($$select recording_ai_costs(pg_temp.i('s'))$$,'42501','recording_costs_denied','nor see costs');
reset role; select pg_temp.act('farmanager'); set local role authenticated;
select throws_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"employee"}')$$,'42501',null,'a manager of another store cannot');
reset role; select pg_temp.act('foreign'); set local role authenticated;
select throws_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"employee"}')$$,'42501',null,'another business cannot');
select throws_ok($$select recording_ai_costs(pg_temp.i('s'))$$,'42501','recorder_session_denied','nor see the cost of a chat');
select is(recording_ai_costs()->>'chats','0','its own month is empty');
reset role; select pg_temp.act('manager'); set local role authenticated;
select throws_ok($$select recording_ai_costs()$$,'42501','recording_costs_denied','a branch manager does not see what the business pays');
select throws_ok(format($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),%L)$$,v),'22023','recording_invalid_correction','refused: '||v) from unnest(array['{}','[]','{"3":"employee"}','{"1":"manager"}','null']) v;
select is((select (r->>'revision')||(r->>'review_requested') from (select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"employee","2":"customer"}') r) x),'2true','voices named, and a new review asked for');
select throws_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"customer"}')$$,'PT409','recording_revision_stale','not on an old version');
reset role;
insert into f select 'rev2',id from recording_transcript_revisions where session_id=pg_temp.i('s') and revision=2;
select is((select array_agg(speaker||'/'||speaker_source||'/'||coalesce(voice,'-') order by ordinal) from recording_transcript_segments where revision_id=pg_temp.i('rev2')),array['employee/manual/1','customer/manual/2','employee/manual/1','unknown/none/-'],'all lines of a voice get the name');
select is((select array_agg(raw_text||translation_en order by ordinal) from recording_transcript_segments where revision_id=pg_temp.i('rev2')),(select array_agg(raw_text||translation_en order by ordinal) from recording_transcript_segments where revision_id=pg_temp.i('rev1')),'the words stay');
select is((select count(*)::int from recording_analysis_jobs where transcript_revision_id=pg_temp.i('rev2') and state='pending' and reason='rescore'),1,'one review is waiting');
select is((select new_value->'voices' from audit_logs where action='recording_voices_named' and record_id=pg_temp.i('s')),'{"1":"employee","2":"customer"}'::jsonb,'audited');
-- Turned round, then back to unnamed; a corrected word keeps the voices.
select pg_temp.act('owner'); set local role authenticated;
select lives_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev2'),'{"1":"customer","2":"employee"}')$$,'swapped');
select lives_ok($$select recording_correct_transcript(pg_temp.i('s'),(recording_analysis_snapshot(pg_temp.i('s'))->>'revision_id')::uuid,'[{"segment_id":"20000000-0000-4000-8000-000000000003","raw_text":"Aawaaz"}]','Spelling')$$,'a word corrected');
select lives_ok($$select recording_name_voices(pg_temp.i('s'),(recording_analysis_snapshot(pg_temp.i('s'))->>'revision_id')::uuid,'{"2":"unknown"}')$$,'one name taken back');
reset role;
select is((select array_agg(speaker||'/'||coalesce(voice,'-') order by ordinal) from recording_transcript_segments g join recording_transcript_revisions v on v.id=g.revision_id where v.session_id=pg_temp.i('s') and v.revision=5),array['customer/1','unknown/2','customer/1','unknown/-'],'voices outlive every correction');

-- The cost of the review, also of one that failed, and what the owner sees.
select pg_temp.srv();
create temporary table j as select recording_analysis_ingest('analysis_claim',jsonb_build_object('worker_id',gen_random_uuid()))->'job' body;
select is((select recording_analysis_ingest('analysis_fail',jsonb_build_object('job_id',body->>'id','worker_id',body->>'worker_id','lease_token',body->>'lease_token','error_code','analyzer_unavailable','retryable',false,
 'usage','[{"stage":"review","provider":"amazon-bedrock","model":"m","input_tokens":6000,"output_tokens":3000,"calls":2,"cost_inr":0.25}]'::jsonb))->'job'->>'state' from j),'dead','a failed review');
select pg_temp.act('owner'); set local role authenticated;
select is((select jsonb_build_array(r->'total_inr',jsonb_path_query_array(r,'$.parts[*].stage'),r->'parts'->0->'seconds') from (select recording_ai_costs(pg_temp.i('s')) r) x),'[0.7630,["speech","read","read","review"],51.1]'::jsonb,'every part of the chat, in order');
select is((select (r->>'total_inr')||'/'||(r->>'chats')||'/'||(r->>'seconds') from (select recording_ai_costs() r) x),'0.7630/1/51.1','and the month');
select lives_ok($$select recording_delete_session(pg_temp.i('s'),'Test chat')$$,'the chat is deleted');
select is(recording_ai_costs()->>'total_inr','0.7630','what was paid stays in the month');
reset role;
select * from finish();
rollback;
