# UI rebuild: Phase 0 report (2026-12-09)

Status: **for owner approval.** Nothing in this report has been built yet,
except the owner's concrete fixes listed under "Already done in this PR". The
design-system rebuild described below starts only after approval.

## Already done in this PR (owner requests of 2026-12-09)

- Home sections can be hidden and **reordered** (Customise, migration 0521).
- "Delegated by you" and "Follow-ups for you" are **one card** with tabs; the
  Reports "Employee task performance" panel was folded into "Who is on time,
  who is delayed" so the people table appears **once**.
- The Home hero shows **My day** to everyone and **My team** to leaders (Super
  Admin and Admin start on My team).
- Clicking a person (Quick delegation, Task Control Overview and People) opens
  **their full report** in a side sheet instead of leaving the page.
- **Ask Kiara** is a chat button in the bottom-right corner of every page and
  left the menu; /ask-kiara keeps the full page and Kiara tools.
- **Task Control** Tasks bulk bar is shorter ("All matching" menu) and the tab
  descriptions are plain language.
- **Users** is shown in capital letters (emails keep their case).

## 1. Screen inventory

21 page files in `apps/web/src/pages`, reached from 16 menu sections:

| Section | Page file(s) | Main surfaces |
|---|---|---|
| Home (includes Dashboard) | HomePage, DashboardPage | Hero, Quick delegation, attention + week, delegated/follow-ups, work cards, Reports (Employee performance, Management insights, Supervision) |
| Tasks | TasksPage, TaskBulkImportPage, AssigningLeftPage, FmsAssignedWorkPage, FMSTasksPage | Task list, filters, task detail, create task, FMS board |
| Task Control | TaskTemplatesPage | Overview, People, Tasks, Review, Templates |
| FMS | FMSBuilderPage | Builder canvas, runs, End Nodes, AI assistant |
| Forms Library | FormsPage | Library, form editor, submissions |
| Notifications | NotificationsPage | Inbox |
| CRM | CrmWorkspacePage, CustomerMasterPage | Customers table, customer detail |
| Users | TeamDirectoryPage, UserManagementPage | Directory, edit employee, section access |
| Availability | AvailabilityPage | Leave and attendance |
| Reports | ReportsPage | Report catalogue and exports |
| Dropdown Master | DropdownMasterPage | Lists |
| Settings | SettingsPage | Settings, permissions |
| Store Intelligence | StoreIntelligencePage | Recording, devices, analytics |
| Ask Kiara | AskKiaraPage (+ floating chat) | Chat, Kiara tools |

## 2. Audit numbers (main at 8d1ea26, 246 TSX files)

| Measure | Count | What it means |
|---|---:|---|
| Files importing the shared `components/ds` kit | 3 | The kit exists but almost nothing uses it |
| Files using `<PageHeader` | 1 | Every page builds its own header |
| Arbitrary text sizes (`text-[11px]`, `[10px]`, `[13px]`, `[0.6875rem]`, `[15px]`, `[0.625rem]`) | 246 | No type scale in use; 10-11 px text is below a comfortable reading size on phones |
| Corner radii in use | `rounded-lg` 310, `rounded-xl` 287, `rounded-2xl` 96, `rounded-md` 39, `rounded` 35 | Five radii where two or three would do |
| Raw `<button` vs shared `<Button` | 466 vs 723 | Buttons look and behave differently page to page |
| `confirm()` / `alert()` calls | 26 | Browser pop-ups, unstyled, and blocking in the Android WebView |
| Hand-made overlays (`fixed inset-0`) | 15 | Each dialog handles focus and Escape its own way; the new `Sheet` is the shared one |
| Source lines over 300 characters | 749 | Hard to review; regressions hide in them |
| Ad-hoc `toLocale*String` date/number formatting | 173 | Dates and numbers are formatted differently across pages |

## 3. Proposed tokens and contrast (WCAG 2.1, normal text needs 4.5:1)

Current tokens from `docs/DESIGN_SYSTEM.md`, measured on the card colour:

| Token | Light | Ratio | Dark | Ratio |
|---|---|---:|---|---:|
| task-text on task-bg | #1E293B on #FFFFFF | 14.63 | #ECE9E4 on #292725 | 12.29 |
| task-text-muted on task-bg | #64748B | 4.76 | #A8A299 | 5.88 |
| task-text-muted on obsidian | #64748B on #F8FAFC | 4.55 | | |
| gold-secondary (gold text) | #B8860B | **3.25 fails** | #E6CC98 | 9.53 |
| on-gold on gold | #17130F on #D4AF37 | 8.79 | #1E180E on #D6B673 | 9.06 |
| success as text | #22C55E | **2.28 fails** | #81C796 | 7.47 |
| warning as text | #F59E0B | **2.15 fails** | #E8BC68 | 8.38 |
| danger as text | #F43F5E | **3.67 fails** | #EF837D | 5.82 |

Dark theme passes everywhere. In the light theme, gold, green, amber and red
**text** fail. Proposal: keep the current colours for fills, dots and icons,
and add light-theme text tokens (dark theme unchanged):

| New token (light only) | Value | Ratio on #FFFFFF |
|---|---|---:|
| `gold-text` | #8A6A00 | 5.07 |
| `success-text` | #15803D | 5.02 |
| `warning-text` | #B45309 | 5.02 |
| `danger-text` | #BE123C | 6.29 |

Type scale (replaces the arbitrary sizes): 12 / 13 / 14 / 16 / 20 / 24 / 32 px,
with 12 px only for table headers and badges. Radii: `rounded-lg` for controls,
`rounded-2xl` for cards, `rounded-3xl` for sheets and the hero.

## 4. Charts

Keep the in-house SVG charts (`features/analytics/performance/charts.tsx`:
donut, bars, trend lines). They already use the tokens, cost nothing in the
bundle and pass the budget (startup 300 KiB, total 1400 KiB gzip). A charting
library (Recharts is about 90 KiB gzip) is not needed for the tiles below;
revisit only if interactive zooming or many-series charts are requested.

## 5. Director dashboard tiles

Every tile reads as the signed-in person; directors see everyone in scope,
team members see only themselves.

| Tile | Data exists (RPC) | Needs a new RPC |
|---|---|---|
| My tasks: done, pending, due today, overdue | `get_home_summary` | |
| Team today: assigned, done, overdue, people behind | `get_employee_task_progress` | |
| Period totals, on time, delayed, both scores, trend | `get_task_performance_dashboard_v1` | |
| Who is on time / delayed, penalty points | `get_task_performance_dashboard_v1` (employees) | |
| One person's full report and task lists | `get_task_performance_dashboard_v1` + `get_task_performance_records_v1` | |
| Delegated by me (open, overdue, done this week) | `get_my_delegated_work` | |
| Supervision follow-ups | `get_supervised_work_v1` | |
| Quick delegation counts per pinned person | `get_home_delegation_counts` | |
| By branch / by department | `get_task_performance_dashboard_v1` | |
| FMS workflow and stage performance | `get_task_performance_dashboard_v1` + `get_task_performance_fms_stages_v1` | |
| Management insights | `get_management_insights_v1` | |
| This period vs last period (arrow and %) | | Yes: the payload has no previous period, and the UI must not invent one |
| Rework / returned-for-rework rate | | Yes: In Loop returns are recorded but not counted by any report RPC |
| Who is on leave today, on the same dashboard | (Availability page reads it) | Yes, a small read for the dashboard, or reuse after review |
| Tasks at risk (due within 24 h, not started) | | Yes |

## 6. Proposed phases after approval

1. Tokens (text colours above, type scale, radii) and the shared `PageHeader`,
   `Button`, `Sheet` and confirm dialog; replace the 26 browser pop-ups.
2. Home and Reports on the shared kit, with the tiles that already have data.
3. Tasks and Task Control on the shared kit; phone-width checks.
4. The four new read RPCs, each with pgTAP allowed/denied cases, then their tiles.
5. Remaining sections, one PR per section, each with Kiara app-help updates.
