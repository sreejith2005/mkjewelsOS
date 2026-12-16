# CRM customer data protection

> 16 December 2026 (migration 0566): `customers.lookup_main` is removed. CRM V1
> and CRM V2 never search each other, so every mention of it below is history.

Status: steps A (this document), B (0557: masking, reveal, lookup limits),
C (0558: limits, security events, export reason), D (0559: Settings >
Customer data security) and the web part of E (watermark) are built; each is
live once its migration is applied and the web app deployed. Android screen
protection (FLAG_SECURE) is not built: it needs a signed APK release from the
owner's machine.

Evidence level: the inventory was taken from `origin/main` at `d1c4b83`
(migrations up to `0556_crm_v2_section.sql`), applied to a local, hosted-like
Postgres 16 in which every migration runs as the non-superuser `postgres` role
(as on hosted Supabase). It is **not** a read of production. Before the first
behaviour change, the same queries (appendix A) must be run read-only against
`jewelos-prod` to confirm that production matches.

## 1. Security surface inventory

### 1.1 Database functions

| Count | What |
|---|---|
| 1,543 | functions in the `public` and `customer` schemas |
| 1,258 | of them `SECURITY DEFINER` |
| 544 | executable by `authenticated` (every signed-in staff member) |
| 133 | staff-executable `crm_*` / `customer_*` entry functions |
| 46 | staff-executable functions that read or write customer tables |
| 1 | executable by `anon`: `customer.current_book()` (returns 'main' or 'v2'; no data) |

No customer table or view is directly selectable by `authenticated`; every
customer read goes through a `SECURITY DEFINER` function. That is the correct
base: the whole policy can be enforced inside those functions.

Permission keys checked by the 46 customer-reading functions:
`crm.view` (30), `customers.view_sensitive` (11), `customers.review_duplicates`
(6), `customers.merge` (5), `customers.edit` (4), `customers.verify` (3),
`customers.review_data` (3), `customers.edit_relationships` (2),
`customers.edit_identity` (2), `customers.view_edit_history` (1),
`customers.view_data_quality` (1), `customers.trusted_sources` (1),
`customers.export` (1). Functions without a direct check rely on a guard:
`crm_v2_assert_access` (`crm.view` + `crm.version_two`), `customer.my_export`
(`crm.view` + `customers.export` + own export), `customer.rel_actor_check`.

### 1.2 Current permission defaults (customer data)

| Key | Default roles today |
|---|---|
| `crm.view` (module) | super_admin, admin, manager, crm |
| `crm.version_two`, `crm.walkin`, `crm.referrals` | super_admin, admin, manager, crm |
| `crm.manage_queue` | super_admin, admin, manager |
| `crm.gift_entries`, `crm.manage_forms` | super_admin |
| `customers.view_sensitive` | **every role** (super_admin, admin, manager, hr, crm, staff, doer, housekeeping) |
| `customers.verify` | super_admin, admin, manager, crm |
| `customers.view_edit_history` | super_admin, admin, manager |
| `customers.edit`, `edit_identity`, `edit_relationships`, `merge` | super_admin, admin |
| `customers.export` and every data-quality / standards key | super_admin |

Overrides exist at user, department and designation level, plus
`org_scope_grants`. There is no expiry, no recorded reason, and no
branch/franchise dimension on customer permissions.

### 1.3 Record scope

`customer.readable_franchise_ids()` returns `null` (every franchise), and
`customer.franchise_visible()` therefore passes every row. The function was
kept so that a narrower rule can be restored in one place (migration 0437).
There is no branch, assignment or "own customers" scope today: anyone with
`crm.view` can open any customer in the tenant.

### 1.4 Field security

`customer.field_catalog` marks only 2 fields as sensitive (`community`,
`gender`). `customer.can_see_field()` hides those without
`customers.view_sensitive`, but every role holds that key, so in practice
nothing is masked. Phone numbers, other phones, addresses and other names are
not catalogue fields; they are returned in full by the customer 360, search,
lists and the walk-in lookup to anyone with `crm.view`.

### 1.5 Exports

