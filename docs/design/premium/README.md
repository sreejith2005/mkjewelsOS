# Premium design for Classic (approved by the owner on 2026-12-22)

This is the approved look of JewelOS on the phone and on a computer. Build it as drawn. All names and numbers in
the pictures are sample data and never go into the app.

- `images/*.png`: how each screen looks. `images/overview-phone.png` is the picture the owner approved.
- `screens/*.html`: the same screens as plain HTML. Open them in a browser and read the exact sizes, spacing, radii,
  shadows, icons and SVG charts from them. They are a reference, not code to ship: rebuild with React, the tokens and
  real data.

## When a rule or test is in the way

The owner approved changing the presentation rules for this design, so do not stop to ask about these:

- Where this page and `docs/DESIGN_SYSTEM.md` or an older visual rule differ, this page wins. Correct the older text in
  the same change.
- A test that only fixes an old layout, class name, label position or colour is updated in the same change. Keep the
  behaviour, permission and accessibility checks it holds.
- A shared component that does not fit is extended or replaced.
- No second copy of the old layout is kept. The way back is reverting that section's commit.
- `apps/web/src/index.css`, `packages/ui-tokens`, `tailwind.config.ts`, `index.html` fonts and the shell may be changed.
- New read-only RPCs may be written, with a migration and local pgTAP tests, when a screen needs data that exists but
  cannot be read today. Until one is live, the block that needs it is left out, never faked.

Not opened by this: RLS and permissions, tenant, franchise and branch scope, number masking, audit, CRM V1 / V2
separation, KPI formulas, submit and complete paths, FMS progress, secrets, and who runs hosted migrations and
production deploys. The design needs none of these changed.

## Tokens

Existing Classic colours stay. Add these names to `index.css` (`:root` and dark), Tailwind and `packages/ui-tokens`,
and cover them with a contrast test (text 4.5:1). No raw colours in components.

| Name | Light | Dark | Use |
|---|---|---|---|
| `tint-gold` / `tint-gold-ink` | `#FBF3D9` / `#7A5A06` | `#3A3120` / `#E6CC98` | Tasks, Reports, selected row, active tab |
| `tint-green` / `tint-green-ink` | `#E3F7EA` / `#166534` | `#1F3A2A` / `#9FDDB3` | Calls, present, done |
| `tint-rose` / `tint-rose-ink` | `#FFE8EC` / `#BE123C` | `#45252C` / `#FFB3BF` | CRM, overdue, leave, hot |
| `tint-amber` / `tint-amber-ink` | `#FFF1D6` / `#9A4508` | `#42301A` / `#F2C27C` | Attendance, late, warm |
| `tint-slate` / `tint-slate-ink` | `#EDF1F6` / `#334155` | `#35332F` / `#D6D1C8` | Neutral chips, tracks, quiet buttons |
| `chart-gold-soft`, `chart-green-soft` | `#F3E6BC`, `#C9F0D8` | choose, 3:1 not needed (labelled) | Bars that are not highlighted |
| `hero` / `hero-text` / `hero-muted` | `#171615` / `#F0EDE8` / `#CFC8BC` | same in both | Dark cards, rail |
| `task-text-muted`, `soft-grey` | `#5B6A80` (was `#64748B`) | unchanged | Secondary text |

- **Hero card:** `hero` with one radial glow from a top corner: gold (Home) or green (Calls). Radius 26.
- **Cards:** white, no border, radius 22, `0 1px 2px rgb(30 41 59 / .05), 0 10px 28px rgb(30 41 59 / .06)`. In dark use
  the existing card surface and border.
- **Radius:** card 22, main buttons 14 to 20, icon tile 14 to 18, chips and tabs full.
- **Type:** Figtree 400 to 800 (Google Fonts, loaded as Inter is now, with system fallback). Titles 22/28 and 24/30 at
  800, card headings 17 or 18 at 800, body 15 (14 on a computer), secondary 13, labels 12. Large numbers 24, 32 or 40 at
  800 with tabular figures. Letter spacing -0.02em on titles and large numbers. No uppercase labels. Nothing below 12 px
  except the count badge.
- **Icons:** Phosphor (`@phosphor-icons/react`, MIT), imported one by one so unused icons are not bundled. Regular for
  idle, fill for the selected tab, duotone inside a tinted tile, bold for small marks. `icons.md` lists the names used.
- **Touch:** every button at least 44 px on a phone, also where the drawing is smaller.
- **Motion:** 150 to 250 ms for sheets, tab changes, ring and bar fill; none under `prefers-reduced-motion`.

## Shared pieces to build once

Icon tile, avatar (photo when there is one, else initials on a tint), chip, segmented progress bar, ring, half gauge,
area line chart, bar chart with one highlighted bar, horizontal bars, stat card, hero card, list row, bottom tab bar,
section top bar, app rail, filter pill, choice tile (outcome buttons), timeline item, bottom sheet. Charts are small SVG
components, no chart library. Each has an accessible name or a text equivalent and never relies on colour alone.

## Navigation

