# Marketing

Marketing plans campaigns, gives work to people and agencies, checks that it was done with proof, and shows what it
cost and brought. Added 2026-12-17 with migrations 0573-0576. It is a section of JewelOS, not a second app: it uses the
same sign-in, people, stores, departments, permissions, tasks, notifications, audit log and storage.

## 1. How it fits together

| Part | Where |
|---|---|
| Tables, guards, access, file storage | `supabase/migrations/0573_marketing_foundation.sql` (private schema `marketing`) |
| Every change (save, approve, report, pay, copy, import) | `0574_marketing_operations.sql` |
| Figures, lists, reports, exports, reminders | `0575_marketing_reporting.sql` |
| Starting workstreams, KPIs, templates and draft agencies | `0576_marketing_master_plan.sql` |
| Rules, form and table definitions, on-screen sums | `packages/core/src/marketing/` |
| Calls to the database | `packages/data/src/marketing/api.ts` |
| Screens | `apps/web/src/features/marketing/` |

The app cannot read or write a `marketing` table. It calls `public.marketing_*` functions, and each one checks who is
asking, whether the section is open, what they may see, and the version they edited. A change and its `audit_logs` row
are one transaction. `marketing_save` accepts only the entities and fields listed in `marketing.entities`.

**Reused:** `user_profiles`, `branches`, `departments`, franchise scope (`org_scope_*`), `has_permission` and
`assert_module_access`, section switch, `audit_logs`, `notification_events` / `notifications`, Tasks (meeting actions),
store walk-in counts, the app shell, drawers, tables and design tokens, ExcelJS.

**CRM is not touched.** No lead is written to CRM V1 or V2. A result can name a customer code for reference; walk-in
totals at the campaign's stores are shown as context, never as results of the campaign.

### Main tables

`plan_items` (year plan) -> `campaigns` -> `activities` (any depth through `parent_id` / `path`) -> `deliverables`.
Agencies: `agencies`, `agency_assignments`, `proposals`, `proposal_items`, `influencers`, `collaborations`,
`scorecards`, `corrective_actions`. Control: `approvals`, `approval_rules`, `scope_versions`, `escalations`,
`brand_access`, `settings`. Reporting: `report_templates`, `report_template_versions`, `reports`, `report_lines`,
`report_revisions`, `performance_checkpoints`, `kpis`, `kpi_targets`, `kpi_measurements`, `evidence`, `final_reports`.
Money: `budgets`, `expenses`, `expense_allocations`, `invoices`, `payments`. Results: `attributions`, `tracking_codes`.
Meetings: `meetings`, `meeting_actions`. Files are in the private bucket `marketing-evidence` (50 MB each).

## 2. Who can do what

| Permission | Super Admin | Admin | Manager | Staff | Gives |
|---|---|---|---|---|---|
| Open Marketing | yes | yes | yes | - | The section, limited to one's own work and store |
| See all marketing (`view_all`) | yes | yes | - | - | Every campaign in one's franchise and brands, **and amounts** |
| Plan (`manage`) | yes | yes | - | - | Campaigns, activities, agencies, influencers |
| Approve | yes | yes | - | - | Approvals nobody is named for |
| Verify (MIS) | yes | yes | - | - | Check reports and proof |
| Finance | yes | yes | - | - | Expenses, invoices, payments, budgets; amounts |
| Meetings | yes | yes | - | - | Meetings and minutes |
| Export | yes | yes | - | - | Excel |
| Settings | yes | - | - | - | Marketing Settings |

These are only the defaults. Permission Management changes them per department, designation or person, for example for
the Marketing department or the CMO. On top of the permission:

- Everyone sees the work they own or answer for; a store manager also sees the work at their store.
- A director sees their franchise or store only, plus campaigns and work for no particular store.
- **Brand access** in Marketing Settings limits a person to some brands.
- Nobody approves or verifies their own request unless **People may approve and verify their own requests** is Yes.
- An approver named in **Approvers** decides alone (up to four levels, in order); a Super Admin can step in.
- Agencies have **no login**. The internal owner enters their plans, reports and proof.

## 3. Rules the database enforces

1. An incomplete plan is not sent for approval; the message lists everything missing.
2. Approval fixes the budget, dates and quantities. A later change needs a reason and an approver; the first approved
   values are kept beside the new ones. What changed after it was sent is never approved unseen.
