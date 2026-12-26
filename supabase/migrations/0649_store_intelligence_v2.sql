-- Store Intelligence, second version (owner request 2026-12-26): the screens of the JinnAI reference, simpler, on
-- the recording pipeline that is already here (0377-0389).
--
-- * Outcome. The old CRM that confirmed purchases was removed in 0443, so "confirmed conversion" could only ever say
--   "no data". Every conversation now has one outcome: Converted, Follow up or Lost. The AI suggests it from what was
--   said; the salesperson or a manager can set it, and what a person sets always wins. Conversion = converted / known.
-- * Analysis output v2. Optional keys only, so an analysis written by the older worker is still accepted: title, tip,
--   customer (visit, buying for, occasion, how found: never age, gender or another sensitive trait), preferences,
--   customer_questions, checks (star-rated steps under each rubric area) and channel / timing on a next action.
-- * Action items: every suggested next action with its task, or ticked off without one.
-- * Delete: text, scores and notes go at once; the worker erases the audio files and then their receipts.
-- * Devices: a name, and the battery level when the phone reports it.
-- * Retention fix. A follow-up made from a conversation kept a foreign key to its analysis, so the retention job would
--   have failed for the whole company once such a conversation expired. The id stays; the constraint goes.
-- Docs: docs/REPORTS.md "Store Intelligence analytics", docs/RECORDING_PILOT.md, docs/STORE_INTELLIGENCE_ACTIVATION_RUNBOOK.md.
set search_path=public,extensions;

-- permission-catalog:begin
insert into permission_catalog(key,kind,page_id,default_roles,sort_order) values
('recording.delete', 'action', null, '{super_admin}', 1206),
('recording.download_audio', 'action', null, '{super_admin}', 1207);
-- permission-catalog:end

-- ---------------------------------------------------------------------------------------------
-- 1. Rubric: each area may list the steps (checks) it is judged on.
-- ---------------------------------------------------------------------------------------------
create or replace function recording_valid_rubric_dimensions(p jsonb) returns boolean language sql immutable set search_path=pg_catalog as $$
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
     or exists(select 1 from jsonb_object_keys(c) k where k not in ('key','label'))
     or jsonb_typeof(c->'key')<>'string' or (c->>'key') !~ '^[a-z][a-z0-9_]{1,39}$' or jsonb_typeof(c->'label')<>'string' or length(c->>'label') not between 1 and 80))))
  and (select count(distinct d->>'key') from jsonb_array_elements(p) d)=jsonb_array_length(p)
  and (select count(distinct c->>'key')=count(*) from jsonb_array_elements(p) d cross join lateral jsonb_array_elements(case when jsonb_typeof(d->'checks')='array' then d->'checks' else '[]'::jsonb end) c)
  and (select sum((d->>'weight')::numeric) from jsonb_array_elements(p) d)=100
$$;

create or replace function recording_default_rubric_dimensions() returns jsonb language sql immutable set search_path=pg_catalog as $$
 select '[
  {"key":"greeting_sop","label":"Greeting & SOP","weight":15,"description":"Welcome, introduction, hospitality and the MK Jewels opening steps.","checks":[{"key":"warm_greeting","label":"Warm greeting at the start"},{"key":"brand_intro","label":"Introduced self and MK Jewels"},{"key":"hospitality","label":"Offered water or seating"},{"key":"farewell","label":"Polite goodbye"}]},
  {"key":"product_knowledge","label":"Product Knowledge","weight":20,"description":"Accurate gold, diamond, purity, certification, making-charge and design facts.","checks":[{"key":"design_explained","label":"Explained the design and where to wear it"},{"key":"craftsmanship","label":"Explained how it is made"},{"key":"purity","label":"Explained gold karat and diamond quality"},{"key":"certification","label":"Explained hallmark and certificate"}]},
  {"key":"needs_discovery","label":"Needs Discovery & Listening","weight":15,"description":"Asks about occasion, budget, preferences and listens before recommending.","checks":[{"key":"occasion_asked","label":"Asked the occasion and who it is for"},{"key":"budget_asked","label":"Asked the budget"},{"key":"listening","label":"Listened before recommending"}]},
  {"key":"objection_handling","label":"Objection Handling","weight":15,"description":"Responds to clear customer resistance. Not applicable when no objection was raised.","checks":[{"key":"concern_acknowledged","label":"Acknowledged the concern"},{"key":"concern_answered","label":"Answered it with facts"}]},
  {"key":"pricing_value","label":"Pricing & Value Communication","weight":10,"description":"Explains price, making charges, exchange and value transparently. A price question is not an objection.","checks":[{"key":"price_breakup","label":"Explained price and making charges"},{"key":"exchange_buyback","label":"Explained exchange and buyback"},{"key":"value_first","label":"Showed value before a discount"}]},
  {"key":"closing_follow_up","label":"Closing & Follow-up","weight":15,"description":"Moves toward a decision or agrees a concrete next step.","checks":[{"key":"asked_to_buy","label":"Asked for the decision"},{"key":"next_step","label":"Agreed a next step"},{"key":"contact_taken","label":"Took contact details"}]},
  {"key":"personalization_empathy","label":"Personalization & Empathy","weight":10,"description":"Adapts to the customer; a different but working style is not a failure.","checks":[{"key":"asked_name","label":"Asked and used the customer name"},{"key":"options_fit","label":"Showed options that fit the need"},{"key":"matching_piece","label":"Suggested a matching piece"}]}
 ]'::jsonb
$$;
create or replace function recording_active_rubric(p_tenant uuid) returns recording_rubric_versions language plpgsql security definer set search_path=public as $$
declare r recording_rubric_versions; begin
 select * into r from recording_rubric_versions where tenant_id=p_tenant and status='active';
 if r.id is null and not exists(select 1 from recording_rubric_versions where tenant_id=p_tenant) then
  insert into recording_rubric_versions(tenant_id,version,status,name,dimensions,activated_at) values(p_tenant,1,'active','MK Sales Score',recording_default_rubric_dimensions(),now()) on conflict do nothing;
  select * into r from recording_rubric_versions where tenant_id=p_tenant and status='active';
 end if;
 return r;
end $$;
-- A company still on the untouched v1 moves to v2 at once when nothing was ever scored with it; otherwise v2 waits as a
-- draft for someone to activate it in Settings.
do $$ declare t record; fresh boolean; begin
 for t in select r.* from recording_rubric_versions r where r.status='active' and r.version=1 and r.created_by is null
   and not exists(select 1 from recording_rubric_versions x where x.tenant_id=r.tenant_id and x.version>1) loop
  fresh:=not exists(select 1 from recording_analyses a where a.tenant_id=t.tenant_id);
  if fresh then update recording_rubric_versions set status='retired' where id=t.id; end if;
  insert into recording_rubric_versions(tenant_id,version,status,name,dimensions,min_assessed_weight,activated_at)
   values(t.tenant_id,2,case when fresh then 'active' else 'draft' end,'MK Sales Score v2',recording_default_rubric_dimensions(),t.min_assessed_weight,case when fresh then now() end);
 end loop; end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Analysis output v2: the older keys stay required, the new ones are optional and checked when present.
