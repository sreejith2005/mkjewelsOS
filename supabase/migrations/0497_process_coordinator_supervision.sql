-- 0497: Process Coordinator supervision (owner request 2026-12-03).
--
-- Every actionable work item has two kinds of responsibility:
--   * the Doer performs it (task_assignees / fms_instance_stages.assigned_to, unchanged);
--   * one or more Process Coordinators (PCs) supervise it (this migration).
-- Supervision is a separate relationship. It is NOT a task_watchers row: since 0439 a
-- watcher is the task's reviewer, and supervision must never become verification, completion
-- or edit rights. A PC who supervises work reads it and records follow-ups; nothing else.
--
-- Model
--   pc_responsibilities  who supervises what: a department (main path), an FMS workflow
--                        (added on top) or one employee (replaces the department rule for
--                        that employee). primary | shared | backup (rank 1, 2, ...).
--   pc_coverages         temporary takeover: PC B supervises PC A's work for a window.
--   work_supervisions    the persisted supervision of one doer on one work item (task
--                        occurrence or FMS stage visit), with history: assigned_at/ended_at.
--                        coordinator_id null = coverage required (no eligible PC).
--   supervision_activities  structured PC follow-ups: reminder, remark, progress request,
--                        flag, escalate, resolve, scheduled follow-up, automatic reminder.
--   pc_sync_queue        resumable reconciliation after organisation/mapping changes.
--
-- Resolution (pc_resolve_supervisors, documented in docs/REPORTS.md):
--   1. The doer's own mappings: employee-specific rules if any exist for the doer, otherwise
--      the doer's department (branch-matched or every branch). FMS work adds workflow rules.
--      The receiving doer decides, never the task creator.
--   2. Each mapped primary/shared PC who is available supervises. An unavailable PC (absent,
--      week off, half-day absent half, on leave, inactive) is replaced by an active
--      pc_coverages takeover, else by the PC their approved leave was handed over to.
--   3. If nobody from step 2 is available, the first available backup by rank supervises.
--   4. Otherwise the work is recorded as coverage required (no_mapping / all_unavailable).
--   A PC never supervises their own work, and never a doer outside their franchise scope.
--
-- Attribution: supervision rows of completed work are frozen (reconciliation touches open
-- work only). Reports credit the PCs whose row was active when the work was completed (open
-- work: active now). Work completed before this migration has no PC attribution.
--
-- Every creation path is covered by triggers on task_assignees and fms_instance_stages, so
-- manual, recurring, imported, voice, bulk, department, CRM and FMS work, background jobs
-- and direct API calls all get the same rule. Nothing here changes completion, review,
-- scheduling, watcher behaviour or the 0382 counting rules.
set search_path=public,extensions;

-- permission-catalog:begin
insert into permission_catalog(key,kind,page_id,default_roles,sort_order) values
('supervision.manage', 'action', null, '{super_admin,admin}', 26),
('supervision.view_all', 'action', null, '{super_admin,admin}', 27);
-- permission-catalog:end

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------
create table pc_responsibilities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  coordinator_id uuid not null references user_profiles(id),
  scope_kind text not null check (scope_kind in ('department','workflow','employee')),
  department_id uuid references departments(id),
  flow_family_id uuid,
  employee_id uuid references user_profiles(id),
  branch_id uuid references branches(id),
  responsibility text not null check (responsibility in ('primary','shared','backup')),
  backup_rank smallint check (backup_rank between 1 and 9),
  starts_on date not null,
  ends_on date,
  note text check (note is null or length(note)<=500),
  created_by uuid not null references user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references user_profiles(id),
  revoke_reason text check (revoke_reason is null or length(revoke_reason)<=500),
  check (ends_on is null or ends_on>=starts_on),
  check ((responsibility='backup')=(backup_rank is not null)),
  check (scope_kind<>'department' or (department_id is not null and flow_family_id is null and employee_id is null)),
  check (scope_kind<>'workflow' or (flow_family_id is not null and department_id is null and employee_id is null)),
  check (scope_kind<>'employee' or (employee_id is not null and department_id is null and flow_family_id is null)),
  check (employee_id is null or employee_id<>coordinator_id)
);
create unique index pc_responsibilities_active_unique on pc_responsibilities(tenant_id,coordinator_id,scope_kind,
  coalesce(department_id,'00000000-0000-0000-0000-000000000000'::uuid),coalesce(flow_family_id,'00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(employee_id,'00000000-0000-0000-0000-000000000000'::uuid),coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;
create index pc_responsibilities_department on pc_responsibilities(tenant_id,department_id) where revoked_at is null and scope_kind='department';
create index pc_responsibilities_employee on pc_responsibilities(tenant_id,employee_id) where revoked_at is null and scope_kind='employee';
create index pc_responsibilities_flow on pc_responsibilities(tenant_id,flow_family_id) where revoked_at is null and scope_kind='workflow';
create index pc_responsibilities_coordinator on pc_responsibilities(coordinator_id) where revoked_at is null;

create table pc_coverages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  absent_coordinator_id uuid not null references user_profiles(id),
  covering_coordinator_id uuid not null references user_profiles(id),
  department_id uuid references departments(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (reason is null or length(reason)<=500),
  created_by uuid not null references user_profiles(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references user_profiles(id),
  check (ends_at>starts_at and ends_at-starts_at<=interval '92 days'),
  check (absent_coordinator_id<>covering_coordinator_id)
);
create index pc_coverages_absent on pc_coverages(tenant_id,absent_coordinator_id,starts_at) where revoked_at is null;
create index pc_coverages_covering on pc_coverages(covering_coordinator_id) where revoked_at is null;

create table work_supervisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  task_instance_id uuid references task_instances(id) on delete cascade,
  fms_instance_stage_id uuid references fms_instance_stages(id) on delete cascade,
  doer_id uuid not null references user_profiles(id),
  coordinator_id uuid references user_profiles(id),
  origin text not null check (origin in ('department','workflow','employee','backup','coverage','manual','uncovered')),
  responsibility_id uuid references pc_responsibilities(id),
  coverage_id uuid references pc_coverages(id),
  on_behalf_of_id uuid references user_profiles(id),
  gap_reason text check (gap_reason in ('no_mapping','all_unavailable')),
  department_id uuid references departments(id),
  branch_id uuid references branches(id),
  assigned_by uuid references user_profiles(id),
  assigned_at timestamptz not null default now(),
  ended_at timestamptz,
  end_reason text check (end_reason in ('responsibility_changed','doer_removed','work_deleted','coverage_ended','covered','manual_removed')),
  check (num_nonnulls(task_instance_id,fms_instance_stage_id)=1),
  check ((coordinator_id is null)=(origin='uncovered')),
  check ((origin='uncovered')=(gap_reason is not null)),
  check (ended_at is null or ended_at>=assigned_at)
);
create unique index work_supervisions_active_unique on work_supervisions(coalesce(task_instance_id,fms_instance_stage_id),doer_id,
  coalesce(coordinator_id,'00000000-0000-0000-0000-000000000000'::uuid)) where ended_at is null;
create index work_supervisions_task on work_supervisions(task_instance_id) where task_instance_id is not null;
create index work_supervisions_stage on work_supervisions(fms_instance_stage_id) where fms_instance_stage_id is not null;
create index work_supervisions_coordinator on work_supervisions(coordinator_id,tenant_id) where ended_at is null;
create index work_supervisions_on_behalf on work_supervisions(on_behalf_of_id) where ended_at is null and on_behalf_of_id is not null;
create index work_supervisions_uncovered on work_supervisions(tenant_id) where ended_at is null and coordinator_id is null;

create table supervision_activities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  task_instance_id uuid references task_instances(id) on delete cascade,
  fms_instance_stage_id uuid references fms_instance_stages(id) on delete cascade,
  doer_id uuid not null references user_profiles(id),
  actor_id uuid references user_profiles(id),
  action text not null check (action in ('reminder','remark','progress_request','flag','escalate','resolve_escalation','schedule_follow_up','auto_reminder')),
  remark text check (remark is null or length(remark)<=1000),
  next_follow_up_at timestamptz,
  notification_event_id uuid references notification_events(id),
  created_at timestamptz not null default now(),
  check (num_nonnulls(task_instance_id,fms_instance_stage_id)=1),
  check ((actor_id is null)=(action='auto_reminder')),
  check (action<>'schedule_follow_up' or next_follow_up_at is not null)
);
create index supervision_activities_task on supervision_activities(task_instance_id,doer_id,created_at desc) where task_instance_id is not null;
create index supervision_activities_stage on supervision_activities(fms_instance_stage_id,doer_id,created_at desc) where fms_instance_stage_id is not null;
create index supervision_activities_actor on supervision_activities(actor_id,created_at desc) where actor_id is not null;

-- Automatic reminders are OFF until a manager turns them on (no surprise notifications).
create table supervision_settings (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  auto_reminders_enabled boolean not null default false,
  remind_before_minutes integer check (remind_before_minutes is null or remind_before_minutes between 15 and 10080),
  remind_when_overdue boolean not null default true,
  repeat_every_hours integer not null default 24 check (repeat_every_hours between 1 and 168),
  updated_by uuid references user_profiles(id),
  updated_at timestamptz not null default now()
);

create table pc_sync_queue (
  tenant_id uuid not null references tenants(id) on delete cascade,
  task_instance_id uuid references task_instances(id) on delete cascade,
  fms_instance_stage_id uuid references fms_instance_stages(id) on delete cascade,
  reason text not null,
  enqueued_at timestamptz not null default now(),
  check (num_nonnulls(task_instance_id,fms_instance_stage_id)=1)
);
create unique index pc_sync_queue_work on pc_sync_queue((coalesce(task_instance_id,fms_instance_stage_id)));
create index pc_sync_queue_tenant on pc_sync_queue(tenant_id,enqueued_at);

-- Last known availability per coordinator: the minute job re-resolves a PC's work only when
-- this flips, instead of re-resolving every open item every minute.
create table pc_coordinator_state (
  coordinator_id uuid primary key references user_profiles(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  available boolean not null,
  checked_at timestamptz not null
);

-- Every read and write goes through the SECURITY DEFINER contracts below.
alter table pc_responsibilities enable row level security;
alter table pc_coverages enable row level security;
alter table work_supervisions enable row level security;
alter table supervision_activities enable row level security;
alter table supervision_settings enable row level security;
alter table pc_sync_queue enable row level security;
alter table pc_coordinator_state enable row level security;
revoke all on pc_responsibilities,pc_coverages,work_supervisions,supervision_activities,supervision_settings,pc_sync_queue,pc_coordinator_state
  from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. Eligibility and availability
-- ---------------------------------------------------------------------------------------------
-- The Process Coordinator designation is the existing dropdown value (0144/0221), by id.
create function pc_is_process_coordinator(p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from user_profiles u join dropdown_masters d on d.id=u.designation_id
    where u.id=p_user and d.master_type='designation' and (d.tenant_id=u.tenant_id or d.tenant_id is null)
      and lower(d.value)='process_coordinator')
$$;

-- Same absence contract as task coverage (0177): roster absence, week off, the absent half of
-- a half-day leave, and the account itself.
create function pc_coordinator_available(p_user uuid,p_at timestamptz)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from user_profiles u where u.id=p_user and u.account_status='active' and u.is_login_enabled
      and u.working_status not in ('inactive','resigned'))
    and is_user_available_for_task(p_user,(p_at at time zone 'Asia/Kolkata')::date)
    and not leave_half_day_absent_at(p_user,p_at)
$$;

create function pc_is_open_task(p_status text,p_deleted timestamptz)
returns boolean language sql immutable as $$ select p_deleted is null and p_status not in ('completed','rejected') $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Resolution engine (the only place the rule lives)
-- ---------------------------------------------------------------------------------------------
create function pc_resolve_supervisors(p_tenant uuid,p_doer uuid,p_flow uuid,p_at timestamptz)
returns table(coordinator_id uuid,origin text,responsibility_id uuid,coverage_id uuid,on_behalf_of_id uuid,gap_reason text)
language plpgsql stable security definer set search_path=public as $$
declare d user_profiles; v_day date:=(p_at at time zone 'Asia/Kolkata')::date; v_employee_level boolean;
  r record; v_cover_id uuid; v_cover_user uuid; v_found boolean:=false; v_mapped boolean:=false; v_seen uuid[]:='{}';
begin
  select * into d from user_profiles u where u.id=p_doer and u.tenant_id=p_tenant;
  if d.id is null then return; end if;
  v_employee_level:=exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='employee' and x.employee_id=p_doer and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  for r in
    select x.id,x.coordinator_id,x.scope_kind,x.responsibility,x.backup_rank from pc_responsibilities x
    where x.tenant_id=p_tenant and x.revoked_at is null and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day)
      and x.coordinator_id<>p_doer and (x.branch_id is null or x.branch_id=d.branch_id)
      and ((x.scope_kind='employee' and v_employee_level and x.employee_id=p_doer)
        or (x.scope_kind='department' and not v_employee_level and x.department_id=d.department_id)
        or (x.scope_kind='workflow' and p_flow is not null and x.flow_family_id=p_flow))
      and org_branch_visible(p_tenant,x.coordinator_id,d.branch_id)
    order by (x.responsibility='backup'),x.backup_rank nulls first,(x.responsibility='primary') desc,x.created_at,x.id
  loop
    if r.responsibility='backup' then
      -- Backups step in only when no mapped PC (or their cover) is available.
      v_mapped:=true;
      if v_found or r.coordinator_id=any(v_seen) then continue; end if;
      if pc_coordinator_available(r.coordinator_id,p_at) then
        v_found:=true; v_seen:=v_seen||r.coordinator_id;
        return query select r.coordinator_id,'backup'::text,r.id,null::uuid,null::uuid,null::text;
      end if;
      continue;
    end if;
    v_mapped:=true;
    if pc_coordinator_available(r.coordinator_id,p_at) then
      if not r.coordinator_id=any(v_seen) then
        v_found:=true; v_seen:=v_seen||r.coordinator_id;
        return query select r.coordinator_id,r.scope_kind,r.id,null::uuid,null::uuid,null::text;
      end if;
      continue;
    end if;
    -- The mapped PC is away: an explicit takeover first (department-specific before full).
    v_cover_id:=null; v_cover_user:=null;
    select c.id,c.covering_coordinator_id into v_cover_id,v_cover_user from pc_coverages c
    where c.tenant_id=p_tenant and c.absent_coordinator_id=r.coordinator_id and c.revoked_at is null
      and c.starts_at<=p_at and c.ends_at>p_at and (c.department_id is null or c.department_id=d.department_id)
      and c.covering_coordinator_id<>p_doer and pc_coordinator_available(c.covering_coordinator_id,p_at)
      and org_branch_visible(p_tenant,c.covering_coordinator_id,d.branch_id)
    order by (c.department_id is not null) desc,c.created_at desc,c.id limit 1;
    if v_cover_user is null then
      -- Then the approved leave's handover person, when that person is a Process Coordinator.
      select lr.handover_to into v_cover_user from leave_requests lr
      where lr.tenant_id=p_tenant and lr.applicant_id=r.coordinator_id and lr.status='approved'
        and lr.handover_to is not null and lr.handover_to<>p_doer and v_day between lr.leave_start and lr.work_start_date
        and pc_is_process_coordinator(lr.handover_to) and pc_coordinator_available(lr.handover_to,p_at)
        and org_branch_visible(p_tenant,lr.handover_to,d.branch_id)
      order by lr.reviewed_at desc nulls last,lr.id limit 1;
    end if;
    if v_cover_user is not null and not v_cover_user=any(v_seen) then
      v_found:=true; v_seen:=v_seen||v_cover_user;
      return query select v_cover_user,'coverage'::text,r.id,v_cover_id,r.coordinator_id,null::text;
    end if;
  end loop;

  if not v_found then
    return query select null::uuid,'uncovered'::text,null::uuid,null::uuid,null::uuid,
      case when v_mapped then 'all_unavailable' else 'no_mapping' end;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Persisting supervision for one work item (idempotent)
