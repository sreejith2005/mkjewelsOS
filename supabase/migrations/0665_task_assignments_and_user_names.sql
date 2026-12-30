-- 0665: who has which tasks, first and last names for everyone, and login names a Super Admin can change (owner 2026-12-30).
--
-- 1. Task Control > Assigned: everyone in the roster with how many recurring, one-time and as-needed tasks they have, 0 included, and
--    the tasks themselves. It counts what is assigned (schedules, duties and open one-time tasks), never scores: those stay with
--    performance_work_rows_v2 (docs/TASK_COUNTS.md). The counts and the list come from one function, so they cannot differ.
-- 2. A person reads their own list, and a Process Coordinator that of the people they coordinate or follow up.
-- 3. Tasks > Supervising: each person with their overdue, due today and open work, and what kind of task a row is. Tasks: recurring and
--    as-needed work can be shown apart.
-- 4. Users: first name and last name are the names a person edits; employee_name (the name shown everywhere, 0612) is made from them.
--    A write of employee_name alone (the published web version, a sheet) fills first and last name.
-- 5. Login names: a Super Admin changes them in Users. The password and open sessions stay as they are.
-- 6. Additive for the published web version (0651): functions keep their names and arguments, answers gain fields.
set search_path = public, extensions;

create function pg_temp.patch_0665(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0665: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Names
-- ---------------------------------------------------------------------------------------------
-- One written form of a name part: capitals, single spaces, nothing for empty.
create function public.standard_name_part(p_name text) returns text language sql immutable set search_path = '' as $$
  select nullif(upper(btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'))), '')
$$;

create or replace function public.set_standard_employee_name() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_given boolean; v_whole text;
begin
  if new.removed_at is not null then return new; end if;
  new.first_name := public.standard_name_part(new.first_name);
  new.last_name := public.standard_name_part(new.last_name);
  v_given := case when tg_op = 'INSERT' then new.first_name is not null
    else (new.first_name, new.last_name) is distinct from (public.standard_name_part(old.first_name), public.standard_name_part(old.last_name)) end;
  if v_given and new.first_name is not null then
    new.employee_name := public.standard_employee_name(concat_ws(' ', new.first_name, new.last_name));
  elsif tg_op = 'INSERT' or new.employee_name is distinct from old.employee_name then
    -- Only the whole name was written: its first word is the first name, the rest the last name.
    v_whole := public.standard_name_part(new.employee_name);
    if v_whole is distinct from public.standard_employee_name(concat_ws(' ', new.first_name, new.last_name)) then
      new.first_name := split_part(v_whole, ' ', 1);
      new.last_name := nullif(btrim(substr(v_whole, length(split_part(v_whole, ' ', 1)) + 1)), '');
    end if;
    new.employee_name := public.standard_employee_name(new.employee_name);
  end if;
  return new;
end $$;

drop trigger user_profiles_standard_employee_name on public.user_profiles;
create trigger user_profiles_standard_employee_name before insert or update of employee_name, first_name, last_name on public.user_profiles
  for each row execute function public.set_standard_employee_name();
-- The customer sheets know staff by name, so they follow a changed first or last name too.
drop trigger user_profiles_customer_staff_names on public.user_profiles;
create trigger user_profiles_customer_staff_names after insert or update of employee_name, first_name, last_name, department_id on public.user_profiles
  for each row execute function customer.on_user_staff_name();

-- Everyone in the same form: a last name that repeats the first name loses the repetition ("ANJALI" + "ANJALI MISHRA"), a missing first
-- name comes from the shown name. The shown name does not change, middle names stay in the last name, and every change is audited.
with parts as materialized (
  select id, tenant_id, first_name as old_first, last_name as old_last,
    coalesce(public.standard_name_part(first_name), split_part(public.standard_name_part(employee_name), ' ', 1)) as new_first,
    case when public.standard_name_part(first_name) is null then nullif(btrim(substr(public.standard_name_part(employee_name), length(split_part(public.standard_name_part(employee_name), ' ', 1)) + 1)), '')
      when starts_with(public.standard_name_part(last_name), public.standard_name_part(first_name) || ' ')
        then substr(public.standard_name_part(last_name), length(public.standard_name_part(first_name)) + 2)
      else public.standard_name_part(last_name) end as new_last
  from public.user_profiles where removed_at is null
), changed as materialized (
  select * from parts where (old_first, old_last) is distinct from (new_first, new_last)
), saved as (
  update public.user_profiles u set first_name = c.new_first, last_name = c.new_last
  from changed c where u.id = c.id returning u.id, u.tenant_id, c.old_first, c.old_last, u.first_name, u.last_name
)
insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
select tenant_id, 'employee_first_last_name_standardized', 'user_management', id,
  jsonb_build_object('first_name', old_first, 'last_name', old_last), jsonb_build_object('first_name', first_name, 'last_name', last_name)
from saved;

-- ---------------------------------------------------------------------------------------------
-- 2. First name, last name and login name in Users > Edit
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0665('public.update_user_profile_with_audit(uuid,jsonb)', $o$'official_email','personal_email']<>'{}'::jsonb$o$,
  $n$'official_email','personal_email','first_name','last_name','username']<>'{}'::jsonb$n$);
select pg_temp.patch_0665('public.update_user_profile_with_audit(uuid,jsonb)', $o$  v_week_off text[];
begin$o$, $n$  v_week_off text[]; v_username text;
begin$n$);
select pg_temp.patch_0665('public.update_user_profile_with_audit(uuid,jsonb)', $o$  perform public.assert_org_user_write(v_actor.id,v_old.id,v_branch,$o$, $n$  if p_changes?'first_name' and public.standard_name_part(p_changes->>'first_name') is null then raise exception 'First name is required' using errcode='22023'; end if;
  if length(p_changes->>'first_name')>80 or length(p_changes->>'last_name')>120 then raise exception 'This name is too long' using errcode='22023'; end if;
  -- How a person signs in is the Super Admin's to change; an unchanged login name may be sent by anyone who edits the person.
  v_username:=case when p_changes?'username' then coalesce(lower(btrim(p_changes->>'username')),'') else v_old.username end;
  if v_username is distinct from v_old.username and not (v_username='' and v_old.username is null) then
    if v_actor.user_role<>'super_admin' then raise exception 'Only a Super Admin can change a login name' using errcode='42501'; end if;
    if v_username!~'^[a-z0-9]{2,80}$' then raise exception 'Use 2 to 80 small letters and numbers for the login name, without spaces or symbols' using errcode='22023'; end if;
    if exists(select 1 from user_profiles x where lower(x.username)=v_username and x.id<>v_old.id) then raise exception 'This login name is already used. Choose another one' using errcode='23505'; end if;
  else v_username:=v_old.username; end if;
  perform public.assert_org_user_write(v_actor.id,v_old.id,v_branch,$n$);
select pg_temp.patch_0665('public.update_user_profile_with_audit(uuid,jsonb)', $o$ else employee_name end,
    branch_id=v_branch,$o$, $n$ else employee_name end,
    first_name=case when p_changes?'first_name' then p_changes->>'first_name' else first_name end,
    last_name=case when p_changes?'last_name' then p_changes->>'last_name' else last_name end,username=v_username,
    branch_id=v_branch,$n$);

-- ---------------------------------------------------------------------------------------------
-- 3. What is assigned to whom
-- ---------------------------------------------------------------------------------------------
-- One row for each thing a person has been given and still has: a running schedule (recurring), a standing duty (as_needed, stored
-- inactive because it never runs by itself) or a one-time task that is not finished. Finished tasks, FMS steps and CRM follow-ups are
-- not assignments of this kind. `shown` is false for a duty that get_my_on_demand_duties() keeps from the person: it is set for
-- another branch or department than theirs.
create function public.task_assignment_rows_v1(p_tenant uuid, p_person uuid default null)
returns table (person_id uuid, kind text, item_id uuid, task_id uuid, title text, schedule_kind text, recurrence_rule text, starts_on date, planned_time time, due_time time,
  trigger_label text, priority text, due_at timestamptz, status text, requires_upload boolean, requires_form boolean, shown boolean)
language sql stable security definer set search_path = public as $$
  with people as materialized (
    select u.id, u.branch_id, u.department_id, u.user_role from user_profiles u where u.tenant_id = p_tenant and u.removed_at is null and (p_person is null or u.id = p_person)
  )
  select p.id, case t.schedule_kind when 'as_required' then 'as_needed' when 'one_time' then 'one_time' else 'recurring' end, t.id, null::uuid, t.title, t.schedule_kind,
    t.recurrence_rule, t.starts_on, t.planned_time, t.due_time, t.trigger_label, t.priority::text, null::timestamptz, null::text,
    coalesce(t.requires_upload, false) or t.task_type = 'delegation', coalesce(t.requires_form, false),
    t.schedule_kind <> 'as_required' or ((t.branch_id is null or t.branch_id = p.branch_id) and (t.department_id is null or t.department_id = p.department_id))
  from task_templates_live t
  join people p on t.default_assignee_type = 'specific_user' and t.default_assignee_user_id = p.id
    or t.default_assignee_type = 'role' and t.default_assignee_role = p.user_role and (t.branch_id is null or t.branch_id = p.branch_id) and (t.department_id is null or t.department_id = p.department_id)
  where t.tenant_id = p_tenant and t.assignment_status = 'assigned' and t.task_type in ('checklist', 'delegation') and (t.schedule_kind = 'as_required' or t.is_active)
    -- A schedule whose last day is over repeats no more; a one-time schedule is its task once that exists.
    and coalesce(to_date(substring(t.recurrence_rule from 'UNTIL=([0-9]{8})'), 'YYYYMMDD') >= (now() at time zone 'Asia/Kolkata')::date, true)
    and (t.schedule_kind <> 'one_time' or not exists (select 1 from task_instances i where i.task_template_id = t.id))
  union all
  select p.id, 'one_time', i.id, i.id, i.title, null, null, null, null, null, null, i.priority::text, coalesce(i.revised_datetime, i.due_datetime, i.planned_datetime), i.status::text,
    coalesce(i.requires_upload, false), coalesce(i.requires_form, false), true
  from task_instances i
  join task_assignees x on x.task_instance_id = i.id and x.is_active and x.role_at_task = 'doer'
  join people p on p.id = x.user_profile_id
  left join task_templates o on o.id = i.task_template_id
  where i.tenant_id = p_tenant and i.deleted_at is null and i.task_type <> 'fms' and i.source not in ('crm', 'crm_walkin') and i.status not in ('completed', 'rejected')
    and (i.task_template_id is null or o.schedule_kind = 'one_time')
$$;

-- Task Control > Assigned: everyone in the roster (0612) the leader may see, with the three counts. A manager sees their own branch.
create function public.get_task_assignments_v1() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles;
begin
  perform public.assert_module_enabled('task_templates');
  perform public.assert_feature_enabled('task_templates.assigned');
  select * into a from current_profile() p where p.account_status = 'active' and p.is_login_enabled;
  if a.id is null or a.user_role not in ('super_admin', 'admin', 'hr', 'manager') then raise exception 'Assigned tasks are not available to you' using errcode = '42501'; end if;
  return jsonb_build_object('people', coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'branch_id', u.branch_id, 'branch', b.name, 'department_id', u.department_id, 'department', d.name,
        'recurring', coalesce(c.recurring, 0), 'one_time', coalesce(c.one_time, 0), 'as_needed', coalesce(c.as_needed, 0), 'can_receive', task_author_recipient_eligible(u.id)) order by u.employee_name, u.id)
      from user_profiles u left join branches b on b.id = u.branch_id left join departments d on d.id = u.department_id
      left join (select r.person_id, count(*) filter (where r.kind = 'recurring') recurring, count(*) filter (where r.kind = 'one_time') one_time, count(*) filter (where r.kind = 'as_needed') as_needed
        from task_assignment_rows_v1(a.tenant_id) r group by 1) c on c.person_id = u.id
     where u.tenant_id = a.tenant_id and employee_in_roster(u, false) and org_branch_visible(a.tenant_id, a.id, u.branch_id)
       and (a.user_role <> 'manager' or u.branch_id = a.branch_id)), '[]'::jsonb));
