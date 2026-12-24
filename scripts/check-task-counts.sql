-- Why do two screens show different task counts for one person? (docs/TASK_COUNTS.md)
-- READ ONLY. Works before and after migration 0618: it reads the tables, not the counting functions, so it
-- also checks those functions independently. Run it whole in the Supabase SQL editor.
--
-- Fill in the four values below. Find the person's id first; never match on a name alone:
--   select id, employee_name, employee_code, status from public.user_profiles where employee_name ilike '%name%';
set transaction read only;
with input as (
  select '00000000-0000-0000-0000-000000000000'::uuid as person_id, -- user_profiles.id
         date '2026-11-25' as from_day,                              -- first day of the period, India time
         date '2026-12-24' as to_day,                                -- last day of the period, India time
         ''::text as search                                          -- the search box, empty for none
), me as (
  select u.id, u.employee_name, u.tenant_id, i.from_day, i.to_day, lower(btrim(i.search)) as search,
    i.from_day::timestamp at time zone 'Asia/Kolkata' as from_at, (i.to_day + 1)::timestamp at time zone 'Asia/Kolkata' as to_at,
    (now() at time zone 'Asia/Kolkata')::date as today,
    concat_ws(' ', u.employee_name, d.name) as person_text,
    public.task_statistics_start(u.tenant_id) as statistics_start
  from input i join public.user_profiles u on u.id = i.person_id left join public.departments d on d.id = u.department_id
), work as (
  -- Every task this person was ever put on, one row per task, with the reason it is not counted.
  select 'task' as kind, t.id as work_id, t.title, t.status::text as status, t.planned_datetime as planned,
    coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as due, t.actual_datetime as done,
    case when t.deleted_at is not null then 'deleted task'
      when not bool_or(a.is_active) then 'moved to someone else'
      when not bool_or(a.is_active and coalesce(a.role_at_task::text, 'doer') = 'doer') then 'only watching or supervising'
      when t.task_type::text = 'fms' and exists (select 1 from public.fms_instance_stages m where m.id in (t.id, t.source_ref_id)) then 'copy of an FMS step'
      when t.status::text = 'rejected' then 'rejected' end as excluded,
    me.search = '' or strpos(lower(concat_ws(' ', t.title, t.description, me.person_text)), me.search) > 0 as found
  from me join public.task_assignees a on a.user_profile_id = me.id join public.task_instances t on t.id = a.task_instance_id
  group by t.id, me.search, me.person_text
  union all
  -- Every FMS step this person is on.
  select 'fms', v.id, concat(f.name, ' · ', s.name, ' · ', r.reference_number), v.status::text, v.planned_datetime, v.planned_datetime, v.actual_datetime,
    case when s.step_type::text not in ('task', 'approval', 'form') then 'not work (automatic step)'
      when v.outcome = 'condition_skipped' then 'skipped' when v.outcome = 'workflow_closed' then 'stopped'
      when v.status::text = 'rejected' then 'rejected'
      when r.status::text = 'cancelled' and v.status::text <> 'completed' then 'cancelled run'
      when v.status::text = 'completed' and coalesce(v.actual_datetime, '-infinity') < me.statistics_start then 'finished before statistics were reset' end,
    me.search = '' or strpos(lower(concat_ws(' ', f.name, s.name, r.reference_number, r.title, me.person_text)), me.search) > 0
  from me join public.fms_instance_stages v on me.id = any (v.assigned_to)
  join public.fms_instances r on r.id = v.fms_instance_id join public.fms_flows f on f.id = r.fms_flow_id join public.fms_stages s on s.id = v.fms_stage_id
), w as (
  select work.*, work.status = 'completed' as finished, work.status not in ('completed', 'rejected') as open,
    due >= from_at and due < to_at as due_in_period, planned >= from_at and planned < to_at as planned_in_period, me.today, me.to_day
  from work, me
), counted as (select * from w where excluded is null and found),
rules(sort, screen, rule) as (values
  (1, 'New: every screen, this period', 'tasks and FMS steps due in the period'),
  (2, 'New: every screen, All time (Home > Overall)', 'tasks and FMS steps, no dates'),
  (3, 'Old: Task Control > Overview tiles', 'tasks only, planned in the period, no FMS'),
  (4, 'Old: Task Control > People and branch', 'tasks and FMS due in the period, FMS copies twice, search ignored'),
  (5, 'Old: person report > Overall', '300 days back to 65 ahead, FMS copies twice, search ignored')
), sets as (
  select 1 as sort, kind, work_id, finished, open, due from counted where due_in_period
  union all select 2, kind, work_id, finished, open, due from counted
  union all select 3, kind, work_id, finished, open, due from w where kind = 'task' and planned_in_period and found and coalesce(excluded, '') in ('')
  union all select 4, kind, work_id, finished, open, due from w where due_in_period and coalesce(excluded, 'copy of an FMS step') = 'copy of an FMS step'
  union all select 5, kind, work_id, finished, open, due from w where coalesce(excluded, 'copy of an FMS step') = 'copy of an FMS step'
    and due >= (today - 300)::timestamp at time zone 'Asia/Kolkata' and due < (today + 66)::timestamp at time zone 'Asia/Kolkata'
), report as (
  select 1 as part, r.sort::numeric as sort, r.screen as line, r.rule as detail,
    count(s.work_id) as total, count(*) filter (where s.finished) as done, count(*) filter (where s.open) as still_open,
    count(*) filter (where s.open and s.due < now()) as overdue, count(*) filter (where s.kind = 'task') as tasks, count(*) filter (where s.kind = 'fms') as fms_steps
  from rules r left join sets s using (sort) group by r.sort, r.screen, r.rule
  union all
  -- What sits between the period figure and All time, and what is never counted.
  select 2, min(x.sort), x.line, x.detail, count(*), count(*) filter (where finished), count(*) filter (where open),
    count(*) filter (where open and due < now()), count(*) filter (where kind = 'task'), count(*) filter (where kind = 'fms')
  from (
    select w.*, case when excluded is not null then 3 when not found then 2 when due is null then 1.3 when due < me.from_at then 1.1 when due >= me.to_at then 1.2 end as sort,
      case when excluded is not null then 'Never counted' when not found then 'Left out by the search' else 'All time only' end as line,
      case when excluded is not null then excluded when not found then 'does not match' when due is null then 'no due date' when due < me.from_at then 'due before the period' when due >= me.to_at then 'due after the period' end as detail
    from w, me
  ) x where x.detail is not null group by x.line, x.detail
)
select (select employee_name from me) as person, line, detail, total, done, still_open, overdue, tasks, fms_steps
from report order by part, sort, detail;
