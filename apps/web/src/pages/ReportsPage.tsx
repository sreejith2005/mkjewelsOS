import { useEffect, useState } from "react";
import { useAuth } from "@/auth/AuthContext";
import { PageTitle, useSectionTabs } from "@/components/shell/sectionChrome";
import { ReportFigures } from "@/features/reports/ReportFigures";
import { ReportsView } from "@/features/reports/ReportsView";
import { allowedReportTabs, reportSectionTabs, reportTabOf, TAB_REPORTS, type ReportSources, type ReportTab } from "@/features/reports/reportTabs";
import { pushPage } from "@/lib/backStack";

/** Reports: an overview, one tab per kind of work (its figures, then its reports) and Query Studio. */
export function ReportsPage({ navigate, sources }: Readonly<{ navigate: (path: string) => void; sources: ReportSources }>) {
  const { access, profile } = useAuth();
  const allowed = allowedReportTabs(profile!.user_role, access, sources);
  const [tab, setTab] = useState<ReportTab>(() => reportTabOf(window.location.search, allowed));
  useEffect(() => {
    const back = () => setTab(reportTabOf(window.location.search, allowed));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [allowed.join()]);
  const choose = (next: ReportTab) => {
    if (next === tab) return;
    pushPage(`${window.location.pathname}?tab=${next}`);
    setTab(next);
  };
  const inFrame = useSectionTabs(reportSectionTabs(allowed, tab, sources.queryStudio, choose, navigate));
  // Without the frame (Focus) the catalogue keeps its own categories.
  if (!inFrame) return <ReportsView />;
  const reports = TAB_REPORTS[tab];
  return (
    <div className="space-y-4 text-task-text">
      <PageTitle>Reports</PageTitle>
      <ReportFigures key={tab === "overview" ? "overview" : `figures-${tab}`} onTab={choose} sources={sources} tab={tab} />
      {reports.length || !allowed.length ? <ReportsView key={tab} only={reports} /> : null}
    </div>
  );
}
