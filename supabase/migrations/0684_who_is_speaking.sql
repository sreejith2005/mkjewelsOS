-- Store Intelligence: who is speaking, and a recorder that can explain itself (owner request 2027-01-02, phase 1).
-- 1. A person number beside `speaker`: customers 1, 2, 3 in the order they first speak; for the shop 1 is the salesperson, 2 a
--    colleague. Empty when it is not certain. What employee / customer / unknown mean does not change.
-- 2. A name a customer said, as a suggestion that a person confirms, and who decides. Each keeps the line it comes from and is
--    erased with the chat.
-- 3. The last 50 events of a phone's recorder (a code and a time), shown in Device tracking.
-- Safe before or after the recorder server, the web app and the Android app are updated.

alter table recording_live_lines add column person smallint check(person between 1 and 9);
alter table recording_transcript_segments add column person smallint check(person between 1 and 9);
comment on column recording_live_lines.person is 'Which customer (1, 2, ...), or for the shop 1 the salesperson and 2 a colleague. Empty: not certain.';
comment on column recording_transcript_segments.person is 'As recording_live_lines.person.';

alter table recording_live_runs add column decides text check(decides in ('person','absent','shared')),add column decides_voice text check(length(decides_voice)<=20),add column decides_n integer,
 add constraint recording_live_runs_decides check((decides is null)=(decides_n is null) and (decides='person')=(decides_voice is not null));
comment on column recording_live_runs.decides is 'Who settles the purchase, as shown by line decides_n: the customer with decides_voice, somebody who is not there, or several together.';

create table recording_people (
 session_id uuid not null references recording_live_runs(session_id) on delete cascade,voice text not null check(length(voice) between 1 and 20),name text not null check(length(name) between 2 and 60),
 n integer not null,confirmed_by uuid references user_profiles(id),confirmed_at timestamptz,refused boolean not null default false,primary key(session_id,voice)
);
comment on table recording_people is 'A customer''s name as it was said in line n. A suggestion until confirmed_by is set; refused = a person said it is wrong, so it is not suggested again.';
alter table recording_people enable row level security;
revoke all on recording_people from public,anon,authenticated;

alter table recorder_devices add column events jsonb not null default '[]'::jsonb check(jsonb_typeof(events)='array'),add column events_at timestamptz;
comment on column recorder_devices.events is 'What the recorder on this phone did last: [{"at": ms, "code": "microphone_on"}], at most 50. No audio, words or names.';

create function pg_temp.patch_0684(p_function text,p_changes text[][]) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function::regprocedure),E'\r',''); i integer; begin
 for i in 1..array_length(p_changes,1) loop
  p_changes[i][1]:=replace(p_changes[i][1],E'\r',''); p_changes[i][2]:=replace(p_changes[i][2],E'\r','');
  if (length(d)-length(replace(d,p_changes[i][1],'')))<>length(p_changes[i][1]) then raise exception '0684: expected one match in % for %',p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Lines with a person
-- ---------------------------------------------------------------------------------------------
-- Names and the decision as the server knows them now. A confirmed or refused name stays as the person left it. Odd values are left out.
create function recording_keep_people(p_session uuid,p_people jsonb) returns void language plpgsql security definer set search_path=public as $$
declare x jsonb; v_who text:=p_people#>>'{decides,who}'; v_n integer; begin
 if jsonb_typeof(p_people) is distinct from 'object' then return; end if;
 delete from recording_people p where p.session_id=p_session and p.confirmed_by is null and not p.refused;
 for x in select value from jsonb_array_elements(case when jsonb_typeof(p_people->'names')='array' then p_people->'names' else '[]'::jsonb end) limit 20 loop
  insert into recording_people(session_id,voice,name,n) select p_session,x->>'voice',x->>'name',l.n from recording_live_lines l
   where l.session_id=p_session and l.n::text=x->>'n' and length(x->>'voice') between 1 and 20 and length(x->>'name') between 2 and 60 and x->>'name' !~ '[0-9<>]'
   on conflict(session_id,voice) do update set name=excluded.name,n=excluded.n,refused=false where recording_people.confirmed_by is null and recording_people.name<>excluded.name;
 end loop;
 select l.n into v_n from recording_live_lines l where l.session_id=p_session and l.n::text=p_people#>>'{decides,n}';
 if v_n is null or v_who is null or length(v_who)>20 then
  update recording_live_runs set decides=null,decides_voice=null,decides_n=null where session_id=p_session and decides is not null;
 else
  update recording_live_runs set decides=case when v_who in ('absent','shared') then v_who else 'person' end,decides_voice=case when v_who in ('absent','shared') then null else v_who end,decides_n=v_n where session_id=p_session;
 end if;
