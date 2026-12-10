# Google Calendar (migrations 0519, 0524 and 0527, Edge Function `google-calendar`)

Each person connects their **own** Google account, once, from Settings ›
Google Calendar: **Connect Google Calendar** → choose the Google account → **Allow**
→ back in Settings, connected. Nobody connects for someone else (removed
2026-12-09), and nobody types a link, key or code.

What it does:

- Tasks a person **delegates** (created for others) and tasks **assigned to** them
  become 30-minute events at the due time in their calendar, with the description,
  the people, the status and a link back to the task. Completed tasks are marked
  with a tick; changed tasks are updated; deleted or rejected tasks, and tasks
  moved to someone else, are removed. FMS steps are not written.
- **Doers are invited by work email (0528).** On the event in the delegating
  person's calendar, each doer is a guest, addressed by their work email from
  Users (**Official email**, else the sign-in email). The task therefore reaches
  the doer's Google Calendar even if the doer never connects. A doer who has
  connected their own calendar is not invited (they already get their own
  event), and inactive accounts and synthetic addresses (`.invalid`, `.local`,
  `.test`, example domains) are never used. Guests cannot edit the event or
  invite others. Google emails the guest when they are invited or taken off;
  later changes of time, title or status update their calendar quietly.
  Invitations need the delegating person to have Google Calendar connected.
  A guest's own Google settings decide whether an invitation is added to their
  calendar automatically (Google Calendar › Settings › Event settings › "Add
  invitations to my calendar").
- Each event carries the task id (`extendedProperties.private.jewelosTaskId`) and
  is stored in `task_calendar_events` (one row per task and person). Before creating
  an event the function looks for one with that id, so a retried sync never makes a
  second event.
- Home's calendar card lists the tasks a person does **and** the tasks they
  delegated (`get_home_calendar`, 0527): the same tasks this sync writes. Their
  other Google events for the week show under the chosen day, apart from tasks;
  JewelOS's own task events are not shown twice.
- Sync runs right after someone creates a task (their calendar and the connected
  doers' calendars), when Home opens (once per session) and from **Sync Now**. A
  person can untick **Automatically synchronize my tasks with Google Calendar**;
  **Sync Now** still works. Google rate limits and busy answers are retried with
  backoff (0.5 s, 1 s, 2 s); anything still failing is retried on the next sync.
- If Google refuses the stored sign-in (the person revoked access, changed their
  password, or the sign-in expired), the connection is marked `needs_reconnect` and
  the card says "Your Google Calendar connection has expired. Please reconnect your
  account." with **Reconnect**.

Security:

- Google OAuth 2.0 authorization-code flow for web servers: the client secret and
  tokens stay in the Edge Function. The sign-in uses a single-use `state` (24 h) and
  **PKCE (S256)**; the verifier is stored only with that state on the server.
- Refresh tokens are encrypted with AES-GCM in the function before they reach the
  database (`google_calendar_connections.refresh_token_enc`). Access tokens are never
  stored. No client role can read the calendar tables; the function uses the service
  role for them. Nothing token-related is returned to a browser or logged.
- Scopes: `openid`, `email` and **`https://www.googleapis.com/auth/calendar.events.owned`**
  (see, create, change and delete events on calendars the person owns), the narrowest
  scope that covers writing task events and reading the primary calendar for Home.
  Connections made before 2026-12-09 used `calendar.events` and keep working.
- Connect, disconnect and the automatic-sync switch are audited.

Who sees what:

| | Employee | Administrator (permissions.manage) |
|---|---|---|
| Not set up | "Google Calendar is temporarily unavailable. Please contact your administrator." | A one-line setup note |
| Card | Connect / Connected / Reconnect, Sync Now, Disconnect, automatic-sync tick box | The same, plus **Google Calendar Integration**: connected, not connected, need attention, last successful sync |

Server settings (Edge Function secrets, never in the web app):
`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`,
`GOOGLE_CALENDAR_TOKEN_KEY` (32 random bytes, base64), `GOOGLE_CALENDAR_APP_URL`.
`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by
Supabase.

## Internal or External, and Google's verification

- **Internal** (only accounts in your Google Workspace organisation, no Google
  review): possible only if every employee signs in with an `@mkjewels.in` Workspace
  account. Staff using personal Gmail cannot connect to an Internal app.
- **External** (any Google account, including Gmail): Google classes calendar
  scopes as sensitive. Until Google verifies the app, people see a "Google hasn't
  verified this app" screen once (Advanced › Go to MK Jewels OS) and at most 100
  people can connect. To remove the screen and the cap, the **owner** submits the app
  for verification once, in Google Cloud › Verification Center: a homepage and privacy
  policy on a domain you own, a short justification for `calendar.events.owned`, and
  an unlisted YouTube video showing the Connect → Allow flow and the tasks appearing in
  Google Calendar. This is an owner task done once; employees never do it, and JewelOS
  needs no YouTube integration for it.

## One-time setup (owner, about 15 minutes)

Employees never type a URL, key or token: once this is done, each person opens
Settings › Google Calendar, presses **Connect Google Calendar**, signs in with
their Gmail and presses **Allow**. Google only lets an app read and write
calendars after its owner registers it, so this part is done once, by the owner,
in Google Cloud.

1. Open <https://console.cloud.google.com> with the Google account that should own
   the app (an MK Jewels admin account). Create a project, for example
   "MK Jewels OS".
2. **APIs & Services › Library**: search **Google Calendar API** and press **Enable**.
3. **APIs & Services › OAuth consent screen** (shown as "Google Auth Platform" in
   newer consoles):
   - User type **External** (employees use Gmail accounts). App name "MK Jewels OS",
     support email and developer email: the admin address.
   - Scopes (Data Access): add `openid`, `.../auth/userinfo.email` and `.../auth/calendar.events.owned`.
   - **Publishing status: press "Publish app"** (In production). In "Testing",
     Google ends every connection after 7 days and only allows listed test users.
     Until Google verifies the app, people see a "Google hasn't verified this app"
     screen once (press **Advanced › Go to MK Jewels OS**); up to 100 people can
     connect before verification is required.
4. **APIs & Services › Credentials › Create credentials › OAuth client ID**:
   - Application type **Web application**, name "JewelOS".
   - **Authorised redirect URIs**: add exactly
     `https://yimafxhuwgfhvzczqqdd.supabase.co/functions/v1/google-calendar/callback`
   - Press **Create** and keep the window with the **Client ID** and **Client secret** open.
5. On the computer with the clean `MKJewelOS-main` checkout (signed in with
   `supabase.cmd login`), run:

   ```powershell
   cd C:\Users\MIS\Downloads\MKJewelOS-main
   git pull --ff-only
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-google-calendar.ps1
   ```

   Paste the Client ID, then the Client secret (it stays hidden). The script makes
   the encryption key, stores the four secrets on `yimafxhuwgfhvzczqqdd`, deploys the
   function and checks it. It ends with "Google Calendar is ready".
6. Open Settings › Google Calendar, press **Connect Google Calendar**, sign in with
   your Gmail and press **Allow**. You come back to Settings with "Google Calendar
   connected".

Changing the Google sign-in app later: run the script again with `-KeepTokenKey`,
so people already connected stay connected. Without it a new encryption key is
made and everyone has to connect again.

Manual equivalent of step 5 (what the script runs):

```powershell
# 32 random bytes from the system's cryptographic generator (not Get-Random).
$bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$key = [Convert]::ToBase64String($bytes)
supabase.cmd secrets set --project-ref yimafxhuwgfhvzczqqdd `
  GOOGLE_CALENDAR_CLIENT_ID=<client id> `
  GOOGLE_CALENDAR_CLIENT_SECRET=<client secret> `
  GOOGLE_CALENDAR_TOKEN_KEY=$key `
  GOOGLE_CALENDAR_APP_URL=https://mkjewels-os.vercel.app
supabase.cmd functions deploy google-calendar --project-ref yimafxhuwgfhvzczqqdd
```

Keep the token key: changing it makes every stored connection unreadable, and
people would need to connect again.

Until the secrets are set, Settings › Google Calendar says it is not set up yet,
the buttons stay off, and nothing else in the app is affected.

## Troubleshooting

- **"Google Calendar is not switched on yet"** in the app (older builds showed
  "Failed to send a request to the Edge Function"; the browser console shows a CORS
  preflight error for `/functions/v1/google-calendar`): the function is not deployed
  to `yimafxhuwgfhvzczqqdd`. Run the `functions deploy` line above, then check
  `supabase.cmd functions list --project-ref yimafxhuwgfhvzczqqdd` lists
  `google-calendar`.
- **"Google Calendar is not configured yet"**: the function is deployed but a secret
  is missing. Check `supabase.cmd secrets list --project-ref yimafxhuwgfhvzczqqdd`
  shows all four `GOOGLE_CALENDAR_*` names (values are never shown).
- The app asks the function once per page load whether it is set up (`{"action":"config"}`,
  answered 200 with `{"configured": true|false}` and no sign-in needed) and makes no other
  calendar call until it is. Settings › Google Calendar then shows the setup state instead of
  an error. A deployment from before this probe answers 503, which the app reads the same way;
  redeploy the function to stop that one 503 appearing in the browser console.
