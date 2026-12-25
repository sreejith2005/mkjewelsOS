-- 0629: anytime duties in the everyday task list (owner 2026-12-25, docs/TASK_COUNTS.md "Anytime duties").
--
-- Anytime duties (As Required / As Needed schedules, 0293) sat in a closed "Anytime duties" dropdown that nobody opened.
-- They now show in the same Tasks list, after every dated task, tagged "Anytime", with "Do it today". The owner's rule:
-- an anytime duty is done only when it is needed that day; doing it counts, not doing it never counts and is never late.
--
--   * task_instances.anytime: a duty the employee chose to do today (start_on_demand_task_with_audit by the doer
--     themselves). A duty a manager enforces with "Assign now" stays ordinary work with its deadline.
--   * Counting (performance_work_rows_v2, the one rule of 0618): an anytime task counts only once completed; until then
--     it is left out ("anytime_not_done"), so it is never Remaining or Overdue. Task Control says the same.
--   * Tasks list (task_workspace_page): open anytime tasks come last and are never in the Overdue bucket; one not
--     finished by the end of its day is not listed the next day.
--   * No due-soon or overdue reminders for anytime tasks.
--   * Every night (00:10 India) an anytime task not finished on its day is closed quietly (deleted_at, audited per
--     tenant), so no other screen shows it as late. The duty itself comes back every day.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0629: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Which tasks are anytime -----------------------------------------------------------------------------------------
alter table public.task_instances add column anytime boolean not null default false;
-- task_instances_live is "select *" frozen at its creation: recreate it so row(ti.*)::task_instances keeps working (0293's pattern).
create or replace view public.task_instances_live with (security_invoker=true) as
  select * from public.task_instances where deleted_at is null;
comment on column public.task_instances.anytime is 'Migration 0629: an anytime duty the doer chose to do today. Counts only when completed; never overdue.';

-- Open duties already started by the doer themselves (a manager's "Assign now" is created by someone who is not its
-- doer). Deleted tasks and tasks of a deleted schedule cannot be changed (guard_task_lifecycle_and_import_proof), and a
-- finished duty counts either way, so only open, live rows are marked.
update public.task_instances t set anytime = true
 where t.on_demand and t.deleted_at is null and t.status not in ('completed', 'rejected')
   and not exists (select 1 from public.task_templates tt where tt.id = t.task_template_id and tt.deleted_at is not null)
   and exists (select 1 from public.task_assignees a where a.task_instance_id = t.id and a.user_profile_id = t.created_by and a.role_at_task = 'doer');

create index task_instances_anytime_open on public.task_instances (tenant_id, scheduled_date)
  where anytime and deleted_at is null and status not in ('completed', 'rejected');

select pg_temp.swap('public.start_on_demand_task_with_audit(uuid)',
$o$requires_form,form_template_id,source,created_by,buddy_assignment_allowed,on_demand)$o$,
$n$requires_form,form_template_id,source,created_by,buddy_assignment_allowed,on_demand,anytime)$n$);
select pg_temp.swap('public.start_on_demand_task_with_audit(uuid)',
$o$'checklist',v_actor.id,v_template.buddy_assignment_allowed,true)$o$,
$n$'checklist',v_actor.id,v_template.buddy_assignment_allowed,true,v_self)$n$);

-- "Continue" opens today's anytime task, never one left from an earlier day.
select pg_temp.swap('public.get_my_on_demand_duties()',
$o$and i.on_demand and i.status not in ('completed','rejected') and i.deleted_at is null$o$,
$n$and i.on_demand and i.status not in ('completed','rejected') and i.deleted_at is null and (not i.anytime or i.scheduled_date=v_today)$n$, 2);