end $$;
select pg_temp.patch_0684('public.recording_live_ingest(text,jsonb)',array[
 ['speaker,language,raw_text,display_text,translation_en)
  select s.id','speaker,language,raw_text,display_text,translation_en,person)
  select s.id'],
 ['x.language,x.raw_text,x.display_text,x.translation_en
','x.language,x.raw_text,x.display_text,x.translation_en,case when x.person between 1 and 9 and x.speaker in (''employee'',''customer'') then x.person end
'],
 ['display_text text,translation_en text) order by x.n','display_text text,translation_en text,person integer) order by x.n'],
 ['translation_en=excluded.translation_en,rev=','translation_en=excluded.translation_en,person=excluded.person,rev='],
 ['  perform recording_keep_usage(s.tenant_id,s.id,p_payload->''usage'');
  update recording_live_runs set updated_at','  perform recording_keep_usage(s.tenant_id,s.id,p_payload->''usage'');
  perform recording_keep_people(s.id,p_payload->''people'');
  update recording_live_runs set updated_at']]);

select pg_temp.patch_0684('public.recording_analysis_ingest(text,jsonb)',array[
 ['''stt_confidence'',''voice''))','''stt_confidence'',''voice'',''person''))'],
 ['translation_en,stt_confidence,voice)
    select rev.id','translation_en,stt_confidence,voice,person)
    select rev.id'],
 ['(g->>''stt_confidence'')::numeric,g->>''voice''
','(g->>''stt_confidence'')::numeric,g->>''voice'',(g->>''person'')::smallint
'],
 ['''voices'',true)','''voices'',true,''people'',true)']]);
select pg_temp.patch_0684('public.recording_correct_transcript(uuid,uuid,jsonb,text)',array[
 ['translation_en,stt_confidence,voice)','translation_en,stt_confidence,voice,person)'],
 ['g.stt_confidence,g.voice
','g.stt_confidence,g.voice,case when coalesce(ch->>''speaker'',g.speaker)=g.speaker then g.person end
']]);
-- Whole voices are named by hand: a voice that keeps its side keeps its number, a new customer takes the next free one. {"2": 1}
create function recording_new_numbers(p_revision uuid,p_voices jsonb) returns jsonb language sql stable security definer set search_path=public as $$
 with v as (select g.voice,min(g.start_ms) at,count(*) lines,sum(g.end_ms-g.start_ms) ms,coalesce(p_voices->>g.voice,min(g.speaker)) side,bool_and(coalesce(p_voices->>g.voice,g.speaker)=g.speaker) stays,max(g.person) person
   from recording_transcript_segments g where g.revision_id=p_revision and g.voice is not null group by g.voice),
  free as (select n,row_number() over(order by n) k from generate_series(1,9) n where not exists(select 1 from v where stays and side='customer' and person=n)),
  fresh as (select voice,row_number() over(order by at) k from v where not stays and side='customer' and lines>=2 and ms>=4000)
 select coalesce(jsonb_object_agg(voice,n),'{}'::jsonb) from (select fresh.voice,free.n from fresh join free using(k)
  union all select voice,case when row_number() over(order by at)=1 and not exists(select 1 from v o where o.stays and o.side='employee' and o.person=1) then 1 else 2 end from v where not stays and side='employee') x
$$;
select pg_temp.patch_0684('public.recording_name_voices(uuid,uuid,jsonb)',array[
 ['again boolean; begin','again boolean; numbers jsonb; begin'],
 [' insert into recording_transcript_revisions(',' numbers:=recording_new_numbers(base.id,p_voices);
 insert into recording_transcript_revisions('],
 ['translation_en,stt_confidence,voice)','translation_en,stt_confidence,voice,person)'],
 ['g.stt_confidence,g.voice
','g.stt_confidence,g.voice,case when coalesce(p_voices->>g.voice,g.speaker)=g.speaker then g.person when p_voices->>g.voice<>''unknown'' then (numbers->>g.voice)::smallint end
']]);

-- ---------------------------------------------------------------------------------------------
-- 2. Names and who decides
-- ---------------------------------------------------------------------------------------------
-- The live page and the finished chat show the same people. Where the finished text was corrected, its numbers count.
create function recording_voice_person(p_session uuid,p_voice text) returns smallint language sql stable security definer set search_path=public as $$
 with last as (select id from recording_transcript_revisions where session_id=p_session order by revision desc limit 1)
 select case when exists(select 1 from last) then (select g.person from last join recording_transcript_segments g on g.revision_id=last.id
    join recording_live_lines l on l.session_id=p_session and l.start_ms=g.start_ms where l.voice=p_voice and g.speaker='customer' and g.person is not null group by g.person order by count(*) desc,g.person limit 1)
  else (select l.person from recording_live_lines l where l.session_id=p_session and l.voice=p_voice and l.speaker='customer' and l.person is not null group by l.person order by count(*) desc,l.person limit 1) end
$$;
create function recording_line_quote(p_session uuid,p_n integer) returns text language sql stable security definer set search_path=public as $$
 select left(recording_redact(coalesce(l.translation_en,l.raw_text)),300) from recording_live_lines l where l.session_id=p_session and l.n=p_n
$$;
create function recording_people_json(p_session uuid) returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object(
  'people',coalesce((select jsonb_agg(jsonb_build_object('person',x.person,'name',x.name,'confirmed',x.confirmed_by is not null,'quote',recording_line_quote(p_session,x.n)) order by x.person)
    from (select distinct on (q.person) q.* from (select p.*,recording_voice_person(p_session,p.voice) person from recording_people p where p.session_id=p_session and not p.refused) q
     where q.person is not null order by q.person,q.confirmed_by is null,q.n desc) x),'[]'::jsonb),
  'decides',(select jsonb_build_object('who',r.decides,'person',d.person,'quote',recording_line_quote(p_session,r.decides_n)) from recording_live_runs r
    cross join lateral (select case when r.decides='person' then recording_voice_person(p_session,r.decides_voice) end person) d
    where r.session_id=p_session and r.decides is not null and (r.decides<>'person' or d.person is not null)))
$$;
-- For whoever may read the chat: a reviewer, or the recorded person.
create function recording_chat_people(p_session_id uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare s recorder_sessions; begin
 perform recorder_actor();
 select * into s from recorder_sessions where id=p_session_id and deleted_at is null and expires_at>now();
 if s.id is null or not recorder_can_read(s.employee_id,s.tenant_id,s.branch_id) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 if not feature_enabled('sales_recording.people') then return '{"people":[],"decides":null}'::jsonb; end if;
 return recording_people_json(s.id);
end $$;
create function recording_confirm_person(p_session_id uuid,p_person integer,p_name text,p_ok boolean) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); s recorder_sessions; v_voice text; begin
 perform assert_feature_enabled('sales_recording.people');
 select * into s from recorder_sessions where id=p_session_id and deleted_at is null and expires_at>now();
 if s.id is null or not (recording_is_reviewer(s) or (s.employee_id=a.id and recorder_can_read(s.employee_id,s.tenant_id,s.branch_id))) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 -- The name that was on the screen: another one may have been heard since.
 select p.voice into v_voice from recording_people p where p.session_id=s.id and not p.refused and p.name=p_name and recording_voice_person(s.id,p.voice)=p_person limit 1;
 if v_voice is null or p_ok is null then raise exception 'recording_person_changed' using errcode='PT409'; end if;
 update recording_people set confirmed_by=case when p_ok then a.id end,confirmed_at=case when p_ok then now() end,refused=not p_ok where session_id=s.id and voice=v_voice;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(s.tenant_id,a.id,'recording_person_confirmed','sales_recording',s.id,jsonb_build_object('person',p_person,'ok',p_ok)); -- Without the name: audit rows outlive the chat.
end $$;
select pg_temp.patch_0684('public.recording_live_chat(uuid,bigint)',array[
 ['''speaker'',l.speaker,','''speaker'',l.speaker,''person'',l.person,'],
 [' return jsonb_build_object(''chat''',' return (case when feature_enabled(''sales_recording.people'') then recording_people_json(s.id) else ''{}''::jsonb end)||jsonb_build_object(''chat''']]);

-- ---------------------------------------------------------------------------------------------
-- 3. What the recorder on a phone did
-- ---------------------------------------------------------------------------------------------
create function recorder_report_events(p_device_id uuid,p_events jsonb) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); begin
 if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>50 or exists(select 1 from jsonb_array_elements(p_events) e where jsonb_typeof(e)<>'object' or jsonb_typeof(e->'at') is distinct from 'number'
   or jsonb_typeof(e->'code') is distinct from 'string' or e->>'code' !~ '^[a-z_]{1,40}$' or (e->>'at')::numeric not between 0 and 1e14 or (select count(*) from jsonb_object_keys(e))<>2) then
  raise exception 'recorder_invalid_device' using errcode='22023'; end if;
 update recorder_devices set events=p_events,events_at=now() where id=p_device_id and employee_id=a.id and tenant_id=a.tenant_id;
end $$;
create function recording_device_events(p_device_id uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); d recorder_devices; begin
 perform assert_feature_enabled('sales_recording.devices');
 select * into d from recorder_devices where id=p_device_id;
 if d.id is null or not recording_is_branch_reviewer(a) or not recorder_can_read(null,d.tenant_id,d.branch_id) then raise exception 'recording_review_denied' using errcode='42501'; end if;
 return jsonb_build_object('events',d.events,'reported_at',d.events_at);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Developer Mode and grants
-- ---------------------------------------------------------------------------------------------
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
  values
    ('home.check_in', 'home'),
    ('home.team_check_in', 'home'),
    ('home.your_work', 'home'),
    ('home.follow_ups', 'home'),
    ('home.shifted_clients', 'home'),
    ('crm.v1', 'crm'),
    ('crm.v1.walkin', 'crm.v1'),
    ('crm.v1.dashboard', 'crm.v1'),
    ('crm.v1.follow_ups', 'crm.v1'),
    ('crm.v1.purchase_shifted', 'crm.v1'),
    ('crm.v1.not_bought', 'crm.v1'),
    ('crm.v1.referrals', 'crm.v1'),
    ('crm.v1.clients', 'crm.v1'),
    ('crm.v1.gifts', 'crm.v1'),
    ('crm.v2', 'crm'),
    ('crm.v2.walkin', 'crm.v2'),
    ('crm.v2.dashboard', 'crm.v2'),
    ('crm.v2.follow_ups', 'crm.v2'),
    ('crm.v2.purchase_shifted', 'crm.v2'),
    ('crm.v2.not_bought', 'crm.v2'),
    ('crm.v2.referrals', 'crm.v2'),
    ('crm.v2.clients', 'crm.v2'),
    ('crm.v2.gifts', 'crm.v2'),
    ('checklist_tasks.mine', 'checklist_tasks'),
    ('checklist_tasks.delegated', 'checklist_tasks'),
    ('checklist_tasks.inLoop', 'checklist_tasks'),
    ('checklist_tasks.fms', 'checklist_tasks'),
    ('checklist_tasks.fms.handed_over', 'checklist_tasks.fms'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.assigned', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('notifications.inbox', 'notifications'),
    ('notifications.reminders', 'notifications'),
    ('notifications.templates', 'notifications'),
    ('notifications.rules', 'notifications'),
    ('notifications.logs', 'notifications'),
    ('reports.overview', 'reports'),
    ('reports.em', 'reports'),
    ('reports.insights', 'reports'),
    ('reports.supervision', 'reports'),
    ('reports.tasks', 'reports'),
    ('reports.attendance', 'reports'),
    ('reports.crm', 'reports'),
    ('reports.calls', 'reports'),
    ('reports.fms', 'reports'),
    ('reports.forms', 'reports'),
    ('reports.query_studio', 'reports'),
    ('attendance.today', 'attendance'),
    ('attendance.days', 'attendance'),
    ('attendance.requests', 'attendance'),
    ('attendance.leave', 'attendance'),
    ('attendance.team', 'attendance'),
    ('attendance.team.status', 'attendance.team'),
    ('attendance.salary', 'attendance'),
    ('attendance.salary.calculation', 'attendance.salary'),
    ('attendance.setup', 'attendance'),
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.diagnostics', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.live', 'sales_recording'),
    ('sales_recording.people', 'sales_recording'),
    ('sales_recording.actions', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
    ('users.forms', 'users'),
    ('settings.calendar', 'settings'),
    ('settings.interface', 'settings'),
    ('settings.organization', 'settings'),
    ('settings.branch', 'settings'),
    ('settings.task-penalties', 'settings'),
    ('settings.daily-checklists', 'settings'),
    ('settings.customer-security', 'settings'),
    ('settings.crm-v2', 'settings'),
    ('settings.data-maintenance', 'settings'),
    ('settings.diagnostics', 'settings')
$$;

do $$ declare f text; begin foreach f in array array['recording_keep_people(uuid,jsonb)','recording_new_numbers(uuid,jsonb)','recording_voice_person(uuid,text)','recording_line_quote(uuid,integer)','recording_people_json(uuid)','recording_chat_people(uuid)',
 'recording_confirm_person(uuid,integer,text,boolean)','recorder_report_events(uuid,jsonb)','recording_device_events(uuid)'] loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f); end loop; end $$;
grant execute on function recording_chat_people(uuid),recording_confirm_person(uuid,integer,text,boolean),recorder_report_events(uuid,jsonb),recording_device_events(uuid) to authenticated;
notify pgrst,'reload schema';