-- ---------------------------------------------------------------------------------------------
create function recording_text_ok(p jsonb,p_max integer) returns boolean language sql immutable set search_path=pg_catalog as $$
 select coalesce(jsonb_typeof(p)='string' and length(btrim(p#>>'{}'))>0 and length(p#>>'{}')<=p_max,false)
$$;
-- One stated fact about the visit from a fixed list, with the words that show it.
create function recording_choice_ok(p_revision uuid,p jsonb,p_values text[]) returns boolean language sql stable security definer set search_path=public as $$
 select coalesce(jsonb_typeof(p)='null' or (recording_keys_ok(p,array['value','text','evidence'],array['value','text','evidence']) and (p->>'value')=any(p_values)
  and recording_text_ok(p->'text',160) and recording_evidence_ok(p_revision,p->'evidence',1,3)),false)
$$;
create function recording_output_v2_ok(p_revision uuid,o jsonb) returns boolean language plpgsql stable security definer set search_path=public as $$
declare c jsonb:=o->'customer'; begin
 if (o ? 'title' and not recording_text_ok(o->'title',80)) or (o ? 'tip' and not recording_text_ok(o->'tip',400)) then return false; end if;
 if o ? 'customer' and not (recording_keys_ok(c,array['visit','buying_for','occasion','how_found'],array['visit','buying_for','occasion','how_found'])
   and recording_choice_ok(p_revision,c->'visit',array['first_visit','returning'])
   and recording_choice_ok(p_revision,c->'buying_for',array['self','partner','family','gift','other'])
   and recording_choice_ok(p_revision,c->'occasion',array['wedding','engagement','anniversary','birthday','festival','baby','daily_wear','investment','other'])
   and recording_choice_ok(p_revision,c->'how_found',array['walked_by','referral','existing_customer','social_media','online_search','advertisement','event','other'])) then return false; end if;
 if o ? 'preferences' and not recording_claims_ok(p_revision,o->'preferences',0,8) then return false; end if;
 if o ? 'customer_questions' and not recording_claims_ok(p_revision,o->'customer_questions',0,10) then return false; end if;
 if o ? 'checks' and (jsonb_typeof(o->'checks')<>'array' or jsonb_array_length(o->'checks')>60
  or (select count(distinct x->>'key') from jsonb_array_elements(o->'checks') x)<>jsonb_array_length(o->'checks')
  or exists(select 1 from jsonb_array_elements(o->'checks') x where coalesce(not recording_keys_ok(x,array['area','key','label','rating','gap','coach','evidence'],array['area','key','label','rating','gap','coach','evidence'])
   or (x->>'area') !~ '^[a-z][a-z0-9_]{1,39}$' or (x->>'key') !~ '^[a-z][a-z0-9_]{1,39}$' or not recording_text_ok(x->'label',80)
   -- No rating = the step did not apply or could not be heard. A missed step (rated low) often has nothing to quote.
   or not (jsonb_typeof(x->'rating')='null' or (jsonb_typeof(x->'rating')='number' and (x->>'rating')::numeric=trunc((x->>'rating')::numeric) and (x->>'rating')::numeric between 0 and 10))
   or not (jsonb_typeof(x->'gap')='null' or recording_text_ok(x->'gap',300)) or not (jsonb_typeof(x->'coach')='null' or recording_text_ok(x->'coach',300))
   or not recording_evidence_ok(p_revision,x->'evidence',0,3),true))) then return false; end if;
 return true;
end $$;

create or replace function recording_output_ok(p_revision uuid, o jsonb, p_sop recording_sop_versions) returns boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
as $$
declare k text; sig jsonb; begin
 if not recording_keys_ok(o,array['summary','key_points','product_interests','customer_requirements','customer_concerns','competitor_mentions','purchase_blockers','coaching_strengths','coaching_gaps','coaching_interventions','next_best_actions','signals','policy_findings','analyzer_confidence',
   'title','tip','customer','preferences','customer_questions','checks'],
   array['summary','key_points','product_interests','customer_requirements','customer_concerns','competitor_mentions','purchase_blockers','coaching_strengths','coaching_gaps','coaching_interventions','next_best_actions','signals','policy_findings','analyzer_confidence']) then return false; end if;
 if jsonb_typeof(o->'summary')<>'string' or length(o->>'summary') not between 1 and 600 then return false; end if;
 if jsonb_typeof(o->'analyzer_confidence')<>'number' or (o->>'analyzer_confidence')::numeric not between 0 and 1 then return false; end if;
 if not (recording_claims_ok(p_revision,o->'key_points',3,5) and recording_claims_ok(p_revision,o->'product_interests',0,10) and recording_claims_ok(p_revision,o->'customer_concerns',0,10)
  and recording_claims_ok(p_revision,o->'competitor_mentions',0,10) and recording_claims_ok(p_revision,o->'purchase_blockers',0,10)
  and recording_claims_ok(p_revision,o->'coaching_strengths',0,5) and recording_claims_ok(p_revision,o->'coaching_gaps',0,5)) then return false; end if;
 if not recording_keys_ok(o->'customer_requirements',array['budget','occasion','requirements'],array['budget','occasion','requirements'])
  or not recording_claims_ok(p_revision,o->'customer_requirements'->'requirements',0,10)
  or not (jsonb_typeof(o->'customer_requirements'->'budget')='null' or recording_claims_ok(p_revision,jsonb_build_array(o->'customer_requirements'->'budget'),1,1))
  or not (jsonb_typeof(o->'customer_requirements'->'occasion')='null' or recording_claims_ok(p_revision,jsonb_build_array(o->'customer_requirements'->'occasion'),1,1)) then return false; end if;
 if jsonb_typeof(o->'coaching_interventions')<>'array' or jsonb_array_length(o->'coaching_interventions') not between 1 and 3
  or exists(select 1 from jsonb_array_elements(o->'coaching_interventions') x where not recording_keys_ok(x,array['text','reason','evidence'],array['text','reason','evidence'])
   or jsonb_typeof(x->'text')<>'string' or length(x->>'text') not between 1 and 400 or jsonb_typeof(x->'reason')<>'string' or length(x->>'reason') not between 1 and 400
   or not recording_evidence_ok(p_revision,x->'evidence',1,5)) then return false; end if;
 if jsonb_typeof(o->'next_best_actions')<>'array' or jsonb_array_length(o->'next_best_actions')>5
  or exists(select 1 from jsonb_array_elements(o->'next_best_actions') x where not recording_keys_ok(x,array['action','reason','evidence','channel','timing'],array['action','reason','evidence'])
   or (x ? 'channel' and coalesce(x->>'channel','') not in ('call','whatsapp','visit','other')) or (x ? 'timing' and coalesce(x->>'timing','') not in ('today','this_week','later'))
   or jsonb_typeof(x->'action')<>'string' or length(x->>'action') not between 1 and 300 or jsonb_typeof(x->'reason')<>'string' or length(x->>'reason') not between 1 and 400
   or not recording_evidence_ok(p_revision,x->'evidence',1,5)) then return false; end if;
 sig:=o->'signals';
 if not recording_keys_ok(sig,array['objection','price_concern','stock_gap','competitor_mention','customer_questions','conversion_signal','next_step','drop_off','upsell_opportunity','sales_outcome'],
   array['objection','price_concern','stock_gap','competitor_mention','customer_questions','conversion_signal','next_step','drop_off','upsell_opportunity','sales_outcome']) then return false; end if;
 foreach k in array array['objection','price_concern','stock_gap','competitor_mention','customer_questions','conversion_signal','next_step','drop_off','upsell_opportunity'] loop
  if not recording_keys_ok(sig->k,array['detected','confidence','reason','evidence'],array['detected','confidence','reason','evidence'])
   or jsonb_typeof(sig->k->'detected')<>'boolean' or jsonb_typeof(sig->k->'confidence')<>'number' or (sig->k->>'confidence')::numeric not between 0 and 1
   or jsonb_typeof(sig->k->'reason')<>'string' or length(sig->k->>'reason') not between 1 and 300
   or not recording_evidence_ok(p_revision,sig->k->'evidence',case when (sig->k->>'detected')::boolean then 1 else 0 end,5) then return false; end if;
 end loop;
 if not recording_keys_ok(sig->'sales_outcome',array['value','confidence','reason','evidence'],array['value','confidence','reason','evidence'])
  or (sig->'sales_outcome'->>'value') not in ('unknown','enquiry','follow_up','reported_purchase','no_purchase')
  or jsonb_typeof(sig->'sales_outcome'->'confidence')<>'number' or (sig->'sales_outcome'->>'confidence')::numeric not between 0 and 1
  or jsonb_typeof(sig->'sales_outcome'->'reason')<>'string' or length(sig->'sales_outcome'->>'reason') not between 1 and 300
  or not recording_evidence_ok(p_revision,sig->'sales_outcome'->'evidence',case when sig->'sales_outcome'->>'value'='unknown' then 0 else 1 end,5) then return false; end if;
 if jsonb_typeof(o->'policy_findings')<>'array' or jsonb_array_length(o->'policy_findings')>10 then return false; end if;
 if jsonb_array_length(o->'policy_findings')>0 and p_sop.id is null then return false; end if;
 if exists(select 1 from jsonb_array_elements(o->'policy_findings') f where not recording_keys_ok(f,array['severity','clause_id','statement','evidence'],array['severity','clause_id','statement','evidence'])
   or (f->>'severity') not in ('low','medium','high') or jsonb_typeof(f->'statement')<>'string' or length(f->>'statement') not between 1 and 400
   or not exists(select 1 from jsonb_array_elements(p_sop.clauses) c where c->>'clause_id'=f->>'clause_id')
   or not recording_evidence_ok(p_revision,f->'evidence',1,5)
   -- HIGH needs concrete contradictory words from a verified employee speaker.
   or (f->>'severity'='high' and exists(select 1 from jsonb_array_elements(f->'evidence') e where not exists(
     select 1 from recording_transcript_segments g where g.revision_id=p_revision and g.segment_id=(e->>'segment_id')::uuid and g.speaker='employee')))) then return false; end if;
 return recording_output_v2_ok(p_revision,o);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Outcome, ticked-off actions and "was this note useful".
-- ---------------------------------------------------------------------------------------------
-- What the AI heard, as one of the three outcomes. An enquiry is a customer to follow up; "unknown" stays unknown.
create function recording_ai_outcome(p text) returns text language sql immutable parallel safe set search_path=pg_catalog as $$
 select case when p='reported_purchase' then 'converted' when p in ('follow_up','enquiry') then 'follow_up' when p='no_purchase' then 'lost' end
$$;
-- Append-only: the newest row is the outcome a person chose. Not conversation content, so it outlives retention.
create table recording_outcomes (
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references tenants(id),session_id uuid not null references recorder_sessions(id),
 outcome text not null check(outcome in ('converted','follow_up','lost')),actor_id uuid not null references user_profiles(id),created_at timestamptz not null default clock_timestamp()
);
create index recording_outcomes_session on recording_outcomes(session_id,created_at desc);
create table recording_action_marks (
 session_id uuid not null references recorder_sessions(id),action_key text not null check(action_key ~ '^[0-9a-f]{32}$'),tenant_id uuid not null references tenants(id),
 marked_by uuid not null references user_profiles(id),marked_at timestamptz not null default now(),primary key(session_id,action_key)
);
create table recording_note_feedback (
 analysis_id uuid not null references recording_analyses(id) on delete cascade,check_key text not null check(check_key ~ '^[a-z][a-z0-9_]{1,39}$'),
 actor_id uuid not null references user_profiles(id),tenant_id uuid not null references tenants(id),helpful boolean not null,created_at timestamptz not null default now(),
 primary key(analysis_id,check_key,actor_id)
);
create function recording_staff_outcome(p_session uuid) returns recording_outcomes language sql stable security definer set search_path=public as $$
 select * from recording_outcomes where session_id=p_session order by created_at desc,id desc limit 1
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. Device name and battery; deletion marks; the retention fix.
-- ---------------------------------------------------------------------------------------------
alter table recorder_devices
 add column label text check(length(btrim(label)) between 1 and 40),
 add column battery_percent smallint check(battery_percent between 0 and 100),
 add column battery_charging boolean,
 add column battery_at timestamptz;
alter table recorder_sessions
 add column deleted_at timestamptz,add column deleted_by uuid references user_profiles(id),
 add column delete_reason text check(length(delete_reason) between 3 and 500),add column audio_erased_at timestamptz;
create index recorder_sessions_to_erase on recorder_sessions(deleted_at) where deleted_at is not null and audio_erased_at is null;
alter table recording_follow_ups drop constraint recording_follow_ups_analysis_id_fkey;
alter table recording_action_tasks drop constraint recording_action_tasks_analysis_id_fkey;

do $$ declare t text; begin foreach t in array array['recording_outcomes','recording_action_marks','recording_note_feedback'] loop
 execute format('alter table %I enable row level security',t);
 execute format('revoke all on %I from public,anon,authenticated,service_role',t);
 execute format('create policy module_accessible on %I as restrictive for select to authenticated using (public.module_accessible(''sales_recording'',false))',t);
end loop; end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Writes. Each one authorizes the person and, where it changes a record, audits it.
-- ---------------------------------------------------------------------------------------------
create function recording_open_session(p_session_id uuid) returns recorder_sessions language plpgsql stable security definer set search_path=public as $$
declare s recorder_sessions; begin
 select * into s from recorder_sessions where id=p_session_id and deleted_at is null;
 if s.id is null or not recorder_can_read(s.employee_id,s.tenant_id,s.branch_id) then raise exception 'recorder_session_denied' using errcode='42501'; end if;
 return s;
end $$;

create function recording_set_outcome(p_session_id uuid,p_outcome text) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); s recorder_sessions:=recording_open_session(p_session_id); before text; begin
 if p_outcome is null or p_outcome not in ('converted','follow_up','lost') then raise exception 'recording_invalid_outcome' using errcode='22023'; end if;
 if s.capture_ended_at is null then raise exception 'recording_still_open' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(s.id::text,13));
 before:=(recording_staff_outcome(s.id)).outcome;
 if before is distinct from p_outcome then
  insert into recording_outcomes(tenant_id,session_id,outcome,actor_id) values(s.tenant_id,s.id,p_outcome,a.id);
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value) values(s.tenant_id,a.id,'recording_outcome_set','sales_recording',s.id,
   jsonb_build_object('outcome',before),jsonb_build_object('outcome',p_outcome));
 end if;
 return jsonb_build_object('outcome',p_outcome,'source','staff','by_name',a.employee_name);
end $$;

-- The analysis behind a suggestion, for someone who may act on it (0383 rule: the salesperson only after release).
create function recording_action_scope(p_analysis_id uuid) returns recording_analyses language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); an recording_analyses; s recorder_sessions; begin
 select * into an from recording_analyses where id=p_analysis_id;
 if an.id is null then raise exception 'recording_action_denied' using errcode='42501'; end if;
 select * into s from recorder_sessions where id=an.session_id and deleted_at is null;
 if s.id is null or not recorder_can_read(s.employee_id,s.tenant_id,s.branch_id)
  or not (recording_is_reviewer(s) or (s.employee_id=a.id and coalesce(recording_review_state(an.id),'') in ('approve','edit'))) then raise exception 'recording_action_denied' using errcode='42501'; end if;
 return an;
end $$;

