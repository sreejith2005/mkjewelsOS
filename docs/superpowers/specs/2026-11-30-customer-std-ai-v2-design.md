# Customer data clean-up v2: AI on the server, no lost detail (2026-11-30)

Owner brief, 2026-11-30: "Improve AI Customer Master Data Standardization and
Enrichment". It builds on 0455 (standards), 0462 (AI suggestions) and 0463
(AI first). Migrations 0464-0466; Edge Function `customer-std-ai-worker`.

## Audit: why results were wrong

| Cause | Effect | Fix |
|---|---|---|
| One action per answer, own field only | "Coffee, No Sugar" lost No Sugar; "MUMBAI" in Community became "other"; "UP" could not reach State | Rule outputs for any cleaned field, details, values created under a parent (0464) |
| Prompt said the list was complete and asked to map close values | Cold Coffee merged into Coffee; Kashmiri pushed to Kashmiri Pandit | v2 prompt: never lose information, the list is not complete, `new` values with `parent` |
| `value_interpretations_one_idx` ignored the part | "Tea, Zzq Shake" kept one unread part | Index includes the part |
| Cross-field outputs to reference fields not projected | Sugar never filled from Beverage | `project_output` from the import trigger and the job worker |
| Browser loop (25 rounds, 7-day skip, partial replies accepted) | Incomplete, inaccurate progress | Server queue `customer.std_ai_queue` with states, retries and back-off |
| Automatic approvals recorded as the person | Misleading history | `auto_applied`, `approved_by` null, audit `customer_std_rule_auto_applied` |
| Most list fields never turned on; table values from one projected value, top 300 | Occupation looked thin, unstandardized values could not be chosen | Field policies (0464); table values from every answer (0466) |

## Two stages

1. **Global standardization (one decision per spelling).** Rules, aliases and
   the place hierarchy first. Open spellings join `customer.std_ai_queue` by
   themselves, including from future imports (trigger on
   `std_value_stats`). The worker sends the AI only spellings, examples, counts,
   sheet names and the correct values of every field the answer may fill. It
   never sends names, phones or notes. The data is marked as data, not
   instructions.
2. **Customer-level enrichment, without AI.** `customer.enrich_client_place`
   works out derived answers from the PIN code (India Post directory: district,
   then state and country by hierarchy), a PIN code inside the address, and
   areas or cities named in the address (word runs matched to the one place
   with that spelling). Derived answers are rows of `client_field_values` with
   source `std_derived` (rank -5) and `derived_from`. They only fill what is
   empty, and a different own answer shows as a conflict.

## Answers and evidence

An answer is a list of outputs:

- `{field, code}`: an existing value.
- `{field, new: {label, kind?, parent?}}`: a value to create, under a parent of
  the same list (Cold Coffee under Coffee) or a place under its parent place.
- `{field: "details", text}`: a detail kept as "Other details (from clean-up)".
- `{field, status}`: missing, invalid or ambiguous, own field only.

`customer.std_ai_outputs` checks each output. An answer with any bad part goes
back to the queue whole. A place's level decides its field, and nothing is ever
moved into a sensitive field (Community, Gender) from another field.

`customer.std_ai_evidence` decides whether an answer applies without a person:

- confidence of 0.9 or more (0.8 when both AIs agree), and
- every output matches what was written (alias or label contained, or a close
  spelling) or both AIs gave the same answer;
- a new place needs its name and its parent written, or both AIs;
- invalid or ambiguous needs both AIs;
- a detail's numbers must be in what was written;
- never over a decision a person made.

The worker asks Claude first. Spellings it skipped are asked once more. OpenAI
gives a second opinion only on answers without evidence of their own, or
answers everything when Claude is down. Answers that disagree go to a person.

## Queue

`pending → asking` (10-minute lease) `→ done | review | failed`. Unanswered
spellings return with a back-off of 2^attempts minutes and fail after 5
attempts. "Clean up all fields with AI" queues failed spellings again.
Re-checks: approved rules that dropped written words ("cold coffee" → Coffee)
and AI decisions marked invalid, unclear or other are queued with the earlier
decision. A changed AI decision is replaced when the evidence holds; a person's
decision becomes a suggestion for review.

Limits: `customer.std_ai_settings.daily_calls` (600 batches of up to 40
spellings a day). One run per minute, about 70 seconds of work.

## Fields

Cleaned: City, State, Country, District, Community (sensitive), Beverage
(several values), How they came, First contact through, Occupation (several),
Gender (sensitive), Marital status, Sugar, Snack (several), Communication
preference, Not-bought reasons, Seen and Bought categories and tags (several),
Gift given, Wedding month, Store.

Never rewritten: names, phones, email, dates, amounts, address (read only for
enrichment), notes, feedback, testimonials, remarks, codes, computed fields,
and operational flags other rules read as written (buyer status, client
category, data status, contact type, wrong number and do-not-contact details).

## Table view (0466)

`customer_table_values` lists a cleaned field's standard values (with the value
they come under) and every answer not cleaned yet, as written (`@<spelling>`).
For any other field it lists every answer anyone ever wrote, up to 2,000,
searchable. A filter on `@<spelling>` finds everyone who ever wrote it, and a
standard value includes the values under it.

## Not done here

- AI parsing of full addresses: addresses are matched only against known
  places. Sending addresses to an AI is personal data and needs the owner's
  decision.
- A screen to resolve per-customer place conflicts (they are counted and keep
  their status `conflict`).
