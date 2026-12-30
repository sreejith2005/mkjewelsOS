-- 0664: Process Coordinators see who has checked in, and a coordinator's own tasks go to the other coordinator (owner 2026-12-30).
--
-- 1. Attendance > Setup > Rules > "Process Coordinators": on (also where nobody saved it), a Process Coordinator sees the team's
--    register: who has checked in, when and who has not, for everyone in the stores they may see. The people of the departments
--    they coordinate are marked, so they can look at those alone. It is a rule like "Approvers", not a permission: it gives no
--    approvals, positions, faces, salary or setup. "See team attendance: not allowed" for a person by name still wins.
-- 2. attendance_team_today(): today for a Process Coordinator's Home, times and day statuses only.
-- 3. When a Process Coordinator is among the people who do a task or FMS step, the other coordinator follows it up. Until now such
--    work was under "Coverage required", or the coordinator followed up the others on their own task. On a task with several doers
--    this holds for all of them. This replaces, for a coordinator's own work only, 0654's "no other coordinator sees what a
--    Director delegates". Work of other people does not change.
-- 4. Additive for the published web version (0651): functions keep their names and arguments, answers gain fields.
set search_path = public, extensions;

create function pg_temp.patch_0664(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0664: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. The rule
-- ---------------------------------------------------------------------------------------------
create table attendance.coordinator_access (
  tenant_id uuid primary key references public.tenants (id),
  is_on boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);
alter table attendance.coordinator_access enable row level security;
revoke all on attendance.coordinator_access from public, anon, authenticated;

create function attendance.coordinators_on(p_tenant uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_on from attendance.coordinator_access where tenant_id = p_tenant), true)
$$;

-- May this person see the team because they are a Process Coordinator?
create function attendance.coordinator_sees_team(p_profile uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_profiles u where u.id = p_profile and attendance.coordinators_on(u.tenant_id))
    and public.pc_is_process_coordinator(p_profile)
    and not exists (select 1 from public.user_permission_overrides o where o.user_profile_id = p_profile and o.permission_key = 'attendance.view_team' and o.effect = 'deny')
$$;

-- Is this person in a department the coordinator has, or named for them? Counted as in Users > Process Coordinators (0654).
create function attendance.coordinates(p_coordinator uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pc_responsibilities x join public.user_profiles u on u.id = p_user and u.tenant_id = x.tenant_id
    where x.coordinator_id = p_coordinator and x.revoked_at is null and x.responsibility <> 'backup'
      and x.starts_on <= attendance.today() and (x.ends_on is null or x.ends_on >= attendance.today()) and (x.branch_id is null or x.branch_id = u.branch_id)
      and (x.scope_kind in ('department', 'recurring') and x.department_id = u.department_id or x.scope_kind = 'employee' and x.employee_id = u.id))
$$;

