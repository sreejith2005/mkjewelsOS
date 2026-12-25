-- Task Control can delete FMS work: one stage visit, or one whole run (owner, 2026-12-24).
--
-- Until now "Delete FMS task" cancelled the whole run. These operations delete, and only what was chosen:
--   stage: one visit of one stage in one run. Every other visit, the run and the workflow stay.
--   run:   one run with all its visits, finished ones included. Other runs, linked runs, the workflow and its
--          versions, submitted forms, uploaded files and customer records stay.
-- The rows are really removed, so no list, count or report (All time included) can still hold them. What was
-- removed is kept once, in fms_runtime_deletions, for audit and for a manual restore. Nobody reads that table
-- from the app and nothing counts it.
-- This never touches workflow definitions; delete_fms_workflow_with_audit (0366) is a different operation.

create table public.fms_runtime_deletions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  request_key uuid not null,
  actor_id uuid not null references public.user_profiles(id),
  scope text not null check (scope in ('stage','run')),
  target_id uuid not null,
  fms_instance_id uuid not null,
  fms_flow_id uuid not null,
  reference_number text not null,
  flow_name text not null,
  stage_name text,
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  impact jsonb not null,
  run_on_hold boolean not null default false,
  start_submission_id text,
  removed jsonb not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, actor_id, request_key),
  unique (scope, target_id)
);
comment on table public.fms_runtime_deletions is 'Audit of FMS stages and runs deleted from Task Control (0619): who, why, and the removed rows. Not work: never count it.';
create index fms_runtime_deletions_submission on public.fms_runtime_deletions (tenant_id, start_submission_id) where scope='run' and start_submission_id is not null;
alter table public.fms_runtime_deletions enable row level security;
revoke all on public.fms_runtime_deletions from public, anon, authenticated;
create policy fms_runtime_deletions_section on public.fms_runtime_deletions as restrictive for select to authenticated using (public.module_accessible('task_templates'));

/** The signed-in person when they may delete FMS work of this run from Task Control; refuses otherwise. */
create or replace function public.assert_can_delete_fms_runtime(p_instance_id uuid)
returns user_profiles language plpgsql stable security definer set search_path to 'public' as $function$
declare v_actor user_profiles:=current_profile(); v_run fms_instances;
begin
  perform assert_module_enabled('task_templates');
  if v_actor.id is null or not current_profile_is_active() or not has_permission('tasks.view_all') or not has_permission('tasks.delete') then
    raise exception 'FMS deletion is not authorized' using errcode='42501';
  end if;
  select * into v_run from fms_instances where id=p_instance_id and tenant_id=v_actor.tenant_id;
  -- An unknown run, another company's and one outside this person's stores all answer the same.
  if v_run.id is null or not org_fms_instance_in_my_scope(v_run.id,v_run.branch_id,v_run.started_by)
    or v_actor.user_role='manager' and v_run.branch_id is distinct from v_actor.branch_id then
    raise exception 'This FMS work is no longer available' using errcode='P0002';
  end if;
  return v_actor;
end $function$;
revoke all on function public.assert_can_delete_fms_runtime(uuid) from public, anon, authenticated;

/**
 * What one deletion would remove, keep and change, with a token of the exact state it describes.
 * `p_target_id` is a visit for 'stage' and a run for 'run'. `blocked` is why it cannot be done safely.
 */
