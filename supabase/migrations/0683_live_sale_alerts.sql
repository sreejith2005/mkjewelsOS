-- Store Intelligence: a chat can be followed while it happens, and managers are told when a sale is about to be lost
-- (owner request 2027-01-01).
-- 1. The recorder server's `live` part writes every line a few seconds after it was said (recording_live_lines), and an alert
--    when something needs a manager now (recording_live_alerts). Both go through recorder-ingest to recording_live_ingest.
-- 2. An alert is an ordinary JewelOS notification of its own kind. Phones and browsers get it at once and at any hour: it is
--    only useful while the customer is still there, so after 15 minutes it is not sent to a phone any more.
-- 3. The live text can be used as the finished transcript, so the same chat is not listened to (and paid for) twice.
-- Everything is off until a Super Admin switches it on in Store Intelligence > Settings. Safe before or after the server,
-- recorder-ingest, the web app and the Android app are updated.

-- ---------------------------------------------------------------------------------------------
-- 1. Settings and tables
-- ---------------------------------------------------------------------------------------------
create function recording_live_kinds() returns text[] language sql immutable parallel safe set search_path=pg_catalog as $$
 select array['leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer']
$$;
create function recording_live_title(p_kind text) returns text language sql immutable parallel safe set search_path=pg_catalog as $$
 select case p_kind when 'leaving' then 'Customer may leave without buying' when 'price' then 'Price worry not answered' when 'asks_manager' then 'Customer wants the manager'
  when 'rude' then 'Customer is not treated well' when 'wrong_info' then 'Wrong or risky promise' when 'missed_upsell' then 'Chance to sell more is being missed'
  when 'competitor' then 'Customer compares with another shop' when 'big_buyer' then 'High-value customer' end
$$;

alter table recorder_config
 add column live_enabled boolean not null default false,
 add column live_alerts boolean not null default true,
 add column live_alert_kinds text[] not null default array['leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer'],
 add column live_to_store boolean not null default true,
 add column live_to_people uuid[] not null default '{}' check(cardinality(live_to_people)<=30),
 add column live_final boolean not null default false;
comment on column recorder_config.live_to_store is 'Live alerts go to the store''s manager and to the Directors of that store; live_to_people names others besides.';
comment on column recorder_config.live_final is 'The live text becomes the finished transcript when it is complete, instead of listening to the audio again.';

create table recording_live_runs (
 session_id uuid primary key references recorder_sessions(id) on delete cascade,tenant_id uuid not null references tenants(id) on delete cascade,
 provider text not null check(length(provider)<=80),model text not null check(length(model)<=120),state text not null default 'running' check(state in ('running','ended')),
 complete boolean not null default false,last_sequence integer,error_reason text check(error_reason ~ '^[a-z_]{1,64}$'),watched_at timestamptz,started_at timestamptz not null default now(),updated_at timestamptz not null default now(),ended_at timestamptz
);
comment on table recording_live_runs is 'One listened-to chat. complete = every second of it was heard, so the live text can stand in for the finished transcript.
watched_at = when a screen last asked for it: a chat somebody follows is put into English sooner.';
create index recording_live_runs_running on recording_live_runs(tenant_id) where state='running';