3. Only a checked completion report completes an activity: submit -> owner accepts or rejects quantities -> MIS checks
   the proof -> approval if the template or rule asks for one. Rejected or removed proof counts as missing again.
4. A shortfall or delay needs a reason, and the shortfall stays visible.
5. Execution and performance are separate. Completing the work never makes its results final.
6. A published template version never changes; a report keeps the version it was started with.
7. An invoice cannot be overpaid, nor a cost pass the approved budget without a reason and an approver.
8. Two people editing the same record: the second is asked to refresh.
9. A campaign with open work closes only with a written reason; its final report is then stored unchanged.

## 4. How figures are counted

**Unit.** An activity counts when it is approved, not cancelled and has no sub-activities. A heading above others is
never counted as well. No data shows as **N/A**, never as zero.

| Figure | Formula |
|---|---|
| Completion | completed / approved activities x 100 |
| On time | completed by the deadline first approved / completed x 100 |
| Overdue, Due today | approved, not finished or sent, deadline before today / today. Also inside the other counts |
| Delivered (one activity) | delivered / approved quantity x 100 (a heading: completed / approved sub-activities) |
| Approved budget | approved budgets of the campaigns in the filter; with a channel, agency, store or person filter, of the activities |
| Spent | incurred amount of approved expenses, each split by its shares; invoices add tax |
| Outstanding | invoices less credit notes less payments |
| Budget used | spent / approved budget x 100 |
| Outside campaigns | approved expenses with no campaign, for example retainers |
| Confirmed results | result records marked directly confirmed or internally verified. Agency-reported and estimated ones are shown apart |
| Cost per lead, qualified lead, new customer | campaign spend / confirmed count |
| ROAS | confirmed sales of activities with advertising spend / advertising spend |
| ROI | (contribution profit entered for the campaign - spend) / spend x 100 |

**One result, one campaign.** A customer's outcome has one primary campaign; supporting campaigns are noted, not counted.

**KPIs** (78 at the start; change them in Marketing Settings). Each has one way to add up:

- *Sum* (leads, clicks, orders): added across activities.
- *Unique* (reach, unique visitors): never added across activities; shown for one activity, otherwise a note says why not.
- *Latest* (followers, keywords on page one): the newest checked figure.
- *Ratio*: from the two totals, never an average of percentages: engagement rate = engagement / reach; CTR = clicks /
  impressions; CPC, CPL, CPQL = platform spend / clicks, leads, qualified leads; call connect = connected / attempted;
  delivery = delivered / sent; read = read / delivered; lead to appointment = appointments / leads; lead conversion =
  orders / leads; visitor conversion = buyers / unique visitors; attendance = attendees / confirmed.

A running total reported after 7, 15 and 30 days counts once, as the latest checked figure. Lower is better for costs,
failed messages, opt-outs, calls not connected or pending, and not interested.

**Agency scorecard** (out of 100): deliverable completion 25, on-time delivery 20, work quality 20, KPI performance 20,
responsiveness 10, commercial value 5. An area without data takes no part, and the card says what share of the weights
was used. Ratings by a person need a reason; an approved card is fixed.

## 5. Starting configuration

Every company gets this once; nothing is overwritten later.

- **15 workstreams.** Online: Influencer Marketing, Social Media & Leadership Content, Creative & Content Production,
  Digital & Performance Marketing, WhatsApp Marketing & Calling, Online CRM & Customer Intelligence, Online Presence &
  Discovery, PR & Brand Building. Offline: In-Store Events & Customer Experiences, Building Screens, Outdoor Marketing,
  MK JEWELS Exhibitions, Jewelista B2B Exhibitions, Monthly Offers & Campaigns, Retail Marketing & Store Footfall.
- **14 agencies as drafts** (Adonmo, Barcode Entertainment, Creo Buzz, Dentsu / Posterscope, DoubleTick, Harisha,
  Maximeyz, RUNO, The Blended Stories, The Social Herd, Total Display, WPP, WPP Media, X and Zero) with the services in
  the master plan only. Contacts, contract values and quantities are empty: they were not given and are not guessed.
- **15 report templates:** General (the default), Influencer collaboration, Social media, Performance marketing, Store
  decoration, Outdoor advertising, Building screen, In-store event, WhatsApp, Calling, MK JEWELS exhibition, Jewelista
  B2B exhibition, PR and brand building, Creative production, Website / SEO / AEO / GEO.

## 6. Reminders and escalations

