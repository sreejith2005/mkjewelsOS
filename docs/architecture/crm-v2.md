# CRM V2 (from 10 December 2026)

> Since 16 December 2026 (migration 0566) CRM V1 has the same screens over the
> main client database, and the two are never linked or merged: see
> `crm-v2-isolation.md`. Mentions below of a later merge are history.

Owner brief: "MASTER FINAL DEVELOPMENT PROMPT — MK JEWELS OS — CRM V2"
(10 December 2026). This page is the Phase 0 audit, the decisions the owner
took on it, and the plan for the phases still to come.

## Owner decisions (2026-12-10)

| Question | Decision |
|---|---|
| Separate zero-data CRM V2 database, merged later, or one master? | **One customer master.** CRM V2 is new screens over the `customer` schema. No second database, no copy, no later migration between two masters. |
| Delivery | One PR per phase, built continuously; the owner merges when ready. |
| Who sees it first | Super Admin, and people a Super Admin grants the permission `crm.version_two` ("Use CRM V2"). |
| **Isolated (2026-12-15, replaces the main-database hints of 2026-12-11)** | CRM V2 runs as an independent customer database while it is validated: no main-database lookup, autofill, note, history or report figure. One server-side mode per tenant (`isolated` now, `linked` later, `unified` after the merge) switches this without moving data. See `crm-v2-isolation.md` (migration 0560). |
| **Own store (2026-12-11, replaces the first row for CRM V2)** | The main client database is not clean yet, so customers captured in the app are kept apart and merged later: the CRM section (walk-in form, referrals, gift entries, future CRM forms) and every Forms Library / task / FMS form with a customer phone question go to CRM V2. CRM V2 shows only these, with a read-only note when a number is also in the main database. App walk-ins already in the main database move to V2 in a separate migration. |

The brief's zero-data and historical-migration sections (§3 stages 1–6, §6,
§24) therefore do not apply as written: there is one set of customers. The
cleaning the brief wanted done "independently" is the Customers V2 work on the
same master (versions and journal 0526, verification 0527, verification in
forms 0529; see `customer-versions.md`, `customer-verification.md`).

## Phase 0 audit: what already exists

| Brief capability | Already in the app | Where |
|---|---|---|
| CRM Dashboard | Walk-in dashboard with filters, drill-down, Not Bought lifecycle | `apps/web/src/features/crm/CrmDashboardView.tsx`, `crm_dashboard*` |
| Client walk-in, registration | Register by store + name + mobile, same-day duplicate check, queue by CRM on duty, Forms Library visit form with drafts, "About this client" card | `CrmWalkinView`, `CrmWalkinVisit`, `crm_walkin_*` |
| Purchase Shifted | Visits to buy at another store, by destination, with "Register walk-in" | `CrmListsView`, `crm_purchase_shifted` |
| Not Bought | Read-only Not Bought list since the start date | `CrmListsView`, `crm_not_bought` |
| Referrals, Gifts | Add up to 20 referrals; gift certificates | `CrmReferralsView`, `CrmGiftsView` |
| Client database | List, table view, exports, profile, timeline (kinds, paging), interaction pages, standards, name review, duplicates review, verification | `apps/web/src/features/customers/*`, `customer_*` RPCs |
| Customer identity | One phone is one client per franchise (0433); newest name is the main name; other names and phones kept; households; merges with a reversible journal (0526) | `customer.clients`, `client_phones`, `client_names`, `households` |
| Source preservation | `first_source`, `first_seen_at`, `first_origin` on the client; `source` per interaction | `customer.clients`, `customer.interactions` |
| Forms → customer | Walk-in form binding (field map), "Verify this customer" box in any form | `crm_form_binding*`, 0529 |
| FMS → customer | FMS instance and stage on interactions (`fms_instance_id`, `fms_stage`) from the sheets | `customer.interactions` |
| Purchases vs orders | Interaction purpose `purchase` / `order`; product interest `seen` / `interested` / `ordered` / `bought` | `customer.interaction_products` |
| Follow-ups, appointments | `customer.follow_ups` (pending / done / cancelled), `customer.appointments` | |

