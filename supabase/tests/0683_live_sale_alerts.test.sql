-- 0683: following a chat live, live alerts, and who gets them (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f)
 from unnest(array['recording_live_now()','recording_live_chat(uuid,bigint)','recording_live_answer(uuid,text)','recording_live_settings()','recording_live_configure(boolean,boolean,text[],boolean,uuid[],boolean)','recording_live_test()']) f;
select ok(not has_function_privilege('authenticated','recording_live_ingest(text,jsonb)','execute') and not has_function_privilege('anon','recording_live_ingest(text,jsonb)','execute') and has_function_privilege('service_role','recording_live_ingest(text,jsonb)','execute'),'only the server writes live text');
select ok(not has_function_privilege(r,f,'execute'),r||' cannot call '||f) from unnest(array['anon','authenticated','service_role']) r,
 unnest(array['recording_live_people(uuid,uuid,uuid)','recording_live_notify(uuid,uuid[],text,text,text,uuid,text)','recording_live_text(uuid)','notification_sender_kick(uuid[])','notification_live_items(uuid,uuid,timestamptz,timestamptz)','recording_live_watching(uuid)']) f;
select ok((select relrowsecurity from pg_class where relname=t) and not has_table_privilege('authenticated',t,'select') and not has_table_privilege('anon',t,'select'),'not readable directly: '||t) from unnest(array['recording_live_runs','recording_live_lines','recording_live_alerts']) t;
select is((select count(*)::int from unnest(recording_live_kinds()) k where recording_live_title(k) is null),0,'every alert has a title');
select ok((select recording_live_kinds()<@c.live_alert_kinds and c.live_alert_kinds<@recording_live_kinds() from (select array['leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer','no_answer','left_out'] live_alert_kinds) c),'the defaults are all kinds');

-- Main and Second belong to one franchise, Third to none. director: an admin in Third who oversees the franchise. boss: an admin for everything.
create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role,anon;
do $$ declare t uuid; t2 uuid; g uuid; b uuid; b2 uuid; b3 uuid; b4 uuid; d uuid; d4 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); s uuid; begin
 insert into tenants(name,slug) values('Live fixture','live-fixture') returning id into t; insert into tenants(name,slug) values('Live other','live-other') returning id into t2;
 insert into franchise_groups(tenant_id,name,code) values(t,'North','LVN') returning id into g;
 insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Main','LV1',g) returning id into b; insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Second','LV2',g) returning id into b2;
 insert into branches(tenant_id,name,code) values(t,'Third','LV3') returning id into b3; insert into branches(tenant_id,name,code) values(t2,'Foreign','LV4') returning id into b4;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','LV') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b4,'Sales','LV') returning id into d4;
 foreach person in array array['owner','boss','keeper','manager','farmanager','director','rep','foreign'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-lv@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'director' then b3 when 'foreign' then b4 else b end,case when person='foreign' then d4 else d end,initcap(person),'LV-'||person,person||'-lv@test.local',
    (case when person in ('owner','foreign') then 'super_admin' when person in ('boss','keeper','director') then 'admin' when person in ('manager','farmanager') then 'manager' else 'staff' end)::user_role,'active'::working_status,true,'active') returning id into u;
  insert into f values(person,u),(person||'_auth',a);
 end loop;
 update branches set manager_id=(select id from f where name='keeper') where id=b;
 insert into org_scope_grants(tenant_id,user_profile_id,authority,scope_level,franchise_group_id,reason,granted_by) values(t,(select id from f where name='director'),'director','franchise',g,'Fixture',(select id from f where name='owner'));
 insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select id,t,'module.sales_recording','grant' from f where name='rep';
 insert into recorder_config(tenant_id,enabled,employee_ids,branch_ids) values(t,true,array[(select id from f where name='rep')],array[b]);
 insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b,(select id from f where name='rep'),now());
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,created_at)
  values(t,b,(select id from f where name='rep'),dev,gen_random_uuid(),'pilot-v1','recording',3,now()-interval '1 minute') returning id into s;
 insert into recorder_chunks select s,n,repeat(to_hex(n),64),64000,'recordings/'||s||'/'||n,now() from generate_series(0,2) n;
 insert into f values('s',s),('tenant',t),('b',b),('b2',b2),('b3',b3);
