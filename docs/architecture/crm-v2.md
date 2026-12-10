# CRM V2 (from 10 December 2026)

Owner brief: "MASTER FINAL DEVELOPMENT PROMPT — MK JEWELS OS — CRM V2"
(10 December 2026). This page is the Phase 0 audit, the decisions the owner
took on it, and the plan for the phases after Phase 1.

## Owner decisions (2026-12-10)

| Question | Decision |
|---|---|
| Separate zero-data CRM V2 database, merged later, or one master? | **One customer master.** CRM V2 is new screens over the `customer` schema. No second database, no copy, no later migration between two masters. |
| Delivery | One PR per phase, built continuously; the owner merges when ready. |
| Who sees it first | Super Admin, and people a Super Admin grants the permission `crm.version_two` ("Use CRM V2"). |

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

## Phase 1 (this PR, migration 0531)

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

## Next phases (one PR each)

| Phase | Scope | New data? |
|---|---|---|
| 2 | Client 360 tabs: Visits, Purchases (purchases and orders kept apart), Enquiries, Forms and FMS, Follow-ups, Family and Referrals; Create Follow-up and Add Remark through audited RPCs | Reads + small audited writes |
| 3 | Marketing consent: status, date, source, purpose, channel, opt-out history (consent is never assumed from a visit) | New `customer` table + RPCs |
| 4 | Persona engine: product / purchase / engagement / lifecycle personas from recorded behaviour, each with evidence (stated, observed, purchased, rule, AI) and employee corrections; missing data is never a negative | New tables + rules in `packages/core` |
| 5 | Customer Intelligence dashboard (directors / marketing): acquisition, lifecycle, product intelligence, data quality | Reads |
| 6 | Segments and audience builder with consent enforcement, saved audiences, authorized export; RFM on completed purchases only | New tables + RPCs |
| 7 | Branch transfer improvements on Purchase Shifted (statuses Draft → Completed, destination queue) | Extends existing |
| 8 | Exhibition entry (no exhibition flow exists yet) | New |

Not built until an integration exists: WhatsApp / DoubleTick sending.
