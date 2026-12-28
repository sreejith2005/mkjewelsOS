import { PageTitle } from "@/components/shell/sectionChrome";
import { NewWalkinButton } from "./CrmV2Frame";
import { Suspense, useState } from "react";
import {
  AlertTriangle, Hammer, PackageCheck, PackageOpen, RefreshCw, RotateCcw, ShoppingBag, Sparkles, TrendingUp, Users, UserX, Wrench, type LucideIcon,
} from "@/components/icons";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import type { CrmFilterList } from "@jewelos/core/crmAnalytics";
import { loadCrmAnalytics, loadCrmAnalyticsOptions, type CrmFilterOptions } from "@jewelos/data/customers/crmAnalytics";
import { Button } from "@/components/ui";
import { lazyPage } from "@/lib/lazyPage";
import { cn } from "@/lib/utils";
import { loadCrmDashboard, type CrmBreakdownRow, type CrmDashboard } from "@/features/crm/api";
import { LegendRow, RankRow, ShareRing, SplitBar, share, type TrendPoint } from "@/features/crm/CrmCharts";
import {
  Card, ClientsCard, DrillDrawer, NotBoughtCard, TrendCard, monthEnd, nf, outcomeParts, periodText, trendPoints, type Breakdown, type Drill,
} from "@/features/crm/crmDashboardParts";
import { ReadState, useServerRead } from "@/features/crm/CrmShared";
import { VisitRows } from "@/features/crm/VisitRows";
import { Segmented, SkeletonRows } from "@/features/customers/crmUi";
import type { AnalyticsTab } from "./CrmV2Analytics";
import { FilterCard, useCrmV2Filters } from "./CrmV2Filters";

// The marketing and performance views, loaded when one is opened.
const CrmV2Analytics = lazyPage("crm-v2-analytics", () => import("./CrmV2Analytics").then((module) => ({ default: module.CrmV2Analytics })));

type Tone = "gold" | "success" | "danger" | "plain";
/** The old CRM's nine totals, in its order, and new clients. Each opens the visits it counts. */
const TOTALS: readonly Readonly<{ key: string; label: string; Icon: LucideIcon; tone: Tone }>[] = [
  { key: "walkins", label: "Total Walk-ins", Icon: Users, tone: "gold" },
  { key: "bought", label: "Bought", Icon: ShoppingBag, tone: "success" },
  { key: "not_bought", label: "Not Bought", Icon: UserX, tone: "danger" },
  { key: "new_clients", label: "New Clients", Icon: Sparkles, tone: "gold" },
  { key: "order_placed", label: "Order Placed", Icon: PackageOpen, tone: "plain" },
  { key: "order_pickup", label: "Order Pickup", Icon: PackageCheck, tone: "plain" },
  { key: "repair_placed", label: "Repair Placed", Icon: Hammer, tone: "plain" },
  { key: "repair_pickup", label: "Repair Pickup", Icon: Wrench, tone: "plain" },
  { key: "upsale", label: "Upsale", Icon: TrendingUp, tone: "plain" },
  { key: "product_return", label: "Product Return", Icon: RotateCcw, tone: "plain" },
];
const TONES: Readonly<Record<Tone, string>> = {
  gold: "bg-tint-gold text-tint-gold-ink", success: "bg-tint-green text-tint-green-ink", danger: "bg-tint-rose text-tint-rose-ink", plain: "bg-task-muted text-task-text-muted",
};
const STATUSES = TOTALS.filter((item) => item.key !== "walkins" && item.key !== "new_clients");
const BREAKDOWNS: readonly Readonly<{ kind: Breakdown; title: string }>[] = [
  { kind: "branches", title: "Branch Breakdown" }, { kind: "crms", title: "CRM Breakdown" }, { kind: "salespeople", title: "Salesperson Breakdown" },
];
const ROWS_SHOWN = 8;

type Tab = "overview" | AnalyticsTab;
const TABS: readonly Readonly<{ value: Tab; label: string }>[] = [
  { value: "overview", label: "Overview" }, { value: "performance", label: "CRM Performance" }, { value: "clients", label: "Clients & Walk-ins" },
  { value: "sources", label: "Sources & Places" }, { value: "products", label: "Products & Reasons" }, { value: "referrals", label: "Referrals & Family" },
];
const BREAKDOWN_LIST: Readonly<Record<Breakdown, CrmFilterList>> = { branches: "branches", crms: "crms", salespeople: "salespeople" };

/**
 * CRM V2's dashboard. Overview (owner 2026-12-15) is the old CRM's dashboard: its totals, walk-in trend, status
 * distribution, breakdowns and recent visits, with the Not Bought follow-up (crm_dashboard). The other tabs
 * (owner brief 2026-12-16, migration 0565) are CRM performance and the marketing analytics (crm_v2_analytics).
 * One set of filters for all of them, kept when the tab changes; only the open tab's read runs. It counts CRM V2
 * visits only while CRM V2 is isolated (customer.crm_visits, migration 0560).
 */
