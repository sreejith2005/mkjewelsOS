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

Creating workflows and configuring upload schemas use **Build and publish FMS flows** (`fms.manage`), granted
to Super Admin by default. **From Google Sheet** also needs **Author forms** (`forms.manage`), granted to Super
Admin and Manager by default, to publish step forms. Configure access in Settings > **Open permission management**.
Changes to the upload schema require workflow management access within the existing organization scope.
Uploading records keeps the rules of 0564.

## Release

Apply 0632 before the web app goes live: the old database ignores status rules.

## Uploading (migration 0635, owner 2026-12-26)

- **Only the key matters.** A row is invalid only for its Unique Key, a column ticked **Required**, or a column the
  workflow uses (title, branch, department, employee, due date, status, conditions). Any other unreadable value, such as
  a phone cell holding two numbers, is left blank and the row says so. An invalid row names its record, since its values
  are not kept.
- **Days off.** If the step falls due on its employee's day off and no buddy is free, an upload gives it to that
  employee. Before, every such record failed ("Workflow activation failed (23514)"): a Saturday upload to someone off on
  Sunday stopped completely. A step a person completes or starts by hand still asks for a buddy or a handoff.
- **The reason is shown** ("Could not start: ..."). Only the engine's own messages, with phone-like numbers removed.
- **Totals are buttons**: a total lists its own rows.
- **Speed.** `fms_upload_private.run_queue()` works in groups of 25 for up to 8 of the job's 10 seconds, saving each
  group, instead of 50 rows every 10 seconds.

## The client of an order (migration 0636, owner 2026-12-26)

- An uploaded column of type **Phone number** says whose order it is. `fms_upload_private.records.phones` keeps the
  normalized numbers (a trigger; existing records were filled).
- **Client 360 > Orders** (`crm_v1_client_orders` / `crm_v2_client_orders`, body `crm_client_orders__v2`) finds the orders
  by the client's numbers when it is opened: nothing is copied, so the step is always the present one, a number added later
  finds earlier orders, and a corrected number moves the order. Only within the client's franchise (one number may be two
  people in Mumbai and Ahmedabad).
- An upload never creates or changes a client, and an order is not a contact: it does not change "Last interaction".
- **Access.** Whoever may open the client (`crm.view`, franchise) sees the order with the columns ticked **Show to User**;
  numbers are masked without full-number access. **View order** only for those who may see the work. No new permission.
- The upload's results say how many of its numbers are clients (`fms_upload_client_matches`, counts only, for people with
  CRM access).
- Kiara has no read tool for this; the app help describes it.
