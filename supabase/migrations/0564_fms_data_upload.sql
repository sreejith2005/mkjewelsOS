-- Upload schemas use the existing frozen, revision-copied start configuration.
set search_path=public,extensions;

alter table fms_flows drop constraint fms_flows_start_mode_check;
alter table fms_flows add constraint fms_flows_start_mode_check
  check (start_mode in ('form','automatic','manual','data_upload'));
alter table fms_flows drop constraint fms_flows_start_trigger_matches_mode;
alter table fms_flows add constraint fms_flows_start_trigger_matches_mode
  check ((start_mode in ('automatic','data_upload'))=(start_trigger is not null));

alter table fms_branch_rules drop constraint fms_branch_source_key;
alter table fms_branch_rules add constraint fms_branch_source_key check (
  (source_type='outcome' and source_key is null)
  or (source_type in ('context','form_answer') and source_key ~ '^[a-z][a-z0-9_]{0,63}$')
  or (source_type='context' and source_key ~ '^upload\.[a-z0-9][a-z0-9_-]{0,63}$')
);
create schema fms_upload_private;
revoke all on schema fms_upload_private from public,anon,authenticated,service_role;

create table fms_upload_private.batches (
  id uuid primary key,
  tenant_id uuid not null references tenants(id),
  flow_id uuid not null references fms_flows(id),
  family_id uuid not null,
  uploaded_by uuid not null references user_profiles(id),
  file_name text not null check (length(file_name) between 1 and 180),
  total_rows integer not null check (total_rows between 1 and 50000),
  status text not null default 'draft' check (status in ('draft','preview','queued','done')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index fms_upload_batches_family on fms_upload_private.batches(tenant_id,family_id,created_at desc,id);
create index fms_upload_batches_expiry on fms_upload_private.batches(created_at,id) where status in ('draft','preview');
create index fms_upload_batches_queue on fms_upload_private.batches(confirmed_at,id) where status='queued';

create table fms_upload_private.records (
  tenant_id uuid not null references tenants(id),
  family_id uuid not null,
  record_key jsonb not null,
  batch_id uuid not null references fms_upload_private.batches(id),
  branch_id uuid not null references branches(id),
  department_id uuid not null references departments(id),
  instance_id uuid unique references fms_instances(id) on delete set null,
  payload jsonb not null,
  imported_at timestamptz not null default now(),
  primary key (tenant_id,family_id,record_key)
);
create index fms_upload_records_history on fms_upload_private.records(tenant_id,family_id,imported_at desc,batch_id);

create table fms_upload_private.rows (
  batch_id uuid not null references fms_upload_private.batches(id) on delete cascade,
  row_number integer not null check (row_number between 1 and 50000),
  input_hash bytea not null,
  record_key jsonb,
  payload jsonb,
  branch_id uuid references branches(id),
  department_id uuid references departments(id),
  assignee_id uuid references user_profiles(id),
  status text not null check (status in ('new','existing','changed','duplicate','conflict','invalid','missing_key','out_of_scope','blank','started','failed')),
  detail text,
  instance_id uuid references fms_instances(id) on delete set null,
  primary key (batch_id,row_number)
);
create index fms_upload_rows_preview on fms_upload_private.rows(batch_id,status,row_number);
create index fms_upload_rows_key on fms_upload_private.rows(batch_id,record_key) where record_key is not null;
alter table fms_upload_private.batches enable row level security;
alter table fms_upload_private.records enable row level security;
alter table fms_upload_private.rows enable row level security;
revoke all on all tables in schema fms_upload_private from public,anon,authenticated,service_role;

create function fms_upload_private.key_fields(p_schema jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
  select coalesce(jsonb_object_agg(field->>'id',field->>'type'),'{}')
  from jsonb_array_elements(p_schema->'fields') f(field) where field->>'unique'='true'
$$;

create function fms_upload_private.validate_schema(s jsonb) returns void
language plpgsql immutable set search_path=pg_catalog as $$
declare field jsonb; field_id text; label text; names text[]:='{}'::text[]; ids text[]:='{}'::text[]; prefill_keys text[]:='{}'::text[]; keys integer:=0; mapping text;
begin
  if jsonb_typeof(s->'fields') is distinct from 'array' or jsonb_array_length(s->'fields') not between 1 and 100 then
    raise exception 'Configure between 1 and 100 upload headers' using errcode='22023';
  end if;
  for field in select value from jsonb_array_elements(s->'fields') loop
    field_id:=field->>'id';
    if field_id is null or field_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' or field_id=any(ids)
      or coalesce(field->>'type','') not in ('text','identifier','number','decimal','phone','date','datetime','boolean')
      or jsonb_typeof(field->'required') is distinct from 'boolean' or jsonb_typeof(field->'unique') is distinct from 'boolean'
      or jsonb_typeof(field->'visible') is distinct from 'boolean' or jsonb_typeof(field->'label') is distinct from 'string'
      or (field ? 'condition' and jsonb_typeof(field->'condition') is distinct from 'boolean')
      or jsonb_typeof(field->'aliases') is distinct from 'array' or jsonb_array_length(field->'aliases')>10 then
      raise exception 'Invalid upload field configuration' using errcode='22023';
    end if;
    if field->>'condition'='true' and (field->>'visible'<>'true' or field->>'type'='phone') then
      raise exception 'Condition fields must be visible and cannot be phone fields' using errcode='22023';
    end if;
    if field ? 'prefillKey' then
      if jsonb_typeof(field->'prefillKey') is distinct from 'string' or field->>'prefillKey' !~ '^[a-z][a-z0-9_]{0,63}$'
        or field->>'prefillKey'=any(prefill_keys) or field->>'visible'<>'true' or field->>'type'='phone' then
        raise exception 'Use a distinct valid question key for each visible prefill field' using errcode='22023';
      end if;
      prefill_keys:=array_append(prefill_keys,field->>'prefillKey');
    end if;
    ids:=array_append(ids,field_id);
    if field->>'unique'='true' then keys:=keys+1; end if;
    for label in select field->>'label' union all select jsonb_array_elements_text(field->'aliases') loop
      label:=lower(regexp_replace(ltrim(label,chr(65279)),'^[[:space:]]+|[[:space:]]+$','','g'));
      if coalesce(length(label),0) not between 1 and 120 or label=any(names) or label ~ '^[=+@-]|[[:cntrl:]]' then
        raise exception 'Upload headers and aliases must be distinct and nonempty' using errcode='22023';
      end if;
      names:=array_append(names,label);
    end loop;
  end loop;
  if keys not between 1 and 8 then raise exception 'Choose one to eight unique key fields' using errcode='22023'; end if;
  foreach mapping in array array['titleField','branchField','departmentField','assigneeField','dueField'] loop
    if s ? mapping and not exists (
      select from jsonb_array_elements(s->'fields') f(field)
      where f.field->>'id'=s->>mapping and case
        when mapping='titleField' then f.field->>'visible'='true' and f.field->>'type'<>'phone'
        when mapping='dueField' then f.field->>'type' in ('date','datetime')
        else f.field->>'type' in ('text','identifier') end
    ) then raise exception 'Incompatible upload mapping: %',mapping using errcode='22023'; end if;
  end loop;
end $$;

-- Keep publication and direct updates guarded even if a new caller skips the UI.
create function fms_upload_private.validate_flow() returns trigger
language plpgsql security definer set search_path=public as $$
declare first_type text;
begin
  if tg_op='UPDATE' and old.start_mode='data_upload' and old.status='published' and new.status<>'published'
    and exists(select 1 from fms_upload_private.batches where flow_id=old.id and status='queued') then
    raise exception 'Finish queued data uploads before archiving or replacing this workflow version' using errcode='23514';
  end if;
  if new.start_mode<>'data_upload' then return new; end if;
  if tg_op='INSERT' or new.start_trigger is distinct from old.start_trigger or new.start_mode is distinct from old.start_mode then
    perform fms_upload_private.validate_schema(new.start_trigger);
  end if;
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status or new.is_active is distinct from old.is_active) then
    perform fms_upload_private.validate_schema(new.start_trigger);
    perform pg_advisory_xact_lock(hashtextextended(new.family_id::text,560));
    select step_type into first_type from fms_stages where fms_flow_id=new.id order by sort_order,id limit 1;
    if coalesce(first_type,'') not in ('task','form','approval','branch','decision','notification','parallel_start') then
      raise exception 'Choose a supported first operational step for this workflow' using errcode='23514';
    end if;
    if new.start_trigger ? 'assigneeField' and first_type not in ('task','form','approval') then
      raise exception 'Imported assignees require a human first step' using errcode='23514';
    end if;
    if exists(
      select from fms_stages s join fms_branch_rules r on r.fms_stage_id=s.id
      where s.fms_flow_id=new.id and r.source_type='context' and r.source_key like 'upload.%'
        and not exists(select from jsonb_array_elements(new.start_trigger->'fields') fields(field)
          where field->>'condition'='true' and 'upload.'||(field->>'id')=r.source_key)
    ) then raise exception 'An upload condition uses a field that is no longer available' using errcode='23514';
    end if;
    if exists(select 1 from fms_upload_private.records r join fms_upload_private.batches b on b.id=r.batch_id
      join fms_flows f on f.id=b.flow_id where r.tenant_id=new.tenant_id and r.family_id=new.family_id
      and fms_upload_private.key_fields(f.start_trigger)<>fms_upload_private.key_fields(new.start_trigger)) then
      raise exception 'This workflow family already has imported records with a different key' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
create trigger fms_upload_validate_flow before insert or update of start_mode,start_trigger,status,is_active on fms_flows
  for each row execute function fms_upload_private.validate_flow();

-- Preserve the effective 0390 grant predicate for the original modes.
do $$
declare body text; updated text; marker text;
begin
  body:=replace(pg_get_functiondef('public.set_fms_flow_start_with_audit(uuid,text,jsonb)'::regprocedure),E'\r','');
  marker:='  if p_start_mode not in (''form'',''automatic'',''manual'') or (p_start_mode=''automatic'')<>(p_start_trigger is not null)';
  updated:=replace(body,marker,$patch$  if (p_start_mode='data_upload' or v_flow.start_mode='data_upload')
      and v_actor.user_role<>'super_admin'
      and (v_flow.start_mode is distinct from p_start_mode or v_flow.start_trigger is distinct from p_start_trigger) then
    raise exception 'Only a Super Admin may change data upload settings' using errcode='42501';
  end if;
  if p_start_mode not in ('form','automatic','manual','data_upload') or (p_start_mode in ('automatic','data_upload'))<>(p_start_trigger is not null)$patch$);
  if updated=body then raise exception 'FMS start settings contract changed'; end if;
  execute updated;
end $$;

-- Dispatch the existing automatic-source validator only for its own mode.
do $$
declare body text; amended text;
begin
  body:=replace(pg_get_functiondef('public.assert_fms_start_trigger_publishable(uuid)'::regprocedure),E'\r','');
  amended:=replace(body,$marker$if f.start_mode='manual' then return; end if;$marker$,
    $patch$if f.start_mode='data_upload' then
    perform fms_upload_private.validate_schema(f.start_trigger);
    return;
  end if;
  if f.start_mode='manual' then return; end if;$patch$);
  if amended=body then raise exception 'FMS start publication contract changed'; end if;
  execute amended;
end $$;

-- A child run must not bypass the upload registry of its own workflow family.
create or replace function fms_instance_start_path_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare v_mode text;
begin
  select start_mode into v_mode from fms_flows where id=new.fms_flow_id;
  if coalesce(v_mode,'form')='form' or (new.parent_instance_id is not null and v_mode<>'data_upload') then return new; end if;
  if coalesce(current_setting('jewelos.fms_start_path',true),'')<>v_mode then
    raise exception '%',case v_mode when 'automatic' then 'This workflow starts automatically from its configured source'
      when 'data_upload' then 'This workflow starts through a confirmed data upload'
      else 'This workflow is started from the FMS list without a form' end using errcode='42501';
  end if;
  return new;
end $$;

create function fms_upload_private.can_use(p_flow fms_flows,p_actor user_profiles) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce(p_actor.id is not null and p_flow.tenant_id=p_actor.tenant_id and current_profile_is_active()
    and module_accessible('fms_builder',false) and has_permission('fms.view')
    and (can_manage_fms_flow(p_flow.id) or fms_my_flow_access(p_flow.family_id)='publish'),false)
$$;

create function fms_upload_private.is_live(f fms_flows) returns boolean
language sql stable set search_path=public as $$
  select f.start_mode='data_upload' and f.status='published' and f.is_active and not exists (
    select 1 from fms_flows newer where newer.tenant_id=f.tenant_id and newer.family_id=f.family_id
      and newer.version>f.version and newer.status='published' and newer.is_active)
$$;

create function fms_upload_private.scope_allowed(f fms_flows,a user_profiles,b uuid,d uuid) returns boolean
language sql stable set search_path=public as $$
  select coalesce(
    (f.branch_id is null or f.branch_id=b) and (f.department_id is null or f.department_id=d)
    and (org_has_company_scope(a.id) or (b=a.branch_id and d=a.department_id))
    and exists(select 1 from branches x where x.id=b and x.tenant_id=a.tenant_id and x.is_active)
    and exists(select 1 from departments x where x.id=d and x.tenant_id=a.tenant_id and x.is_active and (x.branch_id is null or x.branch_id=b)),
    false)
$$;

create function fms_upload_private.value(p_value text,p_type text) returns jsonb
language plpgsql stable set search_path=pg_catalog set timezone='UTC' as $$
declare v text:=nullif(regexp_replace(normalize(coalesce(p_value,''),NFC),'^[[:space:]]+|[[:space:]]+$','','g'),''); n numeric;
begin
  if v is null then return null; end if;
  if length(v)>2000 then raise data_exception using message='Value is too long'; end if;
  case p_type
  when 'text','identifier' then return to_jsonb(v);
  when 'phone' then
    if v !~ '^\+?[0-9 .()-]+$' then raise data_exception using message='Invalid phone'; end if;
    v:=regexp_replace(v,'[^0-9+]','','g');
    if v ~ '^00' then v:='+'||substring(v from 3);
    elsif v ~ '^[6-9][0-9]{9}$' then v:='+91'||v;
    elsif v ~ '^0[6-9][0-9]{9}$' then v:='+91'||substring(v from 2);
    elsif v ~ '^91[6-9][0-9]{9}$' then v:='+'||v; end if;
    if v !~ '^\+[1-9][0-9]{7,14}$' then raise data_exception using message='Use an international or Indian mobile number'; end if;
    return to_jsonb(v);
  when 'number','decimal' then
    if v !~ '^[+-]?[0-9]{1,40}(\.[0-9]{1,20})?$' then raise data_exception using message='Invalid number'; end if;
    n:=trim_scale(v::numeric);
    if p_type='number' and n<>trunc(n) then raise data_exception using message='Enter a whole number'; end if;
    return to_jsonb(n);
  when 'boolean' then
    if lower(v) in ('true','yes','1') then return 'true'::jsonb; end if;
    if lower(v) in ('false','no','0') then return 'false'::jsonb; end if;
    raise data_exception using message='Invalid yes/no value';
  when 'date','datetime' then
    if v ~ '^[0-9]{1,7}(\.[0-9]{1,12})?$' then
      n:=v::numeric;
      if n<1 or n>=2958466 or floor(n)=60 then raise data_exception using message='Invalid Excel date'; end if;
      if p_type='date' then return to_jsonb(date '1899-12-30'+floor(n)::int+case when n<60 then 1 else 0 end); end if;
      return to_jsonb((timestamp '1899-12-30' + (n+case when n<60 then 1 else 0 end)::float8 * interval '1 day') at time zone 'Asia/Kolkata');
    end if;
    if v ~ '^[0-9]{2}[/-][0-9]{2}[/-][0-9]{4}$' then v:=substring(v,7,4)||'-'||substring(v,4,2)||'-'||substring(v,1,2); end if;
    if p_type='date' and v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return to_jsonb(v::date); end if;
    if p_type='datetime' and v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})?$' then
      if v ~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then return to_jsonb(v::timestamptz); end if;
      return to_jsonb(v::timestamp at time zone 'Asia/Kolkata');
    end if;
    raise data_exception using message='Use a valid date or date and time';
  else raise data_exception using message='Unsupported field type';
  end case;