end $$;
create function pg_temp.i(n text) returns uuid language sql as $$select id from f where name=n$$;
create function pg_temp.act(n text) returns void language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.i(n||'_auth'),'role','authenticated')::text,true),set_config('request.jwt.claim.sub',pg_temp.i(n||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true)$$;
create function pg_temp.srv() returns void language sql as $$select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)$$;
create function pg_temp.live(action text,more jsonb default '{}') returns jsonb language sql as $$select recording_live_ingest(action,jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id)||more) from recorder_sessions s where s.id=pg_temp.i('s')$$;
create function pg_temp.line(n int,words text,english text default null,who text default 'unknown') returns jsonb language sql as $$select jsonb_build_object('n',n,'start_ms',n*2000,'end_ms',n*2000+1500,'voice','1-'||(n%2+1),'speaker',who,'language','hi-IN','raw_text',words,'display_text',null,'translation_en',english)$$;
create function pg_temp.names(ids uuid[]) returns text language sql as $$select string_agg(name,',' order by name) from f where id=any(ids)$$;
grant execute on function pg_temp.i(text) to authenticated,anon;

-- Off until a Super Admin switches it on.
select pg_temp.srv();
select is(pg_temp.live('live_start','{"provider":"soniox","model":"stt-rt-v6"}'),'{"live":false}','nothing is heard while it is off');
select is((select count(*)::int from recording_live_runs),0,'and nothing is kept');
select pg_temp.act('manager'); set local role authenticated;
select throws_ok($$select recording_live_configure(true,true,array['price'],true,'{}',false)$$,'42501','recorder_config_denied','a manager cannot switch it on');
reset role; select pg_temp.act('owner'); set local role authenticated;
select throws_ok($$select recording_live_configure(true,true,array['party'],true,'{}',false)$$,'22023','recorder_invalid_config','an unknown alert is refused');
select throws_ok($$select recording_live_configure(true,true,array['price'],true,array[pg_temp.i('rep')],false)$$,'22023','recorder_invalid_config','a salesperson cannot be told');
select throws_ok($$select recording_live_configure(true,true,array['price'],true,array[pg_temp.i('foreign')],false)$$,'22023','recorder_invalid_config','nor somebody from another business');
select lives_ok($$select recording_live_configure(true,true,array['leaving','price','asks_manager'],true,'{}',true)$$,'the owner can');
select is((select count(*)::int from audit_logs where action='recording_live_configured'),1,'and it is audited');
select is((select string_agg(p,',') from jsonb_array_elements_text(recording_live_settings()#>'{stores,0,people}') p),'DIRECTOR,KEEPER,MANAGER','the settings name who will be told');
select is((select count(*)::int from jsonb_array_elements(recording_live_settings()->'kinds') k where (k->>'on')::boolean),3,'and which alerts are on');
reset role;

-- Who is told: the store's manager and its Directors. Not everybody who could look.
select is(pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'))),'director,keeper,manager','store manager, manager role and the Director of the store');
select is(pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('manager'))),'director,keeper','never about oneself');
select is(pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i('b3'),null)),null,'a store without a manager or Director tells nobody');
insert into recording_access(user_profile_id,tenant_id,alerts) select pg_temp.i(n),pg_temp.i('tenant'),true from unnest(array['boss','farmanager']) n; update recorder_config set live_to_store=false where tenant_id=pg_temp.i('tenant'); -- 0688: people ask for alerts themselves.
select is(pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'))),'boss','chosen people only, and never one who may not see the store');
delete from recording_access; update recorder_config set live_to_store=true where tenant_id=pg_temp.i('tenant');
insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) values(pg_temp.i('keeper'),pg_temp.i('tenant'),'recording.coach','deny');
select is(pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i('b'),pg_temp.i('rep'))),'director,manager','the permission decides');
delete from user_permission_overrides where user_profile_id=pg_temp.i('keeper');

