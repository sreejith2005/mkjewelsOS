# Customer Master Database: versions, backups and reversal

Migration 0526 (2026-12-10). Owner brief: "Customer Master Database V2". Protect the current
database before any identity rule changes a customer.

## Three layers

| Layer | What it protects against | Where it lives |
|---|---|---|
| **Full copy off the server** (Version 1 file) | Losing the database, or a change that has to be undone wholesale | A `pg_dump` file kept off Supabase (encrypted company drive), restored and checked in local Docker |
| **Identity change journal** | One wrong merge, separation or name split; a batch; a whole version | `customer.identity_changes` + `customer.identity_change_rows`, reversed by `customer.reverse_identity_change` |
| **Supabase daily backups** | Short-term mistakes (last 7 days on Pro) | Supabase dashboard, Database → Backups |

### Why no second live database

A second Supabase project would cost about $10–60 a month, and a copy of the schema in production
would double 3.7 GB on the same disk. The off-server file is the complete baseline. The journal
records exactly which rows each later change touched.

### Why reversal uses the journal, not a restore

A restore puts back everything as it was, so it would also throw away every customer, purchase,
form and interaction added since. A journal reversal undoes only the rows the change wrote:

- anything that happened afterwards stays;
- a row edited since is reported and left alone, never overwritten.

## The journal

- `customer.merge_clients`, `customer.separate_merge` and `customer.split_shared_phone_name` each
  open a change (`customer.identity_change_begin`).
- While a change is open, triggers on every customer table record each row's before and after
  state. These tables are covered: clients, client_phones, client_names, client_identifiers,
  client_field_values, ingest_rows, interactions, interaction_products, follow_ups,
  appointments, enquiries, households, phone_name_routes, merge_records and identity_review.
- The triggers fire only while a change is open, so ordinary imports and edits cost nothing extra.
- `customer.reverse_identity_change(change_id, actor)` replays the change backwards. Each
  customer's profile is then worked out again from what it now holds. The reversal is itself a
  change, so it can be reversed too.
- A version groups changes: each change made while a version is open records its `version_id`.
  Reversing a batch or a version means reversing its changes, newest first.

## Taking the Version 1 copy

Run these in PowerShell, from the repository root, on the office PC with Docker Desktop running.
Do it at night, or when nobody is using the app.

```powershell
supabase.cmd link --project-ref yimafxhuwgfhvzczqqdd     # once; confirm it is jewelos-prod
mkdir C:\MKJewelsBackups\v1 -Force
supabase.cmd db dump --linked -f C:\MKJewelsBackups\v1\schema.sql
supabase.cmd db dump --linked --data-only --use-copy -f C:\MKJewelsBackups\v1\data.sql
```

1. In the SQL Editor, record the version just before the dump:
   `select customer.record_data_version('Version 1', 'Before the V2 identity improvements', '<your name>');`
2. Keep the folder on the encrypted company drive. It holds every customer's details, so never
   email it or put it in Git.
3. Record where it is kept:
   `select customer.record_version_backup((select id from customer.data_versions where label = 'Version 1'), 'C:\MKJewelsBackups\v1 + company drive');`

## Proving the copy restores (local Docker only, never `--linked`)

```powershell
supabase.cmd start
supabase.cmd db reset --no-seed      # local database: migrations only, empty
docker cp C:\MKJewelsBackups\v1\data.sql supabase_db_jewelos:/tmp/data.sql
docker exec supabase_db_jewelos psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 `
  -c "set session_replication_role = replica" -f /tmp/data.sql
docker exec -i supabase_db_jewelos psql -U supabase_admin -d postgres -c "select customer.data_version_counts();"
```

`supabase_admin` is the local superuser; `session_replication_role = replica` (which loads rows
without checking keys, so the circular-key warnings pg_dump prints are harmless here) needs it.
`supabase.cmd db reset` ends with the local stack running; Docker Desktop must be running throughout.

Record the restore check only after the counts are compared. If it was recorded before, clear it in
production first:
`update customer.data_versions set restore_verified_at = null, restore_verified_note = null where label = 'Version 1';`

1. Compare the result with the counts stored with Version 1 in production:
   `select counts from customer.data_versions where label = 'Version 1';`
   - Customers, merges, names and review items should be equal.
   - Answers and sheet rows may be slightly higher if imports ran between the two commands.
2. Then, in production:
   `select customer.record_version_restore_check((select id from customer.data_versions where label = 'Version 1'), 'Restored locally on <date>; counts match');`

The restored local database stays available to compare Version 1 with the live database, without
switching the live database.

## Reversing a change

Find the change: `select * from customer.identity_changes order by started_at desc;`.
Reverse it: `select customer.reverse_identity_change('<change id>', null);`.

The result lists any row left alone because it changed since. The Review duplicates approval
screens (phase 4) will offer this as a button with a preview.
