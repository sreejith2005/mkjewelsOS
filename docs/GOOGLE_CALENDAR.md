# Google Calendar (migration 0519, Edge Function `google-calendar`)

Each person can connect one Google Calendar. A permission manager (Super Admin by
default) can start the connection for someone else; Google still needs that
person's Google sign-in, so the link can be opened by the admin (signed in as that
Google account) or sent to the person. A link works once, for 24 hours.

What it does:

- Tasks a person **delegates** (created for others) and tasks **assigned to** them
  become 30-minute events at the due time in their calendar, with the description,
  the people, the status and a link back to the task. Completed tasks are marked
  with a tick; changed tasks are updated. FMS steps are not written.
- Their Google events for the week show under the chosen day in Home's calendar.
- Sync runs right after someone creates a task (their calendar and the connected
  doers' calendars), when Home opens (once per session) and from
  Settings › Google Calendar › **Update now**. There is no background job.

Security:

- Refresh tokens are encrypted with AES-GCM in the function before they reach the
  database (`google_calendar_connections.refresh_token_enc`). No client role can
  read the calendar tables; the function uses the service role for them.
- Link states are single-use, expire after 24 hours, are rate-limited (30 an hour per
  creator) and are audited when created for someone else. Connect and disconnect are
  audited.
- Scopes: `openid`, `email`, `https://www.googleapis.com/auth/calendar.events`.

## One-time setup (owner)

1. Google Cloud Console → create (or pick) a project → **APIs & Services** →
   enable **Google Calendar API**.
2. **OAuth consent screen**: User type *Internal* if everyone uses your Google
   Workspace domain, otherwise *External* (add the people's Google accounts as test
   users, or publish the app). Add the three scopes above.
3. **Credentials** → **Create credentials** → **OAuth client ID** → *Web
   application*. Authorised redirect URI:
   `https://yimafxhuwgfhvzczqqdd.supabase.co/functions/v1/google-calendar/callback`
4. Set the secrets (PowerShell, from the clean `MKJewelOS-main` folder):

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

Until the secrets are set, the function answers "Google Calendar is not configured
yet" and nothing else in the app is affected.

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