-- The server writes lines; every change gets a new number, so a screen asks only for what is new.
select pg_temp.srv();
select is((select (r->>'live')||(r->>'alerts')||(r->>'final')||(r->>'next_line')||(r->'rules')::text from (select pg_temp.live('live_start','{"provider":"soniox","model":"stt-rt-v6"}') r) x),'truetruetrue1[]','started');
select throws_ok($$select recording_live_ingest('live_start',jsonb_build_object('session_id',pg_temp.i('s'),'device_id',pg_temp.i('s'),'employee_id',pg_temp.i('rep'),'branch_id',pg_temp.i('b'),'tenant_id',pg_temp.i('tenant')))$$,'42501','recorder_scope_denied','only with the whole scope of the recording');
select throws_ok($$select recording_live_ingest('party','{}')$$,'22023','recording_invalid_action','unknown action');
select is((select (r->>'live')||(r->>'watched') from (select pg_temp.live('live_lines',jsonb_build_object('lines',jsonb_build_array(pg_temp.line(1,'आइए'),pg_temp.line(2,'बहुत महंगा है, 98765 43210')),
 'usage','[{"stage":"live","provider":"soniox","model":"stt-rt-v6","seconds":60,"calls":1,"cost_inr":0.19},{"stage":"watch","provider":"amazon-bedrock","model":"m","input_tokens":900,"output_tokens":80,"calls":1,"cost_inr":0.02}]'::jsonb)) r) x),'truefalse','two lines');
insert into f select 'dummy',null;
create temporary table rev as select max(rev) m from recording_live_lines; grant select on rev to authenticated;
select lives_ok($$select pg_temp.live('live_lines',jsonb_build_object('lines',jsonb_build_array(pg_temp.line(2,'बहुत महंगा है, 98765 43210','It is too expensive, 98765 43210','customer'))))$$,'English comes later, for the same line');
select is((select count(*)||' '||max(translation_en) from recording_live_lines),'2 It is too expensive, 98765 43210','still two lines');
select throws_ok($$select pg_temp.live('live_lines','{"lines":{"n":1}}')$$,'22023','recording_invalid_batch','lines come as a list');
select is((select string_agg(stage||cost_inr,',' order by stage) from recording_ai_usage where session_id=pg_temp.i('s')),'live0.1900,watch0.0200','the cost is kept');

-- Alerts: few, for the right people, at once.
select throws_ok($$select pg_temp.live('live_alert','{"kind":"price","n":9,"advice":"Go."}')$$,'22023','recording_invalid_live_alert','an alert quotes a line that is there');
select throws_ok($$select pg_temp.live('live_alert','{"kind":"price","n":2,"advice":" "}')$$,'22023','recording_invalid_live_alert','and says what to do');
select is(pg_temp.live('live_alert','{"kind":"rude","n":2,"advice":"Go."}')->>'accepted','false','not one that is switched off');
select is(pg_temp.live('live_alert','{"kind":"price","n":2,"advice":"Show a lighter set, or call 98765 43210."}')->>'accepted','true','a real one');
select is((select string_agg((select name from f where id=user_profile_id),',' order by (select name from f where id=user_profile_id)) from notifications where event_type='live_sale_alert'),'director,keeper,manager','everybody who should know, nobody else');
select is((select distinct title||' | '||message||' | '||link_url from notifications where event_type='live_sale_alert'),'Price worry | REP, Main: “It is too expensive, [PHONE]” Show a lighter set, or call [PHONE]. | /sales-recording/live/'||pg_temp.i('s'),'who, where, the words and what to do, without a number');
select is(pg_temp.live('live_alert','{"kind":"price","n":2,"advice":"Go."}')->>'accepted','false','not the same again');
select is(pg_temp.live('live_alert','{"kind":"leaving","n":2,"advice":"Go."}')->>'accepted','false','nor another within 10 seconds');
update recording_live_alerts set created_at=now()-interval '1 minute';
select is(pg_temp.live('live_alert','{"kind":"price","n":2,"advice":"Go."}')->>'accepted','false','the same kind waits ten minutes');
select is(pg_temp.live('live_alert','{"kind":"leaving","n":2,"advice":"Go."}')->>'accepted','true','another one a minute later');
update recording_live_alerts set created_at=now()-interval '20 minutes';
insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,created_at) select pg_temp.i('tenant'),pg_temp.i('s'),'competitor',1,'x','y',now()-interval '30 minutes' from generate_series(1,6);
select is(pg_temp.live('live_alert','{"kind":"price","n":2,"advice":"Go."}')->>'accepted','false','never more than eight in an hour');
delete from recording_live_alerts where kind='competitor';

