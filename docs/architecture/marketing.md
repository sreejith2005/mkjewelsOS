# Marketing

Marketing is one simple picture: a campaign has online and offline activities, each activity has an agency, and under it
stands everything that agency promised, by when, with the proof that it was done and what came out of it. Added
2026-12-17 (migrations 0573-0576) and made simple the same day (owner brief, migration 0578). It is a section of
JewelOS: same sign-in, people, stores, permissions, notifications, audit log and storage.

## 1. How people use it

The pages are under **Marketing** in the main menu; the section has no menu of its own.

| Page | What it answers |
|---|---|
| Overview | What is late, due or a problem, and how far each running campaign is |
| Campaigns | All campaigns. One campaign has **Plan**, **Tasks** and **Report** |
| To Do | All open work by day: promised work, plans still missing, tasks |
| Calendar | The same by month, with each campaign's first, main and last day |
| Agencies | What each agency promised, did, did on time, and did less than promised |
| Results | What campaigns and kinds of activity brought, by period |
| Spend | What was spent and what is still to pay (people who may see amounts) |
| Settings | The kinds of activity with their ready tasks, and the daily reminder |

1. **New campaign**: name, offer, stores, dates, budget; then tick the online and offline activities. The agency can
   come later. Or copy a past campaign: same plan, new dates, nothing done.
2. Each activity arrives with its **ready tasks**, dated from the first, main or last day. A task that should already
   have happened is due today. Store decor, events and calling also get one line for each store.
3. When the agency sends its plan, add it: influencer by influencer (3 videos, 2 reels, 40 visitors), or several
   locations at once. Until then the activity shows **Plan not added yet**, and To Do asks for it by the first day.
4. As things come in, open the line, enter what was **received**, add a photo or link, **Mark as done**.
5. Enter **results** (people who saw it, enquiries, store visitors, customers, sales) for a line or the whole campaign.
6. **Report** shows all of it on one page, to print, save as PDF or download as Excel.

There is no approval chain. Rules that remain, kept by the database: less than promised needs a written reason and stays
visible; done needs a photo, a link or a note; a moved date keeps the first date beside it; finished work, spend and
results are not deleted (a campaign is cancelled instead); two people changing the same line, the second is asked to
open it again; every change is in `audit_logs`.

## 2. How it is built

| Part | Where |
|---|---|
| Tables, access, file storage | `0573_marketing_foundation.sql` (private schema `marketing`) |
| The simple section: kinds, steps, results, all `marketing_simple_*` functions, reminders | `0578_marketing_simple.sql` |
| Menu list, types, small rules | `packages/core/src/marketing/` |
| Calls to the database | `packages/data/src/marketing/api.ts` |
| Screens | `apps/web/src/features/marketing/` |

The app cannot read or write a `marketing` table. It calls `public.marketing_simple_*`, and each checks who is asking,
the section switch, what they may see, and the version they edited.

- **Campaign** = `campaigns`. **Activity** = a top row of `activities` with `kind_id`, `side`, agency. **Item** (what was
  promised) = an activity row with nothing below it (`marketing.v_items`); its numbers = `deliverables`
  (`approved_qty` promised, `delivered_qty` received). **Waiting for its plan** = `marketing.v_waiting`.
- **Task** = `steps`. **Result** = `results`. **Spend** = `expenses` with `paid_on`. **Proof** = `evidence` and the private
  bucket `marketing-evidence` (50 MB each). **Kinds** = `kinds`, seeded once for each company with 14 kinds.
- Earlier addresses (`/marketing/activities/<id>`, `/marketing/approvals` ...) still open the right page
  (`marketingRoute`). `marketing_simple_campaign` takes a campaign, an activity or an item.

**Left out of the app since 0578, with their data kept:** annual plan, influencer profiles, proposals, approvals,
completion and performance reports, escalations, meetings, invoices, KPIs, scorecards, report questions, brand access.
Their tables and the functions of 0574-0575 stay, so campaigns entered before still show in the new pages and nothing
was deleted. The permissions Approve, Verify and Meetings have no effect in the app now.

**CRM is not touched.** No lead is written to CRM V1 or V2, and results are typed in by people.

## 3. Who can do what

| Permission | Super Admin | Admin | Manager | Staff | Gives |
|---|---|---|---|---|---|
| Open Marketing | yes | yes | yes | - | One's own work and the work at one's store |
| See all marketing (`view_all`) | yes | yes | - | - | Every campaign in one's franchise, **and amounts** |
| Plan (`manage`) | yes | yes | - | - | Create and change campaigns, activities, agencies |
| Finance | yes | yes | - | - | Enter spend and mark it paid; amounts |
| Export | yes | yes | - | - | Excel |
| Settings | yes | - | - | - | Kinds, ready tasks, reminder switch |

These are only the defaults; Permission Management changes them. On top of the permission:

- The person in charge of a campaign may change all of it; of an activity, that activity and what is under it.
- A store manager sees only the lines of their store, adds proof and results there and marks them done, but does not
  change the promise or the date.
- A task is ticked by the person it belongs to or the person in charge of its activity.
- A director sees the campaigns of their franchise or store and those for no particular store. Work that names no store
  follows the stores of its campaign (corrected in 0578; before that it was also visible to the other franchise's
  directors).
- Agencies have **no login**. The person in charge enters their work.

## 4. How figures are counted

| Figure | Meaning |
|---|---|
| Work done | items done of all items. An activity that waits for its plan is counted apart, as waiting |
| On time | items done on or before their date / items done. Moving the date moves this; the first date stays visible |
| Late | not done and the date has passed |
| Less than promised | done, but fewer received than promised. Extra of one thing never hides missing of another |
| Spent | all spend that was not removed; a result or spend belongs to one campaign only |
| Results | the sum of what was entered, for the campaign, an activity or an item. Enter each number once |
| Results by period | campaigns that ran on any day of the period, each with all of its figures |

Cancelled items and campaigns are not counted.

## 5. Reminders

Given work and reported problems notify at once. With **Remind everyone once a day** on, each person gets one message
after 9:00 with how much is late, due today and due tomorrow, and the person in charge of a campaign hears what is late
in it. The job is `marketing-reminders` (`select public.schedule_marketing_jobs();`, run once by the owner).

## 6. Release (0578)

Run by, or in front of, the owner, with `PRODUCTION_SWITCH_PLAYBOOK.md`.

1. Take a backup. Confirm the production ledger ends at 0577 and review the linked dry run: exactly 0578. Apply it.
2. Deploy the `ask-kiara` Edge Function (its help text changed), then merge so Vercel deploys the web app. The earlier
   web app keeps working with 0578, so the database goes first. No Android release.
3. Marketing > Settings: check the kinds and their ready tasks, then switch the daily reminder on.

**Undo.** Web only: roll back the Vercel deployment; the earlier screens still work with the same data, except that the
job sends the daily message instead of the earlier alerts. Hide it at once: switch the section off in Developer Mode.
Stop reminders: the switch in Settings, or `select public.unschedule_marketing_jobs();`. Never edit an applied migration.

## 7. Limits

- Figures from Meta, Google, DoubleTick and RUNO are typed in; there is no connection to them.
- Tasks of a campaign are in Marketing > To Do, not in the JewelOS Tasks page.
- PDFs come from the browser's print window. The Android app has none, so print from a browser.
- Files are not scanned for viruses; only the listed file types are accepted.

The web build leaves out two parts of ExcelJS that JewelOS does not use (`apps/web/build/slimExceljs.ts`, with tests).