-- ---------------------------------------------------------------------------------------------
create function pc_notify(p_tenant uuid,p_recipients uuid[],p_title text,p_message text,p_link text,p_record uuid,p_key text,p_actor uuid default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_ids uuid[]:=array(select distinct x from unnest(p_recipients) x where x is not null);
begin
  if cardinality(v_ids)=0 or coalesce(current_setting('jewelos.pc_quiet',true),'')='on' then return null; end if;
  return enqueue_notification_event(p_tenant,null,null,'system_alert','tasks',p_record,p_actor,
    jsonb_build_object('alert_title',left(p_title,200),'alert_message',left(p_message,500),'priority','medium',
      '_assigned_user_ids',to_jsonb(v_ids),'_link_url',p_link),p_key,now());
end $$;

create function pc_sync_work(p_task uuid,p_stage uuid)
returns void language plpgsql security definer set search_path=public as $$
declare v_tenant uuid; v_open boolean; v_deleted boolean:=false; v_flow uuid; v_doers uuid[]; v_at timestamptz:=now();
  v_title text; v_link text; x record; v_existing work_supervisions; v_desired text[]:='{}'; v_new uuid;
begin
  if p_task is not null then
    select t.tenant_id,pc_is_open_task(t.status::text,t.deleted_at),t.deleted_at is not null,t.title,'/tasks?task_id='||t.id
      into v_tenant,v_open,v_deleted,v_title,v_link from task_instances t where t.id=p_task;
    if v_tenant is null then return; end if;
    v_doers:=array(select distinct a.user_profile_id from task_assignees a where a.task_instance_id=p_task and a.is_active
      and (a.role_at_task='doer' or a.role_at_task is null));
  else
    select fi.tenant_id,
        st.step_type::text in ('task','approval','form') and v.status::text in ('pending','in_progress','in_review','overdue','blocked')
          and fi.status::text not in ('cancelled','completed') and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed'),
        fi.flow_family_id,array(select distinct y from unnest(coalesce(v.assigned_to,'{}'::uuid[])) y where y is not null),
        concat(ff.name,' · ',st.name),'/tasks/fms?instance='||fi.id||'&stage='||v.id
      into v_tenant,v_open,v_flow,v_doers,v_title,v_link
    from fms_instance_stages v join fms_instances fi on fi.id=v.fms_instance_id join fms_stages st on st.id=v.fms_stage_id
    join fms_flows ff on ff.id=fi.fms_flow_id where v.id=p_stage;
    if v_tenant is null then return; end if;
  end if;
  if v_deleted then
    update work_supervisions set ended_at=v_at,end_reason='work_deleted' where task_instance_id=p_task and ended_at is null;
    return;
  end if;
  -- Closed work keeps the supervision it had when it closed (frozen attribution).
  if not v_open then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('pc_sync:'||coalesce(p_task,p_stage)::text,0));

  for x in
    select dr.doer,r.coordinator_id,r.origin,r.responsibility_id,r.coverage_id,r.on_behalf_of_id,r.gap_reason,u.department_id,u.branch_id
    from unnest(v_doers) dr(doer) join user_profiles u on u.id=dr.doer
    cross join lateral pc_resolve_supervisors(v_tenant,dr.doer,v_flow,v_at) r
  loop
    -- A manager's manual assignment answers a coverage gap for that doer.
    if x.coordinator_id is null and exists(select 1 from work_supervisions m where coalesce(m.task_instance_id,m.fms_instance_stage_id)=coalesce(p_task,p_stage)
        and m.doer_id=x.doer and m.ended_at is null and m.origin='manual') then continue; end if;
    v_desired:=v_desired||(x.doer::text||':'||coalesce(x.coordinator_id::text,'-'));
    select * into v_existing from work_supervisions w where coalesce(w.task_instance_id,w.fms_instance_stage_id)=coalesce(p_task,p_stage)
      and w.doer_id=x.doer and w.coordinator_id is not distinct from x.coordinator_id and w.ended_at is null;
    if v_existing.id is not null then
      if v_existing.origin='manual' or (v_existing.origin=x.origin and v_existing.on_behalf_of_id is not distinct from x.on_behalf_of_id
          and v_existing.gap_reason is not distinct from x.gap_reason and v_existing.responsibility_id is not distinct from x.responsibility_id) then
        continue;
      end if;
      update work_supervisions set ended_at=v_at,end_reason='responsibility_changed' where id=v_existing.id;
    end if;
    insert into work_supervisions(tenant_id,task_instance_id,fms_instance_stage_id,doer_id,coordinator_id,origin,responsibility_id,
      coverage_id,on_behalf_of_id,gap_reason,department_id,branch_id,assigned_at)
    values(v_tenant,p_task,p_stage,x.doer,x.coordinator_id,x.origin,x.responsibility_id,x.coverage_id,x.on_behalf_of_id,x.gap_reason,
      x.department_id,x.branch_id,v_at) returning id into v_new;
    if x.coordinator_id is not null and v_existing.id is null then
      perform pc_notify(v_tenant,array[x.coordinator_id],
        case when x.origin='coverage' then 'Covering: ' else 'Supervising: ' end||coalesce(v_title,'work'),
        case when x.origin='coverage' then 'You are covering this work for another Process Coordinator.'
          else 'You are the Process Coordinator for this work. Follow it up from Dashboard › Supervision.' end,
        v_link,coalesce(p_task,p_stage),'pc:assigned:'||v_new);
    end if;
  end loop;

  -- End what is no longer desired: removed doers always; manual rows only with their doer.
  update work_supervisions w set ended_at=v_at,
      end_reason=case when not w.doer_id=any(v_doers) then 'doer_removed' when w.coordinator_id is null then 'covered'
        when w.origin='coverage' then 'coverage_ended' else 'responsibility_changed' end
  where coalesce(w.task_instance_id,w.fms_instance_stage_id)=coalesce(p_task,p_stage) and w.ended_at is null
    and (not w.doer_id=any(v_doers)
      or (w.origin<>'manual' and not (w.doer_id::text||':'||coalesce(w.coordinator_id::text,'-'))=any(v_desired)));
end $$;

-- Resumable reconciliation: organisation and mapping changes enqueue, the minute job drains.
create function pc_enqueue_task(p_tenant uuid,p_task uuid,p_reason text) returns void language sql security definer set search_path=public as $$
  insert into pc_sync_queue(tenant_id,task_instance_id,reason) values(p_tenant,p_task,p_reason)
  on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing
$$;

create function pc_enqueue_scope(p_tenant uuid,p_departments uuid[],p_users uuid[],p_reason text)
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer:=0; v_rows integer;
begin
  insert into pc_sync_queue(tenant_id,task_instance_id,reason)
  select distinct t.tenant_id,t.id,p_reason from task_instances t
  join task_assignees a on a.task_instance_id=t.id and a.is_active and (a.role_at_task='doer' or a.role_at_task is null)
  join user_profiles u on u.id=a.user_profile_id
  where t.tenant_id=p_tenant and t.deleted_at is null and t.status::text not in ('completed','rejected')
    and (u.department_id=any(coalesce(p_departments,'{}')) or u.id=any(coalesce(p_users,'{}')))
  on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;
  get diagnostics v_rows=row_count; v_count:=v_count+v_rows;
  insert into pc_sync_queue(tenant_id,fms_instance_stage_id,reason)
  select distinct fi.tenant_id,v.id,p_reason from fms_instance_stages v join fms_instances fi on fi.id=v.fms_instance_id
  where fi.tenant_id=p_tenant and fi.status::text not in ('cancelled','completed')
    and v.status::text in ('pending','in_progress','in_review','overdue','blocked')
    and exists(select 1 from user_profiles u where u.id=any(v.assigned_to)
      and (u.department_id=any(coalesce(p_departments,'{}')) or u.id=any(coalesce(p_users,'{}'))))
  on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;
  get diagnostics v_rows=row_count; v_count:=v_count+v_rows;
  -- Work this person supervises or covers, and every open coverage gap, may also change.
  insert into pc_sync_queue(tenant_id,task_instance_id,fms_instance_stage_id,reason)
  select distinct w.tenant_id,w.task_instance_id,w.fms_instance_stage_id,p_reason from work_supervisions w
  where w.tenant_id=p_tenant and w.ended_at is null
    and (w.coordinator_id=any(coalesce(p_users,'{}')) or w.on_behalf_of_id=any(coalesce(p_users,'{}')) or w.coordinator_id is null)
  on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;
  get diagnostics v_rows=row_count; v_count:=v_count+v_rows;
  return v_count;
end $$;

-- Everything a coordinator's change can affect: their mapped departments, mapped employees,
-- workflow-scoped open work, and the work they hold now.
create function pc_enqueue_coordinator(p_tenant uuid,p_coordinator uuid,p_reason text)
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  v_count:=pc_enqueue_scope(p_tenant,
    array(select distinct r.department_id from pc_responsibilities r where r.coordinator_id=p_coordinator and r.revoked_at is null and r.department_id is not null),
    array(select distinct r.employee_id from pc_responsibilities r where r.coordinator_id=p_coordinator and r.revoked_at is null and r.employee_id is not null)
      ||p_coordinator,p_reason);
  insert into pc_sync_queue(tenant_id,fms_instance_stage_id,reason)
  select distinct fi.tenant_id,v.id,p_reason from pc_responsibilities r
  join fms_instances fi on fi.tenant_id=r.tenant_id and fi.flow_family_id=r.flow_family_id and fi.status::text not in ('cancelled','completed')
  join fms_instance_stages v on v.fms_instance_id=fi.id and v.status::text in ('pending','in_progress','in_review','overdue','blocked')
  where r.coordinator_id=p_coordinator and r.revoked_at is null and r.scope_kind='workflow'
  on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;
  return v_count;
end $$;

create function pc_process_sync_queue(p_limit integer default 500)
returns integer language plpgsql security definer set search_path=public as $$
declare q record; v_done integer:=0; v_prior text:=current_setting('jewelos.pc_quiet',true);
begin
  -- Bulk reconciliation is quiet: a mapping change is announced once by the change itself.
  perform set_config('jewelos.pc_quiet','on',true);
  for q in
    delete from pc_sync_queue where ctid in (select ctid from pc_sync_queue order by enqueued_at for update skip locked limit greatest(1,least(p_limit,5000)))
    returning task_instance_id,fms_instance_stage_id
  loop
    perform pc_sync_work(q.task_instance_id,q.fms_instance_stage_id);
    v_done:=v_done+1;
  end loop;
  perform set_config('jewelos.pc_quiet',coalesce(v_prior,''),true);
  return v_done;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Triggers: every creation, assignment and reassignment path