Protected: nothing in the existing CRM is changed by CRM V2. The only
additions outside `features/crmV2` are the `v2` route in
`parseCrmWorkspacePath`, one CRM menu item (shown only with the permission),
and the lazy section in `CrmWorkspacePage`.

## Phase 1 (this PR, migration 0532)

- Permission `crm.version_two` ("Use CRM V2"), Super Admin by default.
- `/crm/v2`: CRM V2 home with **+ Add client entry**.
- `crm_v2_find_by_phone`: everyone holding a number (normalized), with city,
  customer type, original source, last interaction, last visited branch,
  franchise and other names. A number held in two franchises lists both.
  **Walk-in entry** opens the existing walk-in register filled in
  (`crmWalkinRegisterPath`); no new write path. When nobody holds the number,
  "No matching customer found." and **Start walk-in entry**: the walk-in form
  creates the customer, with no separate registration.
- `/crm/v2/clients/<code>`: three-column Client 360°.
  `crm_v2_client_360`: identity, journey totals (first / latest interaction,
  duration, totals by kind, branches visited, follow-ups, last purchase),
  sources (original source, first capture, latest channel and source,
  conversion branch = store of the first purchase), recent visit, latest
  purchase, next follow-up, product categories.
  `crm_v2_timeline`: the journey filtered on the server by period, kind and
  branch, newest or oldest first, 40 at a time; grouped by day; Expand all /
  Collapse all.
- Every read: CRM section switched on, `crm.view` and `crm.version_two`,
  franchise visibility, security definer, no writes, no grants to `anon`.

## Phase 2 (migration 0533)

- `crm_v2_client_tab(code, tab, offset, limit)`: visits (with a bought
  flag), purchases, orders (purpose `order` or a product marked `ordered`,
  never counted as purchases), enquiries, forms_fms, follow_ups (open
  first), appointments, family (household, referred by, referrals given),
  remarks. A merged code answers `{merged_into}`.
- `crm_v2_create_follow_up` wraps `customer.create_follow_up` (kind, date from
  today up to two years, reason required, an active employee, the person by
  default); `crm_v2_close_follow_up` (done / cancelled, pending only).
- `customer.client_remarks` (RLS on, no grants): `crm_v2_add_remark`
  (1–1,000 characters, important flag) and `crm_v2_withdraw_remark` (author
  or `crm.manage_queue`; kept as withdrawn). Remarks of records merged into
  a customer are read with it, so the merge code is unchanged.
- Every write needs `crm.view` + `crm.version_two`, a visible unmerged
  customer, and writes its `audit_logs` row in the same transaction.

## Phase 3 (migration 0534)

- `customer.marketing_consents` (RLS on, no grants): one row per decision,
  per channel (`whatsapp`, `sms`, `call`, `email`) and purpose (`offers`,
  `greetings`, `events`), with status (`opted_in` / `opted_out`), how it
  was given (`in_person`, `signed_form`, `phone_call`, `message_reply`,
  `email_reply`, `online_form`, `other` with a note; there is no "assumed"),
  the date the customer told us (today or up to five years back), the
  recorder and their branch, and a batch id. Rows cannot be updated (a
  correction is a new decision); deleting a customer still removes them.
- Today's status per channel and purpose = the latest decision (date given,
  then recorded time, then insert order). No decision = **Not asked**, never
  a yes. `do_not_call` or the do not contact archive reason blocks every
  channel, whatever was recorded. Decisions of records merged into a customer
  count for that customer.
- `crm_v2_consent(code)`: the 12 statuses (with `allowed`), do not contact,
  and the latest 50 history rows. `crm_v2_record_consent(code, channels,
  purposes, status, method, effective_at, note)`: one decision for every
  channel x purpose chosen, one `audit_logs` row. Both need `crm.view` +
  `crm.version_two` and a visible customer (the write: unmerged).
- `customer.marketing_allowed(client, channel, purpose)`: internal (no
  grants) for the phase 6 audiences.
