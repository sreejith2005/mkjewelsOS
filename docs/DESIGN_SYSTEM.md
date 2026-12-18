# MK Jewels OS design system

The reference for colours, type, surfaces and the application shell. The source of truth is
code: `apps/web/src/index.css` (CSS variables, both themes), `apps/web/tailwind.config.ts`
(Tailwind names, radius, shadows) and `packages/ui-tokens` (`themes`, kept equal to the CSS by
`apps/web/src/theme/tokens.test.ts`). Update this page when those change.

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

Brand utilities: `bg-gold-sheen` (metallic gold sweep for primary buttons and the active nav
item), `gold-rule` (fading gold hairline), `shadow-gold`, `shadow-card`, `shadow-lift`,
`.surface-dark` (the gold-on-black Home hero band in either theme).

Note: `packages/ui-tokens` still exports a legacy `colors` object (it includes a green
`taskAccent`). The web app does not use it; use `themes` or the CSS variables.

## Type

- Sans: Inter (`font-sans`), with tabular figures for numbers (`tabular-nums`).
- Display: Cormorant Garamond (`font-display`) for greetings and brand moments only.
- Section labels: 10–11 px, semibold, uppercase, `tracking-[0.18em]`, `text-soft-grey`.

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

`apps/web/src/components/ds.tsx` and the shared classes in `index.css`. Use these before
writing new card or header markup.

| Piece | Use |
|---|---|
| `.page-title` | Every section's `<h1>`: 24 px, 30 px from `sm` |
| `PageHeader` | Title, one line of context, actions on the right; optional eyebrow, icon and a slot for tabs or filters (`PageHeading` in analytics renders it) |
| `.ds-card` | The standard card: 22 px radius, `task-border` hairline, `task-bg`, `shadow-card` |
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

## Budgets

The shell is part of the startup bundle (CI budget: 300 KiB gzip). Anything opened on demand
(switcher, drawer, dialogs) is lazy-loaded with `lazyPage`.

## Company interface: Classic and Focus (owner brief 2026-12-18)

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

Kept equal to `focusThemes` and contrast-checked by `apps/web/src/theme/tokens.test.ts`
(text 4.5:1 on every surface, field borders and the action colour 3:1).

| Role (token) | Focus light | Focus dark |
|---|---|---|
| Page (`obsidian`) | `#F7F3EC` warm ivory | `#1A1816` warm graphite |
| Paper: cards, bars, menus (`task-bg`, `charcoal`) | `#FFFDF9` | `#24211E` |
| Quiet fill (`task-muted`) | `#F0EBE2` | `#2E2A26` |
| Hairline (`task-border`) | `#DDD5C8` | `#3D3833` |
| Field boundary (`field-border`) | `#857A6B` | `#8F8578` |
| Ink (`task-text`, `white`) | `#1C1917` | `#F2EDE6` |
| Secondary text (`task-text-muted`, `soft-grey`) | `#5C5348` | `#B8AFA3` |
| Action accent, garnet (`gold`, `gold-secondary`, `task-accent`) | `#7A1F3D` | `#E58AA1` |
| Text on the accent (`on-gold`) | `#FFFDF9` | `#1A1816` |
| Errors and overdue, vermilion (`danger`, `task-overdue`) | `#B42318` | `#FF8F75` |
| Success / warning | `#1D6B38` / `#875700` | `#7CC793` / `#E6B85C` |
| Brand detail, antique gold (`brand-gold`) | `#9A7634` | `#C9A66B` |

Errors are a different hue from the garnet action and always come with an icon and words.

### Focus type, shape, motion

- Inter for everything (no display serif), tabular figures, compact headings (`.page-title`
  22 px, 24 px from `sm`), 16 px body and input text, 16 px phone gutters, 4/8 px rhythm.
- Labels are sentence case at 14 px, never tiny uppercase.
- Rows, dividers and sections before boxes. Cards: 12 px radius, hairline, no shadow. No
  gradients, glows, glass, stock avatars, emoji menus or decorative charts.
- Fields 48 px tall with a 3:1 boundary. Buttons 10 px radius, at least 44 px; the primary
  action 48 px on phones. Press feedback is opacity only.
- Motion 120–200 ms opacity/transform, off under reduced motion; numbers never count up.

### Focus shell and Today

- **Top bar:** hamburger (**Open navigation**, the same drawer, closed by default), the page's
  name (Home is **Today**), and the essential actions (notifications, account; search, New task
  and theme on wider screens). Solid, no blur. The wordmark sits beside the title on wider screens.
- **Phone bar:** **Today**, **Tasks**, **Alerts** (Notifications) for the sections the person can
  open, and **More**, which opens the same drawer.
- **Today** (`features/home/focus/FocusHomeView.tsx`): the date, "N tasks left" (from
  `get_home_my_work`; "+" when only the capped list is known), then one list of open work,
  overdue first, each row with its due time and one next step: **Open task**, **Open form**,
  **Start form** or **Open step**. Rows never complete work. Then the person's own sections in
  their saved order (Quick delegation, follow-ups, the team's day, Reports as a disclosure) and
  **This week** as a disclosure. Leaders see **Team today** linking to Task Control.

### Screens not yet given a Focus composition

Every screen uses the Focus tokens and component rules as soon as Focus is live. Screens
listed as "tokens only" in `docs/focus/FOCUS_PROGRESS.md` still have Classic's layout; review
them at 320–430 px before activation.