export function CrmV2Dashboard({ navigate, walkin = null }: { navigate: (to: string) => void; walkin?: Readonly<{ canRegister: boolean; onNew: () => void }> | null }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [drill, setDrill] = useState<Drill | null>(null);
  const filters = useCrmV2Filters();
  const { server, ready } = filters;
  const overview = tab === "overview";
  const main = useServerRead(() => ready && overview ? loadCrmDashboard(server) : Promise.resolve(null), [JSON.stringify(server), ready, overview]);
  const analytics = useServerRead(() => ready && !overview ? loadCrmAnalytics(server) : Promise.resolve(null), [JSON.stringify(server), ready, overview]);
  const choices = useServerRead(loadCrmAnalyticsOptions, []);
  const read = overview ? main : analytics;
  // Without migration 0565 the stores and people of the dashboard itself are offered, as before.
  const counted = (rows: readonly CrmBreakdownRow[]) => rows.filter((row) => row.key !== "none").map((row) => ({ value: row.key, label: row.label, count: row.walkins }));
  const options: CrmFilterOptions = choices.data ?? (main.data ? {
    branches: main.data.options.branches.map((item) => ({ value: item.id, label: item.name, count: main.data?.branches.find((row) => row.key === item.id)?.walkins ?? 0 })),
    crms: counted(main.data.crms), salespeople: counted(main.data.salespeople),
  } : {});
  const period = read.data?.period;
  const pickPeriod = (point: TrendPoint) => filters.setRange(point.key, main.data?.trend.by === "month" ? monthEnd(point.key) : point.key);
  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <PageTitle>Dashboard</PageTitle>
          <p className="text-sm font-bold text-task-text sm:text-base">{period ? periodText({ period }) : "Walk-ins, purchases, marketing and CRM performance"}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button aria-label="Refresh" className="min-h-11 rounded-full" disabled={read.loading} onClick={() => { read.reload(); choices.reload(); }} type="button" variant="secondary"><RefreshCw aria-hidden className={cn("h-4 w-4", read.loading && "animate-spin motion-reduce:animate-none")} /><span className="hidden sm:inline">Refresh</span></Button>
          {walkin ? <NewWalkinButton canRegister={walkin.canRegister} onClick={walkin.onNew} /> : null}
        </div>
      </header>
      <Segmented className="flex w-full" historyKey="crm-dashboard" label="Dashboard views" onChange={setTab} options={TABS} value={tab} />
      <FilterCard filters={filters} many={!!choices.data} options={options} />

      {!ready ? <p className="text-sm text-task-text-muted">Choose both dates.</p> : (
        <ReadState error={read.error} hasData={!!read.data} label="Loading the dashboard" loading={read.loading} onRetry={read.reload}>
          {overview && main.data ? (
            <Body data={main.data} navigate={navigate} onOpen={(key, label) => setDrill({ key, label })} onPick={(kind, row) => filters.pick(BREAKDOWN_LIST[kind], row.key, row.label)} onPickPeriod={pickPeriod}
              picked={(kind, key) => (filters.state.lists[BREAKDOWN_LIST[kind]] ?? []).includes(key)} />
          ) : !overview && analytics.data ? (
            <Suspense fallback={<SkeletonRows label="Loading the report" rows={6} />}><CrmV2Analytics data={analytics.data} filters={server} navigate={navigate} pick={filters.pick} tab={tab} /></Suspense>
          ) : null}
        </ReadState>
      )}
      {drill ? <DrillDrawer drill={drill} filters={server} navigate={navigate} onClose={() => setDrill(null)} statusLabel={visitResultLabel} /> : null}
    </div>
  );
}