end $$;

create function fms_upload_private.read_values(schema_config jsonb, p_row jsonb) returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.field->>'id','label',f.field->>'label','type',f.field->>'type',
    'prefillKey',case when visible.value=raw.value then f.field->>'prefillKey' end,'value',visible.value) order by f.position),'[]')
  from jsonb_array_elements(schema_config->'fields') with ordinality f(field,position)
  cross join lateral (select p_row->(f.field->>'id') value) raw
  cross join lateral (select case
    when customer.phone_full_allowed() then raw.value
    when f.field->>'type'='phone' then to_jsonb(customer.mask_phone(raw.value#>>'{}'))
    when f.field->>'type' in ('text','identifier') then customer.mask_json(raw.value,'{}','phone')
    else raw.value end value) visible
  where f.field->>'visible'='true' and raw.value is not null
$$;

create function fms_upload_private.validate_row(f fms_flows,a user_profiles,p_row jsonb)
returns table(payload jsonb,record_key jsonb,branch_id uuid,department_id uuid,assignee_id uuid,status text,detail text)
language plpgsql stable set search_path=public as $$
declare field jsonb; field_id text; field_type text; v jsonb; raw text; mapping text; count_matches bigint;
begin
  payload:='{}'; record_key:='{}'; status:='new';
  if jsonb_typeof(p_row) is distinct from 'object' or pg_column_size(p_row)>32768 or p_row->'invalid'='{"invalid":true}'::jsonb then status:='invalid'; detail:='Row is too large or malformed'; return next; return; end if;
  if not exists(select 1 from jsonb_each_text(p_row) e where e.value ~ '[^[:space:]]') then status:='blank'; return next; return; end if;
  for field in select value from jsonb_array_elements(f.start_trigger->'fields') loop
    field_id:=field->>'id'; field_type:=field->>'type';
    if p_row ? field_id and jsonb_typeof(p_row->field_id) not in ('null','string','number','boolean') then
      status:='invalid'; detail:='Invalid value for '||(field->>'label'); return next; return;
    end if;
    begin
      v:=fms_upload_private.value(p_row->>field_id,field_type);
    exception when data_exception then
      status:='invalid'; detail:='Invalid '||field_type||' for '||(field->>'label'); return next; return;
    end;
    if v is null and field->>'unique'='true' then status:='missing_key'; detail:='Missing key field '||(field->>'label'); return next; return;
    elsif v is null and field->>'required'='true' then status:='invalid'; detail:='Missing required field '||(field->>'label'); return next; return;
    elsif v is not null then payload:=payload||jsonb_build_object(field_id,v); end if;
    if field->>'unique'='true' then
      raw:=v#>>'{}';
      if octet_length(raw)>160 then status:='invalid'; detail:='Key field is too long: '||(field->>'label'); return next; return; end if;
      record_key:=record_key||jsonb_build_object(field_id,case when field_type in ('text','identifier') then to_jsonb(lower(raw)) else v end);
    end if;
  end loop;
  branch_id:=coalesce(f.branch_id,a.branch_id);
  department_id:=coalesce(f.department_id,a.department_id);
  if f.start_trigger ? 'branchField' then
    mapping:=payload->>(f.start_trigger->>'branchField');
    select count(*),(array_agg(b.id))[1] into count_matches,branch_id from branches b
    where b.tenant_id=a.tenant_id and b.is_active and (b.id::text=mapping or lower(b.code)=lower(mapping));
    if count_matches<>1 then status:='out_of_scope'; detail:='Branch code or ID could not be resolved'; return next; return; end if;
  end if;
  if f.start_trigger ? 'departmentField' then
    mapping:=payload->>(f.start_trigger->>'departmentField');
    select count(*),(array_agg(d.id))[1] into count_matches,department_id from departments d
    where d.tenant_id=a.tenant_id and d.is_active and (d.branch_id is null or d.branch_id=validate_row.branch_id)
      and (d.id::text=mapping or lower(d.code)=lower(mapping));
    if count_matches<>1 then status:='out_of_scope'; detail:='Department code or ID could not be resolved'; return next; return; end if;
  end if;
  if not fms_upload_private.scope_allowed(f,a,branch_id,department_id) then status:='out_of_scope'; detail:='Branch or department is outside upload scope'; return next; return; end if;
  if f.start_trigger ? 'assigneeField' then
    mapping:=payload->>(f.start_trigger->>'assigneeField');
    select count(*),(array_agg(p.id))[1] into count_matches,assignee_id from user_profiles p
    where p.tenant_id=a.tenant_id and p.branch_id=validate_row.branch_id and p.department_id=validate_row.department_id
      and p.account_status='active' and p.working_status not in ('inactive','resigned') and p.is_login_enabled
      and (p.id::text=mapping or lower(p.employee_code)=lower(mapping));
    if count_matches<>1 then status:='out_of_scope'; detail:='An active assignee could not be resolved in this branch and department'; return next; return; end if;
  end if;
  return next;
end $$;

create function fms_upload_private.get_batch(p_batch_id uuid, p_write boolean)
returns fms_upload_private.batches
language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); b fms_upload_private.batches; f fms_flows;
begin
  perform assert_module_enabled('fms_builder');
  if p_write then
    select * into b from fms_upload_private.batches where id=p_batch_id and tenant_id=a.tenant_id for update;
  else
    select * into b from fms_upload_private.batches where id=p_batch_id and tenant_id=a.tenant_id;
  end if;
  select * into f from fms_flows where id=b.flow_id;
  if not fms_upload_private.can_use(f,a) or
    (b.uploaded_by is distinct from a.id and (p_write or not org_has_company_scope(a.id))) then
    raise exception 'Upload batch is outside your access' using errcode='42501';
  end if;
  return b;
end $$;

create function fms_upload_private.summary(p_batch_id uuid) returns jsonb
language sql stable set search_path=public as $$
  select coalesce(jsonb_object_agg(status,total),'{}') from
    (select status,count(*) total from fms_upload_private.rows where batch_id=p_batch_id group by status) s
$$;

create function begin_fms_upload(p_flow_id uuid,p_batch_id uuid,p_file_name text,p_total_rows integer)
returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); f fms_flows; b fms_upload_private.batches;
begin
  perform assert_module_enabled('fms_builder');
  select * into f from fms_flows where id=p_flow_id and tenant_id=a.tenant_id for share;
  if not fms_upload_private.can_use(f,a) or not coalesce(fms_upload_private.is_live(f),false) then
    raise exception 'Upload requires access to the current active, published workflow' using errcode='42501';
  end if;
  if p_batch_id is null or p_total_rows not between 1 and 50000 or length(p_file_name) not between 1 and 180 or p_file_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid upload metadata' using errcode='22023';
  end if;
  insert into fms_upload_private.batches(id,tenant_id,flow_id,family_id,uploaded_by,file_name,total_rows)
  values(p_batch_id,a.tenant_id,f.id,f.family_id,a.id,p_file_name,p_total_rows) on conflict(id) do nothing;
  b:=fms_upload_private.get_batch(p_batch_id,true);
  if b.flow_id<>f.id or b.total_rows<>p_total_rows or b.file_name<>p_file_name then
    raise exception 'Upload ID is already in use' using errcode='23514';
  end if;
  return b.id;