create function public.attendance_coordinators_save(p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage'); v_old boolean := attendance.coordinators_on(a.tenant_id);
begin
  perform public.assert_feature_enabled('attendance.setup');
  if p_on is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  insert into attendance.coordinator_access (tenant_id, is_on, updated_by) values (a.tenant_id, p_on, a.id)
  on conflict (tenant_id) do update set is_on = excluded.is_on, updated_at = now(), updated_by = a.id;
  perform attendance.audit(a, 'attendance_coordinators_changed', null, jsonb_build_object('coordinators_see_team', v_old), jsonb_build_object('coordinators_see_team', p_on));
end $$;

select pg_temp.patch_0664('public.attendance_setup()', $o$'started_on', s.started_on,$o$, $n$'started_on', s.started_on,
    'coordinators', jsonb_build_object('on', attendance.coordinators_on(a.tenant_id), 'names', coalesce((select jsonb_agg(u.employee_name order by u.employee_name)
      from public.user_profiles u where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null
        and public.pc_is_process_coordinator(u.id)), '[]'::jsonb)),$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. What it opens: Team > Register, a person's days in it, and today on Home
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0664('public.attendance_home()', $o$'view_team', public.has_permission('attendance.view_team') or attendance.is_approver(a.id),$o$,
  $n$'view_team', public.has_permission('attendance.view_team') or attendance.is_approver(a.id) or attendance.coordinator_sees_team(a.id),
      'coordinates', attendance.coordinator_sees_team(a.id),$n$);
select pg_temp.patch_0664('public.attendance_register(date,date,uuid)', $o$f uuid[]; v_users uuid[];$o$, $n$f uuid[]; v_users uuid[]; v_pc boolean := attendance.coordinator_sees_team(a.id);$n$);
select pg_temp.patch_0664('public.attendance_register(date,date,uuid)', $o$and not attendance.is_approver(a.id) then$o$, $n$and not attendance.is_approver(a.id) and not v_pc then$n$);
select pg_temp.patch_0664('public.attendance_register(date,date,uuid)', $o$((public.has_permission('attendance.view_team') and (f is null$o$,
  $n$(((v_pc or public.has_permission('attendance.view_team')) and (f is null$n$);
select pg_temp.patch_0664('public.attendance_register(date,date,uuid)', $o$'days', d.days,$o$,
  $n$'department', (select name from public.departments where id = u.department_id), 'mine', v_pc and attendance.coordinates(a.id, u.id), 'days', d.days,$n$);
-- Times and day statuses, not attendance.can_see(): the positions of a check-in (attendance_punches) stay with those who had them.
select pg_temp.patch_0664('public.attendance_days(uuid,date,date)', $o$if not attendance.can_see(a, v_user) then$o$,
  $n$if not attendance.can_see(a, v_user) and not (attendance.coordinator_sees_team(a.id) and exists (select 1 from public.user_profiles u
      where u.id = v_user and u.tenant_id = a.tenant_id and (public.org_my_branch_filter() is null or u.branch_id = any (public.org_my_branch_filter())))) then$n$);

create function public.attendance_team_today() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor(); f uuid[] := public.org_my_branch_filter(); v_day date := attendance.today(); v_users uuid[];
begin
  perform public.assert_feature_enabled('home.team_check_in');
  -- Nothing to show is an answer: Home asks for every Process Coordinator.
  if not attendance.coordinator_sees_team(a.id) then return null; end if;
  select array_agg(u.id) into v_users from public.user_profiles u
   where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.working_status = 'active' and u.removed_at is null and (f is null or u.branch_id = any (f));
  return jsonb_build_object('day', v_day, 'people', coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch', b.name, 'department', d.name, 'mine', attendance.coordinates(a.id, u.id),
        'expected', attendance.expected(u.id, v_day), 'status', r.status, 'in', r.first_in, 'late', r.late) order by u.employee_name, u.id)
      from attendance.day_rows(a.tenant_id, coalesce(v_users, '{}'), v_day, v_day) r join public.user_profiles u on u.id = r.user_profile_id
      left join public.branches b on b.id = u.branch_id left join public.departments d on d.id = u.department_id), '[]'::jsonb));
end $$;

revoke all on function attendance.coordinators_on(uuid), attendance.coordinator_sees_team(uuid), attendance.coordinates(uuid, uuid) from public, anon, authenticated;
revoke all on function public.attendance_coordinators_save(boolean), public.attendance_team_today() from public, anon;
grant execute on function public.attendance_coordinators_save(boolean), public.attendance_team_today() to authenticated;

-- Developer Mode: the card on Home is a part of its own.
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

-- ---------------------------------------------------------------------------------------------
-- 3. Who supervises (the only place the rule lives): the same as 0654, with a coordinator's own work going to the other one
-- ---------------------------------------------------------------------------------------------
drop function pc_resolve_supervisors(uuid, uuid, uuid, timestamptz, text, uuid);
create function pc_resolve_supervisors(p_tenant uuid, p_doer uuid, p_flow uuid, p_at timestamptz, p_work text default null, p_giver uuid default null,
  p_doers uuid[] default null)
returns table(coordinator_id uuid, origin text, responsibility_id uuid, coverage_id uuid, on_behalf_of_id uuid, gap_reason text)
language plpgsql stable security definer set search_path = public as $$
declare d user_profiles; v_day date:=(p_at at time zone 'Asia/Kolkata')::date; v_employee_level boolean; v_flow_level boolean; v_flow_done boolean; v_task_rule text;
  r record; v_cover_id uuid; v_cover_user uuid; v_found boolean:=false; v_mapped boolean:=false; v_seen uuid[]:='{}';
  v_own uuid; v_other uuid;
begin
  select * into d from user_profiles u where u.id=p_doer and u.tenant_id=p_tenant;
  if d.id is null then return; end if;
  v_employee_level:=exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='employee' and x.employee_id=p_doer and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  v_flow_level:=p_flow is not null and exists(select 1 from pc_responsibilities x where x.tenant_id=p_tenant and x.revoked_at is null
    and x.scope_kind='workflow' and x.flow_family_id=p_flow and x.responsibility<>'backup' and x.coordinator_id<>p_doer
    and (x.branch_id is null or x.branch_id=d.branch_id) and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day));

  -- 0654: the kind of rule that alone decides this task, if any. Who gave it comes before who does it ('_by' sorts before '_to').
  select x.scope_kind into v_task_rule from pc_responsibilities x
  where x.tenant_id=p_tenant and x.revoked_at is null and x.responsibility<>'backup' and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day)
    and (x.branch_id is null or x.branch_id=d.branch_id)
    and ((p_work='one_time' and x.scope_kind='delegation_by' and x.employee_id=p_giver)
      or (p_work='one_time' and x.scope_kind='delegation_to' and x.employee_id=p_doer)
      or (p_work='recurring' and not v_employee_level and x.scope_kind='recurring' and x.department_id=d.department_id and x.coordinator_id<>p_doer))
  order by x.scope_kind collate "C" limit 1;

  for r in
    select x.id,x.coordinator_id,x.scope_kind,x.responsibility,x.backup_rank from pc_responsibilities x
    where x.tenant_id=p_tenant and x.revoked_at is null and x.starts_on<=v_day and (x.ends_on is null or x.ends_on>=v_day)
      and x.coordinator_id<>p_doer and (x.branch_id is null or x.branch_id=d.branch_id)
      and (v_task_rule is null or x.scope_kind=v_task_rule)
      and ((x.scope_kind='employee' and v_employee_level and x.employee_id=p_doer)
        or (x.scope_kind='department' and not v_employee_level and x.department_id=d.department_id)
        or (x.scope_kind='workflow' and p_flow is not null and x.flow_family_id=p_flow)
        -- Without a rule that decides, only backups are left of these: they are backups of the department's coordinator.
        or (x.scope_kind='recurring' and p_work='recurring' and not v_employee_level and x.department_id=d.department_id)
        or (x.scope_kind='delegation_by' and p_work='one_time' and x.employee_id=p_giver)
        or (x.scope_kind='delegation_to' and p_work='one_time' and x.employee_id=p_doer))
      and org_branch_visible(p_tenant,x.coordinator_id,d.branch_id)
    order by (v_flow_level and x.scope_kind<>'workflow'),(x.responsibility='backup'),x.backup_rank nulls first,(x.responsibility='primary') desc,x.created_at,x.id
  loop
    -- 0664: a coordinator who does this work themselves, beside this person, does not follow it up.
    if r.coordinator_id=any(p_doers) then v_own:=coalesce(v_own,r.coordinator_id); continue; end if;
    -- The workflow's own coordinators (or their cover) follow it up: the department rule is only for when none can.
    if v_flow_level and r.scope_kind<>'workflow' then
      v_flow_done:=coalesce(v_flow_done,v_found);
      if v_flow_done then continue; end if;
    end if;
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

  -- 0664: a coordinator's own work goes to the other coordinator: one who is not on the task, else the one who is (never the
  -- person themselves). A coordinator who is set for this work and away keeps it under Coverage required, as before.
  if not v_found and (v_own is not null or (not v_mapped and pc_is_process_coordinator(p_doer))) then
    select u.id into v_other from user_profiles u
    where u.tenant_id=p_tenant and u.id<>p_doer and pc_is_process_coordinator(u.id) and pc_coordinator_available(u.id,p_at)
      and org_branch_visible(p_tenant,u.id,d.branch_id)
    order by coalesce(u.id=any(p_doers),false),(u.id is distinct from v_own),(u.branch_id is distinct from d.branch_id),u.created_at,u.id limit 1;
    if v_other is not null then
      return query select v_other,'backup'::text,null::uuid,null::uuid,null::uuid,null::text;
      return;
    end if;
    v_mapped:=v_own is not null or exists(select 1 from user_profiles u where u.tenant_id=p_tenant and u.id<>p_doer and u.account_status='active'
      and pc_is_process_coordinator(u.id));
  end if;

  if not v_found then
    return query select null::uuid,'uncovered'::text,null::uuid,null::uuid,null::uuid,
      case when v_mapped then 'all_unavailable' else 'no_mapping' end;
  end if;
end $$;

-- Everyone who does the work is named, not only the person looked at.
select pg_temp.patch_0664('public.pc_sync_work(uuid,uuid)', $o$pc_resolve_supervisors(v_tenant,dr.doer,v_flow,v_at,v_work,v_giver)$o$,
  $n$pc_resolve_supervisors(v_tenant,dr.doer,v_flow,v_at,v_work,v_giver,v_doers)$n$);
select pg_temp.patch_0664('public.pc_task_attestation_doers(task_instances,uuid)', $o$p_task.task_template_id),p_task.created_by) r$o$,
  $n$p_task.task_template_id),p_task.created_by,
            array(select o.user_profile_id from task_assignees o where o.task_instance_id=p_task.id and o.is_active and (o.role_at_task='doer' or o.role_at_task is null))) r$n$);

