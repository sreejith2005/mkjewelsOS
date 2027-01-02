-- 0688: who sees what in Store Intelligence, one choice per person, their alerts, today by person and past alerts (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

select ok(has_function_privilege('authenticated',f,'execute') and not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute'),'signed-in only: '||f)
 from unnest(array['recording_me()','recording_live_mine(boolean,timestamptz)','recording_access_get(uuid)','recording_access_set(uuid,text,uuid[])','recording_day()','recording_live_history(uuid,integer,integer)']) f;
select ok(not has_function_privilege(r,f,'execute'),r||' cannot call '||f) from unnest(array['anon','authenticated','service_role']) r,
 unnest(array['recording_access_level(uuid)','recording_branch_ids(user_profiles)','recording_may_lead(user_profiles)','recording_all_reports(user_profiles)','recording_live_hears(user_profiles,uuid)','recording_sees_branch(user_profiles,uuid)','recording_is_branch_reviewer(user_profiles)']) f;
select ok((select relrowsecurity from pg_class where relname='recording_access') and not has_table_privilege('authenticated','recording_access','select,insert,update,delete') and not has_table_privilege('anon','recording_access','select'),'the choices are not readable directly');
select is((select count(*)::int from pg_proc where pronamespace='public'::regnamespace and proname like 'record%' and proname<>'recording_branch_ids' and prosrc ~ 'branch_id=a\.branch_id or (public\.)?org_has_company_scope'),0,'no function is left that knows only one store or all');

-- Main and Second belong to one franchise, Third to none. director: an admin in Third who oversees the franchise. boss: an admin for everything.
create temporary table f(name text primary key,id uuid);
grant all on f to authenticated,service_role,anon;
do $$ declare t uuid; t2 uuid; g uuid; b uuid; b2 uuid; b3 uuid; b4 uuid; d uuid; d4 uuid; a uuid; u uuid; person text; dev uuid:=gen_random_uuid(); s uuid; begin
 insert into tenants(name,slug) values('Access fixture','access-fixture') returning id into t; insert into tenants(name,slug) values('Access other','access-other') returning id into t2;
 insert into franchise_groups(tenant_id,name,code) values(t,'North','SAN') returning id into g;
 insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Main','SA1',g) returning id into b; insert into branches(tenant_id,name,code,franchise_group_id) values(t,'Second','SA2',g) returning id into b2;
 insert into branches(tenant_id,name,code) values(t,'Third','SA3') returning id into b3; insert into branches(tenant_id,name,code) values(t2,'Foreign','SA4') returning id into b4;
 insert into departments(tenant_id,branch_id,name,code) values(t,b,'Sales','SA') returning id into d; insert into departments(tenant_id,branch_id,name,code) values(t2,b4,'Sales','SA') returning id into d4;
 foreach person in array array['owner','boss','keeper','manager','farmanager','director','rep','foreign','rep2','senior','crmhead','gone','farrep'] loop
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',person||'-sa@test.local','x',now(),now()) returning id into a;
  insert into user_profiles(tenant_id,auth_user_id,branch_id,department_id,employee_name,employee_code,email,user_role,working_status,is_login_enabled,account_status)
   values(case when person='foreign' then t2 else t end,a,case person when 'farmanager' then b2 when 'rep2' then b2 when 'farrep' then b3 when 'director' then b3 when 'foreign' then b4 else b end,case when person='foreign' then d4 else d end,initcap(person),'SA-'||person,person||'-sa@test.local',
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
 dev:=gen_random_uuid(); insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b2,(select id from f where name='rep2'),now());
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,created_at) values(t,b2,(select id from f where name='rep2'),dev,gen_random_uuid(),'pilot-v1','recording',3,now()-interval '1 minute') returning id into u; insert into f values('s2',u);
 dev:=gen_random_uuid(); insert into recorder_devices(id,tenant_id,branch_id,employee_id,last_seen_at) values(dev,t,b3,(select id from f where name='farrep'),now());
 insert into recorder_sessions(tenant_id,branch_id,employee_id,device_id,request_id,consent_version,status,next_sequence,created_at) values(t,b3,(select id from f where name='farrep'),dev,gen_random_uuid(),'pilot-v1','recording',3,now()-interval '1 minute') returning id into u; insert into f values('s3',u);
 update recorder_config set employee_ids=array(select id from f where name in ('rep','rep2','senior','farrep')),branch_ids=array[b,b2,b3] where tenant_id=t;
 insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select id,t,'module.sales_recording','grant' from f where name in ('rep2','farrep');
 insert into f values('s',s),('tenant',t),('b',b),('b2',b2),('b3',b3);
end $$;
create function pg_temp.i(n text) returns uuid language sql as $$select id from f where name=n$$;
create function pg_temp.act(n text) returns void language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.i(n||'_auth'),'role','authenticated')::text,true),set_config('request.jwt.claim.sub',pg_temp.i(n||'_auth')::text,true),set_config('request.jwt.claim.role','authenticated',true)$$;
create function pg_temp.srv() returns void language sql as $$select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub','',true)$$;
create function pg_temp.live(action text,more jsonb default '{}') returns jsonb language sql as $$select recording_live_ingest(action,jsonb_build_object('session_id',s.id,'device_id',s.device_id,'employee_id',s.employee_id,'branch_id',s.branch_id,'tenant_id',s.tenant_id)||more) from recorder_sessions s where s.id=pg_temp.i('s')$$;
create function pg_temp.line(n int,words text,english text default null,who text default 'unknown') returns jsonb language sql as $$select jsonb_build_object('n',n,'start_ms',n*2000,'end_ms',n*2000+1500,'voice','1-'||(n%2+1),'speaker',who,'language','hi-IN','raw_text',words,'display_text',null,'translation_en',english)$$;
create function pg_temp.names(ids uuid[]) returns text language sql as $$select string_agg(name,',' order by name) from f where id=any(ids)$$;
create function pg_temp.sees(n text) returns text language plpgsql as $$declare r text; begin perform pg_temp.act(n); select string_agg(x.name,',' order by x.name) into r from f x join recorder_sessions q on q.id=x.id where recorder_can_read(q.employee_id,q.tenant_id,q.branch_id); return r; end$$;
create function pg_temp.reads(n text) returns text language plpgsql as $$declare r text; begin perform pg_temp.act(n); select string_agg(b.v->>'name',',' order by b.v->>'name') into r from jsonb_array_elements(recording_analytics_options()->'branches') b(v); return r; end$$;
create function pg_temp.sets(who text,level text,stores text[] default '{}') returns jsonb language plpgsql as $$begin perform pg_temp.act('owner'); return recording_access_set(pg_temp.i(who),level,array(select pg_temp.i(x) from unnest(stores) x)); end$$;
create function pg_temp.told(b text) returns text language sql as $$select pg_temp.names(recording_live_people(pg_temp.i('tenant'),pg_temp.i(b),pg_temp.i('rep')))$$;
grant execute on function pg_temp.i(text) to authenticated,anon;

