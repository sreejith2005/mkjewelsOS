# AGENTS.md - JewelOS repository instructions

Read this file completely before inspecting, changing, testing, deploying, or
publishing anything in this repository. It is the single instruction file for
people and AI agents; `CLAUDE.md` only points here.

## Repository

The only JewelOS implementation is this repository:
`C:\Users\MIS\Downloads\MKJewelOS` (GitHub `sreejith2005/mkjewelsOS`, default
branch `main`). Confirm the Git root with `git rev-parse --show-toplevel` before
any commit or publish.

The earlier prototypes (Base44, the mock-data `mkjewelsos` app, the Apps Script
reference) and the original standalone CRM were removed from this repository
on 2026-10-31. They are not a specification, dependency, fixture, or target. Do
not restore them or base work on them.

The sources of truth are the current code, migrations, tests, and these
maintained documents:

| Document | Use it for |
|---|---|
| `PRODUCTION_SWITCH_PLAYBOOK.md` | Every hosted action: migration, function deploy, secret, web deploy |
| `docs/HOSTING.md` | The web app on Cloudflare Pages at app.mkjewels.net: settings, and what is left of the move from Vercel |
| `docs/MOBILE_RELEASE_GUIDE.md` | Android releases (`scripts/release-mobile.ps1` only) |
| `docs/GOOGLE_PLAY.md` | The Google Play bundle (`scripts/build-play.ps1`), what it leaves out and its signing key |
| `docs/REGRESSION_CHECKLIST.md` | Manual regression pass |
| `docs/ASK_KIARA_APP_HELP_REVIEW.md`, `docs/ASK_KIARA_PRODUCTION_TESTING.md` | Kiara's app-help content and owner test guide |
| `docs/architecture/` | Hosted data inventory and franchise scope |
| `docs/FMS_AI_ASSISTANT.md`, `docs/FMS_FOLLOW_UP_GROUPS.md`, `docs/FMS_SHEET_WORKFLOWS.md`, `docs/FMS_DATA_MIGRATION.md`, `docs/LEAVE_APPLICATIONS.md` | Feature notes still in use |
| `docs/FMS_TEST_STUDIO.md` | Workflow Test Studio: how a test runs the live engine in an isolated schema, what a migration that changes FMS functions, tables or triggers must do, access, limits, rollback |
| `docs/RECORDING_PILOT.md`, `docs/STORE_INTELLIGENCE_ACTIVATION_RUNBOOK.md` | Store Intelligence: recording rules; the owner's steps from release to daily use (AWS server in `services/recorder/deploy`, secrets, first recording, changing models, costs) |
| `docs/REPORTS.md` | Reports catalogue, data sources and every KPI formula |
| `docs/TASK_COUNTS.md` | Task counts: the one counting rule, what Today and All time mean, why two screens can differ, the read-only check script, FMS deletion from Task Control |
| `docs/ATTENDANCE.md` | Attendance: check-in places, day rules, corrections, automatic absence and buddies, salary |
| `docs/design/premium/README.md` | The approved premium design: pictures, exact HTML, tokens, navigation and what each screen maps to. Wins over older visual rules |
| `docs/DESIGN_SYSTEM.md` | MK Jewels colours (HEX, both themes), type, surfaces and the application shell |
| `docs/GOOGLE_CALENDAR.md` | Google Calendar connection, task sync, security and one-time setup |
| `docs/DEVELOPER_MODE.md` | Developer Mode: section and part switches, server checks, adding a new part |
| `docs/TRAINING_VIDEOS.md` | Training Videos and the first-run journey: which lesson each person gets, the recordings, what to record again when a screen changes |
| `docs/PERMISSION_MANAGEMENT.md` | How access is decided, Who has access, "Everyone, except" / "Only" and their save contract |
| `docs/architecture/client-profile.md` | The client's page: one page at two addresses, one read, where every field goes and the two tests that keep it complete |
| `docs/architecture/client-editing.md` | Correcting a client in place: removed and final values, which view to read, every reader and writer, undo |
| `docs/architecture/client-list.md` | The Clients tab: the one rule for who is shown, choosing columns, exports and their limits, where each Table view feature went |
| `docs/architecture/client-sources.md` | Where clients come from: the standard sources, how the first one is decided, the sheets that hold a client, the job and the filter |
| `docs/architecture/client-delete.md` | Deleting clients from the list or their page: hidden and restorable, why the sheets do not bring them back, limits, access |
| `docs/architecture/client-saved-filters.md` | Saved filters of the Clients tab: what is stored, how new clients join, keeping clients out of All clients, limits, undo |
| `docs/architecture/marketing.md` | Marketing: pages, how campaigns and agency work are recorded, access, how figures are counted, release and undo steps, limits |
| `docs/NOTIFICATIONS.md` | Notification pipeline, task reminder rules, activation runbook, emergency stop, push phases |
| `docs/CALLING.md` | JewelOS Calling: the Calls section (/calls, CRM V1), SIM and WhatsApp calls from the Android app, call log and recordings, after-call sheet, allocations and calling lists, Team report and whose phone sends calls, added calls, phone setup, deploy and owner checklist |
| `docs/superpowers/specs/` | The designs that code comments cite (CRM embed, CRM two projects, task scores, Ask Kiara, CRM as a native section, customer master) |
| `apps/mobile/README.md` | Android shell rules and toolchain |

