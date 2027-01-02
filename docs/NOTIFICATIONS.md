# Notifications and task reminders

Status, design and runbook for the notification pipeline. Phase 1 (migration 0514, provisional number)
covers Tasks: one canonical assignment alert, backend task reminders, and outbox reliability fixes.
Android phone alerts (section 6, phase 3) and coordinator reminders with email and browser alerts (phase 6) are built; other modules are later phases. Nothing in this
document is live until the steps in section 4 are carried out on production.

## 1. How it works

```text
task / FMS / form / PC change ──trigger──► notification_events ──process_notification_events──► notification_deliveries
                                                 ▲                                                       │ in_app: deliver_in_app_notifications (SQL)
pg_cron "notification-minute" ──► notification_minute_job()                                               │ push/email/...: Edge worker (later phase)
      recover leases → detect_task_reminders → process events → deliver in-app                           ▼
                                                                                                    notifications (inbox, one row per event + person)
```

- **One pipeline.** Every alert is a `notification_events` row with a stable `idempotency_key`; rules and
  templates turn it into per-channel deliveries; the inbox (`notifications`) holds one row per event and
  person (`idx_notifications_event_recipient`), however many rules match or the worker runs.
- **Human assignment alerts enter the inbox immediately.** `emit_task_notification_event` writes the inbox row in the
  assigning transaction and records a *processed* canonical event, so the outbox never adds a second row. Automatically created recurring tasks are announced at their start.
- **Reminders are backend-only.** `detect_task_reminders` runs in the minute job. No browser, WebView or
  employee activity is involved; nobody has to be logged in.
- **No network call in a task transaction.** In-app delivery is SQL. Provider calls (push) happen only in
  the Edge worker, after commit.

### Task reminder rules (`detect_task_reminders`)

| Reminder | When | Recipient | Once per |
|---|---|---|---|
| Morning summary (`task_due_today`) | At/after `due_today_local_time` IST (default 11:00), during alert hours | Each doer with open tasks due today | person + IST date |
| Due soon (`task_due_soon`) | Deadline within 30 minutes, after the task starts | Each doer still holding the work | task + deadline revision + doer |
| Overdue (`task_overdue`) | At the effective deadline, with tolerance for the minute job, on the same day | Each doer still holding the work | task + deadline revision + doer |
| Escalation to PC (`task_overdue_escalation`, opt-in) | Overdue ≥ 30 min | The doer's current Process Coordinator (`work_supervisions`) | task + revision + doer + PC |
| Escalation to creator (opt-in) | Overdue ≥ 2 h | Task creator (if not the doer) | task + revision + doer + creator |

- Deadline = `coalesce(revised_datetime, due_datetime, planned_datetime)` (same as `task_effective_due_datetime`).
- Open work = status `pending`, `in_progress` or `overdue`, not deleted, not an FMS mirror (`task_type <> 'fms'`;
  FMS keeps `fms_sla_breached`). `in_review`, `blocked`, `rejected`, `completed` get no doer reminder.
- Per doer: an inactive assignment, or `task_assignees.completed_at` set, stops that doer's reminders;
  other doers continue.
- Deadline lifecycle: `task_deadline_revisions` counts every change of the deadline, so a deadline moved
  and later moved back gets new reminders, and anything queued for an older revision is cancelled.
- A due-soon reminder is skipped if the person got the assignment alert inside the window; that alert
  already says "New task due in N minutes" or "New task (already overdue)".
- Activation: deadlines before `reminders_active_from` are never reminded one by one (they appear in the
  morning summary if the task has started and is still due today).
- Every delivery is re-checked just before it is written (`notification_delivery_still_relevant`):
  task still open, same deadline revision, recipient still the doer and still active, tenant not paused.

### Policies and switches (`notification_policies`, per tenant, default all off)

Saved only through `save_notification_policy_v1` (needs `notifications.manage`, audited as
`notification_policy_updated`). UI: Notifications › **Reminders**.

