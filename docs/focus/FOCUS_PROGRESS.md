# Focus and the company interface: progress checklist

Merged to `main` on 2026-12-18 (branch `feature/company-interface-focus-main`). The company setting
stays **Classic** until the owner activates Focus. This file is the checkpoint across sessions:
update the coverage table and the checklist with each batch, and never mark a screen finished
before it has been reviewed at phone and desktop widths in all four combinations.

**Correction (audit 2026-12-22):** only Home and the shell have a Focus composition of their own.
Tasks, Notifications, Task Control and Reports are marked "Done" below, but use Classic's page
structure rearranged by CSS. Focus is to become Customize (`AGENTS.md` rule 7).

## Status keys

- **Done**: Focus composition implemented and covered by tests; rendered review still needed where marked.
- **Tokens only**: the screen is drawn with Focus tokens and component rules (colours, type, fields, buttons,
  cards, motion) but keeps Classic's layout. Needs a phone review and, where the brief asks, its own composition.
- **Neutral**: deliberately Classic in every case (before sign-in or tenant unknown).
- **Not reviewed**: no rendered check yet in this environment (no browser, no local Supabase here).

## Checklist

- [x] Read AGENTS.md, DESIGN_SYSTEM, REGRESSION_CHECKLIST, mobile README; branch from `c25adcd`.
- [x] Baseline: web tests 248 files / 1389 tests pass; build; budgets (startup 247,005 B, total JS 1,306,502 B gzip).
- [x] Company setting: migration `0584_company_interface.sql` + pgTAP test, RPC types by hand, data API, core resolver + tests.
- [x] Numbered 0584 after checking `origin/main` and all remote branches (highest 0583).
- [ ] Run `supabase test db` locally (never run yet: no Docker where it was written); confirm the production ledger; apply per the playbook; regenerate types.
- [x] InterfaceProvider: bootstrap with the session, realtime `settings`, backoff, late-response guard, preview rules,
      safe-switch deferral, Focus preload before switch, per-device recovery, `<html data-interface>`, browser bar colour.
- [x] Focus tokens (both themes) in `ui-tokens` and `index.css`, parity + contrast test.
- [x] Focus shell (top bar, phone bar), shared notices (preview, pending, recovery).
- [x] Settings > Company interface (Super Admin): preview, exit, apply with confirmation, switch back.
- [x] Focus Today (Home) with shared view model, accurate counts, no completion shortcuts.
- [x] Classic Home: attention grid no longer stretches to the calendar's height (`items-start`).
- [x] Idle prefetch limited to Today/Home, Tasks and Notifications; other sections load on menu intent.
- [x] AGENTS.md rule 7 exception, DESIGN_SYSTEM "Company interface", REGRESSION_CHECKLIST, Kiara app help.
- [x] Rendered review with synthetic data (Chrome, 390 px and 1440/1918 px, light and dark) for the batch 1 journey.
- [ ] Android WebView and iPhone Safari review on real devices.
- [ ] Focus compositions for the remaining "Tokens only" rows (largest first: Tasks, FMS work, Forms, CRM walk-in).
- [ ] Lab performance journeys (cold, warm, deep link, first task, search, save, report, idle) x5, before/after.
- [ ] Uncoached staff test (5 people) before activation; owner decides.

## Redesign batch 1 (2026-12-18, branch `feat/focus-redesign`)

The owner saw the first Focus as "Classic with different colours". Batch 1 rebuilds the
composition from the reference recording: rose workspace and palette (both themes), docked
sidebar, floating phone bar, Today (frame 00), Tasks rail (frame 60), Notifications inbox
(frames 10/80), rose dialogs and sheets (frames 20/50), pill tabs/buttons, raised fields and
frosted panels on every route that uses the shared surfaces (`shadow-card`, `glass-card`,
`ds-card`, `Button`, `Modal`, `Sheet`, `field`/`task-field`, `role="tab"`, `role="group"` switches).

Rendered with synthetic data (local Postgres with every migration to 0584, a local API stand-in,
Vite dev, Chrome) at 390x844 and 1440/1918 px, light and dark. Journey proven: Riya opens her
task, fills the required form, submits; the task is completed by the server and Today's ring moves
0% -> 50% (Classic shows the same figures). Classic before/after for the same data is pixel-identical.

Next batches: CRM V1/V2 (walk-in form, client 360), FMS builder and runs, Forms Library builder,
Reports/Dashboard charts (frame 30), Users/Permissions, Availability (calendar, frame 70),
Settings groups (frame 100), Marketing, Store Intelligence, Ask Kiara, notification reading pane.

## Batch 2 (2026-12-18, branch `feat/focus-themes-layouts`)

Six accent themes and per-device appearance (frost, reduced motion, open/dock sidebar), Task Control
and Reports restructured as list/report pages, applied-filter chips, Today's Me/Team hero with top
performers circling the ring and **Add member** (`/users?add=1` opens Add user for permitted people),
live pop-ups restyled at the bottom centre. Pop-ups use the existing realtime inbox; the local
harness has no realtime, so they were not shown live here.

