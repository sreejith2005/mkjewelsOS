-- Excel / CSV uploads that keep running work up to date (owner 2026-12-26, Order to Delivery FMS).
--
-- 1. Status rules (`start_trigger.statusField` + `statusMoves`): a record uploaded again moves its open
--    workflow forward when its status says so. A rule names the steps it may move from, so nothing moves back
--    and a step that needs its own record (QC, HUID, IGI) is passed only by the person who does it.
-- 2. A record whose status already closes the workflow (sold before it was ever imported) starts no work.
-- 3. A step can be given to the person named in an uploaded column (`assignment.uploadField`), with the step's
--    explicit fallback when that name is not exactly one active employee.
--
-- Workflows without status rules behave exactly as before: existing records are skipped, nothing is overwritten.
set search_path=public,extensions;

alter table fms_upload_private.rows drop constraint rows_status_check;
alter table fms_upload_private.rows add constraint rows_status_check check (status in
  ('new','existing','changed','duplicate','conflict','invalid','missing_key','out_of_scope','blank','started','failed','update','updated','check','skipped'));

create function fms_upload_private.status_value(p text) returns text
language sql immutable set search_path=pg_catalog as $$
  select nullif(lower(btrim(regexp_replace(coalesce(p,''),'[[:space:]]+',' ','g'))),'')
$$;

