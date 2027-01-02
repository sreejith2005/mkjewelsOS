-- 0684: Customer 1 and 2, names, who decides, and the recorder's own log (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f)
 from unnest(array['recording_chat_people(uuid)','recording_confirm_person(uuid,integer,text,boolean)','recorder_report_events(uuid,jsonb)','recording_device_events(uuid)']) f;
select ok(not has_function_privilege(r,f,'execute'),r||' cannot call '||f) from unnest(array['anon','authenticated','service_role']) r,unnest(array['recording_keep_people(uuid,jsonb)','recording_new_numbers(uuid,jsonb)','recording_people_json(uuid)','recording_voice_person(uuid,text)','recording_line_quote(uuid,integer)']) f;
select ok((select relrowsecurity from pg_class where relname='recording_people') and not has_table_privilege('authenticated','recording_people','select') and not has_table_privilege('anon','recording_people','select'),'names are not readable directly');

-- director: works in Third and oversees the franchise of Main and Second.
create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role,anon;
do $$ declare t uuid; t2 uuid; g uuid; b uuid; b2 uuid; b3 uuid; b4 uuid; d uuid; d4 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); s uuid; begin
 insert into tenants(name,slug) values('People fixture','people-fixture') returning id into t; insert into tenants(name,slug) values('People other','people-other') returning id into t2;
 insert into franchise_groups(tenant_id,name,code) values(t,'North','PPN') returning id into g;
 insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Main','PP1',g) returning id into b; insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Second','PP2',g) returning id into b2;
 insert into branches(tenant_id,name,code) values(t,'Third','PP3') returning id into b3; insert into branches(tenant_id,name,code) values(t2,'Foreign','PP4') returning id into b4;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','PP') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b4,'Sales','PP') returning id into d4;
 foreach person in array array['owner','manager','farmanager','director','rep','colleague','gone','foreign'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-pp@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'director' then b3 when 'foreign' then b4 else b end,case when person='foreign' then d4 else d end,initcap(person),'PP-'||person,person||'-pp@test.local',
    (case when person in ('owner','foreign') then 'super_admin' when person='director' then 'admin' when person in ('manager','farmanager','gone') then 'manager' else 'staff' end)::user_role,'active'::working_status,true,'active') returning id into u;
  insert into f values(person,u),(person||'_auth',a);
 end loop;
 insert into org_scope_grants(tenant_id,user_profile_id,authority,scope_level,franchise_group_id,reason,granted_by) values(t,(select id from f where name='director'),'director','franchise',g,'Fixture',(select id from f where name='owner'));
 insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select id,t,'module.sales_recording','grant' from f where name in ('rep','colleague');
 insert into recorder_config(tenant_id,enabled,employee_ids,branch_ids,live_enabled,live_final) values(t,true,array[(select id from f where name='rep')],array[b],true,true);
 insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b,(select id from f where name='rep'),now());
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,created_at)
  values(t,b,(select id from f where name='rep'),dev,gen_random_uuid(),'pilot-v1','recording',8,now()-interval '1 minute') returning id into s;
 insert into recorder_chunks select s,n,repeat(to_hex(n),64),64000,'recordings/'||s||'/'||n,now() from generate_series(0,7) n;
 insert into f values('s',s),('tenant',t),('dev',dev);
end $$;
create function pg_temp.i(n text) returns uuid language sql as $$select id from f where name=n$$;
create function pg_temp.act(n text) returns void language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.i(n||'_auth'),'role','authenticated')::text,true),set_config('request.jwt.claim.sub',pg_temp.i(n||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true)$$;
create function pg_temp.srv() returns void language sql as $$select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)$$;
create function pg_temp.live(action text,more jsonb default '{}') returns jsonb language sql as $$select recording_live_ingest(action,jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id)||more) from recorder_sessions s where s.id=pg_temp.i('s')$$;
create function pg_temp.line(n int,voice text,who text,person int,words text) returns jsonb language sql as $$select jsonb_build_object('n',n,'start_ms',n*2000,'end_ms',n*2000+2000,'voice','1-'||voice,'speaker',who,'person',person,'language','en-IN','raw_text',words,'display_text',null,'translation_en',null)$$;
create function pg_temp.lines() returns jsonb language sql as $$select jsonb_build_array(pg_temp.line(0+1,'1','employee',1,'Welcome to MK Jewels'),pg_temp.line(2,'2','customer',1,'I am Ramesh'),pg_temp.line(3,'3','customer',2,'I settle the budget'),
 pg_temp.line(4,'2','customer',1,'Show that one'),pg_temp.line(5,'3','customer',2,'Call me on 98765 43210'),pg_temp.line(6,'4','unknown',3,'Noise'))$$;
grant execute on function pg_temp.i(text) to authenticated,anon;

