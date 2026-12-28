# Universal customer search (migration 0541)

**"Search all data" matches as "Proof, topics and Match" (migrations 0637-0639) says; where it was found and switching
places off is "Found in" (0652).** Where the older sections describe its matching (trigram similarity, names left out),
the later ones win.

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

`customer.search_client_ids` is the one entry point: every reader calls it through
`customer.matching_sql` (0643), so counts agree. The old hidden limit of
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
by default; the list, Query Studio and exports read `customer.matching_sql` (0643), the one rule.

## Proof, topics and Match (migrations 0637-0639, owner 2026-12-26)

"Search customers" (name, phone, code) is unchanged. This section is about "Search all data".

### One matching function

`customer.search_data_hits(terms, scopes, client_ids, else)` returns **one row per matching fact**: client, fact, scope,
strength, how it matched, the plan row and (for a page of clients) the matched words. That row is the proof.
`search_data_match` (best strength per client), `search_data_client_ids`, `customer_search_data_counts` and
`customer_search_data_why` all read it; `customer.matching_sql` (the list, Query Studio and exports) calls those.
There is no second word list, so a client without a proof row cannot be returned. Do not add matching anywhere else: add a
row to `customer.search_plan`, which turns each term into index conditions (`tsquery` or cleaned codes), strongest first.

| Strength | Means | Match |
| --- | --- | --- |
| exact | the word is written there | all |
| starts | a word that starts with the text | Broad |
| spelling | a spelling, singular or plural, or written apart ("ahmed nagar") | Broad, Close |
| other_name | another name of the cleaned value ("AHILYANAGAR") | Broad, Close |
| within | a place under it, its PIN code, or an occupation under it | Broad (occupations also Close) |
| worked_out | clean-up worked it out from another value | Broad, Close |
| possible | a title not at the start of a name, a remark about the person, or a client added back from "left out" | Broad, Close |

- A client counts once, with its strongest match. A fact is as weak as its origin: `origin_kind` / `origin_value` on
  `search_facts_all` say when a value on the profile was cleaned from another spelling or name, or worked out
  (`customer.search_origin`). The proof then shows what was really written, or "worked out from pincode 414001"; when the
  origin cannot be found, "worked out by clean-up". Exact ignores such values.
- `customer_search_data_why` gives 3 lines for each client of a page and up to 60 for one client. A line has the field (the
  column heading as the sheet wrote it), a snippet centred on the match, `marks` as `[start, length]` in characters (never
  HTML), the source and the date. Numbers inside a snippet are masked for people without full numbers.
- Under Anything a **name** counts when the whole word is in it; near words in names belong to "Person's name" and
  "Search customers".
- Several words in Broad must be in the same field (for a sheet row: in columns about the same thing).

### Spellings (`customer.search_spelling`)

Edit distance only; the trigram index fetches candidates and never accepts one. Up to 3 letters: none. 4 or 5: one edit,
**offered unticked** (`auto = false`, taken when in the term's `include`). 6 or more: up to two. Same first letter, unless
the first letter is the only edit. For words ending like a place (nagar, pur, wadi, gaon, abad, ganj ...) the part before
the ending is compared, with two edits from 4 letters. A word that is the name of a *different* known value is not a
spelling. "Not the same" (`customer.search_word_rejections`, `customer_search_reject_word`, permission
`customers.manage_reference_values`, audited, undoable) keeps a word out for the company.

### Looking for

Topics are data: `customer.search_topics`, `field_catalog.topics`, `source_columns.topics`. To make a field or column count
for a topic, update its row; a column change needs a reindex of its clients. A new sheet column takes the default of its
heading (`customer.search_column_defaults`, by trigger); an unknown one is found under Anything only.

**Occupation or business** reads the occupation field and columns, then names (`customer.search_name_role`: a trade word
anywhere; a word of up to 4 letters such as CA, Dr, Adv is strong only at the start, possible elsewhere), then remarks that
say it about the person (`customer.search_person_remark`), as possible. This company's own name never counts. The counts
return `left_out`: clients with the word only in other fields. The words come from the one occupation list; the proposed
extension waits in `customer.occupation_word_proposals` until `select customer.occupation_words_apply();` (undo:
`customer.occupation_words_undo()`).

### Index

- Sheet rows give one fact per row, topic and up to four places (0652). Technical columns (`source_columns.technical`: ids, links, tokens,
  recordings) give no words, only a phone number.
- The text kept for a proof is up to 4,000 characters (it was 500).
- Queue order: 0 a signed-in person's change, 5 sheets and jobs, 7 and 9 the gradual reindex of 0637 (7: clients with a
  worked-out place). `customer.search_index_now(client_id)` reindexes one client in the caller's transaction, for a profile
  save.
