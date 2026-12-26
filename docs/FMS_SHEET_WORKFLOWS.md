# FMS from a Google Sheet, and uploads that move work

Owner request 2026-12-26 (Order to Delivery FMS). Migration `0632_fms_upload_status_moves.sql`.

## From Google Sheet

`planFmsFromSheet` (`packages/core/src/fms/sheetWorkflow.ts`) reads the owner's FMS layout: What / Who / When rows
above one block of TAT, DOER, PLANNED, ACTUAL, UPLOAD and REMARK columns per step. It runs in the browser. Rows are
used only to work out the steps; none is imported and none leaves the browser.

| Part | How it is found |
|---|---|
| Steps, days | The What row; the usual TAT of the rows, else the When row |
| People | One usual DOER, or the uploaded column the DOER always equals; blank takes the person of the step before |
| Questions | `- QUESTION : ANSWER` lines in REMARK, and columns filled only once the first step is done |
| Routes | Which step each finished step opened, and the answer or column that separates the rows exactly |
| Step nothing explains | The step before asks whether it is needed |

Everything uncertain is listed under **To check**. `buildSheetStages` makes ordinary stages, so the draft is edited and
published like any other. The step forms are published as FMS workflow forms before the draft is saved.

Due dates are the TAT in days from the end of the step before. The sheet's own rule for nights, Sundays and holidays is
not copied: a CSV holds no formulas, and the steps did not all follow the one that is readable.

## Status rules

`start_trigger.statusField` and `statusMoves` (`{ values, from, to? }`). While a `from` step is open, a record uploaded
with one of `values` moves to `to`; without `to` it stays. Rules are checked on save and on publish.

- Nothing moves back: a step is left only when a rule names it in `from`. Leave steps that need their own record (QC,
  HUID, IGI) out of every rule that moves.
- The step left behind is `blocked` / `workflow_closed`, as an End Node leaves open work: nobody is credited with it.
  History says `moved_by_upload`.
- A status that fits no rule for the open step gives **Status to check**.
- A new record whose status only closes the workflow is skipped.
- Without rules an upload behaves as in 0564: existing records are skipped, nothing is overwritten.

Orders: Pending stays at issue; To Karigar goes to karigar work; In Stock goes from karigar work to Received; On
Approval (out for HUID or IGI) stays; Issued or Sold (delivered) closes from the client steps (`suggestFmsStatusMoves`).

## Employee from the file

`assignment.uploadField` on a `configured_fallback` step: employee code, id, full name (shortened to first and last, as
JewelOS keeps names), or the start of exactly one name. Anything else goes to the step's fallback.

## Permissions

No new permission. Creating workflows needs `fms.manage`; the sheet import also needs `forms.manage` and the Super
Admin, who alone configures upload schemas. Uploading keeps the rules of 0564.

## Release

Apply 0632 before the web app goes live: the old database ignores status rules.
