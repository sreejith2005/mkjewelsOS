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
`customer.search_queue`. The `customer-search-index` job (every minute) rebuilds one batch of
queued customers per run (200; halved after a batch slower than 15 seconds, growing back when
quick), so every batch is kept as soon as it is done (migration 0549). Merges, splits and
archiving rebuild both customers. The first build queues every customer at migration time;
`public.customer_search_index_status()` and the search box show progress.
`customer-search-words` (every minute) recounts the word list a slice at a time: once a day it
counts the words of 1,000 customers per run into `customer.search_words_next`, and when every
customer is counted the new counts replace the old ones (only changed words are written).

### Background job rules (production outage, 12 December 2026)

The word recount used to count the whole index in one statement. After 0544 asked for a
recount, each run (every 15 minutes) sorted more than the free disk; the disk filled, the
database went read-only and then shut down three times (5:42, 5:55, 6:10 pm IST). Since 0549:

- No background job reads or sorts the whole index in one statement; each run does one small,
  independently committed step under a 40-second limit.
- Both jobs stop by themselves while the database is read-only or recovering.
- Pause and resume: `update customer.search_state set paused = true;` (`false` to resume).
  Search keeps answering while paused; new changes reach it when the jobs resume.
- Migration 0550 (14 December 2026): the filter-list job (`customer-table-values`) read up to about 40 GB a
  minute and used up the Medium database's disk budget (43 MB/s steady). In the day it now counts only a
  list someone opened whose counts are over 6 hours old (2 a minute at most); at night it counts lists
  3 days old. Job run history (`cron.job_run_details`) keeps 7 days (`customer-job-history-trim`, hourly).
- Measured on a production-size synthetic copy (140,000 customers, 4.6 million facts): a
  recount step takes about half a second and about 5 MB of temporary space; the old recount
  wrote about 535 MB of temporary files at once on the same copy (production data has more words).

Full rebuild if ever needed: `insert into customer.search_queue (client_id) select id from
customer.clients_all where archived_at is null and merged_into_client_id is null on conflict do nothing;`

## RPCs

- `customer_search_suggest(q, franchise)`: exact counts per scope, possible matches,
  cleaned values named, index progress.
- `customer_search_why(q, codes[], scopes, possible)`: up to 4 reasons per shown customer.
- `customer_list` filters `search_scopes`, `search_possible`; the table request the same keys.

## Two searches (migration 0543, owner 2026-12-12)

- **Search customers** (`q`): people only. Codes and phone numbers exactly, 5+ digits of a
  number (`phone like %digits%`), or every typed word as the start of a word of any name
  (name facts, prefix `tsquery`), plus the old "name starts with".
- **Search all data** (`data`: a list of terms, any of them): everything except names.
  A `like` term (default) reaches every indexed word that starts with the text (and a
  prefix query for words not yet in the word list), every similar spelling (trigram 0.4+,
  or edit distance 1 up to 7 letters and 2 from 8 with the same first letter), and every
  cleaned value whose name or spelling starts with it: its code (confirmed), the values
  under it and the PIN codes most of its customers have (related, `search_pin_places`,
  worked out from the data: 5+ customers and at least half of the PIN's customers).
  `exclude` leaves spellings out, `similar: false` turns similar spellings off; `word`
  and `value` terms are exact. Levels: confirmed, related, similar.
- `customer_search_data_suggest` (as you type), `customer_search_data_words` (all
  spellings of a term with customers), `customer_search_data_counts`,
  `customer_search_data_why`. The word list holds customers per word; new words join as
  customers are indexed and are counted by `customer-search-words` (a slice a minute, a full
  recount at most once a day; migration 0549).
- Data-problem customers are shown in a data search (as in any search); the counts say how many.

## Data problems are left out of every search (migration 0544, owner 2026-12-12)

`customer.data_problem_shown(problems, review, include)` is the one rule: a customer with a
data problem is shown only with `include_data_problems = true`, a Data problems filter, or
`data_review = 'main'` (moved to the main list by a reviewer). Searches (people search,
"Search all data", codes, family codes) no longer bring them in. `customer_list` returns
`data_problem_total` (shown customers with a problem); `customer_search_data_counts` takes
`p_include_data_problems`; word counts and the list's value counts cover only customers shown
by default; the table and exports read `customer.table_where`, which applies the same rule.