-- ---------------------------------------------------------------------------------------------
create function pc_task_assignee_changed() returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform pc_sync_work(case when tg_op='DELETE' then old.task_instance_id else new.task_instance_id end,null);
  if tg_op='UPDATE' and old.task_instance_id<>new.task_instance_id then perform pc_sync_work(old.task_instance_id,null); end if;
  return null;
end $$;
create trigger task_assignees_pc_supervision after insert or delete or update of is_active,user_profile_id,role_at_task,task_instance_id
  on task_assignees for each row execute function pc_task_assignee_changed();

-- Deletion ends supervision; reopening re-resolves. Completion freezes (no change).
create function pc_task_state_changed() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.deleted_at is not null or pc_is_open_task(new.status::text,new.deleted_at) then perform pc_sync_work(new.id,null); end if;
  return null;
end $$;
create trigger task_instances_pc_supervision after update of status,deleted_at on task_instances for each row
  when (old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at)
  execute function pc_task_state_changed();

create function pc_stage_changed() returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform pc_sync_work(null,new.id);
  return null;
end $$;
create trigger fms_instance_stages_pc_supervision_insert after insert on fms_instance_stages for each row execute function pc_stage_changed();
create trigger fms_instance_stages_pc_supervision_update after update of assigned_to,status,outcome on fms_instance_stages for each row
  when (old.assigned_to is distinct from new.assigned_to or old.status is distinct from new.status or old.outcome is distinct from new.outcome)
  execute function pc_stage_changed();

-- A department, branch, designation or employment change re-resolves that person's work and,
-- for a coordinator, the work they supervise. Queued: one profile edit never blocks on it.
create function pc_profile_changed() returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform pc_enqueue_scope(new.tenant_id,'{}',array[new.id],'profile_changed');
  if exists(select 1 from pc_responsibilities r where r.coordinator_id=new.id and r.revoked_at is null) then
    perform pc_enqueue_coordinator(new.tenant_id,new.id,'coordinator_changed');
  end if;
  return null;
end $$;
create trigger user_profiles_pc_supervision after update of department_id,branch_id,working_status,account_status,is_login_enabled,designation_id
  on user_profiles for each row
  when (old.department_id is distinct from new.department_id or old.branch_id is distinct from new.branch_id
    or old.working_status is distinct from new.working_status or old.account_status is distinct from new.account_status
    or old.is_login_enabled is distinct from new.is_login_enabled or old.designation_id is distinct from new.designation_id)
  execute function pc_profile_changed();

revoke all on function pc_is_process_coordinator(uuid),pc_coordinator_available(uuid,timestamptz),pc_is_open_task(text,timestamptz),
  pc_resolve_supervisors(uuid,uuid,uuid,timestamptz),pc_notify(uuid,uuid[],text,text,text,uuid,text,uuid),pc_sync_work(uuid,uuid),
  pc_enqueue_task(uuid,uuid,text),pc_enqueue_scope(uuid,uuid[],uuid[],text),pc_enqueue_coordinator(uuid,uuid,text),
  pc_process_sync_queue(integer),pc_task_assignee_changed(),pc_task_state_changed(),pc_stage_changed(),pc_profile_changed()
  from public,anon,authenticated,service_role;

-- Drill-down joins look work up by its id whatever the row's state.
create index work_supervisions_work on work_supervisions((coalesce(task_instance_id,fms_instance_stage_id)),doer_id);
create index supervision_activities_work on supervision_activities((coalesce(task_instance_id,fms_instance_stage_id)),doer_id,created_at desc);
alter table supervision_activities add column dedupe_key text;
create unique index supervision_activities_dedupe on supervision_activities(dedupe_key) where dedupe_key is not null;

-- ---------------------------------------------------------------------------------------------
-- 6. Read access: a supervising PC reads the work (never writes it)
-- ---------------------------------------------------------------------------------------------
create function is_task_supervisor(p_task_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from work_supervisions w where w.task_instance_id=p_task_id and w.ended_at is null
    and w.coordinator_id=(current_profile()).id)
$$;
revoke all on function is_task_supervisor(uuid) from public,anon,authenticated,service_role;
grant execute on function is_task_supervisor(uuid) to authenticated;

-- Patch the live predicates in place (both were last redefined by 0386); fail loudly if the
-- expected text moved, instead of silently widening or skipping access.
do $patch$
declare v text; v_old text; v_new text;
begin
  v:=pg_get_functiondef('public.can_read_task(uuid)'::regprocedure);
  v_old:='or is_task_watcher(ti.id)';
  if length(v)-length(replace(v,v_old,''))<>length(v_old) then raise exception 'can_read_task changed; 0497 patch point missing'; end if;
  execute replace(v,v_old,v_old||' or is_task_supervisor(ti.id)');

  v:=pg_get_functiondef('public.can_read_fms_instance(uuid)'::regprocedure);
  v_old:='and (i.started_by=actor.id or exists(select 1 from fms_instance_stages s where s.fms_instance_id=i.id and actor.id=any(s.assigned_to))';
  v_new:=v_old||E'\n        or exists(select 1 from fms_instance_stages ss join work_supervisions ws on ws.fms_instance_stage_id=ss.id and ws.ended_at is null and ws.coordinator_id=actor.id where ss.fms_instance_id=i.id)';
  if length(v)-length(replace(v,v_old,''))<>length(v_old) then raise exception 'can_read_fms_instance changed; 0497 patch point missing'; end if;
  execute replace(v,v_old,v_new);
end $patch$;

-- ---------------------------------------------------------------------------------------------
-- 7. Open supervised work (internal row source for management lists, reminders, digests)
-- ---------------------------------------------------------------------------------------------
create function pc_active_open_rows(p_tenant uuid)
returns table(supervision_id uuid,task_id uuid,stage_id uuid,instance_id uuid,doer_id uuid,coordinator_id uuid,origin text,
  on_behalf_of_id uuid,gap_reason text,due timestamptz,title text,status text,department_id uuid,branch_id uuid,assigned_at timestamptz,reference_number text)
language sql stable as $$
  select w.id,w.task_instance_id,null::uuid,null::uuid,w.doer_id,w.coordinator_id,w.origin,w.on_behalf_of_id,w.gap_reason,
    coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime),t.title,t.status::text,w.department_id,w.branch_id,w.assigned_at,null::text
  from public.work_supervisions w join public.task_instances t on t.id=w.task_instance_id
  where w.tenant_id=p_tenant and w.ended_at is null and t.deleted_at is null and t.status::text not in ('completed','rejected')
  union all
  select w.id,null::uuid,w.fms_instance_stage_id,fi.id,w.doer_id,w.coordinator_id,w.origin,w.on_behalf_of_id,w.gap_reason,
    v.planned_datetime,concat(ff.name,' · ',st.name),v.status::text,w.department_id,w.branch_id,w.assigned_at,fi.reference_number
  from public.work_supervisions w join public.fms_instance_stages v on v.id=w.fms_instance_stage_id
  join public.fms_instances fi on fi.id=v.fms_instance_id join public.fms_stages st on st.id=v.fms_stage_id join public.fms_flows ff on ff.id=fi.fms_flow_id
  where w.tenant_id=p_tenant and w.ended_at is null and fi.status::text not in ('cancelled','completed')
    and v.status::text in ('pending','in_progress','in_review','overdue','blocked') and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
$$;
revoke all on function pc_active_open_rows(uuid) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- 8. Minute job: availability flips, coverage windows, queue, reminders, gap digest
-- ---------------------------------------------------------------------------------------------
create function pc_send_auto_reminders(p_now timestamptz)
returns integer language plpgsql security definer set search_path=public as $$
declare s supervision_settings; w record; v_key text; v_activity uuid; v_event uuid; v_sent integer:=0;
begin
  for s in select * from supervision_settings where auto_reminders_enabled loop
    for w in
      -- One reminder per work item and doer, however many PCs supervise it.
      select distinct on (coalesce(r.task_id,r.stage_id),r.doer_id) r.task_id,r.stage_id,r.instance_id,r.doer_id,r.due,r.title
      from pc_active_open_rows(s.tenant_id) r
      where r.coordinator_id is not null and r.due is not null
        and ((s.remind_when_overdue and r.due<p_now)
          or (s.remind_before_minutes is not null and r.due>=p_now and r.due<=p_now+make_interval(mins=>s.remind_before_minutes)))
      order by coalesce(r.task_id,r.stage_id),r.doer_id
      limit 500
    loop
      v_key:='pc:auto:'||coalesce(w.task_id,w.stage_id)||':'||w.doer_id||':'||case when w.due<p_now
        then 'overdue:'||floor(extract(epoch from p_now-w.due)/(s.repeat_every_hours*3600))::bigint
        else 'before:'||floor(extract(epoch from w.due))::bigint end;
      v_activity:=null;
      insert into supervision_activities(tenant_id,task_instance_id,fms_instance_stage_id,doer_id,actor_id,action,dedupe_key,created_at)
      values(s.tenant_id,w.task_id,w.stage_id,w.doer_id,null,'auto_reminder',v_key,p_now)
      on conflict (dedupe_key) where dedupe_key is not null do nothing returning id into v_activity;
      if v_activity is null then continue; end if;
      v_event:=pc_notify(s.tenant_id,array[w.doer_id],case when w.due<p_now then 'Overdue: ' else 'Due soon: ' end||coalesce(w.title,'work'),
        'Your Process Coordinator is following this up. Due '||to_char(w.due at time zone 'Asia/Kolkata','DD Mon YYYY HH12:MI AM')||' IST.',
        case when w.task_id is not null then '/tasks?task_id='||w.task_id else '/tasks/fms?instance='||w.instance_id||'&stage='||w.stage_id end,
        coalesce(w.task_id,w.stage_id),v_key);
      update supervision_activities set notification_event_id=v_event where id=v_activity;
      v_sent:=v_sent+1;
    end loop;
  end loop;
  return v_sent;
end $$;

-- People who manage supervision in a tenant (bounded; used for gap alerts and escalations).
create function pc_supervision_managers(p_tenant uuid)
returns uuid[] language sql stable security definer set search_path=public as $$
  select coalesce(array(select u.id from user_profiles u where u.tenant_id=p_tenant and u.account_status='active' and u.is_login_enabled
    and u.working_status not in ('inactive','resigned') and permission_effective_for(u.id,'supervision.manage')
    order by u.user_role,u.employee_name limit 25),'{}')
$$;

create function pc_send_uncovered_digest(p_now timestamptz)
returns void language plpgsql security definer set search_path=public as $$
declare t record; v_key text;
begin
  -- Once per tenant per day, after 09:30 IST: one alert, never one per task.
  if (p_now at time zone 'Asia/Kolkata')::time<time '09:30' then return; end if;
  for t in
    select w.tenant_id,count(distinct coalesce(w.task_instance_id,w.fms_instance_stage_id)) n from work_supervisions w
    where w.ended_at is null and w.coordinator_id is null group by w.tenant_id
  loop
    v_key:='pc:uncovered:'||t.tenant_id||':'||(p_now at time zone 'Asia/Kolkata')::date;
    if exists(select 1 from notification_events e where e.tenant_id=t.tenant_id and e.idempotency_key=v_key) then continue; end if;
    perform pc_notify(t.tenant_id,pc_supervision_managers(t.tenant_id),'Work without a Process Coordinator',
      t.n||' open work item(s) have no available Process Coordinator. Open Users › Process Coordinators › Coverage required.',
      '/users?tab=process-coordinators',t.tenant_id,v_key);
  end loop;
end $$;

create function pc_minute_job()
returns void language plpgsql security definer set search_path=public as $$
declare c record; v_now timestamptz:=clock_timestamp(); v_available boolean; v_prev pc_coordinator_state;
begin
  for c in
    select distinct x.tenant_id,x.uid from (
      select r.tenant_id,r.coordinator_id uid from pc_responsibilities r where r.revoked_at is null
      union all select k.tenant_id,k.absent_coordinator_id from pc_coverages k where k.ends_at>v_now-interval '1 day'
      union all select k.tenant_id,k.covering_coordinator_id from pc_coverages k where k.ends_at>v_now-interval '1 day') x
  loop
    v_available:=pc_coordinator_available(c.uid,v_now);
    v_prev:=null;
    select * into v_prev from pc_coordinator_state where coordinator_id=c.uid;
    if (v_prev.coordinator_id is null and not v_available) or v_prev.available<>v_available
       or exists(select 1 from pc_coverages k where (k.absent_coordinator_id=c.uid or k.covering_coordinator_id=c.uid)
         and (k.starts_at>v_prev.checked_at and k.starts_at<=v_now or k.ends_at>v_prev.checked_at and k.ends_at<=v_now)) then
      perform pc_enqueue_coordinator(c.tenant_id,c.uid,'availability_changed');
    end if;
    insert into pc_coordinator_state(coordinator_id,tenant_id,available,checked_at) values(c.uid,c.tenant_id,v_available,v_now)
    on conflict (coordinator_id) do update set available=excluded.available,checked_at=excluded.checked_at;
  end loop;
  perform pc_process_sync_queue(1000);
  perform pc_send_auto_reminders(v_now);
  perform pc_send_uncovered_digest(v_now);
end $$;
revoke all on function pc_send_auto_reminders(timestamptz),pc_supervision_managers(uuid),pc_send_uncovered_digest(timestamptz),pc_minute_job()
  from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------------------------
