-- 0692: the company's SOP documents decide what a sale is checked for (owner, 2 January 2027).
-- The documents stay where they are, in Ask Kiara: nothing is uploaded twice. An AI proposes a checklist from the chosen ones; each step
-- keeps the sentence it comes from, which is compared with the document here. People change it, try it on up to three chats and then use it.
-- Using it writes one SOP version and one score version, linked to each other and to the documents, so the existing review, history and
-- "which version scored this" go on unchanged. Steps that cannot be heard are never sent to the AI.
-- Adds, and replaces function bodies; the published web version, the recorder server and the Android app keep working.

-- ---------------------------------------------------------------------------------------------
-- 1. A step may say more: when it applies, whether it is a must, and where it comes from
-- ---------------------------------------------------------------------------------------------
create function recording_step_source_ok(p jsonb) returns boolean language sql immutable parallel safe set search_path=pg_catalog as $$
 select jsonb_typeof(p)='object' and not exists(select 1 from jsonb_object_keys(p) k where k not in ('document_id','version_id','title','heading','text'))
  and coalesce(p->>'document_id','') ~ '^[0-9a-f-]{36}$' and coalesce(p->>'version_id','') ~ '^[0-9a-f-]{36}$'
  and coalesce(length(p->>'title') between 1 and 200,false) and coalesce(length(p->>'text') between 1 and 600,false) and coalesce(length(p->>'heading')<=300,true)
$$;
create or replace function recording_valid_rubric_dimensions(p jsonb) returns boolean language sql immutable set search_path=public as $$
 select jsonb_typeof(p)='array' and jsonb_array_length(p) between 1 and 12
  and not exists(select 1 from jsonb_array_elements(p) d where jsonb_typeof(d)<>'object'
   or not (d ? 'key' and d ? 'label' and d ? 'weight')
   or exists(select 1 from jsonb_object_keys(d) k where k not in ('key','label','weight','description','checks'))
   or jsonb_typeof(d->'key')<>'string' or (d->>'key') !~ '^[a-z][a-z0-9_]{1,39}$'
   or jsonb_typeof(d->'label')<>'string' or length(d->>'label') not between 1 and 80
   or jsonb_typeof(d->'weight')<>'number' or (d->>'weight')::numeric<>trunc((d->>'weight')::numeric) or (d->>'weight')::numeric not between 1 and 100
   or (d ? 'description' and (jsonb_typeof(d->'description')<>'string' or length(d->>'description')>500))
   or (d ? 'checks' and (jsonb_typeof(d->'checks')<>'array' or jsonb_array_length(d->'checks')>8
    or exists(select 1 from jsonb_array_elements(d->'checks') c where jsonb_typeof(c)<>'object' or not (c ? 'key' and c ? 'label')
     or exists(select 1 from jsonb_object_keys(c) k where k not in ('key','label','when','must','source'))
     or (c ? 'when' and (jsonb_typeof(c->'when')<>'string' or length(c->>'when') not between 1 and 200)) or (c ? 'must' and jsonb_typeof(c->'must')<>'boolean')
     or (c ? 'source' and not recording_step_source_ok(c->'source'))
     or jsonb_typeof(c->'key')<>'string' or (c->>'key') !~ '^[a-z][a-z0-9_]{1,39}$' or jsonb_typeof(c->'label')<>'string' or length(c->>'label') not between 1 and 80))))
  and (select count(distinct d->>'key') from jsonb_array_elements(p) d)=jsonb_array_length(p)
  and (select count(distinct c->>'key')=count(*) from jsonb_array_elements(p) d cross join lateral jsonb_array_elements(case when jsonb_typeof(d->'checks')='array' then d->'checks' else '[]'::jsonb end) c)
  and (select sum((d->>'weight')::numeric) from jsonb_array_elements(p) d)=100
$$;
alter table recording_rubric_versions
 add column manual jsonb not null default '[]' check(jsonb_typeof(manual)='array' and jsonb_array_length(manual)<=60),
 add column sources jsonb not null default '[]' check(jsonb_typeof(sources)='array' and jsonb_array_length(sources)<=40),
 add column sop_version_id uuid references recording_sop_versions(id);
comment on column recording_rubric_versions.manual is 'Steps the manager looks at, because a recording cannot show them: [{area,key,label,must,when,source}]. Never sent to the AI.';
comment on column recording_rubric_versions.sources is 'The documents of Ask Kiara this checklist was made from: [{document_id,version_id,title}].';

