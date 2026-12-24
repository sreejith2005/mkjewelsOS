# Marketing

A campaign is followed from the idea to the report on one page. It has online and offline activities, each activity has an
agency or our own people, and under it stands everything that was promised, by when, with the proof that it was done and
what came out of it. Added 2026-12-17 (migrations 0573-0576), made simple the same day (0578), and guided since
2026-12-24 (0610). It is a section of JewelOS: same sign-in, people, stores, permissions, notifications, audit log and
storage.

## 1. How people use it

| Page | What it answers |
|---|---|
| Campaigns | Where Marketing opens. Active, Upcoming, Needs attention and Closed; what is late, due today or blocked |
| My work | What can be done now, by day; what waits, comes later or is done on demand |
| Calendar | A month of campaign days and work, updated in place |
| Manage | Agencies, Results, Spend, Settings; offered to people who see all marketing, plan it, see amounts or have its settings |

A campaign has a **Next action** and five parts. Both are worked out from what is recorded (`guide.ts`); nothing about
them is stored, so a refresh or another person sees the same.

| Part | Done when |
|---|---|
| Define | the offer or the goal is written |
| Plan | there are activities and none waits for its plan |
| Get ready | every entry of this part is done or marked not needed |
| Run and track | every agreed thing is delivered, closed with less, or cancelled |
| Results and close | a person closed the campaign |

The parts are not a chain: activities run side by side, and any part can be opened at any time.

**One save.** A line is updated with one form and one button: what was received, the date, the proof, a note and a result.
It says **Save progress** while something is missing and **Confirm delivery** when everything and a proof is there. Files
go up first; if one fails or the save is refused, nothing is recorded.

**What the database keeps true.** Less than promised needs a written reason and stays visible, thing by thing; done needs a
photo, a link or a note; a moved date keeps the first date beside it; finished work, spend and results are not deleted;
two people changing the same line, the second is asked to open it again; every change is in `audit_logs`.

### The checklist

Each entry is one of three things (`steps.level`):

- **must**: a fact that a person confirms (permission, usage rights, booking, insurance, final offer). No photo, number or date
  satisfies it. Until then the deliveries of that activity show **Waiting for**, with whose turn it is. This warns; it does
  not stop somebody from recording what really happened. A campaign is not closed while one is open.
- **task**: work somebody does. One tick.
- **tip**: guidance. Shown under the activity, never counted, never asked for.

The first ready lists asked for 60 things, the ones since 0610 for 31. What each earlier entry was:

| Activity | Asked for now | No longer asked for, and where the fact is |
|---|---|---|
| Influencer collaboration | Usage rights (must); shoot done and videos checked | Choosing and agreeing: the influencer's line with its promise, date and fee. Links: the proof of each line |
| Social media posts and reels | Shoot day; videos edited and checked | Idea, products and place: tip. Posting dates: the date of each line |
| WhatsApp messages | Message, picture and customer list ready | Three entries in one |
| Instagram and Facebook ads | Ad plan ready; enquiries go to the store team | Budget, area and creatives in one. Weekly look: tip. Final results: the results |
| Google and YouTube ads | Ad plan ready | As above |
| Pole banners | Permission (must); designed and printed; removed or renewed | Locations and price: the lines. Photo of each location: the proof of each line |
| Screens | Booking (must); video sent; proof of play | List of buildings: the lines. Seen running: the proof of each line |
| Store decor | Design and material ready; removed | Price: the plan. Photo of each store: the proof of each line |
| In-store event | Invitations sent; guests called; desk ready; follow-up | Guest list and invitations in one, thanks and calls in one. Theme and date: tip |
| Customer calling | List, words and division ready; called again | Three entries in one |
| Offers and gifts | Offer final (must); gift ordered; teams know | Nothing |
| Exhibition | Stall (must); design; jewellery, security and insurance (must); staff; visitors noted; visitors called | Nothing |

- A company's list is replaced only when it is still the first list word for word; a changed list is never touched. Settings
  edits lists for new campaigns.
- Campaigns from before keep their list. **See the shorter one** previews the change (`marketing_simple_shorten`) and the person
  in charge applies it. Entries it no longer asks for become tips with their person and date; nothing is marked done, what
  is done stays, and a person's own tasks are not touched.
- Entries of earlier lists that ask for a proof, a photo or the final result (`steps.auto`) are satisfied by the record itself
  and open again when the record is corrected. What a person confirmed is never undone by this.

### Closing

A last day that passed gives **Ended, not closed**. `marketing_simple_close` needs `may_plan`, the last day reached, no open
delivery, plan or must, a reason when tasks are open, and results or the reason for none. Open tasks stay open in the
record. Unpaid spend is shown and does not stop it. A closed campaign can be opened again; a later result can still be added.

