-- Data migration for any published FMS: the old sheet's leads, every follow-up and their real dates become ordinary
-- runs and visits. docs/FMS_DATA_MIGRATION.md. Nothing is notified, captured into a CRM or scored for past work.
set search_path=public,extensions;

-- ---------------------------------------------------------------------------------------------
-- 1. Past work is marked, so task scores leave it out
-- ---------------------------------------------------------------------------------------------
alter table public.fms_instance_stages add column imported boolean not null default false;
comment on column public.fms_instance_stages.imported is 'A visit that happened before JewelOS, brought in by Data migration (0685). History, never scored work.';

do $$
declare body text; amended text;
begin
  select replace(pg_get_functiondef(p.oid),E'\r','') into strict body from pg_proc p where p.proname='performance_work_rows_v2' and p.pronamespace='public'::regnamespace;
  amended:=replace(body,$m$where fi.tenant_id=p_tenant and p_kind in ('all','fms') and ($m$,$m$where fi.tenant_id=p_tenant and not v.imported and p_kind in ('all','fms') and ($m$);
  if amended=body then raise exception 'The task counting contract changed'; end if;
  execute amended;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Side effects stay quiet while a migration writes history. Only the functions below set the setting,
--    and only for their own transaction; every other insert behaves exactly as before.
-- ---------------------------------------------------------------------------------------------
create function public.fms_migration_writing() returns boolean language sql stable set search_path='' as $$
  select coalesce(current_setting('jewelos.fms_migration',true),'')='on'
$$;
revoke all on function public.fms_migration_writing() from public,anon;
grant execute on function public.fms_migration_writing() to authenticated,service_role;

do $$
declare t record; definition text;
begin
  for t in select g.oid,g.tgname,g.tgrelid::regclass::text rel from pg_trigger g
    where not g.tgisinternal and (g.tgrelid::regclass::text,g.tgname::text) in (
      ('fms_instance_stages','fms_stage_assignment_notification_event'),('fms_instance_stages','fms_instance_stages_pc_supervision_insert'),
      ('fms_instance_stages','tenant_realtime_fms_stages_runtime'),('fms_instances','tenant_realtime_fms_instances'),('fms_stage_logs','tenant_realtime_fms_logs'),
      ('form_submissions','form_submission_notification_event'),('form_submissions','fms_trigger_capture_form_submission'),('form_submissions','tenant_realtime_forms_submissions')) loop
    definition:=pg_get_triggerdef(t.oid);
    if definition ~ ' WHEN \(' then raise exception 'Trigger % already has a condition',t.tgname; end if;
    execute format('drop trigger %I on %s',t.tgname,t.rel);
    execute replace(definition,' FOR EACH ROW EXECUTE',' FOR EACH ROW WHEN (not public.fms_migration_writing()) EXECUTE');
  end loop;
  if (select count(*) from pg_trigger where not tgisinternal and pg_get_triggerdef(oid) like '%fms_migration_writing%')<>8 then
    raise exception 'An FMS or form trigger this migration relies on is missing';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Storage
-- ---------------------------------------------------------------------------------------------
create schema fms_migration_private;
revoke all on schema fms_migration_private from public,anon,authenticated,service_role;

create table fms_migration_private.batches (
  id uuid primary key,
  tenant_id uuid not null references tenants(id),
  flow_id uuid not null references fms_flows(id) on delete cascade,
  family_id uuid not null,
  uploaded_by uuid not null references user_profiles(id),
  file_name text not null check (length(file_name) between 1 and 180),
  total_records integer not null check (total_records between 1 and 50000),
  total_rows integer not null check (total_rows between 1 and 200000),
  mapping jsonb not null default '{}' check (jsonb_typeof(mapping)='object'),
  status text not null default 'draft' check (status in ('draft','ready','running','done','undone')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index fms_migration_batches_family on fms_migration_private.batches(tenant_id,family_id,created_at desc,id);

-- One row per record of the old sheet, for this file.
create table fms_migration_private.items (
  batch_id uuid not null references fms_migration_private.batches(id) on delete cascade,
  position integer not null check (position between 1 and 50000),
  record_key text not null check (length(record_key) between 1 and 120),
  content_hash bytea not null,
  payload jsonb,
  status text not null default 'new' check (status in ('new','update','unchanged','worked','deleted','taken','imported','updated','failed')),
  detail text,
  primary key (batch_id,position),
  unique (batch_id,record_key)
);
create index fms_migration_items_status on fms_migration_private.items(batch_id,status,position);

-- What was brought in, kept for good: the run and the sheet's own rows, word for word.
create table fms_migration_private.records (
  tenant_id uuid not null references tenants(id),
  family_id uuid not null,
  record_key text not null,
  batch_id uuid not null references fms_migration_private.batches(id),
  instance_id uuid unique references fms_instances(id) on delete set null,
  content_hash bytea not null,
  source_rows jsonb not null,
  visit_count integer not null,
  log_count integer not null,
  run_status text not null,
  imported_at timestamptz not null default now(),
  primary key (tenant_id,family_id,record_key)
);
create index fms_migration_records_batch on fms_migration_private.records(batch_id);

-- Rows of the file that belong to no record. Kept and shown, so nothing of the file is lost silently.
create table fms_migration_private.leftovers (
  batch_id uuid not null references fms_migration_private.batches(id) on delete cascade,
  position integer not null check (position between 1 and 200000),
  reason text not null check (length(reason) between 1 and 300),
  source_row jsonb not null,
  primary key (batch_id,position)
);
alter table fms_migration_private.batches enable row level security;
alter table fms_migration_private.items enable row level security;
alter table fms_migration_private.records enable row level security;
alter table fms_migration_private.leftovers enable row level security;
revoke all on all tables in schema fms_migration_private from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. Who may migrate, and into what
-- ---------------------------------------------------------------------------------------------
create function fms_migration_private.actor() returns user_profiles
language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=current_profile();
begin
  perform assert_module_enabled('fms_builder');
  perform assert_feature_enabled('fms_builder.data_migration');
  if a.id is null or not current_profile_is_active() or not module_accessible('fms_builder',false) then
    raise exception 'Data migration is not available to your account' using errcode='42501';
  end if;
  return a;
end $$;

create function fms_migration_private.get_batch(p_batch uuid,p_lock boolean) returns fms_migration_private.batches
language plpgsql security definer set search_path=public as $$
declare a user_profiles:=fms_migration_private.actor(); b fms_migration_private.batches;
begin
  if p_lock then select * into b from fms_migration_private.batches where id=p_batch and tenant_id=a.tenant_id for update;
  else select * into b from fms_migration_private.batches where id=p_batch and tenant_id=a.tenant_id; end if;
  if b.id is null or not can_manage_fms_flow(b.flow_id) then raise exception 'This migration is not available to your account' using errcode='42501'; end if;
  return b;
end $$;

-- The version new work starts on. Records go into it, so open ones continue on today's steps.
create function fms_migration_private.assert_live(p_flow uuid) returns fms_flows
language plpgsql stable security definer set search_path=public as $$
declare f fms_flows;
begin
  select * into f from fms_flows where id=p_flow;
  if f.id is null or f.status<>'published' or f.execution_version<>2 or exists(select 1 from fms_flows n where n.tenant_id=f.tenant_id and n.family_id=f.family_id and n.version>f.version and n.status='published') then
    raise exception 'Publish this workflow and start the migration on its newest version' using errcode='23514';
  end if;
  if f.start_mode='data_upload' and (select count(*) from jsonb_array_elements(f.start_trigger->'fields') x where x->>'unique'='true')<>1 then
    raise exception 'This workflow uses more than one Unique Key. Data migration needs exactly one.' using errcode='23514';
  end if;
  return f;
end $$;

create function begin_fms_migration(p_flow_id uuid,p_batch_id uuid,p_file_name text,p_total_records integer,p_total_rows integer,p_mapping jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles:=fms_migration_private.actor(); f fms_flows;
begin
  if p_flow_id is null or not can_manage_fms_flow(p_flow_id) then raise exception 'You cannot migrate data into this workflow' using errcode='42501'; end if;
  f:=fms_migration_private.assert_live(p_flow_id);
  if p_batch_id is null or jsonb_typeof(p_mapping) is distinct from 'object' or pg_column_size(p_mapping)>262144 then raise exception 'Invalid migration request' using errcode='22023'; end if;
  -- Files that were checked and never imported hold customer rows. They do not stay.
  delete from fms_migration_private.batches b where b.tenant_id=a.tenant_id and b.status in ('draft','ready') and b.created_at<now()-interval '7 days';
  insert into fms_migration_private.batches(id,tenant_id,flow_id,family_id,uploaded_by,file_name,total_records,total_rows,mapping)
  values(p_batch_id,a.tenant_id,f.id,f.family_id,a.id,left(btrim(p_file_name),180),p_total_records,p_total_rows,p_mapping);
  return p_batch_id;
end $$;

create function append_fms_migration_records(p_batch_id uuid,p_first integer,p_records jsonb)
returns integer language plpgsql security definer set search_path=public,extensions as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true); item record; n integer;
begin
  if b.status<>'draft' then raise exception 'This migration was already checked' using errcode='23514'; end if;
  if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records) not between 1 and 500 or pg_column_size(p_records)>4194304
    or p_first is null or p_first<1 or p_first+jsonb_array_length(p_records)-1>b.total_records then
    raise exception 'Invalid migration chunk' using errcode='22023';
  end if;
  for item in select value,ordinality from jsonb_array_elements(p_records) with ordinality loop
    n:=p_first+item.ordinality-1;
    if coalesce(btrim(item.value->>'key'),'')='' or length(item.value->>'key')>120 or jsonb_typeof(item.value->'visits') is distinct from 'array'
      or jsonb_typeof(item.value->'state') is distinct from 'object' or jsonb_typeof(item.value->'rows') is distinct from 'array' then
      raise exception 'Record % is incomplete',n using errcode='22023';
    end if;
    insert into fms_migration_private.items(batch_id,position,record_key,content_hash,payload)
    values(b.id,n,item.value->>'key',digest((item.value->'rows')::text,'sha256'),item.value)
    on conflict(batch_id,position) do nothing;
  end loop;
  return p_first+jsonb_array_length(p_records)-1;
end $$;

create function append_fms_migration_leftovers(p_batch_id uuid,p_first integer,p_rows jsonb)
returns integer language plpgsql security definer set search_path=public as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true);
begin
  if b.status<>'draft' then raise exception 'This migration was already checked' using errcode='23514'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 or pg_column_size(p_rows)>4194304 or p_first is null or p_first<1 then
    raise exception 'Invalid migration chunk' using errcode='22023';
  end if;
  insert into fms_migration_private.leftovers(batch_id,position,reason,source_row)
  select b.id,p_first+x.ordinality-1,left(x.value->>'reason',300),x.value->'row' from jsonb_array_elements(p_rows) with ordinality x
  on conflict do nothing;
  return p_first+jsonb_array_length(p_rows)-1;
end $$;

-- Whether anybody has worked on the run since it was brought in. Such a run is never replaced or removed.
create function fms_migration_private.untouched(r fms_migration_private.records) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from fms_instances i where i.id=r.instance_id and i.status::text=r.run_status)
    and (select count(*) from fms_instance_stages v where v.fms_instance_id=r.instance_id)=r.visit_count
    and (select count(*) from fms_stage_logs l join fms_instance_stages v on v.id=l.fms_instance_stage_id where v.fms_instance_id=r.instance_id)=r.log_count
    and not exists(select 1 from fms_evidence e join fms_instance_stages v on v.id=e.fms_instance_stage_id where v.fms_instance_id=r.instance_id)
$$;

create function fms_migration_private.summary(p_batch uuid) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('id',b.id,'status',b.status,'fileName',b.file_name,'records',b.total_records,'rows',b.total_rows,'createdAt',b.created_at,'finishedAt',b.finished_at,
    'uploader',(select employee_name from user_profiles where id=b.uploaded_by),'version',(select version from fms_flows where id=b.flow_id),
    'counts',(select coalesce(jsonb_object_agg(s.status,s.n),'{}') from (select status,count(*) n from fms_migration_private.items where batch_id=b.id group by status) s),
    'leftovers',(select count(*) from fms_migration_private.leftovers where batch_id=b.id),
    'keptRows',(select coalesce(sum(jsonb_array_length(r.source_rows)),0) from fms_migration_private.records r where r.batch_id=b.id))
  from fms_migration_private.batches b where b.id=p_batch
$$;

create function prepare_fms_migration(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true);
begin
  if b.status='draft' then
    perform fms_migration_private.assert_live(b.flow_id);
    if (select count(*) from fms_migration_private.items where batch_id=b.id)<>b.total_records
      or (select coalesce(sum(jsonb_array_length(payload->'rows')),0) from fms_migration_private.items where batch_id=b.id)
        +(select count(*) from fms_migration_private.leftovers where batch_id=b.id)<>b.total_rows then
      raise exception 'Some rows of the file did not arrive. Check the file again.' using errcode='23514';
    end if;
    update fms_migration_private.items m set status=case when r.instance_id is null then 'deleted' when r.content_hash=m.content_hash then 'unchanged'
        when fms_migration_private.untouched(r) then 'update' else 'worked' end
      from fms_migration_private.records r where m.batch_id=b.id and r.tenant_id=b.tenant_id and r.family_id=b.family_id and r.record_key=m.record_key;
    update fms_migration_private.items m set status='taken' where m.batch_id=b.id and m.status='new'
      and exists(select 1 from fms_instances i where i.tenant_id=b.tenant_id and i.reference_number=m.record_key);
    update fms_migration_private.batches set status='ready' where id=b.id;
  end if;
  return fms_migration_private.summary(b.id);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. One record
-- ---------------------------------------------------------------------------------------------
create function fms_migration_private.person(b fms_migration_private.batches,p_id text) returns user_profiles
language plpgsql stable security definer set search_path=public as $$
declare u user_profiles;
begin
  if p_id is null then return null; end if;
  select * into u from user_profiles where id=p_id::uuid and tenant_id=b.tenant_id;
  if u.id is null then raise exception 'An employee of this record was not found' using errcode='23514'; end if;
  return u;
end $$;

-- Saves the answers of one old form. The questions are kept with them, only those answered.
create function fms_migration_private.save_form(b fms_migration_private.batches,s fms_stages,p_answers jsonb,p_by uuid,p_at timestamptz,p_branch uuid,p_department uuid,p_visit uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
  if s.form_template_id is null or jsonb_typeof(p_answers) is distinct from 'object' or p_answers='{}' then return null; end if;
  if exists(select 1 from jsonb_object_keys(p_answers) k where not exists(select 1 from form_fields f where f.form_template_id=s.form_template_id and f.field_key=k)) then
    raise exception 'An answer does not belong to the form of %',s.name using errcode='23514';
  end if;
  insert into form_submissions(tenant_id,branch_id,department_id,form_template_id,linked_module,linked_record_id,data,submitted_by,submitted_at,status,template_snapshot)
  select b.tenant_id,p_branch,p_department,t.id,case when p_visit is not null then 'fms_stage' end,p_visit,p_answers,p_by,p_at,'submitted',
    jsonb_build_object('template',to_jsonb(t),'fields',coalesce((select jsonb_agg(to_jsonb(f) order by f.sort_order,f.id) from form_fields f where f.form_template_id=t.id and p_answers ? f.field_key),'[]'))
  from form_templates t where t.id=s.form_template_id and t.tenant_id=b.tenant_id returning id into v_id;
  return v_id;
end $$;

-- One visit, chained exactly as the engine chains them: coming back to a step starts a new pass.
create function fms_migration_private.add_visit(i fms_instances,s fms_stages,p_prior uuid,p_status text,p_assigned uuid[],p_by uuid,p_at timestamptz,p_due timestamptz,p_outcome text,p_remark text)
returns uuid language plpgsql security definer set search_path=public as $$
declare prior fms_instance_stages; back uuid; path uuid[]; pass uuid; v_id uuid:=gen_random_uuid(); done boolean:=p_status='completed';
begin
  select * into prior from fms_instance_stages where id=p_prior;
  path:=coalesce(prior.execution_path,'{}'); pass:=coalesce(prior.execution_scope_id,gen_random_uuid());
  select x.id into back from unnest(path) with ordinality p(id,n) join fms_instance_stages x on x.id=p.id where x.fms_stage_id=s.id order by p.n desc limit 1;
  if back is not null then path:=path[1:array_position(path,back)-1]; pass:=gen_random_uuid(); end if;
  insert into fms_instance_stages(id,fms_instance_id,fms_stage_id,status,assigned_to,planned_datetime,activated_at,actual_datetime,completed_by,previous_instance_stage_id,
    execution_scope_id,execution_path,outcome,remark,created_at,updated_at,imported)
  values(v_id,i.id,s.id,p_status::task_status,p_assigned,p_due,p_at,case when done then p_at end,case when done then p_by end,p_prior,pass,path,nullif(btrim(p_outcome),''),nullif(btrim(p_remark),''),
    p_at,p_at,done);
  if p_prior is not null then
    insert into fms_visit_transitions(source_instance_stage_id,target_stage_id,target_instance_stage_id) values(p_prior,s.id,v_id) on conflict do nothing;
  end if;
  insert into fms_instance_stage_assignees(tenant_id,fms_instance_stage_id,user_profile_id,status,assigned_by,assigned_at,completed_at,is_active)
  select i.tenant_id,v_id,x,case when done then 'completed' else 'assigned' end,i.started_by,p_at,case when done then p_at end,true from unnest(p_assigned) x;
  return v_id;
end $$;

create function fms_migration_private.import_record(b fms_migration_private.batches,f fms_flows,m fms_migration_private.items) returns void
language plpgsql security definer set search_path=public as $$
declare p jsonb:=m.payload; a user_profiles; i fms_instances; starter user_profiles; u user_profiles; s fms_stages; first_step fms_stages; visit jsonb; state jsonb:=m.payload->'state';
  v_started timestamptz; v_at timestamptz; v_last timestamptz; v_prior uuid; v_form uuid; v_visit uuid; v_branch uuid; v_department uuid; v_old fms_migration_private.records;
  v_id uuid; v_context jsonb; v_outcome text; v_source fms_instance_stages; v_due timestamptz; v_key text; v_item jsonb; v_status text;
begin
  select * into a from user_profiles where id=b.uploaded_by;
  select * into v_old from fms_migration_private.records where tenant_id=b.tenant_id and family_id=b.family_id and record_key=m.record_key for update;
  v_id:=coalesce(v_old.instance_id,gen_random_uuid());
  if v_old.record_key is not null then
    if v_old.instance_id is null then raise exception 'This record was deleted in JewelOS' using errcode='23514'; end if;
    perform 1 from fms_instances where id=v_old.instance_id for update;
    if not fms_migration_private.untouched(v_old) then raise exception 'Somebody has worked on this record since the check' using errcode='23514'; end if;
    perform fms_migration_private.remove_run(v_old.instance_id);
  end if;

  v_started:=(p->>'startedAt')::timestamptz; v_last:=v_started;
  if v_started is null or v_started>now()+interval '1 day' or v_started<timestamptz '2000-01-01' then raise exception 'The start date is missing or not valid' using errcode='23514'; end if;
  u:=fms_migration_private.person(b,p->>'person'); starter:=case when u.id is null then a else u end;
  v_branch:=coalesce(f.branch_id,starter.branch_id,a.branch_id); v_department:=coalesce(f.department_id,starter.department_id,a.department_id);
  select * into strict first_step from fms_stages where fms_flow_id=f.id order by sort_order,id limit 1;

  v_context:=jsonb_build_object('migration',jsonb_build_object('batchId',b.id));
  if f.start_mode='form' and first_step.step_type='form' then
    v_form:=fms_migration_private.save_form(b,first_step,p#>'{start,answers}',starter.id,v_started,v_branch,v_department,null);
    if v_form is not null then v_context:=v_context||jsonb_build_object('form_submission_id',v_form,'form_template_id',first_step.form_template_id); end if;
  end if;
  perform set_config('jewelos.fms_start_path',f.start_mode,true);
  insert into fms_instances(id,tenant_id,branch_id,department_id,fms_flow_id,flow_family_id,flow_version,reference_number,title,status,priority,context,started_by,started_at,created_at,updated_at)
  -- Written closed from the start: a run that only becomes completed tells its starter so.
  values(v_id,b.tenant_id,v_branch,v_department,f.id,f.family_id,f.version,m.record_key,left(coalesce(nullif(btrim(p->>'title'),''),m.record_key),200),(case when state->>'kind'='ended' then 'completed' else 'active' end)::fms_instance_status,'medium',v_context,starter.id,v_started,v_started,v_started)
  returning * into i;
  perform set_config('jewelos.fms_start_path','',true);

  if f.start_mode='form' and first_step.step_type='form' then
    v_prior:=fms_migration_private.add_visit(i,first_step,null,'completed',case when u.id is null then '{}' else array[u.id] end,u.id,v_started,null,null,p#>>'{start,remark}');
    update fms_instance_stages set form_submission_id=v_form where id=v_prior and v_form is not null;
  end if;

  for visit in select value from jsonb_array_elements(p->'visits') loop
    select * into s from fms_stages where fms_flow_id=f.id and stage_key=visit->>'step';
    if s.id is null or s.step_type::text not in ('form','task','approval') then raise exception 'The step % is not one a person does',visit->>'step' using errcode='23514'; end if;
    v_at:=greatest((visit->>'at')::timestamptz,v_last);
    if v_at is null or v_at>now()+interval '1 day' then raise exception 'A follow-up date is missing or in the future' using errcode='23514'; end if;
    u:=fms_migration_private.person(b,visit->>'person');
    v_prior:=fms_migration_private.add_visit(i,s,v_prior,'completed',case when u.id is null then '{}' else array[u.id] end,u.id,v_at,null,visit->>'outcome',left(visit->>'remark',8000));
    v_form:=fms_migration_private.save_form(b,s,visit->'answers',coalesce(u.id,a.id),v_at,v_branch,v_department,v_prior);
    if v_form is not null then update fms_instance_stages set form_submission_id=v_form where id=v_prior; end if;
    v_last:=v_at;
  end loop;

  select * into s from fms_stages where fms_flow_id=f.id and stage_key=state->>'step';
  if state->>'kind'='ended' then
    v_at:=greatest(coalesce((state->>'at')::timestamptz,v_last),v_last); v_status:='completed';
    if v_at>now()+interval '1 day' then raise exception 'The closing date is in the future' using errcode='23514'; end if;
    if state->>'step' is not null then
      if s.id is null or s.step_type<>'end' then raise exception 'The ending % was not found',state->>'step' using errcode='23514'; end if;
      select * into v_source from fms_instance_stages where id=v_prior;
      u:=fms_migration_private.person(b,state->>'person');
      v_visit:=fms_migration_private.add_visit(i,s,v_prior,'completed','{}',u.id,v_at,null,null,left(state->>'remark',8000));
      v_outcome:=fms_end_node_outcome(s.planned_time_rule);
      if v_outcome is not null then
        v_key:=(select r.source_key from fms_branch_rules r where r.fms_stage_id=v_source.fms_stage_id and r.source_type='form_answer' order by r.sort_order limit 1);
        insert into fms_instance_outcomes(tenant_id,fms_instance_id,fms_flow_id,flow_family_id,flow_version,end_stage_id,end_stage_key,end_stage_name,outcome,reason_code,end_instance_stage_id,
          source_instance_stage_id,source_stage_id,source_question_key,source_value,source_submission_id,finalized_by,final_status,provenance,stopped_visit_count,branch_id,department_id,instance_started_at,closed_at)
        values(i.tenant_id,i.id,f.id,f.family_id,f.version,s.id,s.stage_key,s.name,v_outcome,
          (select lower(btrim(x)) from (select s.planned_time_rule#>>'{terminal,reasonCode}' x) q where lower(btrim(x)) ~ '^[a-z][a-z0-9_]{0,63}$'),v_visit,
          v_source.id,v_source.fms_stage_id,case when v_source.form_submission_id is not null then v_key end,(select data->v_key from form_submissions where id=v_source.form_submission_id),v_source.form_submission_id,
          u.id,'completed','end_node',0,v_branch,v_department,v_started,v_at);
      end if;
    end if;
    update fms_instances set completed_at=v_at,updated_at=v_at where id=i.id;
  elsif state->>'kind'='open' then
    v_status:='active';
    if s.id is null or s.step_type::text not in ('form','task','approval') then raise exception 'The open step % was not found',state->>'step' using errcode='23514'; end if;
    u:=fms_migration_private.person(b,state->>'person');
    if u.id is null or u.account_status<>'active' or not u.is_login_enabled or u.removed_at is not null or u.working_status in ('inactive','resigned') then
      raise exception 'Choose an active employee for the open step' using errcode='23514';
    end if;
    v_due:=(state->>'due')::timestamptz;
    v_visit:=fms_migration_private.add_visit(i,s,v_prior,case when s.step_type='approval' then 'in_review' else 'in_progress' end,array[u.id],null,now(),v_due,null,null);
    for v_item in select value from jsonb_array_elements(s.checklist_definition) loop
      insert into fms_instance_checklist_items(tenant_id,fms_instance_stage_id,item_key,label,is_required,sort_order)
      values(i.tenant_id,v_visit,v_item->>'key',v_item->>'label',coalesce((v_item->>'required')::boolean,true),coalesce((v_item->>'sortOrder')::integer,0));
    end loop;
    perform record_fms_visit_assignment(v_visit,jsonb_build_object('assignmentMethod','fallback','selectedUserIds',jsonb_build_array(u.id),'effectiveUserIds',jsonb_build_array(u.id),'actorId',a.id,'sourceVisitId',v_prior));
    insert into fms_stage_logs(fms_instance_stage_id,actor_id,action,details) values(v_visit,a.id,'activated',jsonb_build_object('migration',b.id));
    update fms_instances set updated_at=now() where id=i.id;
    perform pc_sync_work(null,v_visit);
  else raise exception 'The record has no state' using errcode='23514';
  end if;

  insert into fms_migration_private.records(tenant_id,family_id,record_key,batch_id,instance_id,content_hash,source_rows,visit_count,log_count,run_status)
  values(b.tenant_id,b.family_id,m.record_key,b.id,i.id,m.content_hash,p->'rows',(select count(*) from fms_instance_stages where fms_instance_id=i.id),
    (select count(*) from fms_stage_logs l join fms_instance_stages v on v.id=l.fms_instance_stage_id where v.fms_instance_id=i.id),v_status);
  -- A later Upload Data must see this record as one it already has.
  if f.start_mode='data_upload' then
    insert into fms_upload_private.batches(id,tenant_id,flow_id,family_id,uploaded_by,file_name,total_rows,status,confirmed_at)
    values(b.id,b.tenant_id,f.id,f.family_id,b.uploaded_by,left('Data migration: '||b.file_name,180),b.total_records,'done',now()) on conflict(id) do nothing;
    select x->>'id' into v_key from jsonb_array_elements(f.start_trigger->'fields') x where x->>'unique'='true';
    insert into fms_upload_private.records(tenant_id,family_id,record_key,batch_id,branch_id,department_id,instance_id,payload)
    values(b.tenant_id,b.family_id,jsonb_build_object(v_key,lower(m.record_key)),b.id,v_branch,v_department,i.id,jsonb_build_object(v_key,m.record_key));
  end if;
  if v_old.record_key is null then update fms_flows set usage_count=usage_count+1 where id=f.id; end if;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(b.tenant_id,a.id,case when v_old.record_key is null then 'fms_instance_migrated' else 'fms_instance_migrated_again' end,'fms_instances',i.id,
    jsonb_build_object('batch_id',b.id,'reference_number',m.record_key,'flow_id',f.id,'version',f.version,'visits',jsonb_array_length(p->'visits'),'state',state->>'kind'));
end $$;

create function fms_migration_private.remove_run(p_instance uuid) returns void
language plpgsql security definer set search_path=public as $$
declare v_forms uuid[]; v_visits uuid[];
begin
  select coalesce(array_agg(form_submission_id) filter(where form_submission_id is not null),'{}'),coalesce(array_agg(id),'{}') into v_forms,v_visits from fms_instance_stages where fms_instance_id=p_instance;
  delete from notifications where source_module='fms' and source_record_id=any(v_visits||p_instance);
  delete from notification_events where source_module='fms' and source_record_id=any(v_visits||p_instance);
  delete from fms_upload_private.records where instance_id=p_instance;
  delete from fms_migration_private.records where instance_id=p_instance;
  delete from fms_instances where id=p_instance;
  delete from form_submissions where id=any(v_forms);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Import, undo and reading
-- ---------------------------------------------------------------------------------------------
-- One short step of the import. The page calls it until nothing is left; stopping half way loses nothing.
create function run_fms_migration(p_batch_id uuid,p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true); f fms_flows; m fms_migration_private.items; v_until timestamptz:=clock_timestamp()+interval '4 seconds';
begin
  if b.status not in ('ready','running') then return fms_migration_private.summary(b.id); end if;
  f:=fms_migration_private.assert_live(b.flow_id);
  if b.status='ready' then
    update fms_migration_private.batches set status='running' where id=b.id;
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(b.tenant_id,(current_profile()).id,'fms_migration_started','fms_flows',b.flow_id,jsonb_build_object('batch_id',b.id,'file_name',b.file_name,'records',b.total_records));
  end if;
  perform set_config('jewelos.fms_migration','on',true),set_config('customer.capture','off',true),set_config('jewelos.pc_quiet','on',true);
  for m in select * from fms_migration_private.items where batch_id=b.id and status in ('new','update') order by position limit greatest(1,least(coalesce(p_limit,20),100)) loop
    begin
      perform fms_migration_private.import_record(b,f,m);
      update fms_migration_private.items set status=case when m.status='new' then 'imported' else 'updated' end,payload=null,detail=null where batch_id=b.id and position=m.position;
    exception when others then
      perform set_config('jewelos.fms_start_path','',true);
      update fms_migration_private.items set status='failed',detail=left(regexp_replace(sqlerrm,'[+]?[0-9][0-9 ()-]{7,}[0-9]','[number]','g'),300) where batch_id=b.id and position=m.position;
    end;
    exit when clock_timestamp()>v_until;
  end loop;
  perform set_config('jewelos.fms_migration','',true),set_config('customer.capture','',true),set_config('jewelos.pc_quiet','',true);
  if not exists(select 1 from fms_migration_private.items where batch_id=b.id and status in ('new','update')) then
    update fms_migration_private.batches set status='done',finished_at=now() where id=b.id;
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(b.tenant_id,(current_profile()).id,'fms_migration_finished','fms_flows',b.flow_id,fms_migration_private.summary(b.id));
  end if;
  perform emit_tenant_realtime_event(b.tenant_id,'fms');
  return fms_migration_private.summary(b.id);
end $$;

-- Failed records go back in the queue, for example after a person's account was switched on again.
create function retry_fms_migration(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true);
begin
  if b.status<>'done' then raise exception 'This migration has not finished' using errcode='23514'; end if;
  update fms_migration_private.items m set detail=null,status=case when exists(select 1 from fms_migration_private.records r where r.tenant_id=b.tenant_id and r.family_id=b.family_id and r.record_key=m.record_key) then 'update' else 'new' end
    where m.batch_id=b.id and m.status='failed' and m.payload is not null;
  if found then update fms_migration_private.batches set status='running',finished_at=null where id=b.id; end if;
  return fms_migration_private.summary(b.id);
end $$;

-- Takes back what this file brought in and nobody has worked on. Worked records stay.
create function undo_fms_migration(p_batch_id uuid,p_confirmation text,p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_migration_private.batches:=fms_migration_private.get_batch(p_batch_id,true); r fms_migration_private.records; n integer:=0; kept integer; v_until timestamptz:=clock_timestamp()+interval '4 seconds'; remaining integer;
begin
  if p_confirmation is distinct from 'UNDO' then raise exception 'Type UNDO to confirm' using errcode='22023'; end if;
  if b.status not in ('running','done') then raise exception 'There is nothing to undo' using errcode='23514'; end if;
  perform set_config('jewelos.fms_migration','on',true);
  for r in select * from fms_migration_private.records x where x.batch_id=b.id and x.instance_id is not null and fms_migration_private.untouched(x) order by x.record_key limit greatest(1,least(coalesce(p_limit,50),200)) loop
    perform 1 from fms_instances where id=r.instance_id for update;
    if fms_migration_private.untouched(r) then
      perform fms_migration_private.remove_run(r.instance_id); n:=n+1;
      update fms_flows set usage_count=greatest(0,usage_count-1) where id=b.flow_id;
      insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value)
      values(b.tenant_id,(current_profile()).id,'fms_instance_migration_undone','fms_instances',r.instance_id,jsonb_build_object('batch_id',b.id,'reference_number',r.record_key));
    end if;
    exit when clock_timestamp()>v_until;
  end loop;
  perform set_config('jewelos.fms_migration','',true);
  select count(*) filter(where fms_migration_private.untouched(x)),count(*) filter(where not fms_migration_private.untouched(x)) into remaining,kept from fms_migration_private.records x where x.batch_id=b.id and x.instance_id is not null;
  if remaining=0 then update fms_migration_private.batches set status='undone',finished_at=now() where id=b.id; end if;
  perform emit_tenant_realtime_event(b.tenant_id,'fms');
  return jsonb_build_object('removed',n,'remaining',remaining,'kept',kept);
end $$;

-- Numbers are masked like everywhere else, whatever the sheet called their column.
create function fms_migration_private.visible(p_row jsonb) returns jsonb
language sql stable security definer set search_path=public as $$
  select case when customer.phone_full_allowed() then p_row else p_row||jsonb_build_object('cells',(select coalesce(jsonb_agg(c.value||jsonb_build_object('value',customer.mask_json(c.value->'value','{}','phone')) order by c.ordinality),'[]')
    from jsonb_array_elements(p_row->'cells') with ordinality c)) end
$$;

create function get_fms_migration(p_batch_id uuid,p_status text default null,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare b fms_migration_private.batches; a user_profiles:=fms_migration_private.actor(); v jsonb;
begin
  select * into b from fms_migration_private.batches where id=p_batch_id and tenant_id=a.tenant_id;
  if b.id is null or not can_manage_fms_flow(b.flow_id) then raise exception 'This migration is not available to your account' using errcode='42501'; end if;
  v:=fms_migration_private.summary(b.id);
  if p_status='leftovers' then
    return v||jsonb_build_object('items',(select coalesce(jsonb_agg(jsonb_build_object('key','','status','leftover','detail',l.reason,'row',fms_migration_private.visible(l.source_row)) order by l.position),'[]')
      from (select * from fms_migration_private.leftovers where batch_id=b.id order by position limit 50 offset greatest(0,coalesce(p_offset,0))) l));
  end if;
  return v||jsonb_build_object('items',(select coalesce(jsonb_agg(jsonb_build_object('key',m.record_key,'status',m.status,'detail',coalesce(m.detail,''),
      'instanceId',(select r.instance_id from fms_migration_private.records r where r.tenant_id=b.tenant_id and r.family_id=b.family_id and r.record_key=m.record_key)) order by m.position),'[]')
    from (select * from fms_migration_private.items where batch_id=b.id and (p_status is null or status=p_status) order by position limit 50 offset greatest(0,coalesce(p_offset,0))) m));
end $$;

create function list_fms_migrations(p_flow_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=fms_migration_private.actor(); f fms_flows;
begin
  select * into f from fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
  if f.id is null or not can_manage_fms_flow(f.id) then raise exception 'This workflow is not available to your account' using errcode='42501'; end if;
  return jsonb_build_object('batches',(select coalesce(jsonb_agg(fms_migration_private.summary(b.id) order by b.created_at desc,b.id),'[]')
      from (select * from fms_migration_private.batches where tenant_id=a.tenant_id and family_id=f.family_id and status<>'draft' order by created_at desc,id limit 20) b),
    'mapping',(select mapping from fms_migration_private.batches where tenant_id=a.tenant_id and family_id=f.family_id and status in ('running','done') order by created_at desc,id limit 1));
end $$;

-- The sheet's own rows behind a run, for everybody who may open the run. Numbers stay masked as everywhere else.
create function get_fms_migration_source(p_instance_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare r fms_migration_private.records;
begin
  perform assert_module_enabled('fms_builder');
  if p_instance_id is null or not current_profile_is_active() or not can_read_fms_instance(p_instance_id) then raise exception 'This workflow is not available to your account' using errcode='42501'; end if;
  select * into r from fms_migration_private.records where instance_id=p_instance_id;
  if r.record_key is null then return null; end if;
  return jsonb_build_object('fileName',(select file_name from fms_migration_private.batches where id=r.batch_id),'importedAt',r.imported_at,
    'rows',(select coalesce(jsonb_agg(fms_migration_private.visible(x.value) order by x.ordinality),'[]') from jsonb_array_elements(r.source_rows) with ordinality x));
end $$;

revoke all on all functions in schema fms_migration_private from public,anon,authenticated,service_role;
revoke all on function begin_fms_migration(uuid,uuid,text,integer,integer,jsonb),append_fms_migration_records(uuid,integer,jsonb),append_fms_migration_leftovers(uuid,integer,jsonb),prepare_fms_migration(uuid),
  run_fms_migration(uuid,integer),retry_fms_migration(uuid),undo_fms_migration(uuid,text,integer),get_fms_migration(uuid,text,integer),list_fms_migrations(uuid),get_fms_migration_source(uuid) from public,anon,service_role;
grant execute on function begin_fms_migration(uuid,uuid,text,integer,integer,jsonb),append_fms_migration_records(uuid,integer,jsonb),append_fms_migration_leftovers(uuid,integer,jsonb),prepare_fms_migration(uuid),
  run_fms_migration(uuid,integer),retry_fms_migration(uuid),undo_fms_migration(uuid,text,integer),get_fms_migration(uuid,text,integer),list_fms_migrations(uuid),get_fms_migration_source(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 7. Developer Mode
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
