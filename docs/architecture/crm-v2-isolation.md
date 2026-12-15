# CRM V2 isolation, relinking and future unification

Owner brief: "MASTER DEVELOPMENT PROMPT — CRM V2 — Complete Isolation,
Independent Functionality and Reversible Integration" (15 December 2026).
Migration **0560** (`supabase/migrations/0560_crm_v2_isolation.sql`).

CRM V2 runs as an independent customer database while the project manager
validates it. The main client database (CRM V1, ~128k sheet records) keeps
working on its own pages. Both stay in one Supabase project and one set of
`customer` tables (store mark `book`, migration 0535); nothing is copied.

## 1. Audit: how CRM V1 data reached CRM V2 (before 0560)

Checked on a hosted-like local database at main `90913e1` (migrations up to
0559), every function that reads `customer.*_all` or names the main store,
plus the web paths that call them.

| Path | What leaked | Root cause |
|---|---|---|
| `crm_v2_walkin_lookup` | Main-database people (name, code, number) in the walk-in search | Searched V2, then main (lookup_main users by name; everyone by full number) |
| `crm_v2_main_matches` / `MainDatabaseNote` | "Also in the main client database" with code and name, and a link to the V1 profile | Designed as a hint (0535) |
| `customer_form_lookup` via `customerFormServices` (`App.tsx`) | Every form's autofill from the main database | The shared form service ran in the default store, which is main |
| `customer_verify_lookup` / `customer_verify` in forms | Verification evidence written to main customers | Same: default store |
| `customer.crm_visits` (Dashboard, Not bought, Purchase shifted, repeat purchases, period clients) | Main walk-ins before the switch day | `book = 'v2' or occurred_at < crm_v2_from()` (0535) |
| `crm_referrals`, `crm_gifts` | Referrals and gift entries of main customers | Joined `clients_all` without a store filter |
| `customer.unmask_walkin_request` / `client_by_code` | Add walk-in from a masked main-database result | Code lookup fell back to main (0557) |

Already isolated: Client database list (`crm_v2_customer_list`), Client 360,
timeline and tabs, walk-in register origin (validated in the V2 view), form
capture (always V2), Kiara (counts only).

## 2. The integration mode

`customer.integration_settings` (one row per tenant) and
`customer.integration_history`; read by `customer.integration_mode()`.

| Mode | Behaviour | State |
|---|---|---|
| `isolated` | CRM V2 reads and writes CRM V2 only. A main-database customer is new in CRM V2. | **Active** (every tenant, 0560) |
| `linked` | The pre-0560 behaviour above, with today's security (masking, limits, lookup_main). Form autofill tries CRM V2 first, then main. New customers still go to CRM V2. | Off; Super Admin can switch |
| `unified` | Reserved for after the merge. | Refused by the server |

- **Server-enforced**: every path in §1 checks the mode in the database.
  The app also skips the main-database note request when isolated.
- **Only a Super Admin** changes it: `settings_crm_integration_mode_set(mode,
  reason, expected_version)`. Reason 5–300 characters, optimistic version,
  history row, `audit_logs` (`crm_integration_mode_changed`).
- **The mode moves no record.** Switching either way keeps every CRM V2
  customer, visit, form capture and FMS link (tested both ways).
- The app reads the mode on demand (no cache), so a switch applies to the
  next search.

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
| Settings | Super Admin card **CRM V2 connection**: mode, history, store dry run, archive / restore, forms not captured with Retry. Super Admins also see "ISOLATED MODE — CRM V2 is operating independently." in CRM V2. |

## 4. Fresh start (zero CRM V2 data)

1. Take a database backup (Supabase dashboard → Database → Backups).
2. Settings → CRM V2 connection → **Check the CRM V2 store**: customers,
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
   are one customer twice and belong to the merge review (§7).

Background jobs cannot refill CRM V2 from history: the only writers are new
form submissions, walk-ins, referrals and gifts. The 0536 move runs only by
hand.

## 5. Relinking (after project manager approval)

1. Settings → CRM V2 connection → reason → **Link to the main database**
   (Super Admin). Or in SQL as a Super Admin session:
   `select settings_crm_integration_mode_set('linked', '<reason>', <version>);`
2. Check: walk-in search with a main-database customer's full number shows them
   (store "main"); Client 360 shows the main-database note.
3. Nothing to deploy, no data moves, no repository rollback.

**Back to isolated:** the same card, **Isolate CRM V2**.

**Rollback of 0560 itself** is not needed to relink. If 0560 had to be
undone, a new migration would restore the pre-0560 bodies (they are the
linked branches of the 0560 functions) and drop the setting tables; data is
unaffected either way.

Linked-mode regression tests: `0535`, `0536`, `0556` and `0557` pgTAP tests
run with their tenant set to linked and pass unchanged.

## 6. Future Google Sheets walk-in import (not run)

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

## 7. Future unified database (not done)

Do not merge with `update ... set book = 'main'`: uniqueness is per
(tenant, franchise, phone, book), related rows follow the client, and both
stores may hold the same person. Plan:

1. Backup; freeze writes (maintenance window).
2. Inventory per store and table (the store report gives CRM V2's).
3. Dry-run identity reconciliation: exact number matches within a franchise
   (V2 client ↔ main client), V2-only, main-only, conflicts (one number, two
   names; one V2 client with numbers of two main clients) → manual review.
4. Mapping table `v2_client_id → main_client_id` (or "move as new").
5. For matches, reuse the merge engine (0526: reversible journal) to fold the
   V2 client into the main one: names, numbers, interactions, products,
   follow-ups, appointments, consents (latest consent wins, history kept),
   verification evidence, remarks, referrals, gifts, walk-in queue links.
6. For V2-only clients, move rows with their store mark (the 0536 journal
   pattern) and keep their `MKV-` code as an alias of the new code.
7. Interactions dedupe on `(source, external_ref)`.
8. Field precedence: verified > newer app capture > older sheet value.
9. Reconcile counts per table; keep the journal for undo.
10. Cut over: set the mode to `unified` (to be enabled by that migration),
    point CRM V2 screens at the main store, keep `MKV-` links redirecting.
11. Post-checks: no number in two clients per franchise, Client 360 histories
    complete, dashboards per day equal to the sum of both stores before.

## 8. Limitations and follow-ups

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

## 9. Project manager UAT checklist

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
- [ ] Settings → CRM V2 connection lists forms not captured; Retry works.

Switching
- [ ] Super Admin links, checks the old customer appears in the walk-in search, isolates again; customer counts unchanged.