function Body({ data, navigate, onOpen, onPick, onPickPeriod, picked }: {
  data: CrmDashboard; navigate: (to: string) => void; onOpen: (key: string, label: string) => void;
  onPick: (kind: Breakdown, row: CrmBreakdownRow) => void; onPickPeriod: (point: TrendPoint) => void; picked: (kind: Breakdown, key: string) => boolean;
}) {
  const t = data.totals;
  const walkins = t.walkins ?? 0, bought = t.bought ?? 0, decided = bought + (t.not_bought ?? 0);
  const outcomes = outcomeParts(data, onOpen);
  return (
    <div className="space-y-4">
      {(t.unclassified ?? 0) > 0 ? (
        <button className="flex w-full items-center gap-3 rounded-2xl bg-tint-amber px-4 py-3 text-left text-sm text-tint-amber-ink" onClick={() => onOpen("unclassified", "Visits with an unknown status")} type="button">
          <AlertTriangle aria-hidden className="h-5 w-5 shrink-0" />
          <span><span className="font-semibold">{nf(t.unclassified ?? 0)} visits have a status the dashboard does not know</span>, so they count only as walk-ins. Show them</span>
        </button>
      ) : null}

      <ul aria-label="Totals" className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-5">
        {TOTALS.map(({ key, label, Icon, tone }) => (
          <li key={key}>
            <button className="flex h-full min-h-20 w-full items-center gap-3 ds-card p-3 text-left transition-shadow hover:shadow-lift focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none sm:p-4" onClick={() => onOpen(key, label)} type="button">
              <span className={cn("hidden size-10 shrink-0 place-items-center rounded-xl min-[400px]:grid md:hidden xl:grid", TONES[tone])}><Icon aria-hidden className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-task-text-muted">{label}</span>
                <span className="block text-2xl font-semibold tabular-nums leading-tight text-task-text">{nf(t[key] ?? 0)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {walkins ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <TrendCard by={data.trend.by} items={outcomes} onPick={onPickPeriod} points={trendPoints(data)} />
            <Card info="Out of all walk-ins. A visit can count in more than one; press a status to see its visits" title="Walk-in Status Distribution">
              <StatusBars onOpen={onOpen} totals={t} walkins={walkins} />
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card info="Of the visits with a bought / not bought answer" title="How visits ended">
              <div className="flex flex-wrap items-center gap-5">
                <ShareRing label="bought" percent={share(bought, decided)} size={120} />
                <div className="min-w-40 flex-1 space-y-2">
                  <SplitBar label="How the visits ended" parts={outcomes} />
                  <LegendRow items={outcomes} />
                  <p className="text-xs text-task-text-muted">{decided ? `${nf(bought)} of ${nf(decided)} ended in a purchase.` : "No visit here has that answer yet."}</p>
                </div>
              </div>
            </Card>
            <ClientsCard newClients={t.new_clients ?? 0} onOpen={onOpen} repeatClients={t.repeat_clients ?? 0} />
          </div>
        </>
      ) : (
        <div className="rounded-2xl border border-dashed border-task-border px-6 py-10 text-center">
          <Users aria-hidden className="mx-auto h-10 w-10 text-task-text-muted" />
          <p className="mt-3 text-base font-semibold text-task-text">No walk-ins in this period</p>
          <p className="mt-1 text-sm text-task-text-muted">Choose a longer period, or remove a filter.</p>
        </div>
      )}

      {data.lifecycle ? <NotBoughtCard life={data.lifecycle} onOpen={onOpen} /> : null}

      {walkins ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2 lg:[&>:last-child]:col-span-2 xl:grid-cols-3 xl:[&>:last-child]:col-span-1">
            {BREAKDOWNS.map(({ kind, title }) => {
              const rows = data[kind].slice(0, ROWS_SHOWN);
              const max = Math.max(1, ...rows.map((row) => row.walkins));
              return (
                <Card key={kind} title={title}>
                  <ul className="-mx-3 space-y-0.5">
                    {rows.map((row) => (
                      <li key={row.key}><RankRow active={picked(kind, row.key)} bought={row.bought} label={row.label} max={max} notBought={row.not_bought} onPick={row.key === "none" ? undefined : () => onPick(kind, row)} walkins={row.walkins} /></li>
                    ))}
                  </ul>
                  {data[kind].length > rows.length ? <p className="mt-2 text-xs text-task-text-muted">The {ROWS_SHOWN} with the most walk-ins, of {data[kind].length}.</p> : null}
                </Card>
              );
            })}
          </div>
          <Card title="Recent Visits">
            <VisitRows empty="No visits in this period." navigate={navigate} rows={data.recent} statusLabel={visitResultLabel} />
          </Card>
        </>
      ) : null}
    </div>
  );
}

/** One bar per status, in a fixed order on one scale (all walk-ins), each with its number and share. */
function StatusBars({ totals, walkins, onOpen }: { totals: CrmDashboard["totals"]; walkins: number; onOpen: (key: string, label: string) => void }) {
  return (
    <ul className="-mx-2 space-y-0.5">
      {STATUSES.map(({ key, label }) => {
        const value = totals[key] ?? 0;
        return (
          <li key={key}>
            <button aria-label={`${label}: ${value}, ${share(value, walkins)}% of walk-ins. Show the list`} className="grid min-h-11 w-full grid-cols-[6.75rem_minmax(0,1fr)_4.75rem] items-center gap-2 rounded-lg px-2 py-1.5 sm:min-h-0 text-left text-sm hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen(key, label)} title={`${label}: ${nf(value)} of ${nf(walkins)} walk-ins`} type="button">
              <span className="truncate text-task-text">{label}</span>
              <span aria-hidden className="h-3 overflow-hidden rounded-full bg-task-muted">{value ? <span className="block h-full min-w-1 rounded-full bg-gold" style={{ width: `${(value / walkins) * 100}%` }} /> : null}</span>
              <span className="text-right tabular-nums text-task-text"><span className="font-semibold">{nf(value)}</span> <span className="text-xs text-task-text-muted">{share(value, walkins)}%</span></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