-- ---------------------------------------------------------------------------------------------
-- 2. The draft, one at a time
-- ---------------------------------------------------------------------------------------------
create table recording_checklist_drafts(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references tenants(id) on delete cascade,
 state text not null default 'making' check(state in ('making','ready','failed','used','dropped')),
 sources jsonb not null default '[]' check(jsonb_typeof(sources)='array' and jsonb_array_length(sources)<=40),
 areas jsonb not null default '[]' check(jsonb_typeof(areas)='array' and jsonb_array_length(areas)<=12),
 error_code text check(error_code ~ '^[a-z_]{1,64}$'),
 revision integer not null default 1,
 -- The versions written for a try; used again when nothing was changed since.
 rubric_version_id uuid references recording_rubric_versions(id), sop_version_id uuid references recording_sop_versions(id), snapshot_revision integer,
 created_by uuid not null references user_profiles(id), updated_by uuid not null references user_profiles(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index recording_checklist_one_open on recording_checklist_drafts(tenant_id) where state in ('making','ready','failed');
create table recording_checklist_trials(
 job_id uuid primary key references recording_analysis_jobs(id) on delete cascade,
 draft_id uuid not null references recording_checklist_drafts(id) on delete cascade,
 tenant_id uuid not null references tenants(id) on delete cascade,
 session_id uuid not null references recorder_sessions(id) on delete cascade,
 revision integer not null,
 result jsonb,
 created_at timestamptz not null default now()
);
create index recording_checklist_trials_draft on recording_checklist_trials(draft_id,created_at);
create index recording_checklist_trials_session on recording_checklist_trials(session_id);
do $$ declare t text; begin foreach t in array array['recording_checklist_drafts','recording_checklist_trials'] loop
 execute format('alter table %I enable row level security',t); execute format('revoke all on %I from public,anon,authenticated',t);
 execute format('create policy module_accessible on %I as restrictive for select to authenticated using (module_accessible(''sales_recording'',false))',t); end loop; end $$;

alter table recording_analysis_jobs drop constraint recording_analysis_jobs_reason_check;
alter table recording_analysis_jobs add constraint recording_analysis_jobs_reason_check check(reason in ('initial','reprocess','rescore','trial'));

-- ---------------------------------------------------------------------------------------------
-- 3. Reading the documents and comparing a sentence with them
-- ---------------------------------------------------------------------------------------------
create function recording_checklist_manager(a user_profiles) returns boolean language sql stable security definer set search_path=public as $$
 select a.user_role in ('super_admin','admin') and has_permission('recording.manage_rubric') and (not org_scope_enforced(a.tenant_id) or org_has_company_scope(a.id))
$$;
create function recording_checklist_actor() returns user_profiles language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); begin
 perform assert_feature_enabled('sales_recording.sop');
 if not recording_checklist_manager(a) then raise exception 'recording_rubric_denied' using errcode='42501'; end if;
 return a;
end $$;
-- The chunks of Ask Kiara leave out headings without text below them; the whole text has them.
create function recording_sop_text(p_version uuid) returns text language sql stable security definer set search_path=public as $$
 select coalesce(nullif(btrim(v.extracted_text),''),(select string_agg(concat_ws(E'\n',nullif(c.heading_path,''),c.content),E'\n\n' order by c.ordinal) from kiara_document_chunks c where c.version_id=v.id),'') from kiara_document_versions v where v.id=p_version
$$;
-- Letters and digits only, so that bullets, quotation marks and line ends make no difference.
create function recording_plain(p text) returns text language sql immutable parallel safe set search_path=pg_catalog as $$select regexp_replace(lower(coalesce(p,'')),'[^[:alnum:]]+','','g')$$;
create function recording_in_document(p_version uuid,p_text text) returns boolean language sql stable security definer set search_path=public as $$
 select length(recording_plain(p_text))>=8 and strpos(recording_plain(recording_sop_text(p_version)),recording_plain(p_text))>0
$$;
create function recording_checklist_documents() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); begin
 return coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'departments',to_jsonb(d.department_tags),'words',v.word_count,'updated_at',v.created_at,
   'in_use',exists(select 1 from recording_rubric_versions r,jsonb_array_elements(r.sources) s where r.tenant_id=a.tenant_id and r.status='active' and s->>'document_id'=d.id::text)) order by d.title,d.id)
  from kiara_documents d join kiara_document_versions v on v.id=d.active_version_id where d.tenant_id=a.tenant_id and d.status='active'
   and kiara_document_visible(a.user_role::text,kiara_actor_department_key(a),has_permission('assistant.manage_knowledge'),d.visibility,d.department_keys)),'[]'::jsonb);
