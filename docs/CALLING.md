# JewelOS Calling

Owner brief 2026-12-19. Staff call clients from the JewelOS Android app over their own SIM, the way Runo and
SalesMax work. Every call (answered or not, outgoing or a client's incoming call) lands on the client's Timeline /
Client 360. The phone's own call recording and an after-call sheet go with it. Migration `0588_crm_calling.sql`;
phase 2 (offers, CSV upload, WhatsApp, the calling report, recording reading) is `0590_crm_calling_offers_upload_insights.sql`;
**since `0591_calls_section.sql` (2026-12-21) Calls is a section of its own in the main menu (`/calls`), on the CRM V1
client database** (see "Calls section" below; it replaces CRM > Calls, whose addresses now open `/calls`).

## How it works

| Step | What happens | Where |
|---|---|---|
| Call | **Call** on a Client 360, or on the next client in **CRM > Calls > My calls**. The server makes the call record and returns the number. The app dials it with `ACTION_CALL` (or opens the dial pad if Android has not allowed direct calling). | `crm_v1/v2_call_start`, `CallButton`, `CallsModule.kt` |
| Follow the call | A manifest receiver follows Android's phone state, so it works with the app closed. It keeps JewelOS's own call record in app-private preferences. | `CallStateReceiver.kt`, `CallStore.kt` |
| Call log | When the page asks, the app reads Android's call log for that number and window: answered or not, and the talk time. | `CallDevice.findLogRow` |
| Recording | The app finds the file the phone's built-in call recorder saved: an audio file in the call window, in a call-recording folder or with the number in its name. Voice notes and music are never chosen. | `CallDevice.findRecording` |
| Report | The page sends ended calls to the CRM they belong to. The server writes the call and one contact on the client's Timeline (source `app_call`, `external_ref` = the call), from what the phone saw. | `crm_v1/v2_call_report` |
| Upload | The page makes a one-time signed upload address in the private `call-recordings` bucket, and the app uploads the file directly. The server then checks the object exists before marking the recording uploaded. | `callRecordingUploadUrl`, `crm_*_call_recording_done` |
| After-call sheet | Opens when the call is handed over. Fields: Outcome, Interest, Notes, the next Follow-up (a task for the caller), and the calling list's Forms Library form. Saving updates the same Timeline contact and closes follow-ups the call answered. | `AfterCallSheet`, `crm_*_call_save` |
| Calling lists | Managers make lists and add clients by Client ID or number; the clients are shared among the callers in turn. **Save and call next** counts down 5 seconds and dials. A client who is not reached is tried again 2 hours later, at most 3 times. | `CallListsView`, `crm_*_call_list_*`, `crm_*_call_queue` |
| Every call on the phone | Asked for once in the Android app (**Allow call logging**, since app 3 and 0594; no switches) and then always on. Every call is read from Android's own call history: made from JewelOS or the phone's own dialler, received, missed and rejected. A ringing number is shown by name while JewelOS is open. A client's call goes on the Timeline; any other number stays in the caller's own Call log only (see "Every call on the phone" below). | `crm_*_call_lookup`, `crm_*_call_report` |
| Dashboard | Calls, connect rate (connected out of outgoing), talk time, missed, interested, follow-ups and recordings, per person; outcomes; the call log with playback. | `crm_*_call_dashboard`, `crm_*_call_log` |

Outside the app (computer, iPhone, a browser), the call button opens the device's own dialler with the number and the
sheet waits; **Call log > Log a call** records any other call. JewelOS has no dial pad of its own (owner 2026-12-21).

## Permissions

| Key | Default | Allows |
|---|---|---|
| `crm.make_calls` (Make calls) | Super Admin, Admin, Manager, CRM department | Calling, the sheet, own calls and recordings, own numbers |
| `crm.calling_lists` (Manage calling lists) | Super Admin, Admin, Manager | Lists: create, add clients, move, remove, pause, close |
| `crm.review_calls` (Review calls) | Super Admin, Admin, Manager | Everyone's calls on the dashboard and call log; play anyone's recording |
| `crm.upload_calls` (Upload calling lists) | Super Admin (0590) | **Upload CSV** on Lists, into a new or an open list; give it to a department such as MIS or to single people |
| `crm.call_insights` (See call insights) | Super Admin (0590) | The **Insights** tab: switch recording reading on or off, see transcripts and readings |
| `calls.phone_history` (Take calls from the phone's history) | Super Admin, CRM department; the CRM and Sales departments by 0615 | The Android app takes every call on the person's phone (see "Whose phone is read"). Since 0657 without **Make calls** too |
| `calls.phone_alerts` (Told when a phone's calls stop) | Super Admin (0657) | An alert and a pop-up when somebody's calls stop coming (see "Calls in the background") |

Since 0591 they sit under **Calls** in Permission Management, with `calls.view` (Open Calls) and `crm.export_calls`
(Download call reports, Super Admin, Admin, Manager). CRM V1 calls need the Calls section (`calls.view`, its Developer
Mode switch) and no CRM access; CRM V2 calls (still reachable through `crm_v2_call_*`, no screen uses them) need CRM
access and `crm.version_two`. Every entry checks again on the server. The tables have row security and no grants; they are reached only through the functions.

**Numbers.** Screens still mask numbers for people without full-number access (0557). `crm_*_call_start` returns
the number to dial under the key `dial`, which masking leaves alone on purpose: the phone has to dial it, and the
phone's own dialler and call log show it anyway. Starting a call is audited (`crm_call_started`). A person who must
not know clients' numbers should not have **Make calls**.

**Recordings.** These are in the private `call-recordings` bucket, at `<tenant>/<main|v2>/<call id>.<ext>`, up to
50 MB, audio types only. Uploads are allowed only by the caller, only to the path the call named, and only while the
recording is pending or failed; an uploaded recording cannot be replaced. Playback is the caller or `crm.review_calls`,
in a CRM the person can open, for a client in a franchise they can see. Store Intelligence audio still stays in
private S3; the `0384` test now excludes only this bucket. **There is no automatic deletion yet** (see Open points).

## Phone setup (each caller, once)

1. Install the new JewelOS app release.
2. Open JewelOS: **Allow call logging** opens by itself. Press its button until every line has a tick: Android asks
   for **Phone**, **Call logs**, **Music and audio** (Android 13+) or **Files** (Android 12 and older) and
   **Contacts**, then opens **Notification access** and **Display over other apps** for JewelOS. If Android refused
   for good, the button becomes **Open Android settings** (Permissions). Without audio, calls are logged without
   recordings.
3. Turn on automatic call recording in the phone's own Phone app:
   - Samsung: Phone > ⋮ > Settings > Record calls > Auto record calls (saved in `Recordings/Call`).
   - Xiaomi / Redmi / POCO (MIUI dialler): Phone > Settings > Call recording > Record calls automatically.
   - OnePlus / Oppo / Realme (ColorOS dialler): Phone > Settings > Call recording > Auto record.
   - Vivo: Phone > Settings > Call recording > Auto record all calls.
   - Phones whose dialler is **Google Phone** (Pixel, Motorola, many Nokia; also any phone where Google Phone was
     made the default) keep recordings inside the Google app, where no other app can read them. Those phones log
     calls with talk time but **without recordings**. Truecaller as the default dialler has the same effect. This is
     the same limit Runo, TeleCRM and SalesMax have.

## Deploy (owner, in this order)

Follow `PRODUCTION_SWITCH_PLAYBOOK.md`.

1. **Number check.** Before applying, read the production ledger and `origin/main`. If `0588` is already taken by
   another branch, rename this file to the next free number (it has not been applied anywhere).
   ```powershell
   supabase.cmd migration list --linked
   supabase.cmd db push --linked --dry-run
   ```
   The dry run should list only `0588_crm_calling.sql`.
2. **Apply** `supabase.cmd db push --linked`. It creates three tables, three views, the `call-recordings` bucket with
   two storage policies, three permissions and 34 entry functions (17 for each CRM). It changes no existing data.
3. **Web**: merge the PR. Vercel deploys it. The **Calls** page and **Log a call** work at once, and calls made
   from the old app are logged by hand.
4. **Android**: this change touches `apps/mobile/**` (new native module, permissions, receiver), so release with
   `scripts\release-mobile.ps1 -Notes "Call clients from JewelOS; calls and recordings saved to the client"`. The
   new permissions (call log, phone) are "dangerous" permissions; the app is installed from GitHub, not the Play
   Store, so Play's call-log policy does not apply. Play Protect may ask once.

## Owner checklist on the live site

1. Settings > Permission Management: check **Make calls**, **Manage calling lists**, **Review calls** are on for
   the right people.
2. On an Android phone with the new app: open a test client's Client 360, then **Call**. Your SIM dials.
3. Talk for 20 seconds and hang up. Return to JewelOS: **How did the call go?** opens. Choose **Connected**,
   **Hot**, keep the follow-up, then **Save call**.
4. Timeline: the call shows "Connected · Hot" with your notes. Open it: **Play recording** plays (after a few
   seconds of upload). Tasks: the follow-up task is there.
5. Call the client again and do not let them answer: the call shows "Not answered"; save **No answer**.
6. CRM > Calls > Lists: **New list**, then **Add clients** (paste 3 Client IDs), choosing yourself as the caller.
   My calls: **Next** shows the first client. **Call**, then **Save and call next**: it counts down and dials the
   next one.
7. With call logging allowed, have the test client's number call you: JewelOS (open) shows who is
   calling. Miss it: it appears under **Fill in** as a missed call. Have an unknown number call you: since 0592 it
   shows in your own Call log only.
8. Dashboard: the calls, talk time and connect rate are there; a manager sees **By person**.
9. As a CRM person without **Review calls**: you cannot play someone else's recording ("Only the caller and people
   who review calls can play this recording").

## Phase 2 (migration 0590, owner brief 2026-12-19)

### Offers

A call can be for an offer (for example "Diwali offer"). Offers are named in a CSV upload and kept per CRM
(`customer.call_offers_all`, one name per tenant and CRM, case and spaces ignored). A list row keeps its offer, and a
call started from it copies the offer. The Timeline contact gets purpose `offer` and the process name
"<offer> · <list>". The same client can be on one list for two offers, but not twice for the same offer.

### Calling lists from a CSV

**CRM > Calls > Lists > Upload CSV** (`crm.upload_calls`). The file is read in the browser: comma, semicolon or tab,
a heading line, up to 5,000 rows and 5 MB. The columns are found by their usual names, in any order:

| Column | Names read | Needed |
|---|---|---|
| Client name | Client Name, Customer Name, Name, Client, Customer, Full Name | No |
| Number | Mobile Number, Phone Number, Client Number, Contact Number, Mobile, Phone, Number, Contact, WhatsApp | **Yes** |
| Offer | Offer, Offer Name, Campaign, Scheme, Promotion | No |
| Person | Assigned To, Assign To, User Name, User, Caller, CRM, Salesperson, Employee, Staff, Agent | No |

The person is matched to exactly one active employee by name, employee code or email; otherwise the row is left out.
Rows with no person are shared in turn among the people ticked (nobody ticked: the uploader). The turns carry on
across the 500-row parts the browser sends. A number that is not a client yet becomes a client in the uploader's
franchise (source "Calling list upload"). Invalid numbers, Do not call clients, unknown people and repeats of the
same offer are left out and listed by row. Each upload is kept (`customer.call_uploads_all`) and audited
(`crm_call_list_uploaded`).

### Client details while calling

The **Next** card in **My calls** shows what the client database knows: client since, where they came from, number of
contacts, last purchase, birthday, anniversary, occupation, contact preference and segment. It also shows the last
three contacts. All of it is read through the same masked, franchise-scoped functions as the rest of the CRM.

### WhatsApp

- **WhatsApp call** (Client 360 and the Next card) makes a call record with channel `whatsapp` and opens
  `https://wa.me/<number>`. The Android shell already hands wa.me links to WhatsApp, so no new APK is needed. The
  after-call sheet is waiting when the person comes back. WhatsApp does not share talk time or recordings, so those
  calls have neither; they show as "WhatsApp call · …" on the Timeline and count in the dashboard (**Over**:
  WhatsApp).
- **WhatsApp message** (Client 360, and the sheet after a connected call) writes a thank-you that the person can
  change. The message is saved on the Timeline (channel WhatsApp, "WhatsApp message sent") and WhatsApp opens with
  the text ready. JewelOS does not send it itself: the person presses send in WhatsApp. No WhatsApp Business API is
  used.

The Timeline therefore reads in order: the enquiry or walk-in, the call (with offer, outcome and recording), the
WhatsApp thank-you, the follow-up, the visit or purchase.

### Calling report

**Dashboard > Calling report**, with the dashboard's dates, person, offer and channel filters. The report has three
views: **By person**, **By offer** and **Person and offer**. Each row shows:

- Given: list rows made in the period;
- To call: still pending;
- Calls, and how many came from a list;
- Connected;
- Positive: hot or warm;
- Visited and Bought: distinct clients with a visit or a purchase on the Timeline within 30 days after a call.

People without **Review calls** see only their own rows. **CSV** downloads the rows. The CSV has counts only, no
customer details.

### Recording reading (call insights)

This is built so OpenAI is not needed.

1. When a recording is uploaded for a call of 15 seconds or more and reading is switched on, the call waits in
   `customer.call_ai_all`. Switching on also queues the last 14 days.
2. Every 5 minutes pg_cron calls the Edge Function `call-insights` (cron secret only). It claims 3 calls, downloads
   the recording with the service role and turns it into text.
   - **First choice: the company's own Whisper server.** `CALL_INSIGHTS_STT_URL` is any OpenAI-compatible
     `/v1/audio/transcriptions` endpoint, for example faster-whisper-server / Speaches on the Store Intelligence GPU
     box. It costs nothing per call.
   - **OpenAI only if switched on:** `CALL_INSIGHTS_OPENAI_FALLBACK=on` with `OPENAI_API_KEY`. It uses the
     cheapest transcription model (`gpt-4o-mini-transcribe`) and a daily cap (`CALL_INSIGHTS_OPENAI_DAILY_MINUTES`,
     default 30 minutes). Past the cap, calls wait for the next day. No chat model is ever called.
   - With neither set, the worker does nothing and no call is claimed.
3. The text is read **in code**, with no model and no tokens (`packages/core/src/calling/insights.ts`). Fixed phrases
   in Hindi, Hinglish (Roman and Devanagari) and English decide:
   - interest: hot, interested, not now, not interested or unclear (negation is handled: "nahi chahiye");
   - call back;
   - wrong number;
   - a visit and when ("kal aaungi", "Sunday ko").
   The reading keeps up to three lines that show why.
4. **Insights** (`crm.call_insights`, Super Admin only) shows each reading next to the caller's sheet.
   **Highlighted** covers three cases: the recording says interested, the reading differs from the sheet, or the
   sheet was never filled. The reading **never changes the caller's sheet or the Timeline**. It sits beside them,
   for the Super Admin.

Calls longer than 15 minutes, recordings over 25 MB and calls without an uploaded recording are skipped. Failures are
retried up to 3 times. Logs carry counts and codes, never words.

### Deploy phase 2 (owner)

1. Number check as above. The dry run should list only `0590_crm_calling_offers_upload_insights.sql`.
2. `supabase.cmd db push --linked`. This adds:
   - 2 permissions and 2 sources;
   - the offers, uploads, reading settings and reading tables;
   - offer and channel columns on list rows and calls;
   - 12 entry functions (6 per CRM);
   - the service-only `call_ai_claim` / `call_ai_finish`.
   Existing data is unchanged; list rows and calls get empty offers and channel `phone`.
3. Merge the PR. Vercel deploys the web app. **No new APK**: phase 2 has no Android changes.
4. Only if recording reading is wanted:
   ```powershell
   supabase.cmd functions deploy call-insights --project-ref yimafxhuwgfhvzczqqdd
   supabase.cmd secrets set --project-ref yimafxhuwgfhvzczqqdd CALL_INSIGHTS_CRON_SECRET=<new random secret> CALL_INSIGHTS_STT_URL=https://<your whisper server>/v1/audio/transcriptions
   # optional: CALL_INSIGHTS_STT_KEY=<key of your server>  CALL_INSIGHTS_STT_MODEL=<model name>
   # optional, costs tokens: CALL_INSIGHTS_OPENAI_FALLBACK=on  CALL_INSIGHTS_OPENAI_DAILY_MINUTES=30  (uses the existing OPENAI_API_KEY)
   ```
   In the SQL editor, put the same secret in Vault under the name `call_insights_cron_secret`. Then run
   `select public.schedule_call_insights_jobs('https://yimafxhuwgfhvzczqqdd.supabase.co/functions/v1/call-insights');`
   and press **Switch on** in **CRM > Calls > Insights**. Type secrets in the terminal only, never in chat or Git.

### Owner checklist (phase 2)

1. Permission Management: give **Upload calling lists** to the MIS department (or chosen people). **See call
   insights** stays Super Admin only.
2. As an MIS user: **Calls > Lists > Upload CSV** with 4 rows. Use two offers: one row with an Assigned To name, one
   with a wrong name, and two with none. Tick two people. The result shows "2 of 4" or similar, the people's counts,
   and the left-out row with its reason. The list shows the offer on each client.
3. As one of the callers: **My calls > Next** shows the offer pill, the client details and recent contacts.
4. **WhatsApp call**: WhatsApp opens on the number. Come back: the sheet is open. Save **Connected / Hot**. Then
   **WhatsApp message**: the thank-you names the offer. Send it. The client's Timeline shows the WhatsApp call and
   then "WhatsApp message sent".
5. Dashboard: set **Offer**. **Calling report** shows Given, To call, Calls, Connected, Positive. **CSV**
   downloads.
6. With the worker set up, as Super Admin: **Insights > Switch on**. After a recorded call of 15 seconds or more
   and about 5 minutes, the call shows under **Highlighted** if it qualifies. A manager does not see the **Insights**
   tab.

## Calls section (migration 0591, owner brief 2026-12-21)

Calling moves out of CRM into its own section, laid out like Runo (research 2026-12-21: Runo's app has Home numbers
for Today / Y'day / 7 / 30 days with Overall, Outbound, Inbound, Connected, Not connected, talk time, a customer
funnel and open actions; Allocations; a central dial button; Customers; follow-ups and call logs; SalesMax keeps calls
and WhatsApp on one lead timeline). Colours and type are MK Jewels' own (design tokens), not Runo's.

| Tab | Who | What |
|---|---|---|
| Home | Everyone with **Open Calls** | Period (Today, Yesterday, Last 7 days, Last 30 days); Overall, Outgoing, Incoming, WhatsApp; Connected and Not connected with their share; Missed; Avg and Total talk time; **Customers** (clients called, by where their latest call left them); **Open actions** (Allocations, Follow-ups due, Missed calls, To fill in); **By offer** (calls, connected, interested, still to call). Reviewers switch **Me / Team** and a person. Nothing downloads from Home. |
| Allocations | Everyone | Only the clients given to the person, each with offer, list, who gave it and when, and the call and WhatsApp buttons on the right. Search, list and offer filters. **To fill in** lists calls waiting for their sheet. |
| Call log | Everyone (reviewers: anyone) | Every call made or received, like the phone's history: All, Outgoing, Incoming, Missed, WhatsApp, Not filled in; period; a call opens its sheet. |
| Follow-ups | Everyone | The person's own follow-ups: Due (overdue and today), Upcoming, All, with the call buttons. |
| Team | **Review calls** | Per person: Assigned (in the period), Called, Pending (now), Calls, Connected, Not connected, Interested, WhatsApp, Missed, To fill in, Follow-ups due, Talk time, Last call; totals; then the Calling report. **CSV** only with **Download call reports**. |
| Lists | **Manage calling lists** or **Upload calling lists** | As before. A caller has no Lists tab and cannot make or upload lists. |
| Insights | **See call insights** | As before. |

Calls go through the phone's own dialler; the in-app **Dial pad** of 0591 was removed on 2026-12-21 at the owner's
request. **Call log > Log a call** records a call JewelOS could not see (an iPhone, a computer, another phone): the
number, **I called** or **They called**, Phone or WhatsApp; a number that is not a client needs a **Client name** and
becomes a CRM V1 client (source "JewelOS call", audited `crm_call_client_created`); the call's sheet then opens
(`crm_call_dial` modes `log` and, since 0592, `log_out`).

**A client leaves the list as soon as it is called.** Starting a call from Allocations ties the call to the list row
(`last_call_id`); while the call waits for its sheet the row is under **To fill in**, not in the list. Saving the
sheet ends the row's turn, whatever the outcome (before 0591 a client not reached stayed on the list for three
tries). A call that did not reach the client and has no follow-up of its own gets one: **Call again** in two hours,
for the caller. The sheet may now be saved before the phone reports the call; the phone's talk time still counts.

**Every device.** On an iPhone, another phone's browser or a computer, the call button opens the device's own dialler
(`tel:`: the iPhone Phone app, Phone Link, FaceTime or a softphone) and the sheet is open when the person comes back.
iOS lets no app see calls or their length, and a browser cannot record them: there the talk time and recording are
missing, and other calls are added with **Log a call**.

**The sheet at once (Android app 2).** **Open JewelOS when a call ends** (allowed in **Allow call logging**) brings JewelOS to the
front when a call placed from JewelOS ends, or an answered call from a number the page knew was a client, and the
sheet opens immediately. Android needs **Display over other apps** for an app to come forward from the background;
without it the sheet waits in JewelOS.

**WhatsApp calls (Android app 2).** WhatsApp does not write its calls to Android's call log. With **Log WhatsApp
calls** on and notification access allowed, the app reads only WhatsApp's and WhatsApp Business's call notifications
(ringing, ongoing, missed; never messages) and turns them into entries: in or out, answered, talk time from when the
call connected. WhatsApp shows a saved contact by name, so the app looks the name up in the phone's contacts
(`READ_CONTACTS`) to get the number; a call placed from JewelOS uses the number it was placed with. The page sends
them to `crm_v1_call_report_whatsapp`; a number that is not a client is not kept. There is no recording of WhatsApp
calls. iPhone shows WhatsApp calls in its own Recents, but iOS lets no app read Recents, so iPhones log them by hand.

**WhatsApp linking (later).** Linking the company's WhatsApp so every message lands on the Timeline, a shared inbox
and counts, as SalesMax does, needs the official WhatsApp Business Platform (Cloud API) with coexistence, so the
phone keeps the WhatsApp Business app. Deferred by the owner on 2026-12-21; it needs a provider (Interakt, AiSensy,
Wati, 360dialog) or Meta Tech Provider approval, Meta business verification, and Meta's charges for API messages.

### Deploy (owner)

1. Dry run as above: it should list `0591_calls_section.sql` (after 0589 and 0590).
2. `supabase.cmd db push --linked`. Everyone who had **Make calls** by role, designation, department or name also gets
   **Open Calls**.
3. Merge: Vercel deploys the web app. **Calls** appears under Customers in the menu; CRM no longer lists Calls.
4. Android app 2 (WhatsApp calls, the popup): `scripts/release-mobile.ps1` builds and publishes it. The app asks for
   notification access, contacts and "Display over other apps" only when the person switches the feature on.

### Owner checklist (Calls section)

1. As a CRM caller: the menu shows **Calls**; CRM has no Calls page; `/crm/calls` opens `/calls`.
2. Home shows the numbers for Today; **Yesterday**, **Last 7 days**, **Last 30 days** change them; no CSV anywhere.
3. Allocations lists only that person's clients, with **Not contacted**, the offer, list and **Given by**. Press the
   phone button: the client leaves the list and sits under **To fill in** until the sheet is saved. Save **No answer**:
   **Follow-ups** shows **Call again** for that client.
4. The caller has no **Lists** or **Team** tab, even at `/calls?tab=lists`.
5. As a manager: **Team** shows Assigned, Called, Pending, Connected, Not connected, Interested per person; **CSV**
   downloads the report. A person given **Upload calling lists** (Permission management > Calls) sees **Lists** with
   **Upload CSV** and can give calls to anyone.
6. On an iPhone the phone button opens the Phone app with the number and the sheet waits. **Call log > Log a call**
   with a new number and a name makes it a CRM V1 client and opens the sheet.
7. With the app: allow **WhatsApp calls** and **Open JewelOS when a call ends** in **Allow call logging**; a WhatsApp call
   with a client shows in **Call log** under **WhatsApp**, and a JewelOS call brings the sheet up as soon as it ends.

## Every call on the phone (migration 0592, 2026-12-21)

The owner's tests: a call to a client dialled from the phone's own dialler, with JewelOS open as a web page, did not
appear; a call from Sanket Kadam to Sreejith showed for neither as incoming or missed; and opening WhatsApp only to
send a message was logged as "Called on WhatsApp". Reasons: a web page cannot see a phone's calls on any phone; the
Android app logged only calls placed from JewelOS and calls with clients; and opening WhatsApp created the call.

**What changed.**
- With call logging allowed (Android app), every call on the phone is reported: calls placed from JewelOS, calls
  dialled from the phone's Phone app or contacts (the app notes when the phone goes off the hook with nothing ringing
  and reads the number from the call log when it ends), received, missed and **rejected** calls (Android's
  `REJECTED_TYPE`). An incoming call whose number Android did not pass also takes it from the call log.
- `crm_v1_call_report` keeps them all. A client's call is as before: on the Timeline, with its recording, waiting for
  its sheet. A call with any other number is kept with no client (`calls_all.client_id` null): only in its own
  person's **Call log**, never seen by reviewers or on Home's client figures, no recording uploaded, no sheet asked,
  no follow-up. A colleague's number is named "JewelOS: <name>" from `user_profiles.personal_mobile` /
  `official_mobile`. The person button saves the number as a CRM V1 client (`crm_v1_call_make_client`, audited);
  the call then goes on the new client's Timeline.
- Call log has **Rejected** (also counted in **Missed**). Home counts `not_clients` and `rejected`.
- The web sends these calls to CRM V1 only (Calls is on CRM V1); calls placed from a CRM V2 page still report to V2.
- **Three separate buttons**: **Call** opens the phone's own dialler (`tel:` on iPhone, browsers and computers;
  `ACTION_CALL` in the Android app); **WhatsApp call** opens WhatsApp on the number without logging anything
  (`crm_v1_call_whatsapp_open`, audited `crm_whatsapp_opened`), and on return JewelOS asks **Called** (opens the
  sheet), **Messaged** (keeps "Messaged on WhatsApp" on the Timeline) or **Neither**; in the Android app with
  WhatsApp calls allowed, a WhatsApp call is logged by itself and only **Messaged** is offered. **WhatsApp
  message** writes the message, keeps it on the Timeline and opens WhatsApp to send it.