Finished plans, release notes, and verification reports are not kept in the
tree; they remain in Git history. Do not treat a stale document, a commit
message, or a frontend control as evidence that a feature is live. Check the
current files and report the exact validation level reached.

## Architecture

JewelOS is a pnpm monorepo for MK Jewels' retail operations:

```text
apps/web              React 18 + Vite web app (Cloudflare Pages, https://app.mkjewels.net)
apps/mobile           Android shell: the deployed web app in one WebView
packages/core         Pure TypeScript business rules, types, validation, RBAC
packages/data         Shared data-access layer used by the web app
packages/api-client   Typed Supabase browser client
packages/ui-tokens    Shared design tokens
supabase/             JewelOS project: migrations, pgTAP tests, Edge Functions, local seed
scripts/              Controlled operational helpers (release, CRM/FMS reconcile, audits)
```

### One Supabase project (owner decision 2026-11-12)

The 2026-10-01 two-project decision is reversed. The target is a single
Supabase project, the JewelOS project (production ref starts `yima`), holding
users, tasks, FMS, forms and the customer master database.

- **Customer work goes in the JewelOS project**, in the `customer` schema under
  `supabase/migrations/`, linked directly to JewelOS users, branches and
  permissions (`has_permission`).
- **The old CRM is removed (owner decision 2026-11-20).** `/crm` opens the
  Customers page (`/crm/master`), which reads only the `customer` schema. The
  old CRM screens went in #137; migration 0443 dropped the `crm`, `crm_private`
  and `crm_sync` schemas, the legacy public CRM tables, the Forms -> CRM
  integration and their functions, and the CRM sync Edge Functions and
  `supabase-crm/` were deleted. The separate CRM Supabase project is deleted by
  the owner after a final backup. Do not restore any of it; the Store
  Intelligence tables `recording_customer_links` / `recording_crm_outcomes`
  are kept only as history.
- **Customer identity (owner decision 2026-11-12):** one phone number is one
  client within a franchise (2026-11-19, migration 0433: Mumbai and Ahmedabad
  customers are kept apart; see `docs/architecture/franchise-scope.md`). The newest name is the main name; every other name and number seen is
  kept (other names, other phones). The same name with a different phone is a
  different client. This replaces the 2026-10-06 phone + name rule.
  `MKC-`/`MKF-`/`MKREF-` identifiers and search are kept.
  **Entries made in the app differ (CRM V2: owner brief 2026-12-15, migration
  0562; CRM V1 too: 2026-12-16, migration 0568;
  `docs/architecture/crm-v2-identity.md`):** for walk-ins, forms / tasks / FMS
  and referrals in either CRM a registered mobile is not a person; the billing mobile ties a family, people are matched by name
  within it (`customer.v2_person`), a number used by someone who does not own
  it is kept in `customer.person_phones`, and unclear cases open checks,
  never merges.
