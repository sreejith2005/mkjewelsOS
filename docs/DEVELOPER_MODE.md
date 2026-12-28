# Developer Mode

Developer Mode (`/settings/developer`, permission `developer_mode.manage`, Super Admin by default) switches parts of
JewelOS off for everyone except the people who manage it. It never grants or removes a permission.

## Two levels

| Level | Stored in | Examples | Database check |
|---|---|---|---|
| Section | `tenant_section_controls.section_availability` | CRM, Attendance, Reports | `module_enabled` / `assert_module_enabled` (every section RPC) |
| Part | `tenant_section_controls.feature_availability` (0608) | CRM V1, CRM V1 > Offer Gift Data, Attendance > Salary, Settings > Organization settings | `feature_enabled` / `assert_feature_enabled` (server-checked parts only) |

- A part is open only when it, every part above it and its section are on. Switching a section or a part off keeps the
  choices below it, so switching it on again brings back exactly what was there.
- `developer_mode_enabled` only shows or hides the Developer Mode strip. It does not change any switch.
- People with `developer_mode.manage` keep every section and part open, so the owner always reaches Developer Mode
  and Permission management. Account, Password, My preferences, Permission management, Publish update and Developer Mode are not parts
  and cannot be switched off.
- Sections and parts are saved together by `save_section_controls_with_audit` (one version, `PT409` when stale, one
  `audit_logs` row). The older `save_section_availability_with_audit` still works and leaves the parts as they are.
- The app keeps the last controls read in the browser tab (sessionStorage, per company). Pages wait for the first read
  when there is none (at most 4 seconds), and a failed read keeps the last good controls.

## The list of parts

`packages/core/src/settings/featureRegistry.ts` is the list: id, parent, label, and `server` when the database refuses
the part's own requests while it is off. CRM pages and Marketing pages come from `CRM_MENU_PAGES` and
`MARKETING_MENU_PAGES`; Task Control and the Tasks lists from their label lists.

The database keeps the same list in `feature_registry()` and the functions each part owns in
`feature_gated_functions`. Only functions that no other open part reads are checked: the CRM dashboard (Reports), the
call log and To call (Calls home), Attendance's register (Reports), Purchase Shifted (Home) and the branch settings save
(Users) stay open, and only their screens close.

## Merging a section into another

The menu and Developer Mode take their sections from one place (`isSectionDestination` in
`packages/core/src/permissions/resolve.ts`), so a section merged into another leaves both at once:

1. Add it to `SECTION_PARENT` (`packages/core/src/permissions/catalog.ts`) with the section it now lives in.
2. Add the same pair to `module_enabled()` in the next migration (`sectionParents.migration.test.ts` compares them),
   so the database closes it with its parent, and set its own stored switch back on, since nobody can see it any more.
3. Give its screens Developer Mode parts under the parent, and point its old address there.
4. Review who could open it but not the parent, and keep or grant their access in the same change.

Availability is the example: inside Attendance since 0609, switched with Attendance since 0611.

## Adding a section, tab, page or Settings page

1. Add the part to `featureRegistry.ts` under its section or parent, with the label shown on screen.
2. Add a migration that redefines `feature_registry()` with the same rows in the same order
   (`featureRegistry.migration.test.ts` fails otherwise).
3. If the part has functions nothing else reads, mark it `server` and add them to `feature_gated_functions` with
   `perform public.assert_feature_enabled('<part>');` at the top of each body, before any refusal handler
   (supabase/tests/0608 checks that every listed function has it).
4. In the screen, ask `useFeature('<part>')` / `useFeatureOpen()` from `@/lib/features`: leave the tab or menu entry
   out, open the first open tab when the address asks for a closed one (`useOpenTab`, or replace the address), and show
   `PartUnavailable` when nothing in the section is open. Load nothing for a closed part.
5. A new tab list must be covered by `apps/web/src/lib/features.registry.test.ts`, or listed there as not switchable
   with the reason.
6. Update Kiara's help (`appHelp.ts`) if Developer Mode's labels change.
