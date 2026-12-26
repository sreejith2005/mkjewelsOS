# Query Studio

Reports > **Query Studio** (`/reports/query-studio`), owner brief 2026-12-19. It lists clients of the
CRM V1 client database (the main store) in three ways that all produce one typed query (`QuerySpec`,
`packages/core/src/queryStudio`):

| Mode | What the person does | How it becomes a query |
|---|---|---|
| Ask | Types in English, Hindi or Hinglish | `interpretQueryText`: fixed rules, no AI. Shows what it understood, asks when a word has two meanings (gold), refuses change words (delete, hatao, badlo) |
| Builder | Picks conditions, columns, sort, a row limit | The Clients filter editor (`GroupEditor`) and its own `ColumnPicker` |
| SQL | Writes `SELECT … FROM customers WHERE … ORDER BY … LIMIT n` | `parseQuerySql`: a parser for a small read-only subset |

## Security model

- Nothing executes SQL text. The SQL mode is parsed in the browser into the same filter tree the
  customer table uses; anything outside the subset (other tables, schema prefixes, joins, unions,
  subqueries, functions, comments, `;`, write words) is refused with the position.
- The server runs a query only through `public.query_studio_run(p_request, p_query)` (migration 0586),
  `security invoker`: it checks `query_studio.run` and the Reports switch, caps a page at 100 rows,
  then calls `public.customer_table` as the signed-in person. Field checks, scope, franchise,
  masking (`customer.mask_out`), `customer.count_access` limits and refusal logging stay exactly as
  for the customer table. A refused run is answered as a `jewelos_refused` refusal so its log row is kept.
- `public.query_studio_runs` keeps who ran what and when: an md5 of the request, the match count,
  the time and the outcome. Never the rows or the typed values. No grants; not readable from the app.
- Saved queries (`public.query_studio_queries`) hold the question only, never results. RLS: each person
  reads only their own, with `query_studio.save` and Reports open; changes only through
  `query_studio_save_with_audit` / `query_studio_delete_with_audit`, which write `audit_logs`. A saved
  spec is checked again against the field catalogue on every use.
- Export uses the existing customer export (`customer_export_start`), which checks `customers.export`.
  It exports every matching client; a LIMIT is not applied to exports.
- Permissions `query_studio.run` and `query_studio.save` default to Super Admin only. Grant them per
  person in Permission Management.
- Kiara has no Query Studio tool: it only explains the page (app help).

## Values on standardized fields

City and other standardized fields store reference codes (`place:mumbai`). Before running, the page
looks each typed value up with `customer_table_values` and uses the code of an exact match; a value
with no exact match is reported with suggestions.

## Tests

- `packages/core/src/queryStudio/queryStudio.test.ts`: parser, printer, refusals, plain language, templates.
- `supabase/tests/0586_query_studio.test.sql`: grants, denied staff (logged), delegated manager,
  owner-only saved queries across people and companies, audit, row cap.
