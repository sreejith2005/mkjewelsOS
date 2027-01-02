-- Workflow Test Studio: run a workflow, saved or not, without touching live work.
--
-- There is no second workflow engine here. `fms_test.rebuild_engine()` copies the CURRENT bodies of the production
-- functions into the private schema `fms_test`, where the same table names mean test tables. The copies belong to the
-- role `fms_test_engine`, which has no INSERT, UPDATE, DELETE or TRUNCATE on any table outside `fms_test`: a live write
-- is refused by PostgreSQL itself, not by a check somebody has to remember. Notifications, CRM, tasks, realtime and
-- calendar work hang off triggers of the live tables; those triggers are not copied, their effect is only described.
--
-- Nothing depends on rolling back. See docs/FMS_TEST_STUDIO.md.

-- Bodies below name tables that the builder creates.
set check_function_bodies=off;

-- Developer Mode's part for it.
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
    ('fms_builder.test_studio', 'fms_builder'),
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

-- ------------------------------------------------------------------------------------------------ role and schema
do $$ begin
  if not exists(select 1 from pg_roles where rolname='fms_test_engine') then create role fms_test_engine nologin bypassrls; end if;
  -- PostgreSQL 16+ gives a role's creator ADMIN only; owning the copies also needs SET.
  if current_setting('server_version_num')::integer>=160000 then
    execute 'grant fms_test_engine to postgres with inherit true, set true';
  else
    execute 'grant fms_test_engine to postgres';
  end if;
end $$;

create schema if not exists fms_test;
revoke all on schema fms_test from public;
grant usage on schema fms_test,public,customer to fms_test_engine;
comment on schema fms_test is 'Isolated storage and generated engine of the FMS Workflow Test Studio. Not exposed to the API.';

