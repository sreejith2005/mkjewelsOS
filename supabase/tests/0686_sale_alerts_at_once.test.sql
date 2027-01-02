-- 0686: alerts at once, one group for each chat, and the phone's own calls (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
-- Supabase Realtime is not part of a plain database: a stand-in that keeps what is sent.
create table if not exists realtime.test_sent(topic text,payload jsonb,private boolean);
do $$ begin if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
 execute 'create function realtime.send(payload jsonb,event text,topic text,private boolean default true) returns void language sql as ''insert into realtime.test_sent values($3,$1,$4)'''; end if; end $$;
set local search_path=public,extensions;
select no_plan();

select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f) from unnest(array['recording_live_step_in(uuid)','recording_live_phone_settings(boolean,boolean)']) f;
select ok(not has_function_privilege(r,f,'execute'),r||' cannot call '||f) from unnest(array['anon','authenticated','service_role']) r,
 unnest(array['recording_live_going(recorder_sessions,user_profiles)','recording_live_notices(user_profiles)','push_device_person(uuid,text)','recording_live_knock(uuid[])','recording_live_group(recorder_sessions)','recording_live_take_alert(recorder_sessions,recorder_config,boolean,jsonb)']) f;
select ok((select relrowsecurity from pg_class where relname='recording_live_shown') and not has_table_privilege('authenticated','recording_live_shown','select') and not has_table_privilege('anon','recording_live_shown','select'),'times are not readable directly');
select is((select count(*)::int from unnest(recording_live_kinds()) k where recording_live_title(k) is null),0,'every kind has a label');
select is((select string_agg(recording_live_at_risk(k)::text,',') from (values(array['price']),(array['left_out']),(array['left_out','missed_upsell'])) v(k)),'true,false,true','at risk: one red, or two of any kind');

