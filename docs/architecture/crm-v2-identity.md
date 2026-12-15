# CRM V2: who is this person, the activity record, the family (migration 0562)

Owner brief 2026-12-15 ("Customer 360°, advanced timeline, intelligent family mapping"). Phase 1:
identity resolution, the full activity record on the timeline, and the family section. The main
client database is unchanged.

## Audit (before 0562)

| Area | Finding |
|---|---|
| Timeline "More" | Showed only `interactions.notes`. The "demo" in the owner's screenshot is the walk-in form's *Remarks* answer as typed, not filler text. The full answers were saved but not shown. |
| Form answers | Every walk-in (`walkin_queue.form_submission_id`) and Forms Library / FMS capture (`interactions.external_ref` = `form_submissions.id`) keeps its `form_submissions` row with `data` and `template_snapshot` (the form exactly as sent). |
| Identity | `customer.find_or_create_client`: one number = one client per franchise and store (unique `client_phones` per store). Families = `customer.households`; billing numbers were stored as a `billing` phone of the first person only; `phone_name_routes` (0453) splits a shared number by name. |
| Counts | CRM V2 counts customers by Client ID; visits are interactions. Unchanged. |

## Identity rules (CRM V2 only)

`customer.find_or_create_client` hands every CRM V2 capture to `customer.v2_person` (walk-in, Forms
Library / FMS forms, referrals, gifts). A registered mobile is not a person; the billing mobile ties a
family (household) together.

| Situation | Result |
|---|---|
| Billing number known; one family member has this name | That member (even on another member's number). |
| Billing number known; several members match | The likeliest (owner of the number, then oldest) and an `ambiguous` check. |
| Billing number known; nobody in the family has this name | A new member of that family. |
| No family decision; the number's person has this name | That person. |
| The number's person has another name | Someone who used the number before with that name; else a new person in the same family and a `shared_phone_check`. Never merged. |
| Nothing known | A new person in a new family; a `same_name_check` when someone elsewhere has exactly this name. |

Names match when equal after tidying, or when every word of the shorter name is in the longer one
("Sanket" = "Sanket Kadam"; "Sahil Kadam" ≠ "Sanket Kadam").

Numbers: a number keeps one owner per store (`client_phones` stays unique). A new free number becomes
the person's (primary, or "other" as an alternate). A number that belongs to someone else is recorded in
`customer.person_phones` as `used` (shared). The family billing number is recorded there as `billing` for
every person it was given for; if no one owns it yet, it also becomes the first person's `billing` phone.

Replays: `record_interaction` is keyed on the source reference, so a submission captured twice is one
visit; `v2_person` finds the same person again, so no customer is added.

Checks go to `customer.identity_review` (store `v2`), shown on the customer's Family tab as "Needs a
check". Deciding them (merge or keep apart) in CRM V2 is phase 2.

## Activity record

`crm_v2_activity(client_code, interaction_code)` (CRM V2 access; 0557/0558 wrapper: counted, refusals
kept, numbers masked). It returns the activity (type, time, branch, salesperson, CRM, outcome, remarks,
products, follow-ups, appointments, call), every question and answer of the submission from its
snapshot (with names for people, stores and departments), the source (walk-in, Forms Library, FMS name
and step, submission ID, sent by and when), and the record times. An activity of another customer is
refused. Web: `CrmV2ActivityDetail` under "View details" on each timeline entry shows a short summary
(owner request 2026-12-15) and keeps every answered question under "All form answers";
`ClientBriefCard` above the tabs sums up the client from the newest 40 contacts and the forms of at
most 6 of them. Both use the rules in `@jewelos/core/activityBrief` (no AI): a question is recognised
by its key or its wording, and empty facts are left out. A question worded in a way the rules do not
know is still under "All form answers"; add its wording to `TOPICS` to bring it into the summary.

## Acceptance tests

`supabase/tests/0562_crm_v2_identity_and_activity.test.sql` runs the brief's tests 1–6 and 8 (Sanket /
Sahil), the main database's unchanged rule, the activity record (answers, masking, names, refusals)
and the family tab.

## Phase 2

Review screen for CRM V2 checks (confirm same person / different people); timeline filters Forms & FMS,
Follow-ups, Enquiries; Overview figures; full-screen Follow-up and Remark with unsaved-change warning;
AI summary of an activity (paid provider: owner approval first).