-- Today's anytime tasks of each duty, so the list can tag them "Anytime" (a manager's "Assign now" is not tagged).
select pg_temp.swap('public.get_my_on_demand_duties()',
$o$      'open_task_id',(select i.id from task_instances i$o$,
$n$      'anytime_task_ids',(select coalesce(jsonb_agg(i.id order by i.created_at,i.id),'[]'::jsonb) from task_instances i join task_assignees a on a.task_instance_id=i.id
        and a.user_profile_id=v_actor.id and a.role_at_task='doer'
        where i.task_template_id=t.id and i.anytime and i.scheduled_date=v_today and i.deleted_at is null),
      'open_task_id',(select i.id from task_instances i$n$);

-- 2. Counted only when done ---------------------------------------------------------------------------------------------
select pg_temp.swap('public.performance_work_rows_v2(uuid,timestamp with time zone,timestamp with time zone,uuid,uuid,uuid,uuid,text,boolean,boolean,text,uuid,text)',
$o$      case when t.status::text='rejected' then 'rejected' end excl$o$,
$n$      case when t.status::text='rejected' then 'rejected' when t.anytime and t.status::text<>'completed' then 'anytime_not_done' end excl$n$);

select pg_temp.swap('public.get_task_evidence_workspace(jsonb)',
$o$    select t.*,case when t.id in (select c.work_id from canon c) then null when t.status='rejected' then 'rejected'$o$,
$n$    select t.*,case when t.id in (select c.work_id from canon c) then null when t.status='rejected' then 'rejected'
        when t.anytime and t.status<>'completed' then 'anytime_not_done'$n$);

-- 3. Last in the list, never overdue, gone the next day -------------------------------------------------------------------
select pg_temp.swap('public.task_workspace_page(jsonb,integer,integer)',
$o$x.is_active and x.role_at_task='doer') coverage
  from task_instances t where t.tenant_id=a.tenant_id and t.deleted_at is null$o$,
$n$x.is_active and x.role_at_task='doer') coverage,
   t.anytime and t.status not in ('completed','rejected') anytime_open
  from task_instances t where t.tenant_id=a.tenant_id and t.deleted_at is null
   and not (t.anytime and t.status not in ('completed','rejected') and t.scheduled_date<(now() at time zone 'Asia/Kolkata')::date)$n$);
select pg_temp.swap('public.task_workspace_page(jsonb,integer,integer)',
$o$   a.id=any(s.assigned_to) assigned,false watched,false coverage$o$,
$n$   a.id=any(s.assigned_to) assigned,false watched,false coverage,false anytime_open$n$);
select pg_temp.swap('public.task_workspace_page(jsonb,integer,integer)',
$o$'fms',s.user_profile_id=a.id,false,false$o$,
$n$'fms',s.user_profile_id=a.id,false,false,false$n$);
select pg_temp.swap('public.task_workspace_page(jsonb,integer,integer)',
$o$when status='overdue' or deadline<now() then 'overdue'$o$,
$n$when not anytime_open and (status='overdue' or deadline<now()) then 'overdue'$n$);
select pg_temp.swap('public.task_workspace_page(jsonb,integer,integer)',
$o$  select *,row_number() over(order by
   case when mode='board' and status_filter='completed' then deadline end desc nulls last,$o$,
$n$  select *,row_number() over(order by
   case when mode='board' and status_filter<>'completed' then anytime_open::int end asc nulls first,
   case when mode='board' and status_filter='completed' then deadline end desc nulls last,$n$);

-- 4. No reminders for anytime tasks ------------------------------------------------------------------------------------
select pg_temp.swap('public.detect_task_reminders(timestamp with time zone,integer)',
$o$and t.deleted_at is null and t.task_type<>'fms'$o$,
$n$and t.deleted_at is null and t.task_type<>'fms' and not t.anytime$n$, 4);

-- 5. Closed quietly after their day -------------------------------------------------------------------------------------
create function public.close_lapsed_anytime_tasks() returns integer
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_count integer := 0; v_row record;
begin
  for v_row in
    with closed as (
      update task_instances t set deleted_at = now(), updated_at = now()
       where t.anytime and t.deleted_at is null and t.status not in ('completed', 'rejected') and t.scheduled_date < v_today
      returning t.tenant_id, t.id)
    select tenant_id, count(*)::int n, jsonb_agg(id) ids from closed group by tenant_id
  loop
    v_count := v_count + v_row.n;
    insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_row.tenant_id, null, 'task_anytime_lapsed', 'tasks', null, jsonb_build_object('tasks', v_row.n, 'task_ids', v_row.ids, 'before', v_today));
  end loop;
  return v_count;
end $$;
revoke all on function public.close_lapsed_anytime_tasks() from public, anon, authenticated;
comment on function public.close_lapsed_anytime_tasks() is 'Migration 0629: closes anytime tasks not finished on their day (nightly, 00:10 India).';

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tasks-close-lapsed-anytime', '40 18 * * *', 'set statement_timeout = ''60s''; select public.close_lapsed_anytime_tasks();');
  end if;
end $$;