create or replace function public.fms_runtime_deletion_impact(p_scope text, p_target_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_visit fms_instance_stages; v_run fms_instances; v_stage fms_stages; v_flow fms_flows; v_ids uuid[]; v_visits jsonb; v_counts jsonb;
  v_blocked text; v_completed integer; v_open integer; v_token text; v_hold boolean:=false; v_starter uuid;
begin
  if p_scope='stage' then
    select * into v_visit from fms_instance_stages where id=p_target_id;
    select * into v_run from fms_instances where id=v_visit.fms_instance_id;
    v_ids:=array[v_visit.id];
  else
    select * into v_run from fms_instances where id=p_target_id;
    select coalesce(array_agg(id order by created_at,id),'{}') into v_ids from fms_instance_stages where fms_instance_id=v_run.id;
  end if;
  if v_run.id is null then raise exception 'This FMS work is no longer available' using errcode='P0002'; end if;
  select * into v_flow from fms_flows where id=v_run.fms_flow_id;
  select * into v_stage from fms_stages where id=v_visit.fms_stage_id;

  select count(*) filter(where status='completed' and coalesce(outcome,'')<>'condition_skipped'),
    count(*) filter(where status in ('pending','in_progress','in_review','overdue')) into v_completed,v_open from fms_instance_stages where id=any(v_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'stage_name',s.name,'visit_number',v.visit_number,'status',v.status,'outcome',v.outcome,
      'due',v.planned_datetime,'done_at',v.actual_datetime,'assignees',coalesce((select jsonb_agg(u.employee_name order by u.employee_name) from user_profiles u where u.id=any(v.assigned_to)),'[]'::jsonb))
      order by v.created_at,v.id),'[]'::jsonb) into v_visits
    from fms_instance_stages v join fms_stages s on s.id=v.fms_stage_id where v.id=any(v_ids) and (s.step_type in ('task','approval','form') or p_scope='stage');
  select id into v_starter from fms_starter_assignments where tenant_id=v_run.tenant_id and id::text=v_run.context->>'starter_assignment_id' and status='completed';

  v_counts:=jsonb_build_object(
    'stages',jsonb_array_length(v_visits),
    'open',(select count(*) from jsonb_array_elements(v_visits) x where x->>'status' in ('pending','in_progress','in_review','overdue')),
    'completed',(select count(*) from jsonb_array_elements(v_visits) x where x->>'status'='completed'),
    'assignments',(select count(*) from fms_instance_stages v join fms_stages s on s.id=v.fms_stage_id cross join lateral unnest(v.assigned_to) a where v.id=any(v_ids) and s.step_type in ('task','approval','form')),
    'task_mirrors',(select count(*) from task_instances t where t.tenant_id=v_run.tenant_id and t.task_type='fms' and t.deleted_at is null and (t.id=any(v_ids) or t.source_ref_id=any(v_ids))),
    'notifications',(select count(*) from notifications n where n.tenant_id=v_run.tenant_id and n.source_module='fms' and n.source_record_id=any(case when p_scope='run' then v_ids||v_run.id else v_ids end)),
    'forms_kept',(select count(*) from form_submissions f where f.tenant_id=v_run.tenant_id and (f.linked_record_id=any(v_ids) or f.id in (select form_submission_id from fms_instance_stages where id=any(v_ids)))),
    'files_kept',(select count(*) from fms_evidence e where e.fms_instance_stage_id=any(v_ids)),
    'customer_history_kept',case when p_scope='run' then (select count(*) from customer.interactions_all x where x.fms_instance_id=v_run.id) else 0 end);

  if p_scope='stage' then
    -- An open step is where the run stands. Taking it away leaves nobody to move the run on, so it waits on hold.
    v_hold:=v_visit.status in ('pending','in_progress','in_review','overdue') and v_run.status in ('active','overdue');
    v_blocked:=case
      when v_stage.step_type not in ('task','approval','form') then 'system_step'
      when v_run.status in ('completed','cancelled') then null
      when v_visit.parallel_scope_id is not null and exists(select 1 from fms_join_arrivals a join fms_execution_scopes c on c.id=a.parallel_scope_id
          where a.source_instance_stage_id=v_visit.id and not exists(select 1 from fms_instance_stages j where j.fms_instance_id=v_run.id and j.fms_stage_id=a.join_stage_id and j.execution_scope_id=c.execution_scope_id)) then 'join_waiting'
      when v_visit.status='completed' and exists(select 1 from fms_instance_stages other where other.fms_instance_id=v_run.id and other.id<>v_visit.id
          and other.parallel_scope_id=v_visit.parallel_scope_id and other.status in ('pending','in_progress','in_review','overdue')) then 'parallel_running'
      when v_visit.status='completed' and exists(select 1 from fms_stages d where d.fms_flow_id=v_run.fms_flow_id and d.id<>v_stage.id
          and (strpos(coalesce(d.planned_time_rule::text,''),to_json(v_stage.stage_key)::text)>0 or strpos(coalesce(d.planned_time_rule::text,''),v_stage.id::text)>0
            or v_stage.id=any(coalesce(d.join_required_stage_ids,'{}')))
          and not exists(select 1 from fms_instance_stages done where done.fms_instance_id=v_run.id and done.fms_stage_id=d.id)) then 'answer_needed'
    end;
  else
    v_blocked:=case when exists(select 1 from recording_follow_ups r where r.fms_instance_id=v_run.id) then 'recorded_conversation' end;
  end if;

  -- Anything that moves on, is reassigned, added or closed between the preview and the confirmation changes this.
  -- A stage answers for itself, so deleting two stages of one run does not make the second one stale.
  select md5(concat_ws('|',p_scope,v_run.id,case when p_scope='run' then concat(v_run.status,v_run.updated_at) else (v_run.status in ('completed','cancelled'))::text end,
    (select string_agg(concat_ws(':',v.id,v.status,v.outcome,v.updated_at,v.actual_datetime,v.assigned_to::text),',' order by v.id) from fms_instance_stages v where v.id=any(v_ids)),
    v_blocked,v_counts::text,(select count(*) from fms_instances c where p_scope='run' and c.parent_instance_id=v_run.id))) into v_token;

  return jsonb_build_object('scope',p_scope,'target_id',case when p_scope='stage' then v_visit.id else v_run.id end,'instance_id',v_run.id,
    'reference_number',v_run.reference_number,'flow_name',v_flow.name,'run_status',v_run.status,
    'stage_name',v_stage.name,'visit_number',v_visit.visit_number,'visits',v_visits,'counts',v_counts,
    'linked_runs',coalesce((select jsonb_agg(jsonb_build_object('reference_number',c.reference_number,'flow_name',f.name,'status',c.status) order by c.reference_number)
      from fms_instances c join fms_flows f on f.id=c.fms_flow_id where c.parent_instance_id=v_run.id and p_scope='run'),'[]'::jsonb),
    'starts_run',p_scope='stage' and v_starter is not null and v_visit.form_submission_id::text=v_run.context->>'form_submission_id',
    'holds_run',v_hold,'removes_history',v_completed>0,'open_steps',v_open,
    -- Removing finished work is permanent for every report, so it stays with the Super Admin.
    'blocked',coalesce(v_blocked,case when v_completed>0 and not is_super_admin() then 'history_super_admin' end),
    'typed_confirmation',p_scope='run' or v_completed>0,'token',v_token);