| Switch | Effect |
|---|---|
| `task_reminders_enabled` | Master switch for task reminders; turning it on sets `reminders_active_from = now()` |
| `due_today_enabled`, `due_soon_enabled`, `overdue_enabled` | Individual reminders |
| `escalations_enabled` | PC then creator escalations (default off, matches PC auto-reminder opt-in) |
| `delivery_paused` | **Emergency stop**: no new reminders, queued reminders are cancelled at delivery. Tasks untouched |
| `native_push_enabled`, `browser_push_enabled` | Reserved for the push phases; the RPC refuses them today |

Where task reminders are on, the Process Coordinator automatic reminders (`pc_send_auto_reminders`) skip
Tasks and keep only FMS steps, so a doer is never reminded twice for the same task.

## 2. Defects fixed in 0514 (root causes)

1. **Duplicate assignment alerts.** `trg_notify_task_assignment` (0058/0084) and
   `task_assignment_notification_event` (0011/0067/0084/0293/0369) both inserted an inbox row for the same
   assignment. The legacy trigger also ignored the 0293 on-demand self-assignment suppression. Now one
   trigger handles insert and reactivation, re-reads the persisted row after coverage, and keeps bulk and
   on-demand suppression. `notify_task_assignment()` stays defined but is no longer attached.
2. **Scheduled-event starvation.** 0100's `detect_scheduled_notification_events` took the oldest N overdue
   rows *before* deduplication, so the same alerted rows filled every batch. Task reminders now anti-join
   `notification_reminder_occurrences` before the limit, inside a bounded time window; FMS SLA rows anti-join
   their existing event key before the limit.
3. **Cross-department recipients dropped.** `resolve_notification_recipients` applied the event's branch
   and department filter to people the event names (doers, creator, reviewer). Named participants are now
   accepted within the tenant; role audiences (manager, branch manager, department head, role) stay scoped.
   Inactive, resigned, login-disabled and non-active accounts are always excluded.
4. **Non-in-app success treated as failure.** `finish_notification_delivery` handled success only for
   `in_app`; any other channel fell into retry/failure. Success is now recorded for every channel, with
   `provider_accepted_at` kept apart from `provider_receipt_at` (acceptance ≠ seen).
5. **Stuck work.** A delivery whose lease expired on its last attempt was never claimable again and stayed
   `processing` forever. `recover_notification_work` fails it (`lease_expired`) and re-queues stalled events.
   `finish_notification_delivery` now takes `p_worker_id` (fencing): a worker whose lease was taken over
   cannot finish the newer claim. Retries use exponential backoff with jitter.
6. **Bell unread count.** The bell sliced five rows before counting unread. It now asks the server for the
   full unread count.
7. **Outbox never scheduled.** No migration schedules `process-notification-outbox`, and 0067 calls it
   optional. Events produced by `enqueue_notification_event` (PC reminders, task overdue, forms, FMS) may
   never have reached anyone. The new minute job is pure SQL and is scheduled explicitly by the owner.

Known gaps (not in phase 1): reviewer reminders for `in_review` work; "deadline revised", "reassigned",
"approved/rejected", "reopened" task events; inbox categories, search and mark-unread UI; notification
settings per employee; push (section 6).

## 3. Local validation

```powershell
supabase.cmd test db supabase/tests/0514_notification_reliability.test.sql
supabase.cmd test db   # full suite; compare failures with the baseline in the PR
pnpm.cmd --filter @jewelos/core test
pnpm.cmd --filter web test
```

The 0514 suite drives the reminder engine with a simulated clock (`detect_task_reminders(p_now, ...)`), so
boundaries are tested without waiting.

Local volume check (synthetic, one tenant, 200 doers, 34,000 tasks of which 9,000 are open, Docker
Postgres on a desktop; figures are indicative, not production timings):