| Path | Who | Finding |
|---|---|---|
| Customers page export (`customer_export_prepare` / `customer_export_rows`, `CustomerExportDialog.tsx`) | `customers.export` (super_admin by default) | Rows are built in the browser and saved with a Blob (CSV / XLSX / vCard). `customer_export_rows` always adds the full `phones` array of every valid number, ignoring field rules. There is no purpose, row limit, step-up, watermark or server-side file. |
| Reports exports (`request_report_export_with_audit`, Edge Function `process-report-exports`, private bucket `report-exports`) | `reports.export` (every role) and `report_allowed_for_role` | The old customer report keys were retired; the CRM report keys are gone from the catalog. `form_answers` (All Form Submissions, roles up to `staff`) can carry customer names and numbers typed into forms. |
| Android download bridge (`saveDownload.ts`) | any page on the web origin | The message is accepted only from the web origin and its name and MIME type are cleaned, but any base64 file the page builds is saved and shared. |

### 1.6 Lookups and cross-store reads

`crm_v2_walkin_lookup` (0556) needs only `crm.view` + `crm.version_two`. It
searches CRM V2 and then **the main database**, and returns, for up to three
people: store, code, name, a full phone number, city, type, last contact,
verification state and franchise. Any walk-in user can therefore search the
128k main database by name or number fragment (from 6 digits) and read full
numbers. This is the most important finding.

### 1.7 Other surfaces

| Surface | Finding |
|---|---|
| Storage | `crm-documents`, `crm-legacy-documents`, `report-exports` are private buckets. |
| Edge Functions | `customer-sheets-sync`, `customer-std-ai-worker` and `process-report-exports` use the service role from server jobs (not user-driven reads). `customer-dup-ai`, `customer-std-ai` and the worker send customer values to an AI provider for standardisation and duplicate checks; this must be listed as external processing and kept minimal. |
| Ask Kiara | One customer tool (`get_customer_verification`) returns counts only, never names or numbers. |
| Web auth | `AuthContext` falls back to built-in role defaults when the access RPC fails. The database still refuses, but the UI can show screens a revoked user should not see. |
| Android shell | No `FLAG_SECURE`; screenshots and the recent-apps preview show customer screens. |
| Hardening | `public.notify_fms_stage_assignment` is `SECURITY DEFINER` without a fixed `search_path`; `customer_std_set_policy` uses `search_path = public` instead of `''`. |
| Logging | Writes are audited in `audit_logs`; **refused** reads, searches and lookups leave no record. |

## 2. Findings, by severity

| # | Severity | Finding | Fixed in |
|---|---|---|---|
| F1 | High | Walk-in lookup searches the whole main database and returns full numbers to every walk-in user | B |
| F2 | High | `customers.view_sensitive` is a default for every role, so no field is masked | B |
| F3 | High | Full phone numbers are returned by every customer read; there is no masking or audited reveal | B |
| F4 | High | Exports build the file in the browser and always include all phone numbers | C |
| F5 | Medium | No record scope: every `crm.view` holder sees every franchise and branch | B |
| F6 | Medium | No rate limits or daily budgets on searches, profile opens or reveals | C |
| F7 | Medium | Refused requests are not logged; no security dashboard | C, D |
| F8 | Medium | Access UI fails open to role defaults when the access RPC fails | D |
| F9 | Medium | Android shell allows screenshots of customer screens | E |
| F10 | Low | `notify_fms_stage_assignment` had no fixed `search_path` (fixed in 0557); `customer_std_set_policy` uses `public` | B |
| F11 | Low | Form answer exports can carry customer contact data outside CRM permissions | C |

## 3. Target design

**Defense in depth, enforced in the database.** Hidden buttons are usability
only. Every rule below is enforced inside the `SECURITY DEFINER` functions and
tested with real restricted JWTs.

1. **Module vs data.** `crm.view` opens the section. Reading customer records
   needs data capabilities: `customers.search`, `customers.view_profile`,
   `customers.reveal_phone`, `customers.lookup_main` (cross-store lookup),
   `customers.export` (privileged only).
2. **Privileged export.** Only Super Admin, or an Admin / Director with an
   explicit grant, can export. A Director is Admin authority plus an
   `org_scope_grants` scope. An override can never give export to a lower role.
3. **Masking on the server.** Phones return as `•••• ••12 34` (last 4 digits)
   unless revealed. A reveal is one audited call (`customer_reveal_phone`) with
   a 30-second display, a daily budget and a reason when the budget is high.
4. **Scope.** `customer.readable_franchise_ids()` returns the caller's
   franchises again; a branch scope follows the same pattern.
5. **Lookup.** The walk-in lookup returns V2 people with masked numbers; a main
   database match returns only "already known in the main database" plus a
   masked number, unless the caller holds `customers.lookup_main`.
