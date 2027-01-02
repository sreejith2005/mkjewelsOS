---
name: release-check
description: Check whether a JewelOS branch is ready to merge and list the steps to put it live. Runs the tests, build and safety checks, reviews the changes, then stops. Use when asked if a branch is ready, before asking for a merge, or to review a pull request before release.
---

# Release check

This only checks. It never merges, pushes to the database, deploys or changes a secret. Those need the owner's own yes, given for that step.

## Steps

1. Save the live migration list as in step 1 of the `migration-number-check` skill. Without the connector, go on and say production was not checked.
2. Run `node scripts/checks/release-check.mjs --fetch --ledger .local/live-migrations.json`. It takes several minutes. `--quick` leaves out the tests and build; use it only for a first look, never to call a branch ready.
3. Read `.local/release-check.md`. For a failed test, check whether it also fails on `origin/main` before blaming the branch.
4. Read the whole diff against `origin/main` and look for what a script cannot judge:
   - **Access:** each new database function checks the person (`current_profile()`, `has_permission`) and writes `audit_logs` in the same transaction. New tables have row security, small grants, and allowed and denied tests.
   - **Private data:** no customer data, real names or numbers in code, tests, logs or messages. Customer numbers still pass through `customer.mask_out`.
   - **Old web version:** people stay on the published version until Publish update, so the migration must work with both.
   - **Real rows:** a data change copes with deleted, archived and empty records.
   - **Scope:** every change belongs to what was asked.
5. Database changed: run `supabase db reset` and `supabase test db` on a local database, never with `--linked`. If there is no Docker, say it was not tested.
6. Stop. Give the report.

## If something goes wrong

- Exit 2: nothing was checked. Fix the reason shown.
- A secret was found: do not print it. Say the file and line, stop the release, and tell the owner that the key must be replaced, because removing it from the file does not remove it from Git history.

## Report

In plain words for an owner who is not a developer:

1. Ready, or not ready and why.
2. Problems, most serious first, with file and line.
3. What was tested, and what was not.
4. Steps to go live, in the order of the report and `PRODUCTION_SWITCH_PLAYBOOK.md`.
5. A short list to check on the live site.