**Who sees a call between two staff.** Each person's calls come from their own phone. When Sanket calls Sreejith,
Sanket's phone reports an outgoing call and Sreejith's phone reports an incoming, missed or rejected one. Sreejith's
side appears only if Sreejith uses the JewelOS Android app with call logging allowed and the call log allowed. An
iPhone cannot report it: iOS lets no app read call history, so iPhone users add calls with **Log a call**.

**When it shows.** JewelOS open or in the background: within about 10 to 30 seconds of the call ending, once Android
has written the call log and the recording. JewelOS closed: the call waits on the phone and goes up the next time
JewelOS is opened.

Needs the Android app built after this change (`scripts/release-mobile.ps1`).

### Owner checklist (every call)

1. Install the new APK on an Android phone and allow everything in **Allow call logging** (since 0594).
2. Dial a client from the phone's own Phone app: the call shows in **Call log** under **Outgoing** and its sheet opens.
3. Call a colleague who also has the app with call logging allowed: your log shows **JewelOS: <their name>** under
   Outgoing; theirs shows you under Incoming, or under **Missed** and **Rejected** if they rejected it.
4. Call any other number: it shows in your Call log only, with the person button; a manager's Call log does not
   show it. Press the person button, type a name, **Save as client**: it becomes a client and the call is on its
   Timeline.