end $$;

create function append_fms_upload_rows(p_batch_id uuid,p_first_row integer,p_rows jsonb)
returns integer language plpgsql security definer set search_path=public,extensions as $$
declare b fms_upload_private.batches:=fms_upload_private.get_batch(p_batch_id,true); f fms_flows; a user_profiles:=current_profile();
  item record; v record; n integer; h bytea; prior bytea;
begin
  if b.status<>'draft' then raise exception 'Upload preview has already been prepared' using errcode='23514'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 200
    or pg_column_size(p_rows)>1048576 or p_first_row is null or p_first_row<1
    or p_first_row>b.total_rows-jsonb_array_length(p_rows)+1 then
    raise exception 'Invalid upload row range or chunk' using errcode='22023';
  end if;
  select * into f from fms_flows where id=b.flow_id;
  if not fms_upload_private.is_live(f) then raise exception 'This workflow is no longer active' using errcode='42501'; end if;
  for item in select value,ordinality from jsonb_array_elements(p_rows) with ordinality loop
    n:=p_first_row+item.ordinality-1;
    h:=digest(item.value::text,'sha256');
    select r.input_hash into prior from fms_upload_private.rows r where r.batch_id=b.id and r.row_number=n;
    if found then
      if prior<>h then raise exception 'Upload row changed during retry' using errcode='23514'; end if;
      continue;
    end if;
    select * into v from fms_upload_private.validate_row(f,a,item.value);
    insert into fms_upload_private.rows(batch_id,row_number,input_hash,record_key,payload,branch_id,department_id,assignee_id,status,detail)
    values(b.id,n,h,case when v.status='new' then v.record_key end,case when v.status='new' then v.payload end,
      case when v.status='new' then v.branch_id end,case when v.status='new' then v.department_id end,
      case when v.status='new' then v.assignee_id end,v.status,v.detail);
  end loop;
  return p_first_row+jsonb_array_length(p_rows)-1;
