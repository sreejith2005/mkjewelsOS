-- JewelOS notifications: READ-ONLY production readiness check.
-- Run by the owner in the Supabase SQL editor of jewelos-prod (yimafxhuwgfhvzczqqdd).
-- Every statement is a SELECT. It changes nothing, and it returns counts only:
-- no names, titles, phone numbers, tokens or message bodies.
--
-- Why: no migration schedules the notification outbox, and migration 0067 calls it
-- "optional". If it never ran, notification_events holds a backlog that the new
-- scheduler would otherwise deliver all at once. These counts decide the activation
-- (backfill) policy before anything is switched on.

-- 1. Latest applied migrations (the next file number must be above all of these).
select version, name from supabase_migrations.schema_migrations order by version desc limit 8;

-- 2. Scheduled jobs that exist today (is anything already calling the outbox?).
select jobname, schedule, active, left(command, 80) as command_start
from cron.job order by jobname;

-- 3. Recent outcome of the Process Coordinator minute job (healthy = succeeded every minute).
select status, count(*) as runs, max(start_time) as last_run
from cron.job_run_details d join cron.job j on j.jobid = d.jobid
where j.jobname = 'pc-supervision-minute' and d.start_time > now() - interval '1 day'
group by status;

-- 4. Event backlog by status and age.
select status, count(*) as events, min(occurred_at) as oldest, max(occurred_at) as newest
from notification_events group by status order by status;

-- 5. Pending events by type (what a newly started worker would process first).
select event_type, source_module, count(*) as pending
from notification_events where status in ('pending', 'processing')
group by event_type, source_module order by pending desc;

-- 6. Delivery states by channel.
select channel, state, count(*) as deliveries from notification_deliveries
group by channel, state order by channel, state;

-- 7. Inbox rows written in the last 7 days, by event type and whether they came
--    through the outbox (delivery_id set) or a direct trigger insert.
select event_type, (delivery_id is not null) as via_outbox, count(*) as rows
from notifications where created_at > now() - interval '7 days'
group by event_type, via_outbox order by rows desc;

-- 8. Duplicate assignment alerts: the same person and task with more than one
--    assignment alert inside one minute (expected > 0 if both triggers fire).
select count(*) as duplicate_groups from (
  select user_profile_id, source_record_id, date_trunc('minute', created_at)
  from notifications
  where event_type in ('task_assigned', 'task_delegated') and created_at > now() - interval '30 days'
  group by 1, 2, 3 having count(*) > 1) d;

-- 9. Assignment triggers actually attached to task_assignees.
select tgname, tgenabled from pg_trigger
where tgrelid = 'public.task_assignees'::regclass and not tgisinternal order by tgname;

-- 10. Open-work volume the reminder engine would see (counts only).
select
  count(*) filter (where d < now()) as open_overdue,
  count(*) filter (where d < now() - interval '1 day') as open_overdue_more_than_1_day,
  count(*) filter (where d >= now() and (d at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date) as due_later_today,
  count(*) filter (where d >= now() and d < now() + interval '7 days') as due_next_7_days
from (
  select coalesce(t.revised_datetime, t.due_datetime, t.planned_datetime) as d
  from task_instances t
  where t.deleted_at is null and t.status::text not in ('completed', 'rejected', 'cancelled')
) x;

-- 11. Supervision settings (are automatic Process Coordinator reminders on?).
select auto_reminders_enabled, remind_before_minutes, remind_when_overdue, repeat_every_hours
from supervision_settings;

-- 12. Is the inbox table published to Realtime? The web inbox subscribes to postgres_changes on
--     notifications, but no migration adds it to the publication (it may have been added in the dashboard).
select pubname, tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename in ('notifications', 'tenant_realtime_events');
