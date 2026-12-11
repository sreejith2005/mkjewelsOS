# Review duplicates by rule (migration 0537)

Owner decision 2026-12-11, after the identity audit (counts only): use rules R1 to R5 and S1 to
S4; none of them merges or separates; approve or reject one, several, or all of a rule.

| Rule | List | Catches (customer.name_relation / customer.same_name_evidence) | Suggestion | Audit count |
|---|---|---|---|---|
| R1 | One number | same_after_cleanup | Same person | 4,906 |
| R2 | One number | spelling, spacing, word_order, initials, short_form, middle_name_added_or_dropped | Same person | 1,823 |
| R3 | One number | first_name_only, surname_only, one_word_inside | Same person | 1,363 |
| R4 | One number | other_address_or_shop, other_not_a_name, main_not_a_name | Not a person | 3,555 |
| R5 | One number | same_surname_other_first_name | Family on one number | 1,925 |
| N1 | One number | anything else | A person decides | 18,383 |
| S2 | Same name | date of birth, anniversary or email different | Different people | 97 |
| S3 | Same name | two or more of date of birth, anniversary, email, full address, a shared number | Same person | 65 |
| S1 | Same name | nothing in common besides the name | Different people | 25,399 |
| S4 | Same name | the rest (weak evidence only), strongest first | Different people | about 3,900 |

- The rule, suggestion, evidence and a score are stored on the case (`customer.identity_review_all`
  `rule`, `rule_proposal`, `rule_evidence`, `rule_score`, `rule_at`) by the background job
  `customer-rule-review` (every 2 minutes; cases older than a week are sorted again).
- Approve: `status = 'confirmed'`, `decision` = the suggestion, `decided_via = 'rule'`. Reject:
  the case stays open with `rule_rejected_at`, listed under "Rejected, decide yourself". By hand:
  `decision` same / different / not_a_person / family, `decided_via = 'manual'`.
- No customer row, name, number, answer or sheet row changes; nothing is merged, separated or
  split. A confirmed "same person" is the list a later merge step (with its own approval) starts from.
- Every action is a batch (`customer.review_batches`, audit log `customer_duplicate_rule_decided`)
  and `customer_rule_review_undo` opens its cases again exactly.
- The nightly `refresh_review_checks` does not ask a confirmed pair again.

## AI on request and the merge step (migration 0538)

- **AI only when asked.** In N1 and "Rejected, decide yourself", a person ticks cases and
  presses "Ask AI". The `customer-dup-ai` Edge Function (caller's JWT, anon key, never the
  service-role key) calls `customer_dup_ai_start` (permission check, 1,000 cases per
  company per India day, 40 per call), sends the model only names, relation, sheet, city
  and same/different evidence flags (no phone numbers, customer codes, addresses or
  emails), and returns the answers through `customer_dup_ai_finish`, which checks each
  one again. Claude first (`DUP_AI_MODEL`, else `STD_AI_MODEL`), OpenAI if Claude fails.
- **Suggestions only.** The answer is stored on the case (`ai_suggestion`, `ai_confidence`,
  `ai_reason`). Nothing is decided until a person accepts it (`accept_ai`,
  `decided_via = 'ai'`), and that decision can be undone like any other.
- **Merge is its own step.** Same-name pairs confirmed as one person (status `confirmed`)
  stay two records until a person merges them under "Merge". `customer_rule_merge`
  (50 per call) wraps `merge_clients` in the identity journal (keeps the older record,
  every number, name, visit and answer) and stores `merge_change`;
  `customer_rule_unmerge` reverses that journal entry and puts the case back to
  `confirmed`. Nothing merges from a rule decision alone.