end $$;

-- Ignore differences in already normalized key columns when comparing source values.
create function fms_upload_private.comparable_payload(payload jsonb, record_key jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
  select payload-array(select jsonb_object_keys(record_key))
$$;

create function fms_upload_private.classify_existing(b fms_upload_private.batches)
returns void language sql set search_path=public as $$
  update fms_upload_private.rows r
  set status=case when not org_has_company_scope(b.uploaded_by) and (x.branch_id<>(current_profile()).branch_id or x.department_id<>(current_profile()).department_id) then 'out_of_scope'
    when fms_upload_private.comparable_payload(x.payload,x.record_key)=fms_upload_private.comparable_payload(r.payload,r.record_key) then 'existing' else 'changed' end,
      instance_id=x.instance_id,payload=null
  from fms_upload_private.records x
  where r.batch_id=b.id and r.status='new' and x.tenant_id=b.tenant_id and x.family_id=b.family_id and x.record_key=r.record_key
$$;

create function prepare_fms_upload(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_upload_private.batches:=fms_upload_private.get_batch(p_batch_id,true); f fms_flows;
begin
  if b.status='draft' then
    select * into f from fms_flows where id=b.flow_id;
    if not fms_upload_private.is_live(f) then raise exception 'This workflow is no longer active' using errcode='42501'; end if;
    if (select count(*) from fms_upload_private.rows where batch_id=b.id)<>b.total_rows then
      raise exception 'Some upload rows are missing' using errcode='23514';
    end if;
    perform fms_upload_private.classify_existing(b);
    with duplicates as (
      select record_key,min(row_number) first_row,count(distinct fms_upload_private.comparable_payload(payload,record_key))>1 conflict
      from fms_upload_private.rows where batch_id=b.id and status='new' group by record_key having count(*)>1
    )
    update fms_upload_private.rows r set status=case when d.conflict then 'conflict' else 'duplicate' end,
      payload=null,detail=case when d.conflict then 'The same key has different values in this file' else 'Repeated row in this file' end
    from duplicates d where r.batch_id=b.id and r.status='new' and r.record_key=d.record_key
      and (d.conflict or r.row_number<>d.first_row);
    update fms_upload_private.batches set status='preview' where id=b.id;
  end if;
  return fms_upload_private.summary(b.id);
end $$;

create function confirm_fms_upload(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare b fms_upload_private.batches:=fms_upload_private.get_batch(p_batch_id,true); f fms_flows;
begin
  if b.status='draft' then raise exception 'Prepare an upload preview before confirming' using errcode='23514'; end if;
  if b.status='preview' then
    select * into f from fms_flows where id=b.flow_id for share;
    if not fms_upload_private.is_live(f) then raise exception 'This workflow is no longer active' using errcode='42501'; end if;
    perform fms_upload_private.validate_schema(f.start_trigger);
    update fms_upload_private.rows r set status='out_of_scope',detail='Branch or department is outside upload scope',payload=null
      where r.batch_id=b.id and r.status='new' and not fms_upload_private.scope_allowed(f,current_profile(),r.branch_id,r.department_id);
    perform fms_upload_private.classify_existing(b);
    update fms_upload_private.batches set
      status=case when exists(select 1 from fms_upload_private.rows where batch_id=b.id and status='new') then 'queued' else 'done' end,
      confirmed_at=now() where id=b.id;
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(b.tenant_id,b.uploaded_by,'fms_upload_confirmed','fms_uploads',b.id,jsonb_build_object('flow_id',b.flow_id,'total_rows',b.total_rows));
  end if;
  return fms_upload_private.summary(b.id);
end $$;

create function fms_upload_private.start_record(f fms_flows,b fms_upload_private.batches,r fms_upload_private.rows)
returns void
language plpgsql set search_path=public as $$
declare v record; i fms_instances; first_stage fms_stages; prior fms_upload_private.records;
  title text; ref text; due timestamptz; route_context jsonb;
begin
  select * into v from fms_upload_private.validate_row(f,current_profile(),r.payload);
  if v.status<>'new' or v.record_key is distinct from r.record_key then
    update fms_upload_private.rows set status='failed',detail=coalesce(v.detail,'The record no longer matches its configured key') where batch_id=b.id and row_number=r.row_number;
    return;
  end if;
  if v.branch_id is distinct from r.branch_id or v.department_id is distinct from r.department_id
    or v.assignee_id is distinct from r.assignee_id then
    update fms_upload_private.rows set status='failed',detail='Assignment or scope changed after review. Re-upload the file to review the current mapping.'
    where batch_id=b.id and row_number=r.row_number;
    return;
  end if;
  insert into fms_upload_private.records(tenant_id,family_id,record_key,batch_id,payload,branch_id,department_id)
  values(b.tenant_id,b.family_id,r.record_key,b.id,r.payload,v.branch_id,v.department_id) on conflict(tenant_id,family_id,record_key) do nothing;
  if not found then
    select * into prior from fms_upload_private.records x where x.tenant_id=b.tenant_id and x.family_id=b.family_id and x.record_key=r.record_key;
    update fms_upload_private.rows set status=case when not org_has_company_scope(b.uploaded_by) and
      (prior.branch_id<>(current_profile()).branch_id or prior.department_id<>(current_profile()).department_id) then 'out_of_scope'
      when fms_upload_private.comparable_payload(prior.payload,prior.record_key)=fms_upload_private.comparable_payload(r.payload,r.record_key) then 'existing' else 'changed' end,
      instance_id=prior.instance_id,payload=null,detail=null where batch_id=b.id and row_number=r.row_number;
    return;
  end if;
  select * into strict first_stage from fms_stages where fms_flow_id=f.id order by sort_order,id limit 1;
  select coalesce(jsonb_object_agg('upload.'||(field->>'id'),case when field->>'type' in ('text','identifier') then customer.mask_json(r.payload->(field->>'id'),'{}','phone') else r.payload->(field->>'id') end),'{}') into route_context
  from jsonb_array_elements(f.start_trigger->'fields') fields(field)
  where field->>'condition'='true' and r.payload ? (field->>'id');
  title:=left(coalesce(nullif(r.payload->>(f.start_trigger->>'titleField'),''),f.name),200);
  -- Conservative handling of phone-like identifiers in titles, even for actors with phone access.
  title:=regexp_replace(title,'[+]?[0-9][0-9 ()-]{7,}[0-9]','[number]','g');
  ref:='FMS-'||to_char(clock_timestamp(),'YYYYMMDD')||'-'||lpad(nextval('fms_reference_sequence')::text,8,'0');
  perform set_config('jewelos.fms_start_path','data_upload',true);
  insert into fms_instances(tenant_id,branch_id,department_id,fms_flow_id,flow_family_id,flow_version,reference_number,title,status,priority,context,started_by)
  values(b.tenant_id,v.branch_id,v.department_id,f.id,f.family_id,f.version,ref,title,'active','medium',
    route_context||jsonb_build_object('upload',jsonb_build_object('batchId',b.id,'schemaVersion',f.version)),b.uploaded_by)
  returning * into i;
  perform set_config('jewelos.fms_start_path','',true);
  update fms_upload_private.records set instance_id=i.id where tenant_id=b.tenant_id and family_id=b.family_id and record_key=r.record_key;
  -- Supply only an explicit upload assignee and let the published engine handle the usual path.
  if v.assignee_id is not null and first_stage.step_type not in ('task','form','approval') then
    raise exception 'Imported assignees require a human first step' using errcode='23514';
  end if;
  perform set_config('jewelos.fms_start_assignee',coalesce(v.assignee_id::text,''),true);
  perform activate_fms_stage_internal(i.id,first_stage.id,null,null,0);
  perform set_config('jewelos.fms_start_assignee','',true);
  if f.start_trigger ? 'dueField' then
    due:=case when length(r.payload->>(f.start_trigger->>'dueField'))=10
      then ((r.payload->>(f.start_trigger->>'dueField'))::date+time '23:59:59') at time zone 'Asia/Kolkata'
      else (r.payload->>(f.start_trigger->>'dueField'))::timestamptz end;
    if due is not null then
      update fms_instance_stages work set planned_datetime=due from fms_stages step
      where work.fms_instance_id=i.id and step.id=work.fms_stage_id and step.step_type in ('task','form','approval')
        and work.status in ('pending','in_progress','in_review','overdue');
    end if;
  end if;
  update fms_flows set usage_count=usage_count+1 where id=f.id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(b.tenant_id,b.uploaded_by,'fms_instance_started_from_upload','fms_instances',i.id,
    jsonb_build_object('batch_id',b.id,'flow_id',f.id,'version',f.version,'reference_number',ref));
  update fms_upload_private.rows set status='started',detail=null,payload=null,instance_id=i.id where batch_id=b.id and row_number=r.row_number;
end $$;

create function fms_upload_private.process_queue(p_limit integer default 25) returns integer
language plpgsql set search_path=public as $$
declare b fms_upload_private.batches; f fms_flows; r fms_upload_private.rows; a user_profiles;
  count_done integer:=0; old_sub text:=current_setting('request.jwt.claim.sub',true); old_claims text:=current_setting('request.jwt.claims',true);
begin
  select batch.* into b from fms_upload_private.batches batch join fms_flows live on live.id=batch.flow_id
  where batch.status='queued' and fms_upload_private.is_live(live)
  order by batch.confirmed_at,batch.id limit 1 for update of batch skip locked;
  if b.id is null then return 0; end if;
  select * into f from fms_flows where id=b.flow_id for update;
  if not fms_upload_private.is_live(f) then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended(b.family_id::text,560));
  select * into a from user_profiles where id=b.uploaded_by and tenant_id=b.tenant_id;
  perform set_config('request.jwt.claim.sub',coalesce(a.auth_user_id::text,''),true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a.auth_user_id,'role','authenticated')::text,true);
  for r in select * from fms_upload_private.rows where batch_id=b.id and status='new'
    order by row_number limit greatest(1,least(coalesce(p_limit,25),100)) loop
    if fms_upload_private.can_use(f,current_profile()) then
      begin
        perform fms_upload_private.start_record(f,b,r);
      exception when others then
        -- Detailed engine text may contain data from the source row.
        update fms_upload_private.rows set status='failed',detail='Workflow activation failed ('||sqlstate||'). Retry after reviewing workflow settings.'
        where batch_id=b.id and row_number=r.row_number;
      end;
    else
      update fms_upload_private.rows set status='failed',detail='The uploader no longer has permission' where batch_id=b.id and row_number=r.row_number;
    end if;
    count_done:=count_done+1;
  end loop;
  if not exists(select 1 from fms_upload_private.rows where batch_id=b.id and status='new') then
    update fms_upload_private.batches set status='done' where id=b.id;
  end if;
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  return count_done;
end $$;

create function retry_fms_upload(p_batch_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare b fms_upload_private.batches:=fms_upload_private.get_batch(p_batch_id,true); f fms_flows;
begin
  if b.status<>'done' then raise exception 'Wait for this upload to finish' using errcode='23514'; end if;
  select * into f from fms_flows where id=b.flow_id for share;
  if not fms_upload_private.is_live(f) then raise exception 'This workflow is no longer active' using errcode='42501'; end if;
  update fms_upload_private.rows set status='new',detail=null where batch_id=b.id and status='failed';
  if found then
    update fms_upload_private.batches set status='queued',confirmed_at=now() where id=b.id;
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(b.tenant_id,b.uploaded_by,'fms_upload_retried','fms_uploads',b.id,jsonb_build_object('flow_id',b.flow_id));
  end if;
end $$;

create function get_fms_upload_batch(p_batch_id uuid,p_status text default null,p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path=public as $$
declare b fms_upload_private.batches:=fms_upload_private.get_batch(p_batch_id,false); result jsonb; f fms_flows;
begin
  select * into f from fms_flows where id=b.flow_id;
  select coalesce(jsonb_agg(jsonb_build_object('row',r.row_number,'status',r.status,'detail',r.detail,
    'values',case when fms_upload_private.scope_allowed(f,current_profile(),r.branch_id,r.department_id) then fms_upload_private.read_values(f.start_trigger,r.payload) else '[]'::jsonb end,'reference',i.reference_number) order by r.row_number),'[]')
  into result from (
    select * from fms_upload_private.rows where batch_id=b.id and (p_status is null or status=p_status)
    order by row_number limit 50 offset greatest(0,least(coalesce(p_offset,0),50000))
  ) r left join fms_instances i on i.id=r.instance_id and can_read_fms_instance(i.id);
  return jsonb_build_object('id',b.id,'status',case when b.status='queued' and not fms_upload_private.is_live(f) then 'paused' else b.status end,
    'totalRows',b.total_rows,'mayWrite',b.uploaded_by=(current_profile()).id,'counts',fms_upload_private.summary(b.id),'rows',result);
end $$;

create function list_fms_upload_batches(p_flow_id uuid,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); f fms_flows;
begin
  perform assert_module_enabled('fms_builder');
  select * into f from fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
  if not fms_upload_private.can_use(f,a) then raise exception 'Upload history is outside your access' using errcode='42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',b.id,'name',b.file_name,'createdAt',b.created_at,'status',b.status,
      'uploader',p.employee_name,'version',version.version,'totalRows',b.total_rows,'counts',fms_upload_private.summary(b.id)) order by b.created_at desc,b.id)
    from (
      select * from fms_upload_private.batches where tenant_id=a.tenant_id and family_id=f.family_id
        and (uploaded_by=a.id or (status not in ('draft','preview') and org_has_company_scope(a.id)))
      order by created_at desc,id limit 20 offset greatest(0,coalesce(p_offset,0))
    ) b join fms_flows version on version.id=b.flow_id join user_profiles p on p.id=b.uploaded_by
  ),'[]');