| Step | Time |
|---|---|
| `detect_task_reminders`, first run that creates 360 overdue, 168 morning and 330 escalation reminders | about 0.3-1.4 s |
| `detect_task_reminders`, steady state with every kind switched on (nothing new to send: the every-minute cost) | about 45-70 ms |
| Overdue candidate scan | range scan on `idx_task_instances_effective_due`, about 19 ms |
| 2,000 assignments, all triggers (inbox row plus processed event) vs. notification trigger disabled | 23-37 s vs. 8.5-13 s, about 5-12 ms extra per assignment |

The reminder queries write the deadline as `coalesce(revised_datetime,due_datetime,planned_datetime)`
rather than calling `task_effective_due_datetime()`. The function pins `search_path`, so Postgres never
inlines it and the index could not be used. The escalation query materializes the late work first. Without
that, the planner re-ran the task/assignee join once per profile, which took 30 s at this volume. The
morning summary records `due_today_swept_on`, so it runs once a day rather than every minute.

## 4. Production activation runbook (owner, in this order)

Follow `PRODUCTION_SWITCH_PLAYBOOK.md` for every step. Hosted project: `jewelos-prod` (`yimafxhuwgfhvzczqqdd`).

1. **Read-only check.** Run `scripts/notifications/production-readiness-check.sql` in the SQL editor and
   share the counts. It decides the migration number (ledger), whether an outbox job already exists, the
   size of the event backlog, and whether `notifications` is in the realtime publication.
2. **Renumber if needed**, review the dry-run, apply the migration (`supabase.cmd db push --linked`).
   Effect on apply: assignment alerts become single and link to the exact task; nothing else changes for
   employees (policies off, job not scheduled).
3. **Deploy the web app** (Vercel) so administrators see Notifications › Reminders and the bell count fix.
4. **Start the job** (SQL editor, runs as `postgres`): `select public.schedule_notification_jobs();`
   It records `processing_from = now()`: events older than that are never processed by the job.
5. Notifications › Reminders › **Reminder service** must show "Running every minute" within two minutes.
   If it shows a backlog, press **Close old events** (audited) after reviewing the count.
6. **Dry run**, then **Switch reminders on** for the pilot. Watch the inbox of two pilot employees for a
   day: one morning summary, one due-soon and one overdue per task, nothing for completed work.
7. Escalations only after management approves: tick **Overdue escalation**.

### Emergency stop and rollback

| Situation | Action | Effect |
|---|---|---|
| Too many / wrong reminders | Notifications › Reminders › **Pause all reminders** | Nothing new is created or delivered; tasks and history untouched |
| Reminders not wanted | **Switch reminders off** | Same, and the activation moment resets on the next switch-on |
| Job misbehaving | `select public.unschedule_notification_jobs();` (SQL editor) | The minute job stops; assignment alerts still work (they are transactional) |

No rollback step deletes notifications, events or tasks. The migration is forward-only; reverting
behaviour is done with the switches above, or with a new forward migration.

## 5. Monitoring

`get_notification_health_v1()` (Reminders tab): scheduled or not, last successful run, **Stopped** when no
successful run for 5 minutes, pending events and oldest age, backlog before the scheduler, failed events,
delivery counts by channel and state. Heartbeats are in `notification_worker_runs` (7 days kept).
A stopped scheduler cannot alert about itself: add an external uptime check that calls a read-only
endpoint, or check the Reminders tab daily during the pilot.

## 6. Later phases (not built yet)

Each phase is a separate change with its own tests and owner approval.

### Phase 3: Android phone alerts without Firebase (built, migration 0600, owner decision 2026-12-22)

The owner chose Supabase only: no Firebase, no FCM, no Expo push account. The Android app therefore asks JewelOS
for new notifications itself.

- **Registration.** After sign-in the page (inside the app, bridge version 4) asks the app for its installation id,
  calls `register_push_device_v1(installation)` as the signed-in person, and hands the app the returned device id and
  secret over the calls bridge (`alerts.register`). The server stores only the secret's SHA-256 (`push_devices`, no
  direct table access); one installation = one active person, so a new sign-in replaces the previous one. Sign-out
  calls `unregister_push_device_v1` and `alerts.unregister`. The app never holds the person's session.
