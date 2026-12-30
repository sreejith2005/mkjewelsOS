# MK Jewels OS design system

The reference for colours, type, surfaces and the application shell. The source of truth is
code: `apps/web/src/index.css` (CSS variables, both themes), `apps/web/tailwind.config.ts`
(Tailwind names, radius, shadows) and `packages/ui-tokens`. `apps/web/src/theme/tokens.test.ts`
keeps only the Focus colours equal to the CSS. The light `themes` values, and the Light column
below, differ from `index.css` today; what the web app shows is `index.css`, and Classic keeps those
colours (owner decision 2026-12-22). Update this page when those change.

## The approved premium design (owner, 2026-12-22)

`design/premium/README.md` is the look of Classic, built in every section on `feat/premium-ui`. Where this page differs
from it, that page wins. Classic and Focus share the pages; the frame, the page tabs and some layouts differ
(`useClassicFrame()`).

## How free a design is (owner decision 2026-12-22)

Classic is the main interface: same colours, open layout. Customize (Focus until its rename) is the
configurable one. For both:

1. **Protected.** Database access rules, permissions, tenant, franchise and branch scope, masking,
   audit, CRM V1 / V2 separation, KPI formulas, submission and completion, FMS progress, sign-in,
   WCAG 2.2 AA, bundle budgets, release approval. No design changes these.
2. **Consistent.** Token colours with text always paired to its surface, one type scale, one spacing
   scale, one behaviour each for focus, loading, empty, error and confirmation, 44 px touch targets
   for main phone actions, one primary action per view, nothing floating over content on a computer.
3. **Free per page.** Navigation, composition, grouping, density, table, list or chart, panes, cards
   or none, and where secondary actions sit. The component list and the shapes below are defaults,
   not requirements.
4. **Experiments.** Styles live with the view, with one owner, a test and a way back. Do not add new
   `html[data-interface="focus"]` rules that rearrange another page's markup; build a view.

A page is redesigned only when its structure changed and it was rendered at phone, tablet and
computer widths. A new colour, radius or shadow is not a redesign.

Layout and interaction take inspiration from CodeXr "Dashboard v63" (owner brief 2026-12-08):
a hamburger navigation drawer, a compact top bar, generous cards and restrained motion. Its burgundy
colours are **not** used: every colour below is MK Jewels' own.

## Colours

Use the Tailwind names (`bg-gold`, `text-task-text-muted`, …), never a raw value. Several names
are roles, not colours: in the light theme `obsidian` is the near-white page and `white` is the
dark text colour.

| Token | Light | Dark | Role |
|---|---|---|---|
| `gold` | `#C9A227` | `#D6B673` | Brand gold: primary actions, active navigation, highlights |
| `gold-secondary` | `#B88913` | `#E6CC98` | Gold text and icons on neutral surfaces |
| `on-gold` | `#17130F` | `#1E180E` | Text and icons on gold |
| `obsidian` | `#F5F7FA` | `#171615` | Page background |
| `charcoal` | `#FFFFFF` | `#252321` | Raised surfaces: sidebar, top bar, menus |
| `task-bg` | `#FFFFFF` | `#292725` | Cards and dialogs |
| `task-muted` | `#F8FAFC` | `#1E1D1C` | Insets, tracks, quiet fills |
| `task-border` | `#E2E8F0` | `#3E3B37` | Hairlines and card borders |
| `task-text` / `white` | `#202B3D` | `#ECE9E4` / `#F0EDE8` | Body text |
| `task-text-muted` / `soft-grey` | `#64748B` | `#A8A299` / `#A09A92` | Secondary text |
| `champagne` | `#202B3D` | `#DCD5C8` | Navigation text |
| `task-accent` | `#F59E0B` | `#D6B673` | Counts and task emphasis |
| `task-accent-soft` | `#FFFBEB` | `#463B26` | Soft accent fill |
| `success` | `#16A34A` | `#81C796` | Done, on time, positive change |
| `warning` / `task-warning` | `#F59E0B` | `#E8BC68` | High priority, attention |
| `danger` / `task-overdue` | `#EF4444` | `#EF837D` / `#EF807A` | Overdue, errors, negative change |
| `shadow` | `#0F172A` | `#000000` | Elevation ink (used at low opacity) |

Premium names, each with a value for both themes: `bg-tint-gold|green|rose|amber|slate` always with its own ink
(`text-tint-green-ink`, …) for icon tiles, chips and soft figures; `bg-hero` with `text-hero-text`, `text-hero-muted`,
`text-hero-gold`, `bg-hero-green` + `text-hero-on-green` for the dark cards (`.hero-card`, `.hero-card-green`,
`.client-glow`) and for the chosen pill (`bg-hero text-hero-text`, in dark `bg-gold text-on-gold`). Rose is trouble,
amber is attention, green is done or present, gold is the brand and neutral work, slate is no state.

