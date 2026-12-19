# JewelOS Calling

Owner brief 2026-12-19. Staff call clients from the JewelOS Android app over their own SIM, the way Runo and
SalesMax work. Every call (answered or not, outgoing or a client's incoming call) lands on the client's Timeline /
Client 360. The phone's own call recording and an after-call sheet go with it. Migration `0587_crm_calling.sql`.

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
| Incoming calls | Off until the caller switches on **Log calls from clients**. A ringing number is shown by name while JewelOS is open. A client's incoming or missed call is logged. A number that is not a client is not stored anywhere. | `crm_*_call_lookup`, `crm_*_call_report` (inbound) |
| Dashboard | Calls, connect rate (connected out of outgoing), talk time, missed, interested, follow-ups and recordings, per person; outcomes; the call log with playback. | `crm_*_call_dashboard`, `crm_*_call_log` |

Outside the app (computer, iPhone, a browser), **Log a call** opens the same sheet so a call made from another phone
can still be recorded. A phone browser also opens its dialler.

## Permissions

| Key | Default | Allows |
|---|---|---|
| `crm.make_calls` (Make calls) | Super Admin, Admin, Manager, CRM department | Calling, the sheet, own calls and recordings, own numbers |
| `crm.calling_lists` (Manage calling lists) | Super Admin, Admin, Manager | Lists: create, add clients, move, remove, pause, close |
| `crm.review_calls` (Review calls) | Super Admin, Admin, Manager | Everyone's calls on the dashboard and call log; play anyone's recording |

All of them also need CRM access (`crm.view`), and CRM V2 also needs `crm.version_two`. Every entry checks again on
the server. The tables have row security and no grants; they are reached only through the functions.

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
2. On the first call Android asks for **Phone** (calls), **Call logs** and **Music and audio** (Android 13+) or
   **Files** (Android 12 and older). Allow all three. Without the call log, calls are logged without talk time;
   without audio, without recording.
3. Turn on automatic call recording in the phone's own Phone app:
   - Samsung: Phone > ⋮ > Settings > Record calls > Auto record calls (saved in `Recordings/Call`).
   - Xiaomi / Redmi / POCO (MIUI dialler): Phone > Settings > Call recording > Record calls automatically.
   - OnePlus / Oppo / Realme (ColorOS dialler): Phone > Settings > Call recording > Auto record.
   - Vivo: Phone > Settings > Call recording > Auto record all calls.
   - Phones whose dialler is **Google Phone** (Pixel, Motorola, many Nokia; also any phone where Google Phone was
     made the default) keep recordings inside the Google app, where no other app can read them. Those phones log
     calls with talk time but **without recordings**. Truecaller as the default dialler has the same effect. This is
     the same limit Runo, TeleCRM and SalesMax have.
4. Optional: in **CRM > Calls > My calls**, switch on **Log calls from clients**.

## Deploy (owner, in this order)

Follow `PRODUCTION_SWITCH_PLAYBOOK.md`.

1. **Number check.** Before applying, read the production ledger and `origin/main`. If `0588` is already taken by
   another branch, rename this file to the next free number (it has not been applied anywhere).
   ```powershell
   supabase.cmd migration list --linked
   supabase.cmd db push --linked --dry-run
   ```
   The dry run should list only `0587_crm_calling.sql`.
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
7. Switch on **Log calls from clients**. Have the test client's number call you: JewelOS (open) shows who is
   calling. Miss it: it appears under **Fill in** as a missed call. Have an unknown number call you: nothing is
   saved.
8. Dashboard: the calls, talk time and connect rate are there; a manager sees **By person**.
9. As a CRM person without **Review calls**: you cannot play someone else's recording ("Only the caller and people
   who review calls can play this recording").

## Validation done for this change (2026-12-19)

- Postgres 16 with a local stand-in for Supabase's auth/storage/vault/cron schemas: every migration through 0588
  applied in order. `supabase/tests/0587_crm_calling.test.sql` passed its 65 assertions. The full pgTAP suite gave the same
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

## Open points

- **Retention.** Recordings are kept until deleted. Decide a period (for example 90 days) and add a cleanup job.
- **Consent.** In India, recording your own calls is generally allowed, but tell clients (some built-in recorders
  announce it). Consider a line in the store's privacy notice.
- **Two CRMs.** An incoming call is logged in CRM V1 if the number is a CRM V1 client, otherwise in CRM V2. A
  number in both is logged in CRM V1 only.
- **Kiara.** No read tool for calls (customer conversations). Follow-up tasks from calls are ordinary tasks.
- **Runo data.** The existing Runo sheet import (0407/0446) is unchanged. Runo calls and JewelOS calls appear side
  by side on the Timeline.