-- ------------------------------------------------------------------------------------------------ durable records
create table fms_test.runs(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  created_by uuid not null references public.user_profiles(id) on delete cascade,
  flow_id uuid,                       -- the saved workflow it was opened from; null for an unsaved one
  family_id uuid,
  flow_version integer,
  flow_name text not null,
  lifecycle text not null check(lifecycle in ('unsaved','draft','published','archived')),
  definition jsonb not null check(jsonb_typeof(definition)='object'),
  definition_hash text not null,
  fingerprint text check(length(fingerprint)<=80),  -- the builder's own, without step positions
  inputs jsonb not null default '[]' check(jsonb_typeof(inputs)='array'),  -- what the tester entered, in order, to run it again
  scenario jsonb check(scenario is null or jsonb_typeof(scenario)='object'),
  replay_of uuid references fms_test.runs(id) on delete set null,
  status text not null default 'ready' check(status in ('ready','waiting','on_hold','completed','failed','cancelled')),
  finish text check(finish in ('end_node','implicit','draft_boundary')),
  failure text,
  publish_check jsonb,
  starter_id uuid references public.user_profiles(id) on delete set null,
  clock_offset interval not null default interval '0',
  sandbox_flow_id uuid,
  sandbox_instance_id uuid,
  engine_hash text not null,
  state jsonb not null default '{}',
  last_seq integer not null default 0,
  last_key uuid,
  last_response jsonb,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index runs_by_creator on fms_test.runs(created_by,started_at desc);
create index runs_by_flow on fms_test.runs(tenant_id,family_id,started_at desc);
create index runs_by_age on fms_test.runs(started_at);
create index runs_by_replay on fms_test.runs(replay_of) where replay_of is not null;

create table fms_test.events(
  run_id uuid not null references fms_test.runs(id) on delete cascade,
  seq integer not null,
  type text not null,
  stage_key text,
  visit_id uuid,
  occurred_at timestamptz not null,   -- the test clock
  recorded_at timestamptz not null default clock_timestamp(),
  detail jsonb not null default '{}',
  primary key(run_id,seq)
);

create table fms_test.scenarios(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  flow_id uuid not null,
  family_id uuid not null,
  name text not null check(length(btrim(name)) between 1 and 120),
  inputs jsonb not null check(jsonb_typeof(inputs)='object'),
  expectations jsonb not null default '[]' check(jsonb_typeof(expectations)='array'),
  created_by uuid not null references public.user_profiles(id) on delete cascade,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index scenarios_name on fms_test.scenarios(family_id,lower(btrim(name)));
create index scenarios_creator on fms_test.scenarios(created_by);

create table fms_test.engine_state(
  only_row boolean primary key default true check(only_row),
  hash text not null,
  built_at timestamptz not null default now(),
  functions text[] not null,
  tables text[] not null
);
alter table fms_test.runs enable row level security;
alter table fms_test.events enable row level security;
alter table fms_test.scenarios enable row level security;
alter table fms_test.engine_state enable row level security;

-- ------------------------------------------------------------------------------------------------ what is copied
-- Entry points the studio calls. Everything they call in turn is found by following their bodies.
create function fms_test.engine_roots() returns text[] language sql immutable set search_path='' as $$
  select array['public.save_fms_flow_draft_with_audit','public.queue_fms_starter_assignments','public.assert_fms_flow_publishable','public.assert_fms_start_trigger_publishable',
    'public.preview_fms_work_transition','public.transition_fms_work_with_audit','public.start_fms_manual_with_audit',
    'public.fms_trigger_start_run','public.fms_trigger_node_eval','public.fms_trigger_source_fields',
    'public.hold_fms_instance_with_audit','public.resume_fms_instance_with_audit','public.reassign_fms_stage_with_audit',
    'public.move_fms_stage_backward_with_audit','public.request_fms_revision_with_audit','public.escalate_fms_stage_with_audit',
    'public.fms_configured_assignment_candidates','fms_upload_private.start_record']
$$;
-- Every table the engine writes. A table missing here cannot be written at all (the role has no right to the live one).
create function fms_test.shadow_tables() returns text[] language sql immutable set search_path='' as $$
  select array['fms_flows','fms_stages','fms_stage_assignees','fms_branch_rules','fms_instances','fms_instance_stages',
    'fms_instance_stage_assignees','fms_instance_checklist_items','fms_instance_outcomes','fms_instance_trigger_sources',
    'fms_execution_scopes','fms_join_arrivals','fms_visit_inputs','fms_visit_transitions','fms_stage_assignment_decisions',
    'fms_stage_assignment_intents','fms_stage_logs','fms_starter_assignments','fms_workflow_mutation_keys','fms_evidence',
    'fms_trigger_events','form_submissions','form_submission_files','notifications','audit_logs',
    'fms_upload_private.batches','fms_upload_private.rows','fms_upload_private.records']
$$;
-- Answered by the studio instead of the live function. Editing access was already decided for the signed-in person
-- by the public functions below; a linked workflow is described, never started.
create function fms_test.engine_overrides() returns text[] language sql immutable set search_path='' as $$
  select array['public.can_edit_fms_flow','public.can_manage_fms_flow','public.can_publish_fms_flow','public.start_fms_instance_with_audit']
$$;
-- Triggers of the live tables that are part of how a workflow runs. Every other trigger is a side effect.
create function fms_test.engine_triggers() returns text[] language sql immutable set search_path='' as $$
  select array['fms_flow_legacy_defaults','fms_flows_owner_franchise','fms_pin_flow_assignment','fms_pin_flow_execution',
    'fms_dynamic_stage_condition_guard','fms_instance_initial_assignment','fms_instance_legacy_defaults','fms_instance_start_path_guard',
    'fms_pin_instance_assignment','fms_pin_instance_execution','fms_prepare_visit','fms_require_assignment_form_before_completion',
    'fms_require_configured_completion_form','fms_visit_day_half_due','fms_starter_assignment_due',
    'a_form_submission_refuse_masked_numbers','fms_update_assignment_from_stage_form','form_submission_template_snapshot']
$$;
-- Side-effect and guard triggers that are knowingly left out. A new trigger must be added to one of the two lists:
-- supabase/tests/0689 fails until it is.
create function fms_test.left_out_triggers() returns text[] language sql immutable set search_path='' as $$
  select array['operational_audit_notification_event','fms_branch_rules_write_guard','tenant_realtime_fms_branch_rules','tenant_realtime_fms_evidence',
    'fms_flows_immutable','fms_flows_start_frozen','fms_flows_write_guard','fms_record_naming_publish','fms_upload_validate_flow',
    'fms_upload_validate_flow_moves','tenant_realtime_fms_flows','tenant_realtime_fms_checklists','fms_instance_outcome_immutable',
    'fms_instance_stages_pc_supervision_insert','fms_instance_stages_pc_supervision_update','fms_stage_assignment_notification_event',
    'fms_stage_completion_notification_event','fms_stage_notification_completion','tenant_realtime_fms_stages_runtime',
    'fms_completion_notification_event','fms_trigger_release_case','refuse_deleted_fms_run','tenant_realtime_fms_instances',
    'fms_stage_assignees_write_guard','tenant_realtime_fms_assignees','tenant_realtime_fms_logs','fms_stages_immutable','fms_stages_write_guard',
    'tenant_realtime_fms_definitions','fms_starter_notification_completion','tenant_realtime_fms_starters','fms_trigger_events_immutable',
    'complete_required_task_from_form_submission','fms_trigger_capture_form_submission','form_submission_notification_event',
    'form_submissions_v2_capture','tenant_realtime_forms_submissions','converge_legacy_notification_before_insert']
$$;
revoke all on function fms_test.engine_roots(),fms_test.shadow_tables(),fms_test.engine_overrides(),fms_test.engine_triggers(),fms_test.left_out_triggers() from public;

-- ------------------------------------------------------------------------------------------------ test clock, test person
-- "Now" of a run: the real time of the step plus whatever the tester added. Server time never changes.
create function fms_test.clock() returns timestamptz language sql stable set search_path='' as $$
  select coalesce(nullif(pg_catalog.current_setting('jewelos_test.clock',true),'')::timestamptz,pg_catalog.now())
$$;
-- The employee a step is tested as. Only the copied engine reads it; the signed-in identity, auth.uid() and RLS stay
-- those of the tester, who also stays the actor of the real audit row.
create function fms_test.acting_auth_uid() returns uuid language sql stable set search_path='' as $$
  select nullif(pg_catalog.current_setting('jewelos_test.acting_auth_uid',true),'')::uuid
$$;
-- Borrowed from the extensions schema, which its owner does not let other roles pass on.
create function fms_test.digest(p_value text,p_kind text) returns bytea language sql immutable security definer set search_path='' as $$ select extensions.digest(p_value,p_kind) $$;
create function fms_test.open_before_check_in(p_page text) returns boolean language sql immutable set search_path='' as $$ select true $$;
create function fms_test.check_in_first(p_user uuid) returns boolean language sql immutable set search_path='' as $$ select false $$;
revoke all on function fms_test.clock(),fms_test.acting_auth_uid(),fms_test.digest(text,text),fms_test.open_before_check_in(text),fms_test.check_in_first(uuid) from public;
grant execute on function fms_test.clock(),fms_test.acting_auth_uid(),fms_test.digest(text,text),fms_test.open_before_check_in(text),fms_test.check_in_first(uuid) to fms_test_engine;

create function fms_test.emit(p_type text,p_stage_key text,p_visit_id uuid,p_detail jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare v_run uuid:=nullif(current_setting('jewelos_test.run',true),'')::uuid; v_seq integer;
begin
  if v_run is null then return; end if;
  update fms_test.runs set last_seq=last_seq+1 where id=v_run returning last_seq into v_seq;
  if v_seq>5000 then raise exception 'This test has reached its limit of 5000 recorded events' using errcode='54000'; end if;
  insert into fms_test.events(run_id,seq,type,stage_key,visit_id,occurred_at,detail)
  values(v_run,v_seq,p_type,p_stage_key,p_visit_id,fms_test.clock(),jsonb_strip_nulls(coalesce(p_detail,'{}')));
end $$;
revoke all on function fms_test.emit(text,text,uuid,jsonb) from public;
grant execute on function fms_test.emit(text,text,uuid,jsonb) to fms_test_engine;

-- ------------------------------------------------------------------------------------------------ engine builder
create function fms_test.engine_sources() returns table(oid oid,source_name text,copy_name text)
language plpgsql stable set search_path='' as $$
declare v_seen text[]:='{}'; v_next text[]:=fms_test.engine_roots(); v_found text[];
begin
  -- Trigger functions of the copied triggers are roots too.
  select v_next||coalesce(array_agg(distinct n.nspname||'.'||p.proname),'{}') into v_next
  from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid join pg_catalog.pg_namespace cn on cn.oid=c.relnamespace
  join pg_catalog.pg_proc p on p.oid=t.tgfoid join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where not t.tgisinternal and cn.nspname='public' and c.relname=any(fms_test.shadow_tables()) and t.tgname=any(fms_test.engine_triggers());
  while cardinality(v_next)>0 loop
    v_seen:=v_seen||v_next;
    select coalesce(array_agg(distinct callee.full_name),'{}') into v_found from (
      select distinct n.nspname||'.'||target.proname full_name
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace pn on pn.oid=p.pronamespace
      cross join lateral (select distinct m[1] schema_name,m[2] name from pg_catalog.regexp_matches(pg_catalog.lower(p.prosrc),'(?:\m(public|fms_upload_private)\.)?\m([a-z_][a-z0-9_]*)\s*\(','g') m) word
      join pg_catalog.pg_proc target on target.proname=word.name
      join pg_catalog.pg_namespace n on n.oid=target.pronamespace
      join pg_catalog.pg_language l on l.oid=target.prolang
      where pn.nspname||'.'||p.proname=any(v_next) and l.lanname in ('sql','plpgsql') and target.prokind='f'
        and n.nspname=coalesce(word.schema_name,'public')
    ) callee where callee.full_name<>all(v_seen) and callee.full_name<>all(fms_test.engine_overrides());
    v_next:=v_found;
  end loop;
  return query select p.oid,(n.nspname||'.'||p.proname)::text,(case when n.nspname='fms_upload_private' then 'up_' else '' end||p.proname)::text
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace join pg_catalog.pg_language l on l.oid=p.prolang
    where n.nspname||'.'||p.proname=any(v_seen) and p.prokind='f' and l.lanname in ('sql','plpgsql');
end $$;

-- Changes whenever a live function the engine uses, or the shape of a table it writes, changes.
create function fms_test.engine_fingerprint() returns text language sql stable set search_path='' as $$
  select pg_catalog.md5(
    (select pg_catalog.string_agg(s.source_name||pg_catalog.md5(pg_catalog.pg_get_functiondef(s.oid)),',' order by s.source_name,s.oid) from fms_test.engine_sources() s)
    ||(select pg_catalog.string_agg(c.relname||'.'||a.attname||':'||a.atttypid::text||a.attnotnull::text,',' order by c.oid,a.attnum)
       from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid=a.attrelid join pg_catalog.pg_namespace n on n.oid=c.relnamespace
       where a.attnum>0 and not a.attisdropped and c.relkind='r'
         and case n.nspname when 'public' then c.relname else n.nspname||'.'||c.relname end=any(fms_test.shadow_tables())))
$$;

create function fms_test.rewrite(p_definition text,p_source_name text,p_copy_name text) returns text
language plpgsql immutable set search_path='' as $$
declare v text:=p_definition; v_own text:=split_part(p_source_name,'.',2);
begin
  v:=regexp_replace(v,'FUNCTION \S+?\(','FUNCTION fms_test.'||quote_ident(p_copy_name)||'(');
  v:=regexp_replace(v,'fms_upload_private\.(batches|rows|records)\M','up_\1','g');
  v:=regexp_replace(v,'fms_upload_private\.(\w+)(\s*\()','up_\1\2','g');
  if p_copy_name<>v_own then v:=regexp_replace(v,'\m'||v_own||'\.',p_copy_name||'.','g'); end if;
  v:=regexp_replace(v,'\mpublic\.','','g');
  v:=regexp_replace(v,'\mauth\.uid\(\)','fms_test.acting_auth_uid()','gi');
  v:=regexp_replace(v,'\m(now|clock_timestamp|statement_timestamp|transaction_timestamp)\(\)','fms_test.clock()','gi');
  v:=regexp_replace(v,'\m(extensions\.)?uuid_generate_v4\(\)','gen_random_uuid()','gi');
  v:=replace(v,'extensions.digest(','fms_test.digest(');
  -- Whether the tested employee has checked in today says nothing about the workflow. The tester's own gate still applies.
  v:=regexp_replace(v,'\mattendance\.(check_in_first|open_before_check_in)\(','fms_test.\1(','g');
  v:=regexp_replace(v,'\mcurrent_date\M','(fms_test.clock())::date','gi');
  -- The engine's own session notes never mix with those of live work in the same transaction.
  v:=replace(v,'''jewelos.','''jewelos_test.');
  -- Live reference tables are read, never locked: locking needs a right the role does not have.
  v:=regexp_replace(v,'(\mfrom\s+(form_templates|task_instances|user_profiles|branches|departments|tenants)\s[^;]*?)\s+for\s+(share|update)\M','\1','gi');
  return v;
end $$;

create function fms_test.rebuild_engine() returns text language plpgsql security definer set search_path='' as $$
declare r record; v_table text; v_copy text; v_schema text; v_hash text; v_sql text; v_functions text[]:='{}'; v_names text[];
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fms_test.rebuild_engine',0));
  -- A run in progress belongs to the engine it started on.
  update fms_test.runs set status='failed',failure='The workflow engine was updated while this test was open. Run the test again.',finished_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where status in ('ready','waiting','on_hold');

  for r in select p.oid::regprocedure::text f from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    join pg_catalog.pg_roles o on o.oid=p.proowner where n.nspname='fms_test' and o.rolname='fms_test_engine' loop
    execute 'drop function if exists '||r.f||' cascade';
  end loop;
  select array_agg(case when t like '%.%' then 'up_'||split_part(t,'.',2) else t end) into v_names from unnest(fms_test.shadow_tables()) t;
  for r in select c.relname from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='fms_test' and c.relkind='r' and c.relname=any(v_names) loop
    execute format('drop table fms_test.%I cascade',r.relname);
  end loop;
  execute 'revoke all privileges on all tables in schema public from fms_test_engine';
  execute 'revoke all privileges on all functions in schema public from fms_test_engine';
  create sequence if not exists fms_test.fms_reference_sequence;
  grant usage on sequence fms_test.fms_reference_sequence to fms_test_engine;

  foreach v_table in array fms_test.shadow_tables() loop
    v_schema:=case when v_table like '%.%' then split_part(v_table,'.',1) else 'public' end;
    v_copy:=case when v_table like '%.%' then 'up_'||split_part(v_table,'.',2) else v_table end;
    execute format('create table fms_test.%I (like %I.%I including defaults including generated including constraints including identity including indexes)',
      v_copy,v_schema,case when v_table like '%.%' then split_part(v_table,'.',2) else v_table end);
    execute format('alter table fms_test.%I enable row level security',v_copy);
    execute format('grant select,insert,update,delete on fms_test.%I to fms_test_engine',v_copy);
    for r in select a.attname,pg_catalog.pg_get_expr(d.adbin,d.adrelid) value from pg_catalog.pg_attrdef d join pg_catalog.pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum
      where d.adrelid=format('fms_test.%I',v_copy)::regclass and a.attgenerated='' and pg_catalog.pg_get_expr(d.adbin,d.adrelid)~'^(now\(\)|(extensions\.)?uuid_generate_v4\(\))$' loop
      execute format('alter table fms_test.%I alter column %I set default %s',v_copy,r.attname,case when r.value='now()' then 'fms_test.clock()' else 'gen_random_uuid()' end);
    end loop;
  end loop;
  -- Checks and generated columns of the copied tables call plain functions as the writing role.
  for r in select distinct d.refobjid::regprocedure::text f from pg_catalog.pg_depend d
    left join pg_catalog.pg_constraint k on d.classid='pg_catalog.pg_constraint'::regclass and k.oid=d.objid
    left join pg_catalog.pg_attrdef x on d.classid='pg_catalog.pg_attrdef'::regclass and x.oid=d.objid
    join pg_catalog.pg_class c on c.oid=coalesce(k.conrelid,x.adrelid) join pg_catalog.pg_namespace n on n.oid=c.relnamespace and n.nspname='fms_test'
    join pg_catalog.pg_proc p on p.oid=d.refobjid join pg_catalog.pg_namespace pn on pn.oid=p.pronamespace and pn.nspname='public'
    where d.refclassid='pg_catalog.pg_proc'::regclass loop
    execute 'grant execute on function '||r.f||' to fms_test_engine';
  end loop;

  perform set_config('search_path','fms_test, public, pg_temp',true);
  perform set_config('check_function_bodies','off',true);
  execute 'grant create on schema fms_test to fms_test_engine';
  for r in select * from fms_test.engine_sources() loop
    perform set_config('search_path','public, pg_temp',true);
    v_sql:=pg_catalog.pg_get_functiondef(r.oid);
    perform set_config('search_path','fms_test, public, pg_temp',true);
    execute fms_test.rewrite(v_sql,r.source_name,r.copy_name);
    v_functions:=v_functions||r.source_name;
  end loop;

  create function fms_test.can_edit_fms_flow(p_flow_id uuid) returns boolean language sql stable as 'select true';
  create function fms_test.can_manage_fms_flow(p_flow_id uuid) returns boolean language sql stable as 'select true';
  create function fms_test.can_publish_fms_flow(p_flow_id uuid) returns boolean language sql stable as 'select true';
  create function fms_test.start_fms_instance_with_audit(p_flow_id uuid,p_title text,p_priority public.task_priority default 'medium',p_context jsonb default '{}',p_branch_id uuid default null,p_department_id uuid default null,p_first_assignee_id uuid default null)
    returns table(instance_id uuid,reference_number text) language plpgsql as $f$
    begin
      perform fms_test.emit('effect_simulated',null,null,jsonb_build_object('effect','start_workflow','flowId',p_flow_id));
      return query select null::uuid,'not started'::text;
    end $f$;

  for r in select p.oid,p.oid::regprocedure::text f from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='fms_test' and (p.proname in (select s.copy_name from fms_test.engine_sources() s)
      or 'public.'||p.proname=any(fms_test.engine_overrides())) loop
    execute 'alter function '||r.f||' owner to fms_test_engine';
    execute 'alter function '||r.f||' security definer';
    execute 'alter function '||r.f||' set search_path to ''fms_test'', ''public'', ''pg_temp''';
    execute 'revoke all on function '||r.f||' from public';
  end loop;
  execute 'revoke create on schema fms_test from fms_test_engine';

  -- Read-only: the live tables the copied bodies name.
  for r in select distinct c.oid::regclass::text t from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    join fms_test.engine_sources() s on true join pg_catalog.pg_proc p on p.oid=s.oid
    where n.nspname='public' and c.relkind in ('r','v') and c.relname<>all(fms_test.shadow_tables())
      and p.prosrc ~* ('\m'||c.relname||'\M') loop
    execute 'grant select on '||r.t||' to fms_test_engine';
  end loop;
  -- And what they read in other schemas: tables, and functions that cannot write.
  for r in select distinct n.nspname,c.relname,p.oid::regprocedure::text f from fms_test.engine_sources() s join pg_catalog.pg_proc src on src.oid=s.oid
    cross join lateral pg_catalog.regexp_matches(src.prosrc,'\m([a-z_]+)\.([a-z_0-9]+)','g') m
    join pg_catalog.pg_namespace n on n.nspname=m[1] and n.nspname in ('customer')
    left join pg_catalog.pg_proc p on p.pronamespace=n.oid and p.proname=m[2] and p.provolatile in ('i','s')
    left join pg_catalog.pg_class c on c.relnamespace=n.oid and c.relname=m[2] and c.relkind in ('r','v')
    where p.oid is not null or c.oid is not null loop
    if r.f is not null then execute 'grant execute on function '||r.f||' to fms_test_engine'; end if;
    if r.relname is not null then execute format('grant select on %I.%I to fms_test_engine',r.nspname,r.relname); end if;
  end loop;

  for r in select t.oid,c.relname from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where not t.tgisinternal and n.nspname='public' and c.relname=any(fms_test.shadow_tables()) and t.tgname=any(fms_test.engine_triggers()) loop
    v_sql:=pg_catalog.pg_get_triggerdef(r.oid);
    v_sql:=regexp_replace(v_sql,' ON (public\.)?'||r.relname||' ',' ON fms_test.'||r.relname||' ');
    v_sql:=regexp_replace(v_sql,'EXECUTE FUNCTION (public\.|fms_test\.)?','EXECUTE FUNCTION fms_test.');
    execute v_sql;
  end loop;
  perform set_config('search_path','',true);

  create trigger zz_test_visit after insert or update on fms_test.fms_instance_stages for each row execute function fms_test.observe_visit();
  create trigger zz_test_path after insert on fms_test.fms_visit_transitions for each row execute function fms_test.observe_path();
  create trigger zz_test_decision after insert on fms_test.fms_stage_assignment_decisions for each row execute function fms_test.observe_assignment();
  create trigger zz_test_join after insert on fms_test.fms_join_arrivals for each row execute function fms_test.observe_join();
  create trigger zz_test_answers after insert on fms_test.form_submissions for each row execute function fms_test.observe_answers();
  create trigger zz_test_log after insert on fms_test.fms_stage_logs for each row execute function fms_test.observe_log();
  create trigger zz_test_notification after insert on fms_test.notifications for each row execute function fms_test.observe_notification();
  create trigger zz_test_outcome after insert on fms_test.fms_instance_outcomes for each row execute function fms_test.observe_outcome();

  v_hash:=fms_test.engine_fingerprint();
  insert into fms_test.engine_state(hash,functions,tables) values(v_hash,v_functions,fms_test.shadow_tables())
    on conflict(only_row) do update set hash=excluded.hash,functions=excluded.functions,tables=excluded.tables,built_at=pg_catalog.now();
  return v_hash;
end $$;

-- A test always runs the engine that live work runs: if a migration changed it, the copy is rebuilt first.
create function fms_test.current_engine() returns text language plpgsql security definer set search_path='' as $$
declare v_live text:=fms_test.engine_fingerprint();
begin
  if exists(select 1 from fms_test.engine_state where hash=v_live) then return v_live; end if;
  -- Two testers can notice the same change: the second waits, then uses what the first built.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fms_test.rebuild_engine',0));
  if exists(select 1 from fms_test.engine_state where hash=v_live) then return v_live; end if;
  return fms_test.rebuild_engine();
end $$;

-- ------------------------------------------------------------------------------------------------ observers
-- The events a tester sees are written by the engine's own writes, so nothing is shown that did not happen.
create function fms_test.stage_key_of(p_stage_id uuid) returns text language sql stable security definer set search_path='' as $$
  select stage_key from fms_test.fms_stages where id=p_stage_id
$$;
create function fms_test.rule_ref(p_rule_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
  select rule from fms_test.fms_branch_rules r join fms_test.fms_stages s on s.id=r.fms_stage_id
    join fms_test.runs run on run.id=nullif(current_setting('jewelos_test.run',true),'')::uuid
    cross join lateral jsonb_array_elements(run.definition->'stages') stage
    cross join lateral jsonb_array_elements(coalesce(stage->'branchRules','[]')) rule
  where r.id=p_rule_id and stage->>'key'=s.stage_key and coalesce((rule->>'order')::integer,0)=r.sort_order limit 1
$$;
create function fms_test.people(p_ids uuid[]) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.employee_name) order by x.position),'[]')
  from unnest(coalesce(p_ids,'{}')) with ordinality x(id,position) join public.user_profiles p on p.id=x.id
$$;

create function fms_test.observe_visit() returns trigger language plpgsql security definer set search_path='' as $$
declare s fms_test.fms_stages; v_rule record; v_actual jsonb; v_source fms_test.fms_instance_stages; v_ref jsonb; v_hit boolean; v_won boolean:=false;
  v_human boolean; i fms_test.fms_instances;
begin
  select * into s from fms_test.fms_stages where id=new.fms_stage_id;
  v_human:=s.step_type in ('form','task','approval');
  if tg_op='INSERT' then
    if new.outcome='condition_skipped' then
      perform fms_test.emit('stage_skipped',s.stage_key,new.id,jsonb_build_object('visit',new.visit_number,'reason','The step''s condition was not met'));
      return null;
    end if;
    perform fms_test.emit('stage_started',s.stage_key,new.id,jsonb_build_object('visit',new.visit_number,'people',fms_test.people(new.assigned_to),'dueAt',new.planned_datetime));
    if v_human and new.status<>'completed' then
      perform fms_test.emit('effect_simulated',s.stage_key,new.id,jsonb_build_object('effect','create_task','people',fms_test.people(new.assigned_to),'dueAt',new.planned_datetime));
      perform fms_test.emit('effect_simulated',s.stage_key,new.id,jsonb_build_object('effect','notify_assignment','people',fms_test.people(new.assigned_to)));
      if s.step_type='approval' then perform fms_test.emit('stage_waiting',s.stage_key,new.id,jsonb_build_object('for','approval'));
      else perform fms_test.emit('input_required',s.stage_key,new.id,jsonb_build_object('for',case when s.form_template_id is null then 'completion' else 'form' end)); end if;
    end if;
  end if;
  if new.status='blocked' and (tg_op='INSERT' or old.status is distinct from new.status) then
    perform fms_test.emit('stage_cancelled',s.stage_key,new.id,jsonb_build_object('reason',case new.outcome when 'workflow_closed' then 'The workflow reached an End Node' else 'The step was stopped' end));
  end if;
  if new.status='completed' and (tg_op='INSERT' or old.status is distinct from new.status) then
    -- Each route of this step, with the answer it read. The same rule function as live work decides.
    select * into v_source from fms_test.fms_instance_stages where id=case when s.step_type='branch' then new.previous_instance_stage_id else new.id end;
    select * into i from fms_test.fms_instances where id=new.fms_instance_id;
    for v_rule in select r.*,t.stage_key target from fms_test.fms_branch_rules r left join fms_test.fms_stages t on t.id=r.next_stage_id where r.fms_stage_id=s.id order by r.sort_order,r.id loop
      v_actual:=case v_rule.source_type when 'outcome' then to_jsonb(v_source.outcome) when 'context' then i.context->v_rule.source_key
        else (select data->v_rule.source_key from fms_test.form_submissions where id=v_source.form_submission_id) end;
      v_hit:=coalesce(fms_test.fms_rule_matches(v_rule.condition_operator,v_rule.condition_value,v_actual),false);
      v_ref:=fms_test.rule_ref(v_rule.id);
      perform fms_test.emit('condition_evaluated',s.stage_key,new.id,jsonb_build_object('ruleId',v_ref->>'id','label',v_rule.label,'source',v_rule.source_type,'sourceKey',v_rule.source_key,
        'operator',v_rule.condition_operator,'expected',v_rule.condition_value,'actual',coalesce(v_actual,'null'::jsonb),'matched',v_hit,'targetKey',v_rule.target,
        'note',case when not v_hit then 'The answer does not match' when v_won then 'Matches, but an earlier route matched first' end));
      v_won:=v_won or v_hit;
    end loop;
    perform fms_test.emit('stage_completed',s.stage_key,new.id,jsonb_build_object('visit',new.visit_number,'outcome',new.outcome,'people',fms_test.people(array[new.completed_by]),
      'dueAt',new.planned_datetime,'late',case when v_human and new.planned_datetime is not null then new.actual_datetime>new.planned_datetime end,'automatic',not v_human));
  end if;
  return null;
end $$;

create function fms_test.observe_path() returns trigger language plpgsql security definer set search_path='' as $$
declare v_source fms_test.fms_instance_stages;
begin
  select * into v_source from fms_test.fms_instance_stages where id=new.source_instance_stage_id;
  perform fms_test.emit('route_selected',fms_test.stage_key_of(v_source.fms_stage_id),v_source.id,jsonb_build_object(
    'targetKey',fms_test.stage_key_of(new.target_stage_id),'ruleId',fms_test.rule_ref(v_source.branch_rule_id)->>'id'));
  return null;
end $$;

create function fms_test.observe_assignment() returns trigger language plpgsql security definer set search_path='' as $$
declare s fms_test.fms_stages; i fms_test.fms_instances; v_source text; v_candidates uuid[]; v_day date:=(fms_test.clock() at time zone 'Asia/Kolkata')::date;
begin
  select * into s from fms_test.fms_stages where id=new.target_stage_id;
  if s.step_type not in ('form','task','approval') then return null; end if;
  select * into i from fms_test.fms_instances where id=new.fms_instance_id;
  select fms_test.stage_key_of(fms_stage_id) into v_source from fms_test.fms_instance_stages where id=new.source_instance_stage_id;
  v_candidates:=fms_test.fms_configured_assignment_candidates(s.id,new.tenant_id,i.branch_id,i.department_id,coalesce(s.planned_time_rule#>>'{assignment,mode}','fixed_employee'));
  perform fms_test.emit('assignment_resolved',s.stage_key,new.target_instance_stage_id,jsonb_build_object('method',new.assignment_method,
    'configured',s.planned_time_rule->'assignment','sourceKey',v_source,'candidates',fms_test.people(v_candidates),
    'selected',fms_test.people(new.selected_user_ids),
    'effective',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.employee_name,'working',p.working_status,
        'availability',(select a.status from public.user_availability a where a.user_profile_id=p.id and a.date=v_day limit 1))),'[]')
      from public.user_profiles p where p.id=any(new.effective_user_ids)),
    'covered',not (new.effective_user_ids<@new.selected_user_ids and new.selected_user_ids<@new.effective_user_ids)));
  return null;