end $$;

-- Areas and steps as people edit them. Returns what is wrong, or null.
create function recording_checklist_fault(p jsonb,p_sources jsonb) returns text language plpgsql stable security definer set search_path=public as $$
declare ar jsonb; st jsonb; total integer:=0; heard integer:=0; keys text[]:='{}'; labels text[]:='{}'; begin
 if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 12 then return 'areas'; end if;
 for ar in select value from jsonb_array_elements(p) loop
  if jsonb_typeof(ar)<>'object' or exists(select 1 from jsonb_object_keys(ar) k where k not in ('label','steps')) or jsonb_typeof(ar->'label') is distinct from 'string' or length(btrim(ar->>'label')) not between 1 and 80
   or lower(btrim(ar->>'label'))=any(labels) then return 'area_name'; end if;
  labels:=labels||lower(btrim(ar->>'label'));
  if jsonb_typeof(ar->'steps') is distinct from 'array' or jsonb_array_length(ar->'steps') not between 1 and 8 then return 'area_steps'; end if;
  for st in select value from jsonb_array_elements(ar->'steps') loop
   if jsonb_typeof(st)<>'object' or exists(select 1 from jsonb_object_keys(st) k where k not in ('key','label','must','how','when','source')) then return 'step'; end if;
   if coalesce(st->>'key','') !~ '^[a-z][a-z0-9_]{1,39}$' or st->>'key'=any(keys) then return 'step_key'; end if;
   if jsonb_typeof(st->'label') is distinct from 'string' or length(btrim(st->>'label')) not between 1 and 80 then return 'step_name'; end if;
   if jsonb_typeof(st->'must') is distinct from 'boolean' or coalesce(st->>'how','') not in ('recording','manager','none') or (jsonb_typeof(st->'when')='string' and length(btrim(st->>'when')) not between 1 and 200) or coalesce(jsonb_typeof(st->'when'),'null') not in ('null','string') then return 'step'; end if;
   if coalesce(jsonb_typeof(st->'source'),'null')<>'null' and not (recording_step_source_ok(st->'source') and exists(select 1 from jsonb_array_elements(p_sources) s where s->>'version_id'=st#>>'{source,version_id}' and s->>'document_id'=st#>>'{source,document_id}')
     and recording_in_document((st#>>'{source,version_id}')::uuid,st#>>'{source,text}')) then return 'step_source'; end if;
   keys:=keys||(st->>'key'); total:=total+1; heard:=heard+(st->>'how'='recording')::integer;
  end loop;
 end loop;
 return case when total>60 then 'too_many' when heard=0 then 'nothing_heard' end;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Making, changing and dropping the draft
-- ---------------------------------------------------------------------------------------------
create function recording_checklist_open(a user_profiles,p_draft uuid) returns recording_checklist_drafts language plpgsql security definer set search_path=public as $$
declare d recording_checklist_drafts; begin
 select * into d from recording_checklist_drafts where id=p_draft and tenant_id=a.tenant_id and state in ('making','ready','failed') for update;
 if d.id is null then raise exception 'recording_checklist_gone' using errcode='22023'; end if; return d;
end $$;
-- Called by the Edge Function sop-checklist as the person who pressed the button; the texts go there and nowhere else.
create function recording_checklist_start(p_document_ids uuid[]) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts; src jsonb; ids uuid[]:=array(select distinct x from unnest(p_document_ids) x where x is not null); texts jsonb; size bigint; begin
 if cardinality(ids) not between 1 and 40 then raise exception 'recording_checklist_choose' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(a.tenant_id::text,11));
 if exists(select 1 from recording_checklist_drafts where tenant_id=a.tenant_id and state='making' and created_at>now()-interval '8 minutes') then raise exception 'recording_checklist_busy' using errcode='22023'; end if;
 if (select count(*) from audit_logs where tenant_id=a.tenant_id and action='recording_checklist_started' and created_at>now()-interval '1 day')>=20 then raise exception 'recording_checklist_limit' using errcode='22023'; end if;
 select jsonb_agg(jsonb_build_object('document_id',x.id,'version_id',x.active_version_id,'title',x.title) order by x.title,x.id),jsonb_agg(jsonb_build_object('document_id',x.id,'version_id',x.active_version_id,'title',x.title,'text',x.t) order by x.title,x.id),sum(length(x.t))
  into src,texts,size from (select k.id,k.active_version_id,k.title,recording_sop_text(k.active_version_id) t from kiara_documents k where k.id=any(ids) and k.tenant_id=a.tenant_id and k.status='active'
   and kiara_document_visible(a.user_role::text,kiara_actor_department_key(a),has_permission('assistant.manage_knowledge'),k.visibility,k.department_keys)) x;
 if coalesce(jsonb_array_length(src),0)<>cardinality(ids) then raise exception 'recording_checklist_document_gone' using errcode='22023'; end if;
 if size>400000 then raise exception 'recording_checklist_too_long' using errcode='22023'; end if;
 update recording_checklist_drafts set state='dropped',updated_by=a.id,updated_at=now() where tenant_id=a.tenant_id and state in ('making','ready','failed');
 insert into recording_checklist_drafts(tenant_id,sources,created_by,updated_by) values(a.tenant_id,src,a.id,a.id) returning * into d;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_checklist_started','sales_recording',d.id,jsonb_build_object('documents',src));
 return jsonb_build_object('draft_id',d.id,'documents',texts);
end $$;
-- What the AI proposed. A step whose sentence is not in the document is left out, never repaired.
create function recording_checklist_made(p_draft_id uuid,p_areas jsonb,p_error text default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts:=recording_checklist_open(a,p_draft_id); kept jsonb; n integer; m integer; fault text; begin
 if d.state<>'making' or d.created_by<>a.id then raise exception 'recording_checklist_gone' using errcode='22023'; end if;
 if p_error is null then
  if jsonb_typeof(p_areas) is distinct from 'array' then raise exception 'recording_checklist_invalid' using errcode='22023'; end if;
  select count(*) into n from jsonb_array_elements(p_areas) x,jsonb_array_elements(case when jsonb_typeof(x->'steps')='array' then x->'steps' else '[]'::jsonb end);
  select coalesce(jsonb_agg(jsonb_build_object('label',q.label,'steps',q.steps) order by q.o),'[]'::jsonb) into kept from (
   select x.o,x.v->>'label' label,jsonb_agg(s.v order by s.o) steps from jsonb_array_elements(p_areas) with ordinality x(v,o) cross join lateral jsonb_array_elements(case when jsonb_typeof(x.v->'steps')='array' then x.v->'steps' else '[]'::jsonb end) with ordinality s(v,o)
   where recording_step_source_ok(s.v->'source') and exists(select 1 from jsonb_array_elements(d.sources) k where k->>'version_id'=s.v#>>'{source,version_id}' and k->>'document_id'=s.v#>>'{source,document_id}')
    and recording_in_document((s.v#>>'{source,version_id}')::uuid,s.v#>>'{source,text}') group by x.o,x.v->>'label') q;
  select count(*) into m from jsonb_array_elements(kept) x,jsonb_array_elements(x->'steps'); fault:=recording_checklist_fault(kept,d.sources);
 end if;
 update recording_checklist_drafts set state=case when p_error is null and fault is null then 'ready' else 'failed' end,areas=case when fault is null then coalesce(kept,'[]') else '[]' end,
  error_code=case when p_error is not null then case when p_error ~ '^[a-z_]{1,64}$' then p_error else 'failed' end when fault is not null then 'not_usable' end,updated_at=now() where id=d.id returning * into d;
 return jsonb_build_object('state',d.state,'steps',coalesce(m,0),'left_out',coalesce(n-m,0));
end $$;
create function recording_checklist_save(p_draft_id uuid,p_revision integer,p_areas jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts:=recording_checklist_open(a,p_draft_id); fault text; begin
 if d.state<>'ready' then raise exception 'recording_checklist_gone' using errcode='22023'; end if;
 if d.revision<>p_revision then raise exception 'recording_checklist_changed' using errcode='PT409'; end if;
 fault:=recording_checklist_fault(p_areas,d.sources); if fault is not null then raise exception 'recording_checklist_invalid: %',fault using errcode='22023'; end if;
 update recording_checklist_drafts set areas=p_areas,revision=revision+1,updated_by=a.id,updated_at=now() where id=d.id returning * into d;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_checklist_saved','sales_recording',d.id,jsonb_build_object('revision',d.revision,'areas',d.areas));
 return d.revision;
end $$;
create function recording_checklist_drop(p_draft_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts:=recording_checklist_open(a,p_draft_id); begin
 update recording_checklist_drafts set state='dropped',updated_by=a.id,updated_at=now() where id=d.id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_checklist_dropped','sales_recording',d.id,'{}');
end $$;
-- The checklist of a version as areas: what is heard and what the manager looks at, together.
create function recording_checklist_areas(r recording_rubric_versions) returns jsonb language sql stable security definer set search_path=public as $$
 with s as (select d.o area_o,d.v->>'label' area,0 kind,c.o,jsonb_build_object('key',c.v->>'key','label',c.v->>'label','must',coalesce((c.v->>'must')::boolean,false),'how','recording','when',c.v->'when','source',c.v->'source') step
   from jsonb_array_elements(r.dimensions) with ordinality d(v,o) cross join lateral jsonb_array_elements(coalesce(d.v->'checks','[]'::jsonb)) with ordinality c(v,o)
  union all select coalesce((select d.o from jsonb_array_elements(r.dimensions) with ordinality d(v,o) where d.v->>'label'=m.v->>'area'),100+(select min(y.o) from jsonb_array_elements(r.manual) with ordinality y(v,o) where y.v->>'area'=m.v->>'area')),m.v->>'area',1,m.o,
    jsonb_build_object('key',m.v->>'key','label',m.v->>'label','must',coalesce((m.v->>'must')::boolean,false),'how','manager','when',m.v->'when','source',m.v->'source') from jsonb_array_elements(r.manual) with ordinality m(v,o))
 select coalesce(jsonb_agg(jsonb_build_object('label',area,'steps',steps) order by area_o),'[]'::jsonb) from (select area_o,area,jsonb_agg(step order by kind,o) steps from s group by area_o,area) x
$$;
create function recording_checklist_copy() returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); r recording_rubric_versions:=recording_active_rubric(a.tenant_id); d recording_checklist_drafts; begin
 perform pg_advisory_xact_lock(hashtextextended(a.tenant_id::text,11));
 if exists(select 1 from recording_checklist_drafts where tenant_id=a.tenant_id and state='ready') then raise exception 'recording_checklist_draft_open' using errcode='22023'; end if;
 if exists(select 1 from recording_checklist_drafts where tenant_id=a.tenant_id and state='making' and created_at>now()-interval '8 minutes') then raise exception 'recording_checklist_busy' using errcode='22023'; end if;
 update recording_checklist_drafts set state='dropped',updated_at=now() where tenant_id=a.tenant_id and state in ('making','failed');
 insert into recording_checklist_drafts(tenant_id,state,sources,areas,created_by,updated_by) values(a.tenant_id,'ready',r.sources,recording_checklist_areas(r),a.id,a.id) returning * into d;
 return d.id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Trying it, and using it
-- ---------------------------------------------------------------------------------------------
-- One score version and one SOP version from the draft. A must counts twice; the areas' shares add up to 100.
create function recording_checklist_snapshot(a user_profiles,p_draft uuid) returns recording_checklist_drafts language plpgsql security definer set search_path=public as $$
declare d recording_checklist_drafts; dims jsonb; man jsonb; cl jsonb; r recording_rubric_versions; sv recording_sop_versions; fault text; w_min numeric; begin
 select * into d from recording_checklist_drafts where id=p_draft;
 if d.snapshot_revision=d.revision then return d; end if;
 fault:=recording_checklist_fault(d.areas,d.sources); if fault is not null then raise exception 'recording_checklist_invalid: %',fault using errcode='22023'; end if;
 with st as (select ar.o area_o,btrim(ar.v->>'label') area,s.o,s.v from jsonb_array_elements(d.areas) with ordinality ar(v,o) cross join lateral jsonb_array_elements(ar.v->'steps') with ordinality s(v,o)),
  ar as (select area_o,area,sum(case when (v->>'must')::boolean then 2 else 1 end) points,jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key',v->>'key','label',btrim(v->>'label'),'must',(v->>'must')::boolean,'when',v->'when','source',v->'source')) order by o) checks from st where v->>'how'='recording' group by 1,2),
  share as (select ar.*,1+floor((100-count(*) over())*points/sum(points) over()) base,((100-count(*) over())*points/sum(points) over())-floor((100-count(*) over())*points/sum(points) over()) rest from ar),
  w as (select share.*,base+(row_number() over(order by rest desc,area_o)<=100-sum(base) over())::integer weight from share)
 select jsonb_agg(jsonb_build_object('key','area_'||area_o,'label',area,'weight',weight,'checks',checks) order by area_o) into dims from w;
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('area',btrim(ar.v->>'label'),'key',s.v->>'key','label',btrim(s.v->>'label'),'must',(s.v->>'must')::boolean,'when',s.v->'when','source',s.v->'source')) order by ar.o,s.o),'[]'::jsonb) into man
  from jsonb_array_elements(d.areas) with ordinality ar(v,o) cross join lateral jsonb_array_elements(ar.v->'steps') with ordinality s(v,o) where s.v->>'how'='manager';
 select jsonb_agg(jsonb_build_object('clause_id','S'||n,'topic','sales_script','title',title,'text',txt) order by n) into cl from (select row_number() over(order by min(o)) n,title,txt from (
   select (ar.o*100+s.o) o,s.v#>>'{source,title}' title,s.v#>>'{source,text}' txt from jsonb_array_elements(d.areas) with ordinality ar(v,o) cross join lateral jsonb_array_elements(ar.v->'steps') with ordinality s(v,o)
    where s.v->>'how'='recording' and jsonb_typeof(s.v->'source')='object') z group by title,txt) y;
 perform pg_advisory_xact_lock(hashtextextended(a.tenant_id::text,9)); perform pg_advisory_xact_lock(hashtextextended(a.tenant_id::text,10));
 if cl is not null then
  insert into recording_sop_versions(tenant_id,version,title,clauses,content_sha256,created_by) values(a.tenant_id,coalesce((select max(version) from recording_sop_versions where tenant_id=a.tenant_id),0)+1,
   'Checklist from '||jsonb_array_length(d.sources)||' documents',cl,encode(sha256(convert_to(cl::text,'UTF8')),'hex'),d.updated_by) returning * into sv;
 end if;
 select min_assessed_weight into w_min from recording_rubric_versions where tenant_id=a.tenant_id and status='active';
 insert into recording_rubric_versions(tenant_id,version,name,dimensions,min_assessed_weight,created_by,manual,sources,sop_version_id)
  values(a.tenant_id,coalesce((select max(version) from recording_rubric_versions where tenant_id=a.tenant_id),0)+1,'SOP checklist',dims,coalesce(w_min,50),d.updated_by,man,d.sources,sv.id) returning * into r;
 update recording_checklist_drafts set rubric_version_id=r.id,sop_version_id=sv.id,snapshot_revision=revision where id=d.id returning * into d;
 return d;
end $$;
create function recording_checklist_try(p_draft_id uuid,p_revision integer,p_session_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts:=recording_checklist_open(a,p_draft_id); s recorder_sessions; one uuid; rev uuid; j recording_analysis_jobs; begin
 if d.state<>'ready' then raise exception 'recording_checklist_gone' using errcode='22023'; end if;
 if d.revision<>p_revision then raise exception 'recording_checklist_changed' using errcode='PT409'; end if;
 if cardinality(array(select distinct x from unnest(p_session_ids) x)) is distinct from cardinality(p_session_ids) or cardinality(p_session_ids) not between 1 and 3 then raise exception 'recording_checklist_choose' using errcode='22023'; end if;
 if not coalesce((select analysis_enabled from recorder_config where tenant_id=a.tenant_id),false) then raise exception 'recording_analysis_disabled' using errcode='42501'; end if;
 if (select count(*) from recording_checklist_trials where tenant_id=a.tenant_id and created_at>now()-interval '1 day')>=30 then raise exception 'recording_checklist_limit' using errcode='22023'; end if;
 d:=recording_checklist_snapshot(a,d.id);
 foreach one in array p_session_ids loop
  s:=recording_session_for_review(one); select id into rev from recording_transcript_revisions where session_id=s.id order by revision desc limit 1;
  if rev is null then raise exception 'recording_revision_not_found' using errcode='22023'; end if;
  j:=recording_enqueue_analysis(s,rev,d.rubric_version_id,d.sop_version_id,'trial-v1','trial',a.id,null);
  insert into recording_checklist_trials(job_id,draft_id,tenant_id,session_id,revision) values(j.id,d.id,a.tenant_id,s.id,d.revision) on conflict do nothing;
 end loop;
end $$;
create function recording_checklist_use(p_draft_id uuid,p_revision integer) returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_checklist_actor(); d recording_checklist_drafts:=recording_checklist_open(a,p_draft_id); old_id uuid; r recording_rubric_versions; begin
 if d.state<>'ready' then raise exception 'recording_checklist_gone' using errcode='22023'; end if;
 if d.revision<>p_revision then raise exception 'recording_checklist_changed' using errcode='PT409'; end if;
 -- The rule for SOP versions since 0379: a second person, unless the Super Admin approves.
 if a.id in (d.created_by,d.updated_by) and a.user_role<>'super_admin' then raise exception 'recording_sop_needs_second_reviewer' using errcode='42501'; end if;
 d:=recording_checklist_snapshot(a,d.id);
 update recording_sop_versions set status='retired' where tenant_id=a.tenant_id and status='approved';
 update recording_sop_versions set status='approved',approved_by=a.id,approved_at=now() where id=d.sop_version_id;
 update recording_rubric_versions set status='retired' where tenant_id=a.tenant_id and status='active' returning id into old_id;
 update recording_rubric_versions set status='active',activated_by=a.id,activated_at=now() where id=d.rubric_version_id returning * into r;
 update recording_checklist_drafts set state='used',updated_at=now() where id=d.id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value) values(a.tenant_id,a.id,'recording_checklist_used','sales_recording',r.id,jsonb_build_object('retired_rubric_version_id',old_id),
  jsonb_build_object('version',r.version,'sop_version_id',d.sop_version_id,'documents',d.sources));
 return r.version;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. The page
-- ---------------------------------------------------------------------------------------------
create function recording_checklist_page() returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); manages boolean; r recording_rubric_versions; d recording_checklist_drafts; begin
 perform assert_feature_enabled('sales_recording.sop'); manages:=recording_checklist_manager(a); r:=recording_active_rubric(a.tenant_id);
 if manages then select * into d from recording_checklist_drafts where tenant_id=a.tenant_id and state in ('making','ready','failed'); end if;
 return jsonb_build_object('can_manage',manages,'can_use',manages and (a.user_role='super_admin' or d.id is null or a.id not in (d.created_by,d.updated_by)),
  'active',jsonb_build_object('version',r.version,'since',r.activated_at,'areas',recording_checklist_areas(r),'sources',coalesce((select jsonb_agg(jsonb_build_object('title',s->>'title','newer',k.active_version_id is distinct from (s->>'version_id')::uuid and k.status='active','gone',k.id is null or k.status<>'active') order by s->>'title')
    from jsonb_array_elements(r.sources) s left join kiara_documents k on k.id=(s->>'document_id')::uuid and k.tenant_id=a.tenant_id),'[]'::jsonb)),
  'draft',case when d.id is not null then jsonb_build_object('id',d.id,'revision',d.revision,'state',case when d.state='making' and d.created_at<now()-interval '8 minutes' then 'failed' else d.state end,
    'error',case when d.state='making' and d.created_at<now()-interval '8 minutes' then 'timeout' else d.error_code end,'sources',d.sources,'areas',d.areas,
    'trials',coalesce((select jsonb_agg(jsonb_build_object('session_id',t.session_id,'state',j.state,'current',t.revision=d.revision,'result',t.result,'title',(select f.title from recording_session_facts f where f.session_id=t.session_id),
       'employee_name',(select u.employee_name from recorder_sessions s join user_profiles u on u.id=s.employee_id where s.id=t.session_id),'recorded_at',(select created_at from recorder_sessions where id=t.session_id)) order by t.created_at desc)
      from (select * from recording_checklist_trials where draft_id=d.id order by created_at desc limit 9) t join recording_analysis_jobs j on j.id=t.job_id),'[]'::jsonb)) end);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 7. The review: a try is kept apart, and the AI gets only what it needs
-- ---------------------------------------------------------------------------------------------
create function pg_temp.patch_0692(p_function text,p_changes text[][],p_all boolean default false) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function::regprocedure),E'\r',''); i integer; n integer; begin
 for i in 1..array_length(p_changes,1) loop
  p_changes[i][1]:=replace(p_changes[i][1],E'\r',''); p_changes[i][2]:=replace(p_changes[i][2],E'\r','');
  n:=(length(d)-length(replace(d,p_changes[i][1],'')))/length(p_changes[i][1]);
  if n=0 or (n>1 and not p_all) then raise exception '0692: % matches in % for %',n,p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;
create function recording_rubric_for_model(p jsonb) returns jsonb language sql immutable set search_path=pg_catalog as $$
 select jsonb_agg(case when jsonb_typeof(d->'checks')='array' then jsonb_set(d,'{checks}',coalesce((select jsonb_agg(c-'source' order by o) from jsonb_array_elements(d->'checks') with ordinality x(c,o)),'[]'::jsonb)) else d end order by n) from jsonb_array_elements(p) with ordinality y(d,n)
$$;
select pg_temp.patch_0692('recording_analysis_ingest(text,jsonb)',array[
 ['''dimensions'',r.dimensions,''min_assessed_weight''','''dimensions'',recording_rubric_for_model(r.dimensions),''min_assessed_weight'''],
 ['  select id into prior from recording_analyses where session_id=j.session_id order by created_at desc,id limit 1;','  -- Trying a draft checklist (0692): shown to whoever tries it, never part of the chat, a report or a score.
  if j.reason=''trial'' then
   update recording_checklist_trials set result=jsonb_build_object(''status'',st,''checks'',coalesce(res->''output''->''checks'',''[]''::jsonb)) where job_id=j.id;
   update recording_analysis_jobs set state=''done'',lease_token=null,lease_until=null,worker_id=null,error_code=null,finished_at=now(),updated_at=now() where id=j.id;
   return jsonb_build_object(''accepted'',true,''analysis_id'',null,''status'',st,''status_reasons'',to_jsonb(reasons),''raw_total'',null);
  end if;
  select id into prior from recording_analyses where session_id=j.session_id order by created_at desc,id limit 1;']]);
select pg_temp.patch_0692('recording_session_stage(recorder_sessions)',array[['j.session_id=s.id and j.state in','j.session_id=s.id and j.reason<>''trial'' and j.state in']]);
select pg_temp.patch_0692('recording_analysis_snapshot(uuid,uuid)',array[['from recording_analysis_jobs j where j.session_id=s.id)','from recording_analysis_jobs j where j.session_id=s.id and j.reason<>''trial'')']]);
-- A version and what it was made from never change.
select pg_temp.patch_0692('recording_immutable()',array[['(new.dimensions,new.name,new.min_assessed_weight,new.version,new.tenant_id) is not distinct from (old.dimensions,old.name,old.min_assessed_weight,old.version,old.tenant_id)',
 '(new.dimensions,new.name,new.min_assessed_weight,new.version,new.tenant_id,new.manual,new.sources,new.sop_version_id) is not distinct from (old.dimensions,old.name,old.min_assessed_weight,old.version,old.tenant_id,old.manual,old.sources,old.sop_version_id)']]);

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
    ('fms_builder.data_migration', 'fms_builder'),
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
    ('sales_recording.sop', 'sales_recording'),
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

do $$ declare f regprocedure; begin for f in select oid from pg_proc where pronamespace='public'::regnamespace and proname in ('recording_step_source_ok','recording_checklist_manager','recording_checklist_actor','recording_sop_text','recording_plain','recording_in_document','recording_checklist_documents',
  'recording_checklist_fault','recording_checklist_open','recording_checklist_start','recording_checklist_made','recording_checklist_save','recording_checklist_drop','recording_checklist_areas','recording_checklist_copy','recording_checklist_snapshot','recording_checklist_try','recording_checklist_use','recording_checklist_page','recording_rubric_for_model') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f); end loop; end $$;
grant execute on function recording_checklist_page(),recording_checklist_documents(),recording_checklist_start(uuid[]),recording_checklist_made(uuid,jsonb,text),recording_checklist_save(uuid,integer,jsonb),recording_checklist_drop(uuid),recording_checklist_copy(),
 recording_checklist_try(uuid,integer,uuid[]),recording_checklist_use(uuid,integer) to authenticated;