select pg_temp.srv();
select lives_ok($$select pg_temp.live('live_start','{"provider":"soniox","model":"m"}')$$,'the chat is followed');
select lives_ok($$select pg_temp.live('live_lines',jsonb_build_object('lines',jsonb_build_array(pg_temp.line(7,'2','customer',null,'Old server')-'person')))$$,'an older recorder server sends no person');
delete from recording_live_lines where n=7;
select lives_ok($$select pg_temp.live('live_lines',jsonb_build_object('lines',pg_temp.lines(),'people','{"names":[{"voice":"1-2","name":"Ramesh","n":2},{"voice":"1-3","name":"9876","n":3},{"voice":"1-3","name":"Nobody","n":99}],"decides":{"who":"1-3","n":3}}'::jsonb))$$,'people, names and who decides');
select is((select string_agg(coalesce(person::text,'-'),'' order by n) from recording_live_lines),'11212-','every line has its person, a voice nobody knows has none');
select is((select count(*)::int from recording_people),1,'a number or a missing line is no name');

select pg_temp.act('manager'); set local role authenticated;
select is(recording_live_chat(pg_temp.i('s'),0)->'people','[{"name":"Ramesh","quote":"I am Ramesh","person":1,"confirmed":false}]'::jsonb,'the manager sees the suggestion with its line');
select is(recording_live_chat(pg_temp.i('s'),0)->'decides','{"who":"person","quote":"I settle the budget","person":2}'::jsonb,'and who decides');
select is(recording_live_chat(pg_temp.i('s'),0)#>>'{lines,2,person}','2','and the person of a line');
reset role;

-- Who may read and confirm.
select pg_temp.act('farmanager'); set local role authenticated;
select throws_ok($$select recording_chat_people(pg_temp.i('s'))$$,'42501','recorder_session_denied','not the manager of another store');
select throws_ok($$select recording_confirm_person(pg_temp.i('s'),1,'Ramesh',true)$$,'42501','recorder_session_denied','nor to confirm');
reset role; select pg_temp.act('colleague'); set local role authenticated;
select throws_ok($$select recording_chat_people(pg_temp.i('s'))$$,'42501','recorder_session_denied','not another salesperson');
select throws_ok($$select recording_confirm_person(pg_temp.i('s'),1,'Ramesh',true)$$,'42501','recorder_session_denied','nor to confirm');
reset role; select pg_temp.act('foreign'); set local role authenticated;
select throws_ok($$select recording_chat_people(pg_temp.i('s'))$$,'42501',null,'not another company');
reset role; update user_profiles set account_status='inactive',is_login_enabled=false,working_status='inactive' where id=pg_temp.i('gone');
select pg_temp.act('gone'); set local role authenticated;
select throws_ok($$select recording_chat_people(pg_temp.i('s'))$$,'42501',null,'not somebody who left');
reset role; select set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','anon',true); set local role anon;
select throws_ok($$select recording_chat_people(pg_temp.i('s'))$$,'42501',null,'not without signing in');
reset role; select pg_temp.act('director'); set local role authenticated;
select is(jsonb_array_length(recording_chat_people(pg_temp.i('s'))->'people'),1,'the Director of the store can');
reset role; select pg_temp.act('owner'); set local role authenticated;
select is(jsonb_array_length(recording_chat_people(pg_temp.i('s'))->'people'),1,'and the Super Admin');
reset role; select pg_temp.act('rep'); set local role authenticated;
select throws_ok($$select recording_confirm_person(pg_temp.i('s'),1,'Suresh',true)$$,'PT409','recording_person_changed','only the name that is suggested now');
select lives_ok($$select recording_confirm_person(pg_temp.i('s'),1,'Ramesh',true)$$,'the salesperson confirms with one tap');
select is(recording_chat_people(pg_temp.i('s'))#>>'{people,0,confirmed}','true','and sees it');
reset role;
select ok((select new_value::text not like '%Ramesh%' from audit_logs where action='recording_person_confirmed'),'audited without the name');

-- The server goes on sending: a confirmed name stays, a refused one does not come back, a different decision replaces the first.
select pg_temp.srv();
select pg_temp.live('live_lines','{"people":{"names":[{"voice":"1-2","name":"Rakesh","n":4},{"voice":"1-3","name":"Meena","n":3}],"decides":{"who":"absent","n":5}}}');
select is((select string_agg(name,',' order by voice) from recording_people),'Ramesh,Meena','confirmed stays');
select pg_temp.act('manager'); set local role authenticated;
select lives_ok($$select recording_confirm_person(pg_temp.i('s'),2,'Meena',false)$$,'a wrong name is refused');
select is(recording_chat_people(pg_temp.i('s'))->'decides',jsonb_build_object('who','absent','person',null,'quote',recording_chat_people(pg_temp.i('s'))#>>'{decides,quote}'),'somebody who is not there decides');
select ok(recording_chat_people(pg_temp.i('s'))#>>'{decides,quote}' not like '%43210%','numbers are masked');
reset role; select pg_temp.srv();
select pg_temp.live('live_lines','{"people":{"names":[{"voice":"1-3","name":"Meena","n":3}],"decides":null}}');
select is((select string_agg(name||refused,',' order by voice) from recording_people),'Rameshfalse,Meenatrue','and is not suggested again');
select is((select decides from recording_live_runs),null,'no decision is a decision too');
select pg_temp.live('live_lines','{"people":{"names":[],"decides":{"who":"1-3","n":3}}}');

-- The finished chat has the same people, also after voices are named by hand.
select is(recording_analysis_ingest('analysis_health','{}')->>'people','true','the worker can ask whether people are kept');
update recorder_sessions set status='processing',last_sequence=7,capture_ended_at=now() where id=pg_temp.i('s');
insert into recorder_jobs(session_id,kind,state,attempts,worker_id,lease_token,lease_until) values(pg_temp.i('s'),'final','leased',1,gen_random_uuid(),gen_random_uuid(),now()+interval '2 minutes');
create function pg_temp.final() returns jsonb language sql as $$select jsonb_agg(jsonb_build_object('segment_id','20000000-0000-4000-8000-00000000000'||l.n,'source_sequence',l.n,'source_offset_ms',0,'start_ms',l.start_ms,'end_ms',l.end_ms,'speaker',l.speaker,
 'speaker_confidence',case when l.speaker<>'unknown' then .9 end,'speaker_source',case when l.speaker='unknown' then 'none' else 'diarization' end,'language','en-IN','raw_text',l.raw_text,'display_text',null,'translation_en',null,'stt_confidence',null,'voice',right(l.voice,1),'person',l.person) order by l.n) from recording_live_lines l$$;
select lives_ok($$select recording_analysis_ingest('transcript_finalize',jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id,'job_id',j.id,'worker_id',j.worker_id,'lease_token',j.lease_token,
 'stt_provider','soniox','stt_model','m','segments',pg_temp.final())) from recorder_sessions s join recorder_jobs j on j.session_id=s.id and j.kind='final'$$,'the finished transcript keeps the people');
insert into f select 'rev1',id from recording_transcript_revisions where session_id=pg_temp.i('s');
select pg_temp.act('manager'); set local role authenticated;
select is((select string_agg(coalesce(g->>'person','-'),'' order by (g->>'ordinal')::int) from jsonb_array_elements(recording_analysis_snapshot(pg_temp.i('s'))->'segments') g),'11212-','the same numbers as live');
select is(recording_chat_people(pg_temp.i('s'))#>>'{decides,person}','2','the same person decides');
select lives_ok($$select recording_name_voices(pg_temp.i('s'),pg_temp.i('rev1'),'{"1":"customer","2":"employee"}')$$,'the manager swaps two voices');
select is((select string_agg(left(g->>'speaker',1)||coalesce(g->>'person','-'),' ' order by (g->>'ordinal')::int) from jsonb_array_elements(recording_analysis_snapshot(pg_temp.i('s'))->'segments') g),'c- e1 c2 e1 c2 u-','Customer 2 keeps the number, one line alone is no new person');
select is(jsonb_array_length(recording_chat_people(pg_temp.i('s'))->'people'),0,'the name belonged to a voice that is now the salesperson');
reset role;

-- Developer Mode.
insert into tenant_section_controls(tenant_id,feature_availability) values(pg_temp.i('tenant'),'{"sales_recording.people":false}') on conflict(tenant_id) do update set feature_availability=excluded.feature_availability;
select pg_temp.act('manager'); set local role authenticated;
select is(recording_chat_people(pg_temp.i('s')),'{"people":[],"decides":null}'::jsonb,'switched off: no names');
select throws_ok($$select recording_confirm_person(pg_temp.i('s'),2,'Meena',true)$$,null,null,'and none confirmed');
reset role; update tenant_section_controls set feature_availability='{}' where tenant_id=pg_temp.i('tenant');

-- The recorder's log.
select pg_temp.act('rep'); set local role authenticated;
select lives_ok($$select recorder_report_events(pg_temp.i('dev'),'[{"at":1767340000000,"code":"continue"},{"at":1767340000100,"code":"audio_busy"}]')$$,'the phone''s owner reports');
select throws_ok($$select recorder_report_events(pg_temp.i('dev'),'[{"at":1,"code":"Ramesh Shah 98"}]')$$,'22023','recorder_invalid_device','only fixed codes');
select throws_ok($$select recorder_report_events(pg_temp.i('dev'),'[{"at":1,"code":"pause","words":"x"}]')$$,'22023','recorder_invalid_device','and nothing beside them');
select throws_ok($$select recording_device_events(pg_temp.i('dev'))$$,'42501','recording_review_denied','a salesperson does not read Device tracking');
reset role; select pg_temp.act('colleague'); set local role authenticated;
select lives_ok($$select recorder_report_events(pg_temp.i('dev'),'[]')$$,'somebody else''s phone');
reset role; select is((select jsonb_array_length(events) from recorder_devices where id=pg_temp.i('dev')),2,'is not changed');
select pg_temp.act('farmanager'); set local role authenticated;
select throws_ok($$select recording_device_events(pg_temp.i('dev'))$$,'42501','recording_review_denied','not another store');
reset role; select pg_temp.act('director'); set local role authenticated;
select is(recording_device_events(pg_temp.i('dev'))#>>'{events,1,code}','audio_busy','the Director of the store reads it');
reset role;

-- Deleting the chat erases names with it.
delete from recording_live_runs where session_id=pg_temp.i('s');
select is((select count(*)::int from recording_people),0,'names go with the chat');
select * from finish();
rollback;