- **CRM V2 has its own customer store (owner decision 2026-12-11, migration
  0535).** Customers captured in CRM V2 and in
  forms go to CRM V2's own store, apart from the main client database (~128k sheet
  records):
  the CRM section (walk-in form, referrals, gift entries, future CRM forms) and
  every Forms Library / task / FMS form with a customer phone question. One set
  of `customer` tables, two stores: each customer-owned table is
  `customer.<table>_all` with `book` ('main' | 'v2'), and `customer.<table>`
  is a view of the current store (`customer.current_book()`, setting
  `customer.book`, default 'main'). Existing code therefore sees only the main
  database. Each public `crm_*` entry function is a generated wrapper that
  switches to V2 at run time (`set_config`) and calls the real body,
  `public.<name>__v2`: change a CRM function by replacing its `__v2` body, and
  never attach `customer.*` settings to functions (`ALTER FUNCTION ... SET`):
  hosted Supabase refuses it (the 0535 apply failed on 2026-12-11 for this).
  CRM V2 screens show only V2 (MKV- codes). New migrations alter `customer.<table>_all` (a view
  cannot be altered or carry row triggers) and recreate the view when adding a
  column. Links from CRM screens go through `crmCustomerPath` /
  `crmInteractionPath` in `@jewelos/core`.
- **Customer numbers are masked on the server (migration 0557,
  `docs/security/crm-data-protection.md`).** Every staff-callable `crm_*` /
  `customer_*` function that returns JSON returns through `customer.mask_out`:
  without `customers.view_full_phone` a number is `••••••1234` (since 0561
  CRM staff and salespeople have it by default; the 30-second reveal was
  removed, access is on or off per person in Permission Management). The body of a
  non-CRM-V2 function is `public.<name>__unmasked`: change it there (or the
  `__v2` body for CRM V2 entries); replacing the public name drops the masking
  and 0557's pgTAP test fails. A new customer function needs the same wrapper.
  Masked numbers sent back by the app are resolved on the server
  (`customer.unmask_for_client`); never put one into a form or a new record.
  Since 0558 the same wrappers count searches and page opens
  (`customer.count_access`, limits in `customer.security_limits`) and keep
  refusals in `customer.security_events`: for the web app a refusal is a
  normal answer marked `jewelos_refused`, turned back into the error by
  `databaseFetch`, so the log survives the failed request.
- **CRM V1 and CRM V2 are two separate CRMs (owner decision 2026-12-16,
  migration 0566, `docs/architecture/crm-v2-isolation.md`).** CRM V2 reads only
  its own clients, CRM V1 only the main client database; records are never
  linked, moved or merged. One way only (migration 0567): a walk-in completed in
  CRM V2 and every form / task / FMS submission with a customer's number is also
  recorded in CRM V1, on CRM V1's own client (`customer.copy_walkin_to_v1`,
  `customer.copy_form_to_v1`, logged in `customer.v1_copy_log`; a failed copy never
  fails CRM V2). Nothing goes from CRM V1 to CRM V2. Each CRM has its own walk-in
  form link and Not Bought start date (`store` on `crm_form_bindings`,
  `crm_settings`). CRM V1 has every CRM V2 feature: the body of
  a CRM function is shared, `crm_<name>` / `crm_v2_<name>` runs it in `v2` and
  `crm_v1_<name>` in `main`. A body uses the `customer.<table>` views or
  `customer.current_book()`, never a fixed store, and a new CRM function or screen
  needs both. In the web app `packages/data/src/customers/crmStore.ts` alone
  chooses the function and `CRM_STORE_PATHS` the address.
- Customer screens live in `apps/web/src/features/customers` and use the
  JewelOS design tokens like every other section.
- **One hosted project (owner decision 2026-11-27):** use only `jewelos-prod`
  (`yimafxhuwgfhvzczqqdd`). There is no hosted staging requirement. Validate
  changes locally with synthetic data, confirm the production ref and migration
  ledger, and review the exact linked dry-run before an owner-authorized release.
  Never seed or reset production.

The Vite client may contain only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
(the `VITE_CRM_*` settings went with the old CRM screens on 2026-11-20). An anon key is safe
to ship only because the database enforces RLS. Service-role keys, cron
secrets, provider credentials, Auth admin credentials, production exports, and
customer data never go into client config, source, Git, terminal output, or
chat.

### Android app (owner decision 2026-10-15)

The Android app is a native shell that shows the deployed web app full screen
in one WebView (`apps/mobile/src/features/webShell/`). Product work happens only
in `apps/web` and the shared packages; web changes reach the app through the web
deploy and need no APK. Native code is limited to what a web page cannot do on a
phone: navigation allowlist, downloads, theme strips, back button, offline
screen, gallery picker, location for Attendance check-in, and the update prompt. The old native screens live only
under the Git tag `mobile-native-archive` and are not a reference.

## Non-negotiable implementation rules

