# Universal customer search (migration 0541)

Owner approval 2026-12-12. Main client database first; the index carries the store
(`main` | `v2`, migration 0535) and searches read the current store only.

## What is searched

`customer.search_facts_all` holds one row per searchable fact of a customer:

| Scope | From | Notes |
| --- | --- | --- |
| current | every field of `customer.field_catalog` with `search_kind` = field, read with its `expr` | cleaned codes from `code_expr` |
| earlier | every other value in `customer.client_field_values` (one row per customer, field and value) | cleaned codes from `value_interpretations` |
| remark | catalog fields with `search_kind` = remark, and interaction notes | words only, never rewritten |
| event | interactions: channel, purpose, outcome, non-contact reason, store or event, process (not DEFAULT PROCESS), staff, call tag | |
| sheet | original sheet rows, every column except technical ones (recordings, links, internal ids); phone-like values also carry their normalised number (0542) | words only; "why" reads the column from the row |

A new catalog field is searched automatically. `search_kind = 'off'` keeps identity,
technical and computed fields out. Sensitive fields carry `restricted =
'customers.view_sensitive'` and are matched only for people with that permission.

## Matching (`customer.search_match`)

- Codes (MKC, MKF, MKREF, MKV, sheet ids) and phone numbers: exact lookup, as before. A number that is no customer's own number is then looked for in every fact (0542).
- Words: every fact whose words contain all the typed words (`plainto_tsquery('simple')`),
  after `customer.search_query_text` (unaccent, lower case, letters and digits split,
  single letters dropped unless all words are single letters: "C.A." is "ca").
- Cleaned values the words name (`customer.search_values`, any list): facts holding that
  code are confirmed; facts holding a value under it are related. For places, the place's
  own name and every spelling of it are also looked for in any text (addresses, notes,
  sheet columns), and its India Post PIN codes give related matches.
- Close spellings (`customer.search_words`, trigram similarity >= 0.5, words of 5+
  letters): possible, only when asked.
- One customer counts once, with the best level and the kinds of fact that matched.

`customer.search_client_ids` is the one entry point: `customer_list`, `customer.table_where`
(the Customer table) and exports all call it, so counts agree. The old hidden limit of
5,000 name matches is gone.

## Keeping it current

Row triggers on client field values, names, answers, interactions, sheet rows, value
interpretations and the searched client columns put the customer in
`customer.search_queue`. The `customer-search-index` job (every minute, about 35 seconds
of work) rebuilds queued customers in batches of 500. Merges, splits and archiving rebuild
both customers. The first build queues every customer at migration time;
`public.customer_search_index_status()` and the search box show progress.
`customer-search-words` rebuilds the word list for close spellings nightly.

Full rebuild if ever needed: `insert into customer.search_queue (client_id) select id from
customer.clients_all where archived_at is null and merged_into_client_id is null on conflict do nothing;`

## RPCs

- `customer_search_suggest(q, franchise)`: exact counts per scope, possible matches,
  cleaned values named, index progress.
- `customer_search_why(q, codes[], scopes, possible)`: up to 4 reasons per shown customer.
- `customer_list` filters `search_scopes`, `search_possible`; the table request the same keys.
