# The client profile (CRM V1)

One page per client since 2026-12-26 (owner). `/crm/clients/<code>` and `/crm/master/c/<code>` render the same
component, `apps/web/src/features/crmV2/Client360.tsx`; links opened from it stay at the address it was opened at.
A CRM V2 client (MKV-) has the same page without the parts only the main client database has.

## One read, one opening

`customer_client_profile(code)` (0648) returns `{"overview": …, "record": …}`: the bodies of `crm_v1_client_360` and
`customer_get_client_page`, unchanged, behind the usual wrapper (limit, masking, security events). A merged code
returns `{"merged_into": code}`.

The hourly limit counts clients opened. `customer.profile_openings` remembers when a person last opened a client: the
page reading the same client again within ten minutes (after a remark, a check or a correction, or on Back) is the
same opening. At the limit the refusal undoes that line, so trying again is refused again.

Every tab reads its own data when it is opened. `customer_relationships` is slow on large families, so only
Family & referrals reads it.

## Order and words (owner, 2026-12-28)

One list of cards in `Client360.tsx`, in the order of a phone: head, summary with four tiles, what they like, the tabs,
contact, source (`client-sources.md`), recent visit, latest purchase, next follow-up, remarks, products looked at, then every other field in groups.
Four closed parts at the bottom: marketing consent, verification, channels and preferences, where the data came from.

- **No holes.** `ProfileLanes.tsx` puts the cards in 2 to 4 columns. `at` fixes the column of the main cards; every other
  card goes where the page is shortest (`profileLayout.ts`, measured heights), and the last lines of difference go under
  the cards' content, so the columns end together. After the person presses something, cards keep their column. A new card
  is one more entry of the list; one that renders nothing takes no room.
- **Nothing important hides in a closed part.** `ClientAttention.tsx` says a refusal, a number to check and a failed
  consent read at the top. Consent is read with the page, not when its part is opened.
- **Summary:** `@jewelos/core/clientSummary`, rules over recorded facts, no AI, in five short paragraphs: who they are, what
  they want, visits and calls, last said, do next. "Likes" needs a purchase or two looks; "usually" needs two visits and a
  clear first; a wish ends with the next purchase; gender decides the pronoun only when it is recorded; answers such as "Not
  interested" are not said. Each bold part carries its proof. A new sentence needs a test in `clientSummary.test.ts`.
- **Plain words:** `@jewelos/core/plainWords` and `PlainNote.tsx` change what is shown, never what is stored. A long
  form question gets its short name in `SHORT`.
- **Fields with a better place than the groups** are in `LIFTED` (`ClientProfileCards.tsx`). An empty one stays in its
  group, so nothing moves when editing starts.
- Type: `.read-title`, `.read-summary`, `.read-value`, `.read-text`, `.read-label` in `index.css` (`DESIGN_SYSTEM.md`,
  "Reading comfort").

## A visit in a list (migration 0659)

Every list of visits uses `features/crm/VisitRows.tsx`: client, phone and ID, date and kind, store, CRM person,
salesperson, result, reason, remark and photos. The list functions give the columns; `crm_visit_extras` /
`crm_v1_visit_extras` give the rest, once for the visits on screen (at most 200), so a list works without it. Photos of the
app's walk-ins are private: only those of a form submission the person may already read are named
(`can_read_form_submission`), and they open through `get_form_upload_path`. Older visits have links to Google Drive, where
Google decides who may look; only `drive.google.com` and `docs.google.com` addresses are given out.

## Where a field goes

`features/customers/profileModel.ts` decides. `PROFILE_GROUPS` are the cards of Details; what the page places by
itself is in `CLIENT_PLACED` and `RECORD_PLACED`; what is not shown is in `CLIENT_TECHNICAL`, with why. A key in none
of them appears under Other details by itself.

Two tests hold this together:

- `supabase/tests/0648_client_profile_one_opening.test.sql` builds a client with everything and fails when the
  server sends a key that is not in its list.
- `ClientProfile.test.tsx` reads that same list and the client the server returned (`clientProfile.fixture.json`,
  synthetic), opens every tab, and fails when a value cannot be read on the page.

Adding a field: add its key to the SQL list, its value to the fixture, and its place to the profile model.

## What went where

| Old customer page | Now |
|---|---|
| Header: tags, Family ID, stage, store | Under the name |
| Contact | Contact; names and IDs in Details |
| Details, Other details | Who they are, What they like, Details |
| Identifiers | Details, Names and IDs; sources in Sources & history |
| Where this comes from, Sources and evidence | Sources & history |
| Verified | Bottom, Verification; said at the top when it needs a look |
| Follow-ups, Appointments | Follow-ups, with the contact each came from |
| Family and referrals | Family & referrals |
| Visits and purchases | Details (Store and sales, Calling) and the tiles |
| Recent activity, Activity tab | Timeline |
| Products looked at | Its own card |
| Merges, Edit history | Sources & history, with "Removed and confirmed" |
| Edit profile | Edit, on the page itself (`client-editing.md`) |
| Merge | More |
| Customize view | Removed: nobody had saved a view. `customer.profile_view_prefs` stays, for column sets |

## Access

Nothing new. `crm.view` opens the page; `customers.edit`, `customers.merge`, `customers.verify`,
`customers.view_edit_history`, `customers.view_sensitive` and `customers.view_full_phone` decide the rest, on the
server, at both addresses. Developer Mode: the page belongs to CRM, whose switch it follows.

## The Timeline (owner, 2026-12-29)

- One line per contact, in plain words: what happened, what the client said, then how, with whom and where. The rules are
  in `packages/core/src/customerMaster/timelineLine.ts` (no AI) and only change what is shown, never what is stored.
- Purchases, visits and orders have a box. Calls in a row about which nothing was written are one line that opens them
  (`foldRoutine` in `Client360Timeline.tsx`); a remark, a visit or a follow-up between them starts a new line.
- How it was recorded (form, FMS, step, sheets, call log, result, MKI number) stands under the opened line, not on it.
  A new recording detail goes into `recordedAs` in `CustomerTimeline.tsx`.