end $$;

create function fms_test.observe_join() returns trigger language plpgsql security definer set search_path='' as $$
declare v_split fms_test.fms_stages; v_join fms_test.fms_stages;
begin
  select * into v_join from fms_test.fms_stages where id=new.join_stage_id;
  select d.* into v_split from fms_test.fms_execution_scopes e join fms_test.fms_instance_stages v on v.id=e.split_instance_stage_id
    join fms_test.fms_stages d on d.id=v.fms_stage_id where e.id=new.parallel_scope_id;
  perform fms_test.emit('join_waiting',v_join.stage_key,null,jsonb_build_object('rule',v_join.join_rule,
    'arrived',(select coalesce(jsonb_agg(distinct fms_test.stage_key_of(a.branch_stage_id)),'[]') from fms_test.fms_join_arrivals a where a.parallel_scope_id=new.parallel_scope_id and a.join_stage_id=new.join_stage_id),
    'expected',(select coalesce(jsonb_agg(fms_test.stage_key_of(x)),'[]') from unnest(case when v_join.join_rule='specific' then v_join.join_required_stage_ids else v_split.parallel_target_stage_ids end) x)));
  return null;
end $$;

create function fms_test.observe_answers() returns trigger language plpgsql security definer set search_path='' as $$
declare v_visit fms_test.fms_instance_stages; v_key text;
begin
  select * into v_visit from fms_test.fms_instance_stages where id=new.linked_record_id;
  v_key:=coalesce(fms_test.stage_key_of(v_visit.fms_stage_id),(select definition#>>'{stages,0,key}' from fms_test.runs where id=nullif(current_setting('jewelos_test.run',true),'')::uuid));
  perform fms_test.emit('form_validated',v_key,v_visit.id,jsonb_build_object('formTemplateId',new.form_template_id,'answers',new.data));
  perform fms_test.emit('effect_simulated',v_key,v_visit.id,jsonb_build_object('effect','save_form','count',(select count(*) from jsonb_object_keys(new.data))));
  if exists(select 1 from public.form_fields where form_template_id=new.form_template_id and field_type='phone' and nullif(new.data->>field_key,'') is not null) then
    perform fms_test.emit('effect_simulated',v_key,v_visit.id,jsonb_build_object('effect','update_customer'));
  end if;
  return null;
end $$;

create function fms_test.observe_log() returns trigger language plpgsql security definer set search_path='' as $$
declare v_key text;
begin
  if new.action not in ('condition_skipped','route_unmatched','automatic_transition_limit','follow_up_limit_reached','actor_completed','due_from_trigger','approved','rejected','revision_requested','stopped_by_end_node')
     and new.action !~ '(reassign|backward|escalat|hold)' then return null; end if;
  select fms_test.stage_key_of(fms_stage_id) into v_key from fms_test.fms_instance_stages where id=new.fms_instance_stage_id;
  perform fms_test.emit('stage_log',v_key,new.fms_instance_stage_id,jsonb_build_object('action',new.action,'people',fms_test.people(array[new.actor_id]),
    'info',(coalesce(new.details,'{}')-'stage_id'-'previous_instance_stage_id'-'target_stage_id')));
  return null;
end $$;

create function fms_test.observe_notification() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform fms_test.emit('effect_simulated',null,null,jsonb_build_object('effect','send_notification','people',fms_test.people(array[new.user_profile_id]),'title',new.title,'message',left(new.message,300)));
  return null;
end $$;

create function fms_test.observe_outcome() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform fms_test.emit('end_reached',new.end_stage_key,new.end_instance_stage_id,jsonb_build_object('outcome',new.outcome,'reasonCode',new.reason_code,'stopped',new.stopped_visit_count));
  return null;
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure::text f from pg_proc p where p.pronamespace='fms_test'::regnamespace loop execute 'revoke all on function '||r.f||' from public'; end loop;
end $$;
-- Row triggers run as their definer, but the writing role must be able to name them when the table is written.
grant execute on function fms_test.clock(),fms_test.acting_auth_uid(),fms_test.digest(text,text),fms_test.open_before_check_in(text),fms_test.check_in_first(uuid),fms_test.emit(text,text,uuid,jsonb) to fms_test_engine;

select fms_test.rebuild_engine();

-- ------------------------------------------------------------------------------------------------ reading a run
create function fms_test.project_visits(p_run fms_test.runs) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',v.id,'stageKey',s.stage_key,'visit',v.visit_number,'status',case when v.outcome='condition_skipped' then 'skipped' else v.status::text end,
    'people',fms_test.people(v.assigned_to),'dueAt',v.planned_datetime,'startedAt',v.activated_at,'finishedAt',v.actual_datetime,
    'outcome',v.outcome,'remark',v.remark,'previousVisitId',v.previous_instance_stage_id,'path',to_jsonb(v.execution_path),'scopeId',v.parallel_scope_id,
    'formSaved',v.form_submission_id is not null,'answers',(select f.data from fms_test.form_submissions f where f.id=v.form_submission_id),
    'escalations',nullif(v.escalation_count,0),
    'overdue',v.status in ('pending','in_progress','in_review','overdue') and v.planned_datetime<fms_test.clock(),
    'evidence',(select nullif(count(*),0) from fms_test.fms_evidence e where e.fms_instance_stage_id=v.id and e.removed_at is null),
    'doers',(select jsonb_agg(jsonb_build_object('id',a.user_profile_id,'name',p.employee_name,'status',a.status) order by p.employee_name) from fms_test.fms_instance_stage_assignees a join public.user_profiles p on p.id=a.user_profile_id where a.fms_instance_stage_id=v.id and a.is_active),
    'checklist',(select jsonb_agg(jsonb_build_object('key',c.item_key,'label',c.label,'required',c.is_required,'done',c.is_completed) order by c.sort_order) from fms_test.fms_instance_checklist_items c where c.fms_instance_stage_id=v.id)
  )) order by v.activated_at,v.created_at,cardinality(v.execution_path),v.id),'[]')
  from fms_test.fms_instance_stages v join fms_test.fms_stages s on s.id=v.fms_stage_id where v.fms_instance_id=p_run.sandbox_instance_id