1. **Real persistence only.** Reads and writes use `@jewelos/api-client` /
   `packages/data` and the Supabase schema. Never add in-memory stores, demo
   fallback data, hardcoded records, or a React context as a fake backend. Local
   sample data belongs only in the local seed workflow.
2. **Database authorization is the boundary.** New tenant-scoped tables need
   RLS, minimal grants, tenant/branch/department rules where applicable, and
   tested reader/writer cases. Hidden menus and client role checks are
   usability aids, never security.
3. **Protected writes use audited server-side contracts.** Prefer a narrowly
   granted, validated RPC that authorizes the actor and writes its `audit_logs`
   row in the same transaction (users, roster, availability, task/FMS/form/CRM
   mutations, dropdowns, exports, permissions, settings, operational controls).
4. **Migrations are forward-only.** Never edit, rename, delete, or reuse an
   applied migration. Add the next number, keep compatible data paths, and
   regenerate database types when the schema changes. Before numbering, read
   the production `schema_migrations` ledger and `origin/main`: parallel
   branches take numbers too.
   Never raise SQLSTATE `40001` yourself: PostgREST 14 retries it without
   limit (production at 95% CPU on 2026-12-23, migration 0605). Refuse a stale
   save with `PT409` (HTTP 409) and check it with `isStaleSaveError`.
5. **Shared business logic stays shared.** Recurrence, SLA, task, FMS, forms,
   notification, CRM, analytics, reports, settings, and role-menu rules live in
   `packages/core`; do not duplicate them across clients.
6. **Strict TypeScript.** No `.jsx`, implicit `any`, or unchecked type escape.
   A necessary cast stays narrow and says why it is safe.
7. **Use design tokens.** Consume `@jewelos/ui-tokens` and the existing semantic
   utilities/components. No arbitrary colours, blue accents, or second design
   system. Pages do not explain themselves to users: see "Words on a page" in
   `docs/DESIGN_SYSTEM.md`.
   **Classic and Customize (owner decision 2026-12-22, replaces the 2026-12-18
   brief):** **Classic** is the main interface. Its colours stay as they are in
   `apps/web/src/index.css`; its layout does not. Navigation, page composition,
   reports, cards, charts, tables, forms and phone screens may be restructured
   or replaced, and a shared component that does not fit may be extended or
   replaced with the reason stated in the PR. The design levels are in
   `docs/DESIGN_SYSTEM.md` ("How free a design is"). **Customize** replaces
   Focus: the configurable interface, where colours and page layouts can be
   changed. Code and stored values keep the name `focus` until a planned rename.
   - **The approved premium design (owner, 2026-12-22) is
     `docs/design/premium/README.md`** with its pictures and HTML. Build it as
     drawn, section by section, without asking again for each page. Where it
     differs from a visual rule here, in `docs/DESIGN_SYSTEM.md` or in a test
     that only fixes an old layout, the design wins: correct the rule or test in
     the same change and go on. It also covers its new colours, typeface, icon
     set and navigation. Stop for the owner only for a hosted action, or if a
     screen cannot be built without weakening something under "Not relaxed".
   - Move a page's data, permission and action logic into a shared hook first,
     unchanged. For a page of the approved design the way back is reverting its
     commit; for any other redesign keep the previous layout until the owner
     accepts the new one.
   - Update a test that only fixes an old layout; keep what it protects
     (behaviour, access, accessibility). Never delete that coverage.
   - A saved Customize layout is validated data: named blocks, order, widths,
     options and colours from an allowed list. It is never HTML, CSS or script,
     and a block still loads only what the person may see.
   - Any chosen colour keeps text readable (WCAG 2.2 AA), checked in code.
   - Not relaxed for either: no hard-coded colours outside the token files, one
     router, session, permission resolver and data path per workflow (never a
     copied application or a hidden second tree), and the security, business,
     accessibility, test and bundle-budget rules here. The company interface is
     changed only by the actual Super Admin through
     `set_company_interface_with_audit`; never add an employee override of it.
8. **Storage is private by default.** Validate MIME type, size, path scope,
   authorization, signed URL use, lifecycle/cleanup, and audit linkage.
9. **Do not weaken security to unblock UI.** Optional maintenance metadata may
   fail open for authorized users; RLS/RPC checks are never optional.

## Product surface