create function recording_mark_action(p_analysis_id uuid,p_action_index integer,p_done boolean) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); an recording_analyses:=recording_action_scope(p_analysis_id); act text; key text; begin
 if p_done is null or p_action_index is null or p_action_index<0 or jsonb_typeof(an.output->'next_best_actions') is distinct from 'array' then raise exception 'recording_action_not_found' using errcode='22023'; end if;
 act:=an.output->'next_best_actions'->p_action_index->>'action';
 if nullif(btrim(act),'') is null then raise exception 'recording_action_not_found' using errcode='22023'; end if;
 key:=recording_action_key(act);
 if p_done then insert into recording_action_marks(session_id,action_key,tenant_id,marked_by) values(an.session_id,key,an.tenant_id,a.id) on conflict do nothing;
 else delete from recording_action_marks where session_id=an.session_id and action_key=key; end if;
 if found then insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(an.tenant_id,a.id,case when p_done then 'recording_action_done' else 'recording_action_reopened' end,
  'sales_recording',an.session_id,jsonb_build_object('analysis_id',an.id,'action_index',p_action_index)); end if;
end $$;

create function recording_rate_note(p_analysis_id uuid,p_check_key text,p_helpful boolean) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); an recording_analyses:=recording_action_scope(p_analysis_id); begin
 if not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(an.output->'checks')='array' then an.output->'checks' else '[]'::jsonb end) c where c->>'key'=p_check_key) then
  raise exception 'recording_note_not_found' using errcode='22023'; end if;
 if p_helpful is null then delete from recording_note_feedback where analysis_id=an.id and check_key=p_check_key and actor_id=a.id;
 else insert into recording_note_feedback(analysis_id,check_key,actor_id,tenant_id,helpful) values(an.id,p_check_key,a.id,an.tenant_id,p_helpful)
  on conflict(analysis_id,check_key,actor_id) do update set helpful=excluded.helpful,created_at=now(); end if;
end $$;

-- Text, scores and notes go now. The audio files are erased by the recorder worker (recording_worker_ingest). What stays is
-- that a conversation took place, who deleted it and why, and any task already made from it.
create function recording_delete_session(p_session_id uuid,p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); s recorder_sessions; begin
 select * into s from recorder_sessions where id=p_session_id for update;
 if s.id is null or s.deleted_at is not null or not recording_is_reviewer(s) or not has_permission('recording.delete') then raise exception 'recording_delete_denied' using errcode='42501'; end if;
 if s.capture_ended_at is null then raise exception 'recording_still_open' using errcode='22023'; end if;
 if p_reason is null or length(btrim(p_reason)) not between 3 and 500 then raise exception 'recording_reason_required' using errcode='22023'; end if;
 perform set_config('recording.retention','on',true);
 delete from recording_analysis_reviews where session_id=s.id;
 delete from recording_score_dimensions where analysis_id in (select id from recording_analyses where session_id=s.id);
 delete from recording_analyses where session_id=s.id;
 delete from recording_analysis_jobs where session_id=s.id;
 delete from recording_transcript_segments where session_id=s.id;
 delete from recording_transcript_revisions where session_id=s.id;
 perform set_config('recording.retention','off',true);
 delete from recorder_alerts where session_id=s.id;
 delete from recorder_segments where session_id=s.id;
 delete from recorder_tickets where session_id=s.id;
 delete from recorder_jobs where session_id=s.id;
 delete from recording_playback_grants where session_id=s.id;
 delete from recording_outcomes where session_id=s.id;
 update recorder_sessions set deleted_at=now(),deleted_by=a.id,delete_reason=btrim(p_reason),expires_at=least(expires_at,now()),status='needs_attention',error_reason='deleted',updated_at=now() where id=s.id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(s.tenant_id,a.id,'recording_deleted','sales_recording',s.id,
  jsonb_build_object('reason',btrim(p_reason),'employee_id',s.employee_id,'recorded_at',s.created_at));
end $$;

-- Service boundary for the worker (recorder-ingest), beside recorder_ingest and recording_analysis_ingest.
-- purge_*: one deleted conversation at a time, its object keys, then the receipt.
-- lease_extend: a long conversation takes longer than one lease; only the worker that holds the job can keep it.
-- event_batch: the text of a finished conversation in one call instead of one call for every two seconds of audio.
-- claim_final: for a server that writes no live text; the two-second jobs are put aside, the whole conversation is still transcribed.
create function recording_worker_ingest(p_action text,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare s recorder_sessions; until timestamptz; e jsonb; begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'recording_service_only' using errcode='42501'; end if;
 if p_action='claim_final' then
  update recorder_jobs set state='done',lease_until=null where kind='provisional' and state='pending';
  return recorder_ingest('claim_job',p_payload);
 elsif p_action='event_batch' then
  if jsonb_typeof(p_payload->'events') is distinct from 'array' or jsonb_array_length(p_payload->'events') not between 1 and 500 then raise exception 'recording_invalid_batch' using errcode='22023'; end if;
  for e in select value from jsonb_array_elements(p_payload->'events') loop perform recorder_ingest('event',(p_payload-'events')||e); end loop;
  return jsonb_build_object('accepted',jsonb_array_length(p_payload->'events'));
 elsif p_action='lease_extend' then
  if p_payload->>'queue'='analysis' then
   update recording_analysis_jobs set lease_until=now()+interval '5 minutes',updated_at=now() where id=(p_payload->>'job_id')::uuid and state='leased' and lease_until>now()
    and worker_id::text=p_payload->>'worker_id' and lease_token::text=p_payload->>'lease_token' returning lease_until into until;
  else
   update recorder_jobs set lease_until=now()+interval '2 minutes' where id=(p_payload->>'job_id')::uuid and state='leased' and lease_until>now()
    and worker_id::text=p_payload->>'worker_id' and lease_token::text=p_payload->>'lease_token' returning lease_until into until;
  end if;
  if until is null then raise exception 'recorder_job_lease_denied' using errcode='42501'; end if;
  return jsonb_build_object('lease_until',until);
 elsif p_action='purge_claim' then
  -- 'updated_at' moves on each claim, so one conversation that cannot be erased never blocks the others.
  select * into s from recorder_sessions where deleted_at is not null and audio_erased_at is null order by updated_at,id for update skip locked limit 1;
  if s.id is null then return jsonb_build_object('session_id',null); end if;
  update recorder_sessions set updated_at=clock_timestamp() where id=s.id;
  return jsonb_build_object('session_id',s.id,'keys',coalesce((select jsonb_agg(c.object_key order by c.sequence) from recorder_chunks c where c.session_id=s.id),'[]'::jsonb));
 elsif p_action='purge_done' then
  select * into s from recorder_sessions where id=(p_payload->>'session_id')::uuid and deleted_at is not null for update;
  if s.id is null then raise exception 'recording_purge_denied' using errcode='42501'; end if;
  delete from recorder_chunks where session_id=s.id;
  update recorder_sessions set audio_erased_at=coalesce(audio_erased_at,now()),updated_at=now() where id=s.id;
  if s.audio_erased_at is null then insert into audit_logs(tenant_id,actor_user_id,action,module,record_id) values(s.tenant_id,null,'recording_audio_erased','sales_recording',s.id); end if;
  return jsonb_build_object('erased',true);
 end if;
 raise exception 'recording_invalid_action' using errcode='22023';
end $$;

-- Saving the audio as a file: its own permission and its own audit row. The minutes themselves still come through
-- recording_playback_ticket, so the review rules, the limits and the listen log apply as for playing.
create function recording_download_audio(p_session_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); s recorder_sessions:=recording_session_for_review(p_session_id); begin
 if not has_permission('recording.download_audio') then raise exception 'recording_download_denied' using errcode='42501'; end if;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(s.tenant_id,a.id,'recording_audio_downloaded','sales_recording',s.id,jsonb_build_object('employee_id',s.employee_id));
end $$;

-- The phone reports its own battery while the recorder is open (telemetry: no audit row, own device only).
create function recorder_report_device(p_device_id uuid,p_battery integer,p_charging boolean default null) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); begin
 if p_battery is null or p_battery not between 0 and 100 then raise exception 'recorder_invalid_device' using errcode='22023'; end if;
 update recorder_devices set battery_percent=p_battery,battery_charging=p_charging,battery_at=now() where id=p_device_id and employee_id=a.id and tenant_id=a.tenant_id;
end $$;
create function recording_name_device(p_device_id uuid,p_label text) returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); d recorder_devices; v text:=nullif(btrim(p_label),''); begin
 select * into d from recorder_devices where id=p_device_id for update;
 if d.id is null or not recording_is_branch_reviewer(a) or not recorder_can_read(null,d.tenant_id,d.branch_id) then raise exception 'recording_review_denied' using errcode='42501'; end if;
 if length(v)>40 then raise exception 'recording_invalid_label' using errcode='22023'; end if;
 update recorder_devices set label=v where id=d.id;
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value) values(d.tenant_id,a.id,'recording_device_named','sales_recording',d.id,jsonb_build_object('label',d.label),jsonb_build_object('label',v));
end $$;

-- Coaching alert (0377 switch "Live coaching alerts for managers"): a review that found a statement against the SOP.
create function recording_coaching_alert() returns trigger language plpgsql security definer set search_path=public as $$
declare s recorder_sessions; who uuid[]; begin
 if not ('high_policy_finding'=any(new.status_reasons)) then return null; end if;
 select * into s from recorder_sessions where id=new.session_id;
 if not coalesce((select c.coaching_enabled from recorder_config c where c.tenant_id=s.tenant_id),false) then return null; end if;
 who:=array(select u.id from user_profiles u where u.tenant_id=s.tenant_id and u.branch_id=s.branch_id and u.id<>s.employee_id and u.user_role in ('super_admin','admin','manager')
  and u.account_status='active' and u.working_status='active' and permission_effective_for(u.id,'recording.coach'));
 if cardinality(who)>0 then perform enqueue_notification_event(s.tenant_id,null,null,'system_alert','system',s.id,null,
  jsonb_build_object('alert_title','Check a customer chat','alert_message',left((select employee_name from user_profiles where id=s.employee_id)||' may have said something against the SOP.',500),'priority','medium',
   '_assigned_user_ids',to_jsonb(who),'_link_url','/sales-recording/conversations/'||s.id),'recording_alert:'||new.id,now()); end if;
 return null;
end $$;
create trigger recording_coaching_alert after insert on recording_analyses for each row execute function recording_coaching_alert();

-- A locked phone cannot ask for a new five-minute upload lease (the web page is asleep), so a long chat stopped once the
-- phone's queue was full. The upload server now gives one lease for the whole recording, and what was checked at each new
-- lease (active, listed, still allowed to record) is checked here once a minute of audio instead.
do $$ declare d text:=pg_get_functiondef('recorder_ingest(text,jsonb)'::regprocedure); at text:='if p_action=''check_chunk'' then return jsonb_build_object(''allowed'',true,''next_sequence'',s.next_sequence); end if;
    insert into recorder_chunks'; begin
 if (length(d)-length(replace(d,at,'')))<>length(at) then raise exception '0649: recorder_ingest is not the version this was written for'; end if;
 execute replace(d,at,'if seq%30=0 and not exists(select 1 from user_profiles u join recorder_config c on c.tenant_id=u.tenant_id where u.id=s.employee_id and u.tenant_id=s.tenant_id and u.branch_id=s.branch_id
      and u.working_status=''active'' and u.account_status=''active'' and u.is_login_enabled and c.enabled and u.id=any(c.employee_ids) and u.branch_id=any(c.branch_ids) and permission_effective_for(u.id,''recording.capture'')) then
     raise exception ''recorder_session_denied'' using errcode=''42501''; end if;
    '||at);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Roll-up: the outcome, title, questions and visit facts join each conversation's row.
