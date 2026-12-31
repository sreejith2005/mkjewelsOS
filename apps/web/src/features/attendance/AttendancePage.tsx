import type { AttendanceHome, MyDayGroup } from "@jewelos/core/attendance";
import { CalendarCheck, FileText, PlaneTakeoff, Receipt, Settings, ShieldCheck, SquaresFour, UsersThree, type IconType } from "@/components/icons";
import { useSectionTabs } from "@/components/shell/sectionChrome";
import { loadAttendanceHome } from "@jewelos/data/attendance/api";
import { PageHeader } from "@/components/ds";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { LeaveApplications } from "@/features/availability/LeaveApplications";
import { Audit } from "./Audit";
import { MyDays, myDayGroup } from "./MyDays";
import { Requests } from "./Requests";
import { Salary } from "./Salary";
import { Setup } from "./Setup";
import { Team } from "./Team";
import { Today } from "./Today";
import { WorkingStatus } from "./WorkingStatus";
import { Segmented, useAttendanceLoad } from "./parts";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

export type AttendanceTab = "today" | "days" | "requests" | "leave" | "team" | "salary" | "setup" | "audit";
/** Every Attendance tab, in order; each is a Developer Mode part (attendance.<tab>). */
export const ATTENDANCE_TABS: readonly AttendanceTab[] = ["today", "days", "requests", "leave", "team", "salary", "setup", "audit"];
const TABS = ATTENDANCE_TABS;

export function attendanceTab(search: string): AttendanceTab {
  const tab = new URLSearchParams(search).get("tab");
  return TABS.includes(tab as AttendanceTab) ? tab as AttendanceTab : "today";
}

const TAB_ICONS: Readonly<Record<AttendanceTab, IconType>> = { today: SquaresFour, days: CalendarCheck, requests: FileText, leave: PlaneTakeoff, team: UsersThree, salary: Receipt, setup: Settings, audit: ShieldCheck };
/** The tabs this person may open; the database checks every read and change again. */
function tabsFor(home: AttendanceHome, workingStatus: boolean, audit: boolean): readonly Readonly<{ id: AttendanceTab; label: string; badge?: number }>[] {
  return [
    { id: "today", label: "Overview" }, { id: "days", label: "My days" }, { id: "requests", label: "Requests", badge: home.can.review ? home.pending_review : home.pending_mine }, { id: "leave", label: "Leave" },
    ...(home.can.view_team || workingStatus ? [{ id: "team" as const, label: "Team" }] : []), { id: "salary", label: "Salary" }, ...(home.can.manage ? [{ id: "setup" as const, label: "Setup" }] : []), ...(audit ? [{ id: "audit" as const, label: "Audit" }] : []),
  ];
}

type PageProps = Readonly<{
  search: string; navigate: (to: string) => void;
  /** "status": the person may open only the former Availability (working status and leave), not Attendance (0609). */
  mode?: "full" | "status";
  /** Availability's board (Team > Working status): its section, availability.manage_others and its Developer Mode part. */
  workingStatus?: boolean;
  /** attendance.audit (0620): alerts, everyone's check-in places and the change history. */
  audit?: boolean;
}>;

/** The Attendance section (migration 0587), with Availability's board and leave inside it since 0609. */
export function AttendancePage({ mode = "full", ...props }: PageProps) {
  return mode === "status" ? <StatusOnly {...props} /> : <FullAttendance {...props} />;
}

