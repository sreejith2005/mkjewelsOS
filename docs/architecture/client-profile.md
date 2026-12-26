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
| Contact | On record |
| Details, Other details | Overview, Details |
| Identifiers | On record; sources in Sources & history |
| Where this comes from, Sources and evidence | Sources & history |
| Verified | Right column |
| Follow-ups, Appointments | Follow-ups, with the contact each came from |
| Family and referrals | Family & referrals |
| Visits and purchases | Overview (Store and sales, Calling) and On record |
| Recent activity, Activity tab | Timeline |
| Products looked at | Enquiries |
| Merges, Edit history | Sources & history, with "Removed and confirmed" |
| Edit profile | Edit, on the page itself (`client-editing.md`) |
| Merge | More |
| Customize view | Removed: nobody had saved a view. `customer.profile_view_prefs` stays, for column sets |

## Access

Nothing new. `crm.view` opens the page; `customers.edit`, `customers.merge`, `customers.verify`,
`customers.view_edit_history`, `customers.view_sensitive` and `customers.view_full_phone` decide the rest, on the
server, at both addresses. Developer Mode: the page belongs to CRM, whose switch it follows.
