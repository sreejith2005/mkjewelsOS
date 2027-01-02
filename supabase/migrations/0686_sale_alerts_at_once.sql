-- Store Intelligence, phase 2 (owner request 2027-01-02): a sale about to be lost is on the right phone within seconds.
-- 1. Supabase only, no Firebase (owner 2027-01-02, as 2026-12-22): the Android app keeps a line to Supabase Realtime open. The
--    database sends an empty knock on the phone's own secret channel; the phone then asks as before. Asking every 10 seconds
--    stays as the safety net, and older apps and browsers go on as they are.
-- 2. Plain phrases make the alert at once; the AI then adds advice to the same alert or takes it back.
-- 3. One group for each running chat: who, which salesperson, what is wrong, what to do. "Step in" answers all of it.
-- 4. Every alert keeps four times: words heard, text ready, alert made, on the phone.
-- Safe before or after the recorder server, the web app and the Android app are updated.

-- ---------------------------------------------------------------------------------------------
-- 1. Kinds, settings, columns
-- ---------------------------------------------------------------------------------------------
create or replace function recording_live_kinds() returns text[] language sql immutable parallel safe set search_path=pg_catalog as $$
 select array['leaving','price','no_answer','asks_manager','competitor','rude','wrong_info','left_out','missed_upsell','big_buyer']
$$;
create or replace function recording_live_title(p_kind text) returns text language sql immutable parallel safe set search_path=pg_catalog as $$
 select case p_kind when 'leaving' then 'May leave' when 'price' then 'Price worry' when 'asks_manager' then 'Wants the manager' when 'rude' then 'Not treated well'
  when 'wrong_info' then 'Wrong promise' when 'missed_upsell' then 'Chance to sell more' when 'competitor' then 'Comparing shops' when 'big_buyer' then 'High-value client'
  when 'no_answer' then 'Salesperson could not answer' when 'left_out' then 'Decision maker left out' end
$$;
-- Red: the sale may be lost now. Everything else is worth knowing.
create function recording_live_serious(p_kind text) returns boolean language sql immutable parallel safe set search_path=pg_catalog as $$
 select p_kind in ('leaving','price','no_answer','asks_manager','competitor','rude')
$$;
-- The one rule for "Sale at risk": one red alert, or two of any kind, that nobody has answered.
create function recording_live_at_risk(p_kinds text[]) returns boolean language sql immutable parallel safe set search_path=public as $$
 select cardinality(p_kinds)>=2 or exists(select 1 from unnest(p_kinds) k where recording_live_serious(k))
$$;

alter table recording_live_alerts drop constraint recording_live_alerts_kind_check;
alter table recording_live_alerts add constraint recording_live_alerts_kind_check check(kind=any(array['leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer','no_answer','left_out'])),
 add column heard_at timestamptz,add column text_at timestamptz,add column checked boolean not null default true,add column withdrawn_at timestamptz,add column quiet boolean not null default false;
comment on column recording_live_alerts.heard_at is 'When the audio with the last of these words reached the server. text_at: its text was ready. created_at: the alert was made.';
comment on column recording_live_alerts.checked is 'False while only the words made the alert and the AI has not looked at it.';
comment on column recording_live_alerts.quiet is 'Shown on the page, not sent to phones.';
create table recording_live_shown (
 alert_id uuid not null references recording_live_alerts(id) on delete cascade,user_profile_id uuid not null references user_profiles(id) on delete cascade,shown_at timestamptz not null default now(),primary key(alert_id,user_profile_id)
);
comment on table recording_live_shown is 'When a phone said that it shows the alert.';
alter table recording_live_shown enable row level security;
revoke all on recording_live_shown from public,anon,authenticated;

alter table recorder_config add column live_quiet_kinds text[] not null default array['left_out'],add column live_lock_names boolean not null default false;
comment on column recorder_config.live_lock_names is 'Client''s name and words also on a locked phone.';
alter table recorder_config alter column live_alert_kinds set default array['leaving','price','asks_manager','rude','wrong_info','missed_upsell','competitor','big_buyer','no_answer','left_out'];
update recorder_config set live_alert_kinds=live_alert_kinds||array['no_answer','left_out'] where not live_alert_kinds && array['no_answer','left_out'];

