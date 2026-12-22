import { CalendarCheck } from "@/components/icons";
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

export type AttendanceTab = "today" | "days" | "requests" | "leave" | "team" | "salary" | "setup";
const TABS: readonly AttendanceTab[] = ["today", "days", "requests", "leave", "team", "salary", "setup"];

export function attendanceTab(search: string): AttendanceTab {
  const tab = new URLSearchParams(search).get("tab");
  return TABS.includes(tab as AttendanceTab) ? tab as AttendanceTab : "today";
}

/** The Attendance section (migration 0587). Every read and change is checked by the database. */
export function AttendancePage({ search, navigate, company }: Readonly<{ search: string; navigate: (to: string) => void; company: string }>) {
  const state = useAttendanceLoad(() => loadAttendanceHome(), "home");
  const requested = attendanceTab(search);
  if (state.error && !state.data) return <div className="p-4"><ErrorPanel message={/could not find the function/i.test(state.error) ? "Attendance needs the latest database update (0587). Ask the person who runs JewelOS updates to apply it." : state.error} onRetry={() => void state.reload()} /></div>;
  if (!state.data) return <div className="p-4"><SkeletonRows label="Loading Attendance" rows={6} /></div>;
  const home = state.data;
  const allowed = (tab: AttendanceTab) => tab === "team" ? home.can.view_team : tab === "setup" ? home.can.manage : true;
  const tab = allowed(requested) ? requested : "today";
  const go = (next: AttendanceTab) => navigate(next === "today" ? "/attendance" : `/attendance?tab=${next}`);
  const changed = () => void state.reload();
  const options = [
    { id: "today" as const, label: "Home" },
    { id: "days" as const, label: "My attendance" },
    { id: "requests" as const, label: "Requests", badge: home.can.review ? home.pending_review : home.pending_mine },
    { id: "leave" as const, label: "Leave" },
    ...(home.can.view_team ? [{ id: "team" as const, label: "Team" }] : []),
    { id: "salary" as const, label: "Salary" },
    ...(home.can.manage ? [{ id: "setup" as const, label: "Setup" }] : []),
  ];
  return (
    <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
      <PageHeader eyebrow="Team" icon={CalendarCheck} title="Attendance" />
      <div className="mb-4"><Segmented label="Attendance pages" onChange={go} options={options} value={tab} /></div>
      {tab === "today" ? <Today home={home} onChanged={changed} onGo={go} />
        : tab === "days" ? <MyDays onRequested={changed} userId={null} />
        : tab === "requests" ? <Requests home={home} onChanged={changed} />
        : tab === "leave" ? <div className="rounded-[1.375rem] border border-task-border bg-task-bg p-3 sm:p-5"><LeaveApplications /></div>
        : tab === "team" ? <Team />
        : tab === "salary" ? <Salary company={company} payroll={home.can.payroll} />
        : <Setup payroll={home.can.payroll} />}
    </div>
  );
}