end $$;

-- One person's list. Without a person: the caller's own, as Tasks shows it (without duties kept from them).
create function public.get_person_task_list_v1(p_user uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles; u user_profiles; v_own boolean;
begin
  a := assert_reporting_actor();
  v_own := p_user is null or p_user = a.id;
  select * into u from user_profiles x where x.id = coalesce(p_user, a.id) and x.tenant_id = a.tenant_id and x.removed_at is null;
  if v_own then perform public.assert_module_access('checklist_tasks');
  elsif u.id is not null and a.user_role in ('super_admin', 'admin', 'hr', 'manager') and public.module_accessible('task_templates', true)
    and org_branch_visible(a.tenant_id, a.id, u.branch_id) and (a.user_role <> 'manager' or u.branch_id = a.branch_id) then null;
  elsif u.id is not null and (has_permission('supervision.view_all') and org_branch_visible(a.tenant_id, a.id, u.branch_id)
      or pc_is_process_coordinator(a.id) and (attendance.coordinates(a.id, u.id)
        or exists (select 1 from work_supervisions w where w.tenant_id = a.tenant_id and w.coordinator_id = a.id and w.doer_id = u.id and w.ended_at is null))) then
    perform public.assert_module_access('checklist_tasks');
  else raise exception 'This person''s tasks are not available to you' using errcode = '42501';
  end if;
  return jsonb_build_object('person', jsonb_build_object('id', u.id, 'name', u.employee_name), 'tasks', coalesce((
    select jsonb_agg(to_jsonb(r) - 'person_id' order by r.kind = 'as_needed', r.kind = 'one_time' desc, r.due_at nulls last,
        array_position(array['daily', 'weekly', 'nth_weekday', 'monthly', 'quarterly', 'yearly'], r.schedule_kind), r.planned_time nulls last, r.title, r.item_id)
      from task_assignment_rows_v1(a.tenant_id, u.id) r where r.shown or not v_own), '[]'::jsonb));
end $$;

revoke all on function public.standard_name_part(text), public.set_standard_employee_name(), public.task_assignment_rows_v1(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_task_assignments_v1(), public.get_person_task_list_v1(uuid) from public, anon;
grant execute on function public.get_task_assignments_v1(), public.get_person_task_list_v1(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Tasks > Supervising: each person's figures, and the kind of each task
-- ---------------------------------------------------------------------------------------------
select pg_temp.patch_0665('public.get_supervised_work_v1(jsonb,integer,integer)', $o$'doers',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name) order by u.employee_name) from user_profiles u
      where u.id in (select unnest(doer_ids) from shaped)),'[]'::jsonb),$o$, $n$'doers',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.employee_name,'open',n.open,'overdue',n.overdue,'today',n.today,'needs',n.needs) order by u.employee_name) from user_profiles u
      join (select d.id,count(*) filter(where s.bucket<>'completed') open,count(*) filter(where s.bucket='overdue') overdue,count(*) filter(where s.bucket='today') today,
        count(*) filter(where s.bucket<>'completed' and s.follow_ups=0) needs from shaped s cross join lateral unnest(s.doer_ids) d(id) group by d.id) n on n.id=u.id),'[]'::jsonb),$n$);
select pg_temp.patch_0665('public.get_supervised_work_v1(jsonb,integer,integer)', $o$'canCompleteOnBehalf',case$o$,
  $n$'task_template_id',t.task_template_id,'schedule_kind',(select x.schedule_kind from task_templates x where x.id=t.task_template_id),'source',t.source,'canCompleteOnBehalf',case$n$);

-- Tasks can show recurring or as-needed work alone. "recurring" stays as it was, both together, for the search and the published version.
select pg_temp.patch_0665('public.task_workspace_page(jsonb,integer,integer)', $o$kind_filter not in ('all','one_time','recurring','crm','fms')$o$, $n$kind_filter not in ('all','one_time','recurring','repeating','as_needed','crm','fms')$n$);
select pg_temp.patch_0665('public.task_workspace_page(jsonb,integer,integer)', $o$   and (kind_filter='all' or kind=kind_filter) and$o$,
  $n$   and (kind_filter='all' or kind=kind_filter or kind_filter in ('repeating','as_needed') and kind='recurring'
    and (kind_filter='as_needed')=exists(select 1 from task_templates o where o.id=membership.task_template_id and o.schedule_kind='as_required')) and$n$);

-- Developer Mode: Task Control > Assigned is a part of its own.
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
