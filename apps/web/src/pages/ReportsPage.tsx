import { Suspense, useEffect, useState } from "react";
import { hasPermission } from "@jewelos/core";
import { fetchSupervisionOptions } from "@jewelos/data/analytics/index";
import { useAuth } from "@/auth/AuthContext";
import { Pills } from "@/components/kit";
import { PageTitle, useSectionTabs } from "@/components/shell/sectionChrome";
import { ReportFigures } from "@/features/reports/ReportFigures";
import { ReportsView } from "@/features/reports/ReportsView";
import { allowedReportTabs, reportSectionTabs, reportTabOf, TAB_REPORTS, type ReportSources, type ReportTab } from "@/features/reports/reportTabs";
import { reportViewOf, type ReportView } from "@/features/reports/reportViews";
import { PartUnavailable, useFeatureOpen, useOpenTab } from "@/lib/features";
import { pushPage } from "@/lib/backStack";
import { lazyPage } from "@/lib/lazyPage";

const PerformanceDashboard = lazyPage("em-report", () => import("@/features/analytics/performance/PerformanceDashboard").then((module) => ({ default: module.PerformanceDashboard })));
const ManagementDashboard = lazyPage("dashboard-insights", () => import("@/features/analytics/insights/ManagementDashboard").then((module) => ({ default: module.ManagementDashboard })));
const SupervisionDashboard = lazyPage("dashboard-supervision", () => import("@/features/analytics/supervision/SupervisionDashboard").then((module) => ({ default: module.SupervisionDashboard })));

const VIEWS: readonly ReportTab[] = ["em", "insights", "supervision"];
const isView = (tab: ReportTab): tab is ReportView => VIEWS.includes(tab);
const VIEW_LABEL: Readonly<Record<ReportView, string>> = { em: "EM report", insights: "Management insights", supervision: "Supervision" };

/**
 * Whether to offer Supervision. Viewers of all supervision always see it; anyone else sees it when the server says
 * they coordinate work, asked after the first screen so it never delays it. Presentation only: the server scopes
 * every supervision read.
 */
function useSupervision(asked: boolean): boolean {
  const { access } = useAuth();
  const all = !!access && hasPermission(access, "supervision.view_all");
  const [coordinator, setCoordinator] = useState(false);
  useEffect(() => {
    if (all) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { fetchSupervisionOptions(controller.signal).then((options) => setCoordinator(options.isCoordinator)).catch(() => undefined); }, 1500);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [all]);
  return all || coordinator || asked;
}

function View({ view }: Readonly<{ view: ReportView }>) {
  return (
    <Suspense fallback={<div aria-label={`Loading ${VIEW_LABEL[view]}`} className="skeleton h-64 rounded-2xl" role="status" />}>
      {view === "em" ? <PerformanceDashboard mode="em" /> : view === "supervision" ? <SupervisionDashboard />
        : <div className="[&>section]:m-0 [&>section]:min-h-0 [&>section]:bg-transparent [&>section]:p-0 sm:[&>section]:m-0 sm:[&>section]:p-0"><ManagementDashboard /></div>}
    </Suspense>
  );
}

/** The EM report as a list to export. Closed until asked for: the report above already has the figures and the filters, and this starts from the same ones. */
function EmExport({ only }: Readonly<{ only: readonly string[] }>) {
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.search).has("report"));
  return open ? <ReportsView keepAddress only={only} />
    : <button className="inline-flex min-h-11 items-center gap-2 rounded-full bg-task-bg px-4 text-sm font-semibold ring-1 ring-inset ring-task-border" onClick={() => setOpen(true)} type="button">Export as a list</button>;
}

/** Every report in one place (owner 2026-12-23): an overview, the EM report, insights, supervision, one tab per kind of work and Query Studio. */
export function ReportsPage({ navigate, sources }: Readonly<{ navigate: (path: string) => void; sources: ReportSources }>) {
  const { access, profile } = useAuth();
  const featureOpen = useFeatureOpen();
  const supervision = useSupervision(reportViewOf(window.location.search) === "supervision");
  const allowed = allowedReportTabs(profile!.user_role, access, sources, supervision, featureOpen);
  const [tab, setTab] = useState<ReportTab>(() => reportTabOf(window.location.search, allowed));
  useEffect(() => {
    const back = () => setTab(reportTabOf(window.location.search, allowed));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [allowed.join()]);
  const choose = (next: ReportTab) => {
    if (next === tab) return;
    pushPage(`${window.location.pathname}?${isView(next) ? "view" : "tab"}=${next}`);
    setTab(next);
  };
  // A tab switched off in Developer Mode gives way to the first open one.
  useOpenTab(tab, allowed, setTab);
  const inFrame = useSectionTabs(reportSectionTabs(allowed, tab, sources.queryStudio, choose, navigate));
  if (!allowed.length && !sources.queryStudio) return <PartUnavailable part="reports.overview" />;
  const catalogue = TAB_REPORTS[tab];
  // Without the frame (Focus) the catalogue keeps its own categories, beside the views that came from Home.
  if (!inFrame) {
    const views = allowed.filter(isView);
    return (
      <div className="space-y-4 text-task-text">
        {views.length ? <Pills label="Reports" onChange={(value) => choose(value as ReportTab)} options={[{ value: "overview", label: "Reports" }, ...views.map((id) => ({ value: id as ReportTab, label: VIEW_LABEL[id] }))]} value={isView(tab) ? tab : "overview"} /> : null}
        {isView(tab) ? <View view={tab} /> : <ReportsView />}
        {tab === "em" ? <EmExport only={catalogue} /> : null}
      </div>
    );
  }
  return (
    <div className="space-y-4 text-task-text">
      {tab === "em" ? null : <PageTitle>Reports</PageTitle>}
      {isView(tab) ? <View view={tab} /> : <ReportFigures key={tab === "overview" ? "overview" : `figures-${tab}`} onTab={choose} sources={sources} tab={tab} />}
      {tab === "em" ? catalogue.length ? <EmExport only={catalogue} /> : null : catalogue.length || !allowed.length ? <ReportsView key={tab} only={catalogue} /> : null}
    </div>
  );
}