6. **Budgets** (configurable per tenant): 25 rows a page, 30 searches a minute,
   100 profile opens an hour, 50 reveals a day. Over budget means refused and
   logged, not slowed.
7. **Security events.** A `security_events` table (no full phones, no query
   text, only hashed or masked values) records refusals, reveals, exports and
   budget hits, written in an autonomous path so a refusal is kept even though
   the request fails.
8. **Exports on the server.** A job with a purpose, a row limit, a step-up
   check, a private file, a proxy download with revalidation, a watermark row
   and formula-injection protection (`=`, `+`, `-`, `@` prefixed with `'`).
9. **Deterrents, honestly described.** Watermark (name, time), print styles,
   copy deterrents and Android `FLAG_SECURE` reduce casual leaks. They do not
   prevent photographs or a determined insider; no screen can be made
   copy-proof.

## 4. Delivery plan

| Step | Content | Production effect |
|---|---|---|
| **A** (this PR) | Inventory, findings, plan | None (document only) |
| **B** | Data capabilities, restrictive defaults, masking, scope, lookup fix, audited reveal, `search_path` fixes; pgTAP tests as restricted users | Staff see masked numbers; main-database lookup limited |
| **C** | Server-side exports, budgets, `security_events` | Exports become jobs; over-use refused |
| **D** | Settings: Customer Data Security (allow/deny/inherit, expiry, reason, history, emergency suspension, last-Super-Admin protection) and Security & Audit dashboard; fail-closed access | New settings screens |
| **E** | Watermark, protected content, Android `FLAG_SECURE` (APK release) | New APK |

Each step: new forward-only migrations, Kiara app-help updated, local
validation on the hosted-like database, then an owner-approved production
release following `PRODUCTION_SWITCH_PLAYBOOK.md`. No customer record is
changed or deleted by any step. There is no indefinite transition mode: any
temporary broad grant carries an expiry.

## 5. Owner decisions

Decided on 2026-12-14:

- **Full numbers without Reveal:** Super Admin, Admin, Director, Manager, and
  any department, designation or person the owner grants
  (`customers.view_full_phone`; default roles super_admin, admin, manager;
  Directors and others through the existing permission overrides).
- **Main database search from the walk-in lookup:** the same group
  (`customers.lookup_main`). Others see only "already in the main database"
  with a masked number.
- **Franchise scope:** all franchises, as today. `readable_franchise_ids()`
  stays open; no scope change in step B.
- **Reveal:** not answered. Interim default is `customers.reveal_phone` for
  the crm role (30 seconds, logged, 50 a day); it can be changed with an
  override.

Still open (needed before step C): step-up method for exports, and which named
users are Directors.

Original questions:

1. Which roles keep **full phone numbers** without a reveal (proposed: none;
   Super Admin and granted Admins reveal with an audit like everyone else).
2. Which roles may **reveal** a number (proposed: crm, manager, admin, super_admin).
3. Who may **search the main database** from the walk-in lookup (proposed:
   managers and above; crm staff see only "known in main" with a masked number).
4. Who counts as **Director** (named users with an org scope grant).
5. Whether staff are limited to **their own franchise / branch** customers.
6. **Step-up for exports:** Supabase MFA (TOTP) or a password re-check.
7. Managed devices: no provider is configured, so that mode stays off
   (fail closed if turned on without one).

## Appendix A. Read-only checks to run against production

```sql
-- functions anyone signed in can call that touch customer tables
select p.oid::regprocedure from pg_proc p
 where p.pronamespace in ('public'::regnamespace, 'customer'::regnamespace)
   and has_function_privilege('authenticated', p.oid, 'EXECUTE')
   and p.prosrc ~ 'customer\.(clients|client_phones|client_names|interactions)';
-- anything anon can call
select p.oid::regprocedure from pg_proc p
 where p.pronamespace in ('public'::regnamespace, 'customer'::regnamespace)
   and has_function_privilege('anon', p.oid, 'EXECUTE');
-- customer permission defaults
select key, default_roles from public.permission_catalog
 where key ~ '^(crm|customers)\.' order by key;
-- definer functions without a fixed search_path
select p.oid::regprocedure from pg_proc p
 where p.prosecdef and p.pronamespace = 'public'::regnamespace
   and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');
```

## Appendix B. Step B as built (migration 0557)