- An update that changes nothing the search reads does not queue the client. `customer-table-rebuild` (22:35 UTC) used to
  write the answers without the cleaned values, so about 72,000 clients changed back every night and were queued again; it
  now uses the same `customer.answers_with_clean` as the refresh of one client.
- Pause only the reindex: `update customer.search_state set reindex_paused = true;` (`false` to resume). `paused = true`
  still stops everything.
- Progress: `select priority, count(*) from customer.search_queue group by 1 order by 1;`

## Found in (migration 0652, owner 2026-12-28)

One panel lists every place a data search matched, with counts, and switches places off. **A client stays while at least one
place that is on still matches**; strength and proof come only from places that are on.

### Places are data

`customer.search_places` (key, label, `restricted`), `field_catalog.place` and `source_columns.place`. Columns that mean the
same thing are one place (`CLIENT NAME`, `Name`, `Contact Name` and the profile's names: Name). A new column or field gets
its place from `customer.search_place_default` by trigger, so a new sheet needs no code; correct one by updating its row, then
queue its clients. Under a place come its sheets (by label; a value on the profile that no sheet names is "On the profile") and
under a sheet the different texts, when there are 2 to 20 of them.

### Where a word stood

A `tsvector` keeps a weight, A to D, with every word; nothing used it. A sheet fact holds up to four places, each with its own
weight, and `search_facts_all.place_set` names them (`customer.search_place_sets`). A row with more than four kinds of column
about nothing in particular gives a second fact. Calls and visits hold Call, Staff and Store the same way. Everything else has one
place, by its field. Compared on 2.4 million synthetic sheet facts, "Mumbai" with 234,000 matches (2026-12-28):

| Design | Place of every match | Table |
| --- | --- | --- |
| Read the sheet row at query time | 4.3 s per 5,000 matches | as before |
| Column list with word positions on each fact | 1.03 s | +16% |
| Weights and a set id (chosen) | 0.32 s | +4%, and 12% more sheet facts (counted on production) |

### One statement

`customer.search_hits_sql(terms, scopes, some, else, mode)` writes the statement for every reader: `facts`, `totals`
(`search_data_hits`, so the list, totals, strengths, proof, Query Studio and exports) and `places` (the panel). The switches
travel inside each term, `"off": [{"place", "source"?, "text"?}]`, so a request, an export or anything else that stores the
terms keeps them, and a switch belongs to its own term. Never filter in the browser.

- A value several sheets recorded is off only when all of them are.
- Words of one term found in several columns of a row need every one of those places on.
- "Only here" is worked out for the list as it stands, with every filter and "Matched by"; `0652` pgTAP switches each line off
  and counts who left.
- A restricted place (Community, `customers.view_sensitive`) does not exist for a person without the permission: not in the panel, and
  a client is not found through it. Before 0652 a community written in a sheet column could be found by anyone.
- Texts holding a number of 7 or more digits are not offered as switches; examples are masked like every other text.

### Speed

On 130,000 synthetic clients and 5 million facts, with production's memory settings: the panel opens in 0.7 s (median) and
2.4 s at the 95th percentile of 44 mostly very wide searches; "Mumbai" (71,000 clients) 1.2 to 1.9 s. A two-letter Broad search
that starts hundreds of place names ("ma") takes 9 s and says to type more. The list itself is as fast as before.

### The gradual reindex

0652 queues every client at priority 9, behind changes; `update customer.search_state set reindex_paused = true;` stops it.
Until a client's rows are read again, columns whose sheet has one such place are already right, and the others are the line "Sheet
rows, not sorted yet". The panel says how many clients are left.