create sequence recording_live_rev;
create table recording_live_lines (
 session_id uuid not null references recording_live_runs(session_id) on delete cascade,n integer not null check(n between 1 and 20000),
 start_ms integer not null check(start_ms>=0),end_ms integer not null check(end_ms>=start_ms),voice text check(length(voice)<=20),
 speaker text not null default 'unknown' check(speaker in ('employee','customer','unknown')),language text check(language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
 raw_text text not null check(octet_length(raw_text) between 1 and 16000),display_text text check(octet_length(display_text)<=16000),translation_en text check(octet_length(translation_en)<=16000),
 rev bigint not null default nextval('recording_live_rev'),primary key(session_id,n)
);
comment on column recording_live_lines.rev is 'Grows with every change of a line (English and names come a little after the words), so a screen asks only for what is new.';
create index recording_live_lines_rev on recording_live_lines(session_id,rev);
alter sequence recording_live_rev owned by recording_live_lines.rev;

create table recording_live_alerts (
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references tenants(id) on delete cascade,session_id uuid not null references recorder_sessions(id) on delete cascade,
 kind text not null check(kind in ('leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer')),at_ms integer not null check(at_ms>=0),
 quote text not null check(length(quote)<=600),advice text not null check(length(advice)<=300),told uuid[] not null default '{}',event_id uuid,
 answer text check(answer in ('taken','not_useful')),answered_by uuid references user_profiles(id),answered_at timestamptz,created_at timestamptz not null default now()
);
create index recording_live_alerts_session on recording_live_alerts(session_id,created_at desc);

do $$ declare t text; begin foreach t in array array['recording_live_runs','recording_live_lines','recording_live_alerts'] loop
 execute format('alter table %I enable row level security',t); execute format('revoke all on %I from public,anon,authenticated',t);
end loop; end $$;
revoke all on sequence recording_live_rev from public,anon,authenticated;

-- What the live part costs is counted like the rest: 'live' is listening, 'watch' is English, names and alerts.
alter table recording_ai_usage drop constraint recording_ai_usage_stage_check;
alter table recording_ai_usage add constraint recording_ai_usage_stage_check check(stage in ('live','watch','speech','read','review'));

create function pg_temp.patch_0683(p_function text,p_changes text[][]) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function::regprocedure),E'\r',''); i integer; begin
 for i in 1..array_length(p_changes,1) loop
  -- A Windows checkout may have given this file other line ends.
  p_changes[i][1]:=replace(p_changes[i][1],E'\r',''); p_changes[i][2]:=replace(p_changes[i][2],E'\r','');
  if (length(d)-length(replace(d,p_changes[i][1],'')))<>length(p_changes[i][1]) then raise exception '0683: expected one match in % for %',p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;
select pg_temp.patch_0683('public.recording_keep_usage(uuid,uuid,jsonb)',array[['u->>''stage'' in (''speech''','u->>''stage'' in (''live'',''watch'',''speech''']]);
select pg_temp.patch_0683('public.recording_ai_costs(uuid)',array[
 ['array_position(array[''speech''','array_position(array[''live'',''watch'',''speech'''],
 ['coalesce(sum(seconds),0)','coalesce(sum(seconds) filter (where stage in (''live'',''speech'')),0)']]);

-- ---------------------------------------------------------------------------------------------
-- 2. Who may follow a chat, and who is told
-- ---------------------------------------------------------------------------------------------
-- A Director oversees the stores they were given (docs/architecture/franchise-scope.md), not only the one they work in.
create function recording_sees_branch(a user_profiles,p_branch uuid) returns boolean language sql stable security definer set search_path=public as $$
 select a.branch_id=p_branch or org_has_company_scope(a.id) or p_branch=any(org_scope_branch_ids(a.id,false))
$$;
select pg_temp.patch_0683('public.recorder_can_read(uuid,uuid,uuid)',array[['(a.branch_id=p_branch or public.org_has_company_scope(a.id))','recording_sees_branch(a,p_branch)']]);
select pg_temp.patch_0683('public.recording_is_reviewer(recorder_sessions)',array[['(a.branch_id=s.branch_id or public.org_has_company_scope(a.id))','recording_sees_branch(a,s.branch_id)']]);

create function recording_live_people(p_tenant uuid,p_branch uuid,p_employee uuid) returns uuid[] language sql stable security definer set search_path=public as $$
 select coalesce(array_agg(u.id),'{}') from recorder_config c join user_profiles u on u.tenant_id=c.tenant_id
 where c.tenant_id=p_tenant and u.id is distinct from p_employee and u.user_role in ('super_admin','admin','manager') and u.is_login_enabled and org_profile_is_active(u.id)
  and (u.id=any(c.live_to_people) or (c.live_to_store and (
    (u.user_role='manager' and u.branch_id=p_branch)
    or exists(select 1 from branches b where b.id=p_branch and b.tenant_id=p_tenant and (b.manager_id=u.id or exists(select 1 from org_scope_grants g where g.user_profile_id=u.id and g.tenant_id=p_tenant
       and g.revoked_at is null and g.authority in ('director','store_manager') and (g.branch_id=b.id or (g.scope_level='franchise' and g.franchise_group_id=b.franchise_group_id))))))))
  and permission_effective_for(u.id,'recording.coach') and permission_effective_for(u.id,'recording.review') and recording_sees_branch(u,p_branch)
$$;

create function recording_live_actor() returns user_profiles language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); begin
 perform assert_feature_enabled('sales_recording.live');
 if not recording_is_branch_reviewer(a) or not has_permission('recording.coach') then raise exception 'recording_live_denied' using errcode='42501'; end if;
 return a;