- `customer.client_is_empty` now also counts consent decisions, so the
  sheet-row cleanup of 0424 never removes a customer who opted out.
- Rules and labels shared in `packages/core/src/customerMaster/consent.ts`
  (kept in step with the migration's check lists by a test). Client 360:
  **Marketing consent** card, **Record consent** and **History** drawers.

## CRM V2's own store (migration 0535)

- One set of `customer` tables, two stores. Each customer-owned table
  (clients, phones, names, identifiers, field values, answers, interactions,
  products, follow-ups, appointments, identity review, remarks, consent) is
  `customer.<table>_all` with `book` (`main` / `v2`); `customer.<table>` is a
  view of the current store, `customer.current_book()` = the setting
  `customer.book`, `main` unless set (read once per query). Existing functions,
  imports, exports, reviews and reports see and write only the main database
  and cannot insert into V2 (check option); their pgTAP results are unchanged.
- A customer-owned row takes its customer's store (trigger
  `take_client_book`). A number is unique per franchise **and store**; V2 codes
  start `MKV-`. Undo history keeps the usual table names; the address queue is
  main-only.
- Every public `crm_*` entry function is a wrapper that switches the
  transaction to V2 (`set_config`), calls the original (`public.<name>__v2`,
  internal) and switches back, so the walk-in form, referrals, gifts, the
  queue's client cards and the CRM V2 screens use the same helpers on V2.
  Hosted Supabase does not allow `ALTER FUNCTION ... SET customer.book` (the
  first apply failed on that), so no function carries the setting; a pgTAP
  check keeps every entry wrapped. Change a CRM function by replacing its
  `__v2` body.
- Forms: a trigger on `form_submissions` finds the customer phone and name
  questions with the form screen's rule (`clientAutofill.ts`), finds or creates
  the V2 customer and records the form as a visit (`app_form`, or `app_fms` for
  FMS), in the same transaction; failures go to `customer.v2_capture_log` and
  never block the form. The walk-in form records its own visit
  (`customer.capture = 'off'`).