-- 9. Management contracts (Users › Process Coordinators)
-- ---------------------------------------------------------------------------------------------
create function pc_assert_viewer(p_manage boolean)
returns user_profiles language plpgsql stable security definer set search_path=public as $$
declare a user_profiles;
begin
  a:=assert_reporting_actor();
  perform assert_module_access('users');
  if not has_permission('supervision.manage') and (p_manage or not has_permission('supervision.view_all')) then
    raise exception 'Process Coordinator management is not authorized' using errcode='42501';
  end if;
  return a;
end $$;

create function pc_assert_coordinator(a user_profiles,p_user uuid)
returns user_profiles language plpgsql stable security definer set search_path=public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id=p_user and tenant_id=a.tenant_id;
  if u.id is null or not org_branch_visible(a.tenant_id,a.id,u.branch_id) then
    raise exception 'Coordinator is not available' using errcode='42501'; end if;
  if not pc_is_process_coordinator(u.id) then
    raise exception 'Only employees with the Process Coordinator designation can supervise work' using errcode='22023'; end if;
  if u.account_status<>'active' or not u.is_login_enabled or u.working_status in ('inactive','resigned') then
    raise exception 'This Process Coordinator is not active' using errcode='22023'; end if;
  return u;
end $$;

create function pc_get_management_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; v_manage boolean; v_now timestamptz:=now(); v_today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
  a:=pc_assert_viewer(false);
  v_manage:=has_permission('supervision.manage');
  return (with open_rows as materialized (select * from pc_active_open_rows(a.tenant_id))
  select jsonb_build_object(
    'canManage',v_manage,
    'generatedAt',v_now,
    'coordinators',coalesce((select jsonb_agg(c order by c->>'name') from (
      select jsonb_build_object('id',u.id,'name',u.employee_name,'branch_id',u.branch_id,'branch_name',b.name,'department_name',d.name,
        'designated',pc_is_process_coordinator(u.id),
        'active',u.account_status='active' and u.is_login_enabled and u.working_status not in ('inactive','resigned'),
        'available_now',pc_coordinator_available(u.id,v_now),
        'open_work',(select count(distinct coalesce(r.task_id,r.stage_id)) from open_rows r where r.coordinator_id=u.id),
        'overdue_work',(select count(distinct coalesce(r.task_id,r.stage_id)) from open_rows r where r.coordinator_id=u.id and r.due<v_now),
        'covering_work',(select count(distinct coalesce(r.task_id,r.stage_id)) from open_rows r where r.coordinator_id=u.id and r.origin in ('coverage','backup')),
        'employees',(select count(distinct e.id) from user_profiles e where e.tenant_id=a.tenant_id and e.account_status='active'
           and e.working_status not in ('inactive','resigned') and e.id<>u.id and exists(select 1 from pc_responsibilities x
           where x.coordinator_id=u.id and x.revoked_at is null and x.responsibility<>'backup' and x.starts_on<=v_today and (x.ends_on is null or x.ends_on>=v_today)
             and (x.branch_id is null or x.branch_id=e.branch_id)
             and (x.scope_kind='department' and x.department_id=e.department_id or x.scope_kind='employee' and x.employee_id=e.id)))) c
      from user_profiles u left join branches b on b.id=u.branch_id left join departments d on d.id=u.department_id
      where u.tenant_id=a.tenant_id and org_branch_visible(a.tenant_id,a.id,u.branch_id)
        and ((pc_is_process_coordinator(u.id) and u.account_status='active' and u.working_status not in ('inactive','resigned'))
          or exists(select 1 from pc_responsibilities x where x.coordinator_id=u.id and x.revoked_at is null))) s(c)),'[]'::jsonb),
    'departments',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'branch_id',d.branch_id,'branch_name',b.name,
        'employees',(select count(*) from user_profiles e where e.department_id=d.id and e.account_status='active' and e.working_status not in ('inactive','resigned')))
      order by d.name,b.name) from departments d left join branches b on b.id=d.branch_id
      where d.tenant_id=a.tenant_id and coalesce(d.is_active,true) and (d.branch_id is null or org_branch_visible(a.tenant_id,a.id,d.branch_id))),'[]'::jsonb),
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from branches b
      where b.tenant_id=a.tenant_id and b.is_active and org_branch_visible(a.tenant_id,a.id,b.id)),'[]'::jsonb),
    'flows',coalesce((select jsonb_agg(jsonb_build_object('id',x.family_id,'name',x.name) order by x.name) from (
      select distinct on (f.family_id) f.family_id,f.name from fms_flows f where f.tenant_id=a.tenant_id and f.status in ('published','archived')
      order by f.family_id,(f.status='published') desc,f.version desc) x),'[]'::jsonb),
    'employees',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.employee_name,'department_id',e.department_id,'branch_id',e.branch_id) order by e.employee_name)
      from user_profiles e where e.tenant_id=a.tenant_id and e.account_status='active' and e.working_status not in ('inactive','resigned')
        and org_branch_visible(a.tenant_id,a.id,e.branch_id)),'[]'::jsonb),
    'responsibilities',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'coordinator_id',r.coordinator_id,'scope_kind',r.scope_kind,
        'department_id',r.department_id,'flow_family_id',r.flow_family_id,'employee_id',r.employee_id,'employee_name',e.employee_name,
        'branch_id',r.branch_id,'responsibility',r.responsibility,'backup_rank',r.backup_rank,'starts_on',r.starts_on,'ends_on',r.ends_on,
        'note',r.note,'created_at',r.created_at,'created_by_name',cb.employee_name,
        'state',case when r.starts_on>v_today then 'upcoming' when r.ends_on<v_today then 'expired' else 'active' end)
      order by r.created_at) from pc_responsibilities r left join user_profiles e on e.id=r.employee_id left join user_profiles cb on cb.id=r.created_by
      where r.tenant_id=a.tenant_id and r.revoked_at is null),'[]'::jsonb),
    'coverages',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'absent_coordinator_id',k.absent_coordinator_id,'absent_name',ab.employee_name,
        'covering_coordinator_id',k.covering_coordinator_id,'covering_name',cv.employee_name,'department_id',k.department_id,'department_name',d.name,
        'starts_at',k.starts_at,'ends_at',k.ends_at,'reason',k.reason,
        'state',case when k.revoked_at is not null then 'ended' when k.starts_at>v_now then 'upcoming' when k.ends_at<=v_now then 'ended' else 'active' end)
      order by k.starts_at desc) from (select * from pc_coverages k0 where k0.tenant_id=a.tenant_id order by k0.starts_at desc limit 60) k
      join user_profiles ab on ab.id=k.absent_coordinator_id join user_profiles cv on cv.id=k.covering_coordinator_id
      left join departments d on d.id=k.department_id),'[]'::jsonb),
    'uncovered',(select count(distinct coalesce(r.task_id,r.stage_id)) from open_rows r
      where r.coordinator_id is null and (r.branch_id is null or org_branch_visible(a.tenant_id,a.id,r.branch_id))),
    'reconciling',(select count(*) from pc_sync_queue q where q.tenant_id=a.tenant_id),
    'settings',coalesce((select to_jsonb(s)-'tenant_id'-'updated_by' from supervision_settings s where s.tenant_id=a.tenant_id),
      jsonb_build_object('auto_reminders_enabled',false,'remind_before_minutes',null,'remind_when_overdue',true,'repeat_every_hours',24)),
    'history',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'action',l.action,'actor_name',u.employee_name,'created_at',l.created_at,
        'old_value',l.old_value,'new_value',l.new_value) order by l.created_at desc)
      from (select * from audit_logs l0 where l0.tenant_id=a.tenant_id and l0.module='process_coordinators' order by l0.created_at desc limit 80) l
      left join user_profiles u on u.id=l.actor_user_id),'[]'::jsonb)));
end $$;