end $$;
create function recording_live_session(p_session_id uuid) returns recorder_sessions language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recording_live_actor(); s recorder_sessions; begin
 select * into s from recorder_sessions where id=p_session_id and deleted_at is null and expires_at>now();
 if s.id is null or not recording_is_reviewer(s) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 return s;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Telling people: an inbox row each, then browsers at once. The Android app asks every 10 seconds while a chat it
--    would be told about is going on (pull_push_notifications_v2).
-- ---------------------------------------------------------------------------------------------
do $$ declare v_def text; begin
 select pg_get_constraintdef(oid) into v_def from pg_constraint where conname='notification_events_event_type_check' and conrelid='public.notification_events'::regclass;
 if v_def is null or position('''marketing_alert''::text' in v_def)=0 then raise exception '0683: notification event types have changed'; end if;
 alter table notification_events drop constraint notification_events_event_type_check;
 execute 'alter table notification_events add constraint notification_events_event_type_check '||replace(v_def,'''marketing_alert''::text','''marketing_alert''::text, ''live_sale_alert''::text');
end $$;
alter table push_devices add column live_until timestamptz;
alter table web_push_subscriptions add column live_until timestamptz;
comment on column push_devices.live_until is 'The last live sale alert this phone was given. Kept apart from delivered_until: a live alert at night must not skip what waits for the morning.';

create function notification_sender_kick(p_people uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare v_url text; v_secret text; begin
 select function_url into v_url from notification_sender_config; v_secret:=notification_sender_secret('notification_sender_cron_secret');
 if v_url is null or v_secret is null or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
  or not exists(select 1 from web_push_subscriptions where user_profile_id=any(p_people) and revoked_at is null) then return; end if;
 execute 'select net.http_post(url:=$1,headers:=$2,body:=''{}''::jsonb,timeout_milliseconds:=55000)' using v_url,jsonb_build_object('Content-Type','application/json','x-cron-secret',v_secret);
exception when others then null; -- The minute job sends it then.
end $$;

create function recording_live_notify(p_tenant uuid,p_people uuid[],p_title text,p_message text,p_link text,p_record uuid,p_key text) returns uuid language plpgsql security definer set search_path=public as $$
declare v_event uuid; begin
 if cardinality(p_people)=0 then return null; end if;
 insert into notification_events(tenant_id,event_type,source_module,source_record_id,payload,idempotency_key,occurred_at,status,processed_at)
 values(p_tenant,'live_sale_alert','system',p_record,jsonb_build_object('title',p_title,'_assigned_user_ids',to_jsonb(p_people),'_link_url',p_link,'_direct_inbox',true),'live_sale_alert:'||p_key,now(),'processed',now())
 on conflict(tenant_id,idempotency_key) do nothing returning id into v_event;
 if v_event is null then return null; end if;
 insert into notifications(tenant_id,user_profile_id,event_type,title,message,link_url,channel,delivered_status,priority,source_module,source_record_id,delivered_at,event_id)
 select p_tenant,x,'live_sale_alert',left(p_title,200),left(p_message,4000),p_link,'in_app','delivered','high'::task_priority,'system',p_record,now(),v_event from unnest(p_people) x
 on conflict(event_id,user_profile_id) where event_id is not null do nothing;
 perform notification_sender_kick(p_people);
 return v_event;
end $$;

-- Live alerts that a phone or browser has not had yet. Never held back by the alert hours, never older than 15 minutes.
create function notification_live_items(p_tenant uuid,p_user uuid,p_since timestamptz,p_now timestamptz) returns jsonb language sql stable set search_path=public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'message',left(n.message,400),'link',n.link_url,'created_at',n.created_at,'urgent',true) order by n.created_at,n.id),'[]'::jsonb)
 from notifications n where n.user_profile_id=p_user and n.tenant_id=p_tenant and n.event_type='live_sale_alert' and not n.is_read
  and n.created_at>greatest(p_since,p_now-interval '15 minutes') and n.created_at<=p_now
