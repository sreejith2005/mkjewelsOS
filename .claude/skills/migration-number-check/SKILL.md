---
name: migration-number-check
description: Check that a new JewelOS database migration has a free number, against main, other branches and production. Use before naming or renaming a file in supabase/migrations, before pushing a branch that has one, and again before a database push.
---

# Migration number check

Two chats often take the same number. Production keeps one and skips the other file in silence.

## Steps

1. Get the live list, read only: the Supabase connector's `list_migrations` for project `yimafxhuwgfhvzczqqdd`. Save its full JSON answer as `.local/live-migrations.json` (not in Git). Fetch it again each time; never reuse an old one and never type it from memory.
2. Run `node scripts/checks/check-migrations.mjs --fetch --ledger .local/live-migrations.json`.
3. Act on the result:
   - **Exit 0:** use the number, or "Next free number" for a new file.
   - **Exit 1:** fix each PROBLEM. Rename only a file that was never applied. Keep its content, and rename its test in `supabase/tests` and every mention of the number too. Then run step 2 again.
   - **Exit 2:** nothing was checked. Fix the reason shown. Do not report it as passed.

## Limits

- No Supabase connector: run without `--ledger` and say plainly that production was not checked.
- It sees only pushed branches. Work on someone's PC that is not pushed is invisible, so run it again just before the push.
- Never edit or rename a migration that is live. Never apply, repair or delete migrations as part of this check.
- Another branch's clash: tell the owner. Do not change that branch.

## Report

The number to use, each problem and what was done, and whether production was checked.