create function fms_upload_private.validate_moves(s jsonb) returns void
language plpgsql immutable set search_path=pg_catalog as $$
declare move jsonb; item jsonb; stage jsonb; seen text[]:='{}'::text[]; pair text;
begin
  if not s ? 'statusField' and not s ? 'statusMoves' then return; end if;
  if not exists(select from jsonb_array_elements(s->'fields') f(field) where f.field->>'id'=s->>'statusField'
    and f.field->>'visible'='true' and f.field->>'type' in ('text','identifier')) then
    raise exception 'Choose a visible text column as the status' using errcode='22023';
  end if;
  if jsonb_typeof(s->'statusMoves') is distinct from 'array' or jsonb_array_length(s->'statusMoves') not between 1 and 30 then
    raise exception 'Add between 1 and 30 status rules' using errcode='22023';
  end if;
  for move in select value from jsonb_array_elements(s->'statusMoves') loop
    if jsonb_typeof(move->'values') is distinct from 'array' or jsonb_array_length(move->'values') not between 1 and 20
      or jsonb_typeof(move->'from') is distinct from 'array' or jsonb_array_length(move->'from') not between 1 and 50
      or (move ? 'to' and coalesce(move->>'to','') !~ '^[a-z][a-z0-9_]{0,63}$')
      or exists(select from jsonb_array_elements(move->'from') x where jsonb_typeof(x)<>'string' or x#>>'{}' !~ '^[a-z][a-z0-9_]{0,63}$')
      or exists(select from jsonb_array_elements(move->'values') x where jsonb_typeof(x)<>'string' or length(x#>>'{}')>120 or btrim(x#>>'{}')='') then
      raise exception 'Invalid status rule' using errcode='22023';
    end if;
    if move ? 'to' and move->'from' ? (move->>'to') then
      raise exception 'A status rule cannot move a step to itself' using errcode='22023';
    end if;
    for item in select value from jsonb_array_elements(move->'values') loop
      for stage in select value from jsonb_array_elements(move->'from') loop
        pair:=lower(btrim(regexp_replace(item#>>'{}','[[:space:]]+',' ','g')))||chr(10)||(stage#>>'{}');
        if pair=any(seen) then raise exception 'Two status rules cover the same status and step' using errcode='22023'; end if;
        seen:=array_append(seen,pair);
      end loop;
    end loop;
  end loop;
end $$;

-- The steps and columns the rules and assignments name must exist in the version being published.
create function fms_upload_private.validate_flow_moves() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.start_mode='data_upload' then
    perform fms_upload_private.validate_moves(new.start_trigger);
  end if;
  if new.status='published' and old.status is distinct from new.status then
    if new.start_mode='data_upload' and exists(
      select from jsonb_array_elements(coalesce(new.start_trigger->'statusMoves','[]')) m(move)
      cross join lateral (select x#>>'{}' stage_key,true human from jsonb_array_elements(m.move->'from') x
        union all select m.move->>'to',false where m.move ? 'to') k
      where not exists(select from fms_stages s where s.fms_flow_id=new.id and s.stage_key=k.stage_key
        and (not k.human or s.step_type in ('task','form','approval')))
    ) then raise exception 'A status rule names a step that is no longer in this workflow' using errcode='23514'; end if;
    if exists(
      select from fms_stages s where s.fms_flow_id=new.id and nullif(s.planned_time_rule#>>'{assignment,uploadField}','') is not null
        and (new.start_mode<>'data_upload' or not exists(select from jsonb_array_elements(new.start_trigger->'fields') f(field)
          where f.field->>'id'=s.planned_time_rule#>>'{assignment,uploadField}' and f.field->>'type' in ('text','identifier')))
    ) then raise exception 'A step takes its employee from an upload column that is no longer available' using errcode='23514'; end if;
  end if;
  return new;
end $$;
create trigger fms_upload_validate_flow_moves before update of start_mode,start_trigger,status on fms_flows
for each row execute function fms_upload_private.validate_flow_moves();

-- The one active employee an uploaded value names: employee code, id, full name, or the start of exactly one name.
-- Anything unclear answers nobody, so the step's fallback receives the work instead of the wrong person.
create function fms_upload_private.person(p_instance_id uuid,p_field text) returns uuid
language plpgsql stable security definer set search_path=public as $$
declare i fms_instances; v text; found_ids uuid[];
begin
  select * into i from fms_instances where id=p_instance_id;
  select fms_upload_private.status_value(r.payload->>p_field) into v from fms_upload_private.records r where r.instance_id=p_instance_id;
  if v is null then return null; end if;
  select array_agg(p.id) into found_ids from user_profiles p
    where p.tenant_id=i.tenant_id and p.account_status='active' and p.working_status not in ('inactive','resigned') and p.is_login_enabled
      -- Names are kept as first and last only, so the software's full name is shortened the same way.
      and (p.id::text=v or lower(p.employee_code)=v or fms_upload_private.status_value(p.employee_name) in (v,fms_upload_private.status_value(standard_employee_name(v))));
  if found_ids is null then
    select array_agg(p.id) into found_ids from user_profiles p
      where p.tenant_id=i.tenant_id and p.account_status='active' and p.working_status not in ('inactive','resigned') and p.is_login_enabled
        and left(fms_upload_private.status_value(p.employee_name),length(v)+1)=v||' ';
  end if;
  return case when cardinality(found_ids)=1 then found_ids[1] end;
end $$;

do $$
declare body text; amended text;
begin
  select pg_get_functiondef(p.oid) into strict body from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname='resolve_fms_visit_assignment' and p.pronargs=8;
  amended:=replace(body,$old$    elsif c->>'mode'='hierarchy' then$old$,
$new$    elsif c->>'mode'='configured_fallback' and nullif(c->>'uploadField','') is not null then
      chosen:=fms_upload_private.person(i.id,c->>'uploadField'); method:='upload_person';
    elsif c->>'mode'='hierarchy' then$new$);
  if amended=body then raise exception 'FMS assignment contract changed'; end if;
  execute amended;
end $$;

-- What a status means for one running workflow. `visit_id`/`to_stage`: the open step to leave and where to go.
-- `mismatch`: the status is not one this step can have, so a person should look.
create function fms_upload_private.status_move(f fms_flows,p_instance_id uuid,p_status text)
returns table(visit_id uuid,from_name text,to_stage uuid,to_name text,mismatch boolean)
language plpgsql stable security definer set search_path=public as $$
declare v text:=fms_upload_private.status_value(p_status); i fms_instances;
begin
  mismatch:=false;
  if v is null or not f.start_trigger ? 'statusMoves' then return; end if;
  select * into i from fms_instances where id=p_instance_id;
  if i.id is null or i.status not in ('active','overdue') then return; end if;
  -- Step keys are stable across versions; a run keeps the steps of the version it started with.
  select w.id,s.name,t.id,t.name into visit_id,from_name,to_stage,to_name
  from jsonb_array_elements(f.start_trigger->'statusMoves') with ordinality m(move,position)
  join fms_stages s on s.fms_flow_id=i.fms_flow_id and m.move->'from' ? s.stage_key
  join fms_instance_stages w on w.fms_instance_id=i.id and w.fms_stage_id=s.id and w.status in ('pending','in_progress','in_review','overdue')
  join fms_stages t on t.fms_flow_id=i.fms_flow_id and t.stage_key=m.move->>'to'
  where exists(select from jsonb_array_elements_text(m.move->'values') x where fms_upload_private.status_value(x)=v)
  order by m.position,s.sort_order desc limit 1;
  if visit_id is null then
    select w.id,s.name into visit_id,from_name from fms_instance_stages w join fms_stages s on s.id=w.fms_stage_id
      where w.fms_instance_id=i.id and s.step_type in ('task','form','approval') and w.status in ('pending','in_progress','in_review','overdue')
      order by s.sort_order limit 1;
    if visit_id is null then return; end if;
    mismatch:=not exists(
      select from jsonb_array_elements(f.start_trigger->'statusMoves') m(move)
      where exists(select from jsonb_array_elements_text(m.move->'values') x where fms_upload_private.status_value(x)=v)
        and exists(select from fms_instance_stages w join fms_stages s on s.id=w.fms_stage_id where w.fms_instance_id=i.id
          and ((m.move->'from' ? s.stage_key and w.status in ('pending','in_progress','in_review','overdue')) or s.stage_key=m.move->>'to')));
    visit_id:=null;
  end if;
  return next;
end $$;

-- A status whose every rule closes the workflow: a record first seen with it needs no work.
create function fms_upload_private.status_is_final(f fms_flows,p_status text) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce(bool_and(exists(select from fms_stages s where s.fms_flow_id=f.id and s.stage_key=m.move->>'to' and s.step_type='end')),false)
  from jsonb_array_elements(coalesce(f.start_trigger->'statusMoves','[]')) m(move)
  where exists(select from jsonb_array_elements_text(m.move->'values') x
    where fms_upload_private.status_value(x)=fms_upload_private.status_value(p_status))
$$;

create or replace function fms_upload_private.classify_existing(b fms_upload_private.batches)
returns void language plpgsql set search_path=public as $$
declare f fms_flows;
begin
  select * into f from fms_flows where id=b.flow_id;
  with known as (
    select row.row_number,x.instance_id,case
      when not org_has_company_scope(b.uploaded_by) and (x.branch_id<>(current_profile()).branch_id or x.department_id<>(current_profile()).department_id) then 'out_of_scope'
      when f.start_trigger ? 'statusMoves' and x.instance_id is not null and (due.visit_id is not null or coalesce(due.mismatch,false) or not same.value) then 'update'
      when same.value then 'existing' else 'changed' end result
    from fms_upload_private.rows row
    join fms_upload_private.records x on x.tenant_id=b.tenant_id and x.family_id=b.family_id and x.record_key=row.record_key
    cross join lateral (select fms_upload_private.comparable_payload(x.payload,x.record_key)=fms_upload_private.comparable_payload(row.payload,row.record_key) value) same
    left join lateral fms_upload_private.status_move(f,x.instance_id,row.payload->>(f.start_trigger->>'statusField')) due on f.start_trigger ? 'statusMoves'
    where row.batch_id=b.id and row.status='new'
  )
  update fms_upload_private.rows r set status=known.result,instance_id=known.instance_id,payload=case when known.result='update' then r.payload end
  from known where r.batch_id=b.id and r.row_number=known.row_number;
end $$;

-- Applies one uploaded record to its running workflow. Returns the row's result and a line for the upload report.
create function fms_upload_private.apply_status(f fms_flows,b fms_upload_private.batches,p_instance_id uuid,p_payload jsonb)
returns table(result text,note text)
language plpgsql set search_path=public as $$
declare m record; i fms_instances; label text:=btrim(coalesce(p_payload->>(f.start_trigger->>'statusField'),''));
begin
  result:='updated'; note:=null;
  select * into i from fms_instances where id=p_instance_id for update;
  select * into m from fms_upload_private.status_move(f,p_instance_id,label);
  if not found then
    if i.status not in ('active','overdue') then note:='The workflow is already closed'; end if;
    return next; return;
  end if;
  if m.visit_id is null then
    if m.mismatch then result:='check'; note:=left('Status "'||label||'" does not fit the open step: '||m.from_name,300); end if;
    return next; return;
  end if;
  -- Left without a record, exactly as an End Node leaves open work: it is not credited as completed.
  update fms_instance_stages set status='blocked',outcome=coalesce(outcome,'workflow_closed'),updated_at=now() where id=m.visit_id;
  update fms_instance_stage_assignees set status='cancelled',is_active=false where fms_instance_stage_id=m.visit_id and is_active;
  update notifications set is_read=true,read_at=coalesce(read_at,now())
    where tenant_id=i.tenant_id and event_type='fms_stage_assigned' and source_module='fms' and source_record_id=m.visit_id and not is_read;
  insert into fms_stage_logs(fms_instance_stage_id,actor_id,action,details)
  values(m.visit_id,b.uploaded_by,'moved_by_upload',jsonb_build_object('reason','Uploaded status: '||left(label,120)||'. Moved to '||m.to_name));
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(i.tenant_id,b.uploaded_by,'fms_stage_moved_by_upload','fms_instances',i.id,
    jsonb_build_object('batch_id',b.id,'from_visit_id',m.visit_id,'to_stage_id',m.to_stage,'status',left(label,120)));
  perform activate_fms_stage_internal(i.id,m.to_stage,m.visit_id,null,0);
  note:=left('Moved from '||m.from_name||' to '||m.to_name,300);
  return next;
end $$;

create function fms_upload_private.update_record(f fms_flows,b fms_upload_private.batches,r fms_upload_private.rows)
returns void language plpgsql set search_path=public as $$
declare v record; prior fms_upload_private.records; done record;
begin
  select * into v from fms_upload_private.validate_row(f,current_profile(),r.payload);
  if v.status<>'new' or v.record_key is distinct from r.record_key then
    update fms_upload_private.rows set status='failed',detail=coalesce(v.detail,'The record no longer matches its configured key') where batch_id=b.id and row_number=r.row_number;
    return;
  end if;
  select * into prior from fms_upload_private.records x where x.tenant_id=b.tenant_id and x.family_id=b.family_id and x.record_key=r.record_key for update;
  if prior.instance_id is null or (not org_has_company_scope(b.uploaded_by) and
    (prior.branch_id<>(current_profile()).branch_id or prior.department_id<>(current_profile()).department_id)) then
    update fms_upload_private.rows set status='out_of_scope',detail=null,payload=null where batch_id=b.id and row_number=r.row_number;
    return;
  end if;
  update fms_upload_private.records set payload=r.payload where tenant_id=b.tenant_id and family_id=b.family_id and record_key=r.record_key;
  update fms_instances set context=(select coalesce(jsonb_object_agg(e.key,e.value),'{}') from jsonb_each(context) e
      where not exists(select from jsonb_array_elements(f.start_trigger->'fields') c(field) where c.field->>'condition'='true' and e.key='upload.'||(c.field->>'id')))
    ||(select coalesce(jsonb_object_agg('upload.'||(c.field->>'id'),case when c.field->>'type' in ('text','identifier') then customer.mask_json(r.payload->(c.field->>'id'),'{}','phone') else r.payload->(c.field->>'id') end),'{}')
      from jsonb_array_elements(f.start_trigger->'fields') c(field) where c.field->>'condition'='true' and r.payload ? (c.field->>'id')),updated_at=now()
    where id=prior.instance_id and status in ('active','overdue');
  select * into done from fms_upload_private.apply_status(f,b,prior.instance_id,r.payload);
  if prior.payload is distinct from r.payload then
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(b.tenant_id,b.uploaded_by,'fms_upload_record_updated','fms_instances',prior.instance_id,jsonb_build_object('batch_id',b.id,
      'fields',(select coalesce(jsonb_agg(c.field->>'id'),'[]') from jsonb_array_elements(f.start_trigger->'fields') c(field)
        where prior.payload->(c.field->>'id') is distinct from r.payload->(c.field->>'id'))));
  end if;
  update fms_upload_private.rows set status=done.result,detail=coalesce(done.note,'Details updated'),payload=null,instance_id=prior.instance_id
    where batch_id=b.id and row_number=r.row_number;
end $$;

do $$
declare body text; amended text;
begin
  -- Records first seen as already delivered start nothing.
  body:=pg_get_functiondef('public.prepare_fms_upload(uuid)'::regprocedure);
  amended:=replace(body,$old$    update fms_upload_private.batches set status='preview' where id=b.id;$old$,
$new$    if f.start_trigger ? 'statusMoves' then
      update fms_upload_private.rows r set status='skipped',payload=null,detail='Already finished in the file, so no workflow is needed'
        where r.batch_id=b.id and r.status='new' and fms_upload_private.status_is_final(f,r.payload->>(f.start_trigger->>'statusField'));
    end if;
    update fms_upload_private.batches set status='preview' where id=b.id;$new$);
  -- The same record twice in one file is a conflict whether it is new or already imported.
  amended:=replace(amended,$old$where batch_id=b.id and status='new' group by record_key having count(*)>1$old$,
    $new$where batch_id=b.id and status in ('new','update') group by record_key having count(*)>1$new$);
  amended:=replace(amended,$old$where r.batch_id=b.id and r.status='new' and r.record_key=d.record_key$old$,
    $new$where r.batch_id=b.id and r.status in ('new','update') and r.record_key=d.record_key$new$);
  if amended=body or amended !~ 'status_is_final' or (length(amended)-length(replace(amended,'''new'',''update''','')))<>2*length('''new'',''update''') then raise exception 'FMS upload preparation changed'; end if;
  execute amended;

  body:=pg_get_functiondef('public.confirm_fms_upload(uuid)'::regprocedure);
  amended:=replace(body,$old$where batch_id=b.id and status='new') then 'queued'$old$,$new$where batch_id=b.id and status in ('new','update')) then 'queued'$new$);
  if amended=body then raise exception 'FMS upload confirmation changed'; end if;
  execute amended;

  body:=pg_get_functiondef('public.retry_fms_upload(uuid)'::regprocedure);
  amended:=replace(body,$old$set status='new',detail=null$old$,$new$set status=case when instance_id is null then 'new' else 'update' end,detail=null$new$);
  if amended=body then raise exception 'FMS upload retry changed'; end if;
  execute amended;

  body:=pg_get_functiondef('fms_upload_private.process_queue(integer)'::regprocedure);
  amended:=replace(body,$old$where batch_id=b.id and status='new'$old$,$new$where batch_id=b.id and status in ('new','update')$new$);
  amended:=replace(amended,$old$        perform fms_upload_private.start_record(f,b,r);$old$,
$new$        if r.status='update' then perform fms_upload_private.update_record(f,b,r);
        else
          perform fms_upload_private.start_record(f,b,r);
          if f.start_trigger ? 'statusMoves' then
            update fms_upload_private.rows x set detail=done.note
              from fms_upload_private.apply_status(f,b,(select instance_id from fms_upload_private.rows where batch_id=b.id and row_number=r.row_number and status='started'),r.payload) done
              where x.batch_id=b.id and x.row_number=r.row_number and x.status='started';
          end if;
        end if;$new$);
  if amended !~ 'update_record' or (length(amended)-length(replace(amended,'''new'',''update''','')))<>2*length('''new'',''update''') then raise exception 'FMS upload worker changed'; end if;
  execute amended;
end $$;

revoke all on all functions in schema fms_upload_private from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