Brand utilities: `bg-gold-sheen` (metallic gold sweep for primary buttons and the active nav
item), `gold-rule` (fading gold hairline), `shadow-gold`, `shadow-card`, `shadow-lift`,
`.surface-dark` (the gold-on-black Home hero band in either theme).

Note: `packages/ui-tokens` still exports a legacy `colors` object (it includes a green
`taskAccent`). The web app does not use it; use `themes` or the CSS variables.

## Type

- One typeface: Figtree (`font-sans`), with tabular figures for numbers (`tabular-nums`). Page and card titles are bold,
  figures extra bold or bold.
- Labels are sentence case, 13 px, `text-task-text-muted`. No uppercase labels, except Users, whose capitals are the
  owner's decision of 2026-12-09.

### Reading comfort (owner, 2026-12-28)

CRM V1 and CRM V2 pages, and the dialogs opened from them, are wrapped in `<Reading>` (`components/reading.tsx`). The class
`reading` in `index.css` keeps the app's own sizes (the first version enlarged everything, and the owner read it as zoomed
in): normal text is weight 500, small text 13 px at least, secondary text uses `task-text-label` (6:1 or more, in
`ui-tokens`), and on touch screens buttons and fields are 44 px high. Values are bold, labels are not, headings are 17 px
extra bold. `.reading-keep` keeps tab bars and menus as they are. In this file never `@apply` a class that `.reading`
overrides: the override would come along.

Figtree is served by the app from `/fonts` and declared in `index.html`, so an older published version of the app finds
it too. A new font version gets a new file name.

## Icons

Phosphor, from `@/components/icons` only: `weight="fill"` for the chosen tab, `duotone` for tiles, regular elsewhere.
The files are generated from the Phosphor SVGs by `scripts/generate-icons.py`, so only the icons used are in the bundle;
to add one, add its name there and run the script. Do not import `lucide-react`.

## Shape, depth, motion

- Radius roles: inputs `rounded-xl`, cards 22 px (`.ds-card`, `rounded-[1.375rem]`), hero and shell
  panels `rounded-[1.75rem]`/`rounded-3xl`, buttons and chips `rounded-full`.
- Background: `.app-backdrop` paints two soft gold glows behind everything (tokens only).
- Glass: shell panels use `bg-charcoal/85` (or `/70` where `backdrop-filter` is supported) with
  `backdrop-blur-xl`, a `task-border` hairline and `shadow-lift`. Content cards stay solid
  (`bg-task-bg`) for legibility.
- Motion: 150–300 ms ease-out; every transition is off under `prefers-reduced-motion`
  (global rule in `index.css`, plus `motion-reduce:transition-none` on the shell).

## Components

`apps/web/src/components/ds.tsx` and the shared classes in `index.css`. Start from these. When one
does not fit the page, extend it or build a replacement and say why in the PR.

| Piece | Use |
|---|---|
| `kit.tsx` | `Avatar`, `IconTile`, `Chip`, `Pills`, `Card`, `Segmented`, `CountTile`, `StatCard`, rings and charts of the premium design. Start here for Classic |
| `.page-title` | Every section's `<h1>`: 24 px, 30 px from `sm` |
| `PageHeader` | Title, one line of context, actions on the right; optional eyebrow, icon and a slot for tabs or filters (`PageHeading` in analytics renders it) |
| `.ds-card` | The standard card: 22 px radius, `task-bg` and a soft shadow, with a hairline only in the dark theme |
| `SectionCard` | A card with a heading row and an optional action |
| `KpiCard` | Icon, optional change chip, large value (rolls up once with `CountUp`), label, one line of context, optional `Sparkline`; one card per row may be `featured` (gold). Pass `delta` and `trend` only from real comparison data |
| `ProgressRing` | A percentage ring, sized by the caller's classes |
| `ActionTile` | Icon, title, context, chevron; for navigation shortcuts |
| `Button` | Pills (`rounded-full`): primary gold sheen, secondary outline, ghost, danger |
| `Modal` | 24 px radius on larger screens; full-screen sheets on phones as before |
| `.field`, `.task-field` | Inputs with 12 px radius |

Motion in these pieces (roll-up numbers, ring fill, card lift on hover) is off when the
person prefers reduced motion.

## Words on a page (owner decision 2026-12-16)

