# AI suggestions for customer data clean-up (2026-11-30)

Owner request: standardize every field automatically with the app's AI keys;
the owner only approves.

## Approach

Three layers, cheapest and most certain first:

1. **Rules and reference data** (migration 0455 onward): exact spellings,
   aliases, the place hierarchy, placeholders. Already applied without a person.
2. **AI for the long tail** (migration 0462): one suggestion per distinct
   spelling of a standardized field, never per customer. The Edge Function
   `customer-std-ai` sends the model a batch of 40 spellings with their examples
   as written, customer counts, sheet names and the field's correct values
   (codes with their full place path). It never sends names, phone numbers,
   notes or any other customer field. Claude (`ANTHROPIC_API_KEY`,
   `STD_AI_MODEL`, default `claude-sonnet-5-5`) answers first; OpenAI
   (`OPENAI_API_KEY`, `STD_AI_OPENAI_MODEL`, default `gpt-4o`) is the fallback.
3. **A person approves.** Each answer becomes a draft rule
   (`customer.std_rules`, `status = 'draft'`, `proposed_by = 'ai'`) with a
   confidence and a reason. "Approve all sure ones" approves those at 0.9 and
   above; the rest are checked one by one. Approval goes through
   `customer_std_review_draft`: the same permissions as a person's decision,
   with high-impact rules (over 500 customers, sensitive fields, moves to
   another field) needing `customers.approve_high_impact`. Every approved rule
   can be ended (undone) from "Decisions made".

## What the AI may answer

- `map` to an existing value code. For place fields the level of the value
  decides the field: a state written as a city goes to State; a locality fills
  its city, state and country from the hierarchy.
- `new` value: a place needs its kind and an existing parent (a country has
  none); created only when the suggestion is approved, by someone allowed to
  manage values. A value with the same name and parent is reused.
- `status`: missing, invalid, ambiguous, or other (belongs to another field).

The database (`customer_std_ai_finish`) checks every answer: only spellings
handed to that run, only existing codes of the right domain, only valid kinds
and parents. A place written in a non-place field may be moved to the place
field; nothing is ever moved into Community, and Community is cleaned only
within what was written.

## Fields

Standardized now: City, State, Country, Community, Beverage, How they came,
First contact through. "Turn on clean-up" adds any other list-like field; the
AI then proposes its correct values as new values, for example Gender, Marital
status, Occupation, Bought categories and Seen categories (gold, silver,
diamond).

Never standardized or sent to the AI: name, phone, email, dates, amounts,
notes, feedback, testimonials, remarks, codes and anything computed.

## Limits

- 40 spellings per call, at most 400 calls a day. A spelling given to a
  finished run is not offered again for 7 days.
- Runs, their token use and the provider are kept in `customer.std_ai_runs`;
  one audit row per run (`customer_std_ai_suggested`) and per approval or
  rejection.

## Next

Pincodes and addresses: load India Post's all-India pincode directory into
`customer.pincodes` (district and state per pincode), fill city, district,
state and country from a customer's pincode, and have the AI suggest the area,
city and pincode of a full address for approval.