5. Press **WhatsApp call** on a client, only send a message, come back: choose **Messaged**; no call is logged and the
   Timeline shows "Messaged on WhatsApp". Repeat and choose **Called**: the sheet opens.
6. On an iPhone: the phone button opens the Phone app with the number; **Call log > Log a call** adds a call.

## The phone's whole call history (migration 0594, app 3, 2026-12-21)

The owner's test after 0592: on Sreejith's phone the calls he received showed in Call log, but the calls he made
(to Sanket Kadam, to his father, to a number outside JewelOS) did not. Two reasons: the installed app (1.0.22) was
built before 0592, so it never followed calls dialled from the phone's own dialler; and following the phone's state
misses any call during which Android did not wake the app.

**App 3 reads Android's own call history**, the way Runo and Salestrail do. Whenever JewelOS is open (and every
time a call ends) the app takes the rows written since the last one it took (`CallLog.Calls._ID`, so a long call
written late is not missed), from one day before logging was allowed: outgoing, incoming, missed, rejected and
blocked calls, to and from anyone, each once as entry `l-<row id>` with its talk time; answered calls also get the
phone recorder's file. A call placed from JewelOS stays its own entry (`o-...`) and its history row is skipped.
`CALLS_BRIDGE_VERSION` is 3.

**The server joins duplicates.** `crm_*_call_report` treats a report without a JewelOS call id as the call already
logged for that person, number and direction within two minutes, whether an earlier app reported it or it was placed
from JewelOS (then the history completes the JewelOS call and the app's own report brings the recording).

**Who sees what.** A client's call is as before. A call with any other number is now also seen by people with
**Review calls**, for staff of the franchises they see (`customer.call_visible`), and its recording is uploaded and
playable like a client's. It still has no Timeline, sheet or follow-up, and AI never reads it (only clients' calls
are queued for **Insights**).

