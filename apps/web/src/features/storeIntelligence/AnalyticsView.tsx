import { useState } from "react";
import { hasPermission } from "@jewelos/core";
import { SI_PERIOD_LABEL, SI_PERIODS, siFilterKey, siFiltersFromQuery, siFiltersToQuery, siFreshnessText, siPeriodRange, siServerFilters, type SiFilters, type SiPeriod } from "@jewelos/core/salesScore/analytics";
import { fetchSiAnalytics, fetchSiOptions } from "@jewelos/data/recordingAnalytics";
import { useAuth } from "@/auth/AuthContext";
import { Pills } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { AnalyticsProvider, DrillDrawer, type Drill } from "./analyticsUi";
import { CoachingPage, CustomersPage, LeadershipPage, RankingsPage, SalesPage } from "./AnalyticsPages";
import { siPath, type InsightView } from "./routes";
import { EmptyState, ErrorState, PillSelect, SkeletonRows } from "./ui";
import { useLoad } from "./useLoad";
import { useRevisionQuery } from "./useRevisionQuery";

const LABEL: Readonly<Record<InsightView, string>> = { sales: "Sales", customers: "Clients", leadership: "Stores", coaching: "Training", rankings: "Ranking" };
const PAGE: Readonly<Record<InsightView, () => React.JSX.Element>> = { sales: SalesPage, coaching: CoachingPage, customers: CustomersPage, leadership: LeadershipPage, rankings: RankingsPage };

/** Reports and Team: looks at the same chats. One read serves the pages of a tab; a filter change reads again. */
export function AnalyticsView({ title, view, views, search, navigate }: { title: string; view: InsightView; views: readonly InsightView[]; search: string; navigate: (path: string) => void }) {
  const { access } = useAuth();
  const filters = siFiltersFromQuery(search); const server = siServerFilters(filters);
  const summary = useRevisionQuery(siFilterKey(filters), (signal) => fetchSiAnalytics(server, signal));
  const options = useLoad(fetchSiOptions, []);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [choosing, setChoosing] = useState(false);
  const go = (next: SiFilters) => navigate(siPath.insights(view, siFiltersToQuery(next)));
  const store = filters.branch_ids[0] ?? ""; const person = filters.employee_ids[0] ?? ""; const o = options.data;
  const people = (o?.employees ?? []).filter((item) => !store || item.branch_id === store);
  const Page = PAGE[view]; const data = summary.data; const note = data ? siFreshnessText(data) : null;
  const custom = choosing || filters.period === "custom";
  return <div className="space-y-4">
    <PageTitle>{title}</PageTitle>
    <Pills label={`${title} pages`} onChange={(value) => navigate(siPath.insights(value, siFiltersToQuery(filters)))} options={views.filter((value) => value !== "leadership" || value === view || !o || o.branches.length > 1).map((value) => ({ value, label: LABEL[value] }))} value={view} />
    <div className="flex flex-wrap items-center gap-2">
      <PillSelect label="Period" onChange={(value) => { const period = (value || "last_28") as SiPeriod; setChoosing(period === "custom"); if (period !== "custom") go({ ...filters, period, ...siPeriodRange(period) }); }} options={SI_PERIODS.map((value) => ({ value, label: SI_PERIOD_LABEL[value] }))} value={custom ? "custom" : filters.period} />
      {custom ? <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const from = String(form.get("from")); const to = String(form.get("to")); if (from && to && from <= to) go({ ...filters, period: "custom", from, to }); }}>
        <input aria-label="From" className="field w-auto" defaultValue={filters.from} name="from" required type="date" /><input aria-label="To" className="field w-auto" defaultValue={filters.to} name="to" required type="date" /><Button type="submit" variant="secondary">Show</Button></form> : null}
      {(o?.branches.length ?? 0) > 1 ? <PillSelect all="All stores" label="Store" onChange={(value) => go({ ...filters, branch_ids: value ? [value] : [], employee_ids: [] })} options={o!.branches.map(({ id, name }) => ({ value: id, label: name }))} value={store} /> : null}
      {people.length ? <PillSelect all="All associates" label="Associate" onChange={(value) => go({ ...filters, employee_ids: value ? [value] : [] })} options={people.map(({ id, name }) => ({ value: id, label: name }))} value={person} /> : null}
      {store || person ? <Button onClick={() => go({ ...filters, branch_ids: [], employee_ids: [] })} type="button" variant="ghost">Clear</Button> : null}
    </div>
    {note ? <p className="text-[13px] text-task-text-muted">{note}</p> : null}
    {summary.error && !data ? <ErrorState message={summary.error} onRetry={summary.reload} /> : !data ? <SkeletonRows label="Loading analytics" rows={5} />
      : !data.current.sessions ? <EmptyState action={hasPermission(access, "recording.capture") ? <Button onClick={() => navigate(siPath.record())} type="button">Start conversation</Button> : null} title="No chats in this period" />
      : <div aria-busy={summary.loading} className={cn("space-y-4 transition-opacity", summary.loading && "opacity-60")}>
        <AnalyticsProvider value={{ data, filters, multiStore: data.by_branch.length > 1, navigate, drill: setDrill, focus: (patch) => go({ ...filters, ...patch }) }}><Page /></AnalyticsProvider></div>}
    {drill ? <DrillDrawer navigate={navigate} onClose={() => setDrill(null)} request={{ ...drill, filters: { ...server, ...drill.filters } }} /> : null}
  </div>;
}
