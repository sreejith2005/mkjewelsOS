import { CalendarCheck, ClipboardList, ClockUser, PhoneCall, SquaresFour, TerminalSquare, UsersThree, Workflow, type IconType } from "@/components/icons";
import type { SectionTab } from "@/components/shell/sectionChrome";
import { QUERY_STUDIO_PATH, businessReports, hasPermission, type AccessContext, type UserRole } from "@jewelos/core";

/** What the figures of Reports may be read from, for this person: their sections and permissions (App.tsx). */
export type ReportSources = Readonly<{ tasks: "team" | "me" | null; attendance: boolean; calls: "team" | "me" | null; crmV1: boolean; crmV2: boolean; queryStudio: boolean }>;
export type ReportTab = "overview" | "tasks" | "attendance" | "crm" | "calls" | "fms" | "forms";

/** Which reports of the catalogue each tab holds. */
export const TAB_REPORTS: Readonly<Record<ReportTab, readonly string[]>> = {
  overview: [], tasks: ["employee_task_performance", "work_register"], attendance: ["people_availability"], crm: [], calls: [],
  fms: ["fms_workflow_summary", "fms_stage_visits", "fms_stage_performance"], forms: ["form_answers"],
};
const TABS: readonly Readonly<{ id: ReportTab; label: string; Icon: IconType; phoneOrder: number }>[] = [
  { id: "overview", label: "Overview", Icon: SquaresFour, phoneOrder: 0 }, { id: "tasks", label: "Tasks", Icon: CalendarCheck, phoneOrder: 1 },
  { id: "attendance", label: "Attendance", Icon: ClockUser, phoneOrder: 2 }, { id: "crm", label: "CRM", Icon: UsersThree, phoneOrder: 3 },
  { id: "calls", label: "Calls", Icon: PhoneCall, phoneOrder: 5 }, { id: "fms", label: "FMS", Icon: Workflow, phoneOrder: 6 }, { id: "forms", label: "Forms", Icon: ClipboardList, phoneOrder: 7 },
];

/** `open`: Developer Mode's parts (reports.<tab>, 0607); a tab switched off there is left out. */
export function allowedReportTabs(role: UserRole, access: AccessContext | null, sources: ReportSources, open: (part: string) => boolean = () => true): ReportTab[] {
  const reports = new Set(businessReports(role, (key) => hasPermission(access, key)).map((item) => item.key as string));
  const figures: Readonly<Record<ReportTab, boolean>> = {
    overview: !!sources.tasks || sources.attendance || !!sources.calls || sources.crmV1 || sources.crmV2,
    tasks: !!sources.tasks, attendance: sources.attendance, crm: sources.crmV1 || sources.crmV2, calls: !!sources.calls, fms: false, forms: false,
  };
  return TABS.map((tab) => tab.id).filter((id) => (figures[id] || TAB_REPORTS[id].some((key) => reports.has(key))) && open(`reports.${id}`));
}

/** The tab an address asks for: ?tab=, or the tab that holds its ?report=. */
export function reportTabOf(search: string, allowed: readonly ReportTab[]): ReportTab {
  const params = new URLSearchParams(search);
  const report = params.get("report");
  const asked = report ? (Object.keys(TAB_REPORTS) as ReportTab[]).find((id) => TAB_REPORTS[id].includes(report)) : params.get("tab") as ReportTab | null;
  return allowed.find((id) => id === asked) ?? allowed[0] ?? "overview";
}

export function reportSectionTabs(allowed: readonly ReportTab[], current: ReportTab | "query_studio", queryStudio: boolean, choose: (tab: ReportTab) => void, navigate: (path: string) => void): SectionTab[] {
  return [
    ...TABS.filter((tab) => allowed.includes(tab.id)).map((tab) => ({ key: tab.id, label: tab.label, Icon: tab.Icon, phoneOrder: tab.phoneOrder, selected: tab.id === current, onSelect: () => choose(tab.id) })),
    ...(queryStudio ? [{ key: "query_studio", label: "Query Studio", Icon: TerminalSquare, phoneOrder: 8, selected: current === "query_studio", onSelect: () => navigate(QUERY_STUDIO_PATH) }] : []),
  ];
}