-- Impact preview before a department change is saved.
create function pc_preview_departments_v1(p_department_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; v_ids uuid[];
begin
  a:=pc_assert_viewer(true);
  if cardinality(coalesce(p_department_ids,'{}'))>300 then raise exception 'Too many departments' using errcode='22023'; end if;
  v_ids:=array(select d.id from departments d where d.id=any(coalesce(p_department_ids,'{}')) and d.tenant_id=a.tenant_id
    and (d.branch_id is null or org_branch_visible(a.tenant_id,a.id,d.branch_id)));
  return jsonb_build_object(
    'employees',(select count(*) from user_profiles e where e.tenant_id=a.tenant_id and e.department_id=any(v_ids)
      and e.account_status='active' and e.working_status not in ('inactive','resigned')),
    'open_tasks',(select count(distinct t.id) from task_instances t join task_assignees x on x.task_instance_id=t.id and x.is_active
      and (x.role_at_task='doer' or x.role_at_task is null) join user_profiles e on e.id=x.user_profile_id
      where t.tenant_id=a.tenant_id and t.deleted_at is null and t.status::text not in ('completed','rejected') and e.department_id=any(v_ids)),
    'open_fms_steps',(select count(*) from fms_instance_stages v join fms_instances fi on fi.id=v.fms_instance_id
      where fi.tenant_id=a.tenant_id and fi.status::text not in ('cancelled','completed') and v.status::text in ('pending','in_progress','in_review','overdue','blocked')
        and exists(select 1 from user_profiles e where e.id=any(v.assigned_to) and e.department_id=any(v_ids))));
end $$;

-- The main path: make one PC's department list (for one branch scope) exactly this list.
-- p_assignments: [{"department_id":..,"responsibility":"primary|shared|backup","backup_rank":1}]
create function pc_save_department_responsibilities_v1(p_coordinator uuid,p_branch_id uuid,p_assignments jsonb,
  p_starts_on date default null,p_ends_on date default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles; c user_profiles; v_today date:=(now() at time zone 'Asia/Kolkata')::date; v_start date; item jsonb;
  v_dept uuid; v_resp text; v_rank smallint; v_seen uuid[]:='{}'; v_old jsonb; v_new jsonb; v_added integer:=0; v_removed integer:=0;
  v_touched uuid[]:='{}'; v_gone uuid[]; v_queued integer; r pc_responsibilities;
begin
  a:=pc_assert_viewer(true);
  c:=pc_assert_coordinator(a,p_coordinator);
  if p_branch_id is not null and not exists(select 1 from branches b where b.id=p_branch_id and b.tenant_id=a.tenant_id
      and org_branch_visible(a.tenant_id,a.id,b.id) and org_branch_visible(a.tenant_id,c.id,b.id)) then
    raise exception 'Branch is outside this scope' using errcode='42501'; end if;
  if jsonb_typeof(coalesce(p_assignments,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_assignments,'[]'::jsonb))>300 then
    raise exception 'Department list is invalid' using errcode='22023'; end if;
  v_start:=coalesce(p_starts_on,v_today);
  if p_ends_on is not null and p_ends_on<v_start then raise exception 'End date must be on or after the start date' using errcode='22023'; end if;
  if p_note is not null and length(p_note)>500 then raise exception 'Note is too long' using errcode='22023'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('department_id',x.department_id,'responsibility',x.responsibility,'backup_rank',x.backup_rank,
      'starts_on',x.starts_on,'ends_on',x.ends_on) order by x.department_id),'[]'::jsonb) into v_old from pc_responsibilities x
  where x.coordinator_id=c.id and x.scope_kind='department' and x.revoked_at is null and x.branch_id is not distinct from p_branch_id;

  for item in select * from jsonb_array_elements(coalesce(p_assignments,'[]'::jsonb)) loop
    begin
      v_dept:=(item->>'department_id')::uuid; v_resp:=coalesce(item->>'responsibility','primary');
      v_rank:=nullif(item->>'backup_rank','')::smallint;
    exception when others then raise exception 'Department list is invalid' using errcode='22023'; end;
    if v_dept is null or v_resp not in ('primary','shared','backup') then raise exception 'Responsibility is invalid' using errcode='22023'; end if;
    if v_resp='backup' then v_rank:=coalesce(v_rank,1); if v_rank not between 1 and 9 then raise exception 'Backup order is 1 to 9' using errcode='22023'; end if;
    else v_rank:=null; end if;
    if v_dept=any(v_seen) then raise exception 'A department is listed twice' using errcode='22023'; end if;
    if not exists(select 1 from departments d where d.id=v_dept and d.tenant_id=a.tenant_id and coalesce(d.is_active,true)
        and (d.branch_id is null or (org_branch_visible(a.tenant_id,a.id,d.branch_id) and org_branch_visible(a.tenant_id,c.id,d.branch_id)))) then
      raise exception 'Department is outside this scope' using errcode='42501'; end if;
    v_seen:=v_seen||v_dept;
    r:=null;
    select * into r from pc_responsibilities x where x.coordinator_id=c.id and x.scope_kind='department' and x.department_id=v_dept
      and x.revoked_at is null and x.branch_id is not distinct from p_branch_id;
    if r.id is not null and r.responsibility=v_resp and r.backup_rank is not distinct from v_rank
       and r.ends_on is not distinct from p_ends_on and (p_starts_on is null or r.starts_on=p_starts_on) then
      continue;
    end if;
    if r.id is not null then
      update pc_responsibilities set revoked_at=now(),revoked_by=a.id,revoke_reason='Replaced',updated_at=now() where id=r.id;
    end if;
    insert into pc_responsibilities(tenant_id,coordinator_id,scope_kind,department_id,branch_id,responsibility,backup_rank,starts_on,ends_on,note,created_by)
    values(a.tenant_id,c.id,'department',v_dept,p_branch_id,v_resp,v_rank,
      case when r.id is not null and p_starts_on is null then least(r.starts_on,v_start) else v_start end,
      p_ends_on,nullif(btrim(coalesce(p_note,'')),''),a.id);
    v_added:=v_added+1; v_touched:=v_touched||v_dept;
  end loop;

  with gone as (
    update pc_responsibilities x set revoked_at=now(),revoked_by=a.id,revoke_reason='Removed from department list',updated_at=now()
    where x.coordinator_id=c.id and x.scope_kind='department' and x.revoked_at is null and x.branch_id is not distinct from p_branch_id
      and not x.department_id=any(v_seen) returning x.department_id)
  select count(*),coalesce(array_agg(department_id),'{}') into v_removed,v_gone from gone;
  v_touched:=v_touched||v_gone;
  if v_added=0 and v_removed=0 then return jsonb_build_object('added',0,'removed',0,'queued',0); end if;

  select coalesce(jsonb_agg(jsonb_build_object('department_id',x.department_id,'responsibility',x.responsibility,'backup_rank',x.backup_rank,
      'starts_on',x.starts_on,'ends_on',x.ends_on) order by x.department_id),'[]'::jsonb) into v_new from pc_responsibilities x
  where x.coordinator_id=c.id and x.scope_kind='department' and x.revoked_at is null and x.branch_id is not distinct from p_branch_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'pc_department_responsibilities_saved','process_coordinators',c.id,
    jsonb_build_object('coordinator',c.employee_name,'branch_id',p_branch_id,'departments',v_old),
    jsonb_build_object('coordinator',c.employee_name,'branch_id',p_branch_id,'departments',v_new));
  v_queued:=pc_enqueue_scope(a.tenant_id,v_touched,'{}','responsibility_changed');
  perform pc_process_sync_queue(200);
  perform pc_notify(a.tenant_id,array[c.id],'Your Process Coordinator responsibilities changed',
    'Open Dashboard › Supervision to see the work you now supervise.','/dashboard?view=supervision',c.id,
    'pc:responsibility:'||c.id||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
  perform emit_tenant_realtime_event(a.tenant_id,'organization');
  perform emit_tenant_realtime_event(a.tenant_id,'tasks');
  return jsonb_build_object('added',v_added,'removed',v_removed,'queued',v_queued);
end $$;

-- Advanced rules: an FMS workflow (added on top) or one employee (replaces the department rule).
create function pc_add_responsibility_v1(p_payload jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles; c user_profiles; p jsonb:=coalesce(p_payload,'{}'::jsonb); v_kind text; v_dept uuid; v_flow uuid; v_emp uuid;
  v_branch uuid; v_resp text; v_rank smallint; v_start date; v_end date; v_id uuid; e user_profiles;
begin
  a:=pc_assert_viewer(true);
  if jsonb_typeof(p)<>'object' or p-array['scope_kind','coordinator_id','department_id','flow_family_id','employee_id','branch_id',
      'responsibility','backup_rank','starts_on','ends_on','note']<>'{}'::jsonb then
    raise exception 'Responsibility is invalid' using errcode='22023'; end if;
  begin
    v_kind:=p->>'scope_kind'; v_dept:=nullif(p->>'department_id','')::uuid; v_flow:=nullif(p->>'flow_family_id','')::uuid;
    v_emp:=nullif(p->>'employee_id','')::uuid; v_branch:=nullif(p->>'branch_id','')::uuid; v_resp:=coalesce(nullif(p->>'responsibility',''),'primary');
    v_rank:=nullif(p->>'backup_rank','')::smallint; v_start:=coalesce(nullif(p->>'starts_on','')::date,(now() at time zone 'Asia/Kolkata')::date);
    v_end:=nullif(p->>'ends_on','')::date;
  exception when others then raise exception 'Responsibility is invalid' using errcode='22023'; end;
  c:=pc_assert_coordinator(a,nullif(p->>'coordinator_id','')::uuid);
  if v_kind is null or v_kind not in ('department','workflow','employee') or v_resp not in ('primary','shared','backup') then
    raise exception 'Responsibility is invalid' using errcode='22023'; end if;
  if v_end is not null and v_end<v_start then raise exception 'End date must be on or after the start date' using errcode='22023'; end if;
  if v_resp='backup' then v_rank:=coalesce(v_rank,1); else v_rank:=null; end if;
  if v_branch is not null and not (org_branch_visible(a.tenant_id,a.id,v_branch) and org_branch_visible(a.tenant_id,c.id,v_branch)
      and exists(select 1 from branches b where b.id=v_branch and b.tenant_id=a.tenant_id)) then
    raise exception 'Branch is outside this scope' using errcode='42501'; end if;
  if v_kind='department' and not exists(select 1 from departments d where d.id=v_dept and d.tenant_id=a.tenant_id
      and (d.branch_id is null or org_branch_visible(a.tenant_id,a.id,d.branch_id))) then
    raise exception 'Department is outside this scope' using errcode='42501'; end if;
  if v_kind='workflow' and not exists(select 1 from fms_flows f where f.family_id=v_flow and f.tenant_id=a.tenant_id) then
    raise exception 'Workflow is not available' using errcode='42501'; end if;
  if v_kind='employee' then
    select * into e from user_profiles u where u.id=v_emp and u.tenant_id=a.tenant_id;
    if e.id is null or not org_branch_visible(a.tenant_id,a.id,e.branch_id) or not org_branch_visible(a.tenant_id,c.id,e.branch_id) then
      raise exception 'Employee is outside this scope' using errcode='42501'; end if;
    if e.id=c.id then raise exception 'A Process Coordinator cannot supervise their own work' using errcode='22023'; end if;
  end if;
  insert into pc_responsibilities(tenant_id,coordinator_id,scope_kind,department_id,flow_family_id,employee_id,branch_id,responsibility,backup_rank,starts_on,ends_on,note,created_by)
  values(a.tenant_id,c.id,v_kind,case when v_kind='department' then v_dept end,case when v_kind='workflow' then v_flow end,
    case when v_kind='employee' then v_emp end,v_branch,v_resp,v_rank,v_start,v_end,nullif(btrim(coalesce(p->>'note','')),''),a.id)
  returning id into v_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'pc_responsibility_added','process_coordinators',v_id,
    (select to_jsonb(x)-'tenant_id' from pc_responsibilities x where x.id=v_id)||jsonb_build_object('coordinator',c.employee_name));
  perform pc_enqueue_coordinator(a.tenant_id,c.id,'responsibility_changed');
  if v_kind='employee' then perform pc_enqueue_scope(a.tenant_id,'{}',array[v_emp],'responsibility_changed'); end if;
  perform pc_process_sync_queue(200);
  perform emit_tenant_realtime_event(a.tenant_id,'organization');
  return v_id;
exception when unique_violation then
  raise exception 'This Process Coordinator already has that responsibility' using errcode='23505';
end $$;

create function pc_revoke_responsibility_v1(p_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles; r pc_responsibilities;
begin
  a:=pc_assert_viewer(true);
  select * into r from pc_responsibilities where id=p_id and tenant_id=a.tenant_id and revoked_at is null for update;
  if r.id is null then raise exception 'Responsibility is not available' using errcode='42501'; end if;
  if not exists(select 1 from user_profiles u where u.id=r.coordinator_id and org_branch_visible(a.tenant_id,a.id,u.branch_id)) then
    raise exception 'Responsibility is not available' using errcode='42501'; end if;
  if p_reason is null or btrim(p_reason)='' or length(p_reason)>500 then raise exception 'Enter a reason (up to 500 characters)' using errcode='22023'; end if;
  -- Enqueue while the rule still exists so its departments, employees and workflow are known.
  perform pc_enqueue_coordinator(a.tenant_id,r.coordinator_id,'responsibility_changed');
  if r.employee_id is not null then perform pc_enqueue_scope(a.tenant_id,'{}',array[r.employee_id],'responsibility_changed'); end if;
  update pc_responsibilities set revoked_at=now(),revoked_by=a.id,revoke_reason=btrim(p_reason),updated_at=now() where id=r.id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value)
  values(a.tenant_id,a.id,'pc_responsibility_revoked','process_coordinators',r.id,to_jsonb(r)-'tenant_id',jsonb_build_object('reason',btrim(p_reason)));
  perform pc_process_sync_queue(200);
  perform emit_tenant_realtime_event(a.tenant_id,'organization');
end $$;

-- Temporary takeover. Department null = all of the absent PC's work.
create function pc_save_coverage_v1(p_absent uuid,p_covering uuid,p_department_id uuid,p_starts_at timestamptz,p_ends_at timestamptz,p_reason text)
returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles; ab user_profiles; cv user_profiles; v_id uuid;
begin
  a:=pc_assert_viewer(true);
  select * into ab from user_profiles where id=p_absent and tenant_id=a.tenant_id;
  if ab.id is null or not org_branch_visible(a.tenant_id,a.id,ab.branch_id) or not pc_is_process_coordinator(ab.id) then
    raise exception 'Choose the Process Coordinator who will be away' using errcode='22023'; end if;
  cv:=pc_assert_coordinator(a,p_covering);
  if ab.id=cv.id then raise exception 'Choose a different Process Coordinator to cover' using errcode='22023'; end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at<=p_starts_at or p_ends_at-p_starts_at>interval '92 days' or p_ends_at<=now() then
    raise exception 'Choose a coverage period that ends in the future and lasts at most 92 days' using errcode='22023'; end if;
  if p_department_id is not null and not exists(select 1 from departments d where d.id=p_department_id and d.tenant_id=a.tenant_id) then
    raise exception 'Department is not available' using errcode='42501'; end if;
  if p_reason is not null and length(p_reason)>500 then raise exception 'Reason is too long' using errcode='22023'; end if;
  -- No circular takeover: B cannot cover A while A covers B.
  if exists(select 1 from pc_coverages k where k.tenant_id=a.tenant_id and k.revoked_at is null and k.absent_coordinator_id=cv.id
      and k.covering_coordinator_id=ab.id and k.starts_at<p_ends_at and k.ends_at>p_starts_at) then
    raise exception 'These two Process Coordinators would cover each other at the same time' using errcode='22023'; end if;
  if exists(select 1 from pc_coverages k where k.tenant_id=a.tenant_id and k.revoked_at is null and k.absent_coordinator_id=ab.id
      and k.department_id is not distinct from p_department_id and k.starts_at<p_ends_at and k.ends_at>p_starts_at) then
    raise exception 'A coverage for this Process Coordinator already overlaps that period' using errcode='23505'; end if;
  insert into pc_coverages(tenant_id,absent_coordinator_id,covering_coordinator_id,department_id,starts_at,ends_at,reason,created_by)
  values(a.tenant_id,ab.id,cv.id,p_department_id,p_starts_at,p_ends_at,nullif(btrim(coalesce(p_reason,'')),''),a.id) returning id into v_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'pc_coverage_created','process_coordinators',v_id,
    (select to_jsonb(k)-'tenant_id' from pc_coverages k where k.id=v_id)||jsonb_build_object('absent',ab.employee_name,'covering',cv.employee_name));
  if p_starts_at<=now() then
    perform pc_enqueue_coordinator(a.tenant_id,ab.id,'coverage_started');
    perform pc_process_sync_queue(200);
  end if;
  perform pc_notify(a.tenant_id,array[cv.id],'You are covering for '||ab.employee_name,
    'From '||to_char(p_starts_at at time zone 'Asia/Kolkata','DD Mon HH12:MI AM')||' to '||to_char(p_ends_at at time zone 'Asia/Kolkata','DD Mon HH12:MI AM')
      ||' IST. Their work appears in Dashboard › Supervision with the Coverage filter.','/dashboard?view=supervision',v_id,'pc:coverage:'||v_id,a.id);
  perform emit_tenant_realtime_event(a.tenant_id,'organization');
  return v_id;
end $$;

create function pc_end_coverage_v1(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles; k pc_coverages;
begin
  a:=pc_assert_viewer(true);
  select * into k from pc_coverages where id=p_id and tenant_id=a.tenant_id and revoked_at is null for update;
  if k.id is null then raise exception 'Coverage is not available' using errcode='42501'; end if;
  update pc_coverages set revoked_at=now(),revoked_by=a.id where id=k.id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value)
  values(a.tenant_id,a.id,'pc_coverage_ended','process_coordinators',k.id,to_jsonb(k)-'tenant_id');
  perform pc_enqueue_coordinator(a.tenant_id,k.absent_coordinator_id,'coverage_ended');
  perform pc_enqueue_coordinator(a.tenant_id,k.covering_coordinator_id,'coverage_ended');
  perform pc_process_sync_queue(200);
  perform emit_tenant_realtime_event(a.tenant_id,'organization');
end $$;