## Atelier brief (2026-12-19) — continuation checkpoint

Brief: owner's "JewelOS Final Premium UI/UX + Mobile + Query Studio" (19 Dec). Branch `feat/atelier-mobile-first`.
Not deployed; nothing merged to main without owner approval.

Done on the branch (synthetic local renders, both presentations, phone 390 px):
- Phone tasks (Classic and Focus): compact rows in one divided list; a row opens the task page (shared Sheet,
  Back arrow, browser/Android back) with one primary action in a sticky footer; duplicate Complete buttons
  removed on phones; checklist queue/rollback and every gate unchanged. Tests: `TaskCard.phone.test.tsx`.
- Phones: floating actions fold behind one Actions button (`PhoneActionsDock`) when two or more exist.
- Settings: one page per section (`/settings/<section>`, `settingsSections.ts` registry, old #anchors map),
  grouped list beside the page on computers, list then page on phones; only the open section mounts and
  fetches (diagnostics, checklists, calendar, purge counts load only when opened). Tests:
  `settingsSections.test.tsx`; `getPageForPath` maps `/settings/<section>`.

Batch 2 (19 Dec, owner feedback): Appearance moved inside Settings > "Company interface & appearance";
any accent colour (picker or code, saved colours, automatic contrast repair, `theme/customAccent.ts`,
`[data-focus-accent="custom"]` in index.css, tests in `focusAppearance.test.ts`); task Edit dialog links to
the repeating task's editor (`/task-templates?tab=templates&edit=<id>`); Tasks on a computer is one list;
filter bars use "Filters" + applied chips in both looks.

Next, in order (none started):
1. Phone Home: Your work as one list with Checklist/My Tasks/FMS tabs (replace HomeWorkCards snap
   carousel), compact quick-delegation rows with employee detail, agenda rows.
2. Phone performance: EmployeeTable and LifecycleMatrix as searchable lists / stacked metric groups with
   filter sheet; check the negative Delay % / Not Done % sign convention (screenshot) before styling.
3. Tasks header on phones: one work-type control, search + filter icon, status chips; group rows by
   Overdue / Today / Upcoming / Completed.
4. Atelier tokens (ivory/forest/gold default) + Appearance Studio (presets, custom profiles, contrast check,
   import/export, server-synced preferences) replacing the six fixed accents.
5. Desktop: Reports (table first, filter toolbar + drawer), CRM dashboard (metrics strip, table above fold),
   Dropdown Master overview, Store Intelligence workspace, then FMS/Forms/CRM profile/Marketing/Users.
6. Query Studio under Insights > Reports (owner: "below Reports in the menu"): catalogue, QuerySpec, parser, permissions, migration + pgTAP, NL via Edge Function. Not started; nothing in the menu until it works.

## Coverage

Roles: S = staff, M = manager, A = admin/director, SA = Super Admin, CRM = CRM department, all = every permitted role.
Every route uses one router, session and data path in both presentations; URLs are unchanged.

| Route / surface | Roles | Entry points | Primary action | Focus treatment | States covered | Tests | Status |
|---|---|---|---|---|---|---|---|
| Sign in (`/` signed out) | anyone | app start | Sign in | Classic always (tenant unknown) | error, busy | InterfaceContext test (signed out) | Neutral |
| `/reset-password` | anyone with link | email | Update password | Classic always (`enabled=false`) | invalid link | - | Neutral |
| Incomplete / unavailable account | signed in | auth | Retry / Sign out | Classic | - | - | Neutral |
| Shell: top bar | all | every page | Open navigation | Frosted strip: page name and actions; hamburger hidden while the menu is docked | Developer Mode row, preview/pending/recovery notices | FocusChrome test | Done, rendered (phone, desktop, light, dark) |
| Shell: drawer / docked sidebar | all | hamburger, More; docked at 1024 px+ | Choose section | One NavigationDrawer: modal drawer on phones, docked rose glass sidebar on computers (`docked`), **Hide menu** remembered per device | - | NavigationDrawer tests | Done, rendered |
| Shell: phone bar | all | phones | Today/Tasks/Alerts/More | Floating frosted pill bar, page on screen as an ink pill | keyboard open hides it | FocusChrome test | Done, rendered |
| Section switcher (Ctrl K) | all | top bar | Find a section | Tokens | - | existing | Tokens only |
| Home `/` (and `/dashboard` when Home is open) | all | menu, logo, Today tab | Open next work | Rebuilt (frame 00): greeting, berry hero with real ring, week panel 65/35, 4 metrics, quick actions, inset work rows | loading, error, empty, capped, overdue, leader | todayRows test, Home tests | Done, rendered (phone, desktop, light, dark, two-task case) |
| Home: Quick delegation, follow-ups, team, reports | granted / leaders | Home | Delegate / open person | Same sections in saved order; Reports and week as disclosures | hidden sections | existing Home tests | Done (shared) |
| Dashboard `/dashboard` (no Home access) | dashboard only | menu | Read figures | Tokens | - | existing | Tokens only |
| Tasks `/tasks`, `/tasks/checklist`, `/tasks/delegation`, in-loop | all | menu, phone bar, Home, notifications | Open / complete task | Rail + collection on computers (frame 60), segmented tracks on phones, glass task cards, rose required-form sheet with ink submit | focused task, empty, form open, submitted | existing | Done (batch 1), rendered; form submit proven end to end locally |
| FMS work `/tasks/fms?…` | assignees | Home, Tasks, notifications, links | Submit stage form | Tokens | - | existing | Tokens only |
| Task import `/tasks/import`, Assigning left | managers | Tasks | Import / assign | Tokens | - | existing | Tokens only |
| Task Control `/task-templates` | M, A, SA | menu, Home team line | Review / templates | Quiet header, pill tabs, highlights strip for figures, filter toolbar with applied chips | filters open/closed | existing | Done (batch 2), rendered |
| FMS builder `/fms` | builders | menu | Build workflow | Tokens | - | existing | Tokens only |
| Forms Library `/forms` | permitted | menu, tasks | Fill / build form | Tokens | - | existing | Tokens only |
| Notifications `/notifications` | all | bell, Alerts tab | Open linked work | Inbox (frames 10/80): filter panel (left column on computers), inset rows, unread berry edge | empty, unread, read | existing | Done (batch 1), rendered; reading pane not built |
| CRM V1 / V2 (`/crm/...` walk-in, dashboard, purchase shifted, not bought, referrals, clients, gifts, 360) | CRM, sales, managers | menu groups | Find client, add walk-in | Tokens | masked numbers | existing | Tokens only |
| Marketing `/marketing/...` | permitted | menu group | Record activity | Tokens | - | existing | Tokens only |
| Store Intelligence `/sales-recording/...` | pilot | menu, banner | Record | Tokens; recording blocks interface switch | recording | InterfaceContext deferral | Tokens only |
| Users `/users`, section access | permitted | menu | Manage people | Tokens | - | existing | Tokens only |
| Availability `/availability` | all | menu | Apply leave | Tokens | - | existing | Tokens only |
| Reports `/reports` | permitted | menu | Run report | Catalogue rail beside the report pane (computer), filter panel | filters open | existing | Done (batch 2), rendered |
| Dropdown Master `/dropdown-master` | permitted | menu | Edit lists | Tokens | - | existing | Tokens only |
| Settings `/settings` | all | account menu, drawer | Save preferences | Appearance card (accent, frost, motion, sidebar) + Company interface card (SA) | not installed, conflict, saving | focusAppearance test, CompanyInterfaceCard test | Done (cards), Tokens only (rest) |
| Permission management `/settings/permissions` | permission managers | Settings | Save access | Tokens | - | existing | Tokens only |
| Ask Kiara `/ask-kiara`, floating chat | permitted | corner button | Ask | Tokens; app help covers both | - | appHelp tests | Tokens only |
| Voice task button, quick task composer | voice assign | corner, top bar | Assign task | Tokens | dialog blocks switch | - | Tokens only |
| Daily checklist gate | assigned | sign-in | Complete checklist | Tokens; dialog blocks switch | - | existing | Tokens only |
| Section maintenance / denied / error boundary | all | any route | Retry | Tokens | load and render failure | existing | Tokens only |
| Toasts, dialogs, menus, portals | all | - | - | Dialogs and sheets rose with 28 px corners (`data-ui="modal"` / `"sheet"`); tabs and segmented groups as ink pills | repeated switches | InterfaceContext test | Done (shared), rendered for the required form |

## Measurements (local, synthetic, production build; lab only, no field data)

| Measure | Before | After | Note |
|---|---|---|---|
| Startup JS+CSS gzip | 247,005 B | 251,860 B | +4,855 B (2.0%): InterfaceProvider, Focus chrome, Focus CSS. Publish code split out of startup. Budget 307,200 B. |
| Total JS gzip | 1,306,502 B | 1,319,133 B | +12.6 KB, mostly the lazy Focus Today chunk and the settings card. Budget 1,433,600 B. |
| Idle prefetch after sign-in (Super Admin, all sections) | 592,126 B in 131 files | 207,298 B in 85 files | Only Home/Today, Tasks, Notifications at idle; others on menu intent; still skipped on Save-Data/2G. |
| Startup after redesign batch 1 | 251,915 B (main) | 254,997 B | +3.1 KB gzip (Focus CSS). Total JS 1,319,250 -> 1,322,319 B. Budgets 307,200 / 1,433,600 B. |
| Focus-only code for Classic users | - | 0 B | `focus-home` chunk loads only when Focus is shown. |

Bundle figures use a local substitute for the `xlsx` package (the sheetjs CDN is unreachable from this
workspace), so the xlsx chunk differs from CI; the comparisons above use the same substitute on both sides.
Field LCP/INP/CLS and authenticated "work ready" timings are **unverified** (no browser, device or field data here).
