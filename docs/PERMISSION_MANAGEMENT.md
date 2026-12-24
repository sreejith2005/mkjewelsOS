# Permission management

Settings > Open permission management (`permissions.manage`, Super Admins). Tabs: **Who has access**, Roles,
Departments, Designations, Users, Quick delegation. All of them read and write the same rules, so a change in one shows
in every other, and in Users > Section access.

## How a person's access is decided

`permission_effective_for()` in the database (mirrored by `explainPermission` in `packages/core/src/permissions` for
previews): Super Admin has everything; protected permissions are Super Admin only; authority permissions follow
dashboard authority; person-only permissions (`EXPLICIT_GRANT_ONLY`) are given to named people only. Otherwise the
first rule that is set wins: the **person's own setting**, then their **designation**, their **department** (an inactive
designation or department decides nothing; CRM departments share one setting), their **role** (a role setting, else the
built-in default, using the dashboard authority when one is set), and franchise scope defaults. A section switched off in
Developer Mode stays closed to everyone but Super Admins whatever is set here.

## Who has access (migration 0614, owner 2026-12-24)

- The list shows every permission by section with how many people have it (`permission_access_overview`). People are
  everyone in the company who has not left.
- One permission (`permission_audience`) shows its rules and every person with the database's answer and the reason
  ("Allowed by name", "Department Sales: not allowed", "Role Staff (default): allowed", "Super Admin: everything").
- **Who gets it** edits the same rules in two ways (owner decision: a person's own setting still wins):
  - **Everyone, except…**: every role has it (Admin, Manager, HR, Staff, Doer, Housekeeping; CRM departments are
    allowed if the CRM role's default would not), and departments, designations or people in **Not allowed** do not.
  - **Only…**: no role has it, and departments, designations or people in **Allowed** do.
  - The role buttons set each role on its own ("By role"), and each person's row has By the rules / Allowed / Not allowed.
- Nothing is saved until **Save**; the bar shows how many people get or lose access (computed with the same resolver).
  `save_permission_audience_with_audit` applies the changes in one transaction through the existing audited savers
  (role, department, designation, user), so their safeguards hold (Super Admin only, nobody changes their own access,
  person-only permissions, CRM departments together), refuses a save made from rules that changed since they were read
  (`PT409`), and adds one `permission_audience_saved` row to `audit_logs` with the counts before and after.
- Developer Mode lists each section's permissions with a **Who has access** link
  (`/settings/permissions?key=<permission>`).

Tabs and pages that only have a Developer Mode switch (one switch for everyone) have no per-person permission yet; they
need one in `catalog.ts` and the database catalog before they can be given to some people only.
