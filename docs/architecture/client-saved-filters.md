# Saved filters (CRM V1, migration 0653)

A saved filter is a question kept under a name, never a list of clients. Opening it asks `customer.matching_sql` again,
so a client who arrives later and matches is in it. Nothing in the code or the database is about one brand, country or
kind of client: every saved filter is data.

**Saved filters do not hide data for security** and do not replace franchise scope or permissions. Each person sees in
a shared filter only what they may see. A filter that uses a sensitive field is locked for people without
`customers.view_sensitive`: they cannot open it or see its count.

## What is stored

| Table (`_all` with `book`) | Holds |
|---|---|
| `customer.saved_filters` | Name, owner, shared or not, the rule, kept out or not, version, every version in `history`, why it is switched off |
| `customer.saved_filter_members` | Only for filters that keep clients out: their clients, by count (`gen`) |
| `customer.saved_filter_choices` | "Add to" and "Remove from" by hand; these win over the rule and follow merges and unmerges |
| `customer.saved_filter_queue` | Clients to check again |

A saved filter used inside another is copied in as its rule (`customer.saved_rule_from`), so later changes to the first
do not change the second, and neither do its clients chosen by hand.

## Two kinds

- **Ordinary:** nothing is stored about clients; opening it runs the search.
- **Kept out of All clients:** its clients are also stored, because every page of the list must know them.
  `matching_sql` leaves them out with one indexed condition unless the request has `saved`, `show_kept_out`, a phone
  number or a client code. They are worked out with fixed company rights (`customer.company_run`), so they are the same
  whoever saved it.

`public.customer_saved_filters_pass()` (cron `customer-saved-filters`, every minute) checks clients whose search index
was rebuilt, 200 at a time, and counts a changed filter in steps of 2,000 clients. The old clients stay in force until
the new count is complete. Filters that depend on the date are counted again once a day. A filter of up to 5,000
clients takes effect as it is saved. A rule that stops working (a field was removed) switches the filter off, its
clients come back, and its owner gets a notification.

## Screens

- `CustomerSavedFilters.tsx`: the list, the Save dialog, Details, and choices by hand. It loads when it is pressed.
- All clients says "1,501 kept out, Show" beside its count, with the whole sentence as the tooltip; a search says who of
  its matches is kept out instead. The menu is measured, so it stays inside the window wherever its button stands.
- `KeptOutTag.tsx`: the filter's name beside a kept-out client on every other screen, with one read per screen.
- A screen that is not All clients but reads `customer_list` must pass `showKeptOut` (follow-ups, the walk-in dialer).
- `mergeCustomerRule` makes "Update": joined flat where that is the same question, otherwise the old rule whole inside
  the new one, so an update never adds clients who were not on screen.
- "Where it was found" in an export needs the search itself; a file made from a chosen saved filter has the same
  clients without those columns.

## Access, limits, undo

- Anyone with `crm.view` saves and uses their own filters and uses shared ones.
- `customers.manage_saved_filters` ("Manage shared client filters", Super Admin by default): share, change or delete
  shared filters, keep clients out, choose clients by hand. Every change is in `audit_logs` and in the filter's history.
- 20 filters may keep clients out; 100 for each person and 100 for the company.
- A save from an old version is refused with `PT409`.
- Undo one change: Details, **Go back to this**. Undo a delete: **Undo**, or "Deleted in the last 30 days".
- Everything back at once: turn off "Keep them out of All clients" on each filter. If the background work must stop:
  `select cron.unschedule('customer-saved-filters')`; new clients then no longer join kept-out filters by themselves.

Developer Mode: no switch of its own; it is part of the Clients page and follows that page's switch.
Checks: `supabase/tests/0653_client_saved_filters.test.sql`.