- Dashboard, Not bought, Purchase shifted: walk-in visits from V2 since
  `customer.store_switch.v2_from` (the migration's time) plus the main
  database before it.
- `crm_v2_main_matches(phone | code)`: main-database customers with the number
  (code, name, franchise), for the note. Client 360's "Open in Client database"
  is replaced by it; CRM V2 visits have no page of their own (Timeline).
- Later merge: rows move by changing `book` plus the usual identity merge (0526);
  nothing is copied between databases.
- 0536 moved what the app captured before 0535 (walk-ins from the JewelOS
  walk-in form with their answers, products, appointments and follow-ups;
  referrals, gift entries, queue entries; CRM V2 remarks, consent and
  follow-ups) to the V2 customer with the same number, removing app-made main
  customers left empty. Journal `customer.v2_move_journal`; undo
  `select customer.v2_move_undo();` (owner, SQL editor). Consent decisions may
  move between customers unchanged. "Use CRM V2" became a default for Super
  Admin, Admin, Manager and CRM (the walk-in roles).

## CRM V2 customer list (migration 0539)

After 0535/0536 the owner still saw the main database from CRM V2: CRM V2 had
no list of its own and its page linked to the Client database. 0539 adds
`crm_v2_clients(search, limit, offset)` (a wrapper over
`crm_v2_clients__v2`, V2 store only; refuses to run in the main store): CRM
V2's own customers, newest activity first, searchable by name, part of a
number or Client ID, in the person's franchises. The CRM V2 page shows them as
**CRM V2 customers** and no longer links to the Client database; a number
found only in the main database gets the read-only note.

## Next phases (one PR each)

| Phase | Scope | New data? |
|---|---|---|
| 4 | Persona engine: product / purchase / engagement / lifecycle personas from recorded behaviour, each with evidence (stated, observed, purchased, rule, AI) and employee corrections; missing data is never a negative | New tables + rules in `packages/core` |
| 5 | Customer Intelligence dashboard (directors / marketing): acquisition, lifecycle, product intelligence, data quality | Reads |
| 6 | Segments and audience builder with consent enforcement, saved audiences, authorized export; RFM on completed purchases only | New tables + RPCs |
| 7 | Branch transfer improvements on Purchase Shifted (statuses Draft → Completed, destination queue) | Extends existing |
| 8 | Exhibition entry (no exhibition flow exists yet) | New |

Not built until an integration exists: WhatsApp / DoubleTick sending.

## Its own section (2026-12-14, migration 0556)

Owner: CRM V2 is used by the CRM team for walk-ins and its own client list, so it is its own entry in the
main menu, not a page of CRM's bar.

- **Menu.** A second entry of the CRM section (same section switch and page id `crm`), shown with
  `crm.version_two`. `ShellNavItem.navKey` / `selected` keep the two entries apart; `groupNavigation` keeps
  both. CRM's own bar no longer lists CRM V2.
- **Bar.** Walk-in (`/crm/v2`) and Client database (`/crm/v2/clients`); Client 360 stays at
  `/crm/v2/clients/<code>`; a walk-in's form opens at `/crm/v2/walk-in/<queue id>`.
- **Walk-in.** One box. `crm_v2_walkin_lookup(q)` returns at most three people while typing: CRM V2 first,
  then the main database (read only, for the name and type; a number already in CRM V2 is not shown twice).
  Add walk-in calls the existing audited `crm_walkin_register` (CRM V2 store) and opens the form; the
  registering person may always fill it (`walkin_can_work`). Nothing is merged or copied between the stores.
- **New walk-in dialer (2026-12-15, web only).** `WalkinDialer` + `useWalkinDial`, rules in
  `@jewelos/core/walkinDial`. Digits 3 to 9 ask `crm_v2_customer_list` (all franchises the person may read,
  50 a page) with `+91` in front: numbers are stored with their country code and
  `customer.search_client_ids` answers from 5 digits, so the 3rd typed digit is the first it can answer. The
  `+` matters: without it `91` and 8 digits read as a whole 10-digit number and find the wrong client. The
  whole number asks `crm_v2_walkin_lookup`, as the box does. Both count as a customer search (30 a minute
  without export rights), so a fully loaded answer is narrowed in the browser and answers are kept while the
  dialer is open. In CRM V1 (0566) the same dialer asks `customer_list` and `crm_v1_walkin_lookup` over the main
  client database: 40 to 120 ms with 130,000 clients, so no index for number prefixes is needed. Since
  migration 0579 the list answers `+91` and one to nine digits as the start of a number, so matches show from the
  1st digit (a single digit that fits 60,000 clients takes about 0.2 s), and says which number matched. The search box and the dialer share `useWalkinRegister`.
  Since 2026-12-30 (owner) the number is typed on the phone's own number keyboard (`inputMode="tel"`): the dialog
  no longer draws keys of its own, and the matches fill the room above the keyboard.
- **Dashboard (2026-12-15, web only).** `/crm/v2/dashboard` (`CrmV2Dashboard`): the retired CRM's dashboard over CRM
  V2, from the same `crm_dashboard` / `crm_dashboard_drill` as `/crm`. `crmDashboardParts` holds the filters, the read
  and the cards both screens share. `customer.crm_visits` counts CRM V2 only while isolated; when linked it also
  counts main-database visits from before the switch day, on both screens. Counting rules are 0513's, not the retired
  CRM's: there Not Bought also took in store visits and price calculations.
- **Sidebar (owner 2026-12-16, web only).** `CrmV2Frame` shows each CRM's pages and New Walk-in in a sidebar of its
  own, not in the bar of tabs described below. From 768 px it stays beside the page: narrow (icon with its name
  under it) or wide from 1440 px; from 1280 px a person folds or opens it, kept on the device. On a phone it opens
  from the left (`Drawer` with `side="left"`). Client Database keeps its own tabs inside the page.
- **Page design (owner design 2026-12-15, web only).** `CrmV2Frame` (heading, New Walk-in, icon tabs) holds every
  CRM V2 page; a client's page and a visit's form keep the tabs only. `CrmV2Walkin` is the day's list: the counts
  Mine, All I Can See and Waiting are `crm_walkin_queue` totals for the chosen status, store and day, read beside
  the list, and pressing one shows what it counts. The search box (`WalkinBox`) is now inside the New Walk-in
  dialog (`NewWalkin`); `?q=` on `/crm/v2` opens it there.
- **Client database.** `crm_v2_customer_list` / `crm_v2_customer_list_filters` run the main list functions
  with the store switched to CRM V2, so types, tags, filters and sort are the same.
- **Client persona on the Timeline (migration 0569, owner 2026-12-16), both CRMs.** `crm_v2_client_tab` /
  `crm_v1_client_tab` answer `persona` (`customer.client_persona`): the profile answers listed in
  `customer.persona_fields()` (newest of the best source, standardized where the Client Database does), the journey,
  counts, and what is not part of a contact (remarks, follow-ups, appointments, referrals, gifts). Store visits and
  purchases are counted in days, since one visit can be in the form, a sheet and billing. Sensitive fields need
  `customers.view_sensitive`, gifts `crm.gift_entries`. The wording and the limits (a habit needs at least three
  timed visits and 60% of them) are in `@jewelos/core/clientPersona`; no AI. `crm_v2_timeline` entries also carry
  `call`, `sheets`, `fms` and the `answers` given in that contact.
- **Follow-ups are tasks (migration 0563, owner 2026-12-15).** Each pending CRM V2 follow-up with a person on it has
  one `task_instances` row (`source` 'crm', `source_ref_id` the follow-up), linked in `customer.follow_up_tasks`.
  Triggers keep them one piece of work: closing the follow-up (Mark done, or the visit that answers it) completes the
  task, completing the task closes the follow-up, cancelling removes the task, a new date or person moves it. The
  title ends with the Client ID, which Tasks' **Open client** reads (`crmFollowUpTaskClientPath`); numbers are never
  put in a task. If the task cannot be written the follow-up is still saved, and `audit_logs` has
  `crm_follow_up_task_failed`. Main-database follow-ups get no task.
- **Shifted clients on Home** (`HomeShiftedClients`): `crm_purchase_shifted` for the person's own store, 60 days back,
  without those who came or are in the queue. Shown to everyone with CRM V2 at that store; nobody is assigned.
- **Marketing analytics and CRM performance (migration 0565, owner 2026-12-16).** `crm_v2_analytics`,
  `crm_v2_analytics_drill` (the list behind a figure) and `crm_v2_analytics_options` (what the filters offer).
  - *Kept for 15 minutes (migration 0604).* The filter choices take seconds to count over every client, so one count
    serves each CRM store and franchise view for 15 minutes (`customer.result_cache`, server only). Access is checked
    before it is read, and the communities are still removed for anyone without sensitive fields. A new city or
    source can therefore take up to 15 minutes to appear among the choices; the figures themselves are not kept.
  - *Where it comes from.* `customer.visit_facts` / `customer.visit_people` hold what one walk-in's form says, written
    by a trigger when the queue entry is completed (`build_visit_facts`; a failure is in `audit_logs` as
    `crm_visit_facts_failed` and never stops the visit). Categories are read from the answers, not from
    `interaction_products`, which keeps one row per category and visit: a category seen and bought is there as "seen".
  - *Filters.* `customer.crm_visits` applies them (`customer.visit_filters`, a transaction setting each dashboard call
    sets and clears), so `crm_dashboard`, its lists and the analytics count the same visits.
  - *Definitions.* New client (NBD): first store visit CRM V2 knows and the form does not say Existing Client
    (`visit_is_first`; also the Overview's New Clients since 0565). Non-buyer: left without buying and did not buy in
    the same view; order, repair and other visits are neither. Lead: a client added to CRM V2 in the period.
    New buyer: first purchase in the view. Birthday / anniversary: only when the visit added it. A referral is one
    person per giver, from Add Referrals or a walk-in form.
  - *Not recorded, so not shown:* sale amounts; religion apart from the Community / caste answer, shown as written.
