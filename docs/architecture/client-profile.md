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

Most useful first, for someone about to speak to the client. Left: the head and Contact. Middle: notices, why they
matched, the summary, four tiles, the tabs. Right: What they like, latest purchase, products looked at, recent visit,
remarks, next follow-up. Then every other field under Details, and four closed parts at the bottom: marketing consent,
verification, channels and preferences, where the data came from. A card with nothing to say is left out.

- **Nothing important hides in a closed part.** `ClientAttention.tsx` says a refusal, a number to check and a failed
  consent read at the top. Consent is read with the page, not when its part is opened.
- **Summary:** `@jewelos/core/clientSummary`, rules over recorded facts, no AI. "Likes" needs a purchase or two looks;
  "usually" needs two visits and a clear first; a wish ends with the next purchase; gender decides the pronoun only
  when it is recorded. Each bold part carries its proof. A new sentence needs a test in `clientSummary.test.ts`.
- **Plain words:** `@jewelos/core/plainWords` and `PlainNote.tsx` change what is shown, never what is stored. A long
  form question gets its short name in `SHORT`.
- **Fields with a better place than Details** are in `LIFTED` (`ClientProfileCards.tsx`). An empty one stays in
  Details, so nothing moves when editing starts.
- With a long right column Details stands beside it; otherwise it takes the whole width.
- Type: `.read-title`, `.read-summary`, `.read-value`, `.read-text`, `.read-label` in `index.css`, on the CRM's
  reading scale (`DESIGN_SYSTEM.md`, "Reading comfort").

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
| Products looked at | Right column |
| Merges, Edit history | Sources & history, with "Removed and confirmed" |
| Edit profile | Edit, on the page itself (`client-editing.md`) |
| Merge | More |
| Customize view | Removed: nobody had saved a view. `customer.profile_view_prefs` stays, for column sets |

## Access

Nothing new. `crm.view` opens the page; `customers.edit`, `customers.merge`, `customers.verify`,
`customers.view_edit_history`, `customers.view_sensitive` and `customers.view_full_phone` decide the rest, on the
server, at both addresses. Developer Mode: the page belongs to CRM, whose switch it follows.
