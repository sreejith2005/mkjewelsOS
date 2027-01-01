-- Store Intelligence: who is who, and what a chat cost (owner request 2027-01-01).
-- 1. The transcript keeps which voice the speech service heard for every line, also when nobody could be named. A reviewer
--    then names a voice once, for all its lines, and the review is written again with the names.
-- 2. What the paid services used for a chat is kept beside it: seconds of speech, words read and written, rupees.
-- Safe to apply before or after the recorder server is updated: an older server sends neither, a newer one asks first
-- (analysis_health answers "voices").

alter table recording_transcript_segments add column voice text check(voice ~ '^[1-9][0-9]?$');
comment on column recording_transcript_segments.voice is 'Which voice was heard ("1", "2", ...), from the speech service. Says nothing about who it is.';

create table recording_ai_usage (
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references tenants(id) on delete cascade,session_id uuid not null references recorder_sessions(id) on delete cascade,
 stage text not null check(stage in ('speech','read','review')),provider text not null check(length(provider)<=80),model text not null check(length(model)<=120),
 seconds numeric(9,1) not null default 0 check(seconds>=0),input_tokens bigint not null default 0 check(input_tokens>=0),output_tokens bigint not null default 0 check(output_tokens>=0),
 calls integer not null default 1 check(calls>0),cost_inr numeric(12,4) check(cost_inr>=0),created_at timestamptz not null default now()
);
comment on table recording_ai_usage is 'What speech to text, translation and review used for a recorded chat, and the list price before tax. Holds no words. Stays when the chat is deleted, so a month still adds up.';
create index recording_ai_usage_session on recording_ai_usage(session_id);
create index recording_ai_usage_month on recording_ai_usage(tenant_id,created_at);
alter table recording_ai_usage enable row level security;
revoke all on recording_ai_usage from public,anon,authenticated;

-- A figure that is missing or odd never stops a transcript or a review: that row is left out.
create function recording_keep_usage(p_tenant uuid,p_session uuid,p_usage jsonb) returns void language sql security definer set search_path=public as $$
 insert into recording_ai_usage(tenant_id,session_id,stage,provider,model,seconds,input_tokens,output_tokens,calls,cost_inr)
 select p_tenant,p_session,u->>'stage',left(coalesce(u->>'provider','unknown'),80),left(coalesce(u->>'model','unknown'),120),
  least(n.seconds,99999999),least(n.read,1e12)::bigint,least(n.written,1e12)::bigint,greatest(1,least(n.calls,1000))::integer,n.cost
 from (select value u from jsonb_array_elements(case when jsonb_typeof(p_usage)='array' then p_usage else '[]'::jsonb end) limit 10) x
 cross join lateral (select case when jsonb_typeof(u->'seconds')='number' then (u->>'seconds')::numeric else 0 end seconds,
  case when jsonb_typeof(u->'input_tokens')='number' then (u->>'input_tokens')::numeric else 0 end read,
  case when jsonb_typeof(u->'output_tokens')='number' then (u->>'output_tokens')::numeric else 0 end written,
  case when jsonb_typeof(u->'calls')='number' then (u->>'calls')::numeric else 1 end calls,
  case when jsonb_typeof(u->'cost_inr')='number' then (u->>'cost_inr')::numeric end cost) n
 where jsonb_typeof(u)='object' and u->>'stage' in ('speech','read','review') and n.seconds>=0 and n.read>=0 and n.written>=0 and coalesce(n.cost,0) between 0 and 1000000;
$$;
revoke all on function recording_keep_usage(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function pg_temp.patch_0681(p_function regprocedure,p_changes text[][]) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function),E'\r',''); i integer; begin
 for i in 1..array_length(p_changes,1) loop
  if (length(d)-length(replace(d,p_changes[i][1],'')))<>length(p_changes[i][1]) then raise exception '0681: expected one match in % for %',p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;

