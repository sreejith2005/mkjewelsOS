# Deleting clients (CRM V1, migration 0661)

For contacts who are not customers: repair men, watchmen, food orders. One, the ticked ones, or every match of a
search, from the list; one from the client's page ("...", **Delete**).

## What a delete is

The client is hidden, not erased: `archived_at` is set with `archive_reason = 'deleted'`. They leave every list, search,
count, export, calling list and duplicate check. Erasing the row would not last: the sheets still hold the person, and
the next import would add them as new. The importers bring back only clients archived as `removed_from_sheet`, so a
deleted one stays deleted. A new store visit or a purchase does bring the client back (`deleted_client_returns`),
because then they are a customer.

`customer.client_deletions` is one press (who, when, why, how many), `customer.client_deletion_rows` its clients.
`audit_logs` gets `customers_deleted` and `customers_put_back`. Follow-ups and their tasks are left as they are; the
question says how many there are.

## Functions

| Function | Does |
|---|---|
| `customer_delete_preview(request)` | How many, how many of them bought or visited, open follow-ups, eight names |
| `customer_delete_clients(request, expect, keep_buyers, reason)` | Deletes, if the number is still the one agreed to; otherwise `PT409` |
| `customer_restore_clients(deletion, codes)` | Puts back one press, or some of its clients |
| `customer_deletions()` | What can still be put back |

The request is the list's own (`matching_sql`), so what is deleted is what was on screen. It is refused without ticks, a
search or a filter, and above 2,000 clients. Clients who bought are kept unless the box is unticked. Above 50 the
person types the number.

## Access

`customers.delete` ("Delete clients"), Super Admin by default, given in Permission management. The buttons are hidden
without it and all four functions refuse. No Developer Mode switch of its own; it follows the Clients page. CRM V2 has
no ticks and no delete.

## Undo

**Undo** in the line after a delete, **Deleted** above the list (one or all), or **Put back** on the client's page.
To stop deleting for everybody, take the permission away; what was deleted can still be put back by who has it.

Checks: `supabase/tests/0661_client_list_clean_fast_edit_delete.test.sql`, `ClientQuickActions.test.tsx`.