Authenticated, role-aware web routes: Home, Dashboard, Tasks (with Task Control
and the FMS stage board), FMS (builder, runs, End Nodes, AI assistant), Forms
Library, Notifications, CRM (the Customers page), Calls, Marketing, Attendance (with Availability's
Working status board and Leave inside it since 0609; `/availability` redirects there), Users, Reports, Dropdown Master, Settings, Training Videos, and Ask Kiara. Recurring /
To-Do was retired as a page in migration 0340; recurring work now lives in Tasks
and Task Control. Meeting AI is a menu identifier only.

### Keeping Ask Kiara current

Kiara (`/ask-kiara`; Edge Functions `ask-kiara`, `kiara-knowledge-ingest`,
`kiara-insights`) answers only from its tools and from
`packages/core/src/assistant/appHelp.ts`, so it goes stale silently. Any change
that adds or renames a section, route, screen, button label, or major feature
must, in the same change:

1. Update that section's entry in `appHelp.ts` (exact on-screen labels) and
   `docs/ASK_KIARA_APP_HELP_REVIEW.md`. A new page needs a new entry;
   `appHelp.test.ts` fails without one.
2. Decide whether Kiara needs a read tool for the new data and say so in the PR.
   A Kiara tool reads only through an existing section RPC or view called as the
   asker (never service role, never a wider raw table read), is offered only
   with that section's permission and switch (`packages/core/src/assistant/tools.ts`),
   and gets allowed and denied cases in `docs/superpowers/evals/ask-kiara/cases.json`.
3. Never let a Kiara tool write. Kiara only answers questions.

### Keeping Developer Mode current

Every new section, tab, page or Settings page gets a Developer Mode switch in the same change
(`docs/DEVELOPER_MODE.md`): an entry in `packages/core/src/settings/featureRegistry.ts`, the same row in the next
migration's `feature_registry()`, `assert_feature_enabled` in functions only that part reads, and the screen asking
`useFeature` from `@/lib/features`. A section merged into another goes into `SECTION_PARENT` and the next
migration's `module_enabled()`, so the menu and Developer Mode show it only inside its new section. The switches never grant permissions; Account, Password, My preferences,
Permission management and Developer Mode stay switchable by nobody.

### Keeping Permission management current

Every new section, subsection, or substantial feature change must include a
permissions review in the same change. Review who can find the feature, open
it, see its data, and perform each action. Decide the defaults for affected
roles, including Staff and Super Admin, and apply the existing organization
scope and authorization map below.

1. Reuse an existing permission when it already governs the same capability.
   When access needs an independent switch, add a section or action permission
   to `packages/core/src/permissions/catalog.ts` and a forward migration for
   the database catalog. Keep the keys, kinds, section links, and role defaults
   in parity with `catalog.migration.test.ts`. Enforce the permission on the
   server and use the same permission in every UI entry point.
2. Make the permission easy to find under the relevant group in Settings >
   **Open permission management**, with a clear label and description. Verify
   that the applicable Roles, Departments, Designations, and Users controls
   can grant, deny, or restore inherited access, and that saving changes
   effective access. Duplicate controls for the same setting must use the same
   persisted value and audited write contract.
3. Preserve existing override precedence and protected capabilities. A
   deliberately protected or person-only permission must be visible with its
   restriction reflected in the controls and explained in the PR or handoff.
4. Verify allowed and denied cases for representative affected accounts,
   including direct route and API access where applicable. In the PR or
   handoff, list the permissions added or reused, which roles get access by
   default, where access can be edited, and what was tested. If the review
   found no access change, record which existing permission covers the work.

### Staged web updates (owner 2026-12-26)

A web deploy reaches Super Admins first and everyone else after **Publish update** > **Publish for everyone**
(`apps/web/build/release.mjs`, `apps/web/src/lib/release.ts`, playbook section 5). So a migration or Edge Function must work
with the published web version as well as the new one: add, do not replace, until the new version is published.

## Working safely

1. Inspect `git status --short --branch` first. Other sessions may be editing
   or committing in this checkout: preserve unrelated work, stage only named
   paths, and prefer a separate worktree (outside this folder) per branch.
2. For a non-trivial change, read the relevant source, migration, and pgTAP
   test, then write a short plan before implementing.
3. Search call sites before changing an interface. Do not guess a database/RPC
   contract from UI code.
4. Use `pnpm.cmd` and `supabase.cmd` on this Windows host (`.ps1` shims may be
   blocked). Run commands from the repository root.
