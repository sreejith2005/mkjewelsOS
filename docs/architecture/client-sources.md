# Where clients come from (migration 0681)

Two things, never mixed:

- **Source:** how the client came to us. One of the standard sources below, whatever the sheets wrote.
- **Sheets:** every Google Sheet tab (with its row numbers) and JewelOS screen that holds the client, to go back and check.

A centralized sheet is never somebody's source (owner, 2026-11-19). It is named under Sheets, because that is where the
row stands (owner, 2027-01-01).

## The standard sources

`customer.standard_sources`, the same names in `CUSTOMER_SOURCE_LABELS` (a test compares them). The tier decides who
gives way to whom:

| Tier | Meaning | Sources |
|---|---|---|
| 1 | Says how they came | Store walk-in, Exhibition, Referral, Instagram, WhatsApp, Website, Google Facebook and other online, Advertisement |
| 2 | Already a customer | Existing customer, Billing and sales records |
| 3 | How we reached them | Offer or event invite, Calling |
| 4 | Only a list | SCOT list, Contact list, JewelOS form, Other |
| 5 | Nothing known | Not known |

- `customer.standard_source(text)` reads a written source ("Exhibhition", "PROVIDED BY EXHIBITION") as one of them.
- `customer.sources.standard` says what a sheet is about when the row itself names nothing; empty for sheets of everybody.
- A new sheet: set `standard` when you add its row to `customer.sources`. The 0681 test fails when it is forgotten.
- A new spelling read wrongly: change the function in a migration, then queue everybody again:
  `insert into customer.client_sources_queue (client_id, priority) select id, 5 from customer.clients_all;`

## Which source is the first

`customer.work_out_sources(ids)` decides, the only place that does:

1. "How they came" corrected in JewelOS.
2. The first record (`clients.first_source`, the earliest dated one) when it says how they came or that they were a customer
   already: its words first, then what its sheet is about.
3. The earliest other record of tier 1, then 2, 3 and 4.
4. Nothing: **Not known**. It is never guessed.

`basis` says which: corrected, written, sheet, understood, none. The screen says it in words.

## Kept up to date

`customer.client_sources` holds the answer, one row a client. Triggers on clients, sheet rows, contacts and the two
"how they came" fields queue a client; job `customer-client-sources` (every minute, at most 25 seconds) works through the
queue, changes first, the first count of everybody only while the app is not busy. The client's own page works it out on
the spot, so it is right at once.

Progress of the first count: `select count(*) from customer.client_sources_queue;`
Stop the job: `select cron.unschedule('customer-client-sources');`

## Where it shows

- **Client page:** the Source card (source, how it is known, the words, other sources, sheets with rows); every sheet under
  Sources & history. From `customer.client_provenance`, in the 360 body both CRMs share.
- **All clients:** the Source column; **Filters > Source** (First source / Any source, and Sheets by file). Request keys
  `sources`, `any_sources`, `sheets` in `customer.matching_sql`, so the list, ticks, saved filters and exports agree.
  The choices come from `customer_source_choices`, read when the drawer opens. CRM V2's list keeps its old First source
  filter; its client page has the Source card.
- **Columns and conditions:** Source, All sources, Sheets, How the source is known.
- **Calls:** "Came from".

"Source not recorded" is no longer a name of a source; those four tabs are called by what they are (Master database
sheet, Old final data sheet, No name sheet, No number sheet).
Access: `crm.view`, as the list and the page. Checks: `supabase/tests/0681_client_sources.test.sql`.