- **Phone:** the bottom bar is Home, Tasks, Calls, CRM, All apps, the same on every page, with the alerts bell in the
  top bar and All apps also behind the profile photo on Home (owner 2026-12-30; the pictures
  still show a section's pages there). A section's own pages open from the menu button at the top left, as a list from the
  left edge, and the page on screen is named under the section's title. "Home" names only the app's own Home: the first page
  of Attendance, Calls and Store Intelligence is **Overview**. The drawer is replaced by the All apps page; keep its search, saved order, counts,
  Settings and sign out reachable (the theme switch is in the top bar; owner 2026-12-30: no New task or theme button in All apps).
- **Computer:** a 92 px dark rail with icon and label, All apps at its foot, then one top bar holding the section's icon,
  title, its pages as pills, search, the main action, alerts and the account. The rail scrolls when it does not fit.
  Branch, Developer Mode and theme move into the account menu.
- **Tablet (768 to 1199):** the rail stays, the pages move to a second row that can scroll, and side panels open as sheets.
- Every entry, tab and count follows the same permission and Developer Mode checks as now. A person who may not open Calls
  gets the next allowed section in that place.
- Routes and deep links do not change. The phone status bar in the pictures belongs to the phone: do not draw it.

## Screen by screen

| Pictures | Where it goes | Keep and adapt |
|---|---|---|
| `home-phone`, `home-web` | `/`, `HomeView`, `features/home` | Hero from the person's real task counts; attendance strip only with `attendance.check_in` and it opens the real check-out. Existing Home blocks (duties, PC work, team, delegation, shifted clients, follow-ups, pins) stay below in the new cards |
| `apps-phone` | New All apps page or sheet from `groupNavigation` | All permitted sections, sidebar order kept |
| `tasks-phone`, `tasks-web` | `/tasks` and its children, `TasksPage`, `features/tasks` | All existing views, filters, supervising, checklists, forms, evidence and remarks. Complete still runs the present rules (required form, photo, approval). Board columns come from existing statuses; no drag unless a permitted status change exists for it |
| `calendar-phone` | Tasks calendar, using `useHomeCalendar` and `useGoogleCalendarWeek` | Only dated work the person can see; undated and overdue work stays visible |
| `attendance-phone` | `/attendance` Home, `Today.tsx` | See the map note. Outside, no permission, weak location and "write where you are" states need drawing in the same style |
| `my-days-phone` | `MyDays.tsx` (label "My attendance") | All day codes, not only the four drawn |
| `attendance-web` | `Team.tsx`, `Requests.tsx` | Day, Week and Month registers, store filter, approvals |
| `calls-phone`, `calls-web` | `/calls`, `features/calling` | Next to call from the real allocation order; auto-dial, setup status, recordings, lists and CSV rules stay |
| `after-call-phone` | `AfterCallSheet.tsx`, `CallForm.tsx` | The linked Forms Library form still decides the questions; the tiles are how its choice questions look. All seven outcomes, including Not reachable |
| `crm-phone`, `crm-web` | CRM V1 and CRM V2 pages, `features/crm`, `features/crmV2` | Same screens for both stores through `crmStore.ts`. All present pages stay: Walk-in, Dashboard, Purchase Shifted, Not Bought, Add Referrals, Client Database, Offer Gift Data. Follow-ups is a view of follow-ups the server already returns; leave out a tile with no real source |
| `client-phone`, right side of `crm-web` | `Client360*.tsx` | Masked numbers, consent, family, tabs and remarks stay |
| `reports-phone`, `reports-web` | `/reports`, `features/reports`, `features/analytics` | Every figure from its present RPC and formula in `docs/REPORTS.md`; comparison text only where the server gives the earlier period. Catalogue, tables, exports and Query Studio stay reachable |

Every other page (Dashboard, Task Control, FMS, Forms Library, Notifications, Marketing, Users, Availability, Store
Intelligence, Dropdown Master, Settings, Ask Kiara) gets the shell, tokens, type, icons and shared pieces, so no page
looks like the old app.

**Attendance map.** The app has no map service. Draw the radius, the store pin and the person's dot to scale from the real
coordinates on a plain tinted background, with the store name and distance, and no invented streets. A real street map
needs a provider chosen by the owner, because it sends location to another company.

Loading, empty, error and no-permission states are part of each screen, in the same style.

## Done means

For each screen: compared side by side with its picture at 390 x 844 or 1440 wide, and checked at 320, 768 and 1024, in
light and dark; no sideways scrolling; long names and Hindi text fit; keyboard and screen reader work; tests, typecheck,
build and `check:web-performance` pass; `appHelp.ts` and its review document carry the new labels.

## As built (2026-12-22)

- Icons are generated files in `apps/web/src/components/icons` (`scripts/generate-icons.py`), not the
  `@phosphor-icons/react` package: same drawings, only the ones used are in the bundle.
- Since 2026-12-23 (owner): the black rail is a sidebar behind the menu button, pages use the full width, the light and
  dark switch is in the top bar, and Attendance has a street map and the check-in screen (docs/ATTENDANCE.md).
- Blocks of the pictures without stored data are left out: in CRM Follow-ups the tiles "Did not pick up" and "Birthdays"
  and the interest on each row; Not bought, Walk-ins today and Purchase shifted stand there instead.
- A client opens only when chosen, never by itself: opening one is counted (`customer.count_access`).
