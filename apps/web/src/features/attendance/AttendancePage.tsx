import type { AttendanceHome } from "@jewelos/core/attendance";
import { CalendarCheck, FileText, Home, PlaneTakeoff, Receipt, Settings, UsersThree, type IconType } from "@/components/icons";
import { useSectionTabs } from "@/components/shell/sectionChrome";
import { loadAttendanceHome } from "@jewelos/data/attendance/api";
import { PageHeader } from "@/components/ds";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { LeaveApplications } from "@/features/availability/LeaveApplications";
import { MyDays } from "./MyDays";
import { Requests } from "./Requests";
import { Salary } from "./Salary";
import { Setup } from "./Setup";
import { Team } from "./Team";
import { Today } from "./Today";
import { Segmented, useAttendanceLoad } from "./parts";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

export type AttendanceTab = "today" | "days" | "requests" | "leave" | "team" | "salary" | "setup";
/** Every Attendance tab, in order; each is a Developer Mode part (attendance.<tab>). */
export const ATTENDANCE_TABS: readonly AttendanceTab[] = ["today", "days", "requests", "leave", "team", "salary", "setup"];
const TABS = ATTENDANCE_TABS;

export function attendanceTab(search: string): AttendanceTab {
  const tab = new URLSearchParams(search).get("tab");
  return TABS.includes(tab as AttendanceTab) ? tab as AttendanceTab : "today";
}

const TAB_ICONS: Readonly<Record<AttendanceTab, IconType>> = { today: Home, days: CalendarCheck, requests: FileText, leave: PlaneTakeoff, team: UsersThree, salary: Receipt, setup: Settings };
/** The tabs this person may open; the database checks every read and change again. */
function tabsFor(home: AttendanceHome): readonly Readonly<{ id: AttendanceTab; label: string; badge?: number }>[] {
  return [
    { id: "today", label: "Home" }, { id: "days", label: "My days" }, { id: "requests", label: "Requests", badge: home.can.review ? home.pending_review : home.pending_mine }, { id: "leave", label: "Leave" },
    ...(home.can.view_team ? [{ id: "team" as const, label: "Team" }] : []), { id: "salary", label: "Salary" }, ...(home.can.manage ? [{ id: "setup" as const, label: "Setup" }] : []),
  ];
}

/** The Attendance section (migration 0587). Every read and change is checked by the database. */
export function AttendancePage({ search, navigate, company }: Readonly<{ search: string; navigate: (to: string) => void; company: string }>) {
  const state = useAttendanceLoad(() => loadAttendanceHome(), "home");
  const requested = attendanceTab(search);
  const loaded = state.data;
  const go = (next: AttendanceTab) => navigate(next === "today" ? "/attendance" : `/attendance?tab=${next}`);
  const featureOpen = useFeatureOpen();
  // Tabs switched off in Developer Mode leave the row; the address of one opens the first open tab.
  const options = loaded ? tabsFor(loaded).filter((option) => featureOpen(`attendance.${option.id}`)) : [];
  const shown: AttendanceTab | undefined = options.some((option) => option.id === requested) ? requested : options[0]?.id;
  const inBars = useSectionTabs(options.map((option) => ({ key: option.id, label: option.label, Icon: TAB_ICONS[option.id], badge: option.badge || undefined, selected: option.id === shown, onSelect: () => go(option.id) })));
  if (state.error && !state.data) return <div className="p-4"><ErrorPanel message={/could not find the function/i.test(state.error) ? "Attendance needs the latest database update (0587). Ask the person who runs JewelOS updates to apply it." : state.error} onRetry={() => void state.reload()} /></div>;
  if (!state.data) return <div className="p-4"><SkeletonRows label="Loading Attendance" rows={6} /></div>;
  const home = state.data;
  if (!shown) return <PartUnavailable part={`attendance.${requested}`} />;
  const tab = shown;
  const changed = () => void state.reload();
  return (
    <div className={inBars ? "w-full" : "mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6"}>
      {tab === "today" ? null : <PageHeader title="Attendance" />}
      {inBars ? null : <div className="mb-4"><Segmented label="Attendance pages" onChange={go} options={options} value={tab} /></div>}
      {tab === "today" ? <Today home={home} onChanged={changed} onGo={go} />
        : tab === "days" ? <MyDays onRequested={changed} userId={null} />
        : tab === "requests" ? <Requests home={home} onChanged={changed} />
        : tab === "leave" ? <div className="ds-card p-4 sm:p-5"><LeaveApplications /></div>
        : tab === "team" ? <Team home={home} onChanged={changed} />
        : tab === "salary" ? <Salary company={company} payroll={home.can.payroll} />
        : <Setup payroll={home.can.payroll} />}
    </div>
  );
}
