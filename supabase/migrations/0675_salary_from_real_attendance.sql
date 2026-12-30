-- 0675: salary only from recorded attendance, how each salary was worked out, and the attendance rules as their own right
-- (owner 2026-12-30).
--
-- 1. A day is paid only when attendance knows about it: a check-in, approved tour or leave, a week off or holiday since the
--    person's attendance started, or a day HR left them out of check-in. Days before attendance started, and days nobody
--    recorded, are not paid (until now they counted as present). A month without any of it has no salary: the slip is not
--    ready and cannot be published. Slips published earlier stay until they are unpublished.
-- 2. attendance.slip_days is the one place that says what each day pays. attendance.slip adds it up, and
--    attendance_salary_days shows the same days to whoever sees that person's salary.
-- 3. attendance.rules: Setup > Rules has its own permission beside attendance.manage. Super Admin and Admin have it, HR does not.
-- Additive for the published web version: functions keep their names and arguments, answers gain fields.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('attendance.rules', 'action', null, '{super_admin,admin}', 1745);
-- permission-catalog:end

create function pg_temp.patch_0675(sig text, old_text text, new_text text, expected int default 1)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> expected then raise exception '0675: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1 and 2. What each day pays
-- ---------------------------------------------------------------------------------------------
/* A month of one person, day by day. `paid` and `extra` are in units: days, or hours when p_k is the hours of a full day.
   Statuses are those of attendance.day_rows, and no_data: a day after the start that nobody recorded. */
create function attendance.slip_days(p_tenant uuid, p_user uuid, p_month date, p_k numeric)
returns table (day date, status text, off_kind text, first_in timestamptz, last_out timestamptz, worked_minutes integer, late boolean, paid numeric, extra numeric)
language sql stable security definer set search_path = public as $$
  with s as (select * from attendance.settings_for(p_tenant)),
  pp as (select joined_on, unit from attendance.pay where user_profile_id = p_user),
  -- A leave day credited every month takes the place of paid leave days.
  leave_rule as (select s.paid_leave and coalesce((select leave_credit from attendance.pay_settings where tenant_id = p_tenant), 0) = 0 as is_paid from s),
  d as (
    select r.*, case when m.id is null then coalesce((select unit from pp), 'days') when m.kind = 'hours' then 'hours' else 'days' end as unit,
           round(coalesce(m.full_day_minutes, s.full_day_minutes) / 60.0, 4) as day_hours,
           -- The joining date decides who was there, once it is set; until then the day the account was made.
           case when r.first_in is null and r.day < (select joined_on from pp) then 'not_joined'
                when r.status = 'not_joined' and (select joined_on from pp) is not null then 'before_start'
                when r.status = 'no_record' and not attendance.skips_check_in(p_user, r.day)
                  and coalesce((select must_check_in from attendance.people where user_profile_id = p_user), true) then 'no_data'
                else r.status end as state
      from s cross join lateral attendance.day_rows(p_tenant, array[p_user], date_trunc('month', p_month)::date, (date_trunc('month', p_month) + interval '1 month - 1 day')::date) r
      left join lateral attendance.shift_on(p_user, r.day) m on true)
  select d.day, d.state, d.off_kind, d.first_in, d.last_out, d.worked_minutes, d.late,
    coalesce(case
      when d.state in ('upcoming', 'not_yet', 'working', 'not_joined', 'before_start', 'no_data') then 0
      -- Paid whatever was worked: week offs and holidays, tour, and days HR left them out of check-in.
      when d.off_kind is not null or d.state in ('on_duty', 'no_record') then p_k
      when d.state = 'leave' then case when l.is_paid then p_k else 0 end
      when d.state = 'half_leave' then p_k * case when l.is_paid then 1 else 0.5 end
      when d.state = 'missing_out' then p_k / 2
      when d.unit = 'hours' then coalesce(d.worked_minutes, 0) / 60.0 * p_k / d.day_hours
      when d.state = 'present' then p_k when d.state = 'half_day' then p_k / 2 else 0 end, 0)::numeric,
    -- Work on a week off or holiday, paid on top.
    coalesce(case when d.off_kind is null or d.first_in is null then 0 when d.unit = 'hours' then coalesce(d.worked_minutes, 0) / 60.0 * p_k / d.day_hours
      when d.state = 'present' then p_k when d.state in ('half_day', 'missing_out') then p_k / 2 else 0 end, 0)::numeric
  from d cross join leave_rule l order by d.day
$$;
revoke all on function attendance.slip_days(uuid, uuid, date, numeric) from public, anon, authenticated;