end $function$;
revoke all on function public.fms_runtime_deletion_impact(text,uuid) from public, anon, authenticated;

/** For the dialog on one step: what deleting this step, and deleting its whole run, would each do. Reads only. */
create or replace function public.preview_fms_runtime_deletion(p_visit_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_instance uuid;
begin
  select fms_instance_id into v_instance from fms_instance_stages where id=p_visit_id;
  perform assert_can_delete_fms_runtime(v_instance);
  return jsonb_build_object('stage',fms_runtime_deletion_impact('stage',p_visit_id),'run',fms_runtime_deletion_impact('run',v_instance));
end $function$;

/** For a selection: one impact per step ('stage') or one per run ('run', however many of its steps were chosen). */
create or replace function public.preview_fms_runtime_deletions(p_scope text, p_visit_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_id uuid; v_result jsonb:='[]'::jsonb; v_targets uuid[];
begin
  if p_scope is null or p_scope not in ('stage','run') then raise exception 'Choose the stage or the whole run' using errcode='22023'; end if;
  if p_visit_ids is null or cardinality(p_visit_ids) not between 1 and 100 then raise exception 'Choose 1 to 100 steps at a time' using errcode='22023'; end if;
  perform assert_can_delete_fms_runtime(i) from (select distinct fms_instance_id i from fms_instance_stages where id=any(p_visit_ids)) runs;
  if (select count(*) from fms_instance_stages where id=any(p_visit_ids))<>(select count(distinct x) from unnest(p_visit_ids) x) then
    raise exception 'Some selected steps are no longer available. Refresh and try again.' using errcode='P0002'; end if;
  select array_agg(distinct case when p_scope='run' then fms_instance_id else id end) into v_targets from fms_instance_stages where id=any(p_visit_ids);
  foreach v_id in array v_targets loop v_result:=v_result||jsonb_build_array(fms_runtime_deletion_impact(p_scope,v_id)); end loop;
  return v_result;
end $function$;

/**
 * Deletes one stage visit or one run, in one transaction, after the same checks as the preview.
 * `p_token` must be the token of the preview the person confirmed; `p_request_key` makes a retry harmless.
 */
create or replace function public.delete_fms_runtime_work_with_audit(p_scope text, p_target_id uuid, p_token text, p_reason text, p_confirmation text, p_request_key uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_actor user_profiles:=current_profile(); v_done fms_runtime_deletions; v_instance uuid; v_run fms_instances; v_visit fms_instance_stages; v_impact jsonb; v_ids uuid[]; v_records uuid[];
  v_first uuid; v_starter uuid; v_removed jsonb; v_id uuid; v_previous text; v_mirrors uuid[];
begin
  if p_scope is null or p_scope not in ('stage','run') then raise exception 'Choose the stage or the whole run' using errcode='22023'; end if;
  if p_target_id is null or p_request_key is null then raise exception 'Invalid deletion request' using errcode='22023'; end if;
  if nullif(btrim(p_reason),'') is null or length(p_reason)>1000 then raise exception 'Enter a reason of up to 1,000 characters' using errcode='22023'; end if;

  -- Steps first, then the run: the order every workflow transition locks them in.
  if p_scope='stage' then select fms_instance_id into v_instance from fms_instance_stages where id=p_target_id; else v_instance:=p_target_id; end if;
  perform 1 from fms_instance_stages where fms_instance_id=v_instance order by id for update;
  perform 1 from fms_instances where id=v_instance for update;
  if not found or p_scope='stage' and not exists(select 1 from fms_instance_stages where id=p_target_id) then v_instance:=null; end if;
  if v_instance is null then
    -- Read after the lock, so whoever waited for the other deletion sees it. The same work was already deleted:
    -- a retry, a second tab or another administrator. Nothing more to do.
    select * into v_done from fms_runtime_deletions where tenant_id=v_actor.tenant_id and scope=p_scope and target_id=p_target_id;
    if v_done.id is not null and current_profile_is_active() and has_permission('tasks.view_all') and has_permission('tasks.delete') then
      return jsonb_build_object('outcome','already_deleted','deletion_id',v_done.id,'scope',v_done.scope,'reference_number',v_done.reference_number,'run_on_hold',v_done.run_on_hold);
    end if;
  end if;
  perform assert_can_delete_fms_runtime(v_instance);
  select * into v_run from fms_instances where id=v_instance for update;
  if v_run.id is null then raise exception 'This FMS work is no longer available' using errcode='P0002'; end if;
  v_impact:=fms_runtime_deletion_impact(p_scope,p_target_id);
  if v_impact->>'token' is distinct from p_token then raise exception 'This work changed since the preview. Check it again.' using errcode='PT409'; end if;
  if v_impact->>'blocked'='history_super_admin' then raise exception 'Only a Super Admin can delete finished FMS work' using errcode='42501'; end if;
  if v_impact->>'blocked' is not null then raise exception 'This FMS work cannot be deleted safely: %',v_impact->>'blocked' using errcode='23514'; end if;
  if (v_impact->>'typed_confirmation')::boolean and p_confirmation is distinct from 'DELETE' then raise exception 'Type DELETE to confirm' using errcode='22023'; end if;

  if p_scope='stage' then v_ids:=array[p_target_id]; else select coalesce(array_agg(id),'{}') into v_ids from fms_instance_stages where fms_instance_id=v_instance; end if;
  v_records:=case when p_scope='run' then v_ids||v_instance else v_ids end;
  select coalesce(array_agg(id),'{}') into v_mirrors from task_instances where tenant_id=v_run.tenant_id and task_type='fms' and deleted_at is null and (id=any(v_ids) or source_ref_id=any(v_ids));

  -- The one copy kept, complete enough to restore by hand. Forms and files are not copied: they are not deleted.
  v_removed:=jsonb_build_object('run',to_jsonb(v_run),
    'visits',(select coalesce(jsonb_agg(to_jsonb(v) order by v.created_at,v.id),'[]') from fms_instance_stages v where v.id=any(v_ids)),
    'assignees',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from fms_instance_stage_assignees a where a.fms_instance_stage_id=any(v_ids)),
    'checklist',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from fms_instance_checklist_items c where c.fms_instance_stage_id=any(v_ids)),
    'logs',(select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at,l.id),'[]') from fms_stage_logs l where l.fms_instance_stage_id=any(v_ids)),
    'files',(select coalesce(jsonb_agg(to_jsonb(e)),'[]') from fms_evidence e where e.fms_instance_stage_id=any(v_ids)),
    'transitions',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from fms_visit_transitions t where t.source_instance_stage_id=any(v_ids) or t.target_instance_stage_id=any(v_ids)),
    'inputs',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from fms_visit_inputs t where t.source_instance_stage_id=any(v_ids) or t.target_instance_stage_id=any(v_ids)),
    'outcomes',(select coalesce(jsonb_agg(to_jsonb(o)),'[]') from fms_instance_outcomes o where p_scope='run' and o.fms_instance_id=v_instance or o.source_instance_stage_id=any(v_ids) or o.end_instance_stage_id=any(v_ids)),
    'trigger_sources',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from fms_instance_trigger_sources s where p_scope='run' and s.fms_instance_id=v_instance),
    'linked_runs',(select coalesce(jsonb_agg(c.id),'[]') from fms_instances c where p_scope='run' and c.parent_instance_id=v_instance),
    'task_mirrors',to_jsonb(v_mirrors));

  delete from notifications where tenant_id=v_run.tenant_id and source_module='fms' and source_record_id=any(v_records);
  delete from notification_events where tenant_id=v_run.tenant_id and source_module='fms' and source_record_id=any(v_records);
  if cardinality(v_mirrors)>0 then
    v_previous:=current_setting('jewelos.admin_task_actor',true);
    perform set_config('jewelos.admin_task_actor',v_actor.id::text,true);
    update task_instances set deleted_at=now(),updated_by=v_actor.id,updated_at=now() where id=any(v_mirrors);
    perform set_config('jewelos.admin_task_actor',coalesce(v_previous,''),true);
  end if;

  -- The start form that began this run was finished by it. Without the run it must not come back as finished work.
  if p_scope='run' or (v_impact->>'starts_run')::boolean then
    update fms_starter_assignments set status='cancelled' where tenant_id=v_run.tenant_id and id::text=v_run.context->>'starter_assignment_id' and status='completed' returning id into v_starter;
  end if;

  if p_scope='run' then
    -- A linked run is its own work: it stays, and only stops naming this one as its parent.
    update fms_instances set parent_instance_id=null where parent_instance_id=v_instance;
    delete from fms_instances where id=v_instance;
  else
    select * into v_visit from fms_instance_stages where id=p_target_id;
    update fms_instance_stages set previous_instance_stage_id=v_visit.previous_instance_stage_id where previous_instance_stage_id=v_visit.id;
    -- Later visits of the same stage keep their order. The first of them takes this visit's place in the chain.
    select id into v_first from fms_instance_stages where revision_of_id=v_visit.id order by visit_number,created_at,id limit 1;
    if v_first is not null then
      update fms_instance_stages set revision_of_id=v_first where id=v_visit.id;
      update fms_instance_stages set revision_of_id=v_visit.revision_of_id where id=v_first;
      update fms_instance_stages set revision_of_id=v_first where revision_of_id=v_visit.id;
    end if;
    delete from fms_instance_stages where id=v_visit.id;
    if (v_impact->>'holds_run')::boolean then
      update fms_instances set status='on_hold',held_by=v_actor.id,held_at=now(),hold_reason=left('Stage deleted in Task Control: '||(v_impact->>'stage_name')||'. '||btrim(p_reason),1000),updated_at=now() where id=v_instance;
    end if;
  end if;

  insert into fms_runtime_deletions(tenant_id,request_key,actor_id,scope,target_id,fms_instance_id,fms_flow_id,reference_number,flow_name,stage_name,reason,impact,run_on_hold,start_submission_id,removed)
  values(v_run.tenant_id,p_request_key,v_actor.id,p_scope,p_target_id,v_instance,v_run.fms_flow_id,v_run.reference_number,v_impact->>'flow_name',v_impact->>'stage_name',btrim(p_reason),
    v_impact-'token',(v_impact->>'holds_run')::boolean,v_run.context->>'form_submission_id',v_removed) returning id into v_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(v_run.tenant_id,v_actor.id,case when p_scope='run' then 'fms_run_deleted' else 'fms_stage_deleted' end,'fms_instances',v_instance,
    jsonb_build_object('reference_number',v_run.reference_number,'flow_name',v_impact->>'flow_name','run_status',v_run.status,'stage_name',v_impact->>'stage_name','stage_visit_ids',to_jsonb(v_ids),'counts',v_impact->'counts'),
    jsonb_build_object('scope',p_scope,'target_id',p_target_id,'reason',btrim(p_reason),'deletion_id',v_id,'run_on_hold',(v_impact->>'holds_run')::boolean,'start_form_closed',v_starter));
  perform emit_tenant_realtime_event(v_run.tenant_id,'fms');
  perform emit_tenant_realtime_event(v_run.tenant_id,'tasks');
  return jsonb_build_object('outcome','deleted','deletion_id',v_id,'scope',p_scope,'reference_number',v_run.reference_number,'run_on_hold',(v_impact->>'holds_run')::boolean);
end $function$;

-- A deleted run stays deleted: a late retry of the form that started it cannot start it again.
create or replace function public.refuse_deleted_fms_run()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if exists(select 1 from fms_runtime_deletions d where d.tenant_id=new.tenant_id and d.scope='run' and d.start_submission_id=new.context->>'form_submission_id') then
    raise exception 'The run this form started was deleted by an administrator. Submit a new form to start again.' using errcode='23514';
  end if;
  return new;
end $function$;
revoke all on function public.refuse_deleted_fms_run() from public, anon, authenticated;
create trigger refuse_deleted_fms_run before insert on public.fms_instances for each row when (new.context ? 'form_submission_id') execute function public.refuse_deleted_fms_run();

revoke all on function public.preview_fms_runtime_deletion(uuid), public.preview_fms_runtime_deletions(text,uuid[]), public.delete_fms_runtime_work_with_audit(text,uuid,text,text,text,uuid) from public, anon;
grant execute on function public.preview_fms_runtime_deletion(uuid), public.preview_fms_runtime_deletions(text,uuid[]), public.delete_fms_runtime_work_with_audit(text,uuid,text,text,text,uuid) to authenticated;