5. Make the smallest scoped change. Do not build adjacent modules because their
   tables or menus exist. An approved interface redesign (rule 7) is scoped by
   route: restructure that route's presentation as far as the design needs.
6. For migrations and Edge Functions, test unauthenticated, inactive,
   cross-tenant, cross-branch, ordinary-user, privileged-user, and service-role
   paths where they apply.
7. `supabase.cmd db reset` and the seed scripts are local-only. Every `--linked`
   command hits a real hosted project: confirm the project ref and follow the
   production playbook. Hosted actions are run by, or in front of, the owner.
8. The owner tests on production. Finish a change with merge, production
   deploy steps, and a short owner checklist for the live site.

## Local development

Prerequisites: Node.js 20.19+, pnpm 11, Docker Desktop (Linux containers),
Supabase CLI. Keys stay in the current PowerShell session only:

```powershell
pnpm.cmd install --frozen-lockfile
supabase.cmd start
supabase.cmd db reset            # local database only; never add --linked
$s = supabase.cmd status -o json | ConvertFrom-Json
$env:SUPABASE_URL = $s.API_URL
$env:SEED_SUPABASE_SERVICE_ROLE_KEY = $s.SERVICE_ROLE_KEY
$env:VITE_SUPABASE_URL = $s.API_URL
$env:VITE_SUPABASE_ANON_KEY = $s.ANON_KEY
pnpm.cmd seed:local              # refuses non-local URLs
pnpm.cmd --filter web dev        # http://localhost:5173
```

Local-only synthetic logins: `admin@mkjewels.local` / `admin123`,
`crm@mkjewels.local` / `crm123`, `sales@mkjewels.local` / `sales123`. Seed
source data is described in `supabase/seed-notes.md`.

## Validation and reporting

Run the smallest focused checks first, then the broader gate. With Docker:

```powershell
supabase.cmd test db
supabase.cmd db lint --local --level warning
pnpm.cmd --filter @jewelos/core test
pnpm.cmd --filter web test
pnpm.cmd exec turbo run typecheck --force --concurrency=1
pnpm.cmd exec turbo run build --force --concurrency=1
git diff --check
```

CI (`.github/workflows/ci.yml`) runs the core, data and web tests, typecheck,
build, bundle budgets and `git diff --check`. If Docker, a browser, a device, or hosted credentials are
unavailable, say exactly what was and was not proven: static/type/build checks
do not prove Postgres, RLS, RPC, Storage, edge-runtime, or rendered behaviour.

At handoff report: files changed and why; schema/RPC/RLS/Storage/audit and
generated-type impact; deliberate behaviour changes and data concerns; exact
validation commands and results (local and hosted kept separate); TODOs,
blockers, and the next approval gate. Never claim production readiness from a
green typecheck/build alone.

## Git and release discipline

Read `PRODUCTION_SWITCH_PLAYBOOK.md` before a deploy, migration apply, secret
change, or GitHub publish. Stage only named approved paths, inspect the staged
diff, run `git diff --cached --check`, and scan for credentials. Never commit
`.env`, `.supabase`, `supabase/.temp`, secrets, exports, or customer data. A Git
push is not a Supabase migration/function deploy, a web deploy, or production
verification.

Android releases follow `docs/MOBILE_RELEASE_GUIDE.md` and are cut only with
`scripts/release-mobile.ps1`, which publishes the signed APK and the
`latest.json` manifest installed apps poll. Never hand-roll a release, reuse a
`versionCode`, or publish a non-mobile GitHub release as "latest".

**Standing release instruction (2026-09-23):** after an authorized change to
`apps/mobile/**`, run the checks, commit the reviewed paths, publish the next
signed update with `scripts/release-mobile.ps1`, push its release commit to
`origin/main`, and verify the public `latest.json` and APK asset, without asking
again for routine approval. Stop and report if a gate fails. Web, shared-package,
and documentation changes need no APK. Every release is mandatory for every phone
(owner 2026-12-25). Permanent download link:
`https://github.com/sreejith2005/mkjewelsOS/releases/latest/download/JewelOS.apk`.

## Regression-safe development

Existing production behaviour is protected.

- Understand a feature's implementation and consumers before changing it, and
  make the smallest safe change. Do not rewrite or restructure working code
  unless the request requires it. An approved redesign under rule 7 requires it
  for presentation code; business logic, data access and permissions keep the
  smallest-change rule.
- Preserve existing behaviour unless the owner asks for a change. Fix root
  causes, not narrow workarounds.
