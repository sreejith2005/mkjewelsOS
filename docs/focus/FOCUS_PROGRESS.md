# Focus and the company interface: progress checklist

Merged to `main` on 2026-12-18 (branch `feature/company-interface-focus-main`). The company setting
stays **Classic** until the owner activates Focus. This file is the checkpoint across sessions:
update the coverage table and the checklist with each batch, and never mark a screen finished
before it has been reviewed at phone and desktop widths in all four combinations.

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
- [ ] Rendered review with synthetic data at 320–1440 px, four combinations, Android WebView, iPhone Safari.
- [ ] Focus compositions for the remaining "Tokens only" rows (largest first: Tasks, FMS work, Forms, CRM walk-in).
- [ ] Lab performance journeys (cold, warm, deep link, first task, search, save, report, idle) x5, before/after.
- [ ] Uncoached staff test (5 people) before activation; owner decides.

## Coverage

Roles: S = staff, M = manager, A = admin/director, SA = Super Admin, CRM = CRM department, all = every permitted role.
Every route uses one router, session and data path in both presentations; URLs are unchanged.

| Route / surface | Roles | Entry points | Primary action | Focus treatment | States covered | Tests | Status |
|---|---|---|---|---|---|---|---|
| Sign in (`/` signed out) | anyone | app start | Sign in | Classic always (tenant unknown) | error, busy | InterfaceContext test (signed out) | Neutral |
| `/reset-password` | anyone with link | email | Update password | Classic always (`enabled=false`) | invalid link | - | Neutral |
| Incomplete / unavailable account | signed in | auth | Retry / Sign out | Classic | - | - | Neutral |
| Shell: top bar | all | every page | Open navigation | Focus top bar: hamburger, page name, essential actions | Developer Mode row, preview/pending/recovery notices | FocusChrome test | Done, Not reviewed |
| Shell: drawer | all | hamburger, More | Choose section | Same drawer (closed by default, focus trap, Escape/Back), intent preload | - | NavigationDrawer tests | Done (shared) |
| Shell: phone bar | all | phones | Today/Tasks/Alerts/More | Permission-derived destinations | keyboard open hides it | FocusChrome test | Done, Not reviewed |
| Section switcher (Ctrl K) | all | top bar | Find a section | Tokens | - | existing | Tokens only |
| Home `/` (and `/dashboard` when Home is open) | all | menu, logo, Today tab | Open next work | Focus Today view | loading skeleton, error, empty, capped, overdue | todayRows test | Done, Not reviewed |
| Home: Quick delegation, follow-ups, team, reports | granted / leaders | Home | Delegate / open person | Same sections in saved order; Reports and week as disclosures | hidden sections | existing Home tests | Done (shared) |
| Dashboard `/dashboard` (no Home access) | dashboard only | menu | Read figures | Tokens | - | existing | Tokens only |
| Tasks `/tasks`, `/tasks/checklist`, `/tasks/delegation`, in-loop | all | menu, phone bar, Home, notifications | Open / complete task | Tokens | - | existing | Tokens only |
| FMS work `/tasks/fms?…` | assignees | Home, Tasks, notifications, links | Submit stage form | Tokens | - | existing | Tokens only |
| Task import `/tasks/import`, Assigning left | managers | Tasks | Import / assign | Tokens | - | existing | Tokens only |
| Task Control `/task-templates` | M, A, SA | menu, Home team line | Review / templates | Tokens | - | existing | Tokens only |
| FMS builder `/fms` | builders | menu | Build workflow | Tokens | - | existing | Tokens only |
| Forms Library `/forms` | permitted | menu, tasks | Fill / build form | Tokens | - | existing | Tokens only |
| Notifications `/notifications` | all | bell, Alerts tab | Open linked work | Tokens | - | existing | Tokens only |
| CRM V1 / V2 (`/crm/...` walk-in, dashboard, purchase shifted, not bought, referrals, clients, gifts, 360) | CRM, sales, managers | menu groups | Find client, add walk-in | Tokens | masked numbers | existing | Tokens only |
| Marketing `/marketing/...` | permitted | menu group | Record activity | Tokens | - | existing | Tokens only |
| Store Intelligence `/sales-recording/...` | pilot | menu, banner | Record | Tokens; recording blocks interface switch | recording | InterfaceContext deferral | Tokens only |
| Users `/users`, section access | permitted | menu | Manage people | Tokens | - | existing | Tokens only |
| Availability `/availability` | all | menu | Apply leave | Tokens | - | existing | Tokens only |
| Reports `/reports` | permitted | menu | Run report | Tokens | - | existing | Tokens only |
| Dropdown Master `/dropdown-master` | permitted | menu | Edit lists | Tokens | - | existing | Tokens only |
| Settings `/settings` | all | account menu, drawer | Save preferences | Tokens + Company interface card (SA) | not installed, conflict, saving | CompanyInterfaceCard test | Done (card), Tokens only (rest) |
| Permission management `/settings/permissions` | permission managers | Settings | Save access | Tokens | - | existing | Tokens only |
| Ask Kiara `/ask-kiara`, floating chat | permitted | corner button | Ask | Tokens; app help covers both | - | appHelp tests | Tokens only |
| Voice task button, quick task composer | voice assign | corner, top bar | Assign task | Tokens | dialog blocks switch | - | Tokens only |
| Daily checklist gate | assigned | sign-in | Complete checklist | Tokens; dialog blocks switch | - | existing | Tokens only |
| Section maintenance / denied / error boundary | all | any route | Retry | Tokens | load and render failure | existing | Tokens only |
| Toasts, dialogs, menus, portals | all | - | - | Inherit `<html data-interface>` | repeated switches | InterfaceContext test | Done (mechanism), Not reviewed |

## Measurements (local, synthetic, production build; lab only, no field data)

| Measure | Before | After | Note |
|---|---|---|---|
| Startup JS+CSS gzip | 247,005 B | 251,860 B | +4,855 B (2.0%): InterfaceProvider, Focus chrome, Focus CSS. Publish code split out of startup. Budget 307,200 B. |
| Total JS gzip | 1,306,502 B | 1,319,133 B | +12.6 KB, mostly the lazy Focus Today chunk and the settings card. Budget 1,433,600 B. |
| Idle prefetch after sign-in (Super Admin, all sections) | 592,126 B in 131 files | 207,298 B in 85 files | Only Home/Today, Tasks, Notifications at idle; others on menu intent; still skipped on Save-Data/2G. |
| Focus-only code for Classic users | - | 0 B | `focus-home` chunk loads only when Focus is shown. |

Bundle figures use a local substitute for the `xlsx` package (the sheetjs CDN is unreachable from this
workspace), so the xlsx chunk differs from CI; the comparisons above use the same substitute on both sides.
Field LCP/INP/CLS and authenticated "work ready" timings are **unverified** (no browser, device or field data here).