alter table push_devices add column live_topic text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
comment on column push_devices.live_topic is 'The phone''s own channel in Supabase Realtime. Only empty knocks are sent there, so whoever guessed it would learn nothing.';

create function pg_temp.patch_0686(p_function text,p_changes text[][]) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function::regprocedure),E'\r',''); i integer; begin
 for i in 1..array_length(p_changes,1) loop
  p_changes[i][1]:=replace(p_changes[i][1],E'\r',''); p_changes[i][2]:=replace(p_changes[i][2],E'\r','');
  if (length(d)-length(replace(d,p_changes[i][1],'')))<>length(p_changes[i][1]) then raise exception '0686: expected one match in % for %',p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. The knock
-- ---------------------------------------------------------------------------------------------
create function recording_live_knock(p_people uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare t text; begin
 if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return; end if;
 for t in select d.live_topic from push_devices d where d.user_profile_id=any(p_people) and d.revoked_at is null loop
  execute 'select realtime.send($1,$2,$3,$4)' using '{}'::jsonb,'knock','phone:'||t,false;
 end loop;
exception when others then null; -- The phone asks by itself a few seconds later.
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. One chat as a group: for the page and for the phone
-- ---------------------------------------------------------------------------------------------
-- feature_enabled() knows the company of a signed-in person only; a phone that asks has none.
create function feature_enabled_for(p_tenant uuid,p_feature text) returns boolean language sql stable security definer set search_path=public as $$
 select coalesce((select (t.feature_availability->>p_feature)::boolean from tenant_section_controls t where t.tenant_id=p_tenant),true)
$$;
create function recording_live_group(s recorder_sessions) returns jsonb language sql stable security definer set search_path=public as $$
 with p as (select case when feature_enabled_for(s.tenant_id,'sales_recording.people') then recording_people_json(s.id) else '{"people":[]}'::jsonb end j),
  who as (select (select x->>'name' from p,jsonb_array_elements(j->'people') x where (x->>'confirmed')::boolean order by (x->>'person')::int limit 1) name),
  al as (select * from recording_live_alerts a where a.session_id=s.id and a.withdrawn_at is null),
  op as (select array_agg(kind) kinds,count(*) n from al where answer is null)
 select jsonb_build_object('client',(select name from who),'decides',(select j->'decides' from p),'people',(select j->'people' from p),'open',(select n from op),'at_risk',coalesce((select recording_live_at_risk(kinds) from op where kinds is not null),false),
  'going',(select u.employee_name from al join user_profiles u on u.id=al.answered_by where al.answer='taken' order by al.answered_at desc limit 1),
  'list',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'title',recording_live_title(a.kind),'serious',recording_live_serious(a.kind),'checked',a.checked,'at_ms',a.at_ms,'quote',a.quote,'advice',a.advice,'created_at',a.created_at,'answer',a.answer,
    'answered_by',(select u.employee_name from user_profiles u where u.id=a.answered_by)) order by a.answer is not null,recording_live_serious(a.kind) desc,a.created_at desc) from al a),'[]'::jsonb))
$$;