-- Phones: at any hour, once, only while it is fresh, and without touching what waits for the morning.
reset role;
insert into push_devices(tenant_id,user_profile_id,installation_id,secret_hash,created_at,delivered_until,last_pulled_at) values(pg_temp.i('tenant'),pg_temp.i('manager'),'11111111-1111-4111-8111-111111111111',digest(repeat('a',64),'sha256'),now()-interval '1 day',now()-interval '1 hour',now()-interval '5 seconds');
insert into f select 'phone',id from push_devices where user_profile_id=pg_temp.i('manager');
update recorder_sessions set last_seen_at=now() where id=pg_temp.i('s');
insert into notification_policies(tenant_id,alerts_from,alerts_until) values(pg_temp.i('tenant'),'11:00','21:00') on conflict(tenant_id) do update set alerts_from='11:00',alerts_until='21:00';
insert into notifications(tenant_id,user_profile_id,event_type,title,message,created_at) values(pg_temp.i('tenant'),pg_temp.i('manager'),'system_alert','Ordinary','Later',(current_date+time '22:00') at time zone 'Asia/Kolkata');
update notifications set created_at=(current_date+time '22:05') at time zone 'Asia/Kolkata' where event_type='live_sale_alert';
create function pg_temp.pull(at time,ahead int default 0) returns text language sql as $$select coalesce(string_agg(x->>'title'||coalesce('!'||(x->>'urgent'),''),', ' order by x->>'title'),'none') from jsonb_array_elements(pull_push_notifications_at(pg_temp.i('phone'),repeat('a',64),(current_date+ahead+at) at time zone 'Asia/Kolkata')) x$$;
update push_devices set delivered_until=(current_date+time '20:59') at time zone 'Asia/Kolkata',created_at=(current_date-1+time '20:00') at time zone 'Asia/Kolkata',last_pulled_at=(current_date+time '22:05:50') at time zone 'Asia/Kolkata';
select is(pg_temp.pull('22:06'),'May leave!true, Price worry!true','at ten in the evening, and seconds after the last question');
select is(pg_temp.pull('22:07'),'none','each once');
select is((select delivered_until at time zone 'Asia/Kolkata' from push_devices),(current_date+time '20:59')::timestamp,'what waits for the morning still waits');
select is(pg_temp.pull('11:05',1),'1 new notification','and comes in the morning, without the live ones');
update push_devices set live_until=null;
select is(pg_temp.pull('22:30'),'none','an old live alert never rings');
select throws_ok($$select pull_push_notifications_v2(pg_temp.i('phone'),repeat('b',64))$$,'28000',null,'a wrong secret is refused');
update push_devices set last_pulled_at=null;
select is(pull_push_notifications_v2(pg_temp.i('phone'),repeat('a',64))->>'next_seconds','10','the phone asks every ten seconds while a chat of its store is followed');
update recorder_sessions set last_seen_at=now()-interval '6 minutes' where id=pg_temp.i('s');
select is(pull_push_notifications_v2(pg_temp.i('phone'),repeat('a',64))->>'next_seconds','60','not while the recording phone is out of reach');
update recorder_sessions set last_seen_at=now() where id=pg_temp.i('s');
update push_devices set user_profile_id=pg_temp.i('boss');
select is(pull_push_notifications_v2(pg_temp.i('phone'),repeat('a',64))->>'next_seconds','60','and once a minute for everybody else');
update push_devices set user_profile_id=pg_temp.i('manager');