-- While a task is written: one shared task, or (as before) one for each person.
drop function pc_preview_supervisors_v1(uuid[], boolean);
create function pc_preview_supervisors_v1(p_doer_ids uuid[], p_recurring boolean default false, p_shared boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles; v_work text:=case when p_recurring then 'recurring' else 'one_time' end; v_doers uuid[]:=case when p_shared then p_doer_ids end;
begin
  a:=assert_reporting_actor();
  perform assert_module_access('checklist_tasks');
  if cardinality(coalesce(p_doer_ids,'{}'))>100 then raise exception 'Too many people' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('doer_id',d.id,'doer_name',d.employee_name,
      'gap_reason',(select r.gap_reason from pc_resolve_supervisors(a.tenant_id,d.id,null,now(),v_work,a.id,v_doers) r where r.coordinator_id is null limit 1),
      'coordinators',coalesce((select jsonb_agg(jsonb_build_object('id',r.coordinator_id,'name',cu.employee_name,'origin',r.origin,
          'on_behalf_of_name',ob.employee_name) order by (r.origin='coverage'),cu.employee_name)
        from pc_resolve_supervisors(a.tenant_id,d.id,null,now(),v_work,a.id,v_doers) r join user_profiles cu on cu.id=r.coordinator_id
        left join user_profiles ob on ob.id=r.on_behalf_of_id),'[]'::jsonb)) order by d.employee_name)
    from user_profiles d where d.id=any(coalesce(p_doer_ids,'{}')) and d.tenant_id=a.tenant_id),'[]'::jsonb);