Assignments, approvals and reports to check notify at once. Deadlines, late work, waiting approvals, agency plans,
performance reports, payments, contract renewals and budget use are checked every 10 minutes by `marketing-reminders`,
each once per reason. Late work goes to the reporting manager after 1 day, MIS after 3 and the CMO after 5 (change the
days in settings). **Both are off until switched on** (section 8).

## 7. How to use it

1. **Plan the year** in Annual Marketing Plan, or start with Campaigns > New campaign.
2. Add the main activities and a KPI target, then **Send for approval**. After approval, **Go live**.
3. Add the detail: **Add under**, **Import from Excel**, or **Assign agency** > **Add proposal** > **Create activities**.
   Each activity needs an internal owner, a deadline and a deliverable before it is approved.
4. The owner presses **Start**, then **Mark as completed**, fills the report, adds proof and sends it.
5. The internal owner confirms quantities (**Verify the work**); MIS accepts the proof and presses **MIS verify**.
6. Results come in under **Submit performance report** after 7, 15 and 30 days.
7. Finance records expenses, invoices and payments in Budget & Payments.
8. **Complete execution**, then **Ask to close**. The final report can be printed or saved as a PDF.

Kiara explains these steps (`appHelp.ts`) but has no tool that reads Marketing figures.

## 8. Release

Run by, or in front of, the owner, with `PRODUCTION_SWITCH_PLAYBOOK.md`.

1. Take a database backup. Confirm the production ledger ends at 0572. If another branch has used 0573-0576, renumber first.
2. Review the linked dry run: exactly 0573, 0574, 0575 and 0576. Apply them.
3. Deploy the `ask-kiara` Edge Function (its help text changed), then merge so Vercel deploys the web app. If the web app
   goes first, Marketing shows that it needs the update and nothing else changes. No Android release is needed.
4. Marketing Settings: choose the **MIS / process coordinator** and **CMO**, approvers, and check the other values.
5. Permission Management: give the Marketing department and finance the permissions they need.
6. Agencies: complete each draft and set it to Active.
7. In the SQL editor, `select public.schedule_marketing_jobs();`, then set **Send reminders and escalations** to Yes.

## 9. Stopping and undoing

- **Hide it at once:** switch the section off in Developer Mode. Nothing is lost.
- **Stop reminders:** set the setting to No, or `select public.unschedule_marketing_jobs();`.
- **Web only:** roll back the Vercel deployment; the migrations are additive and the earlier app ignores them.
- **Database:** do not edit or remove an applied migration. Correct with a new one, or restore the backup. Removing
  Marketing means a reviewed migration that drops schema `marketing`, the `marketing_*` functions and the bucket, and
  restores the two notification lists and the two section functions changed at the top of 0573. That deletes all
  Marketing records, so export them first.

## 10. Limits

- Figures from Meta, Google, DoubleTick and RUNO are typed in from their reports. There is no connection to them.
- Results (leads, customers, sales) are recorded by people in Marketing, not matched from CRM or billing.
- PDFs come from the browser's print window. The Android app has no print window, so print from a browser there.
- Waiting for approval is gold, not blue as in the brief: JewelOS has no blue (`docs/DESIGN_SYSTEM.md`).
- An Excel import adds up to 1,000 rows at once and only adds; it does not change existing activities.
- Files are not scanned for viruses; only the listed file types up to 50 MB are accepted.

## 11. What was tested

Locally on 2026-12-17 with made-up data on PostgreSQL 16 and Chrome, not on a hosted project:

| Check | Result |
|---|---|
| `supabase/tests/0573`, `0574`, `0575` | 311 checks pass: access by role, store, franchise, brand, company, inactive and signed-out; files; every step from plan to closure; money; KPIs; reminders |
| Journey in the browser, as five different people, desktop and phone width | Plan to checked report, expense to payment, import, Excel, PDF, meeting to task |
| Two payments at once for more than is left; two edits of one version | One goes through, the other is refused |
| 302 campaigns, 24,016 activities, 43,210 deliverables, 28,389 reports, 85,154 KPI figures | Overview 1.2 s for all years, 0.6 s for a month; lists 0.2 s; campaign 0.5 s; final report 0.5 s |

The web build leaves out two parts of ExcelJS that JewelOS does not use (`apps/web/build/slimExceljs.ts`, with tests
that compare its files with the full version). Without that, Marketing would have passed the JavaScript size limit.