-- Browsers.
insert into web_push_subscriptions(tenant_id,user_profile_id,endpoint,p256dh,auth,created_at,delivered_until) values(pg_temp.i('tenant'),pg_temp.i('director'),'https://fcm.googleapis.com/x',repeat('p',87),repeat('a',22),(current_date-1+time '20:00') at time zone 'Asia/Kolkata',(current_date+time '20:59') at time zone 'Asia/Kolkata');
create function pg_temp.claim(at time) returns text language sql as $$select coalesce(string_agg(x->>'title',', ' order by x->>'title'),'none') from jsonb_array_elements(web_push_claim_at(100,(current_date+at) at time zone 'Asia/Kolkata')) s, jsonb_array_elements(s->'notifications') x$$;
select is(pg_temp.claim('22:06'),'May leave, Price worry','a browser gets them too, at any hour');
select is(pg_temp.claim('22:07'),'none','once');

-- The screens.
select pg_temp.act('rep'); set local role authenticated;
select throws_ok($$select recording_live_now()$$,'42501','recording_live_denied','the salesperson has no live screen');
select throws_ok($$select recording_live_chat(pg_temp.i('s'))$$,'42501','recording_live_denied','not even for the own chat');
reset role; select pg_temp.act('farmanager'); set local role authenticated;
select is(jsonb_array_length(recording_live_now()->'chats'),0,'a manager of another store sees none');
select throws_ok($$select recording_live_chat(pg_temp.i('s'))$$,'42501','recorder_session_denied','nor opens one');
reset role; select pg_temp.act('foreign'); set local role authenticated;
select throws_ok($$select recording_live_chat(pg_temp.i('s'))$$,'42501','recorder_session_denied','nor another business');
reset role; select pg_temp.act('director'); set local role authenticated;
select is((select (c->>'employee_name')||(c->>'state')||(c->>'text')||(c#>>'{last_line,speaker}')||(c->>'alerts') from jsonb_array_elements(recording_live_now()->'chats') c),'REPliveoncustomer2','the Director of the store does, though working in another one');
select is(jsonb_array_length(recording_live_chat(pg_temp.i('s'))->'lines'),2,'all lines at first');
select is((select string_agg(l->>'n',',') from jsonb_array_elements(recording_live_chat(pg_temp.i('s'),(select m from rev))->'lines') l),'2','then only what changed');
select is((select string_agg(x->>'title',',' order by x->>'title') from jsonb_array_elements(recording_live_chat(pg_temp.i('s'))->'alerts') x),'May leave,Price worry','with the alerts');
reset role; select pg_temp.srv();
select is(pg_temp.live('live_lines')->>'watched','true','the server knows that somebody is watching');
insert into f select 'al',id from recording_live_alerts where kind='price';
select pg_temp.act('farmanager'); set local role authenticated;
select throws_ok($$select recording_live_answer(pg_temp.i('al'),'taken')$$,'42501','recorder_session_denied','another store cannot answer');
reset role; select pg_temp.act('manager'); set local role authenticated;
select throws_ok($$select recording_live_answer(pg_temp.i('al'),'party')$$,'22023','recording_invalid_live_alert','two answers');
select lives_ok($$select recording_live_answer(pg_temp.i('al'),'taken')$$,'somebody is going');
select is((select (x->>'answer')||(x->>'answered_by') from jsonb_array_elements(recording_live_chat(pg_temp.i('s'))->'alerts') x where x->>'kind'='price'),'takenMANAGER','the others see who');
select lives_ok($$select recording_live_test()$$,'a test alert');
select lives_ok($$select recording_live_test()$$,'a second press is quiet');
reset role;
select is((select count(*)::int from notifications where title='Price worry' and not is_read),0,'and their alert is done');
select is((select count(*)::int from notifications where title='May leave' and not is_read),3,'the other one is not');
select is((select count(*)||max((select name from f where id=user_profile_id)) from notifications where title='Test alert'),'1manager','the test goes to oneself, once');
select is((select count(*)::int from audit_logs where action='recording_live_alert_answered'),1,'answers are audited');

-- Developer Mode closes the part for everybody, and for the server.
insert into tenant_section_controls(tenant_id,feature_availability) values(pg_temp.i('tenant'),'{"sales_recording.live":false}') on conflict(tenant_id) do update set feature_availability=excluded.feature_availability;
select pg_temp.srv();
select is(pg_temp.live('live_lines')->>'live','false','the server stops listening');
select pg_temp.act('manager'); set local role authenticated;
select throws_ok($$select recording_live_now()$$,'42501',null,'and the screen is closed');
reset role; update tenant_section_controls set feature_availability='{}' where tenant_id=pg_temp.i('tenant');

-- The end: the worker waits for the last words, then gets the live text instead of listening again.
update recorder_sessions set status='processing',last_sequence=2,capture_ended_at=now() where id=pg_temp.i('s');
insert into recorder_jobs(session_id,kind) values(pg_temp.i('s'),'final');
select pg_temp.srv();
select is(recording_worker_ingest('claim_final',jsonb_build_object('worker_id',gen_random_uuid()))->'job','null'::jsonb,'not while the chat is still being listened to');
select is(pg_temp.live('live_end','{"complete":true,"last_sequence":2,"usage":[]}')->>'ended','true','ended');
select throws_ok($$select pg_temp.live('live_lines')$$,'22023','recording_live_closed','nothing after the end');
create temporary table job as select recording_worker_ingest('claim_final',jsonb_build_object('worker_id',gen_random_uuid()))->'job' j;
select is((select (j#>>'{live,provider}')||jsonb_array_length(j#>'{live,lines}')||(j#>>'{live,lines,1,translation_en}') from job),'soniox2It is too expensive, 98765 43210','the live text comes with the job');
select is((select j->>'session_id' from job),pg_temp.i('s')::text,'for this chat');
update recorder_jobs set state='pending',available_at=now(),lease_until=null where session_id=pg_temp.i('s') and kind='final';
select is(recording_worker_ingest('claim_final',jsonb_build_object('worker_id',gen_random_uuid()))#>'{job,live}',null,'a second attempt listens again');
update recorder_jobs set state='pending',attempts=0,lease_until=null where session_id=pg_temp.i('s') and kind='final';
update recording_live_runs set complete=false where session_id=pg_temp.i('s');
select is(recording_worker_ingest('claim_final',jsonb_build_object('worker_id',gen_random_uuid()))#>'{job,live}','null'::jsonb,'so does a live text with a gap');
update recorder_jobs set state='pending',attempts=0,lease_until=null where session_id=pg_temp.i('s') and kind='final';
update recording_live_runs set complete=true where session_id=pg_temp.i('s'); update recorder_config set live_final=false where tenant_id=pg_temp.i('tenant');
select is(recording_worker_ingest('claim_final',jsonb_build_object('worker_id',gen_random_uuid()))#>'{job,live}','null'::jsonb,'and everything when the owner wants that');

-- Deleting and the end of the retention time take the live text along.
select pg_temp.act('owner'); set local role authenticated;
select is(recording_ai_costs(pg_temp.i('s'))#>>'{parts,0,stage}','live','the live part is in the cost of the chat');
select lives_ok($$select recording_delete_session(pg_temp.i('s'),'Fixture')$$,'deleted');
reset role;
select is((select count(*) from recording_live_lines)+(select count(*) from recording_live_alerts)+(select count(*) from recording_live_runs),0::bigint,'nothing of it stays');
select * from finish();
rollback;
