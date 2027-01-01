# The Clients tab (CRM V1)

One tab since 2026-12-26 (owner): the look of Clients with everything the Table view did. `/crm/master/table`
opens it by replacing the address, so Back does not return to it.

## One rule for who is shown

`customer.matching_sql(request, reads)` (0643) is the SQL after `FROM` for a request: franchise, both searches
with their strictness, the list's filters, the conditions built field by field, data problems, ticks and the
export options. `customer.order_parts` is the order. `customer_list`, `customer_table` (Query Studio, Ask
Kiara), `customer_export_start`, `customer_export_prepare` and `customer_field_counts` all read them. Add a
filter there and nowhere else; `supabase/tests/0643_client_list_one_rule.test.sql` compares the list, the
table and an export for 25 requests.

`customer_list` answers `rules: 1`. A list without it comes from a database before 0643, which would ignore
conditions and columns, so the app says an update is needed instead of showing the wrong clients.

Saved filters (0653) are part of the same rule: `saved`, `saved_not`, `show_kept_out` in a request, see
`client-saved-filters.md`. Clients a saved filter keeps out are left out unless one of those, a phone number or a
code asks for them. A screen that is not All clients passes `showKeptOut` (follow-ups, the walk-in dialer).

**Wrong data stays out (0661).** A client marked wrong number, wrong data, not a customer and so on is in no list, search,
opened saved filter, count or export unless **Include data problems** or a Data problems filter asks for them. Only an
exact phone number or client code still finds one. Before 0661 the first search box and an opened saved filter let
them in. `customer_list` answers `set_aside`: how many matches of the first box were left out for this, shown as
"7 more with wrong data, Show". `customer.search_is_lookup` and `isCustomerLookup` decide what is a number or a code
(no letters and five digits or more, or MKC-, MKF-, MKREF-, MKV-); keep the two alike.

**Speed (0661).** Names are found through their own partial index (`search_facts_names_idx`), and kept-out clients through
`not in (...)`, which stays fast when the database has no statistics yet for a filter saved a moment ago.

**From the list.** Point at a row (on a phone the two buttons are always there): the pencil opens every detail in a
panel (`ClientQuickEdit.tsx`, see `client-editing.md`), the bin deletes (`client-delete.md`).

CRM V2's list is the same function and component with `store="v2"`; it has none of the new abilities.

## Columns

- Name and phone are always shown and always first. The choice holds the other columns
  (`@jewelos/core/customerColumns`). The limit, 250, is `customer.max_columns()` and `CUSTOMER_MAX_COLUMNS`.
- `customer.fields_object_sql` (0640) builds the values in parts of 40: Postgres refuses more than 100
  arguments to a function, which is why 51 columns used to fail. Never build one argument list per column.
- "All with data" and the counts beside fields come from `customer_field_counts` (0645): yes/no fields count the
  yes answers and numbers the ones above zero.
- "My sets" are `column_sets` in `customer.profile_view_prefs`, saved by `customer_column_sets_save`.

- **Source** (0681) replaces First source among the default columns: the standard source, and under it the sheet or how many sheets.
  See `client-sources.md`.

## Exports

- Name, Phone, the chosen columns, where the search was found (optional), Client ID last. WhatsApp and contact
  files are unchanged.
- "Add where it was found" (0646) uses `customer.search_data_proof`, the function behind the lines on screen.
- Rows are read in batches: up to 2,000, 1,000 above 60 columns, 500 with proof (starting at 100). They grow while
  answers are quick; one that meets the database's 8-second stop is asked for again in smaller ones.
- Excel is made in the browser. Measured on 2026-12-26: 2.2 million cells 15 s and 0.7 GB, 2.7 million 16 s, 5.4
  million out of memory. The limit is 2.5 million cells (everyone with 16 columns, or 18,000 clients with every
  field); above it the dialog offers CSV before starting.

## Where each feature went

| Table view | Now |
|---|---|
| Search customers, Search all data, Found in, Matched by, proof lines | The same boxes and lines, once |
| Columns (find, tick, move, default) | **Columns**, with sets, groups, ranges, dragging and My sets |
| Filters (conditions, groups, values with counts) | **Filters**, **Advanced conditions** |
| Include data problems | The same tick box beside the count |
| Reset | **Clear all**; **Default columns** in Columns |
| Sort by a heading | Press a heading; the Sort list shows it |
| Ticks: row, page, every match, except some | The same, on every row; kept when only the order changes |
| Export, recent exports, calling lists | **Export** |
| Code column | **Customer code** in Columns; the row opens the client |
| State kept while the app is open | The same, plus ticks and both scroll positions |

| Clients | Now |
|---|---|
| Rows, tags, badges, contact and follow-up cells | Unchanged with the default columns |
| Type, billing clients only, franchise, filters, chips, sort, pages, data health | Unchanged |
| Card layout on a phone | Unchanged; added columns are listed under the name |

## The client pages and their button (owner, 2026-12-29)

- **One bar.** CRM V1's client pages open from the **Clients** button in the top bar; the second row (`CrmSectionNav`) is gone.
- **One list.** `CLIENT_PAGES` in `packages/core/src/customerMaster/crmMenu.ts` holds the five pages: name, line, address and
  permission. The names there are used by the menu, the titles, Back, the browser tab, Ctrl K and Kiara. The number on the
  button is the pages this person may open.
- **The shell part is general.** A `SectionTab` with more than one of `pages` becomes the button (`SectionPages.tsx`): a menu on a
  computer, a sheet on a phone, in Classic and Customize. Only CRM V1's Clients uses it. The main menu keeps one entry.
- **The number waiting** is read after the page, for people who may review duplicates, and kept for five minutes
  (`clientsWaiting`).
- **The note** "Client pages are here now" is kept as `client_pages_note` in the person's own hidden parts of the CRM
  (`customer_view_prefs`, migration 0548), so it is gone on their other devices too.
- The pages have no Developer Mode switches of their own: **Client Database** switches them together, as before.