-- The alert that the recorder server sends. {"kind","n","advice","quick"} makes one; {"alert_id","advice"} adds the AI's advice to one that
-- the words made; {"alert_id","withdraw":true} takes it back.
create function recording_live_take_alert(s recorder_sessions,c recorder_config,p_on boolean,p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare al recording_live_alerts; l recording_live_lines; v_kind text:=p->>'kind'; v_quick boolean:=coalesce((p->>'quick')::boolean,false); v_people uuid[]; v_advice text:=left(recording_redact(btrim(coalesce(p->>'advice',''))),300); v_who text;
 ago constant interval:=interval '1 millisecond'; begin
 v_who:=(select u.employee_name from user_profiles u where u.id=s.employee_id)||', '||(select b.name from branches b where b.id=s.branch_id)||': ';
 if p ? 'alert_id' then
  select * into al from recording_live_alerts where id=(p->>'alert_id')::uuid and session_id=s.id for update;
  if al.id is null then raise exception 'recording_invalid_live_alert' using errcode='22023'; end if;
  if al.withdrawn_at is not null then return jsonb_build_object('accepted',false); end if;
  if coalesce((p->>'withdraw')::boolean,false) then
   -- Somebody is already going: it stays, so that nobody wonders where it went.
   if al.answer is not null then return jsonb_build_object('accepted',false); end if;
   update recording_live_alerts set withdrawn_at=now(),checked=true where id=al.id;
   update notifications set is_read=true,read_at=coalesce(read_at,now()) where event_id=al.event_id and not is_read;
  else
   if v_advice='' then raise exception 'recording_invalid_live_alert' using errcode='22023'; end if;
   select * into l from recording_live_lines where session_id=s.id and n=(p->>'n')::integer;
   update recording_live_alerts set advice=v_advice,checked=true,quote=case when l.session_id is null then quote else left(recording_redact(coalesce(l.translation_en,l.raw_text)),600) end where id=al.id returning * into al;
   update notifications set message=v_who||'“'||left(al.quote,160)||'” '||al.advice where event_id=al.event_id;
  end if;
  perform recording_live_knock(al.told);
  return jsonb_build_object('accepted',true,'alert_id',al.id);
 end if;
 select * into l from recording_live_lines where session_id=s.id and n=(p->>'n')::integer;
 if v_kind is null or not v_kind=any(recording_live_kinds()) or l.session_id is null or v_advice='' then raise exception 'recording_invalid_live_alert' using errcode='22023'; end if;
 -- Few and worth it: one of a kind in ten minutes, one in 10 seconds, eight in an hour. One that the AI took back does not keep the AI's own away.
 if not p_on or not c.live_alerts or not v_kind=any(c.live_alert_kinds)
  or exists(select 1 from recording_live_alerts x where x.session_id=s.id and (v_quick or x.withdrawn_at is null) and x.created_at>now()-case when x.kind=v_kind then interval '10 minutes' else interval '10 seconds' end)
  or (select count(*) from recording_live_alerts x where x.session_id=s.id and x.created_at>now()-interval '1 hour')>=8 then return jsonb_build_object('accepted',false); end if;
 v_people:=recording_live_people(s.tenant_id,s.branch_id,s.employee_id);
 insert into recording_live_alerts(tenant_id,session_id,kind,at_ms,quote,advice,told,heard_at,text_at,checked,quiet) values(s.tenant_id,s.id,v_kind,l.start_ms,left(recording_redact(coalesce(l.translation_en,l.raw_text)),600),v_advice,v_people,
  clock_timestamp()-ago*least(greatest((p->>'heard_ms')::numeric,0),600000),clock_timestamp()-ago*least(greatest((p->>'text_ms')::numeric,0),600000),not v_quick,v_kind=any(c.live_quiet_kinds)) returning * into al;
 if not al.quiet then
  al.event_id:=recording_live_notify(s.tenant_id,v_people,recording_live_title(v_kind),v_who||'“'||left(al.quote,160)||'” '||al.advice,'/sales-recording/live/'||s.id,s.id,al.id::text);
  update recording_live_alerts set event_id=al.event_id where id=al.id;
  perform recording_live_knock(v_people);
 end if;
 return jsonb_build_object('accepted',true,'alert_id',al.id);
end $$;

do $$ declare d text:=replace(pg_get_functiondef('public.recording_live_ingest(text,jsonb)'::regprocedure),E'\r',''); a integer; z integer; begin
 a:=position('  select * into l from recording_live_lines where session_id=s.id and n=(p_payload->>''n'')::integer;' in d); z:=position(' end if;
 perform recording_keep_usage(s.tenant_id,s.id,p_payload->''usage'');
 update recording_live_runs set state=''ended''' in d);
 if a=0 or z<a then raise exception '0686: recording_live_ingest has changed'; end if;
 execute substr(d,1,a-1)||'  return recording_live_take_alert(s,c,v_on,p_payload);
'||substr(d,z);
end $$;
-- A chat begins: the phones of the people who would be told wake up and ask, and then stay awake.
select pg_temp.patch_0686('public.recording_live_ingest(text,jsonb)',array[['ended_at=null,updated_at=now();
','ended_at=null,updated_at=now();
  if c.live_alerts then perform recording_live_knock(recording_live_people(s.tenant_id,s.branch_id,s.employee_id)); end if;
'],
 ['''kinds'',to_jsonb(c.live_alert_kinds),''final''','''kinds'',to_jsonb(c.live_alert_kinds),''quick'',true,''final''']]);

-- ---------------------------------------------------------------------------------------------
-- 4. Answering
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0686('public.recording_live_answer(uuid,text)',array[['jsonb_build_object(''alert_id'',al.id,''kind'',al.kind,''answer'',p_answer));','jsonb_build_object(''alert_id'',al.id,''kind'',al.kind,''answer'',p_answer));
 perform recording_live_knock(al.told);']]);
create function recording_live_going(s recorder_sessions,a user_profiles) returns integer language plpgsql security definer set search_path=public as $$
declare v_ids uuid[]; v_events uuid[]; v_told uuid[]; begin
 perform 1 from recording_live_alerts where session_id=s.id and answer is null and withdrawn_at is null for update;
 with done as (update recording_live_alerts set answer='taken',answered_by=a.id,answered_at=now() where session_id=s.id and answer is null and withdrawn_at is null returning id,event_id,told)
 select array_agg(id),array_agg(event_id),(select array_agg(distinct t) from done d,unnest(d.told) t) into v_ids,v_events,v_told from done;
 if v_ids is null then return 0; end if;
 update notifications set is_read=true,read_at=coalesce(read_at,now()) where event_id=any(v_events) and not is_read;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(s.tenant_id,a.id,'recording_live_step_in','sales_recording',s.id,jsonb_build_object('alerts',cardinality(v_ids)));
 perform recording_live_knock(v_told);
 return cardinality(v_ids);
end $$;
-- "Step in": one person goes, all open alerts of the chat are answered for everybody.
create function recording_live_step_in(p_session_id uuid) returns integer language plpgsql security definer set search_path=public as $$
declare s recorder_sessions:=recording_live_session(p_session_id); begin return recording_live_going(s,current_profile()); end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. The phone. It has no session: it proves itself with its secret, as in v1 and v2.
-- ---------------------------------------------------------------------------------------------
create function push_device_person(p_device_id uuid,p_secret text) returns user_profiles language plpgsql stable security definer set search_path=public,extensions as $$
declare u user_profiles; begin
 select x.* into u from push_devices d join user_profiles x on x.id=d.user_profile_id and x.tenant_id=d.tenant_id where d.id=p_device_id and d.revoked_at is null and p_secret ~ '^[0-9a-f]{64}$' and d.secret_hash=digest(p_secret,'sha256')
  and x.removed_at is null and x.account_status='active' and x.is_login_enabled and x.working_status='active';
 if u.id is null then raise exception 'Phone is not recognised' using errcode='28000'; end if;
 return u;
end $$;
-- One notice for each chat with alerts that this person was told about and nobody has answered. `rev` grows with a new alert, not with better advice.
create function recording_live_notices(p_user user_profiles) returns jsonb language sql stable security definer set search_path=public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',x.session_id,'rev',(extract(epoch from x.newest)*1000)::bigint,'count',x.n,'link','/sales-recording/live/'||x.session_id,'serious',x.risk,
   'title',case when x.n>1 then x.client||' · '||x.n||' alerts' when x.risk then 'Sale at risk · '||x.client else x.titles[1]||' · '||x.client end,
   'text',case when x.n=1 then x.place||': “'||left(x.quotes[1],160)||'” '||x.advices[1] else x.place end,'lines',case when x.n>1 then to_jsonb(x.lines) else '[]'::jsonb end,
   'lock_title',case when c.live_lock_names then null else case when x.risk then 'Sale at risk' else x.titles[1] end end,'lock_text',x.place) order by x.newest desc),'[]'::jsonb)
 from (select a.session_id,s.tenant_id,count(*) n,max(a.created_at) newest,recording_live_at_risk(array_agg(a.kind)) risk,array_agg(recording_live_title(a.kind) order by a.created_at desc) titles,array_agg(a.quote order by a.created_at desc) quotes,
    array_agg(a.advice order by a.created_at desc) advices,array_agg(recording_live_title(a.kind)||': '||a.advice order by a.created_at desc) lines,coalesce(recording_live_group(s)->>'client','Customer 1') client,
    (select u.employee_name from user_profiles u where u.id=s.employee_id)||', '||(select b.name from branches b where b.id=s.branch_id) place
   from recording_live_alerts a join recorder_sessions s on s.id=a.session_id and s.deleted_at is null and s.expires_at>now() and coalesce(s.capture_ended_at,now())>now()-interval '5 minutes'
   where a.tenant_id=p_user.tenant_id and p_user.id=any(a.told) and not a.quiet and a.answer is null and a.withdrawn_at is null and a.created_at>now()-interval '15 minutes' and p_user.id=any(recording_live_people(s.tenant_id,s.branch_id,s.employee_id))
    and feature_enabled_for(s.tenant_id,'sales_recording.live')
   group by s.id,a.session_id,s.tenant_id) x join recorder_config c on c.tenant_id=x.tenant_id
$$;
-- Would this person be told about any store? Only such a phone keeps the line open.
create function recording_live_listens(p_user user_profiles) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from recorder_config c,unnest(c.branch_ids) b where c.tenant_id=p_user.tenant_id and c.enabled and c.live_enabled and c.live_alerts and p_user.id=any(recording_live_people(c.tenant_id,b,null)))
$$;
create function public.pull_push_notifications_v3(p_device_id uuid,p_secret text) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_items jsonb:=pull_push_notifications_at(p_device_id,p_secret,now()); u user_profiles:=push_device_person(p_device_id,p_secret); begin
 return jsonb_build_object('items',(select coalesce(jsonb_agg(i),'[]'::jsonb) from jsonb_array_elements(v_items) i where coalesce(i->>'link','') not like '/sales-recording/live/_%'),'chats',recording_live_notices(u),
  'next_seconds',case when recording_live_watching(u.id) then 10 else 60 end,'topic',case when recording_live_listens(u) then (select 'phone:'||live_topic from push_devices where id=p_device_id) end);
end $$;
create function public.push_live_shown(p_device_id uuid,p_secret text,p_session uuid) returns void language plpgsql security definer set search_path=public as $$
declare u user_profiles:=push_device_person(p_device_id,p_secret); begin
 insert into recording_live_shown(alert_id,user_profile_id) select a.id,u.id from recording_live_alerts a where a.session_id=p_session and u.id=any(a.told) and not a.quiet and a.created_at>now()-interval '15 minutes' on conflict do nothing;
end $$;
-- "I'm going", pressed on the notice.
create function public.push_live_going(p_device_id uuid,p_secret text,p_session uuid) returns integer language plpgsql security definer set search_path=public as $$
declare u user_profiles:=push_device_person(p_device_id,p_secret); s recorder_sessions; begin
 select * into s from recorder_sessions where id=p_session and tenant_id=u.tenant_id and deleted_at is null and expires_at>now();
 if s.id is null or not feature_enabled_for(s.tenant_id,'sales_recording.live') or not u.id=any(recording_live_people(s.tenant_id,s.branch_id,s.employee_id)) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 return recording_live_going(s,u);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. The screens and the settings
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0686('public.recording_live_card(recorder_sessions)',array[['''alerts'',(select count(*) from recording_live_alerts x where x.session_id=s.id)','''group'',recording_live_group(s),''alerts'',(select count(*) from recording_live_alerts x where x.session_id=s.id and x.withdrawn_at is null)']]);
select pg_temp.patch_0686('public.recording_live_chat(uuid,bigint)',array[['from recording_live_alerts x where x.session_id=s.id)','from recording_live_alerts x where x.session_id=s.id and x.withdrawn_at is null)']]);
-- How long it took, in milliseconds: the middle and the slowest 5 of 100 of the last 200 alerts. Too few: no figure.
create function recording_live_speed(p_tenant uuid) returns jsonb language sql stable security definer set search_path=public as $$
 with a as (select x.heard_at,x.text_at,x.created_at,(select min(z.shown_at) from recording_live_shown z where z.alert_id=x.id) shown_at from recording_live_alerts x where x.tenant_id=p_tenant and x.heard_at is not null and not x.quiet order by x.created_at desc limit 200),
  p as (select 1 o,'text' part,extract(epoch from text_at-heard_at)*1000 ms from a union all select 2,'alert',extract(epoch from created_at-text_at)*1000 from a union all select 3,'phone',extract(epoch from shown_at-created_at)*1000 from a union all select 4,'all',extract(epoch from shown_at-heard_at)*1000 from a)
 select coalesce(jsonb_agg(jsonb_build_object('part',part,'n',n,'middle_ms',case when n>=5 then round(m) end,'slow_ms',case when n>=5 then round(q) end) order by o),'[]'::jsonb)
 from (select o,part,count(ms) n,percentile_cont(.5) within group(order by ms) m,percentile_cont(.95) within group(order by ms) q from p group by o,part) y
$$;
select pg_temp.patch_0686('public.recording_live_settings()',array[['return jsonb_build_object(''can_configure'',can,','return jsonb_build_object(''can_configure'',can,''speed'',recording_live_speed(a.tenant_id),''lock_names'',coalesce(c.live_lock_names,false),''left_out_on_phone'',not ''left_out''=any(coalesce(c.live_quiet_kinds,array[''left_out''])),']]);
create function recording_live_phone_settings(p_lock_names boolean,p_left_out_on_phone boolean) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); begin
 if a.id is null or not current_profile_is_active() or not has_permission('developer_mode.manage') then raise exception 'recorder_config_denied' using errcode='42501'; end if;
 if p_lock_names is null or p_left_out_on_phone is null then raise exception 'recorder_invalid_config' using errcode='22023'; end if;
 insert into recorder_config(tenant_id) values(a.tenant_id) on conflict(tenant_id) do nothing;
 update recorder_config set live_lock_names=p_lock_names,live_quiet_kinds=case when p_left_out_on_phone then '{}'::text[] else array['left_out'] end where tenant_id=a.tenant_id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_live_phone_configured','sales_recording',a.tenant_id,jsonb_build_object('lock_names',p_lock_names,'left_out_on_phone',p_left_out_on_phone));
end $$;

do $$ declare f text; begin foreach f in array array['recording_live_serious(text)','recording_live_at_risk(text[])','recording_live_knock(uuid[])','feature_enabled_for(uuid,text)','recording_live_group(recorder_sessions)',
 'recording_live_take_alert(recorder_sessions,recorder_config,boolean,jsonb)','recording_live_going(recorder_sessions,user_profiles)','recording_live_step_in(uuid)','push_device_person(uuid,text)','recording_live_notices(user_profiles)',
 'recording_live_listens(user_profiles)','pull_push_notifications_v3(uuid,text)','push_live_shown(uuid,text,uuid)','push_live_going(uuid,text,uuid)','recording_live_speed(uuid)','recording_live_phone_settings(boolean,boolean)'] loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f); end loop; end $$;
grant execute on function recording_live_step_in(uuid),recording_live_phone_settings(boolean,boolean) to authenticated;
-- The phone calls with the public key and proves itself with the device secret.
grant execute on function pull_push_notifications_v3(uuid,text),push_live_shown(uuid,text,uuid),push_live_going(uuid,text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
