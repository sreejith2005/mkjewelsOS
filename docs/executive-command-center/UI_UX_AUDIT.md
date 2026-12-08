# UI/UX audit (verified 2026-12-08)

## The brief's colour direction conflicts with a standing repository rule — owner decision needed

The brief asks for "indigo and navy, teal accents". The application has an established identity:
gold, champagne, obsidian and charcoal, defined once as CSS variables in
`apps/web/src/index.css` and mirrored in `@jewelos/ui-tokens` (`tokens.test.ts` fails if they
drift). `AGENTS.md` rule 7 says: *"Use design tokens … No arbitrary colours, blue accents, or second
design system."*

**This branch therefore keeps the existing gold palette.** Rebranding to indigo/navy/teal is a
single, reviewable token change (both `index.css` themes and `tokens.json`, plus contrast checks
in light and dark), but it changes every screen and the Android shell's theme strips, so it needs
the owner's explicit approval and an `AGENTS.md` update first.

## Findings

### U1. Home already follows a command-centre structure
- **Current:** `HomeView.tsx` shows a compact header (greeting, role, branch, completion card),
  "Needs attention now", three work cards (swipe on phones, side by side on desktop) and, for
  leaders, "Team today". It reuses `get_home_summary` and `get_employee_task_progress`.
- **Gap vs. brief:** no per-person delegation, no date filter beyond "today", no clickable KPI
  tiles, no calendar.
- **Done in this branch:** "Quick delegation" (pinned people, counts for Today / This week /
  This month, a mic per person, name opens Task Control). Placed above "Your work" because the
  brief names it the most important component.
- **Next:** clickable KPI tiles that open filtered Task Control views (Phase 3 in the roadmap).

### U2. Border radius is used inconsistently (low)
- **Current (counted in `apps/web/src/**/*.tsx`):** `rounded-lg` 307, `rounded-full` 306,
  `rounded-xl` 267, `rounded-2xl` 131, `rounded-md` 36, plus a few arbitrary radii.
- **Recommendation:** define three radius roles (control, card, pill) as tokens and migrate
  screen by screen; do not mass-replace.

### U3. Arbitrary Tailwind sizes (low)
- **Current:** 364 arbitrary `[n rem|px]` values in TSX. Some are intentional (safe-area offsets,
  fixed card heights), others duplicate the spacing scale.
- **Recommendation:** add missing steps to the spacing scale when a value repeats; leave one-offs.

### U4. Dense single-line component files (maintainability)
- **Current:** several screens are written as very long single lines (e.g. `HomeView.tsx`,
  `HomeWorkCards.tsx`), which makes review and accessibility audits harder.
- **Recommendation:** reformat when a file is next changed for a feature; not as a separate churn PR.

### U5. Accessibility patterns present (healthy)
- Buttons have `aria-label`s, the voice recorder has a `role="meter"` level, modals restore focus
  and stack Escape correctly (`ModalStack.test.tsx`), touch targets are mostly ≥ 44 px (`min-h-11`).
- **Not verified:** automated axe checks and screen-reader passes; there is no a11y test job.

## Quick delegation design notes (this branch)

- One row per pinned person: avatar initials, name (opens their tasks), department · designation,
  Tasks / Pending / Done / Overdue / Done % (desktop), the Task Control "Not done" score (wide
  screens), and a separate gold mic button. On phones the counts collapse to one line under the
  name.
- Recording is inline in that person's row: "Recording for *name* · 0:12 / 1:00", level meter,
  Pause / Resume / Done / Cancel. Other mics are disabled while one is busy.
- After Done, the existing Tasks composer opens as the task preview with the person already
  selected and a line "Assigning to *name*"; Assign Task is the only thing that saves.
- Errors (microphone blocked, too short, interpretation failed) show in the row with Try again and
  Type instead.
- Uses only existing tokens and components (`task-*`, `gold*`, `Modal`, `Notice`, `Button`).

Not verified: rendered appearance in a real browser, Android WebView microphone behaviour, and
Bluetooth/USB microphone switching. These need the owner checklist in the PR.