-- By role, nothing chosen.
select is(pg_temp.sees('manager'),'s','a manager sees the own store'); select is(pg_temp.sees('farmanager'),'s2','another manager the other');
select is(pg_temp.sees('director'),'s,s2,s3','a Director sees the stores of the franchise and the own one'); select is(pg_temp.sees('owner'),'s,s2,s3','the owner sees all');
select is(pg_temp.sees('rep'),'s','a salesperson sees own chats'); select is(pg_temp.sees('senior'),null,'and nobody else''s'); select is(pg_temp.sees('foreign'),null,'another company sees none');
select is(pg_temp.reads('director'),'Main,Second,Third','reports of a Director: these stores'); select is(pg_temp.reads('manager'),'Main','reports of a manager'); select is(pg_temp.reads('boss'),'Main,Second,Third','reports of an admin of everything');
select pg_temp.act('director'); select is((recording_today()#>>'{today,total}')::int,3,'Overview counts all stores of a Director'); select is(jsonb_array_length(recording_day()->'people'),4,'by person, with who has no chat yet');
select pg_temp.act('manager'); select is((recording_today()#>>'{today,total}')::int,1,'and one for a manager'); select is((select string_agg(x->>'name',',' order by x->>'name') from jsonb_array_elements(recording_day()->'people') x),'REP,SENIOR','only people of the store');
select is((select (x->>'recording')||(x->>'chats') from jsonb_array_elements(recording_day()->'people') x where x->>'name'='REP'),'true1','who is recording'); select is((select (x->>'recording')||(x->>'chats') from jsonb_array_elements(recording_day()->'people') x where x->>'name'='SENIOR'),'false0','who is not');
select throws_ok($$select recording_analytics_sessions(jsonb_build_object('from',current_date,'to',current_date,'branch_ids',jsonb_build_array(pg_temp.i('b2'))),'sessions')$$,null,null,'a manager cannot ask for another store');

-- A permission alone opens nothing for a salesperson.
insert into user_permission_overrides(user_profile_id,tenant_id,permission_key,effect) select pg_temp.i('crmhead'),pg_temp.i('tenant'),k,'grant' from unnest(array['module.sales_recording','recording.review','recording.coach','recording.analytics_all_branches']) k;
select is(pg_temp.sees('crmhead'),null,'review permission without the choice: no chat'); select throws_ok('select recording_day()','42501','recording_review_denied','nor today'); select throws_ok('select recording_live_now()','42501','recording_live_denied','nor live');
select throws_ok('select recording_analytics_options()','42501','recording_review_denied','nor reports'); select is(recording_me()->>'reviewer','false','and the page knows');

-- Who may choose.
select pg_temp.act(n),throws_ok($$select recording_access_get(pg_temp.i('rep'))$$,'42501','recording_access_denied',n||' may not see the choice'),throws_ok($$select recording_access_set(pg_temp.i('rep'),'all','{}')$$,'42501','recording_access_denied',n||' may not choose') from unnest(array['rep','manager','director','foreign']) n where n<>'foreign';
select pg_temp.act('foreign'); select throws_ok($$select recording_access_set(pg_temp.i('rep'),'all','{}')$$,'42501','recording_access_denied','another company may not choose');
select pg_temp.act('owner'); select throws_ok($$select recording_access_set(pg_temp.i('owner'),'own','{}')$$,'42501','recording_access_fixed','a Super Admin always sees everything');
select throws_ok($$select recording_access_set(pg_temp.i('senior'),'stores','{}')$$,'22023','recording_access_invalid','stores must be named'); select throws_ok($$select recording_access_set(pg_temp.i('senior'),'own',array[pg_temp.i('b')])$$,'22023','recording_access_invalid','and only then');
select throws_ok($$select recording_access_set(pg_temp.i('senior'),'some','{}')$$,'22023','recording_access_invalid','no other word'); select throws_ok($$select recording_access_set(pg_temp.i('senior'),'stores',array[(select branch_id from user_profiles where id=pg_temp.i('foreign'))])$$,'42501','recording_access_store_denied','no store of another company');
select throws_ok($$select recording_access_set(pg_temp.i('senior'),'stores',array[pg_temp.i('b2')])$$,'22023','recording_access_own_store','who records keeps the own store');
select is(recording_access_get(pg_temp.i('rep'))->>'choice','own','a salesperson: own'); select is(recording_access_get(pg_temp.i('senior'))->>'choice','none','without the section: nothing'); select is(recording_access_get(pg_temp.i('manager'))->>'choice','stores','a manager: stores');
select is(recording_access_get(pg_temp.i('boss'))->>'choice','all','an admin of everything: everything'); select is(recording_access_get(pg_temp.i('director'))->'branch_ids','[]'::jsonb||(select jsonb_agg(id order by array_position(array(select jsonb_array_elements_text(recording_access_get(pg_temp.i('director'))->'branch_ids'))::uuid[],id)) from f where name in ('b','b2','b3')),'a Director: the stores by name');

-- A senior salesperson of the store.
select is(pg_temp.told('b'),'director,keeper,manager','told by role'); select is(pg_temp.sets('senior','stores','{b}')->>'choice','stores','a senior salesperson gets the store');
select is(pg_temp.sees('senior'),'s','sees its chats at once, and no other store'); select is(pg_temp.reads('senior'),'Main','reports of that store only'); select is(pg_temp.told('b'),'director,keeper,manager,senior','is told'); select is(pg_temp.told('b2'),'director,farmanager','not about the other');
select is(jsonb_array_length(recording_live_now()->'chats'),1,'live'); select is(recording_me(),'{"reviewer":true,"live":true,"asked":false,"told":true,"muted_until":null}'::jsonb,'the page offers it');
select throws_ok('select recording_ai_costs()','42501','recording_costs_denied','no costs'); select is(has_permission('users.manage'),false,'nothing else is opened'); select is(has_permission('recording.delete'),false,'not even deleting');
select is((select count(*)::int from org_scope_grants where user_profile_id=pg_temp.i('senior')),0,'and no store outside Store Intelligence');
select is((select count(*)::int from audit_logs where record_id=pg_temp.i('senior') and action in ('recording_access_saved','user_access_saved')),2,'both are in the log');
select is(pg_temp.sets('crmhead','stores','{b2,b3}')->>'choice','stores','a CRM head gets two stores'); select is(pg_temp.sees('crmhead'),'s2,s3','both, not the own one'); select is(pg_temp.reads('crmhead'),'Second,Third','also in reports');
select is(pg_temp.sets('crmhead','all')->>'choice','all','then everything'); select is(pg_temp.sees('crmhead'),'s,s2,s3','all stores'); select lives_ok('select recording_ai_costs()','and the costs'); select is(pg_temp.told('b2'),'crmhead,director,farmanager','and every alert');
select is(pg_temp.sets('crmhead','own')->>'choice','own','back to own chats'); select is(pg_temp.sees('crmhead'),null,'at once'); select throws_ok('select recording_live_now()','42501','recording_live_denied','also live'); select throws_ok('select recording_workspace_settings()','42501','recording_rubric_denied','also settings'); select is(pg_temp.told('b2'),'director,farmanager','no alerts');
select is(pg_temp.sets('crmhead','none')->>'choice','none','nothing'); select pg_temp.act('crmhead'); select throws_ok('select recording_today()',null,null,'the section is closed');
-- Taking it away from people who have it by role, and giving it back.
select is(pg_temp.sets('manager','own')->>'choice','own','a manager can be set to own chats'); select is(pg_temp.sees('manager'),null,'then sees no colleague'); select is(pg_temp.told('b'),'director,keeper,senior','and is not told');
select is(pg_temp.sets('manager',null)->>'choice','stores','the role decides again'); select is(pg_temp.sees('manager'),'s','as before'); select is((select count(*)::int from user_permission_overrides where user_profile_id=pg_temp.i('manager')),0,'with no exception left');
select is(pg_temp.sets('director','stores','{b}')->>'choice','stores','a Director can be given fewer stores here'); select is(pg_temp.sees('director'),'s','then sees only that'); select is(pg_temp.reads('director'),'Main','also in reports'); select is(pg_temp.told('b2'),'farmanager','and hears only of that');
select pg_temp.sets('director',null);
-- A permission taken away later in Permission management wins.
update user_permission_overrides set effect='deny' where user_profile_id=pg_temp.i('senior') and permission_key='recording.review'; select is(pg_temp.sees('senior'),null,'review denied later: nothing'); select pg_temp.act('owner'); select is(recording_access_get(pg_temp.i('senior'))->>'choice','own','and Users says so');
update user_permission_overrides set effect='grant' where user_profile_id=pg_temp.i('senior') and permission_key='recording.review';
update user_profiles set account_status='inactive' where id=pg_temp.i('senior'); select is(pg_temp.sees('senior'),null,'an inactive person sees nothing'); select is(pg_temp.told('b'),'director,keeper,manager','and hears nothing'); update user_profiles set account_status='active' where id=pg_temp.i('senior');

-- Own alerts.
select pg_temp.act('boss'); select is(recording_me()->>'told','false','an admin of everything is not told by rule'); select is(recording_live_mine(true,null)->>'told','true','but may ask'); select is(pg_temp.told('b3'),'boss','for every store');
select is((recording_live_mine(true,now()+interval '1 hour')->>'muted_until') is not null,true,'silent for an hour'); select is(pg_temp.told('b3'),null,'is not told'); select throws_ok($$select recording_live_mine(true,now()+interval '30 days')$$,'22023','recorder_invalid_config','not for a month');
update recording_access set muted_until=now()-interval '1 minute' where user_profile_id=pg_temp.i('boss'); select is(pg_temp.told('b3'),'boss','and again afterwards'); select is(recording_live_mine(false,null)->>'told','false','off');
select pg_temp.act('rep'); select throws_ok($$select recording_live_mine(true,null)$$,'42501','recording_live_denied','a salesperson cannot ask for alerts');
-- The older Settings page names people.
select pg_temp.act('owner'); select lives_ok($$select recording_live_configure(true,true,recording_live_kinds(),true,array[pg_temp.i('boss')],false)$$,'an older web version still saves'); select is(pg_temp.told('b3'),'boss','and its people are told');

-- Past alerts.
insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,created_at,answer,answered_by,answered_at) select pg_temp.i('tenant'),pg_temp.i('s'),'price',1,'q','a',now()-make_interval(hours=>n),case when n<6 then 'taken' end,case when n<6 then pg_temp.i('manager') end,case when n<6 then now()-make_interval(hours=>n)+interval '40 seconds' end from generate_series(1,6) n;
insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,created_at) values(pg_temp.i('tenant'),pg_temp.i('s'),'price',1,'q','a',now()-interval '9 days'),(pg_temp.i('tenant'),pg_temp.i('s2'),'leaving',1,'q','a',now());
insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,withdrawn_at) values(pg_temp.i('tenant'),pg_temp.i('s'),'price',1,'q','a',now());
select pg_temp.act('manager'); select is(recording_live_history()-'rows','{"days":7,"total":6,"answered":5,"not_useful":0,"middle_seconds":40}'::jsonb,'one week of the own store, without what was taken back'); select is((recording_live_history(null,0,2)#>>'{rows,0,answered_by}')||jsonb_array_length(recording_live_history(null,0,2)->'rows'),'MANAGER2','who went, in pages');
select throws_ok($$select recording_live_history(pg_temp.i('b2'))$$,'42501','recording_branch_denied','not another store'); select pg_temp.act('director'); select is((recording_live_history()->>'total')::int,7,'a Director: both'); select is(recording_live_history(pg_temp.i('b2'))->'middle_seconds','null'::jsonb,'too few is no figure');
select pg_temp.act('rep'); select throws_ok('select recording_live_history()','42501','recording_live_denied','a salesperson: none');
select set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true); select throws_ok('select recording_me()','42501',null,'not signed in');
select * from finish();
rollback;