do $patch$
declare body text := replace(pg_get_functiondef('attendance.slip(uuid,uuid,date)'::regprocedure), E'\r', ''); a int; b int;
begin
  -- The count of days: everything from its select to the end of its from.
  a := strpos(body, E'  select\n    coalesce(sum(case\n'); b := strpos(body, E'  v_present := round(c.present, 2);');
  if a = 0 or b < a then raise exception '0675: attendance.slip changed'; end if;
  body := left(body, a - 1) || $n$  select coalesce(sum(r.paid), 0) as present, coalesce(sum(r.extra), 0) as extra,
    count(*) filter (where r.status in ('upcoming', 'not_yet', 'working')) as open_days,
    count(*) filter (where r.late) as late, count(*) filter (where r.status = 'absent') as absent, count(*) filter (where r.status in ('leave', 'half_leave')) as leave,
    count(*) filter (where r.status = 'missing_out') as missing_out, count(*) filter (where r.status = 'no_record') as no_record,
    count(*) filter (where r.status in ('before_start', 'no_data')) as no_data, count(*) filter (where r.status = 'not_joined') as not_joined,
    count(*) filter (where r.status in ('week_off', 'holiday')) as off_days, count(*) filter (where r.first_in is not null) as attended,
    -- Something was recorded about this person in the month.
    count(*) filter (where r.first_in is not null or r.status in ('on_duty', 'leave', 'half_leave', 'no_record')) as recorded, coalesce(sum(r.worked_minutes), 0) as minutes
    into c from attendance.slip_days(p_tenant, p_user, v_from, k) r;
$n$ || substr(body, b);
  execute body;
end $patch$;
select pg_temp.patch_0675('attendance.slip(uuid,uuid,date)', $o$if c.no_record > 0 then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) without a check-in record count as present (before attendance started, or no check-in needed).'); end if;$o$,
  $n$if c.no_record > 0 then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) are paid without a check-in, because this person does not have to check in.'); end if;
  if c.no_data > 0 then v_notes := v_notes || to_jsonb(c.no_data || ' day(s) without attendance records are not paid.'); end if;$n$);
select pg_temp.patch_0675('attendance.slip(uuid,uuid,date)', $o$'ready', pp.monthly_gross is not null,$o$, $n$'ready', pp.monthly_gross is not null and c.recorded > 0, 'salary_set', pp.monthly_gross is not null, 'has_attendance', c.recorded > 0,$n$);
select pg_temp.patch_0675('attendance.slip(uuid,uuid,date)', $o$'no_record', c.no_record, 'not_joined'$o$, $n$'no_record', c.no_record, 'no_data', c.no_data, 'attended', c.attended, 'not_joined'$n$);

select pg_temp.patch_0675('public.attendance_salary_publish(date,uuid[])', $o$'approved_by', (select letterhead ->> 'approved_by' from attendance.pay_settings where tenant_id = a.tenant_id));$o$,
  $n$'approved_by', (select letterhead ->> 'approved_by' from attendance.pay_settings where tenant_id = a.tenant_id));
    if not (v_slip ->> 'has_attendance')::boolean then
      raise exception '% has no attendance in %, so there is no salary to publish', v_slip ->> 'name', to_char(v_month, 'FMMonth YYYY') using errcode = '22023';
    end if;$n$);

-- The days behind one salary, for whoever sees that salary.
create function public.attendance_salary_days(p_user uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(); v_month date := date_trunc('month', p_month)::date; v_slip jsonb;
begin
  perform public.assert_feature_enabled('attendance.salary.calculation');
  if p_user is null or attendance.salary_level(a.id, p_user) < 1 then raise exception 'Salary is not available to you' using errcode = '42501'; end if;
  if v_month is null or v_month > date_trunc('month', attendance.today()) then raise exception 'Choose this month or an earlier one' using errcode = '22023'; end if;
  v_slip := attendance.slip(a.tenant_id, p_user, v_month);
  return coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'status', d.status, 'off', d.off_kind, 'in', d.first_in, 'out', d.last_out, 'minutes', d.worked_minutes,
      'late', d.late, 'paid', round(d.paid, 2), 'extra', round(d.extra, 2)) order by d.day)
    from attendance.slip_days(a.tenant_id, p_user, v_month, case when v_slip ->> 'unit' = 'hours' then (v_slip ->> 'full_day_hours')::numeric else 1 end) d), '[]'::jsonb);
end $$;
revoke all on function public.attendance_salary_days(uuid, date) from public, anon;
grant execute on function public.attendance_salary_days(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. The rules
-- ---------------------------------------------------------------------------------------------
create function attendance.require_rules() returns public.user_profiles language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.require('attendance.manage');
begin
  if not public.has_permission('attendance.rules') then raise exception 'The attendance rules are not available to you' using errcode = '42501'; end if;
  return a;
end $$;
revoke all on function attendance.require_rules() from public, anon, authenticated;
select pg_temp.patch_0675(f, $o$attendance.require('attendance.manage')$o$, 'attendance.require_rules()') from unnest(array['public.attendance_settings_save(jsonb)', 'public.attendance_start_save(date)',
  'public.attendance_lock_save(boolean)', 'public.attendance_face_mode_save(text)', 'public.attendance_coordinators_save(boolean)', 'public.attendance_skip_save(uuid,uuid)', 'public.attendance_skip_remove(uuid)',
  'public.attendance_check_in_rule()']) f;
select pg_temp.patch_0675('public.attendance_home()', $o$'manage', public.has_permission('attendance.manage'),$o$,
  $n$'manage', public.has_permission('attendance.manage'), 'rules', public.has_permission('attendance.manage') and public.has_permission('attendance.rules'),$n$);

-- The parts of Developer Mode, with Salary > Calculation.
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