- **Delivery.** `pull_push_notifications_v1(device, secret)` (granted to the public key; refused for a wrong secret,
  a revoked device or an inactive account) returns up to 20 unread notifications created since the last pull, once
  each; a pull within 20 seconds of the last gets nothing. A foreground service (`AlertsService`, type
  `specialUse`, quiet notification "JewelOS is on" since app 6, which also hands over calls: `docs/CALLING.md`) pulls every minute; an inexact alarm every 15 minutes, a
  phone restart and an app update (`AlertsReceiver`) pull and start it again. Each notification shows in the
  channel *JewelOS alerts* (high); tapping it opens its page through `jewelos://`.
- **Live sale alerts** (`live_sale_alert`, migration 0683, Store Intelligence). Sent to phones and browsers at any hour, because they
  are only useful while the customer is there, and never later than 15 minutes (`notification_live_items`, with a cursor of its own,
  `live_until`, so that an alert at night does not skip what waits for the morning). Browsers get them at once:
  `recording_live_notify` calls `notification-sender` itself (`notification_sender_kick`). The Android app up to 1.0.32 asks with
  `pull_push_notifications_v2`, whose answer says when to ask again: every 10 seconds while a chat this person would be told
  about goes on, else every minute. Meanwhile the app keeps the processor awake; the alert has its own channel, *Live sale alerts*.
- **The open line (0686, app 1.0.33).** Everything runs on Supabase; there is no Firebase. While such a chat goes on the app also keeps one connection to
  Supabase Realtime open (`LiveLine.kt`), on a channel whose name is 64 random characters that only this phone is told (`push_devices.live_topic`). When an
  alert is made, changed or answered, `recording_live_knock` sends an **empty** message there; the phone then asks `pull_push_notifications_v3` with its own secret, which returns
  all open alerts of each chat as one group. So nothing about a customer goes over the channel. The question every 10 seconds stays, for a broken line.
  `LiveNotices.kt` shows one notice for each chat, renews it, and removes it when somebody goes. **I'm going** answers from the notice
  (`push_live_going`), as **Step in** does on the page. `push_live_shown` records when a phone showed it: Settings > Live gives the middle and the slowest twentieth.
  Kinds in `recorder_config.live_quiet_kinds` stay on the page. Realtime must allow public channels (Supabase > Realtime > Settings; on by default), else only the 10-second question works.