end $$;

revoke all on function pc_resolve_supervisors(uuid, uuid, uuid, timestamptz, text, uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function pc_preview_supervisors_v1(uuid[], boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function pc_preview_supervisors_v1(uuid[], boolean, boolean) to authenticated;

-- Open work of the coordinators themselves gets its coordinator with the next minute job, without a notification for each.
with pcs as (select u.id from user_profiles u where pc_is_process_coordinator(u.id) and u.account_status = 'active')
insert into pc_sync_queue(tenant_id, task_instance_id, fms_instance_stage_id, reason)
select t.tenant_id, t.id, null::uuid, 'coordinator_own_work' from task_instances t
where t.deleted_at is null and t.status::text not in ('completed', 'rejected')
  and exists (select 1 from task_assignees x join pcs on pcs.id = x.user_profile_id where x.task_instance_id = t.id and x.is_active and (x.role_at_task = 'doer' or x.role_at_task is null))
union all
select fi.tenant_id, null::uuid, v.id, 'coordinator_own_work' from fms_instance_stages v join fms_instances fi on fi.id = v.fms_instance_id
where fi.status::text not in ('cancelled', 'completed') and v.status::text in ('pending', 'in_progress', 'in_review', 'overdue', 'blocked')
  and exists (select 1 from pcs where pcs.id = any (v.assigned_to))
on conflict ((coalesce(task_instance_id, fms_instance_stage_id))) do nothing;

notify pgrst, 'reload schema';