$$;

create function fms_test.run_json(p_run fms_test.runs,p_full boolean default true) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object('id',p_run.id,'flowId',p_run.flow_id,'familyId',p_run.family_id,'flowVersion',p_run.flow_version,'flowName',p_run.flow_name,'lifecycle',p_run.lifecycle,
    'definitionHash',p_run.definition_hash,'fingerprint',p_run.fingerprint,'status',p_run.status,'finish',p_run.finish,'failure',p_run.failure,'publishCheck',p_run.publish_check,'scenario',p_run.scenario,'replayOf',p_run.replay_of,
    'starter',(select jsonb_build_object('id',u.id,'name',u.employee_name) from public.user_profiles u where u.id=p_run.starter_id),
    'testedBy',(select jsonb_build_object('id',u.id,'name',u.employee_name) from public.user_profiles u where u.id=p_run.created_by),
    'clock',pg_catalog.now()+p_run.clock_offset,'clockMoved',p_run.clock_offset<>interval '0','lastSeq',p_run.last_seq,
    'startedAt',p_run.started_at,'finishedAt',p_run.finished_at,'outcome',p_run.state->'outcome','reached',p_run.state->'reached','routes',p_run.state->'routes','title',p_run.state->'title','reference',p_run.state->'reference'))
  ||case when p_full then jsonb_build_object('definition',p_run.definition,'visits',coalesce(p_run.state->'visits','[]'),'inputs',p_run.inputs) else '{}'::jsonb end
