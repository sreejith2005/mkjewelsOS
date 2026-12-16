# CRM V1 and CRM V2 are two separate CRMs

Owner decisions 16 December 2026 (migrations **0566** and **0567**): CRM V2 and
CRM V1 (the main client database) keep separate clients; no record is linked,
moved or merged. CRM V1 has every feature of CRM V2. What CRM V2 collects also
reaches CRM V1, never the reverse. This replaces the "linked" mode and the future
merge of the 15 December brief (migration 0560).

| Entry | CRM V2 | CRM V1 |
|---|---|---|
| Walk-in completed in CRM V2 | yes | yes, recorded from the same form |
| Walk-in completed in CRM V1 | no | yes |
| Forms Library, task or FMS form with a customer's number | yes | yes |
| Step of an FMS that a CRM V1 walk-in started | no | yes |
| Google Sheets imports | no | yes |
| Referrals, gift entries, follow-ups, remarks, consent | where added | where added |

**How a copy is made (0567).** `crm_walkin_submit` records the visit with
`customer.record_walkin_visit`, then `customer.copy_walkin_to_v1` runs the same
function in the main store for CRM V1's own client, with a completed queue entry
(`walkin_queue.copied_from`). `customer.v2_capture_form` (the trigger on
`form_submissions`) captures into CRM V2, then `customer.copy_form_to_v1`. Both are
repeatable, never fail the CRM V2 save, and log to `customer.v1_copy_log`
(`copied` / `failed`, with the client and interaction made). Failures are in
Settings > CRM V2 data with Retry. Copies make no second task for a follow-up.
Forms already in CRM V2 were copied when 0567 ran; earlier CRM V2 walk-ins were
not.

## 1. How it works

- One set of `customer` tables; every customer-owned row has a store mark
  `book`: `main` (CRM V1), `v2` (CRM V2) or `v2_archive`. Since 0566 walk-in
  entries (`walkin_queue`) and gift entries have it too. The views
  `customer.<table>` show the current store (`customer.current_book()`).
- **One body, two entries.** `crm_<name>` / `crm_v2_<name>` runs its body in
  `v2`; `crm_v1_<name>` runs the same body in `main`. A body reads the views or
  `customer.current_book()`, never a fixed store. A change to a body reaches both
  CRMs. A new CRM function needs both entries (0566 section 9 generates them).
- **Access.** CRM V1 needs `crm.view`, CRM V2 also `crm.version_two`
  (`crm_v2_assert_access`). Only a `crm_v1_` entry sets `customer.crm = 'v1'`;
  anything else counts as CRM V2. Masking, search limits and the security log
  (0557, 0558) are the same in both.
- **The web app** has one set of screens (`apps/web/src/features/crmV2`,
  `features/crm`). `packages/data/src/customers/crmStore.ts` is the only place
  that chooses the function: by the Client ID for a customer (MKV- is CRM V2), by
  the CRM a walk-in was opened in for its saves, else by the address
  (`/crm/v2/...` is CRM V2, other `/crm/...` is CRM V1, everything outside CRM is
  CRM V2). Addresses: `CRM_STORE_PATHS` in `@jewelos/core`.
- **Own per CRM (0567):** the walk-in form and its question links, and the Not
  Bought start date (`store` on `crm_form_bindings` and `crm_settings`).
- **Shared on purpose:** staff, stores, CRM on duty, and gift certificate numbers
  (one paper certificate is given once).
- **Closed:** `customer.integration_mode()` always answers `isolated`;
  `settings_crm_integration_mode_set('linked')` is refused;
  `customer.v2_move_app_customers` and `v2_move_undo` (0536) refuse;
  `crm_v2_main_matches` answers nothing; `customers.lookup_main` is removed.
- **Form autofill** outside CRM reads CRM V2 only, as before.
- **Reports.** `customer.visit_facts` holds what each walk-in's form says.
  CRM V1's sheet walk-ins are read by the job `customer-visit-facts`
  (`customer.visit_facts_catch_up`, every 5 minutes, 5,000 visits, newest first;
  a row imported again is read again). Referrals named in the sheets count on the
  day the referred customer was added.
- **Follow-ups.** One made in either CRM's screens is a task (0563). Follow-ups
  that came from CRM V1's sheets are history and are not.

Tests: `0566_crm_v1_v2_separate.test.sql` puts the same person in both CRMs and
checks that nothing crosses; `crmStore.test.ts` pins each screen's functions.

## 2. Before 0566

From 0535 to 0565 CRM V1's own pages (Dashboard, Purchase shifted, Not bought,
Add referrals, Offer gift data) called functions that always switched to CRM V2,
so they showed CRM V2's data; only the Client database showed CRM V1's. 0560 had
closed the opposite path (main-database people in CRM V2) behind a mode.

## 3. What else 0560 changed