**Whose phone is read (owner 2026-12-24, migration 0615).** Only people with **Take calls from the phone's history**
(`calls.phone_history`) have their phone's calls taken: by default the CRM department (role `crm`), every CRM and Sales
department (0615 grants it to each active department that `crm_department_choice` names `crm` or `sales`, managers in
them included; audited as `calls_phone_history_departments`), and Super Admin (who has every permission). For anyone
else who can make calls:

- The web app does not open **Allow call logging**, does not look up a ringing number, and drops on the phone every
  call it found by itself (the phone's history, a ringing call, a WhatsApp call) without sending it (`calls.ack`). A
  call placed with JewelOS's Call button still goes up with its talk time and recording.
- The server answers `dropped` (`phone_history_off`) for every such call in `crm_*_call_report` and
  `crm_*_call_report_whatsapp`, so an older page or app cannot store one either.
- Calls taken from a phone are marked `calls.from_phone` (filled in for older calls: a device entry without a
  `crm_call_started` / `crm_call_logged` audit). `customer.call_scope` (Home, Call log, Team, Insights, the reports) and
  `crm_*_call_get` leave out such calls of a person who does not have the permission now. Nothing is deleted, and a
  client's Timeline keeps its entries; giving the permission back shows the calls again. Home's "Missed calls" and
  "Calls to fill in" counts still count a client's missed call taken before.
- A phone that already allowed call logging keeps reading its own history (the app has no switch to stop it; only a
  new APK could add one), but nothing read leaves the phone.

Change who is read in Settings > Open permission management > **Who has access** > Take calls from the phone's history
(**Only these**: tick departments, designations or people). The check runs on the server on every report.

**Office phones only (owner 2026-12-24, migration 0616).** Office numbers are on separate office phones, recorded in
Users as each person's **Official mobile**. Personal call logs are never used: a person chosen above is read only if
Users has an office phone for them that is not also their Personal mobile (`customer.office_phone_status`). Since 0628 every
official number counts (`customer.office_phones`): their Official mobile, their **More official numbers**, a shared phone they
are **Used now by**, and a phone of their designation or department when there are phones enough for everyone in it. With more
people than phones nobody is guessed, since that could read a personal phone: name the person under Used now by.
 Without one nothing is connected and nothing is an error:

- The Android app shows **No office phone number** ("You don't have an office phone number in Users, so the calls on
  this phone are not logged.", or that the office number is their personal number) once per app start, instead of
  **Allow call logging**, and drops what the phone holds as for people not chosen. Calls placed with the Call button
  are still saved. The page asks `calls_phone_history_status()` first and syncs nothing until it answers, so a failed
  read never drops a CRM person's calls (it is tried again every 30 seconds).
- With an office phone, **Allow call logging** names it by its last four digits ("your office phone (••••••1690)").
- The server drops such calls with reason `no_office_number`, and earlier calls taken from that person's phone are not
  shown (0615's rule, widened). Adding the office number in Users shows them again and starts reading.
- **Who has access** for Take calls from the phone's history marks each person without one ("No office phone number:
  not read", "Official number is the same as the personal one: not read", or "Shares an official number: choose Used now by in
  Users > Official numbers") and counts them (`calls_office_phone_missing()`,
  people who manage permissions only; no numbers are sent).

The office number is the one in Users; the app cannot see which phone it runs on, so install the JewelOS app with call
logging on the office phone.

**No switches (owner 2026-12-21).** Calls > Home has no Phone setup. In the Android app **Allow call logging**
opens by itself whenever something is missing (once per app start if closed) and asks for each permission in turn;
`calls.settings` only switches logging on, so once allowed it cannot be switched off from JewelOS. An app older
than 3 shows no setup sheet (since 0595) and is left to its update prompt. Calls > Home shows nothing about it.

**Screens.** The Calls pages wrap onto a second line on a phone (no sideways scrolling), in this order: Home, Call
log, Allocations, Follow-ups, Team, Lists, Insights. Allocations (clients given to you to call) and Call log (calls
made and received) stay separate. The Call log filters wrap onto a second line.

### Owner checklist (app 3)

1. Run `scripts/release-mobile.ps1` and install the new APK on every Android phone (Settings > About shows 1.0.23 or
   later). Open JewelOS: **Allow call logging** appears; press its button until every line is ticked.
2. Call anyone from the phone's own Phone app (a colleague, a relative, any number), then open JewelOS: within about
   30 seconds every call shows in **Call log** with the right direction and talk time; today's earlier calls are
   there too.
3. Reject an incoming call: it shows under **Missed** and **Rejected**.
4. As Super Admin: **Call log** > Person shows each person's calls, including numbers that are not clients, and the
   recordings play.
5. Calls > Home has no switches; with everything allowed **Allow call logging** no longer opens.

## The interaction form at once (migration 0595, app 3, 2026-12-21)

The owner's test: a client called Sreejith; the after-call sheet came about a minute later, his calls to the same
client were missing (the old app 1.0.22), and a recorded call showed "This call has no recording".

**The sheet at once.** The phone used to hand a call over only after it had looked for the recording for up to 45
seconds, and the sheet waited for that. Now a call goes to the server as soon as Android has written it (about a
second after it ends), so its sheet opens at once; the phone keeps looking for the recorder's file for up to three
minutes (`recording_wait`) and reports the call again with it. The page does not send a waiting call again until then.
After each call the app tells the page again 1, 3 and 5 seconds later, and the page asks every 1.5 seconds while a
call has just ended.

**JewelOS comes forward.** With **Open JewelOS when a call ends** allowed, JewelOS comes to the front when a call
placed from JewelOS ends, and when a call with a number known to be a client's ends: answered incoming calls and calls
dialled from the phone's own dialler (read from the call history a second later). The page tells the app which numbers
are clients' (`calls.mark`, last ten digits of up to 3000 numbers, app-private) whenever it logs a client's call or
names a ringing client. Personal calls do not bring JewelOS forward; they are still logged.

**Recordings.** A recording found after the call was logged, also one first marked "not found", is uploaded to the
same call. Recordings exist only where the phone's own recorder saves them (see "Phone setup").

**The interaction form.** Calls > **Settings** > **Interaction form** (Calls > Lists before 0596) links one published Forms Library form
(`crm_v1_call_link_form`, audited `crm_call_form_linked`, table `customer.call_settings`). It opens at once in every
client call's after-call sheet, under how the call went; a calling list's own form comes first. Linking needs **Link
the interaction form** (`calls.link_form`): Super Admin by default, given to anyone in Settings > Permission management
> Calls.

**Old apps.** **Allow call logging** shows only in app 3; older apps get the app's own update prompt.

### The form fills itself (migration 0624, 2026-12-25)

When the sheet opens the form, four questions are already answered and stay editable:

| Answer | Comes from |
|---|---|
| Phone number | The call's other number (incoming: the caller, outgoing: the number dialled), as `+<country><number>`; never the employee's own number. A masked number (no **See full phone numbers**) or a withheld one leaves it empty. |
| Client name | The client the call already shows (CRM V1 call record). Unknown: empty, typed by hand. Changing the number clears it while nobody has edited it. |
| Store | The signed-in person's branch in Users, only when exactly one choice of the question is that branch (by id, code or name); otherwise empty. |
| Attended by | The signed-in person (not the call's caller when reviewing someone else's call), only when they are in the question's list of people. |

Which question gets which: a question's own **Autofill from** in Form Builder (Advanced settings: "The call's phone
number", "The call's client name", "Signed-in person's store", "Signed-in person"), else the choices saved in Calls >
**Settings** > **Interaction form** > **Opens filled in** (for the linked form only, `customer.call_settings.autofill`,
saved by `calls_save_form_autofill`, `calls.link_form`, audited `calls_form_autofill_saved`; linking another form
clears them), else a safe suggestion: the one phone question for the client, the one question asking the client's name
("Name", "Client name"...; never a staff, referrer or family name), the one Store/Branch question, the one "Attended
by" Users question. Two possible questions means no suggestion. **None** switches a source off. A calling list's own
form uses only its questions' own settings and the suggestions.

Rules: opening answers are not edits (the sheet's "leave without sending" question comes only after the person changes
something); a saved answer, a hidden or locked question always wins; the form is not refilled by a late recording or a
refresh, and a new call starts a new form. A number other than the call's is sent only on the second **Send form**
("This is not the call's number ..."), and the call itself keeps its own number and client. In a call's form the
client lookup by phone is off (it reads the forms' CRM, not the call's), and **Verify customer** reads the call's CRM.
The form is no longer inside the sheet's own form, so **Send form** never saves the call; **Save call**, **Save and
call next** and **Later** ask once before leaving answers typed in an unsent form. Nothing here supplies or authorizes
an answer on the server: the answers go through the form's normal validation.

### Owner checklist (0595)

1. Calls > **Settings** > **Interaction form**: choose the form built in the Form Builder ("Saved").
2. With app 3 installed and logging allowed: have a client call the phone, answer, hang up. JewelOS comes to the front
   and the sheet opens within a few seconds, with the form open.
3. Call the same client from the phone's own dialler: the call shows under **Outgoing** and its sheet opens.
4. A minute later the call's Timeline entry has **Play recording** (on phones whose recorder is on).
5. (0624) Open Calls > **Settings**: under the linked form, **Opens filled in** shows which question each answer
   fills. Sign in as a salesperson, call a known client: Phone number, Name, Store and Attended by are already
   answered; change one and **Send form**; check the submission in Forms > My submissions and the call's "sent" line.
   Repeat with an incoming call, another person at another store, and a client without a name.

## Permissions at the first start, the recorder, Refresh (2026-12-21, app 3)

**Everything at once.** In the Android app **Allow call logging** opens as soon as JewelOS opens for a person with
Calls and asks for each step by itself, one after another: Android's own permission questions (phone, call log,
audio files, contacts, calling), then notification access, then Display over other apps, then the Phone app's call
settings (`TelecomManager.ACTION_SHOW_CALL_SETTINGS`) to switch auto call recording on. A step Android refused for
good shows **Open Android settings** (the app's own settings). Steps: Call history, Call recordings, WhatsApp calls,
Call form over any screen, Phone app recording.

**The recorder.** Android cannot read the Phone app's recording switch. The app notes whether recordings are found:
"ok" once one is, "missing" after two answered calls of 10 seconds or more in a row without one. The step is done once
the person was taken to the call settings, and asked again (at the next app start) when recordings go missing. Phones
whose Phone app is Google's skip it: that app keeps its recordings where no other app can read them.

**Refresh.** Calls has **Refresh** at the top of every tab: the phone's calls go up now, every list reads again, and the
person's newest call of the last half hour still waiting for its sheet opens it. It works in the app, a phone browser
and a computer.

**WhatsApp.** In the app with WhatsApp calls allowed, nothing is asked after WhatsApp opens: a call is logged by itself.

**Browsers and iPhones.** A web page, on any phone or computer, and every iPhone app are not allowed by the phone to
see its calls, its call history or the Phone app's recordings, so none of this can be asked for there. In a browser:
the call button opens the phone's dialler, the sheet is open on return, **Refresh** opens a sheet still waiting, and
**Call log > Log a call** adds any other call. Calls with recordings need the Android app.

## Redesign, Settings and deleting calls (migration 0596, 2026-12-22)

**Layout (owner: clean, no cards, nothing unneeded, simple for people new to software).** The same in Classic and
Focus (the owner did not say how far "Focus layout in Classic" should go; this applies it to Calls only). A title
**Calls** with **Refresh**; one row of page names with an underline (Home, Call log, **To call** (was Allocations),
Follow-ups, Team, Lists, Insights, **Settings**); then the page. Every page is a toolbar of filters (dropdowns and a
search box that wrap on a phone) over a flat list of rows separated by hairlines: the person, one line of facts, and
the actions on the right (WhatsApp message, WhatsApp call, the gold Call button). Home: **To do** (only what is
waiting: Clients to call, Follow-ups due, Calls to fill in, Missed calls) and **Numbers** (Calls, Connected, Not
connected, Missed, Talk time) and **By offer**; the Customers breakdown is gone. Call log is grouped by day with a
search. The after-call sheet keeps its fields with the boxes flattened.

**The sheet at once.** In the app a call placed from JewelOS opens its sheet behind the dialler, so it is there when
the call ends, and fills in the talk time when the phone hands the call over. An incoming call is handed over the
moment it ends from what the phone saw while it rang (`r-` entries; the call-history row is joined to it by the
server); a call dialled from the phone's own dialler is read from the history every quarter second, so the sheet
opens about a second after the call ends. Needs the Android app built after this change.

**Settings** (people with **Link the interaction form**): **Interaction form**, the Forms Library form every call's
sheet opens.

**Deleting calls** (`calls.delete`, **Delete calls**, Super Admin by default; `crm_v1_call_delete`): Call log >
**Select**, tick calls or **Select all**, **Delete**, confirm. A call goes with its Timeline entry and the follow-up
that entry opened, a calling-list client goes back to its list, and its AI reading goes. Each deletion is audited
(`crm_call_deleted`, without the number). The recording file stays in private storage, unreadable without its call.

**Size budget.** The owner raised the web total from 1,400 to 1,420 KiB for this change.

## Premium design (owner, 2026-12-22)

Replaces the layout above in both interfaces; what each action does is unchanged. Home (and To call on a computer) opens
with the next client to call and Call, WhatsApp, Skip. From 1180 px in Classic, To call is a desk of three columns: the list, the
client with the after-call sheet inside the page, and My day with earlier contacts. Elsewhere the after-call sheet is the
usual drawer. My day and Calls by hour are counted from the calls already read for the page.
With nobody to call and no call being filled in, the middle column is left out and the list takes its room, two calls
side by side; **Fill in** brings the middle back with the after-call sheet (owner 2026-12-30).

## Validation done for this change (2026-12-19)

- Postgres 16 with a local stand-in for Supabase's auth/storage/vault/cron schemas: every migration through 0588
  applied in order. `supabase/tests/0588_crm_calling.test.sql` passed its 65 assertions. The full pgTAP suite gave the same
  results before and after the change, apart from the new test and the corrected `0566` count. Many suite files
  cannot run on that stand-in, so this is not the Supabase CLI run.
- `packages/core` vitest (1,953 tests), web vitest (1,470 tests), web and data/api-client `tsc`, mobile vitest and
  `tsc`. One mobile theme test fails the same way on `main`.
- Kotlin: compiled with kotlinc 2.1 against stubs of the Android and React Native APIs it uses, with the React Native
  signatures checked against React Native 0.86.2's sources. **Not built with Gradle and not run on a phone.** Steps
  2–7 of the owner checklist are the first device test.
- Web production build and `scripts/check-web-performance.mjs`: startup 263.5 KB gzip (limit 300 KiB), total JS
  1,374 KB (limit 1,400 KiB; close to the limit).
- Not proven: the hosted storage signed-upload flow end to end, and recorder file discovery on each phone brand.
- Calls section (2026-12-21): on the same stand-in, 0589, 0590 and 0591 applied in order; `0591_calls_section.test.sql`
  passed its 44 assertions (section permission, telecaller without CRM, CRM access alone refused, allocations leaving
  the list, retry follow-up, sheet saved before the phone's report, dial pad, WhatsApp calls, Home, Team), with 0588,
  0590, 0566, 0557, 0558, 0535, 0563 and 0384 still passing. Web, core and mobile tests and the web build passed. Not
  proven: the Kotlin of app 2 (built only by the release script), WhatsApp's notification texts on each phone and
  language, and the popup on each Android version.
- Phase 2: on the same stand-in, 0589 (Attendance) and 0590 applied in order; `0590_crm_calling_offers_upload_insights.test.sql`
  passed its 44 assertions, with 0588, 0566, 0557, 0558, 0535, 0563 and 0384 still passing. The rule reader has its own
  tests in core, and the Edge Function worker has 6 Deno tests (run with a local stand-in for `@std/assert`). Not proven:
  a real Whisper server, the hosted cron call, and Hindi call audio from real phones (the phrase list will need tuning
  from real transcripts).

## Open points

- **Retention.** Recordings are kept until deleted. Decide a period (for example 90 days) and add a cleanup job.
- **Consent.** In India, recording your own calls is generally allowed, but tell clients (some built-in recorders
  announce it). Consider a line in the store's privacy notice.
- **Two CRMs.** An incoming call is logged in CRM V1 if the number is a CRM V1 client, otherwise in CRM V2. A
  number in both is logged in CRM V1 only.
- **Kiara.** No read tool for calls, offers, the report or transcripts (customer conversations). Follow-up tasks from
  calls are ordinary tasks.
- **Transcript retention.** Transcripts are kept with the call. Decide a period together with recordings.
- **Runo data.** The existing Runo sheet import (0407/0446) is unchanged. Runo calls and JewelOS calls appear side
  by side on the Timeline.

## App 4: the call form over any screen (migration 0600, owner 2026-12-22)

When a call with a client ends and JewelOS is not on the screen, the Android app (from version 4, with "Display over
other apps", the setup step **Call form over any screen**) opens a small card over whatever is showing, like Runo's:
**JewelOS · After the call** with **Close**, and below it the web page `/calls/sheet`. The page is the same signed-in
web app; it hands the phone's calls to the server and opens the call's form exactly as in the app. When the form is
saved or skipped, or there is nothing to fill in, the card closes itself. The card answers only the pending, status,
ack, upload and mark commands, with its own nonce, and loads only the JewelOS origin. With JewelOS on the screen, the
app opens its own sheet as before.

## App 5: fake location check (migration 0620)

The calling bridge also answers `location.check` (`LocationCheck.kt`) for Attendance: whether Android marks the phone's latest position as made up. Nothing about calls changed. See `docs/ATTENDANCE.md`, "Safeguards".

## Phones, a faster form and added calls (migration 0633, owner 2026-12-26)

**Phones (Team, "Review calls").** Everyone who can make calls (`calls.view` and `crm.make_calls`), in the franchises
the reader sees, as **Working** or **Not working** with the reason. The page tells the server what the phone allows
(`calls_phone_seen`: the steps of **Allow call logging**, the app version, or only "iPhone" / "Android browser"; never
a number) four seconds after JewelOS opens and when the person comes back from Android's settings, only when it changed
or every six hours. `customer.call_phones` keeps the ten newest devices per person, has row security and no grants, and
is read only through `calls_team_phones` (Developer Mode part **Team**).

**Every employee (migration 0651, owner 2026-12-26).** The list showed only people with **Make calls**, so the Sales team was
missing. It now has everyone active who may sign in and whom the reader may see, with where they use JewelOS: **On the app**,
**Phone browser**, **Computer only**, **Signed in, device not known yet**, **Never signed in**. The page reports the device for
everyone (`DeviceReport`, `calls_phone_seen`), callers or not; before a page has reported, the sign-ins (`auth.sessions`) say it
where they can. Views: **Everyone**, **Calls coming in**, **App, no calls**, **Browser only**, **App not opened**, by department
or name. **No right to make calls** means the server takes no call from that phone: give **Make calls** in Permission management.

A finished call answers before the client's figures are worked out again: `customer.client_stats_queue`, emptied every minute by
`customer-client-stats`. A call that just ended goes up alone when more than five wait.

| Shown | Why | What to do |
|---|---|---|
| Working | Everything allowed, or a call came from the phone in the last 7 days | Nothing |
| Not allowed: ... | Calls come, but that step is missing | Open JewelOS on the phone, **Allow call logging** |
| Call history not allowed on the phone | Android refuses the call history | The same; then **Open Android settings** |
| Old app, needs the update | Calling app older than 3 | Install the latest app |
| App not opened for 3 days | Nothing was handed over since | Open the app |
| App not opened yet | The phone has not reported since 0633 | Open the app |
| Uses the browser, app not installed | An Android phone's browser | Install the app |
| iPhone, calls are added by hand | See "Added calls" | **Add calls** |
| No office phone number in Users / Office number is the personal number / Shared office number, nobody named for it | 0616, 0628 | Correct it in Users |
| Not chosen for call history | No **Take calls from the phone's history** | Permission management |

**The form at once.** Before, seven steps ran one after another between the end of a call and its form. Now:
- the server answers a reported call with the call itself (`call`, for calls of the last 15 minutes), so it is not read again;
- the sheet opens when its call is saved, before recordings are uploaded and the phone is told to forget the call;
- the phone history answer of last time (`on`, for the same person, on that device) is used while it is checked again;
  the server still refuses calls it may not take;
- the page code, the form's code and the linked form's questions download while the call is being saved;
- the phone is asked twice a second for the first 12 seconds, the newest call goes up first, and the floating card waits
  up to 12 seconds for a phone that is slow to write its call log instead of closing.
Without **Call form over any screen** Android does not let the form open over other apps: it opens with JewelOS. The
time Android takes to write its call log (usually one or two seconds) cannot be shortened from the page.

**Added calls.** Neither Safari nor any iPhone app may read the iPhone's call history or WhatsApp's calls: Apple gives no
permission to ask for. The same is true of every phone's browser. So **Call log > Add calls** adds up to 20 calls at
once (`crm_v1_call_add`, `crm.make_calls`): number, Phone or WhatsApp, I called / They called / I missed it / They did
not answer, minutes, date and time in the last 30 days, and a name only for a new client. A client's call goes on the
Timeline and waits under **To fill in**; any other number stays a call with a number. A call within two minutes of one
already in the person's log is not added twice. They are the person's own entries (`from_phone` false), so an office
phone number is not needed. Each is audited (`crm_call_logged`, `added`). Calls started from JewelOS on an iPhone still
open their form by themselves.

**Permissions.** None added: Phones uses `crm.review_calls`, adding uses `crm.make_calls`. **Kiara**: no read tool; the
app help describes both.

### Deploy (owner)

1. `supabase.cmd db push --linked --dry-run` lists only `0633`; then push.
2. Merge the web app. No new Android app is needed.

### Owner checklist (0633)

- [ ] Calls > **Team** opens with **Phones**; after people open JewelOS once, every employee is listed with their device and the reason calls do not come.
- [ ] On an Android phone take back the call log permission in Android's settings and open JewelOS: the person leaves **Calls coming in**; allow it again and they move back.
- [ ] Call a client from the phone's own dialler and hang up: the form opens over the screen within a few seconds, with the linked form's questions already there.
- [ ] On an iPhone: Calls > Call log > **Add calls**, two calls (one WhatsApp) with minutes: both are in the log and on the clients' Timelines; adding the same call again says it was already in the log.
- [ ] Someone without **Review calls** has no **Team** tab.

## Calls in the background (migration 0657, Android app 6, 2026-12-28)

Until 0657 a phone handed its calls over only while a JewelOS page was open: they came 2 to 20 hours late, or not at all. Sales
was chosen for call history but refused, because reporting also asked for **Make calls**.

**How it works**

| Part | What it does |
|---|---|
| `CallSync.kt` | Sends ended calls to `calls_phone_sync_v1`: from `AlertsService` every minute and when Android writes a call (`ContentObserver`), after each call (`CallStateReceiver`), on the 15-minute alarm, after a restart and an update. Proves itself with the phone's device id and secret of 0600; no session on the phone |
| `calls_phone_sync_v1` | Checks the device like `pull_push_notifications_v1`, then saves the calls **as that person** through the page's own `crm_call_report__v2` (same rules: Calls section, `calls.view`, `calls.phone_history`, office phone). The check-in gate does not apply. One bad call does not hold the others back |
| `take` | The phone sends no call data before the server has answered `take: true`, and stops when it says false |
| Comparison | Once an hour the phone lists its call history of 3 days; the server answers with the ids it does not have and the phone sends them again. `customer.call_deletions` keeps deleted calls from returning. `phone_was_anothers` leaves out calls from when another person was signed in on the phone |
| One row, one call | `calls.phone_log_id` is the history row of a call dialled from JewelOS or seen ringing. A redial seconds later is its own call, and a new phone whose history counts from 1 again is not taken for the old one (both were lost before) |
| Page | Still adds recordings and opens the after-call form. Calls stay on the phone until the page took them |

**Problems.** `customer.call_phone_problem(person)` names the first thing that stops a person's calls: `no_office_number`,
`not_allowed` (call history), `signed_out`, `old_app` (a day after the first phone has app 6), `refused` (10 minutes), `missing`
(20 minutes), `silent` (no word for an hour in the person's shift, else 12:00 to 20:00; not on a day off, holiday, leave or
after check-out). It is asked at every report and every 5 minutes (`calls-phone-watch`). A new one is kept in
`customer.call_phone_issues` and told once: one alert for all that started together, written straight into Notifications since 0658
(production has no rule for `system_alert`, so 0657's queued event reached nobody; Android alerts arrive within a minute), and
the pop-up `CallPhoneProblems`: since 0665 once a day per person, when JewelOS is opened (`calls_phone_daily_alert_v1`, which
keeps the day in `customer.call_phone_alert_days`, so a phone and a computer do not both show it).

**On the phone.** "Keep JewelOS running" asks Android to lift the battery limit; "One more switch" opens the maker's own list on
Xiaomi, Oppo, Realme, Vivo, Huawei and Honor. The notice "JewelOS is on" is the foreground service.

**Limits.** An iPhone shows no app its calls. Hidden numbers have nothing to log them by. A phone that is off, or on which JewelOS
was force-stopped, sends nothing until JewelOS is opened: that is what the `silent` alert is for. Recordings need the page.

**The two copies of the Kotlin code** (`src/features/webShell/calls` and `android/.../calls`) must be the same; the release builds
the second. `calls.sources.test.ts` checks it (0620's `LocationCheck.kt` was missing there because `.gitignore` hid the folder).

### Deploy (owner)

1. `supabase.cmd db push --linked --dry-run`, then without `--dry-run`. Older apps keep working as before.
2. Merge the pull request (web), then `scripts\release-mobile.ps1` from `main`. Every phone installs the update once.
3. Each person opens JewelOS once and presses the buttons it shows. Then Calls > Team > **Phones** says for each phone that all
   calls of the last 3 days are here.

**Stop:** `select cron.unschedule('calls-phone-watch');` stops the alerts. Taking **Take calls from the phone's history** away stops a phone.

## Waiting for the app, and Call Diagnostics (migration 0668, Android app 8, owner 2026-12-30)

**What went wrong.** On several phones "Allow call logging" said "5 of 5 allowed" and, beside it, "The phone did not answer. Try
again.". Five separate causes:

| Cause | Where | Now |
|---|---|---|
| Every request had 20 seconds, also those that wait for a person to answer Android's questions. The error then stayed after the step was done. | page, all apps | `nativeCalls.ts`: such a request goes on while the app answers `calls.status`, at most 5 minutes; a read is asked again once after 10 seconds; an error belongs to its step |
| `calls.sims` was read by the parser but not passed on by the screen, so it never got an answer. | app 7 (never released) | one list of kinds (`CALLS_KINDS`); an unknown or unreadable request is refused, a kind the screen forgets fails the type check |
| All requests share one queue, and a sign-in on the phone waited there for the lock of a background round that was waiting for the network. | apps 6 and 7 | `CallSync.forget` never waits (an `era` makes late answers void); two queues in `CallsModule` |
| The notifications' question and call logging's could be put to Android together. Android cancels the second, which came back as refused for good. | page and app | one question at a time, in both |
| Android's "run in the background?" lies over the app without hiding the page, so the page was not told that it was answered and "Keep JewelOS running" stayed. | page | `onPhoneReturn`: also the window's focus and, from app 8, `calls.active` |

**Allowed is not arrived.** After the last step the setup asks the server (`calls_my_phone_v1`) whether this phone's calls arrive.
**This phone cannot record calls** ends the asking for a recorder on phones without one; Team > Phones still says so. "Keep JewelOS
running" closed with **Not now** comes back after a day, and never once the phone is allowed to run.

**Calls without Make calls.** `calls.view` without `crm.make_calls` (salespeople whose office phone is logged) used to open pages that the
server refused. The page now says what is and is not switched on. Who may call is unchanged: an admin gives **Make calls**.

**Calls > Diagnostics** (`CallDiagnosticsView`, `packages/core/src/calling/diagnostics.ts`), for people with **Review calls** (Team's
permission, seen people as in Team) and with its own Developer Mode switch, `calls.diagnostics`. Logging, calling and recording are judged
apart. The page tells the server what the app says about the phone when something changed and every six hours (`calls_phone_facts_v1`):
app 8's own `calls.diagnostics`, or what an older app answers to `calls.status` and `alerts.status`. `customer.phone_facts` keeps only its
own list, refuses anything with nine digits in a row, and takes errors only as short codes. `calls_diagnostics_v1` says how many calls were refused, never the
text of the error. In the app, **Run Diagnostics** checks the phone in hand and **Retry Connection** starts the service and hands calls
over at once (`calls.restart`; before app 8 by registering the phone again). A phone elsewhere can only be asked on that phone.

A SIM, a make and a model are read with public Android functions. Sleeping on Samsung is read from the standby bucket and the background
restriction (`UsageStatsManager`, `ActivityManager`); Samsung has no function to change it, so the page says where the switch is.
Whether the Phone app records is known only from recordings found: until one was seen the page says "No recording seen yet".

**Order.** Apply 0668, merge, release the app, publish the web version. The page works with the old database (the report and the arrival
check fail quietly, Diagnostics says it cannot be read) and with apps 3 to 7. **Way back:** revert the web commit; the added columns and
functions may stay.

## "Add interaction" after every call, and a setup that must be finished (Android app 9, owner 2026-12-31)

**The pop-up.** The moment a call ends, a small card lies over whatever is on the screen, also over Truecaller's: the number or the phone's
own contact name, the talk time and **Add interaction**. Android draws it itself (`CallOverlay.kt`, an overlay window), so nothing loads and no
internet is needed. Apps 4 to 8 opened a web page in a window there: it took seconds, showed only its title bar (its size was set before its
content), and under **By official number** it was never given a call.

| Step | How |
|---|---|
| Which calls | Every outgoing and every answered incoming call on an official SIM, for people with **Make calls** (`calls.form`, switched on by the page, off at sign-out). Not missed calls, not other SIMs. Under **By designation** only known clients' calls |
| At once | An answered call: at once. A call dialled from the phone's own dialler: at once when Android names the SIM or every SIM is official, and the number follows; otherwise when Android has written the call, about a second later |
| Pressed | JewelOS comes to the front; `calls.form` answers, once, which call it was (`EndedCall.tsx`). The call is looked for until it has arrived, up to 15 seconds |
| A number that is no client | **New number**: **Client name**, **Save as client** (`crm_v1_call_make_client`), then the form; or **Not a client** |
| Not pressed | It goes when the next call starts, or after five minutes. A client's call waits under **To fill in** |
| Placed with **Call** in JewelOS | JewelOS has the form open; the card goes when JewelOS is back on the screen |

JewelOS does not open a form by itself for calls that get the card. The page `/calls/sheet` stays only for apps 4 to 8.

**The linked form is the form.** With a form linked in Calls > **Settings** > **Interaction form** (or the calling list's own), the after-call
sheet is that form and nothing else: **Send form** also saves the call. Its outcome is what the phone saw (Connected or No answer), interest and
notes stay empty, and a **Follow-up** is added only when ticked. If only saving the call fails, **Save call** tries that again without sending
the form twice. JewelOS's own questions come only when no form is linked, for a call saved before, and for someone the form is not shared with
(the form's roles in the Forms Library). Figures by interest (Interested, Hot) count only calls saved with those questions.

**Allow call logging is locked** until every step is done, for people whose calls are taken (`phoneSetupSteps`): the steps before, and
contacts, notifications, the battery limit and the makers' own switches (`access.popup_background`: Xiaomi and Vivo ask one permission
more for a window over other apps). Each settings step says what to press before it opens the page. Android 13 and later greys out
**Display over other apps** and **Notification access** for an app from outside the Play Store: **App info** > ⋮ > **Allow restricted
settings** frees them, and the screen says so. What a phone cannot tell (its recorder, the makers' lists) counts once the person was taken there.
**Which SIM is your office number?** has no **Later** any more. **Sign out** stays. An app that does not answer locks nobody out.

**To let one person past it:** switch their number off in Calls > **Settings** > **Whose calls are logged**, or take **Take calls from the
phone's history** away under **By designation**.

**Permissions** none added. **Developer Mode**: no new part (the setup belongs to Calls, the pop-up to its after-call form). **Kiara**: help text only.
**Order:** release the app, then publish the web version. Each works with the other's old version. No migration.

**Proven / not proven.** The page by its tests; the Kotlin compiled against Android's library, not built with Gradle. Not proven: the pop-up
and the makers' pages on a real phone.

## By official number (migration 0665, Android app 7, owner 2026-12-30)

CRM people also sign in on their own phones to check in, and their personal calls came from there: the server knew the person, not
the phone. Calls > **Settings** > **Whose calls are logged** (people with **Manage permissions**) now has two rules per company:

| Rule | Whose calls are taken |
|---|---|
| **By designation** (default, unchanged) | People with **Take calls from the phone's history** and an official number in Users; every SIM of their phone |
| **By official number** | Anyone in Calls with an official number whose switch is on, but only calls on a SIM that carries that number |

**How the SIM is known.** Android writes the phone account of each call into its history (`CallLog.Calls.PHONE_ACCOUNT_ID`).
`CallSims.kt` matches it with the SIMs in the phone (`TelecomManager`, `SubscriptionManager`), as Salestrail and Runo do.
The SIM's serial number never leaves the phone: JewelOS gets a key made from it with a random word of that phone, a label ("SIM 1 ·
Airtel") and, where the SIM or the network tells it, the number (`READ_PHONE_NUMBERS`). Most Indian SIMs tell none: then **Which SIM
is your office number?** asks once; **Not in this phone** leaves a personal phone alone. A number the SIM itself tells always wins over an answer.

| Part | What it does |
|---|---|
| `customer.phone_history_state(person)` | The one answer to "are this person's calls taken"; every function that asked the permission and the number asks it |
| `customer.call_sims`, `call_sim_office()` | A person's SIMs: official, not, or not said yet. A number that is not official is kept only as `other` |
| `calls_phone_sync_v1` | App 7 sends its SIMs with every status and a SIM with every call; the answer has `rule` and `sims`. Calls without an official SIM are refused (`not_office_sim`); an app before 7 is `old_app` |
| Phone | Rows of another SIM are not kept, sent or compared; undecided, the history waits (nothing is lost for 3 days). A ringing call on a phone with a personal SIM is taken from the history a second later, without the caller's name |
| `calls_sims_v1` | The person's answer, audited `calls_office_sim_chosen` without the full number |
| `calls_log_rule_v1`, `calls_log_rule_save_v1`, `calls_log_number_save_v1` | Settings: the rule, each number's switch, **Ask for the SIM again**; audited |

Both the numbers under Users > **Official numbers** and each person's **Official mobile** count. A shared number needs **Used now by**.
A number that is also the person's personal mobile is never read. Someone who cannot open Calls is listed as such and not read.

**Not filtered.** A call placed with JewelOS's own **Call** button is saved on any SIM. **WhatsApp** names no SIM: its calls are taken
only on a phone whose SIMs are all official. Calls taken before the rule was changed stay.

**Permissions.** None added. `permissions.manage` chooses the rule, as it chose the people before; the tab keeps its Developer Mode
part (`calls.settings`, now checked by the server). **Kiara**: no read tool; the app help describes it.

**Proven / not proven.** The database rules by `0665_calls_by_official_number.test.sql` on local Postgres; the phone's filter by
running `CallSims` and `CallStore` against stand-ins. Not proven: a real dual-SIM phone. Some makers may write another account id;
those calls are counted and Settings says so.

### Deploy (owner)

1. `supabase.cmd db push --linked --dry-run`, then without `--dry-run`. Nothing changes for anybody yet.
2. Merge the pull request (web), then `scripts\release-mobile.ps1` from `main`.
3. **Publish update** > **Publish for everyone**, and wait until people have the new app: Settings counts the old ones.
4. Only then choose **By official number**. The way back is **By designation**.