end $$;

create function list_fms_upload_records(p_flow_id uuid,p_search text default null,p_status text default null,p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); f fms_flows; result jsonb; totals jsonb;
begin
  perform assert_module_enabled('fms_builder');
  select * into f from fms_flows where id=p_flow_id and tenant_id=a.tenant_id;
  if not fms_upload_private.can_use(f,a) then raise exception 'Imported records are outside your access' using errcode='42501'; end if;
  with visible as materialized (
    select r.imported_at,r.batch_id,i.id,i.reference_number,i.title,i.status,i.fms_flow_id
    from fms_upload_private.records r join fms_instances i on i.id=r.instance_id
    where r.tenant_id=a.tenant_id and r.family_id=f.family_id and can_read_fms_instance(i.id)
      and (org_has_company_scope(a.id) or (i.branch_id=a.branch_id and i.department_id=a.department_id))
      and (nullif(btrim(p_search),'') is null or strpos(lower(i.reference_number||' '||i.title),lower(left(btrim(p_search),100)))>0)
  ), page as (
    select * from visible where p_status is null or status::text=p_status
    order by imported_at desc,id limit 50 offset greatest(0,coalesce(p_offset,0))
  )
  select
    coalesce((select jsonb_object_agg(status,count) from (select status,count(*) from visible group by status) s),'{}'),
    coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'reference',v.reference_number,'title',v.title,'status',v.status,
      'values',fms_upload_private.read_values(version.start_trigger,record.payload),'importedAt',v.imported_at,'batchId',v.batch_id,
      'stage',stage.name,'assignee',stage.assignee,'dueAt',stage.planned_datetime) order by v.imported_at desc,v.id)
      from page v join fms_flows version on version.id=v.fms_flow_id join fms_upload_private.records record on record.instance_id=v.id
      left join lateral (
        select step.name,work.planned_datetime,
          (select string_agg(p.employee_name,', ' order by p.employee_name) from user_profiles p where p.id=any(work.assigned_to)) assignee
        from fms_instance_stages work join fms_stages step on step.id=work.fms_stage_id where work.fms_instance_id=v.id
          and work.status in ('pending','in_progress','in_review','overdue')
        order by work.planned_datetime nulls last,work.id limit 1
      ) stage on true),'[]')
  into totals,result;
  return jsonb_build_object('counts',totals,'records',result);