$$;
create function fms_test.events_json(p_run_id uuid,p_after integer) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('seq',e.seq,'type',e.type,'stageKey',e.stage_key,'visitId',e.visit_id,'at',e.occurred_at,'recordedAt',e.recorded_at))||jsonb_build_object('detail',e.detail) order by e.seq),'[]')
  from fms_test.events e where e.run_id=p_run_id and e.seq>coalesce(p_after,0)
$$;

-- ------------------------------------------------------------------------------------------------ who may test
-- Testing is part of building: the permission that lets somebody edit this workflow lets them test it.
create function fms_test.assert_tester(p_flow_id uuid) returns public.user_profiles language plpgsql stable security definer set search_path='' as $$
declare a public.user_profiles:=public.current_profile();
begin
  perform public.assert_module_enabled('fms_builder');
  perform public.assert_feature_enabled('fms_builder.test_studio');
  if a.id is null or not public.current_profile_is_active() or not public.can_edit_fms_flow(p_flow_id) then
    raise exception 'Workflow testing is not available to your account' using errcode='42501';
  end if;
  return a;
end $$;
create function fms_test.readable_run(p_run_id uuid) returns fms_test.runs language plpgsql stable security definer set search_path='' as $$
declare r fms_test.runs; a public.user_profiles:=public.current_profile();
begin
  select * into r from fms_test.runs where id=p_run_id;
  perform fms_test.assert_tester(r.flow_id);
  -- Another tester's run only for someone who manages that workflow.
  if r.id is null or r.tenant_id<>a.tenant_id or (r.created_by<>a.id and (r.flow_id is null or not public.can_manage_fms_flow(r.flow_id))) then
    raise exception 'This test is not available to your account' using errcode='42501';
  end if;
  return r;