create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role,anon;
do $$ declare t uuid; t2 uuid; g uuid; b uuid; b2 uuid; b3 uuid; b4 uuid; d uuid; d4 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); s uuid; begin
 insert into tenants(name,slug) values('Alert fixture','alert-fixture') returning id into t; insert into tenants(name,slug) values('Alert other','alert-other') returning id into t2;
 insert into franchise_groups(tenant_id,name,code) values(t,'North','AXN') returning id into g;
 insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Main','AX1',g) returning id into b; insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Second','AX2',g) returning id into b2;
 insert into branches(tenant_id,name,code) values(t,'Third','AX3') returning id into b3; insert into branches(tenant_id,name,code) values(t2,'Foreign','AX4') returning id into b4;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','AX') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b4,'Sales','AX') returning id into d4;
 foreach person in array array['owner','manager','farmanager','director','rep','colleague','gone','foreign'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-al@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'director' then b3 when 'foreign' then b4 else b end,case when person='foreign' then d4 else d end,initcap(person),'AX-'||person,person||'-al@test.local',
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


create function pg_temp.sent() returns int language plpgsql as $$declare n int; begin select count(*) into n from realtime.test_sent; delete from realtime.test_sent where true; return n; end$$;
do $$ declare n text; v uuid; begin foreach n in array array['manager','farmanager','director','rep'] loop
 insert into push_devices(tenant_id,user_profile_id,installation_id,secret_hash,delivered_until) values(pg_temp.i('tenant'),pg_temp.i(n),gen_random_uuid()::text,digest(repeat('a',64),'sha256'),now()) returning id into v; insert into f values(n||'_phone',v); end loop; end $$;
create function pg_temp.pull(n text) returns jsonb language sql as $$select pull_push_notifications_v3(pg_temp.i(n||'_phone'),repeat('a',64))$$;

-- A chat begins: the phones of those who would be told are knocked on, with nothing in it.
select pg_temp.srv();
select is(pg_temp.live('live_start','{"provider":"soniox+sarvam","model":"m"}')->>'quick','true','the server learns that alerts can be made from the words');
select is((select string_agg(distinct payload::text||private,'') from realtime.test_sent),'{}false','an empty knock');
select is((select count(*)::int from realtime.test_sent t join push_devices d on 'phone:'||d.live_topic=t.topic where d.user_profile_id in (pg_temp.i('manager'),pg_temp.i('director'))),2,'the manager and the Director'); select is(pg_temp.sent(),2,'nobody else');
select ok((pg_temp.pull('manager')->>'topic') ~ '^phone:[0-9a-f]{64}$','a phone that would be told learns its channel');
select is((pg_temp.pull('rep')->>'topic')||(pg_temp.pull('farmanager')->>'topic'),null,'others keep no line open');
select is(pg_temp.pull('manager')->>'next_seconds','10','asking goes on beside it');
select pg_temp.live('live_lines',jsonb_build_object('lines',pg_temp.lines()));

-- The words make the alert, the AI completes it. One alert, one ring.
select is(pg_temp.live('live_alert','{"kind":"price","n":3,"advice":"Go over and explain the price.","quick":true,"heard_ms":2500,"text_ms":300}')->>'accepted','true','from the words alone');
insert into f select 'al',id from recording_live_alerts;
select is((select checked::text||round(extract(epoch from text_at-heard_at),1) from recording_live_alerts),'false2.2','not checked yet, with its times');
select is(pg_temp.sent(),2,'phones are knocked on at once');
create temporary table seen as select pg_temp.pull('manager')->'chats' c; 
select is((select (c#>>'{0,title}')||' | '||(c#>>'{0,text}') from seen),'Sale at risk · Customer 1 | REP, Main: “I settle the budget” Go over and explain the price.','who, where, what and what to do');
select is((select (c#>>'{0,lock_title}')||' | '||(c#>>'{0,lock_text}') from seen),'Sale at risk | REP, Main','a locked phone says neither name nor words');
select is(jsonb_array_length(pg_temp.pull('manager')->'items'),0,'not a second time as an ordinary notice');
select is(pg_temp.live('live_alert',jsonb_build_object('alert_id',pg_temp.i('al'),'n',3,'advice','Show a lighter set, call 98765 43210.'))->>'accepted','true','the AI adds its advice');
select is((select (pg_temp.pull('manager')#>>'{chats,0,rev}')=(c#>>'{0,rev}') from seen),true,'the same notice: no second ring');
select ok((pg_temp.pull('manager')#>>'{chats,0,text}') like '%lighter set, call [PHONE]%','with the better advice, without a number');
select is((select count(*)::int from notifications where event_type='live_sale_alert' and user_profile_id=pg_temp.i('manager')),1,'one in the inbox too');

-- More of the same chat: one notice with a number. Quiet ones only on the page.
update recording_live_alerts set created_at=now()-interval '1 minute';
select is(pg_temp.live('live_alert','{"kind":"left_out","n":4,"advice":"Speak to Customer 2."}')->>'accepted','true','decision maker left out');
select is(pg_temp.pull('manager')#>>'{chats,0,count}','1','not on the phone');
update recording_live_alerts set created_at=now()-interval '1 minute';
select is(pg_temp.live('live_alert','{"kind":"no_answer","n":5,"advice":"Go and answer."}')->>'accepted','true','the salesperson could not answer');
select is((pg_temp.pull('manager')#>>'{chats,0,title}')||jsonb_array_length(pg_temp.pull('manager')#>'{chats,0,lines}'),'Customer 1 · 2 alerts2','one notice, two lines');
update recording_people set confirmed_by=pg_temp.i('manager') where true;
insert into recording_people(session_id,voice,name,n,confirmed_by) values(pg_temp.i('s'),'1-2','Ramesh',2,pg_temp.i('manager'));
select is(pg_temp.pull('manager')#>>'{chats,0,title}','Ramesh · 2 alerts','the name, once confirmed');
select pg_temp.act('owner'); set local role authenticated;
select lives_ok($$select recording_live_phone_settings(true,true)$$,'names on locked phones');
reset role; select pg_temp.act('manager'); set local role authenticated;
select throws_ok($$select recording_live_phone_settings(true,true)$$,'42501','recorder_config_denied','only by who may configure');
select is((select (c#>>'{group,client}')||(c#>>'{group,open}')||(c#>>'{group,at_risk}')||jsonb_array_length(c#>'{group,list}') from jsonb_array_elements(recording_live_now()->'chats') c),'Ramesh3true3','the page has the same group, with the quiet one');
reset role; select is(pg_temp.pull('manager')#>>'{chats,0,lock_title}',null,'then nothing is hidden');

-- Taken back by the AI: gone everywhere, and the AI may still raise it later.
update recording_live_alerts set created_at=now()-interval '1 minute'; select pg_temp.srv(); select pg_temp.sent();
select is(pg_temp.live('live_alert',jsonb_build_object('alert_id',pg_temp.i('al'),'withdraw',true))->>'accepted','true','taken back');
select is(pg_temp.sent(),2,'phones hear of it');
select is(pg_temp.pull('manager')#>>'{chats,0,count}','1','one less');
select is((select count(*)::int from notifications where event_type='live_sale_alert' and title='Price worry' and not is_read),0,'and out of the inbox');
select is(pg_temp.live('live_alert','{"kind":"price","n":5,"advice":"Go.","quick":true}')->>'accepted','false','the words do not ring again');
select is(pg_temp.live('live_alert','{"kind":"price","n":5,"advice":"Go."}')->>'accepted','true','the AI can');
select throws_ok($$select pg_temp.live('live_alert',jsonb_build_object('alert_id',pg_temp.i('s'),'advice','x'))$$,'22023','recording_invalid_live_alert','no alert of another chat');

-- The times.
select lives_ok($$select push_live_shown(pg_temp.i('manager_phone'),repeat('a',64),pg_temp.i('s'))$$,'the phone says that it shows them');
select throws_ok($$select push_live_shown(pg_temp.i('manager_phone'),repeat('b',64),pg_temp.i('s'))$$,'28000',null,'with its own secret only');
select push_live_shown(pg_temp.i('farmanager_phone'),repeat('a',64),pg_temp.i('s'));
select is((select string_agg(distinct (select name from f where id=user_profile_id),',') from recording_live_shown),'manager','somebody who was not told leaves no time');
select is((recording_live_speed(pg_temp.i('tenant'))->0)-'n','{"part":"text","middle_ms":null,"slow_ms":null}'::jsonb,'too few alerts for a figure');
insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,heard_at,text_at,created_at,withdrawn_at) select pg_temp.i('tenant'),pg_temp.i('s'),'rude',1,'x','y',now()-interval '3 seconds',now()-interval '2 seconds',now()-interval '1 second',now() from generate_series(1,6);
select is(recording_live_speed(pg_temp.i('tenant'))#>>'{1,middle_ms}','1000','then the middle and the slow end');

-- "I'm going" on the notice, and Step in on the page.
select throws_ok($$select push_live_going(pg_temp.i('farmanager_phone'),repeat('a',64),pg_temp.i('s'))$$,'42501','recorder_session_denied','not for another store');
select throws_ok($$select push_live_going(pg_temp.i('rep_phone'),repeat('a',64),pg_temp.i('s'))$$,'42501','recorder_session_denied','nor for the own chat');
select pg_temp.sent();
select is(push_live_going(pg_temp.i('director_phone'),repeat('a',64),pg_temp.i('s')),3,'the Director goes: all open ones are answered');
select is(pg_temp.pull('manager')->'chats','[]'::jsonb,'the notice leaves the other phones'); select is(pg_temp.sent(),2,'at once');
select is((select (c#>>'{group,going}')||(c#>>'{group,open}')||(c#>>'{group,at_risk}') from (select recording_live_card(s) c from recorder_sessions s where id=pg_temp.i('s')) x),'DIRECTOR0false','the page says who goes');
select is(push_live_going(pg_temp.i('manager_phone'),repeat('a',64),pg_temp.i('s')),0,'a second person changes nothing');
select is((select count(*)::int from audit_logs where action='recording_live_step_in'),1,'audited once');
select pg_temp.act('farmanager'); set local role authenticated;
select throws_ok($$select recording_live_step_in(pg_temp.i('s'))$$,'42501','recorder_session_denied','the page refuses another store');
reset role; select pg_temp.act('rep'); set local role authenticated;
select throws_ok($$select recording_live_step_in(pg_temp.i('s'))$$,'42501','recording_live_denied','and a salesperson');
reset role; select pg_temp.act('manager'); set local role authenticated;
select is(recording_live_step_in(pg_temp.i('s')),0,'the manager may');
reset role; update user_profiles set account_status='inactive' where id=pg_temp.i('manager');
select throws_ok($$select pg_temp.pull('manager')$$,'28000',null,'somebody who left gets nothing');
select * from finish();
rollback;