/** Every read and change is checked by the database. */
function FullAttendance({ search, navigate, workingStatus = false, audit = false }: Omit<PageProps, "mode">) {
  const state = useAttendanceLoad(() => loadAttendanceHome(), "home");
  const requested = attendanceTab(search);
  const loaded = state.data;
  const go = (next: AttendanceTab, show?: MyDayGroup) => navigate(next === "today" ? "/attendance" : `/attendance?tab=${next}${show ? `&show=${show}` : ""}`);
  const featureOpen = useFeatureOpen();
  // Tabs switched off in Developer Mode leave the row; the address of one opens the first open tab.
  const options = loaded ? tabsFor(loaded, workingStatus, audit).filter((option) => featureOpen(`attendance.${option.id}`)) : [];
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
      {inBars ? null : <div className="mb-4"><Segmented label="Attendance pages" onChange={(next) => go(next)} options={options} value={tab} /></div>}
      {tab === "today" ? <Today home={home} onChanged={changed} onGo={go} />
        : tab === "days" ? <MyDays key={search} onRequested={changed} startShow={myDayGroup(search)} userId={null} />
        : tab === "requests" ? <Requests home={home} onChanged={changed} />
        : tab === "leave" ? <div className="ds-card p-4 sm:p-5"><LeaveApplications /></div>
        : tab === "team" ? <TeamTab home={home} navigate={navigate} onChanged={changed} register={home.can.view_team} search={search} workingStatus={workingStatus} />
        : tab === "salary" ? <Salary all={home.can.salary_all ?? 0} level={home.can.salary ?? 0} navigate={navigate} search={search} />
        : tab === "audit" ? <Audit />
        : <Setup payroll={home.can.payroll} rules={home.can.rules ?? true} />}
    </div>
  );
}

type TeamView = "register" | "status";

/** Team: the register (day, week, month) and Working status, the former Availability board (0609). */
function TeamTab({ home, navigate, onChanged, register, search, workingStatus }: Readonly<{
  home: AttendanceHome; navigate: (to: string) => void; onChanged: () => void; register: boolean; search: string; workingStatus: boolean;
}>) {
  const asked: TeamView = new URLSearchParams(search).get("view") === "status" ? "status" : "register";
  const view: TeamView = asked === "status" && workingStatus ? "status" : register ? "register" : "status";
  const views: Readonly<{ id: TeamView; label: string }>[] = [...(register ? [{ id: "register" as const, label: "Register" }] : []), ...(workingStatus ? [{ id: "status" as const, label: "Working status" }] : [])];
  return (
    <div className="space-y-4">
      {views.length > 1 ? <Segmented label="Team view" onChange={(next) => navigate(next === "status" ? "/attendance?tab=team&view=status" : "/attendance?tab=team")} options={views} value={view} /> : null}
      {view === "status" ? <div className="ds-card p-4 sm:p-5"><WorkingStatus /></div> : <Team home={home} onChanged={onChanged} />}
    </div>
  );
}

type StatusView = "status" | "leave";

/**
 * Attendance for people who may open only the former Availability (0609): its board and leave, without loading
 * Attendance itself (the register, faces and salary stay closed, and the database refuses them anyway).
 */
function StatusOnly({ search, navigate }: Omit<PageProps, "mode" | "workingStatus" | "audit">) {
  const featureOpen = useFeatureOpen();
  const options = ([{ id: "status", label: "Working status" }, { id: "leave", label: "Leave" }] as const)
    .filter((option) => featureOpen(option.id === "status" ? "attendance.team.status" : "attendance.leave"));
  const asked: StatusView = new URLSearchParams(search).get("tab") === "leave" ? "leave" : "status";
  const shown = options.find((option) => option.id === asked)?.id ?? options[0]?.id;
  const go = (next: StatusView) => navigate(next === "leave" ? "/attendance?tab=leave" : "/attendance?tab=team&view=status");
  const inBars = useSectionTabs(options.map((option) => ({ key: option.id, label: option.label, Icon: option.id === "leave" ? PlaneTakeoff : UsersThree, selected: option.id === shown, onSelect: () => go(option.id) })));
  if (!shown) return <PartUnavailable part="attendance.team.status" />;
  return (
    <div className={inBars ? "w-full" : "mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6"}>
      <PageHeader title="Attendance" />
      {inBars || options.length < 2 ? null : <div className="mb-4"><Segmented label="Attendance pages" onChange={go} options={options} value={shown} /></div>}
      <div className="ds-card p-4 sm:p-5">{shown === "leave" ? <LeaveApplications /> : <WorkingStatus />}</div>
    </div>
  );
}