- A page, card or list shows its title and its data, not a sentence about what it is, where its data comes from or
  how the app works inside. No migration numbers, databases, audit logs or versions in front of users.
- How a figure is counted, where that changes how it is read, goes behind the "i" beside the title: `info` on
  `Panel` / `Card`, or `InfoNote` (`components/InfoNote.tsx`).
- Always shown: errors, warnings before something is changed or deleted, privacy notes, field hints while filling
  something in, counts and dates, and empty states (a short title and what to do next).

## Application shell

`apps/web/src/components/shell/`

**Classic** (`ClassicChrome.tsx`, `AllApps.tsx`, `sectionChrome.tsx`):

- Computer (owner, 2026-12-23): no fixed sidebar. The menu button opens it over the page in the colours of the theme, and
  choosing a section closes it. The top bar has the section's icon and name, its pages as pills (a second row below
  1280 px), search, Kiara, **New task**, the light and dark switch, notifications and the account.
- Pages use the whole width of the window: no `max-w-*` on a page, only on dialogs and long text.
- Phone (owner, 2026-12-30): a top bar with a menu button, the title with the page's name under it, Kiara, the theme switch and
  the alerts bell, and a bottom bar that is the same everywhere: Home, Tasks, Calls, CRM and All apps (Attendance, then Reports, stand in
  for a section the person may not open). On Home the profile photo opens All apps. The menu button opens the section's own pages from the
  left (`TabSheet` with `left`); in a section without pages it opens All apps. No page inside a section is called "Home".
- A page hands its tabs to the frame with `useSectionTabs(tabs)` (`short` for a shorter name). It returns false in Focus, where the page draws its own tabs. `PageTitle` is hidden for sight, not for screen
  readers, when the frame already shows the same words.
- The voice button floats only on Home and Tasks. All apps has no **New task** or theme button (owner, 2026-12-30): the theme
  switch is in the top bar.

**Focus:**

- **Application navigation:** **Open navigation** opens the original sidebar with icons as an overlay on
  desktop, and the icon-and-description drawer on phones. It starts closed and closes when a section is selected or the
  drawer is dismissed. Groups come from `groupNavigation` in `@jewelos/core`.
  The accessible menu supplies the destinations.
- **Floating buttons** (`.floating-action`) are hidden while a modal dialog is open, so they never cover its controls.
- **Top bar:** a floating bar whose bottom edge is 4 rem from the top (pages' own sticky bars
  use `top-16`): breadcrumb (MK Jewels › group › section), Search (Ctrl K / Cmd K), **New
  task** (only for people who may assign tasks; opens the existing task composer), branch,
  Developer Mode (Super Admin), theme, notifications, account menu.
- **Section switcher** (`SectionSwitcher`, loaded on first use): searches section names and
  descriptions and shell actions. It never searches records.
- **Phones:** the hamburger and **More** in the bottom bar open the same drawer.

## Back, one step at a time (owner request 2026-12-23)