| Area | Change |
|---|---|
| Forms Library / FMS | Autofill: `crm_form_lookup` (CRM V2; adds `client_code`). Verification: `crm_form_verify_lookup`, `crm_form_verify`. Forms show "Existing CRM V2 customer … · Open Client 360" (new tab, form answers kept) for people with CRM V2. A lookup answer that arrives after the number changed is ignored. |
| Phone detection | A phone question about an employee, staff, emergency contact, supplier, vendor, karigar or salesperson is not the customer's number (SQL and `@jewelos/core` in step). |
| Capture | `customer.v2_capture_submission(id)`: idempotent (one interaction per submission via `record_interaction` external_ref); an unreadable number is logged `skipped` (no number in the log); failures stay `failed` and can be retried in Settings. The walk-in submit turns capture off, so a walk-in is captured once. Store and franchise settings are restored after use. |
| Walk-in assignment | The registering CRM, when in the branch's CRM pool, is the assigned CRM; others' registrations use the round robin (`crm_next_assignee`) as before. |
| Shared queue | Every CRM of the branch sees its waiting visits; visits left from earlier days stay in today's waiting list. `crm_walkin_take_over` (crm.walkin + same branch, pool or managed branch) makes the caller the CRM, keeps answers, draft version, registrant and registration time, records `taken_over` and audit. Drafts keep their version check, so two CRMs never overwrite each other silently. |
| Returning customers | `crm_walkin_entry` returns `prefill`: the CRM V2 profile (name, gender, birthday, anniversary, community with permission, occupation, address, pincode, city, state, country, preferences, billing phone). The form fills only empty questions: draft first, then registration, then profile. Visit answers are never copied. |
| Visit time | The visit's time is the registration time unless the form gives one; submission time stays in `completed_at`. |
| Fresh start | `settings_crm_v2_store('inventory' / 'archive' / 'restore')`, Super Admin, typed confirmation. |
| Settings | Super Admin card **CRM V2 data**: store dry run, archive / restore, forms not captured with Retry. |

## 4. Fresh start (zero CRM V2 data)

1. Take a database backup (Supabase dashboard → Database → Backups).
2. Settings → CRM V2 data → **Check the CRM V2 store**: customers,
   numbers, visits, follow-ups, consents by store; customers by source; the
   ones moved from the main database in December (0536); waiting visits;
   referrals and gifts with CRM V2 customers; capture results.
3. **Archive for a fresh start** (type `ARCHIVE CRM V2`, give a reason):
   every CRM V2 row moves to the store mark `v2_archive`, which no screen
   reads, and waiting visits are closed ("CRM V2 fresh start"). Nothing is
   deleted. Form submissions, FMS work, templates, users, branches and the main
   database are untouched.
4. **Restore the archive** (type `RESTORE CRM V2`) puts the rows back. If a
   number was captured again since, the restore stops and says how many: those
   are one customer twice.

Background jobs cannot refill CRM V2 from history: the only writers are new
form submissions, walk-ins, referrals and gifts. The 0536 move
is closed.

## 5. Future Google Sheets walk-in import (not run)

Use the existing ingest path (`customer.ingest_rows`, `source_row`,
`first_origin`) with one import batch per sheet:

- Lineage: spreadsheet id, sheet/tab, original row id → `external_ref`
  (`sheet:<id>:<row>`), `source = 'sheet_walkin'`, batch id on every row.
- Dedupe: `record_interaction` returns the existing interaction for the same
  source and `external_ref`, so re-running a batch adds nothing.
- Identity: `find_or_create_client` by normalized number within the franchise
  (one number is one client); names never merge customers.
- Field precedence: history never replaces a newer verified value
  (`set_source_field` with the visit's date; verified fields win).
- Visit: original date and time, branch, CRM and salesperson by name (kept as
  text when no user matches), lead source and referral as field values.
- Dry run first (counts, new vs existing, unreadable rows), audit per batch,
  reconciliation report, rollback by batch id.

## 6. Limitations and follow-ups

- Prefill is the stable profile only; the previous referral person and
  original lead source are not prefilled yet (the original source is kept on
  the customer, `first_source`; each visit records its own source).
- Forms use wording rules to find the customer's number question; there is no
  per-form explicit mapping screen yet.
- FMS captures record the FMS instance and form; the stage and task id are
  reachable through the form submission, not stored on the interaction.
- When a visit is taken over, the previous CRM's next draft save is refused;
  text they typed but had not saved stays only on their screen.
- Validation was local (hosted-like Postgres 16, as non-superuser
  `postgres`), unit and component tests. Not run: hosted database, a browser
  end-to-end test, the Android app.

## 7. Project manager UAT checklist

Isolation
- [ ] A customer from the old database: number in CRM V2 walk-in → "new", no name, no note.
- [ ] Their name in the walk-in box → nobody.
- [ ] A form with their number fills nothing.
- [ ] Dashboard, Not bought, Purchase shifted, Referrals, Gifts show only CRM V2 activity.
- [ ] The Client database (old) still works from CRM → Client database.

Walk-ins
- [ ] New customer: number → Add walk-in → form opens empty except name and number → submit → in Client 360.
- [ ] Close the app mid-form, reopen → draft restored.
- [ ] Same customer again → Add walk-in → form starts with their details, not the last visit's answers.
- [ ] Visit time = when registered, even if submitted later.
- [ ] Sanket registers A → assigned Sanket; Sreejit registers B → assigned Sreejit.
- [ ] Sanket sees B waiting → Take over → continues with Sreejit's answers.
- [ ] A visit left yesterday shows "Waiting since …".

Forms and FMS
- [ ] Instagram FMS form with a walk-in customer's number → "Existing CRM V2 customer · Open Client 360" → their walk-ins visible; the enquiry joins their history (no new customer).
- [ ] A new number in an FMS form, then a walk-in → recognised.
- [ ] Referral phone / employee phone does not create a customer.
- [ ] Settings → CRM V2 data lists forms not captured; Retry works.