- **Keys:** `customers.view_full_phone` (super_admin, admin, manager),
  `customers.reveal_phone` (crm), `customers.lookup_main` (super_admin, admin,
  manager); `customers.view_sensitive` restated to super_admin, admin, manager.
  Directors, departments and people get them through the existing overrides.
- **Masking:** `customer.mask_out` masks string values under phone-like keys
  (`phone`, `phones`, `primary_phone`, `mobile`, `whatsapp`, `number`, ...,
  but not product, repair, invoice or similar numbers) and form answers whose
  label names a phone. A number the caller typed stays readable. Every
  staff-callable `crm_*` / `customer_*` JSON function returns through it;
  `customer_search` (rows) has its own wrapper.
- **Not masked, on purpose:** the walk-in visit a CRM person is handling
  (`crm_walkin_entry`, `_save_draft`, `_submit`: the visit form needs the
  number) and the Super Admin data-quality jobs (`customer_dup_ai_*`,
  `customer_std_ai_*`).
- **Masked numbers coming back** (verify, profile edits, walk-in register from
  the lookup, the main-database note) are resolved on the server from the
  customer and the last 4 digits. A walk-in registered this way counts as a
  reveal. Forms skip masked values when filling, and a form answer or profile
  edit holding a masked number is refused by the database.
- **Reveal:** `customer_reveal_phone(client_code)`; 30 seconds in the app; 50 a
  day per person (India day), logged in `customer.phone_reveals` and
  `audit_logs` (`customer_phone_revealed`) without the number.
- **Walk-in lookup:** without `customers.lookup_main`, names and partial numbers
  search only CRM V2; a full typed number also finds a main-database person
  (name, Client ID and type only).
- **Known limits:** masking is by key and value shape, so a number written
  inside free text (a remark, a note) is not masked. A person who can reveal
  can still write a number down; the log and the daily limit are the control.
  Exports, budgets on searches and profile opens, the security event store
  and the settings screens are steps C and D.

## Appendix C. Step C as built (migration 0558)

- **Limits** per person and tenant (`customer.security_limits`, defaults 30
  searches a minute, 100 customer pages an hour, 50 reveals a day). Holders of
  `customers.export` are not limited. Counted in `customer.access_counts`
  (one row per person, kind and minute or hour; rows older than a day are
  removed as new ones start).
- **Security events** (`customer.security_events`): refusals (`refused`,
  `rate_limited`) of every masked customer function and export starts with
  the reason. They hold the function, code and message only: never a number,
  an address or the searched text.
- **Keeping a refusal:** Postgres undoes everything in a failed request, so for
  the web app (`x-client-info: supabase-js-web/...`) the wrapper returns the
  refusal as a 200 answer marked `jewelos_refused`; `databaseFetch` turns it
  back into a 403 or 429 error. Edge Functions and SQL callers still get the
  raised error, and their refusals are not kept.
- **Exports** need a reason (5-300 characters), kept on `customer.exports`
  and in the events; the file's About sheet names the exporter and the reason.
  CSV cells were already protected against formulas and Excel cells are text.
- **Not done:** files are still built in the browser from the masked, audited
  rows (a server-built file with a proxy download is a later step); no
  step-up sign-in for exports; budgets on rows per page.
## Appendix D. Steps D and E as built (migration 0559, web)

- **Settings > Customer data security** (`settings.manage_organization`):
  today's counts, the limits, the security log (events and reveals), and
  **Pause customer access**: a deny override on `crm.view`, effective on the
  person's next request, with a reason, kept in `customer.security_pauses`;
  **Restore access** puts back the override they had. Yourself and Super
  Admins cannot be paused. All changes in `audit_logs`.
- **Watermark** on every CRM and customer page: name, employee code and date,
  faint, on screen and in print, never blocking clicks. A deterrent only.

## Appendix E. Owner change 2026-12-15 (migration 0561)

- CRM staff and salespeople (roles crm and staff) see full numbers, sensitive
  fields and may search the main database from CRM V2 by default, like Super
  Admin, Admin and Manager. Anyone is switched on or off in Permission
  Management (person > designation / department > role).
- "Show number" (the 30-second reveal) is removed with its permission;
  `customer.phone_reveals` keeps past reveals.
- Android: the screen-protection module was missing from the committed Android
  project (a `.gitignore` rule hid the new file), so APK 1.0.18 had no
  protection. It is now in the project; the next APK carries it.
