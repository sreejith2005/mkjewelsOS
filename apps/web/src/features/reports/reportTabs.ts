import { BarChart3, CalendarCheck, ClipboardList, ClockUser, Eye, PhoneCall, PieChart, SquaresFour, TerminalSquare, UsersThree, Workflow, type IconType } from "@/components/icons";
import type { SectionTab } from "@/components/shell/sectionChrome";
import { QUERY_STUDIO_PATH, businessReports, hasPermission, type AccessContext, type UserRole } from "@jewelos/core";
import { reportViewOf, type ReportView } from "./reportViews";

/** What the figures of Reports may be read from, for this person: their sections and permissions (App.tsx). */
export type ReportSources = Readonly<{ tasks: "team" | "me" | null; attendance: boolean; calls: "team" | "me" | null; crmV1: boolean; crmV2: boolean; queryStudio: boolean; /** The Dashboard section, whose Management insights are here since 2026-12-23. */ insights: boolean }>;
export type ReportTab = "overview" | ReportView | "tasks" | "attendance" | "crm" | "calls" | "fms" | "forms";

/** Which reports of the catalogue each tab holds. */
export const TAB_REPORTS: Readonly<Record<ReportTab, readonly string[]>> = {
  overview: [], em: ["employee_task_performance"], insights: [], supervision: [], tasks: ["work_register"], attendance: ["people_availability"], crm: [], calls: [],
  fms: ["fms_workflow_summary", "fms_stage_visits", "fms_stage_performance"], forms: ["form_answers"],
};
const TABS: readonly Readonly<{ id: ReportTab; label: string; Icon: IconType; phoneOrder: number }>[] = [
  { id: "overview", label: "Overview", Icon: SquaresFour, phoneOrder: 0 }, { id: "em", label: "EM report", Icon: BarChart3, phoneOrder: 0.5 },
  { id: "insights", label: "Management insights", Icon: PieChart, phoneOrder: 6.5 }, { id: "supervision", label: "Supervision", Icon: Eye, phoneOrder: 6.6 },
  { id: "tasks", label: "Tasks", Icon: CalendarCheck, phoneOrder: 1 },
  { id: "attendance", label: "Attendance", Icon: ClockUser, phoneOrder: 2 }, { id: "crm", label: "CRM", Icon: UsersThree, phoneOrder: 3 },
  { id: "calls", label: "Calls", Icon: PhoneCall, phoneOrder: 5 }, { id: "fms", label: "FMS", Icon: Workflow, phoneOrder: 6 }, { id: "forms", label: "Forms", Icon: ClipboardList, phoneOrder: 7 },
];

/** `open`: Developer Mode's parts (reports.<tab>, 0608); a tab switched off there is left out. */
export function allowedReportTabs(role: UserRole, access: AccessContext | null, sources: ReportSources, /** Coordinates someone's work, or may see every coordinator. */ supervision = false, open: (part: string) => boolean = () => true): ReportTab[] {
  const reports = new Set(businessReports(role, (key) => hasPermission(access, key)).map((item) => item.key as string));
  const figures: Readonly<Record<ReportTab, boolean>> = {
    overview: !!sources.tasks || sources.attendance || !!sources.calls || sources.crmV1 || sources.crmV2,
    em: sources.tasks === "team", insights: sources.insights, supervision, tasks: !!sources.tasks, attendance: sources.attendance, crm: sources.crmV1 || sources.crmV2, calls: !!sources.calls, fms: false, forms: false,
  };
  return TABS.map((tab) => tab.id).filter((id) => (figures[id] || TAB_REPORTS[id].some((key) => reports.has(key))) && open(`reports.${id}`));
}

/** The tab an address asks for: ?tab=, or the tab that holds its ?report=. */
export function reportTabOf(search: string, allowed: readonly ReportTab[]): ReportTab {
  const view = reportViewOf(search);
  if (view) return allowed.find((id) => id === view) ?? allowed[0] ?? "overview";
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