-- ---------------------------------------------------------------------------------------------
alter table recording_session_facts
 add column outcome text check(outcome in ('converted','follow_up','lost')),add column outcome_source text check(outcome_source in ('ai','staff')),
 add column title text,add column questions text[] not null default '{}',
 add column visit text,add column buying_for text,add column occasion text,add column how_found text;
create trigger recording_facts_staff_outcome after insert or delete on recording_outcomes for each row execute function recording_fact_trigger('session_id');
create trigger recording_facts_deleted after update of deleted_at on recorder_sessions for each row execute function recording_fact_trigger('id');

create or replace function recording_refresh_facts(p_tenant uuid, p_limit integer) returns integer language plpgsql security definer set search_path=public as $$
declare n integer; begin
 with picked as (select q.session_id from recording_fact_queue q where q.tenant_id=p_tenant order by q.queued_at,q.session_id limit greatest(coalesce(p_limit,0),0) for update skip locked),
 gone as (delete from recording_fact_queue q using picked p where q.session_id=p.session_id returning q.session_id),
 -- A deleted conversation leaves every figure.
 dropped as (delete from recording_session_facts f using gone g,recorder_sessions s where s.id=g.session_id and s.deleted_at is not null and f.session_id=g.session_id returning f.session_id),
 src as (
  select s.*,s srow,an.id an_id,an.status an_status,an.status_reasons an_reasons,an.output an_out,an.fallback_used an_fallback,l.id link_id,l.state link_state,o.link_id o_link,o.state o_state,o.window_until o_until,o.purchase_visit_id o_visit
  from gone g join recorder_sessions s on s.id=g.session_id and s.deleted_at is null
  left join lateral (select * from recording_visible_analysis(s.id,true)) an on true
  left join lateral (select * from recording_customer_links x where x.session_id=s.id and x.ended_at is null) l on true
  left join recording_crm_outcomes o on o.link_id=l.id),
 calc as (
  select src.*,recording_claim_texts(an_out->'product_interests',8) prods,
   (an_id is not null and not ('too_little_speech'=any(coalesce(an_reasons,'{}')))) eng,
   case when an_id is not null then recording_review_state(an_id) end rstate,(recording_staff_outcome(src.id)).outcome staff_outcome
  from src)
 insert into recording_session_facts as f(session_id,tenant_id,branch_id,employee_id,device_id,created_at,local_date,local_hour,local_dow,expires_at,duration_ms,stage,error_reason,
  analysis_id,analysis_status,review_state,score,manager_scored,ai_outcome,engaged,interest,price_discussed,signals,products,categories,elements,concerns,competitors,strengths,price_band,
  quality_reasons,fallback_used,dimensions,link_state,crm_state,crm_window_until,crm_purchase_visit_id,refreshed_at,outcome,outcome_source,title,questions,visit,buying_for,occasion,how_found)
 select c.id,c.tenant_id,c.branch_id,c.employee_id,c.device_id,c.created_at,(c.created_at at time zone 'Asia/Kolkata')::date,
  extract(hour from c.created_at at time zone 'Asia/Kolkata')::smallint,extract(isodow from c.created_at at time zone 'Asia/Kolkata')::smallint,c.expires_at,
  recording_session_duration_ms(c.id),recording_session_stage(c.srow),c.error_reason,
  c.an_id,c.an_status,c.rstate,case when c.an_id is not null then recording_effective_score(c.an_id) end,
  coalesce(c.an_id is not null and exists(select 1 from recording_analysis_reviews rv where rv.analysis_id=c.an_id and rv.action='edit'),false),
  c.an_out#>>'{signals,sales_outcome,value}',
  c.eng,
  c.eng and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(c.an_out->'product_interests')='array' then c.an_out->'product_interests' else '[]'::jsonb end) e where recording_evidenced(e.value)),
  c.eng and (recording_evidenced(c.an_out#>'{customer_requirements,budget}') or (coalesce((c.an_out#>>'{signals,price_concern,detected}')='true',false) and recording_evidenced(c.an_out#>'{signals,price_concern}'))),
  coalesce((select array_agg(k order by k) from unnest(array['objection','price_concern','stock_gap','competitor_mention','customer_questions','conversion_signal','next_step','drop_off','upsell_opportunity']) k
   where (c.an_out#>>array['signals',k,'detected'])='true'),'{}'),
  c.prods,recording_product_categories(c.prods),recording_product_elements(c.prods),
  recording_claim_texts(coalesce(c.an_out->'customer_concerns','[]'::jsonb)||case when jsonb_typeof(c.an_out->'purchase_blockers')='array' then c.an_out->'purchase_blockers' else '[]'::jsonb end,8),
  recording_claim_texts(c.an_out->'competitor_mentions',5),recording_claim_texts(c.an_out->'coaching_strengths',5),
  case when recording_evidenced(c.an_out#>'{customer_requirements,budget}') then recording_price_band(c.an_out#>>'{customer_requirements,budget,text}') end,
  coalesce(c.an_reasons,'{}'),coalesce(c.an_fallback,false),
  case when c.an_id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('k',d.dimension_key,'l',d.label,'r',d.rating) order by d.dimension_key)
   from recording_effective_dimensions(c.an_id) d where d.status='assessed' and d.rating is not null),'[]'::jsonb) end,
  c.link_state,
  case when c.link_id is null then null when c.link_state<>'verified' then 'link_pending' when c.o_link is null or c.o_state in ('no_client','not_linked') then 'not_checked'
   when c.o_state='purchase_verified' then case when recording_purchase_credited(c.link_id) then 'purchase_credited' else 'purchase_elsewhere' end else 'no_purchase' end,
  case when c.link_id is null then null else coalesce(c.o_until,upper(recording_outcome_window(c.srow))) end,
  case when c.o_state='purchase_verified' and recording_purchase_credited(c.link_id) then c.o_visit end,
  now(),coalesce(c.staff_outcome,recording_ai_outcome(c.an_out#>>'{signals,sales_outcome,value}')),
  case when c.staff_outcome is not null then 'staff' when recording_ai_outcome(c.an_out#>>'{signals,sales_outcome,value}') is not null then 'ai' end,
  coalesce(c.an_out->>'title',left(c.an_out#>>'{product_interests,0,text}',80)),recording_claim_texts(c.an_out->'customer_questions',8),
  c.an_out#>>'{customer,visit,value}',c.an_out#>>'{customer,buying_for,value}',c.an_out#>>'{customer,occasion,value}',c.an_out#>>'{customer,how_found,value}'
 from calc c
 on conflict(session_id) do update set tenant_id=excluded.tenant_id,branch_id=excluded.branch_id,employee_id=excluded.employee_id,device_id=excluded.device_id,created_at=excluded.created_at,
  local_date=excluded.local_date,local_hour=excluded.local_hour,local_dow=excluded.local_dow,expires_at=excluded.expires_at,duration_ms=excluded.duration_ms,stage=excluded.stage,
  error_reason=excluded.error_reason,analysis_id=excluded.analysis_id,analysis_status=excluded.analysis_status,review_state=excluded.review_state,score=excluded.score,
  manager_scored=excluded.manager_scored,ai_outcome=excluded.ai_outcome,engaged=excluded.engaged,interest=excluded.interest,price_discussed=excluded.price_discussed,
  signals=excluded.signals,products=excluded.products,categories=excluded.categories,elements=excluded.elements,concerns=excluded.concerns,competitors=excluded.competitors,
  strengths=excluded.strengths,price_band=excluded.price_band,quality_reasons=excluded.quality_reasons,fallback_used=excluded.fallback_used,dimensions=excluded.dimensions,
  link_state=excluded.link_state,crm_state=excluded.crm_state,crm_window_until=excluded.crm_window_until,crm_purchase_visit_id=excluded.crm_purchase_visit_id,refreshed_at=excluded.refreshed_at,
  outcome=excluded.outcome,outcome_source=excluded.outcome_source,title=excluded.title,questions=excluded.questions,visit=excluded.visit,buying_for=excluded.buying_for,
  occasion=excluded.occasion,how_found=excluded.how_found;
 get diagnostics n=row_count;
 return n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 7. Analytics. "outcome" replaces the retired CRM classes in the filter, the rows and the figures.
-- ---------------------------------------------------------------------------------------------
create or replace function recording_analytics_parse(a user_profiles, p jsonb) returns recording_analytics_args language plpgsql stable security definer set search_path=public as $$
declare r recording_analytics_args; f jsonb:=coalesce(p,'{}'::jsonb); allowed uuid[]; all_branches boolean; begin
 if not recording_is_branch_reviewer(a) then raise exception 'recording_review_denied' using errcode='42501'; end if;
 if jsonb_typeof(f)<>'object' or exists(select 1 from jsonb_object_keys(f) k where k not in ('from','to','branch_ids','employee_ids','device_id','category','element','product','stage','outcome')) then
  raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 begin
  r.date_from:=(f->>'from')::date; r.date_to:=(f->>'to')::date;
  r.branch_ids:=case when jsonb_typeof(f->'branch_ids')='array' then array(select jsonb_array_elements_text(f->'branch_ids')::uuid) end;
  r.employee_ids:=case when jsonb_typeof(f->'employee_ids')='array' then array(select jsonb_array_elements_text(f->'employee_ids')::uuid) end;
  r.device_id:=(f->>'device_id')::uuid;
  r.category:=nullif(btrim(f->>'category'),''); r.element:=nullif(btrim(f->>'element'),''); r.product:=nullif(lower(btrim(left(f->>'product',100))),'');
  r.stage:=nullif(f->>'stage',''); r.outcome:=nullif(f->>'outcome','');
 exception when others then raise exception 'recording_invalid_filter' using errcode='22023'; end;
 if r.date_from is null or r.date_to is null or r.date_to<r.date_from or r.date_to-r.date_from>365
  or coalesce(cardinality(r.branch_ids),0)>50 or coalesce(cardinality(r.employee_ids),0)>50
  or (f ? 'branch_ids' and jsonb_typeof(f->'branch_ids')<>'array') or (f ? 'employee_ids' and jsonb_typeof(f->'employee_ids')<>'array')
  or (r.category is not null and r.category not in ('ring','necklace','chain','earrings','bangle','bracelet','pendant','mangalsutra','nose_pin','anklet','coin_bar'))
  or (r.element is not null and r.element not in ('gold','diamond','silver','platinum','polki_kundan','gemstone','temple_antique','bridal','lightweight_daily'))
  or (r.stage is not null and r.stage not in ('recording','saving','processing','ready','needs_attention'))
  or (r.outcome is not null and r.outcome not in ('converted','follow_up','lost','unknown')) then
  raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 r.prior_to:=r.date_from-1; r.prior_from:=r.date_from-(r.date_to-r.date_from)-1;
 all_branches:=has_permission('recording.analytics_all_branches');
 allowed:=case when all_branches then array(select b.id from branches b where b.tenant_id=a.tenant_id and coalesce(b.is_active,true)) else array[a.branch_id] end;
 if coalesce(cardinality(r.branch_ids),0)=0 then r.branch_ids:=allowed;
 elsif exists(select 1 from unnest(r.branch_ids) x where not x=any(allowed)) then raise exception 'recording_branch_denied' using errcode='42501'; end if;
 return r;
end $$;

drop function recording_fact_rows(uuid,recording_analytics_args,date,date);
-- The filtered rows behind every figure. Once a recording has passed retention its analysis-derived values are hidden
-- (whether or not the queue has caught up); an outcome a person set is not conversation content and stays.
create function recording_fact_rows(p_tenant uuid,r recording_analytics_args,p_from date,p_to date)
returns table(session_id uuid,branch_id uuid,employee_id uuid,device_id uuid,created_at timestamptz,local_date date,local_hour smallint,local_dow smallint,
 duration_ms bigint,stage text,error_reason text,retention_removed boolean,analysis_id uuid,review_state text,score numeric,manager_scored boolean,
 engaged boolean,interest boolean,price_discussed boolean,signals text[],products text[],categories text[],elements text[],concerns text[],competitors text[],
 strengths text[],questions text[],price_band text,quality_reasons text[],fallback_used boolean,dimensions jsonb,outcome text,outcome_source text,title text,
 visit text,buying_for text,occasion text,how_found text)
language sql stable security definer set search_path=public as $$
 select x.session_id,x.branch_id,x.employee_id,x.device_id,x.created_at,x.local_date,x.local_hour,x.local_dow,x.duration_ms,x.stage,x.error_reason,not x.live,
  case when x.live then x.analysis_id end,case when x.live then x.review_state end,case when x.live then x.score end,x.live and x.manager_scored,
  x.live and x.engaged,x.live and x.interest,x.live and x.price_discussed,
  case when x.live then x.signals else '{}' end,case when x.live then x.products else '{}' end,case when x.live then x.categories else '{}' end,
  case when x.live then x.elements else '{}' end,case when x.live then x.concerns else '{}' end,case when x.live then x.competitors else '{}' end,
  case when x.live then x.strengths else '{}' end,case when x.live then x.questions else '{}' end,case when x.live then x.price_band end,
  case when x.live then x.quality_reasons else '{}' end,x.live and x.fallback_used,case when x.live then x.dimensions else '[]'::jsonb end,
  x.result,case when x.result is not null then x.outcome_source end,case when x.live then x.title end,
  case when x.live then x.visit end,case when x.live then x.buying_for end,case when x.live then x.occasion end,case when x.live then x.how_found end
 from (select f.*,f.expires_at>now() live,case when f.outcome_source='staff' or f.expires_at>now() then f.outcome end result from recording_session_facts f
  where f.tenant_id=p_tenant and f.branch_id=any(r.branch_ids) and f.local_date between p_from and p_to
   and (coalesce(cardinality(r.employee_ids),0)=0 or f.employee_id=any(r.employee_ids)) and (r.device_id is null or f.device_id=r.device_id)) x
 where (r.stage is null or x.stage=r.stage)
  and (r.category is null or (x.live and r.category=any(x.categories))) and (r.element is null or (x.live and r.element=any(x.elements)))
  and (r.product is null or (x.live and exists(select 1 from unnest(x.products) p where strpos(p,r.product)>0)))
  and (r.outcome is null or coalesce(x.result,'unknown')=r.outcome)
$$;

create or replace function recording_analytics(p_filters jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); r recording_analytics_args; cfg recorder_config; begin
 r:=recording_analytics_parse(a,p_filters);
 perform recording_refresh_facts(a.tenant_id,2000);
 select * into cfg from recorder_config where tenant_id=a.tenant_id;
 return (with f as (select x.*,x.local_date>=r.date_from cur,x.outcome is not null known,x.outcome='converted' won from recording_fact_rows(a.tenant_id,r,r.prior_from,r.date_to) x),
  periods as (select p.cur,
    jsonb_build_object('sessions',count(f.session_id),'recorded_ms',coalesce(sum(f.duration_ms),0),'with_audio',count(*) filter (where f.duration_ms>0),
     'average_duration_ms',round(avg(f.duration_ms) filter (where f.duration_ms>0)),
     'analysed',count(f.analysis_id),'scored',count(f.score),'score_sum',coalesce(sum(f.score),0),'average_score',round(avg(f.score),1),
     'unscored',count(*) filter (where f.analysis_id is not null and f.score is null),
     'not_analysed',count(*) filter (where f.session_id is not null and f.analysis_id is null and not f.retention_removed),
     'retention_removed',count(*) filter (where f.retention_removed),'processing',count(*) filter (where f.stage in ('recording','saving','processing')),
     'needs_attention',count(*) filter (where f.stage='needs_attention'),'interrupted',count(*) filter (where f.error_reason='capture_interrupted'),
     'unreviewed',count(*) filter (where f.analysis_id is not null and f.review_state is null),'flagged',count(*) filter (where f.review_state='flag'),
     'manager_scored',count(*) filter (where f.manager_scored),'employees',count(distinct f.employee_id),'branches',count(distinct f.branch_id),
     'outcome',jsonb_build_object('known',count(*) filter (where f.known),'converted',count(*) filter (where f.won),'follow_up',count(*) filter (where f.outcome='follow_up'),
       'lost',count(*) filter (where f.outcome='lost'),'unknown',count(*) filter (where f.session_id is not null and not f.known),'staff',count(*) filter (where f.outcome_source='staff')),
     'funnel',jsonb_build_object('engaged',count(*) filter (where f.engaged),'interest',count(*) filter (where f.engaged and f.interest),
       'price',count(*) filter (where f.engaged and f.interest and f.price_discussed),'converted',count(*) filter (where f.engaged and f.won)),
     'at_risk',count(*) filter (where f.interest and f.outcome in ('follow_up','lost'))) j
   from (values (true),(false)) p(cur) left join f on f.cur=p.cur group by p.cur),
  emp as (select f.employee_id,max(f.branch_id::text)::uuid branch_id,
    count(*) filter (where f.cur) sessions,count(*) filter (where not f.cur) prior_sessions,coalesce(sum(f.duration_ms) filter (where f.cur),0) recorded_ms,
    count(f.score) filter (where f.cur) scored,round(avg(f.score) filter (where f.cur),1) average_score,
    count(f.score) filter (where not f.cur) prior_scored,round(avg(f.score) filter (where not f.cur),1) prior_average_score,
    count(*) filter (where f.cur and f.known) known,count(*) filter (where f.cur and f.won) converted,
    count(*) filter (where not f.cur and f.known) prior_known,count(*) filter (where not f.cur and f.won) prior_converted,
    count(*) filter (where f.cur and f.outcome='lost') lost,count(*) filter (where f.cur and f.outcome='follow_up') follow_up,
    count(*) filter (where f.cur and f.review_state='flag') flagged,
    count(*) filter (where f.cur and f.analysis_id is not null and f.review_state is null) unreviewed
   from f group by f.employee_id),
  br as (select f.branch_id,count(*) filter (where f.cur) sessions,count(*) filter (where not f.cur) prior_sessions,
    count(f.score) filter (where f.cur) scored,round(avg(f.score) filter (where f.cur),1) average_score,
    count(f.score) filter (where not f.cur) prior_scored,round(avg(f.score) filter (where not f.cur),1) prior_average_score,
    count(*) filter (where f.cur and f.known) known,count(*) filter (where f.cur and f.won) converted,
    count(*) filter (where not f.cur and f.known) prior_known,count(*) filter (where not f.cur and f.won) prior_converted,
    count(*) filter (where f.cur and f.analysis_id is not null and f.review_state is null) unreviewed,
    count(*) filter (where f.cur and f.review_state='flag') flagged,count(*) filter (where f.cur and f.error_reason='capture_interrupted') interrupted,
    count(*) filter (where f.cur and f.interest and f.outcome in ('follow_up','lost')) at_risk,count(distinct f.employee_id) filter (where f.cur) employees,
    coalesce(sum(f.duration_ms) filter (where f.cur),0) recorded_ms
   from f group by f.branch_id),
  dims as (select d->>'k' k,max(d->>'l') l,f.cur,round(avg((d->>'r')::numeric),1) avg_rating,count(*) n from f cross join lateral jsonb_array_elements(f.dimensions) d group by 1,3),
  emp_points as (select e.*,round(100.0*e.converted/nullif(e.known,0),1) conversion_rate from emp e where e.scored>=5 and e.known>=5)
  select jsonb_build_object(
   'meta',jsonb_build_object('from',r.date_from,'to',r.date_to,'prior_from',r.prior_from,'prior_to',r.prior_to,'timezone','Asia/Kolkata','generated_at',now(),
     'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from branches b where b.id=any(r.branch_ids) and b.tenant_id=a.tenant_id),'[]'::jsonb),
     'all_branches',has_permission('recording.analytics_all_branches'),'min_sample',5,
     'ticket_inr',cfg.estimated_ticket_inr,'retention_days',coalesce(cfg.retention_days,7),
     'freshness',recording_analytics_freshness(a.tenant_id,r.branch_ids)),
   'current',(select j from periods where cur),'prior',(select j from periods where not cur),
   'by_day',coalesce((select jsonb_agg(jsonb_build_object('date',d,'sessions',n,'scored',sc,'average_score',av,'recorded_ms',ms,'average_duration_ms',ad,'converted',cf,'known',el) order by d) from (
     select f.local_date d,count(*) n,count(f.score) sc,round(avg(f.score),1) av,coalesce(sum(f.duration_ms),0) ms,round(avg(f.duration_ms) filter (where f.duration_ms>0)) ad,
      count(*) filter (where f.won) cf,count(*) filter (where f.known) el from f where f.cur group by 1) z),'[]'::jsonb),
   -- Seven-day steps from the first day of the period, so "last 4 weeks" is four full bars.
   'by_week',coalesce((select jsonb_agg(jsonb_build_object('week',w,'branch_id',b,'sessions',n,'scored',sc,'average_score',av,'converted',cf,'known',el) order by w,b nulls first) from (
     select r.date_from+7*((f.local_date-r.date_from)/7) w,f.branch_id b,count(*) n,count(f.score) sc,round(avg(f.score),1) av,count(*) filter (where f.won) cf,count(*) filter (where f.known) el
     from f where f.cur group by grouping sets((1),(1,2))) z),'[]'::jsonb),
   'by_hour',coalesce((select jsonb_agg(jsonb_build_object('hour',h,'sessions',n,'employees',e) order by h) from (select f.local_hour h,count(*) n,count(distinct f.employee_id) e from f where f.cur group by 1) z),'[]'::jsonb),
   'by_dow',coalesce((select jsonb_agg(jsonb_build_object('dow',d,'sessions',n) order by d) from (select f.local_dow d,count(*) n from f where f.cur group by 1) z),'[]'::jsonb),
   'by_employee',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('employee_name',u.employee_name,
      'focus',(select d->>'l' from f cross join lateral jsonb_array_elements(f.dimensions) d where f.cur and f.employee_id=e.employee_id group by d->>'k',d->>'l' having count(*)>=2 order by avg((d->>'r')::numeric),d->>'l' limit 1))
     order by u.employee_name,e.employee_id) from emp e join user_profiles u on u.id=e.employee_id where e.sessions>0 or e.prior_sessions>0),'[]'::jsonb),
   'by_branch',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('branch_name',bn.name,
      'weakest_dimension',(select d->>'l' from f cross join lateral jsonb_array_elements(f.dimensions) d where f.cur and f.branch_id=b.branch_id group by d->>'k',d->>'l' having count(*)>=5 order by avg((d->>'r')::numeric),d->>'l' limit 1))
     order by bn.name) from br b join branches bn on bn.id=b.branch_id),'[]'::jsonb),
   'dimensions',coalesce((select jsonb_agg(jsonb_build_object('key',c.k,'label',c.l,'average',c.avg_rating,'assessed',c.n,'prior_average',p.avg_rating,'prior_assessed',coalesce(p.n,0)) order by c.avg_rating,c.l)
     from dims c left join dims p on p.k=c.k and not p.cur where c.cur),'[]'::jsonb),
   'dimension_weeks',coalesce((select jsonb_agg(jsonb_build_object('week',w,'key',k,'average',av,'assessed',n) order by w,k) from (
     select date_trunc('week',f.local_date)::date w,d->>'k' k,round(avg((d->>'r')::numeric),1) av,count(*) n from f cross join lateral jsonb_array_elements(f.dimensions) d where f.cur group by 1,2) z),'[]'::jsonb),
   'categories',coalesce((select jsonb_agg(jsonb_build_object('key',c,'sessions',n,'known',el,'converted',cf,'price',pc,'stock',sg,
      'questions',(select coalesce(jsonb_agg(q order by qn desc,q),'[]'::jsonb) from (select q,count(*) qn from f cross join unnest(f.questions) q where f.cur and z.c=any(f.categories) group by q order by count(*) desc,q limit 2) y)) order by n desc,c) from (
     select c,count(*) n,count(*) filter (where f.known) el,count(*) filter (where f.won) cf,count(*) filter (where 'price_concern'=any(f.signals)) pc,count(*) filter (where 'stock_gap'=any(f.signals)) sg
     from f cross join unnest(f.categories) c where f.cur group by c) z),'[]'::jsonb),
   'elements',coalesce((select jsonb_agg(jsonb_build_object('key',c,'sessions',n,'known',el,'converted',cf) order by n desc,c) from (
     select c,count(*) n,count(*) filter (where f.known) el,count(*) filter (where f.won) cf from f cross join unnest(f.elements) c where f.cur group by c) z),'[]'::jsonb),
   'price_bands',coalesce((select jsonb_agg(jsonb_build_object('key',c,'sessions',n,'known',el,'converted',cf) order by c) from (
     select f.price_band c,count(*) n,count(*) filter (where f.known) el,count(*) filter (where f.won) cf from f where f.cur and f.price_band is not null group by 1) z),'[]'::jsonb),
   -- What customers said about the visit. Never age, gender or another personal trait.
   'visits',coalesce((select jsonb_agg(jsonb_build_object('kind',k,'key',c,'sessions',n,'known',el,'converted',cf) order by k,n desc,c) from (
     select v.k,v.c,count(*) n,count(*) filter (where f.known) el,count(*) filter (where f.won) cf from f
      cross join lateral (values('visit',f.visit),('buying_for',f.buying_for),('occasion',f.occasion),('how_found',f.how_found)) v(k,c) where f.cur and v.c is not null group by 1,2) z),'[]'::jsonb),
   'products',coalesce((select jsonb_agg(jsonb_build_object('text',t,'sessions',n) order by n desc,t) from (
     select t,count(*) n from f cross join unnest(f.products) t where f.cur group by t order by count(*) desc,t limit 10) z),'[]'::jsonb),
   'product_count',(select count(distinct t) from f cross join unnest(f.products) t where f.cur),
   'signals',coalesce((select jsonb_object_agg(k,n) from (select k,count(*) n from f cross join unnest(f.signals) k where f.cur group by k) z),'{}'::jsonb),
   'mentions',jsonb_build_object(
     'questions',coalesce((select jsonb_agg(jsonb_build_object('text',t,'sessions',n) order by n desc,t) from (select t,count(*) n from f cross join unnest(f.questions) t where f.cur group by t order by count(*) desc,t limit 10) z),'[]'::jsonb),
     'concerns',coalesce((select jsonb_agg(jsonb_build_object('text',t,'sessions',n) order by n desc,t) from (select t,count(*) n from f cross join unnest(f.concerns) t where f.cur group by t order by count(*) desc,t limit 10) z),'[]'::jsonb),
     'competitors',coalesce((select jsonb_agg(jsonb_build_object('text',t,'sessions',n) order by n desc,t) from (select t,count(*) n from f cross join unnest(f.competitors) t where f.cur group by t order by count(*) desc,t limit 10) z),'[]'::jsonb),
     'strengths',coalesce((select jsonb_agg(jsonb_build_object('text',t,'sessions',n) order by n desc,t) from (select t,count(*) n from f cross join unnest(f.strengths) t where f.cur and f.score>=80 group by t order by count(*) desc,t limit 10) z),'[]'::jsonb)),
   'quality',(select jsonb_build_object('low_audio',count(*) filter (where 'low_stt_confidence'=any(f.quality_reasons)),'speakers_unverified',count(*) filter (where 'speaker_unverified'=any(f.quality_reasons)),
     'too_little_speech',count(*) filter (where 'too_little_speech'=any(f.quality_reasons)),'backup_model',count(*) filter (where f.fallback_used)) from f where f.cur),
   'correlation',jsonb_build_object(
     'sessions',(select jsonb_build_object('r',round(corr(f.score::float8,f.won::int::float8)::numeric,2),'n',count(*)) from f where f.cur and f.score is not null and f.known),
     'employees',(select jsonb_build_object('r',round(corr(p.average_score::float8,p.conversion_rate::float8)::numeric,2),'n',count(*),
       'points',coalesce(jsonb_agg(jsonb_build_object('employee_id',p.employee_id,'average_score',p.average_score,'conversion_rate',p.conversion_rate,'scored',p.scored,'known',p.known)),'[]'::jsonb)) from emp_points p)))
 );
end $$;

-- Drill-down: the conversations behind one figure, newest first, at most 50 a page. Metadata only.
create or replace function recording_analytics_sessions(p_filters jsonb, p_metric text DEFAULT 'sessions'::text, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); r recording_analytics_args; lim integer:=least(greatest(coalesce(p_limit,25),1),50);
 mk text:=split_part(coalesce(p_metric,'sessions'),':',1); mv text:=nullif(substr(coalesce(p_metric,''),length(split_part(coalesce(p_metric,'sessions'),':',1))+2),''); rows jsonb; total bigint; slot_dow smallint; slot_hour smallint; begin
 r:=recording_analytics_parse(a,p_filters);
 if length(coalesce(p_metric,''))>140 or mk not in ('sessions','with_audio','analysed','scored','unscored','not_analysed','retention_removed','processing','needs_attention','interrupted',
   'unreviewed','flagged','at_risk','outcome','funnel','signal','category','element','product','price_band','concern','competitor','question','visit','buying_for','occasion','how_found','dimension','hour','dow')
  or ((mk in ('outcome','funnel','signal','category','element','product','price_band','concern','competitor','question','visit','buying_for','occasion','how_found','dimension','hour','dow')) <> (mv is not null))
  or (mk='hour' and mv !~ '^([0-9]|1[0-9]|2[0-3])$') or (mk='dow' and mv !~ '^[1-7]$') then raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 -- Parsed here, never inside the query: a constant cast in an unused CASE arm could fail at plan time.
 if mk='dow' then slot_dow:=mv::smallint; elsif mk='hour' then slot_hour:=mv::smallint; end if;
 perform recording_refresh_facts(a.tenant_id,2000);
 with m as (select x.session_id,x.created_at,x.branch_id,x.employee_id,x.duration_ms,x.stage,x.score,x.review_state,x.outcome,x.outcome_source,x.title,x.retention_removed,x.manager_scored
 from recording_fact_rows(a.tenant_id,r,r.date_from,r.date_to) x
 where case mk when 'sessions' then true when 'with_audio' then x.duration_ms>0 when 'analysed' then x.analysis_id is not null when 'scored' then x.score is not null
  when 'unscored' then x.analysis_id is not null and x.score is null when 'not_analysed' then x.analysis_id is null and not x.retention_removed
  when 'retention_removed' then x.retention_removed when 'processing' then x.stage in ('recording','saving','processing') when 'needs_attention' then x.stage='needs_attention'
  when 'interrupted' then x.error_reason='capture_interrupted' when 'unreviewed' then x.analysis_id is not null and x.review_state is null when 'flagged' then x.review_state='flag'
  when 'at_risk' then x.interest and x.outcome in ('follow_up','lost')
  when 'outcome' then case mv when 'known' then x.outcome is not null when 'unknown' then x.outcome is null when 'staff' then x.outcome_source='staff' else x.outcome=mv end
  when 'funnel' then case mv when 'engaged' then x.engaged when 'interest' then x.engaged and x.interest when 'price' then x.engaged and x.interest and x.price_discussed
   when 'converted' then x.engaged and x.outcome='converted' else false end
  when 'signal' then mv=any(x.signals) when 'category' then mv=any(x.categories) when 'element' then mv=any(x.elements) when 'product' then mv=any(x.products)
  when 'price_band' then x.price_band=mv
  when 'concern' then mv=any(x.concerns) when 'competitor' then mv=any(x.competitors) when 'question' then mv=any(x.questions)
  when 'visit' then x.visit=mv when 'buying_for' then x.buying_for=mv when 'occasion' then x.occasion=mv when 'how_found' then x.how_found=mv
  when 'dimension' then exists(select 1 from jsonb_array_elements(x.dimensions) d where d->>'k'=mv)
  when 'dow' then x.local_dow=slot_dow when 'hour' then x.local_hour=slot_hour
  else false end)
 select (select count(*) from m),(select coalesce(jsonb_agg(z.j order by z.created_at desc,z.session_id desc),'[]'::jsonb) from (
  select d.created_at,d.session_id,jsonb_build_object('session_id',d.session_id,'created_at',d.created_at,'branch_id',d.branch_id,'branch_name',b.name,
    'employee_id',d.employee_id,'employee_name',u.employee_name,'duration_ms',d.duration_ms,'stage',d.stage,'score',d.score,'manager_scored',d.manager_scored,
    'review_state',d.review_state,'outcome',d.outcome,'outcome_source',d.outcome_source,'title',d.title,'retention_removed',d.retention_removed,
    'can_open',recorder_can_read(d.employee_id,a.tenant_id,d.branch_id)) j
  from m d join branches b on b.id=d.branch_id join user_profiles u on u.id=d.employee_id
  where p_before is null or (d.created_at,d.session_id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  order by d.created_at desc,d.session_id desc limit lim+1) z) into total,rows;
 return jsonb_build_object('rows',coalesce((select jsonb_agg(value order by ordinality) from jsonb_array_elements(rows) with ordinality where ordinality<=lim),'[]'::jsonb),
  'has_more',jsonb_array_length(rows)>lim,'total',total);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 8. Customer chats: the card, the list with its totals, and one conversation.
-- ---------------------------------------------------------------------------------------------
create or replace function recording_session_card(s recorder_sessions, p_reviewer boolean) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare an recording_analyses:=recording_visible_analysis(s.id,p_reviewer); st text; so recording_outcomes:=recording_staff_outcome(s.id); begin
 if an.id is not null then st:=recording_review_state(an.id); end if;
 return jsonb_build_object(
  'id',s.id,'employee_id',s.employee_id,'employee_name',(select u.employee_name from user_profiles u where u.id=s.employee_id),
  'branch_name',(select b.name from branches b where b.id=s.branch_id),'created_at',s.created_at,'capture_ended_at',s.capture_ended_at,
  'status',s.status,'stage',recording_session_stage(s),'error_reason',s.error_reason,'expires_at',s.expires_at,'retention_expired',s.expires_at<=now(),
  'duration_ms',recording_session_duration_ms(s.id),
  'outcome',coalesce(so.outcome,recording_ai_outcome(an.output#>>'{signals,sales_outcome,value}')),
  'outcome_source',case when so.id is not null then 'staff' when recording_ai_outcome(an.output#>>'{signals,sales_outcome,value}') is not null then 'ai' end,
  'outcome_by',(select u.employee_name from user_profiles u where u.id=so.actor_id),
  'transcript_ready',exists(select 1 from recording_transcript_revisions v where v.session_id=s.id),
  -- The employee is told a review exists without seeing it before approval.
  'awaiting_review',an.id is null and exists(select 1 from recording_analyses x where x.session_id=s.id),
  'analysis',case when an.id is null then null else jsonb_build_object(
   'id',an.id,'status',an.status,'review_state',st,'score',recording_effective_score(an.id),
   'manager_scored',exists(select 1 from recording_analysis_reviews rv where rv.analysis_id=an.id and rv.action='edit'),
   'title',coalesce(an.output->>'title',left(an.output#>>'{product_interests,0,text}',80)),'summary',left(an.output->>'summary',280),'tip',coalesce(an.output->>'tip',an.output#>>'{coaching_interventions,0,text}'),
   -- The side panel of the list: who came, what for, what stood in the way.
   'visit',an.output#>>'{customer,visit,value}','buying_for',an.output#>>'{customer,buying_for,value}','occasion',an.output#>>'{customer,occasion,value}',
   'products',to_jsonb(recording_claim_texts(an.output->'product_interests',3)),
   'stock_gap',case when an.output#>>'{signals,stock_gap,detected}'='true' then an.output#>>'{signals,stock_gap,reason}' end,
   'blocker',coalesce(an.output#>>'{purchase_blockers,0,text}',case when an.output#>>'{signals,drop_off,detected}'='true' then an.output#>>'{signals,drop_off,reason}' end),
   'action_count',case when jsonb_typeof(an.output->'next_best_actions')='array' then jsonb_array_length(an.output->'next_best_actions') else 0 end,
   'status_reasons',to_jsonb(an.status_reasons)) end);
end $$;

create or replace function recording_conversation_card(p_session_id uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); s recorder_sessions:=recording_open_session(p_session_id); begin
 return recording_session_card(s,recording_is_reviewer(s))||jsonb_build_object('is_reviewer',recording_is_reviewer(s),'is_own',s.employee_id=a.id,
  'my_notes',coalesce((select jsonb_object_agg(f.check_key,f.helpful) from recording_note_feedback f where f.actor_id=a.id and f.analysis_id=(recording_visible_analysis(s.id,recording_is_reviewer(s))).id),'{}'::jsonb));
end $$;

-- Every conversation the person may open, with the totals of what is filtered. A manager: their store (or every store
-- with company scope). A salesperson: their own, with the AI's reading only once a manager has released it.
create function recording_chats_page(p_filters jsonb default '{}'::jsonb,p_offset integer default 0,p_limit integer default 10) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); f jsonb:=coalesce(p_filters,'{}'::jsonb); lim integer:=least(greatest(coalesce(p_limit,10),1),50); off integer:=least(greatest(coalesce(p_offset,0),0),100000);
 reviewer boolean:=recording_is_branch_reviewer(a); stores uuid[]; q text; br uuid; emp uuid; df date; dt date; outc text; stg text; rev text; smin numeric; smax numeric; mmin numeric; mmax numeric; srt text; begin
 if jsonb_typeof(f)<>'object' or exists(select 1 from jsonb_object_keys(f) k where k not in ('q','branch_id','employee_id','date_from','date_to','outcome','stage','review','min_score','max_score','min_minutes','max_minutes','sort')) then
  raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 begin
  q:=nullif(btrim(left(f->>'q',100)),''); br:=(f->>'branch_id')::uuid; emp:=(f->>'employee_id')::uuid; df:=(f->>'date_from')::date; dt:=(f->>'date_to')::date;
  outc:=f->>'outcome'; stg:=f->>'stage'; rev:=f->>'review'; smin:=(f->>'min_score')::numeric; smax:=(f->>'max_score')::numeric; mmin:=(f->>'min_minutes')::numeric; mmax:=(f->>'max_minutes')::numeric;
  srt:=coalesce(f->>'sort','newest');
 exception when others then raise exception 'recording_invalid_filter' using errcode='22023'; end;
 if outc not in ('converted','follow_up','lost','unknown') or stg not in ('recording','saving','processing','ready','needs_attention') or rev not in ('waiting','flagged') or srt not in ('newest','best','lowest') then
  raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 perform recording_refresh_facts(a.tenant_id,2000);
 stores:=case when reviewer then array(select b.id from branches b where b.tenant_id=a.tenant_id and recorder_can_read(null,a.tenant_id,b.id)) else array[a.branch_id] end;
 return (with base as (
   select x.*,case when x.live and (reviewer or x.review_state in ('approve','edit')) then x.score end vscore,
    case when x.outcome_source='staff' or (x.live and (reviewer or x.review_state in ('approve','edit'))) then x.outcome end voutcome,
    case when x.live and (reviewer or x.review_state in ('approve','edit')) then x.title end vtitle,u.employee_name
   from (select sf.*,sf.expires_at>now() live from recording_session_facts sf where sf.tenant_id=a.tenant_id and sf.branch_id=any(stores) and (reviewer or sf.employee_id=a.id)) x
   join user_profiles u on u.id=x.employee_id),
  m as (select b.* from base b where (br is null or b.branch_id=br) and (emp is null or b.employee_id=emp) and (df is null or b.local_date>=df) and (dt is null or b.local_date<=dt)
   and (outc is null or coalesce(b.voutcome,'unknown')=outc) and (stg is null or b.stage=stg)
   and (rev is null or (b.live and b.analysis_id is not null and case rev when 'waiting' then b.review_state is null else b.review_state='flag' end))
   and (smin is null or b.vscore>=smin) and (smax is null or b.vscore<=smax) and (mmin is null or b.duration_ms>=mmin*60000) and (mmax is null or b.duration_ms<=mmax*60000)
   and (srt='newest' or b.vscore is not null)
   and (q is null or b.session_id::text ilike recording_ilike_pattern(q) or b.employee_name ilike recording_ilike_pattern(q) or b.vtitle ilike recording_ilike_pattern(q))),
  page as (select m.session_id,row_number() over(order by case srt when 'best' then -m.vscore when 'lowest' then m.vscore end nulls last,m.created_at desc,m.session_id desc) n from m
   order by n offset off limit lim),
  top as (select m.employee_name,round(avg(m.vscore),0) average from m where m.vscore is not null group by m.employee_id,m.employee_name having count(*)>=3 order by avg(m.vscore) desc,m.employee_name limit 1)
  select jsonb_build_object('is_reviewer',reviewer,
   'summary',(select jsonb_build_object('total',count(*),'average_score',round(avg(vscore),1),'converted',count(*) filter (where voutcome='converted'),'follow_up',count(*) filter (where voutcome='follow_up'),
     'lost',count(*) filter (where voutcome='lost'),'not_scored',count(*) filter (where vscore is null)) from m),
   'top',case when reviewer then (select jsonb_build_object('name',employee_name,'average',average) from top) end,
   'rows',coalesce((select jsonb_agg(recording_session_card(s,recording_is_reviewer(s)) order by p.n) from page p join recorder_sessions s on s.id=p.session_id),'[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 9. Action items: suggestions from the last 90 days with what happened to each; of one conversation when asked.
-- ---------------------------------------------------------------------------------------------
create function recording_action_items(p_filters jsonb default '{}'::jsonb,p_offset integer default 0,p_limit integer default 20) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); f jsonb:=coalesce(p_filters,'{}'::jsonb); lim integer:=least(greatest(coalesce(p_limit,20),1),50); off integer:=least(greatest(coalesce(p_offset,0),0),100000);
 reviewer boolean:=recording_is_branch_reviewer(a); stores uuid[]; br uuid; emp uuid; one uuid; st text; begin
 if jsonb_typeof(f)<>'object' or exists(select 1 from jsonb_object_keys(f) k where k not in ('state','branch_id','employee_id','session_id')) then raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 begin br:=(f->>'branch_id')::uuid; emp:=(f->>'employee_id')::uuid; one:=(f->>'session_id')::uuid; st:=f->>'state'; exception when others then raise exception 'recording_invalid_filter' using errcode='22023'; end;
 if st is null and one is null then st:='open'; end if;
 if st not in ('open','assigned','done') then raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 stores:=case when reviewer then array(select b.id from branches b where b.tenant_id=a.tenant_id and recorder_can_read(null,a.tenant_id,b.id)) else array[a.branch_id] end;
 return (with items as (
   select s.id session_id,s.created_at,s.branch_id,s.employee_id,an.id analysis_id,(e.ordinality-1)::integer idx,e.value v,an.output->>'title' title,recording_action_key(e.value->>'action') key
   from recorder_sessions s cross join lateral (select * from recording_visible_analysis(s.id,reviewer)) an
   cross join lateral jsonb_array_elements(case when jsonb_typeof(an.output->'next_best_actions')='array' then an.output->'next_best_actions' else '[]'::jsonb end) with ordinality e
   where s.tenant_id=a.tenant_id and s.branch_id=any(stores) and (reviewer or s.employee_id=a.id) and s.created_at>now()-interval '90 days' and s.expires_at>now() and s.deleted_at is null and an.id is not null
    and (one is null or s.id=one) and (br is null or s.branch_id=br) and (emp is null or s.employee_id=emp) and nullif(btrim(e.value->>'action'),'') is not null),
  work as (select i.*,fu.task_id,fu.fms_instance_id,mk.action_key is not null marked,ti.status::text task_status,ti.deleted_at,coalesce(ti.revised_datetime,ti.planned_datetime) due_at,fi.status::text run_status,
    (select u.employee_name from task_assignees ta join user_profiles u on u.id=ta.user_profile_id where ta.task_instance_id=ti.id and ta.is_active order by ta.id limit 1) owner_name
   from items i left join recording_action_marks mk on mk.session_id=i.session_id and mk.action_key=i.key
   left join lateral (select coalesce(rf.task_id,rt.task_id) task_id,rf.fms_instance_id from (select 1) one
     left join recording_follow_ups rf on rf.session_id=i.session_id and rf.action_key=i.key
     left join lateral (select t.task_id from recording_action_tasks t where t.session_id=i.session_id and t.analysis_id=i.analysis_id and t.action_index=i.idx limit 1) rt on true) fu on true
   left join task_instances ti on ti.id=fu.task_id left join fms_instances fi on fi.id=fu.fms_instance_id),
  staged as (select w.*,case when w.marked or w.task_status='completed' or w.run_status='completed' then 'done' when (w.task_id is not null and w.deleted_at is null) or w.fms_instance_id is not null then 'assigned' else 'open' end state from work w)
  select jsonb_build_object('is_reviewer',reviewer,
   'counts',(select jsonb_build_object('open',count(*) filter (where state='open'),'assigned',count(*) filter (where state='assigned'),'done',count(*) filter (where state='done'),
     'overdue',count(*) filter (where state='assigned' and due_at<now())) from staged),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('session_id',z.session_id,'created_at',z.created_at,'employee_name',(select u.employee_name from user_profiles u where u.id=z.employee_id),
      'branch_name',(select b.name from branches b where b.id=z.branch_id),'title',z.title,'analysis_id',z.analysis_id,'action_index',z.idx,'action',z.v->>'action','reason',z.v->>'reason',
      'channel',z.v->>'channel','timing',z.v->>'timing','state',z.state,'marked',z.marked,'task_id',z.task_id,'fms_instance_id',z.fms_instance_id,'owner_name',z.owner_name,'due_at',z.due_at) order by z.n)
     from (select g.*,row_number() over(order by case when st='open' then case g.v->>'timing' when 'today' then 0 when 'this_week' then 1 else 2 end else 0 end,g.created_at desc,g.session_id,g.idx) n
      from staged g where st is null or g.state=st order by n offset off limit lim) z),'[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 10. Devices over a period: time online, time recorded, live state, battery. "Active" = an hour or more recorded.
-- ---------------------------------------------------------------------------------------------
create function recording_devices_overview(p_filters jsonb,p_state text default null,p_offset integer default 0,p_limit integer default 10) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); r recording_analytics_args; lim integer:=least(greatest(coalesce(p_limit,10),1),50); off integer:=least(greatest(coalesce(p_offset,0),0),100000); begin
 r:=recording_analytics_parse(a,p_filters);
 if p_state is not null and p_state not in ('online','offline') then raise exception 'recording_invalid_filter' using errcode='22023'; end if;
 perform recording_refresh_facts(a.tenant_id,2000);
 return (with dev as (
   select d.id,d.label,d.employee_id,u.employee_name,b.name branch_name,recorder_can_read(null,d.tenant_id,d.branch_id) can_manage,d.last_seen_at,d.battery_percent,d.battery_charging,d.battery_at,
    d.last_seen_at>now()-interval '15 minutes' online,o.id open_id,
    case when o.id is not null and o.status='recording' and greatest(o.last_seen_at,d.last_seen_at)>now()-interval '2 minutes' then 'recording' when o.id is not null and o.status='paused' then 'paused'
     when o.id is not null then 'interrupted' when exists(select 1 from recorder_sessions v where v.device_id=d.id and v.status='saving') then 'saving' else 'idle' end recording,
    coalesce((select sum(p.connected_ms) from recorder_device_days p where p.device_id=d.id and p.local_date between r.date_from and r.date_to),0) online_ms,
    coalesce((select sum(x.duration_ms) from recording_session_facts x where x.device_id=d.id and x.local_date between r.date_from and r.date_to),0) recorded_ms,
    (select count(*) from recording_session_facts x where x.device_id=d.id and x.local_date between r.date_from and r.date_to) sessions
   from recorder_devices d join user_profiles u on u.id=d.employee_id join branches b on b.id=d.branch_id
   left join lateral (select v.* from recorder_sessions v where v.device_id=d.id and v.capture_ended_at is null order by v.created_at desc limit 1) o on true
   where d.tenant_id=a.tenant_id and d.branch_id=any(r.branch_ids) and (coalesce(cardinality(r.employee_ids),0)=0 or d.employee_id=any(r.employee_ids))),
  shown as (select * from dev where p_state is null or online=(p_state='online'))
  select jsonb_build_object('total',(select count(*) from shown),
   'summary',(select jsonb_build_object('devices',count(*),'active',count(*) filter (where recorded_ms>=3600000),'moderate',count(*) filter (where recorded_ms>0 and recorded_ms<3600000),'none',count(*) filter (where recorded_ms=0),
     'average_recorded_ms',coalesce(round(avg(recorded_ms)),0),'online',count(*) filter (where online),'interrupted',count(*) filter (where recording='interrupted'),
     'top',(select coalesce(t.label,t.employee_name) from dev t where t.recorded_ms>0 order by t.recorded_ms desc,t.id limit 1)) from dev),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('device_id',z.id,'name',z.label,'code',upper(right(replace(z.id::text,'-',''),6)),'employee_name',z.employee_name,'branch_name',z.branch_name,'can_manage',z.can_manage,
      'online',z.online,'recording',z.recording,'online_ms',z.online_ms,'recorded_ms',z.recorded_ms,'sessions',z.sessions,'battery_percent',z.battery_percent,'battery_charging',z.battery_charging,'battery_at',z.battery_at,
      'last_seen_at',z.last_seen_at,'open_session_id',case when z.can_manage then z.open_id end) order by z.n) from (
     select s.*,row_number() over(order by s.recording='interrupted' desc,s.recording='recording' desc,s.online desc,s.recorded_ms desc,s.employee_name,s.id) n from shown s order by n offset off limit lim) z),'[]'::jsonb)));
end $$;

-- Home: a salesperson sees their own day, a manager the stores they may open. Deleted conversations are left out.
create or replace function recording_today() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); c recorder_config; today date:=(now() at time zone 'Asia/Kolkata')::date; reviewer boolean; begin
 select * into c from recorder_config where tenant_id=a.tenant_id;
 reviewer:=recording_is_branch_reviewer(a);
 return jsonb_build_object(
  'pilot_enabled',coalesce(c.enabled,false),
  'has_capture_permission',has_permission('recording.capture'),
  'can_record',has_permission('recording.capture') and coalesce(c.enabled,false) and a.id=any(coalesce(c.employee_ids,'{}')) and a.branch_id=any(coalesce(c.branch_ids,'{}')),
  'analysis_enabled',coalesce(c.analysis_enabled,false),
  'retention_days',coalesce(c.retention_days,7),'consent_version','pilot-v1','is_reviewer',reviewer,
  'today',(select jsonb_build_object('total',count(*),
     'recording',count(*) filter (where recording_session_stage(s)='recording'),'saving',count(*) filter (where recording_session_stage(s)='saving'),
     'processing',count(*) filter (where recording_session_stage(s)='processing'),'ready',count(*) filter (where recording_session_stage(s)='ready'),
     'needs_attention',count(*) filter (where recording_session_stage(s)='needs_attention'),
     'recorded_ms',coalesce(sum(recording_session_duration_ms(s.id)),0))
   from recorder_sessions s where (reviewer or s.employee_id=a.id) and s.tenant_id=a.tenant_id and s.deleted_at is null and (s.branch_id=a.branch_id or public.org_has_company_scope(a.id)) and (s.created_at at time zone 'Asia/Kolkata')::date=today),
  'recent',coalesce((select jsonb_agg(recording_session_card(s,recording_is_reviewer(s)) order by s.created_at desc) from recorder_sessions s where s.id in (
    select r.id from recorder_sessions r where (reviewer or r.employee_id=a.id) and r.tenant_id=a.tenant_id and r.deleted_at is null and (r.branch_id=a.branch_id or public.org_has_company_scope(a.id)) order by r.created_at desc limit 6)),'[]'::jsonb),
  'coaching',(with mine as (
     select an.id,an.created_at,an.output from recorder_sessions s
     cross join lateral (select * from recording_visible_analysis(s.id,false)) an
     where s.employee_id=a.id and s.tenant_id=a.tenant_id and s.deleted_at is null and (s.branch_id=a.branch_id or public.org_has_company_scope(a.id)) and s.created_at>now()-interval '30 days' and an.id is not null),
    dims as (select d.label,avg(d.rating)::numeric(4,1) avg_rating,count(*) n from mine m cross join lateral recording_effective_dimensions(m.id) d where d.status='assessed' group by d.label)
    select jsonb_build_object('reviewed',(select count(*) from mine),
     'average_score',(select round(avg(recording_effective_score(id)),1) from mine where recording_effective_score(id) is not null),
     'strength',(select jsonb_build_object('label',label,'average',avg_rating) from dims order by avg_rating desc,label limit 1),
     'focus',(select jsonb_build_object('label',label,'average',avg_rating) from dims where (select count(*) from dims)>1 order by avg_rating,label limit 1),
     'tip',(select jsonb_build_object('text',m.output#>>'{coaching_interventions,0,text}','reason',m.output#>>'{coaching_interventions,0,reason}')
       from mine m where m.output#>>'{coaching_interventions,0,text}' is not null order by m.created_at desc limit 1))),
  'next_actions',coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
    select jsonb_build_object('session_id',s.id,'analysis_id',an.id,'action_index',(e.ordinality-1)::integer,'action',e.value->>'action','reason',e.value->>'reason','created_at',s.created_at) x
    from recorder_sessions s
    cross join lateral (select * from recording_visible_analysis(s.id,false)) an
    cross join lateral jsonb_array_elements(case when jsonb_typeof(an.output->'next_best_actions')='array' then an.output->'next_best_actions' else '[]'::jsonb end) with ordinality e
    where (reviewer or s.employee_id=a.id) and s.tenant_id=a.tenant_id and s.deleted_at is null and (s.branch_id=a.branch_id or public.org_has_company_scope(a.id)) and s.created_at>now()-interval '14 days' and s.expires_at>now() and an.id is not null
     and not exists(select 1 from recording_action_tasks t where t.analysis_id=an.id and t.action_index=e.ordinality-1) and recording_existing_follow_up(s.id,recording_action_key(e.value->>'action')) is null
    order by s.created_at desc limit 8) y),'[]'::jsonb),
  'review_queue',case when reviewer then (select count(*) from recorder_sessions s
     cross join lateral (select * from recording_visible_analysis(s.id,true)) an
     where s.tenant_id=a.tenant_id and s.deleted_at is null and (s.branch_id=a.branch_id or public.org_has_company_scope(a.id)) and s.expires_at>now() and an.id is not null and recording_review_state(an.id) is null) end);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 11. Developer Mode: Action Items is a part of its own.
-- ---------------------------------------------------------------------------------------------
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
  values
    ('home.check_in', 'home'),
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
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('task_templates.templates', 'task_templates'),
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
    ('attendance.setup', 'attendance'),
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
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
    ('sales_recording.actions', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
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

-- ---------------------------------------------------------------------------------------------
-- 12. Grants: the browser gets the named contracts, the worker one, everything else stays internal.
-- ---------------------------------------------------------------------------------------------
do $$ declare f text; begin foreach f in array array[
 'recording_text_ok(jsonb,integer)','recording_choice_ok(uuid,jsonb,text[])','recording_output_v2_ok(uuid,jsonb)','recording_ai_outcome(text)','recording_staff_outcome(uuid)','recording_open_session(uuid)',
 'recording_action_scope(uuid)','recording_coaching_alert()','recording_fact_rows(uuid,recording_analytics_args,date,date)',
 'recording_set_outcome(uuid,text)','recording_mark_action(uuid,integer,boolean)','recording_rate_note(uuid,text,boolean)','recording_delete_session(uuid,text)','recording_download_audio(uuid)',
 'recorder_report_device(uuid,integer,boolean)','recording_name_device(uuid,text)','recording_chats_page(jsonb,integer,integer)','recording_action_items(jsonb,integer,integer)',
 'recording_devices_overview(jsonb,text,integer,integer)','recording_worker_ingest(text,jsonb)'] loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f); end loop; end $$;
grant execute on function recording_set_outcome(uuid,text),recording_mark_action(uuid,integer,boolean),recording_rate_note(uuid,text,boolean),recording_delete_session(uuid,text),recording_download_audio(uuid),
 recorder_report_device(uuid,integer,boolean),recording_name_device(uuid,text),recording_chats_page(jsonb,integer,integer),recording_action_items(jsonb,integer,integer),
 recording_devices_overview(jsonb,text,integer,integer) to authenticated;
grant execute on function recording_worker_ingest(text,jsonb) to service_role;

-- Recount every conversation with the new columns.
insert into recording_fact_queue(session_id,tenant_id) select id,tenant_id from recorder_sessions on conflict(session_id) do nothing;
do $$ declare t uuid; begin for t in select distinct tenant_id from recording_fact_queue loop perform recording_refresh_facts(t,1000000); end loop; end $$;
notify pgrst,'reload schema';