create function pc_list_uncovered_v1(p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles;
begin
  a:=pc_assert_viewer(false);
  if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid pagination' using errcode='22023'; end if;
  return (with r as materialized (
      select * from pc_active_open_rows(a.tenant_id) x where x.coordinator_id is null
        and (x.branch_id is null or org_branch_visible(a.tenant_id,a.id,x.branch_id)))
    select jsonb_build_object('total',(select count(*) from r),'rows',coalesce((select jsonb_agg(jsonb_build_object(
        'supervision_id',p.supervision_id,'task_id',p.task_id,'stage_id',p.stage_id,'instance_id',p.instance_id,'title',p.title,
        'reference_number',p.reference_number,'doer_id',p.doer_id,'doer_name',u.employee_name,'department_name',d.name,'branch_name',b.name,
        'due',p.due,'status',p.status,'gap_reason',p.gap_reason,'since',p.assigned_at) order by p.due nulls last,p.supervision_id)
      from (select * from r order by due nulls last,supervision_id offset p_offset limit p_limit) p
      left join user_profiles u on u.id=p.doer_id left join departments d on d.id=p.department_id left join branches b on b.id=p.branch_id),'[]'::jsonb)));
end $$;

-- A manager answers a coverage gap by naming a PC for that work.
create function pc_assign_manual_v1(p_supervision_id uuid,p_coordinator uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare a user_profiles; c user_profiles; w work_supervisions; v_id uuid; d user_profiles;
begin
  a:=pc_assert_viewer(true);
  select * into w from work_supervisions where id=p_supervision_id and tenant_id=a.tenant_id and ended_at is null and coordinator_id is null for update;
  if w.id is null then raise exception 'This work no longer needs coverage' using errcode='22023'; end if;
  c:=pc_assert_coordinator(a,p_coordinator);
  select * into d from user_profiles where id=w.doer_id;
  if c.id=w.doer_id then raise exception 'A Process Coordinator cannot supervise their own work' using errcode='22023'; end if;
  if not org_branch_visible(a.tenant_id,a.id,d.branch_id) or not org_branch_visible(a.tenant_id,c.id,d.branch_id) then
    raise exception 'That Process Coordinator cannot see this employee''s location' using errcode='42501'; end if;
  insert into work_supervisions(tenant_id,task_instance_id,fms_instance_stage_id,doer_id,coordinator_id,origin,department_id,branch_id,assigned_by)
  values(w.tenant_id,w.task_instance_id,w.fms_instance_stage_id,w.doer_id,c.id,'manual',d.department_id,d.branch_id,a.id) returning id into v_id;
  update work_supervisions set ended_at=now(),end_reason='covered' where id=w.id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'pc_manual_supervision','process_coordinators',v_id,jsonb_build_object('coordinator',c.employee_name,
    'doer',d.employee_name,'task_instance_id',w.task_instance_id,'fms_instance_stage_id',w.fms_instance_stage_id));
  perform pc_notify(a.tenant_id,array[c.id],'Supervising work without a coordinator','A manager asked you to follow up this work.',
    case when w.task_instance_id is not null then '/tasks?task_id='||w.task_instance_id else '/dashboard?view=supervision' end,
    coalesce(w.task_instance_id,w.fms_instance_stage_id),'pc:assigned:'||v_id,a.id);
  perform emit_tenant_realtime_event(a.tenant_id,'tasks');
  return v_id;
end $$;

create function pc_save_settings_v1(p_enabled boolean,p_before_minutes integer,p_when_overdue boolean,p_repeat_hours integer)
returns void language plpgsql security definer set search_path=public as $$
declare a user_profiles; v_old jsonb;
begin
  a:=pc_assert_viewer(true);
  if p_enabled is null or p_when_overdue is null or p_repeat_hours is null or p_repeat_hours not between 1 and 168
     or (p_before_minutes is not null and p_before_minutes not between 15 and 10080) then
    raise exception 'Reminder settings are invalid' using errcode='22023'; end if;
  select to_jsonb(s)-'tenant_id' into v_old from supervision_settings s where s.tenant_id=a.tenant_id;
  insert into supervision_settings(tenant_id,auto_reminders_enabled,remind_before_minutes,remind_when_overdue,repeat_every_hours,updated_by,updated_at)
  values(a.tenant_id,p_enabled,p_before_minutes,p_when_overdue,p_repeat_hours,a.id,now())
  on conflict (tenant_id) do update set auto_reminders_enabled=excluded.auto_reminders_enabled,remind_before_minutes=excluded.remind_before_minutes,
    remind_when_overdue=excluded.remind_when_overdue,repeat_every_hours=excluded.repeat_every_hours,updated_by=a.id,updated_at=now();
  insert into audit_logs(tenant_id,actor_user_id,action,module,old_value,new_value)
  values(a.tenant_id,a.id,'pc_reminder_settings_saved','process_coordinators',v_old,
    jsonb_build_object('auto_reminders_enabled',p_enabled,'remind_before_minutes',p_before_minutes,'remind_when_overdue',p_when_overdue,'repeat_every_hours',p_repeat_hours));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 10. Work-level contracts: composer preview, task/FMS detail, PC follow-up actions
-- ---------------------------------------------------------------------------------------------
-- Who would supervise these doers right now (task composer). Names only.
create function pc_preview_supervisors_v1(p_doer_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles;
begin
  a:=assert_reporting_actor();
  perform assert_module_access('checklist_tasks');
  if cardinality(coalesce(p_doer_ids,'{}'))>100 then raise exception 'Too many people' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('doer_id',d.id,'doer_name',d.employee_name,
      'gap_reason',(select r.gap_reason from pc_resolve_supervisors(a.tenant_id,d.id,null,now()) r where r.coordinator_id is null limit 1),
      'coordinators',coalesce((select jsonb_agg(jsonb_build_object('id',r.coordinator_id,'name',cu.employee_name,'origin',r.origin,
          'on_behalf_of_name',ob.employee_name) order by (r.origin='coverage'),cu.employee_name)
        from pc_resolve_supervisors(a.tenant_id,d.id,null,now()) r join user_profiles cu on cu.id=r.coordinator_id
        left join user_profiles ob on ob.id=r.on_behalf_of_id),'[]'::jsonb)) order by d.employee_name)
    from user_profiles d where d.id=any(coalesce(p_doer_ids,'{}')) and d.tenant_id=a.tenant_id),'[]'::jsonb);
end $$;

-- Resolves the actor's access to one work item. Exactly one of p_task_id / p_stage_id.
create function pc_work_access(p_task_id uuid,p_stage_id uuid)
returns table(tenant_id uuid,title text,creator_id uuid,instance_id uuid) language plpgsql stable security definer set search_path=public as $$
begin
  if num_nonnulls(p_task_id,p_stage_id)<>1 then raise exception 'Choose one work item' using errcode='22023'; end if;
  if p_task_id is not null then
    if not can_read_task(p_task_id) then raise exception 'Work is not available' using errcode='42501'; end if;
    return query select t.tenant_id,t.title,t.created_by,null::uuid from task_instances t where t.id=p_task_id;
  else
    return query select fi.tenant_id,concat(ff.name,' · ',st.name),fi.started_by,fi.id from fms_instance_stages v
      join fms_instances fi on fi.id=v.fms_instance_id join fms_stages st on st.id=v.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id
      where v.id=p_stage_id and fi.tenant_id=current_tenant_id()
        and (can_read_fms_instance(fi.id) or (current_profile()).id=any(v.assigned_to));
    if not found then raise exception 'Work is not available' using errcode='42501'; end if;
  end if;
end $$;

create function get_work_supervision_v1(p_task_id uuid default null,p_stage_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; v_key uuid:=coalesce(p_task_id,p_stage_id); v_mine boolean; v_manage boolean;
begin
  a:=assert_reporting_actor();
  -- Raises unless the caller may read this work.
  perform 1 from pc_work_access(p_task_id,p_stage_id);
  v_mine:=exists(select 1 from work_supervisions s where coalesce(s.task_instance_id,s.fms_instance_stage_id)=v_key and s.ended_at is null and s.coordinator_id=a.id);
  v_manage:=has_permission('supervision.manage');
  return jsonb_build_object(
    'canFollowUp',v_mine or v_manage,
    'isSupervisor',v_mine,
    'supervisions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'doer_id',s.doer_id,'doer_name',du.employee_name,
        'coordinator_id',s.coordinator_id,'coordinator_name',cu.employee_name,'origin',s.origin,'on_behalf_of_name',ob.employee_name,
        'gap_reason',s.gap_reason,'department_name',dp.name,'assigned_at',s.assigned_at,'ended_at',s.ended_at,'end_reason',s.end_reason,
        'active',s.ended_at is null) order by (s.ended_at is null) desc,s.assigned_at desc)
      from work_supervisions s join user_profiles du on du.id=s.doer_id left join user_profiles cu on cu.id=s.coordinator_id
      left join user_profiles ob on ob.id=s.on_behalf_of_id left join departments dp on dp.id=s.department_id
      where coalesce(s.task_instance_id,s.fms_instance_stage_id)=v_key),'[]'::jsonb),
    'activities',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'action',x.action,'actor_name',coalesce(au.employee_name,'Automatic reminder'),
        'doer_name',du.employee_name,'remark',x.remark,'next_follow_up_at',x.next_follow_up_at,'created_at',x.created_at) order by x.created_at desc)
      from (select * from supervision_activities x0 where coalesce(x0.task_instance_id,x0.fms_instance_stage_id)=v_key order by x0.created_at desc limit 100) x
      left join user_profiles au on au.id=x.actor_id join user_profiles du on du.id=x.doer_id),'[]'::jsonb),
    'escalationOpen',coalesce((select x.action='escalate' from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=v_key
      and x.action in ('escalate','resolve_escalation') order by x.created_at desc limit 1),false));
end $$;

-- A supervising PC (or a supervision manager) records a follow-up. It never changes the work.
create function pc_record_activity_v1(p_task_id uuid,p_stage_id uuid,p_doer_id uuid,p_action text,p_remark text default null,p_next_follow_up_at timestamptz default null)
returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles; w record; v_key uuid:=coalesce(p_task_id,p_stage_id); v_manage boolean; v_doers uuid[]; v_doer uuid;
  v_remark text:=nullif(btrim(coalesce(p_remark,'')),''); v_event uuid; v_link text; v_recipients uuid[]; v_count integer:=0;