select pg_temp.patch_0681('public.recording_analysis_ingest(text,jsonb)'::regprocedure,array[
 ['''display_text'',''translation_en'',''stt_confidence''))','''display_text'',''translation_en'',''stt_confidence'',''voice''))'],
 ['if rj.id is null then raise exception ''recording_job_lease_denied'' using errcode=''42501''; end if;',
  'if rj.id is null then raise exception ''recording_job_lease_denied'' using errcode=''42501''; end if;
  perform recording_keep_usage(s.tenant_id,s.id,p_payload->''usage'');'],
 ['speaker_source,language,raw_text,display_text,translation_en,stt_confidence)
    select rev.id','speaker_source,language,raw_text,display_text,translation_en,stt_confidence,voice)
    select rev.id'],
 ['g->>''translation_en'',(g->>''stt_confidence'')::numeric
','g->>''translation_en'',(g->>''stt_confidence'')::numeric,g->>''voice''
'],
 ['j.lease_until<=now() then
   raise exception ''recording_job_lease_denied'' using errcode=''42501''; end if;','j.lease_until<=now() then
   raise exception ''recording_job_lease_denied'' using errcode=''42501''; end if;
  perform recording_keep_usage(j.tenant_id,j.session_id,p_payload->''usage'');'],
 ['''capacity'',5000)','''capacity'',5000,''voices'',true)']
]);
select pg_temp.patch_0681('public.recording_correct_transcript(uuid,uuid,jsonb,text)'::regprocedure,array[
 ['speaker_source,language,raw_text,display_text,translation_en,stt_confidence)','speaker_source,language,raw_text,display_text,translation_en,stt_confidence,voice)'],
 ['else g.translation_en end,g.stt_confidence','else g.translation_en end,g.stt_confidence,g.voice']
]);

-- Names whole voices, {"1":"employee","2":"customer"}, as a new version of the transcript, and has the review written again:
-- the old one gave the salesperson no credit for lines without a name.
create function recording_name_voices(p_session_id uuid,p_base_revision_id uuid,p_voices jsonb) returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare a user_profiles:=current_profile(); s recorder_sessions:=recording_session_for_review(p_session_id); base recording_transcript_revisions; rev recording_transcript_revisions; again boolean; begin
 select * into base from recording_transcript_revisions where id=p_base_revision_id and session_id=s.id;
 if base.id is null then raise exception 'recording_revision_not_found' using errcode='22023'; end if;
 if base.revision<>(select max(revision) from recording_transcript_revisions where session_id=s.id) then raise exception 'recording_revision_stale' using errcode='PT409'; end if;
 if jsonb_typeof(p_voices) is distinct from 'object' or p_voices='{}'::jsonb
  or exists(select 1 from jsonb_each(p_voices) v where v.value not in ('"employee"','"customer"','"unknown"') or not exists(select 1 from recording_transcript_segments g where g.revision_id=base.id and g.voice=v.key)) then
  raise exception 'recording_invalid_correction' using errcode='22023'; end if;
 insert into recording_transcript_revisions(tenant_id,session_id,revision,source,base_revision_id,stt_provider,stt_model,diarization_provider,created_by,reason,content_sha256)
  values(s.tenant_id,s.id,base.revision+1,'manual_correction',base.id,base.stt_provider,base.stt_model,base.diarization_provider,a.id,'Voices named',
   encode(digest(jsonb_build_object('base',base.id,'voices',p_voices)::text,'sha256'),'hex')) returning * into rev;
 insert into recording_transcript_segments(revision_id,session_id,segment_id,ordinal,source_sequence,source_offset_ms,start_ms,end_ms,speaker,speaker_confidence,speaker_source,language,raw_text,display_text,translation_en,stt_confidence,voice)
 select rev.id,s.id,g.segment_id,g.ordinal,g.source_sequence,g.source_offset_ms,g.start_ms,g.end_ms,coalesce(p_voices->>g.voice,g.speaker),
  case when p_voices ? g.voice then null else g.speaker_confidence end,
  case when not coalesce(p_voices ? g.voice,false) then g.speaker_source when p_voices->>g.voice='unknown' then 'none' else 'manual' end,
  g.language,g.raw_text,g.display_text,g.translation_en,g.stt_confidence,g.voice
 from recording_transcript_segments g where g.revision_id=base.id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value) values(s.tenant_id,a.id,'recording_voices_named','sales_recording',s.id,
  jsonb_build_object('base_revision',base.revision),jsonb_build_object('revision',rev.revision,'voices',p_voices));
 again:=coalesce((select analysis_enabled from recorder_config where tenant_id=s.tenant_id),false) and (recording_active_rubric(s.tenant_id)).id is not null;
 if again then perform recording_request_rescore(s.id,rev.id,null,null,null,'Voices named'); end if;
 return jsonb_build_object('revision_id',rev.id,'revision',rev.revision,'review_requested',again);
end $$;

-- What one chat cost, or (without a chat) this calendar month. For those who see Store Intelligence figures of the whole business.
create function recording_ai_costs(p_session_id uuid default null) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); s recorder_sessions; since timestamptz:=date_trunc('month',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'; begin
 if not has_permission('recording.analytics_all_branches') then raise exception 'recording_costs_denied' using errcode='42501'; end if;
 if p_session_id is not null then
  select * into s from recorder_sessions where id=p_session_id;
  if s.id is null or not recorder_can_read(s.employee_id,s.tenant_id,s.branch_id) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
  return jsonb_build_object('total_inr',(select sum(cost_inr) from recording_ai_usage where session_id=s.id),
   'parts',coalesce((select jsonb_agg(to_jsonb(x) order by array_position(array['speech','read','review'],x.stage),x.model) from (
     select stage,model,sum(seconds) seconds,sum(calls) calls,sum(cost_inr) cost_inr from recording_ai_usage where session_id=s.id group by stage,model) x),'[]'::jsonb));
 end if;
 return (select jsonb_build_object('since',since,'total_inr',coalesce(sum(cost_inr),0),'chats',count(distinct session_id),'seconds',coalesce(sum(seconds),0)) from recording_ai_usage where tenant_id=a.tenant_id and created_at>=since);
end $$;

revoke all on function recording_name_voices(uuid,uuid,jsonb),recording_ai_costs(uuid) from public,anon,authenticated,service_role;
grant execute on function recording_name_voices(uuid,uuid,jsonb),recording_ai_costs(uuid) to authenticated;
notify pgrst,'reload schema';