end $$;

-- Retain the work-context RPC's existing visit authorization and response contract.
create or replace function get_fms_assigned_work_context(p_instance_id uuid,p_instance_stage_id uuid,p_cursor text default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb; imported jsonb;
begin
  result:=fms_work_context_before_record_name(p_instance_id,p_instance_stage_id,p_cursor,p_limit);
  if p_cursor is null then
    select fms_upload_private.read_values(f.start_trigger,r.payload) into imported
    from fms_upload_private.records r join fms_upload_private.batches b on b.id=r.batch_id
    join fms_flows f on f.id=b.flow_id where r.instance_id=p_instance_id and r.tenant_id=current_tenant_id();
  end if;
  return result||jsonb_build_object('recordName',fms_work_record_name(p_instance_stage_id))
    ||case when imported is null then '{}'::jsonb else jsonb_build_object('importedFields',imported) end;
end $$;

revoke all on all functions in schema fms_upload_private from public,anon,authenticated,service_role;
revoke all on function begin_fms_upload(uuid,uuid,text,integer),append_fms_upload_rows(uuid,integer,jsonb),
  prepare_fms_upload(uuid),confirm_fms_upload(uuid),retry_fms_upload(uuid),get_fms_upload_batch(uuid,text,integer),
  list_fms_upload_batches(uuid,integer),list_fms_upload_records(uuid,text,text,integer)
  from public,anon,service_role;
grant execute on function begin_fms_upload(uuid,uuid,text,integer),append_fms_upload_rows(uuid,integer,jsonb),
  prepare_fms_upload(uuid),confirm_fms_upload(uuid),retry_fms_upload(uuid),get_fms_upload_batch(uuid,text,integer),
  list_fms_upload_batches(uuid,integer),list_fms_upload_records(uuid,text,text,integer)
  to authenticated;

create extension if not exists pg_cron with schema pg_catalog;

-- A single durable worker continues even if a user closes their browser.
select cron.schedule('fms-data-upload','10 seconds','select fms_upload_private.process_queue(50)');
-- Expire abandoned previews only. Confirmed batches and their results are permanent.
select cron.schedule('fms-data-upload-expire','35 21 * * *',$job$
  delete from fms_upload_private.batches where id in (
    select id from fms_upload_private.batches where status in ('draft','preview')
      and created_at<now()-interval '7 days' order by created_at limit 10 for update skip locked
  )
$job$);

notify pgrst,'reload schema';