- Reuse the existing source of truth; never add a second implementation of an
  existing system.
- After every change, run the relevant tests and check related workflows, not
  only the new feature.

Authorization:

- Enforce it at the database/API boundary, never only by hiding routes.
- Keep permission resolution central; no scattered hard-coded role checks.
- Role permissions, user overrides, dashboard authority, and feature
  availability stay conceptually separate.
- Test every permission change for both allowed and denied access, including
  direct URL/API access. Client-supplied role values never decide access.

### Loading performance

- Load only the active section/tab's data; fetch editor/reference details when
  they are opened. Keep unrelated optional metadata off the main loading path.
- Start independent reads together. Keep dependent reads in order and retain
  server authorization, exact work identity, and fresh mutation results.
- Debounce search requests, discard obsolete responses after filter/identity
  changes, and use the shared realtime refresh hook instead of adding duplicate
  focus listeners. Do not persist sensitive page data as a speed shortcut.
- Add deferred-response regression tests for loading dependencies you change.
  Check desktop and phone navigation, slow/failing optional requests, and saves.
- After the production build run `pnpm.cmd check:web-performance`. CI enforces
  gzip budgets: startup JS/CSS 300 KiB, each JS chunk 280 KiB, total JS 1540 KiB (raised by the owner from 1420 to 1520 on 2026-12-22 for the premium design, and to 1540 on 2027-01-02 for FMS Data migration).
  Do not raise budgets to make a regression pass; investigate the import graph.
  Bundle checks do not prove authenticated API/database or interaction timing.

### Protected cross-surface workflows

Home alerts, Notifications, Tasks, a direct URL, and the web app (also inside
the Android shell) are entry points onto one persisted work item. A change to a
task, FMS, or form identifier, route, completion path, or notification state
changes all of them. Inventory consumers across `apps/web`, `packages/core`,
`packages/data`, and `supabase/migrations`, and test more than one surface.

- **Identify assigned work by its assignment.** A starter assignment is
  `fms_starter_assignment_id`; a runtime step is `fms_instance_id` +
  `fms_instance_stage_id`. One form template backs many assignments, so never
  infer work from a form id.
- **One link contract.** `fmsAssignedWorkPath` / `parseFmsAssignedWorkPath` in
  `@jewelos/core` are the only FMS work-link definition.
- **Submit and complete in one server transaction.** Submitting the required
  form and progressing its stage must not be two client calls.
- **Notification state follows durable work state.** A trigger on the
  assignment completing closes the notification. Never mark it read from the
  client as a proxy, and keep history (`is_read`, `read_at`) instead of deleting.
- **A task feed must not hide open work.** Date filters apply to dated work
  only; open FMS work stays visible even when future-dated or undated. The
  filter is `taskFeedCurrentOrOverdueFilter`; both API layers call it.
- **Builder and canvas edits need phone-width checks**, since that is what the
  Android app shows. In full-screen phone sheets, avoid nested scroll areas.

### Authorization map (migration 0156)

- The resolver is `permission_effective_for()` in the database;
  `packages/core/src/permissions` mirrors it for previews, kept in parity by
  `catalog.migration.test.ts`. Use `has_permission('<key>')` in SQL and
  `hasPermission(access, "<key>")` in clients instead of role lists.
- What wins (migration 0572, owner decision 2026-12-16): the person's own setting,
  then the designation, the department, the role. A custom role (0631, `docs/PERMISSION_MANAGEMENT.md`)
  answers in the role's place; `user_role` stays the system role it works like. A department can set every
  section and action except the two given only person by person.
- The role `crm` is not chosen by anyone: Staff of a CRM department
  (`departments.is_crm`) get it by trigger and lose it on leaving, so code and
  stored rules that name the role `crm` mean the CRM department. All CRM
  departments of a tenant share one set of permissions. Show it as "Staff"
  (`roleTitle`) or "CRM department" (`roleGroupTitle`). `crm.view` and the other
  CRM permissions are about the CRM section, not the team.
- Dashboard authority comes from `current_profile()` / `current_role_level()`;
  resolve actors through `current_profile()`, never an inline
  `user_profiles where auth_user_id = auth.uid()` lookup.
- A new section RPC calls `assert_module_enabled('<page>')` (or
  `assert_module_access` when only that section uses it), and a new
  section-owned table needs a restrictive `module_accessible` SELECT policy.
