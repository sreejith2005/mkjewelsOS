-- Handed-over FMS work (owner request 2026-12-26).
-- 1. The employee who passed a step to someone else keeps seeing it while that person holds it.
-- 2. Where the FMS Builder marks the step (planned_time_rule.assignerCanFill), that employee may
--    also fill and complete it on the other person's behalf.
-- The mark is read from the latest published version of the workflow (same step key), so marking
-- it and publishing also covers work already running on an older version.
set search_path=public,extensions;

-- True when the caller put the current holder on this step, or on an earlier step of the same
-- path that the same person still holds (a follow-up chain stays visible).
create function fms_handed_over_by_me(p_instance_stage_id uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select current_profile_is_active() and exists(
    select 1 from current_profile() me
    join fms_instance_stages work on work.id=p_instance_stage_id
    join fms_instances i on i.id=work.fms_instance_id and i.tenant_id=me.tenant_id
    join fms_instance_stages visit on visit.fms_instance_id=i.id
      and (visit.id=work.id or visit.id=any(work.execution_path))
      and visit.assigned_to && work.assigned_to
    where not me.id=any(work.assigned_to) and (
      exists(select 1 from fms_stage_assignment_decisions d where d.target_instance_stage_id=visit.id and d.actor_id=me.id)
      or exists(select 1 from fms_instance_stages previous where previous.id=visit.previous_instance_stage_id and previous.completed_by=me.id)
      or exists(select 1 from fms_stage_logs log where log.fms_instance_stage_id=visit.id and log.action='reassigned' and log.actor_id=me.id)
    )
  )
$$;

-- Filling on behalf: handed over by the caller, marked in the builder, one holder, not an
-- approval and not an "everyone must finish" step, and still open.
create function fms_can_fill_for_assignee(p_instance_stage_id uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from fms_instance_stages work
    join fms_instances i on i.id=work.fms_instance_id
    join fms_stages pinned on pinned.id=work.fms_stage_id
    join fms_flows flow on flow.id=i.fms_flow_id
    where work.id=p_instance_stage_id
      and i.status in ('active','overdue') and work.status in ('pending','in_progress','in_review','overdue')
      and cardinality(work.assigned_to)=1
      and pinned.step_type::text<>'approval' and coalesce(pinned.completion_rule::text,'any_doer')='any_doer'
      and coalesce((
        select coalesce(marked.planned_time_rule->'assignerCanFill'='true'::jsonb,false)
        from fms_flows latest join fms_stages marked on marked.fms_flow_id=latest.id and marked.stage_key=pinned.stage_key
        where latest.family_id=flow.family_id and latest.tenant_id=i.tenant_id and latest.status='published'
        order by latest.version desc limit 1
      ), pinned.planned_time_rule->'assignerCanFill'='true'::jsonb, false)
      and fms_handed_over_by_me(work.id)
  )
$$;

-- Each existing gate keeps its own rule and gains the on-behalf case.
do $$
declare target record; definition text; patched text;
begin
  for target in select * from (values
    ('assert_fms_work_actor(uuid)',
      'a.id=any(work.assigned_to) or ', 'a.id=any(work.assigned_to) or fms_can_fill_for_assignee(work.id) or '),
    ('can_read_fms_work_context(uuid)',
      'actor.id=any(work.assigned_to) or ', 'actor.id=any(work.assigned_to) or fms_handed_over_by_me(work.id) or '),
    ('complete_fms_stage_with_audit(uuid,text,text,jsonb,uuid)',
      'if not (v_actor.id=any(v_instance_stage.assigned_to) or ', 'if not (v_actor.id=any(v_instance_stage.assigned_to) or public.fms_can_fill_for_assignee(v_instance_stage.id) or '),
    ('fms_validate_candidate_form(uuid,jsonb,text,uuid)',
      'v_actor.id=any(v_instance_stage.assigned_to)', 'v_actor.id=any(v_instance_stage.assigned_to) or fms_can_fill_for_assignee(v_instance_stage.id)'),
    ('submit_form_locked_with_audit(uuid,jsonb,text,uuid)',
      'v_actor.id=any(v_instance_stage.assigned_to)', 'v_actor.id=any(v_instance_stage.assigned_to) or fms_can_fill_for_assignee(v_instance_stage.id)'),
    ('register_fms_evidence_with_audit(uuid,text,text,text,bigint)',
      'v_actor.id=any(v_s.assigned_to) or ', 'v_actor.id=any(v_s.assigned_to) or public.fms_can_fill_for_assignee(v_s.id) or '),
    ('update_fms_checklist_item_with_audit(uuid,boolean)',
      'v_actor.id=any(v_s.assigned_to) or ', 'v_actor.id=any(v_s.assigned_to) or public.fms_can_fill_for_assignee(v_s.id) or '),
    ('can_write_fms_evidence_object(text)',
      'actor.id=any(s.assigned_to) or ', 'actor.id=any(s.assigned_to) or public.fms_can_fill_for_assignee(s.id) or ')
  ) as patches(signature, marker, replacement) loop
    definition:=replace(pg_get_functiondef(target.signature::regprocedure),E'\r','');
    -- A function that no longer carries the check itself must be reviewed, not skipped.
    patched:=replace(definition,target.marker,target.replacement);
    if patched=definition then raise exception 'Handed-over access marker changed: %',target.signature; end if;
    execute patched;
  end loop;
end $$;

-- The "Handed over" list: open steps the caller passed to someone else.
create function get_fms_handed_over_work(p_query text default '',p_offset integer default 0,p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare me user_profiles:=current_profile(); result jsonb;
begin
  perform assert_module_access('tasks');
  perform public.assert_feature_enabled('checklist_tasks.fms.handed_over');
  if me.id is null or not current_profile_is_active() then raise exception 'Task page access denied' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50 or length(coalesce(p_query,''))>200 then
    raise exception 'Invalid FMS filters' using errcode='22023'; end if;
  if not module_accessible('fms_builder',false) then return jsonb_build_object('total',0,'records','[]'::jsonb); end if;

  with mine as materialized (
    -- Only steps the caller touched are tested, so this never scans every open run.
    select distinct work.id from (
      select d.target_instance_stage_id id from fms_stage_assignment_decisions d where d.actor_id=me.id
      union select next.id from fms_instance_stages done join fms_instance_stages next on next.previous_instance_stage_id=done.id where done.completed_by=me.id
      union select log.fms_instance_stage_id from fms_stage_logs log where log.actor_id=me.id and log.action='reassigned'
    ) touched
    join fms_instance_stages origin on origin.id=touched.id
    join fms_instance_stages work on work.fms_instance_id=origin.fms_instance_id
      and (work.id=origin.id or origin.id=any(work.execution_path))
    join fms_instances i on i.id=work.fms_instance_id and i.tenant_id=me.tenant_id
    where i.status in ('active','overdue') and work.status in ('pending','in_progress','in_review','overdue')
      and cardinality(work.assigned_to)>0 and not me.id=any(work.assigned_to)
  ), visible as materialized (
    select id from mine where fms_handed_over_by_me(id)
  ), names as materialized (
    select * from fms_work_record_names_authorized(array(select id from visible))
  ), rows as materialized (
    select work.id,i.id instance_id,d.form_template_id form_id,coalesce(names.record_name,flow.name) name,
      flow.name workflow_name,d.name stage_name,i.reference_number reference,work.planned_datetime due_at,
      (work.status='overdue' or coalesce(work.planned_datetime<now(),false)) overdue
    from visible join fms_instance_stages work on work.id=visible.id
    join fms_instances i on i.id=work.fms_instance_id
    join fms_stages d on d.id=work.fms_stage_id
    join fms_flows flow on flow.id=i.fms_flow_id
    left join names on names.work_id=work.id
    where btrim(coalesce(p_query,''))=''
      or strpos(lower(concat_ws(' ',flow.name,d.name,i.reference_number,names.record_name,
        (select string_agg(p.employee_name,' ') from user_profiles p where p.id=any(work.assigned_to)))),lower(btrim(p_query)))>0
  ), page as materialized (
    select * from rows order by due_at nulls last,id limit p_limit offset p_offset
  )
  select jsonb_build_object('total',(select count(*) from rows),'records',coalesce((
    select jsonb_agg(jsonb_build_object('instanceId',page.instance_id,'instanceStageId',page.id,'formTemplateId',page.form_id,
      'name',page.name,'workflowName',page.workflow_name,'stageName',page.stage_name,'reference',page.reference,
      'dueAt',page.due_at,'overdue',page.overdue,'canFill',fms_can_fill_for_assignee(page.id),
      'assignees',(select coalesce(jsonb_agg(p.employee_name order by p.employee_name),'[]') from user_profiles p
        join fms_instance_stages w on p.id=any(w.assigned_to) where w.id=page.id))
      order by page.due_at nulls last,page.id) from page),'[]')) into result;
  return result;
end $$;

create index if not exists fms_stage_assignment_decisions_actor on fms_stage_assignment_decisions(actor_id);
create index if not exists fms_instance_stages_completed_by on fms_instance_stages(completed_by) where completed_by is not null;
create index if not exists fms_instance_stages_previous on fms_instance_stages(previous_instance_stage_id) where previous_instance_stage_id is not null;
create index if not exists fms_stage_logs_reassigned_actor on fms_stage_logs(actor_id) where action='reassigned';

revoke all on function fms_handed_over_by_me(uuid),fms_can_fill_for_assignee(uuid),get_fms_handed_over_work(text,integer,integer) from public,anon,authenticated,service_role;
-- can_write_fms_evidence_object runs inside a storage policy as the signed-in user.
grant execute on function fms_can_fill_for_assignee(uuid),get_fms_handed_over_work(text,integer,integer) to authenticated;
-- Developer Mode: the Handed over list is its own part (same rows as packages/core featureRegistry).
create or replace function public.feature_registry()
returns table(id text, parent text)
language sql
immutable
set search_path = ''
as $$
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

notify pgrst,'reload schema';
