# Verified customer data (migration 0527)

Owner request 2026-12-10: staff mark customers as correct in JewelOS (RUNO has
no such field), and a Super Admin marks whole sheet tabs as trusted.

## Meanings

| Status | Meaning |
|---|---|
| Verified | Someone confirmed the right person on one of the customer's numbers |
| Number verified | A number is right, but the name was not confirmed |
| Needs checking | A check could not confirm; check again |
| Wrong number | A check found a number is not this customer (only when no number is verified) |
| Not verified yet | Nobody has checked. Never shown as wrong |

Do not contact (`archive_reason = 'do_not_contact'`, `do_not_call`) stays a
separate thing.

## Rules

- Evidence lives in `customer.verifications`: who, when, how (`employee`,
  `form` (reserved), `trusted_source`), which number, what was confirmed
  (`fields`), a note. It is withdrawn, never deleted.
- Each number counts on its own. Per number the latest staff decision wins over
  any sheet; then the latest evidence. A number the customer no longer holds
  stops counting.
- `clients.verify_status`, `verified_phones`, `wrong_phones`, `verified_at`
  are worked out from the evidence by triggers
  (`customer.refresh_clients_verification`). Batch jobs set
  `customer.verify_bulk = on` and refresh their customers in one statement.
- Merges move the evidence (`merge_related`); separations give back the
  evidence of the numbers and sheet rows they give back; the 0526 journal
  records `customer.verifications`, so a reversal restores it.
- Staff: `public.customer_verify` (permission `customers.verify`), only for
  customers in the person's franchises. `customer_verify_withdraw`: the person
  who checked, or `customers.trusted_sources`.

## Trusted sheets

- `customer.trusted_sources`: one active designation per sheet tab, with the
  rows it covers (`past`, `future`, `both`, cut at `marked_at`) and the details
  it vouches for (name and number always).
- A row confirms the numbers of its customer whose last ten digits are written
  in that row. A row without such a number confirms nothing.
- Trusting rows already read needs a preview counted within a day
  (`customer_trusted_source_preview`).
- Changing a designation ends it and starts a new one; stopping withdraws only
  that designation's evidence.
- `public.customer_verify_pass` (cron `customer-verify`, every minute): changed
  rows of trusted sheets (`verify_queue`, filled by a trigger on
  `ingest_rows`), withdrawals, applying in `row_key` batches (resumable through
  `after_key`), previews in batches, and rows per sheet daily. While the app is
  in use: batches of 1,000 for at most about 10 seconds a minute.

Production-size copy (140k customers, 98k sheet rows): preview 5.5 s, apply
13 s, withdraw 7.5 s (in the background); Client database filter 0.1 s;
Verified data overview 0.6 to 1.3 s.

## Forms, other CRM screens and Kiara (migration 0529)

- Every form with a customer phone question (`isClientPhoneQuestion`) shows
  "Verify customer (optional)" under it to people with `customers.verify`.
  Since 2026-12-25 it is two buttons, **Verified** (`confirmed`, or "Number only"
  = `partial`, with optional extra ticks) and **Not verified** ("Could not
  confirm" = `needs_check`, "Wrong number" = `wrong_number`; no reason records
  nothing). Nothing is preselected, choosing one of two customers is not a
  check, a new number or customer clears the choice, and the same customer and
  number is recorded once per form (`uniqueFormChecks`). A failed check shows a
  notice that outlives the closed form. The outcomes and evidence rules below
  are unchanged.
  `customer_verify_lookup` names the customers holding the number in the
  asker's franchises (a choice when there are two). The check is recorded by
  `customer_verify(..., p_form_template_id)` after the form is saved
  (`method = 'form'`); form submission itself is unchanged, and a failed
  check never undoes a saved form.
- `customer_verify_statuses(codes)` gives the tag to Client walk-in, Not
  bought, Purchase shifted and the dashboard lists.
- Kiara: `get_customer_verification` reads `customer_verification_overview` as
  the asker (counts and staff names only), offered with `crm.view` and the CRM
  switch.