$$;
select pg_temp.patch_0683('public.notification_push_candidates(uuid,uuid,timestamptz,uuid,timestamptz,boolean)',array[
 ['    and n.created_at >= p_cursor
','    and n.event_type <> ''live_sale_alert'' -- notification_live_items sends these.
    and n.created_at >= p_cursor
']]);
select pg_temp.patch_0683('public.pull_push_notifications_at(uuid,text,timestamptz)',array[
 ['  batch record;
','  batch record;
  live jsonb;
'],
 ['  if d.last_pulled_at > p_now - interval ''20 seconds'' then return ''[]''::jsonb; end if;
  if not (select can_send from notification_alert_window(d.tenant_id, p_now)) then return ''[]''::jsonb; end if;
','  live := notification_live_items(d.tenant_id, d.user_profile_id, coalesce(d.live_until, d.created_at), p_now);
  if live <> ''[]''::jsonb then update push_devices set live_until = p_now where id = d.id; end if;
  if d.last_pulled_at > p_now - interval ''20 seconds'' then return live; end if;
  if not (select can_send from notification_alert_window(d.tenant_id, p_now)) then return live; end if;
'],
 ['return batch.items;','return live || batch.items;']]);
select pg_temp.patch_0683('public.web_push_claim_at(integer,timestamptz)',array[
 ['  batch record;
','  batch record;
  live jsonb;
'],
 ['      and exists (select 1 from notification_push_candidates(w.tenant_id, w.user_profile_id,
        w.delivered_until, w.delivered_notification_id, p_now, true))
','      and (exists (select 1 from notification_push_candidates(w.tenant_id, w.user_profile_id,
        w.delivered_until, w.delivered_notification_id, p_now, true))
        or notification_live_items(w.tenant_id, w.user_profile_id, coalesce(w.live_until, w.created_at), p_now) <> ''[]''::jsonb)
'],
 ['    select * into batch from notification_push_batch(','    live := notification_live_items(s.tenant_id, s.user_profile_id, coalesce(s.live_until, s.created_at), p_now);
    if live <> ''[]''::jsonb then update web_push_subscriptions set live_until = p_now where id = s.id; end if;
    select * into batch from notification_push_batch('],
 ['    if batch.delivered_id is null then continue; end if;
    update web_push_subscriptions set delivered_until = batch.delivered_at,
      delivered_notification_id = batch.delivered_id where id = s.id;
','    if batch.delivered_id is not null then
      update web_push_subscriptions set delivered_until = batch.delivered_at,
        delivered_notification_id = batch.delivered_id where id = s.id;
    elsif live = ''[]''::jsonb then continue; end if;
'],
 ['''notifications'', batch.items)','''notifications'', live || batch.items)']]);
select pg_temp.patch_0683('public.notification_sender_has_work()',array[
 ['        and exists(select 1 from notification_push_candidates(s.tenant_id,s.user_profile_id,
          s.delivered_until,s.delivered_notification_id,now(),true)))','        and (exists(select 1 from notification_push_candidates(s.tenant_id,s.user_profile_id,
          s.delivered_until,s.delivered_notification_id,now(),true))
          or notification_live_items(s.tenant_id,s.user_profile_id,coalesce(s.live_until,s.created_at),now())<>''[]''::jsonb))']]);

-- Is a chat going on that this person would be told about?
create function recording_live_watching(p_user uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from recording_live_runs r join recorder_config c on c.tenant_id=r.tenant_id and c.live_enabled and c.live_alerts
  join recorder_sessions s on s.id=r.session_id and s.capture_ended_at is null and s.last_seen_at>now()-interval '5 minutes' -- A phone that is gone keeps nobody else's phone awake.
  where r.state='running' and p_user=any(recording_live_people(s.tenant_id,s.branch_id,s.employee_id)))
$$;
create function public.pull_push_notifications_v2(p_device_id uuid,p_secret text) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_items jsonb:=pull_push_notifications_at(p_device_id,p_secret,now()); begin -- Refuses a phone it does not know.
 return jsonb_build_object('items',v_items,'next_seconds',case when recording_live_watching((select user_profile_id from push_devices where id=p_device_id)) then 10 else 60 end);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. The server's side (recorder-ingest, service role only)
-- ---------------------------------------------------------------------------------------------
create function recording_live_ingest(p_action text,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare s recorder_sessions; c recorder_config; r recording_live_runs; l recording_live_lines; al recording_live_alerts; v_on boolean; v_kind text:=p_payload->>'kind'; v_people uuid[]; begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'recording_service_only' using errcode='42501'; end if;
 if p_action is null or p_action not in ('live_start','live_lines','live_alert','live_end') then raise exception 'recording_invalid_action' using errcode='22023'; end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>2000000 then raise exception 'recorder_invalid_payload' using errcode='22023'; end if;
 select * into s from recorder_sessions where id=(p_payload->>'session_id')::uuid;
 if s.id is null or s.deleted_at is not null or s.expires_at<=now() or s.device_id::text is distinct from p_payload->>'device_id' or s.employee_id::text is distinct from p_payload->>'employee_id'
  or s.tenant_id::text is distinct from p_payload->>'tenant_id' or s.branch_id::text is distinct from p_payload->>'branch_id' then raise exception 'recorder_scope_denied' using errcode='42501'; end if;
 select * into c from recorder_config where tenant_id=s.tenant_id;
 -- feature_enabled() knows the company of a signed-in person only; here there is none.
 v_on:=coalesce(c.enabled and c.live_enabled,false) and coalesce((select (t.feature_availability->>'sales_recording.live')::boolean from tenant_section_controls t where t.tenant_id=s.tenant_id),true);
 if p_action='live_start' then
  if not v_on or s.capture_ended_at is not null then return jsonb_build_object('live',false); end if;
  insert into recording_live_runs(session_id,tenant_id,provider,model) values(s.id,s.tenant_id,left(coalesce(p_payload->>'provider','unknown'),80),left(coalesce(p_payload->>'model','unknown'),120))
  on conflict(session_id) do update set provider=excluded.provider,model=excluded.model,state='running',complete=false,error_reason=null,ended_at=null,updated_at=now();
  return jsonb_build_object('live',true,'alerts',c.live_alerts,'kinds',to_jsonb(c.live_alert_kinds),'final',c.live_final,'next_line',coalesce((select max(n) from recording_live_lines where session_id=s.id),0)+1,
   'rules',coalesce((select jsonb_agg(x.value->>'text') from jsonb_array_elements((select v.clauses from recording_sop_versions v where v.tenant_id=s.tenant_id and v.status='approved' order by v.version desc limit 1)) x),'[]'::jsonb));
 end if;
 select * into r from recording_live_runs where session_id=s.id for update;
 if r.session_id is null or r.state<>'running' then raise exception 'recording_live_closed' using errcode='22023'; end if;
 if p_action='live_lines' then
  if jsonb_typeof(coalesce(p_payload->'lines','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_payload->'lines','[]'::jsonb))>500 then raise exception 'recording_invalid_batch' using errcode='22023'; end if;
  insert into recording_live_lines(session_id,n,start_ms,end_ms,voice,speaker,language,raw_text,display_text,translation_en)
  select s.id,x.n,x.start_ms,x.end_ms,x.voice,coalesce(x.speaker,'unknown'),x.language,x.raw_text,x.display_text,x.translation_en
  from jsonb_to_recordset(coalesce(p_payload->'lines','[]'::jsonb)) x(n integer,start_ms integer,end_ms integer,voice text,speaker text,language text,raw_text text,display_text text,translation_en text) order by x.n
  on conflict(session_id,n) do update set start_ms=excluded.start_ms,end_ms=excluded.end_ms,voice=excluded.voice,speaker=excluded.speaker,language=excluded.language,raw_text=excluded.raw_text,
   display_text=excluded.display_text,translation_en=excluded.translation_en,rev=nextval('recording_live_rev');
  perform recording_keep_usage(s.tenant_id,s.id,p_payload->'usage');
  update recording_live_runs set updated_at=now() where session_id=s.id;
  return jsonb_build_object('live',v_on,'alerts',coalesce(c.live_alerts,false),'kinds',to_jsonb(c.live_alert_kinds),'watched',coalesce(r.watched_at>now()-interval '45 seconds',false));
 elsif p_action='live_alert' then
  select * into l from recording_live_lines where session_id=s.id and n=(p_payload->>'n')::integer;
  if v_kind is null or not v_kind=any(recording_live_kinds()) or l.session_id is null or nullif(btrim(p_payload->>'advice'),'') is null then raise exception 'recording_invalid_live_alert' using errcode='22023'; end if;
  -- Few and worth it: one of a kind in ten minutes, one in 10 seconds, eight in an hour.
  if not v_on or not c.live_alerts or not v_kind=any(c.live_alert_kinds)
   or exists(select 1 from recording_live_alerts x where x.session_id=s.id and x.created_at>now()-case when x.kind=v_kind then interval '10 minutes' else interval '10 seconds' end)
   or (select count(*) from recording_live_alerts x where x.session_id=s.id and x.created_at>now()-interval '1 hour')>=8 then return jsonb_build_object('accepted',false); end if;
  v_people:=recording_live_people(s.tenant_id,s.branch_id,s.employee_id);
  insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,told) values(s.tenant_id,s.id,v_kind,l.start_ms,left(recording_redact(coalesce(l.translation_en,l.raw_text)),600),
   left(recording_redact(btrim(p_payload->>'advice')),300),v_people) returning * into al;
  al.event_id:=recording_live_notify(s.tenant_id,v_people,recording_live_title(v_kind),
   (select u.employee_name from user_profiles u where u.id=s.employee_id)||', '||(select b.name from branches b where b.id=s.branch_id)||': “'||left(al.quote,160)||'” '||al.advice,'/sales-recording/live/'||s.id,s.id,al.id::text);
  update recording_live_alerts set event_id=al.event_id where id=al.id;
  return jsonb_build_object('accepted',true,'alert_id',al.id);
 end if;
 perform recording_keep_usage(s.tenant_id,s.id,p_payload->'usage');
 update recording_live_runs set state='ended',complete=coalesce((p_payload->>'complete')::boolean,false),last_sequence=(p_payload->>'last_sequence')::integer,error_reason=p_payload->>'error_reason',ended_at=now(),updated_at=now() where session_id=s.id;
 return jsonb_build_object('ended',true);
end $$;

-- The finished transcript from the live text. The worker waits for the last words of a chat that is still being listened to.
create function recording_live_busy(p_session uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from recording_live_runs r join recorder_config c on c.tenant_id=r.tenant_id where r.session_id=p_session and r.state='running' and r.updated_at>now()-interval '2 minutes' and c.live_final)
$$;
select pg_temp.patch_0683('public.recorder_ingest(text,jsonb)',array[
 ['and other.kind=''provisional'' and other.state in (''pending'',''leased'')))
   order by','and other.kind=''provisional'' and other.state in (''pending'',''leased'')))
   and not (q.kind=''final'' and recording_live_busy(q.session_id))
   order by'],
 ['  delete from recorder_segments where session_id in (select id from recorder_sessions where expires_at<=now());
','  delete from recorder_segments where session_id in (select id from recorder_sessions where expires_at<=now());
  delete from recording_live_alerts where session_id in (select id from recorder_sessions where expires_at<=now());
  delete from recording_live_runs where session_id in (select id from recorder_sessions where expires_at<=now());
  -- A server that stopped without a word: its chats are not "running" any more.
  update recording_live_runs set state=''ended'',complete=false,ended_at=now() where state=''running'' and updated_at<now()-interval ''30 minutes'';
']]);
-- Not for a second attempt, nor when somebody asked for the audio to be listened to again.
create function recording_live_text(p_session uuid) returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('provider',r.provider,'model',r.model,'lines',coalesce((select jsonb_agg(to_jsonb(l)-'session_id'-'rev' order by l.n) from recording_live_lines l where l.session_id=r.session_id),'[]'::jsonb))
 from recording_live_runs r join recorder_sessions s on s.id=r.session_id join recorder_config c on c.tenant_id=s.tenant_id
 where r.session_id=p_session and c.live_final and r.state='ended' and r.complete and r.last_sequence=s.last_sequence and not exists(select 1 from recording_transcript_revisions v where v.session_id=p_session)
$$;
select pg_temp.patch_0683('public.recording_worker_ingest(text,jsonb)',array[
 ['declare s recorder_sessions;','declare claimed jsonb; s recorder_sessions;'],
 ['return recorder_ingest(''claim_job'',p_payload);','claimed:=recorder_ingest(''claim_job'',p_payload);
  if jsonb_typeof(claimed->''job'')=''object'' and (claimed#>>''{job,attempts}'')::integer=1 then
   claimed:=jsonb_set(claimed,''{job,live}'',coalesce(recording_live_text((claimed#>>''{job,session_id}'')::uuid),''null''::jsonb)); end if;
  return claimed;']]);
select pg_temp.patch_0683('public.recording_delete_session(uuid,text)',array[
 ['delete from recorder_segments where session_id=s.id;','delete from recorder_segments where session_id=s.id;
 delete from recording_live_alerts where session_id=s.id;
 delete from recording_live_runs where session_id=s.id;']]);

-- ---------------------------------------------------------------------------------------------
-- 5. The screens
-- ---------------------------------------------------------------------------------------------
create function recording_live_card(s recorder_sessions) returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('id',s.id,'employee_name',(select u.employee_name from user_profiles u where u.id=s.employee_id),'branch_name',(select b.name from branches b where b.id=s.branch_id),
  'started_at',s.created_at,'state',case when s.capture_ended_at is not null or s.status not in ('recording','paused') then 'ended' when s.status='paused' then 'paused' else 'live' end,
  'heard_at',s.last_seen_at,'text',(select case when r.state='running' then 'on' else coalesce(r.error_reason,'off') end from recording_live_runs r where r.session_id=s.id),
  'alerts',(select count(*) from recording_live_alerts x where x.session_id=s.id),
  'last_line',(select jsonb_build_object('speaker',l.speaker,'text',left(coalesce(l.translation_en,l.raw_text),200)) from recording_live_lines l where l.session_id=s.id order by l.n desc limit 1))
$$;
create function recording_live_now() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recording_live_actor(); begin
 return jsonb_build_object('live_on',coalesce((select c.enabled and c.live_enabled from recorder_config c where c.tenant_id=a.tenant_id),false),
  'chats',coalesce((select jsonb_agg(recording_live_card(s) order by s.created_at desc) from recorder_sessions s where s.tenant_id=a.tenant_id and s.capture_ended_at is null and s.status in ('recording','paused')
    and s.deleted_at is null and s.last_seen_at>now()-interval '10 minutes' and recording_is_reviewer(s)),'[]'::jsonb));
end $$;
create function recording_live_chat(p_session_id uuid,p_after bigint default 0) returns jsonb language plpgsql security definer set search_path=public as $$
declare s recorder_sessions:=recording_live_session(p_session_id); begin
 update recording_live_runs set watched_at=now() where session_id=s.id and state='running' and coalesce(watched_at<now()-interval '20 seconds',true);
 return jsonb_build_object('chat',recording_live_card(s),'rev',coalesce((select max(l.rev) from recording_live_lines l where l.session_id=s.id),0),
  'lines',coalesce((select jsonb_agg(jsonb_build_object('n',l.n,'start_ms',l.start_ms,'speaker',l.speaker,'language',l.language,'raw_text',l.raw_text,'display_text',l.display_text,'translation_en',l.translation_en) order by l.n)
    from recording_live_lines l where l.session_id=s.id and l.rev>coalesce(p_after,0)),'[]'::jsonb),
  'alerts',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'title',recording_live_title(x.kind),'at_ms',x.at_ms,'quote',x.quote,'advice',x.advice,'created_at',x.created_at,'answer',x.answer,
    'answered_by',(select u.employee_name from user_profiles u where u.id=x.answered_by)) order by x.created_at desc) from recording_live_alerts x where x.session_id=s.id),'[]'::jsonb));
end $$;
-- "I'm on it" tells the others that somebody is going, and takes the alert out of their unread ones. "Not useful" is how we learn.
create function recording_live_answer(p_alert_id uuid,p_answer text) returns void language plpgsql security definer set search_path=public as $$
declare al recording_live_alerts; s recorder_sessions; a user_profiles; begin
 select * into al from recording_live_alerts where id=p_alert_id for update;
 if al.id is null then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 s:=recording_live_session(al.session_id); a:=current_profile();
 if p_answer is null or p_answer not in ('taken','not_useful') then raise exception 'recording_invalid_live_alert' using errcode='22023'; end if;
 update recording_live_alerts set answer=p_answer,answered_by=a.id,answered_at=now() where id=al.id;
 if al.event_id is not null then update notifications set is_read=true,read_at=coalesce(read_at,now()) where event_id=al.event_id and not is_read and (p_answer='taken' or user_profile_id=a.id); end if;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(s.tenant_id,a.id,'recording_live_alert_answered','sales_recording',s.id,jsonb_build_object('alert_id',al.id,'kind',al.kind,'answer',p_answer));
end $$;

create function recording_live_settings() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); c recorder_config; can boolean:=has_permission('developer_mode.manage'); begin
 if not (can or has_permission('recording.manage_rubric') or recording_is_branch_reviewer(a)) then raise exception 'recording_rubric_denied' using errcode='42501'; end if;
 select * into c from recorder_config where tenant_id=a.tenant_id;
 return jsonb_build_object('can_configure',can,'live_enabled',coalesce(c.live_enabled,false),'live_alerts',coalesce(c.live_alerts,true),'live_final',coalesce(c.live_final,false),'live_to_store',coalesce(c.live_to_store,true),
  'kinds',(select jsonb_agg(jsonb_build_object('kind',k,'title',recording_live_title(k),'on',k=any(coalesce(c.live_alert_kinds,recording_live_kinds()))) order by o) from unnest(recording_live_kinds()) with ordinality x(k,o)),
  'people',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name) order by u.employee_name) from user_profiles u where u.id=any(c.live_to_people)),'[]'::jsonb),
  'stores',coalesce((select jsonb_agg(jsonb_build_object('name',b.name,'people',coalesce((select jsonb_agg(u.employee_name order by u.employee_name) from user_profiles u where u.id=any(recording_live_people(a.tenant_id,b.id,null))),'[]'::jsonb)) order by b.name)
    from branches b where b.id=any(c.branch_ids)),'[]'::jsonb),
  'choices',case when can then coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name) order by u.employee_name) from user_profiles u where u.tenant_id=a.tenant_id and u.user_role in ('super_admin','admin','manager')
    and u.is_login_enabled and org_profile_is_active(u.id) and permission_effective_for(u.id,'recording.coach')),'[]'::jsonb) end,
  'last_run',(select jsonb_build_object('provider',r.provider,'at',r.started_at) from recording_live_runs r where r.tenant_id=a.tenant_id order by r.started_at desc limit 1));
end $$;
create function recording_live_configure(p_enabled boolean,p_alerts boolean,p_kinds text[],p_to_store boolean,p_people uuid[],p_final boolean) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); begin
 if a.id is null or not current_profile_is_active() or not has_permission('developer_mode.manage') then raise exception 'recorder_config_denied' using errcode='42501'; end if;
 if p_enabled is null or p_alerts is null or p_kinds is null or p_to_store is null or p_people is null or p_final is null or not p_kinds<@recording_live_kinds() or cardinality(p_people)>30
  or exists(select 1 from unnest(p_people) x where not exists(select 1 from user_profiles u where u.id=x and u.tenant_id=a.tenant_id and u.user_role in ('super_admin','admin','manager'))) then
  raise exception 'recorder_invalid_config' using errcode='22023'; end if;
 insert into recorder_config(tenant_id) values(a.tenant_id) on conflict(tenant_id) do nothing;
 update recorder_config set live_enabled=p_enabled,live_alerts=p_alerts,live_alert_kinds=p_kinds,live_to_store=p_to_store,live_to_people=p_people,live_final=p_final where tenant_id=a.tenant_id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_live_configured','sales_recording',a.tenant_id,
  jsonb_build_object('live_enabled',p_enabled,'live_alerts',p_alerts,'kinds',p_kinds,'to_store',p_to_store,'people',p_people,'live_final',p_final));
end $$;
-- To see that alerts reach one's own phone, before a real one matters.
create function recording_live_test() returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_live_actor(); begin
 perform recording_live_notify(a.tenant_id,array[a.id],'Test alert','Live sale alerts reach you here.','/sales-recording/live',a.id,'test:'||a.id||':'||floor(extract(epoch from now())/10));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Developer Mode and grants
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

do $$ declare f text; begin foreach f in array array['recording_live_kinds()','recording_live_title(text)','recording_sees_branch(user_profiles,uuid)','recording_live_people(uuid,uuid,uuid)','recording_live_actor()','recording_live_session(uuid)',
 'notification_sender_kick(uuid[])','recording_live_notify(uuid,uuid[],text,text,text,uuid,text)','notification_live_items(uuid,uuid,timestamptz,timestamptz)','recording_live_watching(uuid)','pull_push_notifications_v2(uuid,text)',
 'recording_live_ingest(text,jsonb)','recording_live_busy(uuid)','recording_live_text(uuid)','recording_live_card(recorder_sessions)','recording_live_now()','recording_live_chat(uuid,bigint)','recording_live_answer(uuid,text)',
 'recording_live_settings()','recording_live_configure(boolean,boolean,text[],boolean,uuid[],boolean)','recording_live_test()'] loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f); end loop; end $$;
grant execute on function recording_live_ingest(text,jsonb) to service_role;
grant execute on function recording_live_now(),recording_live_chat(uuid,bigint),recording_live_answer(uuid,text),recording_live_settings(),recording_live_configure(boolean,boolean,text[],boolean,uuid[],boolean),recording_live_test() to authenticated;
-- The phone has no session: it calls with the public key and proves itself with the device secret, as for v1.
grant execute on function pull_push_notifications_v2(uuid,text) to anon,authenticated;
notify pgrst,'reload schema';