## 2. How it is built

| Part | Where |
|---|---|
| Tables, access, file storage | `0573_marketing_foundation.sql` (private schema `marketing`) |
| Kinds, steps, results, the `marketing_simple_*` functions, reminders | `0578_marketing_simple.sql` |
| Levels and parts of steps, ready lists, one save, close, shorter list, goals | `0610_marketing_guided.sql` |
| Menu list, types, and the rules every page shares (`guide.ts`: parts, next action, states, closing review, preview) | `packages/core/src/marketing/` |
| Calls to the database | `packages/data/src/marketing/api.ts` |
| Screens | `apps/web/src/features/marketing/` (`Work.tsx`: one line and its form, for the campaign, My work and the calendar) |

The app cannot read or write a `marketing` table. It calls `public.marketing_simple_*`, and each checks who is asking,
the section switch, what they may see, and the version they edited.

- **Campaign** = `campaigns`. **Activity** = a top row of `activities` with `kind_id`, `side`, agency. **Item** (what was
  promised) = an activity row with nothing below it (`marketing.v_items`); its numbers = `deliverables`
  (`approved_qty` promised, `delivered_qty` received). **Waiting for its plan** = `marketing.v_waiting`.
- **Checklist** = `steps` (`marketing.v_steps`). **Result** = `results`, where `measured` names the numbers that were entered, so that
  0 and "not recorded" differ. **Spend** = `expenses` with `paid_on`. **Proof** = `evidence` and the private bucket
  `marketing-evidence` (50 MB each). **Kinds** = `kinds`, seeded once for each company with 14 kinds.
- `marketing_simple_record` calls the proof, result and progress functions of 0578 in one transaction, so each keeps its own
  checks and audit row.
- `marketing_simple_work` gives 600 lines at a time with the true total; the app reads on until it has all of them.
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
- A task is ticked, and a fact confirmed, by the person it belongs to or the person in charge of its activity. Only the person in
  charge of the activity marks one as not needed.
- Closing, opening again, goals and the shorter checklist belong to whoever plans the campaign. 0610 adds no permission.
- A director sees the campaigns of their franchise or store and those for no particular store. Work that names no store
  follows the stores of its campaign (corrected in 0578; before that it was also visible to the other franchise's
  directors).
- Agencies have **no login**. The person in charge enters their work.

## 4. How figures are counted

| Figure | Meaning |
|---|---|
| Delivered | items done of all items. An activity that waits for its plan is counted apart, as waiting |
| On time | items done on or before their date / items done. Moving the date moves this; the first date stays visible |
| Late | not done and the date has passed |
| Less than promised | done, but fewer received than promised. Extra of one thing never hides missing of another |
| Spent | all spend that was not removed; a result or spend belongs to one campaign only |
| Results | the sum of what was entered, for the campaign, an activity or an item. Enter each number once; the page warns when the same number is entered for both |
| Goal | set by whoever plans; shown beside the result only where one was set |
| Not recorded | nobody entered this number. It is never shown as 0 |
| Results by period | campaigns that ran on any day of the period, each with all of its figures |

Cancelled items and campaigns are not counted.

## 5. Reminders

Given work and reported problems notify at once. With **Remind everyone once a day** on, each person gets one message
after 9:00 with how much is late, due today and due tomorrow, and the person in charge of a campaign hears what is late
in it. The job is `marketing-reminders` (`select public.schedule_marketing_jobs();`, run once by the owner).

## 6. Release (0610)

Run by, or in front of, the owner, with `PRODUCTION_SWITCH_PLAYBOOK.md`.

1. Take a backup. Review the linked dry run: 0610 is new. Apply it. The web app of before keeps working with it, except that
   creating the first checklist tasks gives the shorter lists.
2. Merge, so that Vercel deploys the web app, and deploy the `ask-kiara` Edge Function (help text, menu list). The new web app
   needs 0610: until it is applied, Marketing says so. No Android release.
3. Manage > Settings: look through the ready tasks once. In each running campaign, decide on **See the shorter one**.

**Undo.** Web only: roll back the Vercel deployment; the earlier screens work with the same data and show tips as tasks. Hide
it at once: switch the section off in Developer Mode. Never edit an applied migration.

## 7. Limits

- Figures from Meta, Google, DoubleTick and RUNO are typed in; there is no connection to them.
- Tasks of a campaign are in Marketing > My work, not in the JewelOS Tasks page.
- PDFs come from the browser's print window. The Android app has none, so print from a browser.
- Files are not scanned for viruses; only the listed file types are accepted.

The web build leaves out two parts of ExcelJS that JewelOS does not use (`apps/web/build/slimExceljs.ts`, with tests).