end $$;
-- Linked forms and named employees are checked as the signed-in person, before anything is copied into the test.
create function fms_test.assert_definition(p_definition jsonb,a public.user_profiles) returns void language plpgsql stable security definer set search_path='' as $$
declare v_stage jsonb; f public.form_templates;
begin
  if jsonb_typeof(p_definition) is distinct from 'object' or jsonb_typeof(p_definition->'stages') is distinct from 'array' or pg_column_size(p_definition)>262144 then raise exception 'This workflow cannot be read for a test' using errcode='22023'; end if;
  if jsonb_array_length(p_definition->'stages') not between 1 and 200 then raise exception 'Add at least one step to test this workflow' using errcode='22023'; end if;
  for v_stage in select value from jsonb_array_elements(p_definition->'stages') loop
    if nullif(v_stage->>'formTemplateId','') is not null then
      select * into f from public.form_templates where id=(v_stage->>'formTemplateId')::uuid and tenant_id=a.tenant_id;
      if f.id is null or not public.org_definition_visible(f.branch_id,f.owner_franchise_group_id) then
        raise exception 'The form linked to "%" is missing or not available to you',v_stage->>'name' using errcode='42501',detail=v_stage->>'key';
      end if;
      if f.published_at is null then raise exception 'The form linked to "%" has not been published yet',v_stage->>'name' using errcode='23514',detail=v_stage->>'key'; end if;
    end if;
    -- Saving drops a connection to a step that is not there; a test says so instead.
    if exists(select 1 from (select v_stage->>'defaultNextStageKey' key union all select value->>'nextStageKey' from jsonb_array_elements(coalesce(v_stage->'branchRules','[]'))
        union all select value#>>'{}' from jsonb_array_elements(coalesce(v_stage->'parallelTargetStageKeys','[]')) union all select value#>>'{}' from jsonb_array_elements(coalesce(v_stage->'joinRequiredStageKeys','[]'))) target
      where nullif(target.key,'') is not null and not exists(select 1 from jsonb_array_elements(p_definition->'stages') s where s->>'key'=target.key)) then
      raise exception '"%" continues to a step that no longer exists',v_stage->>'name' using errcode='23514',detail=v_stage->>'key';
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ running a test
create function fms_test.enter(r fms_test.runs,p_actor uuid) returns void language plpgsql security definer set search_path='' as $$
declare v_auth uuid;
begin
  select auth_user_id into v_auth from public.user_profiles where id=p_actor and tenant_id=r.tenant_id;
  if v_auth is null then raise exception 'Choose the employee to test this step as' using errcode='22023'; end if;
  perform set_config('jewelos_test.run',r.id::text,true);
  perform set_config('jewelos_test.acting_auth_uid',v_auth::text,true);
  perform set_config('jewelos_test.clock',(clock_timestamp()+r.clock_offset)::text,true);
  perform set_config('jewelos_test.org_scope_c_br','',true); perform set_config('jewelos_test.org_scope_c_enf','',true); perform set_config('jewelos_test.org_scope_c_co','',true);
  perform set_config('jewelos_test.cross_location_recipients','',true);
end $$;
create function fms_test.leave() returns void language sql security definer set search_path='' as $$
  select set_config('jewelos_test.run','',true),set_config('jewelos_test.acting_auth_uid','',true),set_config('jewelos_test.clock','',true); select null::void
$$;
-- Messages written for people are passed on; anything else is named without database detail.
create function fms_test.safe_message(p_state text,p_message text) returns text language sql immutable set search_path='' as $$
  select case when p_state='42501' and p_message like 'permission denied for%' then 'Stopped: this step tried to reach live data, which a test may not do'
    when p_message like 'new row for relation%' or p_message like '%violates%constraint%' then 'A value in this step is not allowed'
    when p_state in ('42501','22023','23514','23503','0A000','P0001','54000','23505') then left(p_message,500)
    when left(p_state,2)='22' then 'A value in this step has the wrong format'
    else 'This step could not be evaluated (code '||p_state||')' end
$$;

create function fms_test.settle(p_run_id uuid) returns fms_test.runs language plpgsql security definer set search_path='' as $$
declare r fms_test.runs; i fms_test.fms_instances; o fms_test.fms_instance_outcomes; v_status text; v_finish text; v_failure text;
begin
  select * into r from fms_test.runs where id=p_run_id;
  select * into i from fms_test.fms_instances where id=r.sandbox_instance_id;
  if i.id is null then return r; end if;
  select * into o from fms_test.fms_instance_outcomes where fms_instance_id=i.id;
  v_status:=case i.status::text when 'completed' then 'completed' when 'on_hold' then 'on_hold' when 'cancelled' then 'cancelled' else 'waiting' end;
  if v_status='completed' then
    v_finish:=case when o.id is not null then 'end_node' when r.lifecycle in ('published','archived') then 'implicit' else 'draft_boundary' end;
  elsif v_status='waiting' and not exists(select 1 from fms_test.fms_instance_stages where fms_instance_id=i.id and status in ('pending','in_progress','in_review','overdue')) then
    v_status:='failed'; v_failure:='No step is open and the workflow did not finish. A parallel join is waiting for a branch that cannot arrive.';
  end if;
  update fms_test.runs set status=v_status,finish=v_finish,failure=v_failure,updated_at=pg_catalog.now(),
    finished_at=case when v_status in ('completed','failed','cancelled') then pg_catalog.now() end,
    state=jsonb_strip_nulls(jsonb_build_object(
      'reached',(select jsonb_agg(distinct e.stage_key) from fms_test.events e where e.run_id=r.id and e.type='stage_started'),
      'routes',(select jsonb_agg(distinct jsonb_build_object('from',e.stage_key,'to',e.detail->>'targetKey','ruleId',e.detail->>'ruleId')) from fms_test.events e where e.run_id=r.id and e.type='route_selected'),
      'visits',fms_test.project_visits(r),'title',i.title,'reference',i.reference_number,
      'outcome',case when o.id is not null then jsonb_build_object('outcome',o.outcome,'reasonCode',o.reason_code,'stageKey',o.end_stage_key,'stageName',o.end_stage_name,'stopped',o.stopped_visit_count) end))
    where id=r.id returning * into r;
  if r.status<>'waiting' then
    perform set_config('jewelos_test.run',r.id::text,true);
    perform fms_test.emit(case r.status when 'completed' then 'run_completed' when 'failed' then 'run_failed' when 'cancelled' then 'run_cancelled' else 'run_paused' end,null,null,
      jsonb_build_object('finish',r.finish,'message',r.failure));
    select * into r from fms_test.runs where id=p_run_id;
  end if;
  return r;
end $$;

create function public.create_fms_test_run(p_flow_id uuid,p_definition jsonb,p_options jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.user_profiles:=fms_test.assert_tester(p_flow_id); f public.fms_flows; r fms_test.runs; v_engine text; v_starter uuid; v_flow uuid; v_mode text; v_message text; v_state text; v_check jsonb; v_replay uuid;
begin
  perform fms_test.assert_definition(p_definition,a);
  if jsonb_typeof(coalesce(p_options,'{}'))<>'object' or pg_column_size(p_options)>65536 then raise exception 'Invalid test options' using errcode='22023'; end if;
  if p_flow_id is not null then
    select * into f from public.fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
    if f.id is null then raise exception 'This workflow is not available to your account' using errcode='42501'; end if;
  end if;
  v_starter:=coalesce(nullif(p_options->>'starterId','')::uuid,a.id);
  if v_starter<>a.id and not exists(select 1 from public.user_profiles where id=v_starter and tenant_id=a.tenant_id) then raise exception 'Choose an employee of this company' using errcode='42501'; end if;
  if v_starter<>a.id and not public.org_recipient_allowed(v_starter) then raise exception 'This employee is outside the locations you can work with' using errcode='42501'; end if;
  v_replay:=nullif(p_options->>'replayOf','')::uuid;
  if v_replay is not null then perform fms_test.readable_run(v_replay); end if;
  v_engine:=fms_test.current_engine();
  v_mode:=coalesce(p_definition->>'startMode','form');
  insert into fms_test.runs(tenant_id,created_by,flow_id,family_id,flow_version,flow_name,lifecycle,definition,definition_hash,fingerprint,scenario,replay_of,starter_id,engine_hash)
  values(a.tenant_id,a.id,f.id,f.family_id,f.version,coalesce(nullif(btrim(p_definition->>'name'),''),'Untitled workflow'),coalesce(f.status::text,'unsaved'),p_definition,pg_catalog.md5(p_definition::text),left(p_options->>'fingerprint',80),p_options->'scenario',v_replay,v_starter,v_engine)
  returning * into r;
  insert into public.audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'fms_test_run_started','fms_test',r.id,jsonb_build_object('flow_id',p_flow_id,'lifecycle',r.lifecycle));
  begin
    perform fms_test.enter(r,a.id);
    perform fms_test.emit('run_started',null,null,jsonb_build_object('startMode',v_mode));
    v_flow:=fms_test.save_fms_flow_draft_with_audit(null,jsonb_build_object('assignment_version',coalesce((p_definition->>'assignmentVersion')::integer,case when p_flow_id is null then 2 else 1 end),
      'name',r.flow_name,'description',coalesce(p_definition->>'description',''),'scope_type',coalesce(p_definition->>'scope','tenant'),'branch_id',coalesce(p_definition->>'branchId',''),
      'department_id',coalesce(p_definition->>'departmentId',''),'trigger_type','manual','is_active',true),p_definition->'stages');
    -- Checks the live tables leave for commit belong to this step, so that their message reaches the tester.
    set constraints all immediate;
    update fms_test.fms_flows set start_mode=v_mode,module_context=nullif(p_definition->>'moduleContext',''),
      start_trigger=case v_mode when 'automatic' then p_definition->'startTrigger' when 'data_upload' then p_definition->'uploadSchema' end,
      version=coalesce(f.version,1),owner_franchise_group_id=case when f.id is null then owner_franchise_group_id else f.owner_franchise_group_id end where id=v_flow;
    begin
      perform fms_test.assert_fms_flow_publishable(v_flow); perform fms_test.assert_fms_start_trigger_publishable(v_flow);
      v_check:='{"ok":true}';
    exception when others then
      get stacked diagnostics v_message=message_text,v_state=returned_sqlstate;
      v_check:=jsonb_build_object('ok',false,'message',fms_test.safe_message(v_state,v_message));
    end;
    update fms_test.fms_flows set status='published',is_active=true,published_by=a.id where id=v_flow;
    update fms_test.runs set sandbox_flow_id=v_flow,publish_check=v_check where id=r.id;
  exception when others then
    get stacked diagnostics v_message=message_text,v_state=returned_sqlstate;
    perform set_config('jewelos_test.run',r.id::text,true);
    update fms_test.runs set status='failed',failure=fms_test.safe_message(v_state,v_message),finished_at=pg_catalog.now() where id=r.id;
    perform fms_test.emit('run_started',null,null,jsonb_build_object('startMode',v_mode));
    perform fms_test.emit('run_failed',null,null,jsonb_build_object('message',fms_test.safe_message(v_state,v_message)));
  end;
  perform fms_test.leave();
  perform fms_test.purge(a.id);
  select * into r from fms_test.runs where id=r.id;
  return jsonb_build_object('run',fms_test.run_json(r),'events',fms_test.events_json(r.id,0));
end $$;

-- "test-file" stands for an uploaded file: a record in the test area only. Nothing reaches file storage.
create function fms_test.with_files(r fms_test.runs,p_form_id uuid,p_answers jsonb,p_actor uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare f record; v jsonb:=coalesce(p_answers,'{}'); v_id uuid; v_files jsonb; v_file jsonb;
begin
  if jsonb_typeof(v)<>'object' then return v; end if;
  for f in select field_key,field_type from public.form_fields where form_template_id=p_form_id and field_type in ('file','crm_photo') and v ? field_key loop
    if f.field_type='file' and v->>f.field_key='test-file' then
      insert into fms_test.form_submission_files(tenant_id,form_template_id,field_key,storage_path,original_filename,mime_type,size_bytes,uploaded_by)
      values(r.tenant_id,p_form_id,f.field_key,r.tenant_id||'/'||p_form_id||'/'||gen_random_uuid()||'.pdf','Test file.pdf','application/pdf',1,p_actor) returning id into v_id;
      v:=jsonb_set(v,array[f.field_key],to_jsonb(v_id));
    elsif f.field_type='crm_photo' and jsonb_typeof(v#>array[f.field_key,'files'])='array' then
      v_files:='[]';
      for v_file in select value from jsonb_array_elements(v#>array[f.field_key,'files']) limit 20 loop
        if v_file->>'path'='test-file' then
          insert into fms_test.form_submission_files(tenant_id,form_template_id,field_key,storage_path,original_filename,mime_type,size_bytes,uploaded_by)
          values(r.tenant_id,p_form_id,f.field_key,r.tenant_id||'/'||p_form_id||'/'||gen_random_uuid()||'.jpg','Test photo.jpg','image/jpeg',1,p_actor) returning id into v_id;
          v_file:=jsonb_set(v_file,'{path}',to_jsonb(v_id));
        end if;
        v_files:=v_files||v_file;
      end loop;
      v:=jsonb_set(v,array[f.field_key,'files'],v_files);
    end if;
  end loop;
  return v;
end $$;

create function fms_test.start(r fms_test.runs,p_action jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare f fms_test.fms_flows; s fms_test.fms_stages; v_starter uuid; v_request jsonb; v_preview jsonb; v_result jsonb; v_instance uuid; v_types jsonb; v_eval jsonb; v_event fms_test.fms_trigger_events;
  v_row record; v_batch fms_test.up_batches; v_up fms_test.up_rows; v_open jsonb; p public.user_profiles; v_payload jsonb; v_columns text;
begin
  select * into f from fms_test.fms_flows where id=r.sandbox_flow_id;
  select * into s from fms_test.fms_stages where fms_flow_id=f.id order by sort_order,id limit 1;
  select * into p from public.user_profiles where id=r.starter_id;
  if f.start_mode='form' then
    if s.step_type<>'form' or s.form_template_id is null then raise exception 'The first step needs a linked form to start this workflow' using errcode='23514'; end if;
    -- The two live ways in: the starting form publishing gave this person, or the same form opened from the Forms Library.
    if not exists(select 1 from fms_test.fms_starter_assignments where fms_flow_id=f.id) then perform fms_test.queue_fms_starter_assignments(f.id,r.created_by); end if;
    select id into v_starter from fms_test.fms_starter_assignments where fms_flow_id=f.id and user_profile_id=r.starter_id and status='pending' limit 1;
    v_request:=jsonb_build_object('formTemplateId',s.form_template_id,'answers',fms_test.with_files(r,s.form_template_id,p_action->'answers',r.starter_id))
      ||case when v_starter is not null then jsonb_build_object('kind','starter_form','starterAssignmentId',v_starter) else jsonb_build_object('kind','flow_form','flowId',f.id) end;
    v_preview:=fms_test.preview_fms_work_transition(v_request,fms_test.handoffs(f.id,p_action->'handoffs'));
    v_open:=fms_test.open_choices(v_preview,p_action); if v_open is not null then return v_open; end if;
    v_result:=fms_test.transition_fms_work_with_audit(v_request,gen_random_uuid(),fms_test.handoffs(f.id,p_action->'handoffs'),v_preview->>'fingerprint');
    v_instance:=(v_result->>'instanceId')::uuid;
  elsif f.start_mode='manual' then
    select instance_id into v_instance from fms_test.start_fms_manual_with_audit(f.id,coalesce(nullif(btrim(p_action->>'title'),''),f.name),p_action->>'note',p_action->>'clientCode',
      nullif(p_action->>'branchId','')::uuid,nullif(p_action->>'departmentId','')::uuid,nullif(p_action->>'assigneeId','')::uuid,gen_random_uuid());
  elsif f.start_mode='automatic' then
    v_payload:=coalesce(p_action->'event','{}');
    if jsonb_typeof(v_payload)<>'object' or pg_column_size(v_payload)>65536 then raise exception 'Invalid sample entry' using errcode='22023'; end if;
    select coalesce(jsonb_object_agg(x.field_key,x.field_type),'{}') into v_types from fms_test.fms_trigger_source_fields(r.tenant_id,f.start_trigger->'source') x;
    v_eval:=fms_test.fms_trigger_node_eval(f.start_trigger->'conditions',v_payload,v_types,(fms_test.clock() at time zone 'Asia/Kolkata')::date);
    perform fms_test.emit('trigger_evaluated',null,null,jsonb_build_object('matched',coalesce((v_eval->>'r')::boolean,false),'rules',v_eval->'rules','reentry',f.start_trigger->>'reentry'));
    if not coalesce((v_eval->>'r')::boolean,false) then return '{"notStarted":true}'; end if;
    insert into fms_test.fms_trigger_events(tenant_id,source_type,event_key,source_record_id,branch_id,staff_profile_id,payload,occurred_at)
    values(r.tenant_id,f.start_trigger#>>'{source,type}','test:'||r.id,gen_random_uuid(),p.branch_id,r.starter_id,v_payload,fms_test.clock()) returning * into v_event;
    v_instance:=fms_test.fms_trigger_start_run(f,v_event,'test:'||r.id);
    if v_instance is null then perform fms_test.emit('effect_simulated',null,null,'{"effect":"trigger_review"}'); return '{"notStarted":true}'; end if;
  else
    select * into v_row from fms_test.up_validate_row(f,p,coalesce(p_action->'row','{}'));
    perform fms_test.emit('row_checked',null,null,jsonb_build_object('status',v_row.status,'message',v_row.detail,'values',v_row.payload,'key',v_row.record_key));
    if v_row.status<>'new' then raise exception '%',coalesce(v_row.detail,'The sample row is empty') using errcode='23514'; end if;
    v_batch.id:=gen_random_uuid(); v_batch.tenant_id:=r.tenant_id; v_batch.family_id:=f.family_id; v_batch.uploaded_by:=r.starter_id;
    v_up.batch_id:=v_batch.id; v_up.row_number:=1; v_up.payload:=v_row.payload; v_up.record_key:=v_row.record_key; v_up.branch_id:=v_row.branch_id; v_up.department_id:=v_row.department_id; v_up.assignee_id:=v_row.assignee_id;
    perform fms_test.up_start_record(f,v_batch,v_up);
    select instance_id into v_instance from fms_test.up_records where tenant_id=r.tenant_id and family_id=f.family_id and record_key=v_row.record_key;
  end if;
  if v_instance is null then raise exception 'The workflow did not start' using errcode='23514'; end if;
  update fms_test.runs set sandbox_instance_id=v_instance where id=r.id;
  return '{}';
end $$;

-- The studio speaks stage keys; the engine speaks ids.
create function fms_test.handoffs(p_flow_id uuid,p_choices jsonb) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('targetStageId',s.id,'userProfileId',c.value)),'[]')
  from jsonb_each_text(case when jsonb_typeof(p_choices)='object' then p_choices else '{}' end) c join fms_test.fms_stages s on s.fms_flow_id=p_flow_id and s.stage_key=c.key where c.value<>''
$$;
-- A next step nobody is chosen for yet: ask, as live work does, instead of picking someone.
create function fms_test.open_choices(p_preview jsonb,p_action jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v jsonb;
begin
  select jsonb_agg(jsonb_build_object('stageKey',fms_test.stage_key_of((d->>'targetStageId')::uuid),'stageName',d->>'stageName','employeeName',d->>'employeeName','effectiveUserId',d->>'effectiveUserId',
    'method',d->>'assignmentMethod','allowHandoff',coalesce((d->>'allowHandoff')::boolean,false),'issue',d->>'issue')) into v from jsonb_array_elements(coalesce(p_preview->'destinations','[]')) d;
  if v is null or not exists(select 1 from jsonb_array_elements(v) d where d->>'issue' is not null or (p_action->>'review')::boolean is true) then return null; end if;
  return jsonb_build_object('choices',v);
end $$;

create function fms_test.work(r fms_test.runs,p_action jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare v fms_test.fms_instance_stages; s fms_test.fms_stages; v_kind text:=p_action->>'kind'; v_request jsonb; v_preview jsonb; v_open jsonb; v_handoffs jsonb; v_target uuid;
begin
  if v_kind in ('hold','resume') then
    if v_kind='hold' then perform fms_test.hold_fms_instance_with_audit(r.sandbox_instance_id,coalesce(nullif(btrim(p_action->>'reason'),''),'Test'));
    else perform fms_test.resume_fms_instance_with_audit(r.sandbox_instance_id,coalesce(nullif(btrim(p_action->>'reason'),''),'Test')); perform fms_test.emit('run_resumed',null,null,'{}'); end if;
    return '{}';
  end if;
  select * into v from fms_test.fms_instance_stages where id=(p_action->>'visitId')::uuid and fms_instance_id=r.sandbox_instance_id;
  if v.id is null then raise exception 'This step is not part of the test' using errcode='22023'; end if;
  select * into s from fms_test.fms_stages where id=v.fms_stage_id;
  if v_kind='submit' then
    v_request:=jsonb_build_object('kind',case when s.step_type='approval' and p_action ? 'decision' then 'review' when s.form_template_id is not null and v.form_submission_id is null and p_action ? 'answers' then 'stage_form' else 'complete' end,
      'instanceStageId',v.id,'formTemplateId',s.form_template_id,'answers',fms_test.with_files(r,s.form_template_id,p_action->'answers',(select id from public.user_profiles where auth_user_id=fms_test.acting_auth_uid())),'outcome',coalesce(p_action->>'outcome',''),'decision',p_action->>'decision',
      'remark',coalesce(p_action->>'remark',''),'checklist',coalesce(p_action->'checklist','{}'));
    v_handoffs:=fms_test.handoffs(r.sandbox_flow_id,p_action->'handoffs');
    v_preview:=fms_test.preview_fms_work_transition(v_request,v_handoffs);
    v_open:=fms_test.open_choices(v_preview,p_action); if v_open is not null then return v_open; end if;
    perform fms_test.transition_fms_work_with_audit(v_request,gen_random_uuid(),v_handoffs,v_preview->>'fingerprint');
    -- As in live work, a form can be saved while the step still needs something else.
    if jsonb_array_length(coalesce(v_preview->'requirements','[]'))>0 and exists(select 1 from fms_test.fms_instance_stages where id=v.id and status in ('pending','in_progress','in_review','overdue')) then
      return jsonb_build_object('requirements',v_preview->'requirements');
    end if;
  elsif v_kind='evidence' then
    -- A stand-in record: no file is uploaded anywhere.
    insert into fms_test.fms_evidence(tenant_id,fms_instance_stage_id,storage_path,original_filename,mime_type,size_bytes,uploaded_by)
    values(r.tenant_id,v.id,r.tenant_id||'/'||v.id||'/'||gen_random_uuid()||'.pdf','Test evidence.pdf','application/pdf',1,(p_action->>'actorId')::uuid);
    perform fms_test.emit('effect_simulated',s.stage_key,v.id,'{"effect":"save_evidence"}');
  elsif v_kind='reassign' then
    perform fms_test.reassign_fms_stage_with_audit(v.id,(p_action->>'fromId')::uuid,(p_action->>'toId')::uuid,coalesce(nullif(btrim(p_action->>'reason'),''),'Test'));
    perform fms_test.emit('effect_simulated',s.stage_key,v.id,jsonb_build_object('effect','notify_assignment','people',fms_test.people(array[(p_action->>'toId')::uuid])));
  elsif v_kind='escalate' then
    perform fms_test.escalate_fms_stage_with_audit(v.id,coalesce(nullif(btrim(p_action->>'reason'),''),'Test'));
  elsif v_kind='move_back' then
    select id into v_target from fms_test.fms_stages where fms_flow_id=r.sandbox_flow_id and stage_key=p_action->>'targetKey';
    perform fms_test.move_fms_stage_backward_with_audit(v.id,v_target,coalesce(nullif(btrim(p_action->>'reason'),''),'Test'),nullif(p_action->>'assigneeId','')::uuid);
  else raise exception 'Unknown test action' using errcode='22023'; end if;
  return '{}';
end $$;

create function public.advance_fms_test_run(p_run_id uuid,p_action jsonb,p_key uuid,p_expected_seq integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.user_profiles:=public.current_profile(); r fms_test.runs; v_kind text:=p_action->>'kind'; v_actor uuid; v_result jsonb:='{}'; v_message text; v_state text; v_stage text; v_from integer; v_to timestamptz; v_was interval; v_visit record; v_response jsonb;
begin
  perform fms_test.readable_run(p_run_id);
  if p_key is null or jsonb_typeof(p_action) is distinct from 'object' or pg_column_size(p_action)>131072 then raise exception 'Invalid test action' using errcode='22023'; end if;
  select * into r from fms_test.runs where id=p_run_id for update;
  if r.created_by<>a.id then raise exception 'Only the person who started this test can continue it' using errcode='42501'; end if;
  if r.last_key=p_key then return r.last_response; end if;
  if r.last_seq is distinct from p_expected_seq then raise exception 'This test moved on in another window. Its latest state has been loaded.' using errcode='PT409'; end if;
  if r.status not in ('ready','waiting','on_hold') then raise exception 'This test is finished. Run it again to continue.' using errcode='23514'; end if;
  if r.engine_hash is distinct from (select hash from fms_test.engine_state) then raise exception 'The workflow engine was updated. Run the test again.' using errcode='23514'; end if;
  v_from:=r.last_seq;
  perform set_config('jewelos_test.run',r.id::text,true);
  if v_kind='cancel' then
    update fms_test.runs set status='cancelled',finished_at=pg_catalog.now(),updated_at=pg_catalog.now() where id=r.id;
    perform fms_test.emit('run_cancelled',null,null,'{}');
  elsif v_kind='clock' then
    v_to:=case when p_action ? 'to' then (p_action->>'to')::timestamptz else clock_timestamp()+r.clock_offset+make_interval(mins=>(p_action->>'minutes')::integer) end;
    if v_to<clock_timestamp()+r.clock_offset or v_to>clock_timestamp()+interval '5 years' then raise exception 'The test clock only moves forward, up to five years' using errcode='22023'; end if;
    v_was:=r.clock_offset;
    update fms_test.runs set clock_offset=v_to-clock_timestamp() where id=r.id returning * into r;
    perform set_config('jewelos_test.clock',v_to::text,true);
    update fms_test.runs set inputs=inputs||jsonb_build_object('kind','clock','minutes',greatest(1,round(extract(epoch from v_to-clock_timestamp()-v_was)/60))) where id=r.id and jsonb_array_length(inputs)<500;
    perform fms_test.emit('clock_advanced',null,null,jsonb_build_object('to',v_to));
    for v_visit in select v.id,v.planned_datetime,v.assigned_to,s.stage_key,s.can_escalate from fms_test.fms_instance_stages v join fms_test.fms_stages s on s.id=v.fms_stage_id
      where v.fms_instance_id=r.sandbox_instance_id and v.status in ('pending','in_progress','in_review','overdue') and v.planned_datetime<v_to
        and not exists(select 1 from fms_test.events e where e.run_id=r.id and e.visit_id=v.id and e.type='stage_overdue') loop
      perform fms_test.emit('stage_overdue',v_visit.stage_key,v_visit.id,jsonb_build_object('dueAt',v_visit.planned_datetime,'canEscalate',coalesce(v_visit.can_escalate,false)));
      perform fms_test.emit('effect_simulated',v_visit.stage_key,v_visit.id,jsonb_build_object('effect','remind_overdue','people',fms_test.people(v_visit.assigned_to)));
    end loop;
    r:=fms_test.settle(r.id);
  else
    if (v_kind='start')<>(r.status='ready') then raise exception 'This action does not fit the current state of the test' using errcode='23514'; end if;
    v_actor:=case when v_kind='start' then r.starter_id else coalesce(nullif(p_action->>'actorId','')::uuid,a.id) end;
    -- A step may be tested as someone it is assigned to, or as an employee the tester can already work with.
    if v_actor<>a.id and v_actor is distinct from r.starter_id and not public.org_recipient_allowed(v_actor)
      and not exists(select 1 from fms_test.fms_instance_stages where id=nullif(p_action->>'visitId','')::uuid and fms_instance_id=r.sandbox_instance_id and v_actor=any(assigned_to)) then
      raise exception 'This employee is outside the locations you can work with' using errcode='42501';
    end if;
    select s.stage_key into v_stage from fms_test.fms_instance_stages v join fms_test.fms_stages s on s.id=v.fms_stage_id where v.id=nullif(p_action->>'visitId','')::uuid;
    if v_kind='start' then v_stage:=r.definition#>>'{stages,0,key}'; end if;
    begin
      perform fms_test.enter(r,v_actor);
      if v_kind='start' then v_result:=fms_test.start(r,p_action); else v_result:=fms_test.work(r,p_action); end if;
    exception when others then
      -- The step's own writes are gone with this block; the run keeps its last good state and the reason.
      get stacked diagnostics v_message=message_text,v_state=returned_sqlstate;
      v_result:=jsonb_build_object('error',fms_test.safe_message(v_state,v_message));
      perform set_config('jewelos_test.run',r.id::text,true);
      perform set_config('jewelos_test.clock',(clock_timestamp()+r.clock_offset)::text,true);
      perform fms_test.emit('stage_failed',v_stage,nullif(p_action->>'visitId','')::uuid,jsonb_build_object('message',v_result->>'error','code',v_state,'action',v_kind));
    end;
    perform set_config('jewelos_test.acting_auth_uid','',true);
    if not v_result ? 'error' and not v_result ? 'choices' then
      update fms_test.runs set inputs=inputs||jsonb_strip_nulls((p_action-'visitId')||jsonb_build_object('stageKey',v_stage,
        'visit',(select visit_number from fms_test.fms_instance_stages where id=nullif(p_action->>'visitId','')::uuid))) where id=r.id and jsonb_array_length(inputs)<500;
      r:=fms_test.settle(r.id);
    end if;
    -- An entry the trigger does not accept is a finished test: nothing would have started.
    if v_result ? 'notStarted' then
      update fms_test.runs set status='completed',finished_at=pg_catalog.now(),updated_at=pg_catalog.now() where id=r.id;
      perform fms_test.emit('run_completed',null,null,'{"notStarted":true}');
    end if;
  end if;
  perform fms_test.leave();
  select * into r from fms_test.runs where id=r.id;
  v_response:=jsonb_build_object('run',fms_test.run_json(r),'events',fms_test.events_json(r.id,v_from),'result',v_result);
  update fms_test.runs set last_key=p_key,last_response=v_response,updated_at=pg_catalog.now() where id=r.id;
  return v_response;
end $$;

create function public.get_fms_test_run(p_run_id uuid,p_after_seq integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r fms_test.runs:=fms_test.readable_run(p_run_id);
begin return jsonb_build_object('run',fms_test.run_json(r)||jsonb_build_object('mine',r.created_by=(public.current_profile()).id),'events',fms_test.events_json(r.id,p_after_seq)); end $$;

create function public.list_fms_test_runs(p_flow_id uuid default null,p_limit integer default 30) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.user_profiles:=fms_test.assert_tester(p_flow_id); v_family uuid; v_all boolean;
begin
  select family_id into v_family from public.fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
  v_all:=p_flow_id is not null and public.can_manage_fms_flow(p_flow_id);
  return (select coalesce(jsonb_agg(fms_test.run_json(x::fms_test.runs,false) order by x.started_at desc),'[]') from (
    select * from fms_test.runs r where r.tenant_id=a.tenant_id and (r.created_by=a.id or v_all)
      and case when p_flow_id is null then r.flow_id is null and r.created_by=a.id else r.family_id=v_family end
    order by r.started_at desc limit least(greatest(coalesce(p_limit,30),1),100)) x);
end $$;

-- ------------------------------------------------------------------------------------------------ saved scenarios
create function public.list_fms_test_scenarios(p_flow_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.user_profiles:=fms_test.assert_tester(p_flow_id);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'inputs',s.inputs,'expectations',s.expectations,'updatedAt',s.updated_at) order by lower(s.name)),'[]')
    from fms_test.scenarios s join public.fms_flows f on f.id=p_flow_id and f.family_id=s.family_id and f.tenant_id=a.tenant_id where s.tenant_id=a.tenant_id);
end $$;
create function public.save_fms_test_scenario(p_flow_id uuid,p_name text,p_inputs jsonb,p_expectations jsonb default '[]',p_scenario_id uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare a public.user_profiles:=fms_test.assert_tester(p_flow_id); f public.fms_flows; v_id uuid;
begin
  select * into f from public.fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
  if f.id is null then raise exception 'Save the workflow as a draft before saving a test scenario' using errcode='23514'; end if;
  if jsonb_typeof(p_inputs) is distinct from 'object' or jsonb_typeof(p_expectations) is distinct from 'array' or pg_column_size(p_inputs)+pg_column_size(p_expectations)>131072 then raise exception 'This scenario is too large to save' using errcode='22023'; end if;
  if p_scenario_id is null then
    if (select count(*) from fms_test.scenarios where family_id=f.family_id)>=50 then raise exception 'A workflow can keep up to 50 test scenarios' using errcode='23514'; end if;
    insert into fms_test.scenarios(tenant_id,flow_id,family_id,name,inputs,expectations,created_by,updated_by) values(a.tenant_id,f.id,f.family_id,btrim(p_name),p_inputs,p_expectations,a.id,a.id) returning id into v_id;
  else
    update fms_test.scenarios set name=btrim(p_name),inputs=p_inputs,expectations=p_expectations,updated_by=a.id,updated_at=pg_catalog.now() where id=p_scenario_id and family_id=f.family_id and tenant_id=a.tenant_id returning id into v_id;
    if v_id is null then raise exception 'This scenario is no longer available' using errcode='23514'; end if;
  end if;
  insert into public.audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'fms_test_scenario_saved','fms_test',v_id,jsonb_build_object('flow_id',p_flow_id));
  return v_id;
exception when unique_violation then raise exception 'A scenario with this name already exists' using errcode='23505';
end $$;
create function public.delete_fms_test_scenario(p_flow_id uuid,p_scenario_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare a public.user_profiles:=fms_test.assert_tester(p_flow_id);
begin
  delete from fms_test.scenarios s using public.fms_flows f where s.id=p_scenario_id and f.id=p_flow_id and f.family_id=s.family_id and f.tenant_id=a.tenant_id and s.tenant_id=a.tenant_id;
  if not found then raise exception 'This scenario is no longer available' using errcode='23514'; end if;
  insert into public.audit_logs(tenant_id,actor_user_id,action,module,record_id) values(a.tenant_id,a.id,'fms_test_scenario_deleted','fms_test',p_scenario_id);
end $$;

-- ------------------------------------------------------------------------------------------------ retention
-- Tests are kept 30 days, and the newest 50 per tester. Passing a person trims only theirs (at the start of a test).
create function fms_test.purge(p_person uuid default null) returns integer language plpgsql security definer set search_path='' as $$
declare v_runs uuid[]; v_flows uuid[]; v_visits uuid[]; v_instances uuid[];
begin
  select coalesce(array_agg(id),'{}'),coalesce(array_agg(sandbox_flow_id) filter(where sandbox_flow_id is not null),'{}') into v_runs,v_flows from (
    select id,sandbox_flow_id from (select id,sandbox_flow_id,started_at,row_number() over(partition by created_by order by started_at desc) place from fms_test.runs where p_person is null or created_by=p_person) x
    where x.place>50 or x.started_at<pg_catalog.now()-interval '30 days' limit 500) old;
  if cardinality(v_runs)=0 then return 0; end if;
  select coalesce(array_agg(id),'{}') into v_instances from fms_test.fms_instances where fms_flow_id=any(v_flows);
  select coalesce(array_agg(id),'{}') into v_visits from fms_test.fms_instance_stages where fms_instance_id=any(v_instances);
  delete from fms_test.form_submission_files where form_submission_id in (select form_submission_id from fms_test.fms_instance_stages where id=any(v_visits));
  delete from fms_test.form_submissions where id in (select form_submission_id from fms_test.fms_instance_stages where id=any(v_visits));
  delete from fms_test.fms_stage_logs where fms_instance_stage_id=any(v_visits);
  delete from fms_test.fms_evidence where fms_instance_stage_id=any(v_visits);
  delete from fms_test.fms_instance_checklist_items where fms_instance_stage_id=any(v_visits);
  delete from fms_test.fms_instance_stage_assignees where fms_instance_stage_id=any(v_visits);
  delete from fms_test.fms_visit_transitions where source_instance_stage_id=any(v_visits);
  delete from fms_test.fms_visit_inputs where target_instance_stage_id=any(v_visits);
  delete from fms_test.fms_join_arrivals where source_instance_stage_id=any(v_visits);
  delete from fms_test.fms_stage_assignment_decisions where fms_instance_id=any(v_instances);
  delete from fms_test.fms_stage_assignment_intents where fms_instance_id=any(v_instances);
  delete from fms_test.fms_execution_scopes where fms_instance_id=any(v_instances);
  delete from fms_test.fms_instance_outcomes where fms_instance_id=any(v_instances);
  delete from fms_test.fms_instance_trigger_sources where fms_instance_id=any(v_instances);
  delete from fms_test.up_records where instance_id=any(v_instances);
  delete from fms_test.fms_instance_stages where id=any(v_visits);
  delete from fms_test.fms_instances where id=any(v_instances);
  delete from fms_test.fms_starter_assignments where fms_flow_id=any(v_flows);
  delete from fms_test.fms_branch_rules where fms_stage_id in (select id from fms_test.fms_stages where fms_flow_id=any(v_flows));
  delete from fms_test.fms_stage_assignees where fms_stage_id in (select id from fms_test.fms_stages where fms_flow_id=any(v_flows));
  delete from fms_test.fms_stages where fms_flow_id=any(v_flows);
  delete from fms_test.fms_flows where id=any(v_flows);
  delete from fms_test.runs where id=any(v_runs);
  -- Engine notes with no reader once their step has ended.
  delete from fms_test.audit_logs where created_at<pg_catalog.now()-interval '1 day';
  delete from fms_test.notifications where created_at<pg_catalog.now()-interval '1 day';
  delete from fms_test.fms_workflow_mutation_keys where created_at<pg_catalog.now()-interval '1 day';
  delete from fms_test.fms_trigger_events where received_at<pg_catalog.now()-interval '30 days';
  return cardinality(v_runs);
end $$;
select cron.schedule('fms-test-retention','50 21 * * *','select fms_test.purge()');

do $$ declare r record; begin
  for r in select p.oid::regprocedure::text f from pg_proc p join pg_roles o on o.oid=p.proowner where p.pronamespace='fms_test'::regnamespace and o.rolname<>'fms_test_engine' loop
    execute 'revoke all on function '||r.f||' from public,anon,authenticated,service_role';
  end loop;
  for r in select p.oid::regprocedure::text f from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('create_fms_test_run','advance_fms_test_run','get_fms_test_run','list_fms_test_runs','list_fms_test_scenarios','save_fms_test_scenario','delete_fms_test_scenario') loop
    execute 'revoke all on function '||r.f||' from public,anon,service_role';
    execute 'grant execute on function '||r.f||' to authenticated';
  end loop;
end $$;
grant execute on function fms_test.clock(),fms_test.acting_auth_uid(),fms_test.digest(text,text),fms_test.open_before_check_in(text),fms_test.check_in_first(uuid),fms_test.emit(text,text,uuid,jsonb) to fms_test_engine;
reset check_function_bodies;