- **Limits.** Without Google push, a sleeping phone (Doze) delays checks to Android's maintenance windows; some phone
  makers stop background apps unless JewelOS is allowed to run without battery limits (asked when the app starts:
  **Keep JewelOS running**; app 6 also opens the maker's own list, **One more switch**). Typical delay: about a minute while the phone is in use.
- **Owner steps.** Apply 0600; publish the next APK with `scripts/release-mobile.ps1`; on each phone open the new app
  once, sign in and allow notifications.

**On for everyone (owner, 2026-12-23).** There is no switch in Notifications or on Home. `PhoneAlertsPrompt` registers
the device when JewelOS starts and asks only for what the phone or browser itself still needs: one press for the
browser's own permission question, or the Android setting, opened directly. No code can grant that permission for a
person.

### Phase 6: Process Coordinator reminders, email and browser alerts (built, migration 0603, owner request 2026-12-23)

When a coordinator presses the reminder bell (`pc_record_activity_v1`, action `reminder`):

| Where | How | When |
|---|---|---|
| Notifications | `pc_deliver_reminder` writes the inbox row and an already processed event in the same transaction | At once; does not need the minute job |
| Phone, Android app | The app pulls the new inbox row (0600) | About a minute |
| Phone, iPhone and browsers | Web push from `notification-sender` for every new unread notification, once per browser | About a minute |
| Home | `get_my_pc_reminders_v1`: the person's reminders on work that is still open and theirs | At once; leaves when the work is done |
| Email | One `notification_deliveries` row (channel `email`, no rule), sent by `notification-sender` | About a minute |

- **Email.** To `user_profiles.official_email`, or the sign-in address when it is empty; never the personal one, and
  addresses that cannot receive mail are skipped. The contents are read when it is sent
  (`notification_email_payload`): title, description, due and first due date, status, priority, who gave it,
  department, branch, FMS workflow, step and reference, checklist, the note and the link. Mobile numbers in free text
  are masked. Not sent if the work was finished or given to someone else, after 6 hours, or while **Pause all
  reminders** is on. Up to 4 tries.
- **Sender.** Edge Function `notification-sender`. pg_cron job `notification-sender` runs every minute and calls it
  only when `notification_sender_has_work()`. The job secret and the browser signing key are generated by the
  database and the function and stay in Vault; nobody types them. The other caller is a Super Admin pressing
  **Start** (checked with their own session, audited as `notification_sender_started`).
- **Browser alerts.** `public/sw.js` only shows a notification and opens its page (no fetch handler, no cache).
  Endpoints are limited to the browsers' own push services. One browser = one person; signing out removes it.
  iPhone needs iOS 16.4 or later and JewelOS opened from its Home Screen icon.
- **Permissions.** None added. Sending a reminder: the work's coordinator or `supervision.manage`. Sending status:
  `notifications.manage`; starting: also Super Admin. Everyone sees only reminders sent to them.
- **Kiara.** No read tool: Home and Notifications already show a person their reminders.

**Owner steps.** Apply 0603; `supabase.cmd functions deploy notification-sender --use-api`; set the secrets
`MAIL_USER` (the sending address) and `MAIL_PASSWORD` (for Google: an app password, not the account password), typed by
the owner; then Notifications > Reminders > **Phone alerts and email** > **Start**. Optional secrets: `MAIL_HOST`
(default `smtp.gmail.com`; port 465 with TLS, since Supabase blocks 25 and 587), `MAIL_FROM`, `JEWELOS_APP_URL`.
Hosted API sessions refuse an UPDATE or DELETE without WHERE (pg-safeupdate), also inside functions; plain local
Postgres does not. 0606 corrected two such updates in 0603 that made **Start** fail.
**Stop:** `select cron.unschedule('notification-sender');` stops email and browser alerts; notifications and Home go on.

### Phase 7: other modules

FMS stage reminders through the same occurrence ledger, forms, leave, customers. Each behind its own policy
switch.

Marketing (migrations 0573-0576, 0578) has its own switch, outside these policies: `marketing.notify()` writes a
`marketing_alert` event and the person's notification directly, once per reason. Work given to someone and reported
problems are sent at once. The daily message runs only with the job `marketing-reminders` and **Marketing > Settings >
Remind everyone once a day** ticked. See `docs/architecture/marketing.md`.


## Company alert hours

In **Notifications** > **Reminders**, set **Alerts from** and **Alerts until** in India time, then press **Save alert hours**. The default is 11:00?21:00. The inbox stays current overnight. Phones and browsers receive one summary of waiting unread notifications after opening. A poll up to five minutes after closing may collect alerts generated during the window. An email held overnight starts its six-hour lifetime at opening.

Scheduled recurring duties still generate at midnight. The minute worker sends one start alert per employee and start time for work they still hold. The morning summary starts at 11:00 and yields to a start alert for the same employee at that time. The optional reminders engine stays off on release. When enabled, due-soon alerts are eligible up to 30 minutes before the deadline after the task starts. The overdue alert runs at the effective deadline, with minute-job tolerance, and is never replayed the next day. Coordinator escalations and coverage digests run inside alert hours.

**Manage notification rules** (`notifications.manage`) and the existing **Reminders** Developer Mode part cover alert hours. Settings **Session** is part of account security. Active users can sign out their own other devices only. There is no new permission or Kiara tool.
