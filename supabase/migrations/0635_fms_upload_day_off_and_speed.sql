-- FMS uploads (owner 2026-12-26, docs/FMS_SHEET_WORKFLOWS.md "Uploading"):
--
-- 1. A record's step whose due day is its employee's day off, with no buddy free, stopped every uploaded record
--    ("Workflow activation failed (23514)"). An upload now gives the step to that employee. Work started or moved by
--    a person keeps its rule: they are asked for a buddy or a handoff there and then.
-- 2. The real reason is shown when a record cannot start.
-- 3. Only the unique key, required columns and columns the workflow itself uses can make a row invalid. Any other
--    unreadable value (a phone number typed as two numbers) is left blank and named on the row.
-- 4. Rows are worked through without the ten-second wait after every fifty.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0635: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Set only while the upload worker runs, for its own transaction.
select pg_temp.swap(fn, $a$if coverage.effective_assignee_id is null then raise$a$,
$b$if coverage.effective_assignee_id is null and current_setting('jewelos.fms_upload_run',true)='1' then
      effective:=array_append(effective,candidate); continue;
    end if;
    if coverage.effective_assignee_id is null then raise$b$)
from unnest(array['public.fms_assignment_coverage(uuid,uuid,uuid,uuid[],boolean)',
                  'public.fms_assignment_coverage(uuid,uuid,uuid,uuid[],boolean,timestamptz)']) fn;

-- 2. The workflow engine's own messages name steps and settings, not the row. Anything else keeps the plain text.
create function fms_upload_private.failure(p_state text, p_message text, p_constraint text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case when p_state in ('23514', '23503', '42501', '22023', 'P0001') and coalesce(p_constraint, '') = '' and btrim(coalesce(p_message, '')) <> ''
    then left('Could not start: ' || regexp_replace(p_message, '[+]?[0-9][0-9 ()-]{7,}[0-9]', '[number]', 'g'), 300)
    else 'Workflow activation failed (' || p_state || '). Retry after reviewing workflow settings.' end
$$;
revoke all on function fms_upload_private.failure(text, text, text) from public, anon, authenticated, service_role;

select pg_temp.swap('fms_upload_private.process_queue(integer)', $a$old_claims text:=current_setting('request.jwt.claims',true);$a$,
$b$old_claims text:=current_setting('request.jwt.claims',true); fail_state text; fail_message text; fail_constraint text;$b$);
select pg_temp.swap('fms_upload_private.process_queue(integer)', $a$        -- Detailed engine text may contain data from the source row.
        update fms_upload_private.rows set status='failed',detail='Workflow activation failed ('||sqlstate||'). Retry after reviewing workflow settings.'$a$,
$b$        get stacked diagnostics fail_state=returned_sqlstate,fail_message=message_text,fail_constraint=constraint_name;
        update fms_upload_private.rows set status='failed',detail=fms_upload_private.failure(fail_state,fail_message,fail_constraint)$b$);
select pg_temp.swap('fms_upload_private.process_queue(integer)', $a$  for r in select * from fms_upload_private.rows where batch_id=b.id$a$,
$b$  perform set_config('jewelos.fms_upload_run','1',true);
  for r in select * from fms_upload_private.rows where batch_id=b.id$b$);
select pg_temp.swap('fms_upload_private.process_queue(integer)', $a$  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);$a$,
$b$  perform set_config('jewelos.fms_upload_run','',true);
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);$b$);

-- 3. What was left blank stays on the row after its workflow started.
select pg_temp.swap('fms_upload_private.validate_row(fms_flows,user_profiles,jsonb)', $a$    exception when data_exception then
      status:='invalid'; detail:='Invalid '||field_type||' for '||(field->>'label'); return next; return;
    end;$a$,
$b$    exception when data_exception then
      if field->>'unique'='true' or field->>'required'='true' or field->>'condition'='true'
        or field_id in (f.start_trigger->>'titleField',f.start_trigger->>'branchField',f.start_trigger->>'departmentField',
          f.start_trigger->>'assigneeField',f.start_trigger->>'dueField',f.start_trigger->>'statusField') then
        status:='invalid'; detail:='Invalid '||field_type||' for '||(field->>'label'); return next; return;
      end if;
      v:=null; detail:=left(coalesce(detail||', ','Left blank, not readable: ')||(field->>'label'),300);
    end;$b$);
select pg_temp.swap('fms_upload_private.start_record(fms_flows,fms_upload_private.batches,fms_upload_private.rows)',
$a$set status='started',detail=null,payload=null,instance_id=i.id$a$, $b$set status='started',detail=r.detail,payload=null,instance_id=i.id$b$);
select pg_temp.swap('fms_upload_private.process_queue(integer)', $a$set detail=done.note$a$, $b$set detail=nullif(concat_ws('. ',done.note,x.detail),'')$b$);

-- An invalid row keeps no values, so its reason says which record it is.
create function fms_upload_private.row_key(p_trigger jsonb, p_row jsonb) returns text
language sql immutable set search_path = pg_catalog as $$
  select left(string_agg(field->>'label' || ' ' || case when field->>'type' in ('date', 'datetime') then left(btrim(p_row->>(field->>'id')), 30)
    else regexp_replace(left(btrim(p_row->>(field->>'id')), 80), '[+]?[0-9][0-9 ()-]{7,}[0-9]', '[number]', 'g') end, ', '), 200)
  from jsonb_array_elements(p_trigger->'fields') fields(field)
  where field->>'unique' = 'true' and field->>'type' <> 'phone' and jsonb_typeof(p_row->(field->>'id')) in ('string', 'number')
    and btrim(p_row->>(field->>'id')) <> ''
$$;
revoke all on function fms_upload_private.row_key(jsonb, jsonb) from public, anon, authenticated, service_role;
select pg_temp.swap('public.append_fms_upload_rows(uuid,integer,jsonb)', $a$case when v.status='new' then v.assignee_id end,v.status,v.detail);$a$,
$b$case when v.status='new' then v.assignee_id end,v.status,
      case when v.status in ('invalid','out_of_scope') and jsonb_typeof(item.value)='object' then left(concat_ws(' · ',v.detail,fms_upload_private.row_key(f.start_trigger,item.value)),500) else v.detail end);$b$);

-- 4. Twenty-five rows at a time, each saved before the next, for up to eight of the job's ten seconds.
create procedure fms_upload_private.run_queue() language plpgsql as $$
declare v_until timestamptz := clock_timestamp() + interval '8 seconds'; v_done integer;
begin
  loop
    v_done := fms_upload_private.process_queue(25);
    commit;
    exit when v_done = 0 or clock_timestamp() >= v_until;
  end loop;
end $$;
revoke all on procedure fms_upload_private.run_queue() from public, anon, authenticated, service_role;
select cron.schedule('fms-data-upload', '10 seconds', 'call fms_upload_private.run_queue()');

notify pgrst, 'reload schema';
