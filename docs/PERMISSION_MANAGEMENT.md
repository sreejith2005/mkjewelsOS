# Permission management

Settings > Open permission management (`permissions.manage`, Super Admins). Three pages: **Give access**, **Who has access**
and **Quick delegation**. All read and write the same rules, so a change in one shows in every other, and in Users >
Section access.

## Give access (owner, 2026-12-31)

One screen for all four ways to give a right: **One person**, **Role**, **Department**, **Designation** (`?tab=users`, `roles`,
`departments`, `designations` open them). Choose who, then each section is a card with **No access**, **View only** and **Full
access**, or **Choose one by one** for a switch per right (`AccessSections.tsx`, used by all four). For a person, department or
designation a fourth choice leaves the right to the rules below it. Locked rights say why. Nothing is saved until the save
bar. The savers and their safeguards are unchanged.

**Choose franchises for Directors** (`users.franchise_access`, migration 0676, category People) decides who sees **Franchise
access** in Users and who may save it (`org_assert_director_writer`). Super Admin only by default; it can be given to an Admin.

## How a person's access is decided

`permission_effective_for()` in the database (mirrored by `explainPermission` in `packages/core/src/permissions` for
previews): Super Admin has everything; protected permissions are Super Admin only; authority permissions follow
dashboard authority; person-only permissions (`EXPLICIT_GRANT_ONLY`) are given to named people only. Otherwise the
first rule that is set wins: the **person's own setting**, then their **designation**, their **department** (an inactive
designation or department decides nothing; CRM departments share one setting), their **role** (a role setting, else the
built-in default, using the dashboard authority when one is set), and franchise scope defaults. A section switched off in
Developer Mode stays closed to everyone but Super Admins whatever is set here.

## People of a role (migration 0651, owner 2026-12-26)

Every role's page has **People with this role**: **Add a person…** and a cross to take the role away. For a system role this is
`set_user_system_role_with_audit` (`permissions.manage`), which changes the role through `update_user_profile_with_audit`, so its
protections hold (own role, last Super Admin, who may make a Super Admin). Taken out of a system role a person is Staff; Staff of a
CRM department stay `crm`. A custom role ends when a system role is given. Counts are active people only.

## Roles the company makes (migration 0631, owner 2026-12-25)

**Users > Roles** and Permission management > **Roles** are one panel (`RolesPanel`): the system roles and the custom ones
(MIS, HR Executive). A custom role has a name, the system role it **works like**, an answer for every section and action, and
salary access.

- The system role is still stored on the person (`user_profiles.user_role`): row-level rules, scopes and reports read it
  everywhere, so it decides whose data they see. It is never Super Admin, and Staff of a CRM department stay `crm`.
- `custom_role_permissions` takes the place of the role step in `permission_effective_for()`, also for a no. The person's own
  setting, their designation and their department still come first; the role page lists the people for whom they say
  something else ("Rights decided before this role").
- Saving stores the answer for every right, so a later change to the system role does not move the custom one. A permission
  added by a later migration follows the system role until the custom role is saved again.
- Protected, authority and person-only permissions cannot be put in a role.
- Only Super Admins make, change, remove and give roles. Someone with `users.manage` or `users.manage_scoped` may give one
  only to a person they added within the last hour (Add user), and only a role that allows nothing they lack themselves.
- A new system role for a person ends their custom role (trigger `leave_custom_role`). Removing a role keeps its people on
  the system role it worked like.
- Audit: `custom_role_created`, `custom_role_saved`, `custom_role_removed`, `user_custom_role_saved`.
- Who has access shows and changes custom roles beside the system ones; Section access and Users use the same resolver.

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

## Shared client filters (migration 0653)

**Manage shared client filters** (`customers.manage_saved_filters`, section CRM) is a Super Admin's by default and can be
given like any other action. It covers sharing, changing and deleting shared saved filters, keeping clients out of All
clients, and adding or removing single clients by hand. Without it a person keeps filters of their own and uses shared
ones. It gives no sight of clients or fields a person may not see.

## Delete clients (migration 0661)

**Delete clients** (`customers.delete`, section CRM) is a Super Admin's by default and can be given like any other action.
It covers deleting one client or many in the Client database, the list of deleted clients and putting them back.
Changing a client's status, stage and details from the list needs **Edit customers**, as on the client's page.

## Store Intelligence: one choice per person (0688)

Users > Edit > Section access > **Store Intelligence** is the place to choose. `recording_access_set` writes four ordinary permissions of the person through
`save_user_access_with_audit` and keeps only the level and the chosen stores in `recording_access`.

| Choice | Open Store Intelligence | Review, follow live | Every branch |
| --- | --- | --- | --- |
| Nothing | no | no | no |
| Own performance | yes | no | no |
| Alerts and chats of stores | yes | yes, in the ticked stores | no |
| Everything | yes | yes | yes, with the costs |

- **Let the role decide** removes the four exceptions and the stores. Without a choice nothing changed: managers their store, Directors their stores, Admin and Super Admin all.
- A person who is not a manager by role needs the choice **and** the permission. Giving "Review branch recordings" to a department or a role opens nothing for salespeople.
- The stores count only inside Store Intelligence (`recording_branch_ids`); they give no access to people, tasks or customers of a store.
- A permission taken away later in Permission management wins, and the card then shows what is true.
- "See Store Intelligence analytics for every branch", which Admins have by role, no longer opens all stores to a Director (an Admin of some stores), unless **Everything** was chosen.
- Changing recording settings, the score rules and deleting chats keep their own permissions.