begin
  a:=assert_reporting_actor();
  select * into w from pc_work_access(p_task_id,p_stage_id);
  if p_action is null or p_action not in ('reminder','remark','progress_request','flag','escalate','resolve_escalation','schedule_follow_up') then
    raise exception 'Follow-up action is invalid' using errcode='22023'; end if;
  if p_action in ('remark','flag','escalate') and v_remark is null then raise exception 'Enter a remark' using errcode='22023'; end if;
  if v_remark is not null and length(v_remark)>1000 then raise exception 'Remark is too long (1000 characters at most)' using errcode='22023'; end if;
  if p_action='schedule_follow_up' and (p_next_follow_up_at is null or p_next_follow_up_at<=now() or p_next_follow_up_at>now()+interval '90 days') then
    raise exception 'Choose a follow-up time in the next 90 days' using errcode='22023'; end if;
  v_manage:=has_permission('supervision.manage');
  -- The doers this actor may follow up: their own supervised doers; a manager, any active doer.
  v_doers:=array(select distinct s.doer_id from work_supervisions s where coalesce(s.task_instance_id,s.fms_instance_stage_id)=v_key
    and s.ended_at is null and (s.coordinator_id=a.id or (v_manage and (s.doer_id<>a.id))) and (p_doer_id is null or s.doer_id=p_doer_id));
  if cardinality(v_doers)=0 then raise exception 'You do not supervise this work' using errcode='42501'; end if;
  if p_action='resolve_escalation' and not coalesce((select x.action='escalate' from supervision_activities x
      where coalesce(x.task_instance_id,x.fms_instance_stage_id)=v_key and x.action in ('escalate','resolve_escalation') order by x.created_at desc limit 1),false) then
    raise exception 'There is no open escalation' using errcode='22023'; end if;
  if p_action in ('reminder','progress_request') and exists(select 1 from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=v_key
      and x.actor_id=a.id and x.action in ('reminder','progress_request') and x.doer_id=any(v_doers) and x.created_at>now()-interval '10 minutes') then
    raise exception 'A reminder was sent in the last 10 minutes' using errcode='22023'; end if;
  v_link:=case when p_task_id is not null then '/tasks?task_id='||p_task_id else '/tasks/fms?instance='||w.instance_id||'&stage='||p_stage_id end;
  foreach v_doer in array v_doers loop
    v_event:=null;
    if p_action in ('reminder','progress_request') then
      v_event:=pc_notify(w.tenant_id,array[v_doer],
        case when p_action='reminder' then 'Reminder from '||a.employee_name||': ' else 'Progress update requested: ' end||coalesce(w.title,'work'),
        coalesce(v_remark,case when p_action='reminder' then 'Please complete this work.' else 'Please add a progress update on this work.' end),
        v_link,v_key,'pc:'||p_action||':'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
    elsif p_action='escalate' then
      v_recipients:=array_remove(array[w.creator_id,(select d.head_id from user_profiles u join departments d on d.id=u.department_id where u.id=v_doer)]
        ||pc_supervision_managers(w.tenant_id),a.id);
      v_event:=pc_notify(w.tenant_id,v_recipients,'Escalated by '||a.employee_name||': '||coalesce(w.title,'work'),v_remark,v_link,v_key,
        'pc:escalate:'||v_key||':'||v_doer||':'||floor(extract(epoch from clock_timestamp()))::bigint,a.id);
    end if;
    insert into supervision_activities(tenant_id,task_instance_id,fms_instance_stage_id,doer_id,actor_id,action,remark,next_follow_up_at,notification_event_id)
    values(w.tenant_id,p_task_id,p_stage_id,v_doer,a.id,p_action,v_remark,case when p_action='schedule_follow_up' then p_next_follow_up_at end,v_event);
    v_count:=v_count+1;
  end loop;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(w.tenant_id,a.id,'supervision_'||p_action,'process_coordinators',v_key,
    jsonb_build_object('doers',to_jsonb(v_doers),'remark',v_remark,'next_follow_up_at',p_next_follow_up_at,
      'work',case when p_task_id is not null then 'task' else 'fms_stage' end));
  perform emit_tenant_realtime_event(w.tenant_id,'tasks');
  return v_count;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 11. Supervision performance (Dashboard › Supervision). Built ON the 0382 canonical rows, so
--     every bucket, deadline, cohort, franchise scope and the 0478 statistics cutoff are the
--     ones Employee Performance, Task Control and Reports already use.
-- ---------------------------------------------------------------------------------------------
-- Attribution: open work -> the PCs supervising it now; completed work -> the PCs whose row was
-- active when it was completed (rows are frozen at completion; a row ended before completion
-- does not get credit, a row ended after does).
create function supervision_rows_v1(p_tenant uuid,p_start timestamptz,p_end timestamptz,p_branch uuid,p_department uuid,p_user uuid,
  p_flow uuid,p_kind text,p_open_only boolean,p_coordinator uuid,p_coverage text)
returns table(person_id uuid,work_kind text,work_id uuid,task_id uuid,instance_id uuid,flow_family_id uuid,flow_name text,stage_key text,
  stage_name text,reference_number text,title text,raw_status text,due timestamptz,done_at timestamptz,excluded_reason text,bucket text,
  supervision_id uuid,coordinator_id uuid,origin text,on_behalf_of_id uuid,supervised_since timestamptz)
language sql stable as $$
  select w.person_id,w.work_kind,w.work_id,w.task_id,w.instance_id,w.flow_family_id,w.flow_name,w.stage_key,w.stage_name,w.reference_number,w.title,
    w.raw_status,w.due,w.done_at,w.excluded_reason,w.bucket,s.id,s.coordinator_id,s.origin,s.on_behalf_of_id,s.assigned_at
  from public.performance_work_rows_v1(p_tenant,p_start,p_end,p_branch,p_department,p_user,p_flow,p_kind,p_open_only) w
  join public.work_supervisions s on coalesce(s.task_instance_id,s.fms_instance_stage_id)=w.work_id and s.doer_id=w.person_id
    and s.coordinator_id is not null
    and (s.ended_at is null or (w.bucket in ('on_time','late') and s.ended_at>w.done_at))
  where (p_coordinator is null or s.coordinator_id=p_coordinator)
    and (coalesce(p_coverage,'all')='all' or (p_coverage='temporary' and s.origin in ('coverage','backup'))
      or (p_coverage='permanent' and s.origin not in ('coverage','backup')))
$$;

create function supervision_context_v1(p_context jsonb)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; c jsonb:=coalesce(p_context,'{}'::jsonb); tz text; v_from date; v_to date; v_branch uuid; v_dept uuid; v_user uuid;
  v_flow uuid; v_kind text; v_coord uuid; v_cov text; v_all boolean;
begin
  perform assert_module_access('dashboard');
  a:=assert_reporting_actor();
  if jsonb_typeof(c)<>'object' or c-array['from','to','branch_id','department_id','user_profile_id','flow_id','kind','coordinator_id','coverage']<>'{}'::jsonb then
    raise exception 'Supervision filter is invalid' using errcode='22023'; end if;
  select coalesce(t.timezone,'Asia/Kolkata') into tz from tenants t where t.id=a.tenant_id and t.is_active;
  if tz is null then raise exception 'Active tenant required' using errcode='42501'; end if;
  begin
    v_from:=coalesce(nullif(c->>'from','')::date,(now() at time zone tz)::date);
    v_to:=coalesce(nullif(c->>'to','')::date,v_from);
    v_branch:=nullif(c->>'branch_id','')::uuid; v_dept:=nullif(c->>'department_id','')::uuid; v_user:=nullif(c->>'user_profile_id','')::uuid;
    v_flow:=nullif(c->>'flow_id','')::uuid; v_coord:=nullif(c->>'coordinator_id','')::uuid;
  exception when others then raise exception 'Supervision filter is invalid' using errcode='22023'; end;
  if v_to<v_from or v_to-v_from>365 then raise exception 'Choose 1 to 366 days' using errcode='22023'; end if;
  v_kind:=coalesce(nullif(c->>'kind',''),'all');
  if v_kind not in ('all','one_time','recurring','crm','fms') then raise exception 'Task source is invalid' using errcode='22023'; end if;
  v_cov:=coalesce(nullif(c->>'coverage',''),'all');
  if v_cov not in ('all','permanent','temporary') then raise exception 'Coverage filter is invalid' using errcode='22023'; end if;
  v_all:=has_permission('supervision.view_all');
  if not v_all then
    -- A Process Coordinator reads only the work they supervise (or supervised).
    if v_coord is not null and v_coord<>a.id then raise exception 'You can see only the work you supervise' using errcode='42501'; end if;
    v_coord:=a.id;
  elsif v_coord is not null and not exists(select 1 from user_profiles u where u.id=v_coord and u.tenant_id=a.tenant_id
      and org_branch_visible(a.tenant_id,a.id,u.branch_id)) then
    raise exception 'Coordinator filter denied' using errcode='42501';
  end if;
  if v_branch is not null and not exists(select 1 from branches b where b.id=v_branch and b.tenant_id=a.tenant_id and org_branch_visible(a.tenant_id,a.id,b.id)) then
    raise exception 'Branch filter denied' using errcode='42501'; end if;
  if v_dept is not null and not exists(select 1 from departments d where d.id=v_dept and d.tenant_id=a.tenant_id) then
    raise exception 'Department filter denied' using errcode='42501'; end if;
  if v_user is not null and not exists(select 1 from user_profiles u where u.id=v_user and u.tenant_id=a.tenant_id and org_branch_visible(a.tenant_id,a.id,u.branch_id)) then
    raise exception 'Employee filter denied' using errcode='42501'; end if;
  if v_flow is not null and not exists(select 1 from fms_flows f where f.family_id=v_flow and f.tenant_id=a.tenant_id) then
    raise exception 'Workflow filter denied' using errcode='42501'; end if;
  return jsonb_build_object('tenant_id',a.tenant_id,'actor_id',a.id,'can_all',v_all,'timezone',tz,'from',v_from,'to',v_to,
    'start_at',(v_from::timestamp at time zone tz),'end_at',((v_to+1)::timestamp at time zone tz),'branch_id',v_branch,'department_id',v_dept,
    'user_profile_id',v_user,'flow_id',v_flow,'kind',v_kind,'coordinator_id',v_coord,'coverage',v_cov);
end $$;

-- One row per supervised assignment (doer x work item) with its follow-up facts. Internal.
create function supervision_assignments_v1(c jsonb,p_backlog boolean)
returns table(work_id uuid,person_id uuid,work_kind text,task_id uuid,instance_id uuid,flow_family_id uuid,flow_name text,stage_key text,
  stage_name text,reference_number text,title text,raw_status text,due timestamptz,done_at timestamptz,excluded_reason text,bucket text,
  temporary boolean,supervised_since timestamptz,coordinator_ids uuid[],follow_ups integer,first_follow_up_at timestamptz,
  last_follow_up_at timestamptz,last_action text,escalated boolean)
language sql stable security definer set search_path=public as $$
  with r as materialized (
    select * from supervision_rows_v1((c->>'tenant_id')::uuid,case when p_backlog then null else (c->>'start_at')::timestamptz end,
      case when p_backlog then (c->>'start_at')::timestamptz else (c->>'end_at')::timestamptz end,(c->>'branch_id')::uuid,(c->>'department_id')::uuid,
      (c->>'user_profile_id')::uuid,(c->>'flow_id')::uuid,c->>'kind',p_backlog,(c->>'coordinator_id')::uuid,c->>'coverage')
    where not p_backlog or bucket='overdue'
  ), a as (
    select r.work_id,r.person_id,min(r.work_kind) work_kind,min(r.task_id::text)::uuid task_id,min(r.instance_id::text)::uuid instance_id,
      min(r.flow_family_id::text)::uuid flow_family_id,min(r.flow_name) flow_name,min(r.stage_key) stage_key,min(r.stage_name) stage_name,
      min(r.reference_number) reference_number,min(r.title) title,min(r.raw_status) raw_status,min(r.due) due,min(r.done_at) done_at,
      min(r.excluded_reason) excluded_reason,min(r.bucket) bucket,bool_or(r.origin in ('coverage','backup')) temporary,min(r.supervised_since) since,
      array_agg(distinct r.coordinator_id) coordinators
    from r group by r.work_id,r.person_id
  )
  select a.work_id,a.person_id,a.work_kind,a.task_id,a.instance_id,a.flow_family_id,a.flow_name,a.stage_key,a.stage_name,a.reference_number,a.title,
    a.raw_status,a.due,a.done_at,a.excluded_reason,a.bucket,a.temporary,a.since,a.coordinators,coalesce(f.n,0),f.first_at,f.last_at,f.last_action,coalesce(f.escalated,false)
  from a left join lateral (
    select count(*) filter(where x.actor_id is not null and x.action<>'resolve_escalation')::int n,
      min(x.created_at) filter(where x.actor_id is not null and x.action<>'resolve_escalation') first_at,
      max(x.created_at) filter(where x.actor_id is not null) last_at,
      (array_agg(x.action order by x.created_at desc) filter(where x.actor_id is not null))[1] last_action,
      (array_agg(x.action order by x.created_at desc) filter(where x.action in ('escalate','resolve_escalation')))[1]='escalate' escalated
    from supervision_activities x where coalesce(x.task_instance_id,x.fms_instance_stage_id)=a.work_id and x.doer_id=a.person_id) f on true
$$;

create function get_supervision_dashboard_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path=public set plan_cache_mode=force_custom_plan as $$
declare c jsonb; v_tenant uuid; v_result jsonb; v_backlog jsonb; v_uncovered integer; v_today date;
begin
  c:=supervision_context_v1(p_context);
  v_tenant:=(c->>'tenant_id')::uuid; v_today:=(now() at time zone (c->>'timezone'))::date;
  with f as materialized (select * from supervision_assignments_v1(c,false)),
  ok as materialized (select * from f where bucket<>'excluded'),
  links as materialized (select ok.*,x.coordinator_id from ok cross join lateral unnest(ok.coordinator_ids) x(coordinator_id)),
  pcs as (
    select l.coordinator_id,u.employee_name coordinator_name,
      count(*)::int assigned,count(distinct l.person_id)::int employees,
      count(*) filter(where l.bucket='on_time')::int on_time,count(*) filter(where l.bucket='late')::int late,
      count(*) filter(where l.bucket='completed_untimed')::int completed_untimed,count(*) filter(where l.bucket='pending')::int pending,
      count(*) filter(where l.bucket='in_progress')::int in_progress,count(*) filter(where l.bucket='overdue')::int overdue,
      count(*) filter(where l.follow_ups>0)::int followed_up,
      count(*) filter(where l.bucket='overdue' and l.follow_ups=0)::int overdue_not_followed_up,
      count(*) filter(where l.escalated and l.bucket in ('pending','in_progress','overdue'))::int escalated_open,
      count(*) filter(where l.temporary)::int temporary,
      (select coalesce(jsonb_agg(distinct d.name),'[]'::jsonb) from pc_responsibilities x join departments d on d.id=x.department_id
        where x.coordinator_id=l.coordinator_id and x.revoked_at is null and x.scope_kind='department' and x.starts_on<=v_today
          and (x.ends_on is null or x.ends_on>=v_today)) departments
    from links l join user_profiles u on u.id=l.coordinator_id group by l.coordinator_id,u.employee_name
  ), people as (
    select ok.person_id user_profile_id,u.employee_name,d.name department_name,u.department_id,
      count(*)::int assigned,count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='late')::int late,
      count(*) filter(where bucket='completed_untimed')::int completed_untimed,count(*) filter(where bucket='pending')::int pending,
      count(*) filter(where bucket='in_progress')::int in_progress,count(*) filter(where bucket='overdue')::int overdue,
      count(*) filter(where follow_ups>0)::int followed_up
    from ok join user_profiles u on u.id=ok.person_id left join departments d on d.id=u.department_id
    group by ok.person_id,u.employee_name,d.name,u.department_id
  ), depts as (
    select p.department_id id,coalesce(p.department_name,'No department') name,sum(p.assigned)::int assigned,sum(p.on_time)::int on_time,
      sum(p.late)::int late,sum(p.completed_untimed)::int completed_untimed,sum(p.pending)::int pending,sum(p.in_progress)::int in_progress,
      sum(p.overdue)::int overdue,count(*)::int employees
    from people p group by 1,2
  ), flows as (
    select flow_family_id flow_id,min(flow_name) flow_name,count(*)::int assigned,count(distinct work_id)::int visits,
      count(*) filter(where bucket='on_time')::int on_time,count(*) filter(where bucket='late')::int late,
      count(*) filter(where bucket='completed_untimed')::int completed_untimed,count(*) filter(where bucket='pending')::int pending,
      count(*) filter(where bucket='in_progress')::int in_progress,count(*) filter(where bucket='overdue')::int overdue
    from ok where flow_family_id is not null group by flow_family_id
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object(
      'assigned',count(*) filter(where bucket<>'excluded'),'work_items',count(distinct work_id) filter(where bucket<>'excluded'),
      'supervision_links',(select count(*) from links),
      'on_time',count(*) filter(where bucket='on_time'),'late',count(*) filter(where bucket='late'),
      'completed_untimed',count(*) filter(where bucket='completed_untimed'),'pending',count(*) filter(where bucket='pending'),
      'in_progress',count(*) filter(where bucket='in_progress'),'overdue',count(*) filter(where bucket='overdue'),
      'excluded',count(*) filter(where bucket='excluded'),
      'followed_up',count(*) filter(where bucket<>'excluded' and follow_ups>0),
      'not_followed_up',count(*) filter(where bucket in ('pending','in_progress','overdue') and follow_ups=0),
      'pending_followed_up',count(*) filter(where bucket in ('pending','in_progress','overdue') and follow_ups>0),
      'overdue_followed_up',count(*) filter(where bucket='overdue' and follow_ups>0),
      'overdue_not_followed_up',count(*) filter(where bucket='overdue' and follow_ups=0),
      'escalated',count(*) filter(where escalated and bucket in ('pending','in_progress','overdue')),
      'completed_after_follow_up',count(*) filter(where bucket in ('on_time','late') and first_follow_up_at is not null and first_follow_up_at<done_at),
      'temporary',count(*) filter(where bucket<>'excluded' and temporary),
      'median_hours_to_first_follow_up',(select round((percentile_cont(0.5) within group (order by extract(epoch from first_follow_up_at-supervised_since)/3600))::numeric,1)
        from f where first_follow_up_at is not null and first_follow_up_at>=supervised_since)) from f),
    'coordinators',coalesce((select jsonb_agg(to_jsonb(p) order by p.overdue desc,(p.pending+p.in_progress+p.overdue) desc,p.coordinator_name) from pcs p),'[]'::jsonb),
    'employees',coalesce((select jsonb_agg(to_jsonb(p) order by p.overdue desc,(p.pending+p.in_progress+p.overdue) desc,p.employee_name) from people p),'[]'::jsonb),
    'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.overdue desc,d.name) from depts d),'[]'::jsonb),
    'flows',coalesce((select jsonb_agg(to_jsonb(x) order by x.overdue desc,(x.pending+x.in_progress+x.overdue) desc,x.flow_name) from flows x),'[]'::jsonb)
  ) into v_result;

  select jsonb_build_object('overdue_before_period',count(*),'people',count(distinct person_id)) into v_backlog
  from supervision_assignments_v1(c,true);
  -- Coverage gaps are a management view: open work in scope with no available PC.
  if (c->>'can_all')::boolean then
    select count(distinct coalesce(r.task_id,r.stage_id)) into v_uncovered from pc_active_open_rows(v_tenant) r
    join user_profiles u on u.id=r.doer_id
    where r.coordinator_id is null and org_branch_visible(v_tenant,(c->>'actor_id')::uuid,u.branch_id)
      and ((c->>'branch_id') is null or u.branch_id=(c->>'branch_id')::uuid) and ((c->>'department_id') is null or u.department_id=(c->>'department_id')::uuid);
  end if;
  return v_result||jsonb_build_object('version',1,'generatedAt',now(),'timezone',c->>'timezone','from',c->>'from','to',c->>'to',
    'canAll',(c->>'can_all')::boolean,'coordinatorId',c->>'coordinator_id','coverage',c->>'coverage','backlog',v_backlog,'uncovered',v_uncovered,
    -- No call log is linked to FMS stage visits yet, so call attempt classes are unknown, never zero.
    'callEvidence','unavailable');
