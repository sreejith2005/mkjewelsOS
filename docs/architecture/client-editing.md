# Correcting a client in place (0649)

A person's decision wins over every source, and nothing a source said is erased.

## What is stored

- `customer.value_decisions_all`: one row per decision on a client. `removed` hides a value; `final` hides every
  value but the kept one. `keys` are the normalized texts: without capitals, spacing and signs (`std_key`, `name_key`),
  and the listed value a text means, so removing "Chartered Accountant" also removes "C.A.".
- `hidden_by` on `client_field_values_all`, `client_names_all` and `client_phones_all` names the decision that hides
  the row. A "before" trigger (`customer.mark_hidden`) sets it on every insert and update, so a value a sheet sends
  again is stored hidden, however it is written. A person's own value (`source = 'manual'`) is replaced, never hidden.
- `customer.edit_saves_all`: what each save found, so that `customer_undo_save` brings back exactly that.
- `manual_corrections` keeps the history; `removed` and `final` are two more kinds, with `decision_id`.

## Read this view, not that one

| View | Rows |
|---|---|
| `customer.client_names`, `client_field_values`, `client_phones` | This store, without hidden rows. Every reader uses these and is right by default |
| `…_shown` | The same over both stores |
| `…_every` | This store with hidden rows: only writers that must find the row, and Sources & history |
| `…_all` | The tables. Never read them for something a person sees |

The ordinary views have no check option of their own (the book check is in `_every`): with one, a sheet sending a
hidden value again would fail.

## Readers and writers

| What | How it respects a decision |
|---|---|
| Main name (`refresh_primary_name`), `current_answer`, `recompute_profile_field`, `refresh_client_answers`, `rebuild_client_answers`, `client_standards`, `field_candidates`, `project_place`, persona, tags, buyer marks, data problems, client page, Client 360, timeline, list, table columns, value counts, exports, form autofill, duplicate and name review, AI clean-up, Ask Kiara | Read the ordinary views |
| `search_build`, `search_origin`, `search_data_proof`, visit facts, `customer_master`, duplicate pairs, call items and lists, walk-in, purchase shifted, analytics and FMS order lookups | Read both stores, so `_shown`. The index also leaves out a sheet cell that says exactly a hidden value |
| `add_client_name`, `set_field_value`, `set_source_field`, `interpret_observation`, `enrich_client_place` | Write; find the hidden row in `_every`, so nothing doubles |
| Removing a sheet row, a source or an interaction, `client_is_empty` | Delete or count hidden rows too |
| `find_or_create_client`, `client_by_phone_in`, `claim_for_franchise`, `v2_person`, the Runo importers | Identity: a removed number stays linked, so no second client is made for it |
| `merge_clients`, `merge_carry_over` | `merge_decisions` moves the decisions first; of two finals the newer holds |
| `reverse_identity_change`, `separate_merge` | The decisions go back (journal, or `moved_from`), then `settle_decisions` works both clients out again |

`customer.settle_decisions(client)` marks every row by the decisions in force and works out what changed.
`customer.settle_field(client, key)` does one field. Call them after changing decisions; nothing else is needed.

## Places

`place` saves every level of one place, by code. `final` on any level confirms the levels that place has; a district
only a PIN code gives stays open. An area written by hand is kept by `project_place`.

## Saving

`customer_save_edits` takes the changes of one press in one transaction: `field` (`value` and `code`, `written`, or
`values` for a field of several), `place`, `remove_value`, `final`, `release`, `restore`, `name`, `remove_name`,
`final_name`, `release_name`, `name_family`, `add_phone`, `primary_phone`, `phone_kind`, `remove_phone`, `segment`.
Since 0661 also `classify`: `status` (`ok`, `wrong_number`, `number_not_exist`, `invalid_number`, `wrong_data`,
`not_customer`, `staff`) and `lifecycle_stage` (`lead`, `engaged`, `visited`). Both are kept in `manual_corrections`
and win over what the sheets, calls and visits say, also after a later import; null gives the decision back to them.
A status other than `ok` takes the client out of All clients and searches. **Do not call** is not one of these: it
changes only under Marketing consent.
A stale version is refused with `PT409`. Each save writes its audit row and reindexes the client
(`search_index_now`).

A removed number is also recorded as a wrong-number check (0527); bringing it back withdraws that check. If the
number is another client's, use that check and the merge or duplicate review: this only says it is not this client's.

## Who may

`customers.edit` for fields and the client type, `customers.edit_identity` for names and numbers,
`customers.edit_relationships` as well for "This is a family member". Confirming needs no permission of its own.
Sensitive fields are unknown to people without `customers.view_sensitive`; masked numbers stay masked.

## The screen

`features/crmV2/clientEdit.tsx` (mode, bar, undo), `ClientEditPanel.tsx` (the panel), `clientEditModel.ts` (what a
press sends, and why a calculated value is not typed). `EditSpot` lies over a value and takes no room, so nothing
moves. `customers/ClientQuickEdit.tsx` ("All details" under "...", and the pencil in the list) lists every field, also the
empty ones, with the same panels. `ClientEditing.test.tsx` reads the list of editable fields from the 0649 pgTAP test and fails when one of them
cannot be opened on the page.