The browser's Back button, the phone's Back gesture (the Android app's WebView walks the same history) and the app's own Back links
always go exactly one step back: the newest popup closes first, then the previous tab of the page comes back, then the previous page.
Nothing on screen changes for this. It lives in `apps/web/src/lib/backStack.ts`:

- **Popups are steps by themselves.** `Modal`, `Sheet`, the CRM `Drawer`, the Store Intelligence drawer, menus (`ActionMenu`, the
  account menu), the navigation drawer, the section switcher and the phone's More sheet call `useBackLayer(onClose)`. A new
  overlay built by hand calls it too. A gate that must not be dismissed (the daily checklist) does not.
- **A record opened inside a page** (an FMS run, a rule's cases, a list in Dropdown Master) calls `useBackLayer(onBack)` while shown.
- **A page's views are steps.** A tab bar that keeps its tab in React state switches with `useBackTab(group, value, setValue,
  allowed)`; a `Segmented` that switches views (not a filter) gets `historyKey`. Coming back to a page shows the tab it was left on.
  Filters, sort orders and form choices are not steps.
- **Pages change with `pushPage(url)`, addresses with `replaceUrl(url)`.** Never call `window.history.pushState` or
  `replaceState({}, …)` directly: they would drop the step records. A page opened from inside a popup takes the popup's place.
- **A Back link** (`BackButton`, "← Settings", "Back to Home") goes one step back with `stepBackOr(fallback)`; the page it names is
  used only when nothing came before (opened from a notification or a link).

## Budgets

The shell is part of the startup bundle (CI budget: 300 KiB gzip). Anything opened on demand
(switcher, drawer, dialogs) is lazy-loaded with `lazyPage`.

## Company interface: Classic and Focus (owner brief 2026-12-18)

**Direction since 2026-12-22:** Classic is the main interface and is being given new layouts in its
present colours. Focus becomes **Customize**: colours for the background, sidebar, top bar, cards,
borders, accent and text from a full picker, and several saved layouts made of approved blocks. The
rest of this section describes what is in the code today.

JewelOS has two presentations of the same product. **Classic** is everything above this
section and stays the default. **Focus** is a calmer, work-first presentation for phones used
one-handed, in glare, by people with little software experience. The company chooses one for
everyone; each person keeps their own light or dark theme, so there are four combinations:
Classic/light, Classic/dark, Focus/light, Focus/dark.

### How it works

- **One product.** One router, session, permission resolver, data layer, validation and
  mutation path per workflow. URLs and deep links are the same in both. Nothing renders twice.
- **The choice** lives in `tenant_section_controls.company_interface` (`classic` | `focus`) with
  `company_interface_revision`. Everyone active in the tenant reads it with
  `get_company_interface()`; only the actual Super Admin (assigned role, not dashboard
  authority or a delegated permission) changes it with `set_company_interface_with_audit`
  (revision check, audit row, replayed request key). The `settings` realtime topic carries
  the change to every device. Migration `0584_company_interface.sql`, test `supabase/tests/0584_company_interface.test.sql`.
- **The device** (`apps/web/src/theme/InterfaceContext.tsx`) reads it with the session, sets
  `<html data-interface="focus">` (absent = Classic), and:
  - draws Classic before sign-in, on password reset, and whenever the setting is missing,
    unreadable or refused;
  - keeps the last valid choice through a network failure and retries with backoff;
  - waits while someone types, has a dialog open, is saving or recording, with the notice
    "The screen changes to Focus when you finish." and **Change now**; it never forces a reload;
  - downloads Focus code before showing Focus; if it cannot, that device shows Classic for that
    revision and the Super Admin sees a way back (`FocusBoundary`, `InterfaceNotices`).
- **Preview** (Settings > Company interface > **Preview on this device**) is session-only,
  marked by a bar, for the verified Super Admin only, and ends on sign-out, a user or tenant
  change or loss of the role. It is never a company decision.
- **Where Focus differs in code:** token values (`focusThemes`, the two
  `html[data-interface="focus"]` blocks in `index.css`), a few scoped component rules at the
  end of `index.css` (cards, fields, buttons via `data-ui="button"`, labels, titles, motion),
  the shell chrome (`components/shell/FocusChrome.tsx`), and Focus views that are lazy chunks
  (`features/home/focus/`). Classic files stay as they were.

### Focus colours

Sampled from the owner's reference recording (Code XR, 2026-12-18). Kept equal to `focusThemes`
and contrast-checked by `apps/web/src/theme/tokens.test.ts` (text 4.5:1 on every surface, field
borders and the action colour 3:1). Surface tints that are not tokens live as `--focus-*`
variables in `index.css` (both themes).

| Role (token) | Focus light | Focus dark |
|---|---|---|
| Workspace (`obsidian`), with rose light pooling (`#A47F72`, `#B08E8A`, `#88543F`) | `#E8D2CC` | `#1C1215` |
| Panels, bars (`task-bg`, `charcoal`); panels are frosted at 74% | `#F4E6E8` | `#2F1D23` / `#26171C` |
| Inset rows (`task-muted`) | `#E6DADA` | `#3A252C` |
| Hairline (`task-border`) | `#D3C1C0` | `#563A43` |
| Field boundary (`field-border`); fields are raised rose `#F8EEEF` | `#8A6A6E` | `#A0838B` |
| Ink (`task-text`, `white`) | `#1A1311` | `#F6ECEE` |
| Secondary text (`task-text-muted`, `soft-grey`) | `#5A4245` | `#CDB6BC` |
| Berry accent (`gold`, `gold-secondary`, `task-accent`) | `#7D1940` | `#F29BB9` |
| Text on the accent (`on-gold`) | `#FFFFFF` | `#1C1215` |
| Errors and overdue (`danger`, `task-overdue`) | `#A8201A` | `#FF9A82` |
| Success / warning | `#1D6436` / `#6E4600` | `#8AD3A0` / `#EBC06A` |
| Primary action and every selected state (`--focus-ink`) | `#151311` | `#F6ECEE` |
| Hero and featured metric (`.focus-hero`) | `#96234D` → `#7D1940` → `#690D31` | `#7A1A3F` → `#460A24` |
| Sidebar (`[data-focus-sidebar]`) | `#875F61` / `#825A5C` | `#42222C` / `#341A23` |
| Dialogs and sheets (`--focus-sheet`) | `#EED8DB` | `#2C1B21` |

Note: Focus maps the `white` token to ink so Classic's `text-white` stays readable on rose.
Focus-only components that need real white (on the hero, the sidebar) use literal `#fff`.

### Focus type, shape, motion

- Inter for everything; one italic serif word in the hero title as the only display accent.
  Page titles 28 px on phones, 40 px on computers, bold, tight tracking. 16 px body and inputs.
- Frosted panels with 24–28 px radii and a soft depth shadow; rows inside a panel are inset
  rose rounded 16–18 px. Spacing rhythm 16–20 px; phone gutters 16 px.
- Pills everywhere: buttons (primary in near-black ink, secondary raised rose), tabs and
  segmented switches (frosted track, chosen option in ink), the phone bar.
- Fields 48 px, raised rose, 14 px radius, a 3:1 boundary. Dialogs and sheets are rose with
  28 px corners (a bottom sheet on phones).
- Motion 180 ms, off under reduced motion.

### Focus shell and pages

- **Computers (1024 px and wider):** the menu is docked at the left as a rose glass sidebar
  (groups, counts, the person at the bottom; the page on screen is a white pill). **Hide menu**
  (the round arrow on its edge) tucks it away and **Open navigation** brings it back; the choice
  is remembered on the device. The top strip is frosted and carries the page name and actions.
- **Phones:** a frosted top strip (hamburger, page name, account) and a floating phone bar
  (**Today**, **Tasks**, **Alerts**, **More**) with the page on screen as a dark pill.
- **Today** (`features/home/focus/FocusHomeView.tsx`, frame 00): greeting and attention count;
  a berry hero (what is left today, due/done/overdue, **Open tasks**, **FMS tasks**, the real
  completion ring) beside the week panel and agenda (65/35); four metric cards (Due today,
  Pending, Overdue as the featured berry card when anything is late, Done); quick actions for the
  sections the person may open; **Your work today** as inset rows with one next step each
  (**Open task**, **Open form**, **Start form**, **Open step**); then the person's own sections.
- **Tasks** (frame 60): on a computer the views (My Tasks, Delegated, In Loop, FMS, All Tasks,
  Supervising, Assigning Left, Bulk Import) become a frosted rail at the left; the date scope,
  search, status switch and the feed sit beside it. On phones the views are a segmented track.
- **Notifications** (frames 10, 80): filters in their own frosted panel (a left column on a
  computer), messages as inset rows on one panel, unread ones with a berry edge.
- **Required forms and task sheets** (frames 20, 50): rose sheets, raised fields, ink submit.

### Focus appearance (each person, this device)

Settings > **Appearance** (shown only while Focus is live): **Accent colour** (Berry, Coral,
Emerald, Sapphire, Amber, Violet), **Glass frost** (0-100%: solid to frosted panels), **Reduce
motion**, and **Sidebar** **Open** / **Dock** (icons only; shortcut `[` on a computer). Saved in the
browser like light/dark (`theme/focusAppearance.ts`); it never changes the company presentation,
which stays the Super Admin's choice. Accent values live in `focusAccents` (ui-tokens) and the
`[data-focus-accent]` blocks in `index.css`, kept equal and contrast-checked by `tokens.test.ts`.

### Focus list and report pages (Salesforce / Zoho / SAP list-report patterns)

- **Page header** on the workspace: the title and the page's actions; no icon tile, no band.
- **Tabs** as one pill track, the open tab in ink (`data-focus-tabs`).
- **Figures** in one highlights panel divided by hairlines, not a row of tiles (`data-focus-stats`).
- **Filters** as a toolbar: **Filters** opens the filter panel; what is applied shows as chips
  ("filtered by"), never a sentence (`CollapsibleFilters`, `data-focus-filter-panel`).
- **Reports:** a catalogue rail (categories, then reports) beside the report pane on a computer.
- **Today for leaders:** **Me** / **Team** in the hero; Team shows the team's figures and today's top
  performers circling the completion ring (paused on hover, still under reduced motion); **Add
  member** (people who may add users) opens Users > Add user.
- **Live pop-ups:** every new notification (new task, overdue, FMS step, any alert) rises as an ink
  card from the bottom centre with **Open**; Today and the figures refresh live.

### Screens not yet given a Focus composition

Every screen uses the Focus tokens and component rules as soon as Focus is live. Screens
listed as "tokens only" in `docs/focus/FOCUS_PROGRESS.md` still have Classic's layout; review
them at 320–430 px before activation.