end $$;

-- Drill-down: the same assignments as the counts, one selector at a time, paginated.
create function get_supervision_records_v1(p_context jsonb,p_bucket text,p_offset integer default 0,p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path=public set plan_cache_mode=force_custom_plan as $$
declare c jsonb; v_result jsonb;
begin
  c:=supervision_context_v1(p_context);
  if p_bucket is null or p_bucket not in ('assigned','completed','on_time','late','completed_untimed','remaining','pending','in_progress','overdue',
      'excluded','backlog','followed_up','not_followed_up','pending_followed_up','overdue_followed_up','overdue_not_followed_up','escalated',
      'completed_after_follow_up','temporary') then
    raise exception 'Record selector is invalid' using errcode='22023'; end if;
  if p_offset is null or p_limit is null or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid pagination' using errcode='22023'; end if;
  with r as materialized (
    select * from supervision_assignments_v1(c,p_bucket='backlog') x
    where case p_bucket
      when 'assigned' then x.bucket<>'excluded'
      when 'completed' then x.bucket in ('on_time','late','completed_untimed')
      when 'remaining' then x.bucket in ('pending','in_progress','overdue')
      when 'backlog' then x.bucket='overdue'
      when 'followed_up' then x.bucket<>'excluded' and x.follow_ups>0
      when 'not_followed_up' then x.bucket in ('pending','in_progress','overdue') and x.follow_ups=0
      when 'pending_followed_up' then x.bucket in ('pending','in_progress','overdue') and x.follow_ups>0
      when 'overdue_followed_up' then x.bucket='overdue' and x.follow_ups>0
      when 'overdue_not_followed_up' then x.bucket='overdue' and x.follow_ups=0
      when 'escalated' then x.escalated and x.bucket in ('pending','in_progress','overdue')
      when 'completed_after_follow_up' then x.bucket in ('on_time','late') and x.first_follow_up_at is not null and x.first_follow_up_at<x.done_at
      when 'temporary' then x.bucket<>'excluded' and x.temporary
      else x.bucket=p_bucket end
  ), page as (
    select * from r order by (bucket='overdue') desc,case when bucket='overdue' then due end asc,due desc,work_id,person_id offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from r),'offset',p_offset,'limit',p_limit,
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'work_id',p.work_id,'person_id',p.person_id,'employee_name',u.employee_name,'department_name',d.name,'work_kind',p.work_kind,
      'title',coalesce(t.title,p.title),'task_id',p.task_id,'instance_id',p.instance_id,
      'stage_id',case when p.work_kind='fms_step' and p.instance_id is not null then p.work_id end,
      'reference_number',p.reference_number,'flow_name',p.flow_name,'stage_name',p.stage_name,'status',p.raw_status,'bucket',p.bucket,
      'excluded_reason',p.excluded_reason,'due',p.due,'done_at',p.done_at,
      'overdue_minutes',case when p.bucket='overdue' then floor(extract(epoch from now()-p.due)/60)::int end,
      'delay_minutes',case when p.bucket='late' then floor(extract(epoch from p.done_at-p.due)/60)::int end,
      'coordinators',(select coalesce(jsonb_agg(cu.employee_name order by cu.employee_name),'[]'::jsonb) from user_profiles cu where cu.id=any(p.coordinator_ids)),
      'temporary',p.temporary,'follow_ups',p.follow_ups,'last_follow_up_at',p.last_follow_up_at,'last_action',p.last_action,'escalated',p.escalated)
      order by (p.bucket='overdue') desc,case when p.bucket='overdue' then p.due end asc,p.due desc,p.work_id,p.person_id)
      from page p left join user_profiles u on u.id=p.person_id left join departments d on d.id=u.department_id
      left join task_instances t on t.id=p.task_id),'[]'::jsonb)) into v_result;
  return v_result;
end $$;

create function get_supervision_options_v1()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles; v_all boolean; v_depts uuid[];
begin
  perform assert_module_access('dashboard');
  a:=assert_reporting_actor();
  v_all:=has_permission('supervision.view_all');
  v_depts:=array(select distinct x.department_id from pc_responsibilities x where x.coordinator_id=a.id and x.revoked_at is null and x.department_id is not null);
  return jsonb_build_object('canAll',v_all,
    'isCoordinator',pc_is_process_coordinator(a.id) or exists(select 1 from pc_responsibilities x where x.coordinator_id=a.id and x.revoked_at is null)
      or exists(select 1 from work_supervisions w where w.coordinator_id=a.id),
    'me',jsonb_build_object('id',a.id,'name',a.employee_name),
    'coordinators',case when v_all then coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name) order by u.employee_name)
      from user_profiles u where u.tenant_id=a.tenant_id and org_branch_visible(a.tenant_id,a.id,u.branch_id)
        and (pc_is_process_coordinator(u.id) or exists(select 1 from pc_responsibilities x where x.coordinator_id=u.id and x.revoked_at is null))),'[]'::jsonb)
      else jsonb_build_array(jsonb_build_object('id',a.id,'name',a.employee_name)) end,
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from branches b
      where b.tenant_id=a.tenant_id and b.is_active and org_branch_visible(a.tenant_id,a.id,b.id)),'[]'::jsonb),
    'departments',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'branch_id',d.branch_id) order by d.name) from departments d
      where d.tenant_id=a.tenant_id and coalesce(d.is_active,true) and (v_all or d.id=any(v_depts))),'[]'::jsonb),
    'employees',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name,'branch_id',u.branch_id,'department_id',u.department_id) order by u.employee_name)
      from user_profiles u where u.tenant_id=a.tenant_id and u.account_status='active' and u.working_status not in ('inactive','resigned')
        and org_branch_visible(a.tenant_id,a.id,u.branch_id) and (v_all or u.department_id=any(v_depts)
          or exists(select 1 from work_supervisions w where w.doer_id=u.id and w.coordinator_id=a.id and w.ended_at is null))),'[]'::jsonb),
    'flows',coalesce((select jsonb_agg(jsonb_build_object('id',x.family_id,'name',x.name) order by x.name) from (
      select distinct on (f.family_id) f.family_id,f.name from fms_flows f where f.tenant_id=a.tenant_id and f.status in ('published','archived')
      order by f.family_id,(f.status='published') desc,f.version desc) x),'[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------
-- 12. Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function pc_assert_viewer(boolean),pc_assert_coordinator(user_profiles,uuid),pc_work_access(uuid,uuid),
  supervision_rows_v1(uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,text,boolean,uuid,text),supervision_context_v1(jsonb),
  supervision_assignments_v1(jsonb,boolean)
  from public,anon,authenticated,service_role;
revoke all on function pc_get_management_v1(),pc_preview_departments_v1(uuid[]),pc_save_department_responsibilities_v1(uuid,uuid,jsonb,date,date,text),
  pc_add_responsibility_v1(jsonb),pc_revoke_responsibility_v1(uuid,text),pc_save_coverage_v1(uuid,uuid,uuid,timestamptz,timestamptz,text),
  pc_end_coverage_v1(uuid),pc_list_uncovered_v1(integer,integer),pc_assign_manual_v1(uuid,uuid),pc_save_settings_v1(boolean,integer,boolean,integer),
  pc_preview_supervisors_v1(uuid[]),get_work_supervision_v1(uuid,uuid),pc_record_activity_v1(uuid,uuid,uuid,text,text,timestamptz),
  get_supervision_dashboard_v1(jsonb),get_supervision_records_v1(jsonb,text,integer,integer),get_supervision_options_v1()
  from public,anon,service_role;
grant execute on function pc_get_management_v1(),pc_preview_departments_v1(uuid[]),pc_save_department_responsibilities_v1(uuid,uuid,jsonb,date,date,text),
  pc_add_responsibility_v1(jsonb),pc_revoke_responsibility_v1(uuid,text),pc_save_coverage_v1(uuid,uuid,uuid,timestamptz,timestamptz,text),
  pc_end_coverage_v1(uuid),pc_list_uncovered_v1(integer,integer),pc_assign_manual_v1(uuid,uuid),pc_save_settings_v1(boolean,integer,boolean,integer),
  pc_preview_supervisors_v1(uuid[]),get_work_supervision_v1(uuid,uuid),pc_record_activity_v1(uuid,uuid,uuid,text,text,timestamptz),
  get_supervision_dashboard_v1(jsonb),get_supervision_records_v1(jsonb,text,integer,integer),get_supervision_options_v1()
  to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 13. Backfill and schedule
-- ---------------------------------------------------------------------------------------------
-- Existing OPEN work is queued (the minute job drains 1,000 per minute, quietly). Completed
-- work gets no rows: its historical PC is unknown and is reported as unavailable, never guessed
-- from today's mappings. Until mappings are configured, open work shows as coverage required.
insert into pc_sync_queue(tenant_id,task_instance_id,reason)
select distinct t.tenant_id,t.id,'backfill_0497' from task_instances t
where t.deleted_at is null and t.status::text not in ('completed','rejected')
  and exists(select 1 from task_assignees a where a.task_instance_id=t.id and a.is_active and (a.role_at_task='doer' or a.role_at_task is null))
on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;
insert into pc_sync_queue(tenant_id,fms_instance_stage_id,reason)
select fi.tenant_id,v.id,'backfill_0497' from fms_instance_stages v join fms_instances fi on fi.id=v.fms_instance_id
join fms_stages st on st.id=v.fms_stage_id
where fi.status::text not in ('cancelled','completed') and v.status::text in ('pending','in_progress','in_review','overdue','blocked')
  and st.step_type::text in ('task','approval','form') and cardinality(coalesce(v.assigned_to,'{}'::uuid[]))>0
on conflict ((coalesce(task_instance_id,fms_instance_stage_id))) do nothing;

do $migration$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('pc-supervision-minute','* * * * *','set statement_timeout = ''50s''; select public.pc_minute_job()');
  else
    raise notice 'pg_cron unavailable; Process Coordinator minute job not scheduled';
  end if;
end $migration$;

notify pgrst,'reload schema';
