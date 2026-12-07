import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { CRM_DASHBOARD_CARDS, CRM_DASHBOARD_PERIOD_LABELS, CRM_DASHBOARD_PERIODS, NOT_BOUGHT_AGE_BUCKETS, type CrmDashboardPeriod } from "@jewelos/core/crmWorkspace";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/customers/format";
import { CrmPageHeader, Drawer, Pager, Panel } from "@/features/customers/crmUi";
import { CRM_PAGE_SIZE, loadCrmDashboard, loadCrmDashboardDrill, type CrmBreakdownRow, type CrmDashboardFilters } from "./api";
import { LifecycleExtra, ReadState, VisitRows, useServerRead } from "./CrmShared";

type Drill = Readonly<{ key: string; label: string }>;

const CLIENT_CARDS = [
  { key: "unique_clients", label: "Unique clients" },
  { key: "new_clients", label: "New clients" },
  { key: "repeat_clients", label: "Repeat clients" },
] as const;

/**
 * The CRM Dashboard (owner brief 2026-12-07). Every figure is counted on the
 * server from walk-in visits (crm_dashboard) and each one opens the visits
 * behind it (crm_dashboard_drill), so a card and its list always agree.
 * Days are India days.
 */
export function CrmDashboardView({ navigate }: { navigate: (to: string) => void }) {
  const [period, setPeriod] = useState<CrmDashboardPeriod>("today");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState("");
  const [crm, setCrm] = useState("");
  const [salesperson, setSalesperson] = useState("");
  const [drill, setDrill] = useState<Drill | null>(null);
  const filters = useMemo<CrmDashboardFilters>(() => ({
    period,
    ...(period === "custom" ? { from, to } : {}),
    ...(branch ? { branches: [branch] } : {}),
    ...(crm ? { crm } : {}),
    ...(salesperson ? { salesperson } : {}),
  }), [period, from, to, branch, crm, salesperson]);
  const customReady = period !== "custom" || (from !== "" && to !== "");
  const read = useServerRead(() => customReady ? loadCrmDashboard(filters) : Promise.resolve(null), [JSON.stringify(filters), customReady]);
  const data = read.data;
  const totals = data?.totals ?? {};
  const life = data?.lifecycle;

  return (
    <div>
      <CrmPageHeader title="CRM dashboard" meta={data ? periodText(data.period.from, data.period.to) : "Walk-ins, purchases and Not Bought clients"}
        actions={<Button className="min-h-10" disabled={read.loading} onClick={read.reload} variant="secondary"><RefreshCw aria-hidden className={cn("h-4 w-4", read.loading && "animate-spin motion-reduce:animate-none")} />Refresh</Button>} />

      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))]">
        <label className="block"><span className="label">Period</span>
          <select className="field" onChange={(event) => setPeriod(event.target.value as CrmDashboardPeriod)} value={period}>
            {CRM_DASHBOARD_PERIODS.map((value) => <option key={value} value={value}>{CRM_DASHBOARD_PERIOD_LABELS[value]}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Store</span>
          <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
            <option value="">All stores</option>
            {(data?.options.branches ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">CRM</span>
          <select className="field" onChange={(event) => setCrm(event.target.value)} value={crm}>
            <option value="">Everyone</option>
            {keyOptions(data?.crms, crm)}
          </select>
        </label>
        <label className="block"><span className="label">Salesperson</span>
          <select className="field" onChange={(event) => setSalesperson(event.target.value)} value={salesperson}>
            <option value="">Everyone</option>
            {keyOptions(data?.salespeople, salesperson)}
          </select>
        </label>
        {period === "custom" ? (
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <label className="block"><span className="label">From</span><input className="field" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
            <label className="block"><span className="label">To</span><input className="field" min={from || undefined} onChange={(event) => setTo(event.target.value)} type="date" value={to} /></label>
          </div>
        ) : null}
      </div>

      {!customReady ? <p className="text-sm text-task-text-muted">Choose both dates.</p> : (
        <ReadState error={read.error} hasData={!!data} label="Loading the dashboard" loading={read.loading} onRetry={read.reload}>
          <section aria-label="Visits" className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {CRM_DASHBOARD_CARDS.filter((card) => card.key !== "unclassified" || (totals.unclassified ?? 0) > 0).map((card) => (
              <FigureButton key={card.key} label={card.label} onOpen={() => setDrill(card)} tone={card.key === "unclassified" ? "warning" : undefined} value={totals[card.key] ?? 0} />
            ))}
            {CLIENT_CARDS.map((card) => <FigureButton key={card.key} label={card.label} onOpen={() => setDrill(card)} value={totals[card.key] ?? 0} />)}
          </section>

          {life ? (
            <Panel className="mb-6" title="Not Bought lifecycle">
              <p className="mb-2 text-xs text-task-text-muted">Not Bought visits since {formatDate(life.from)}. Conversion is a later completed purchase by the same client in any store.</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                <FigureButton label="Open Not Bought today" onOpen={() => setDrill({ key: "open_today", label: "Open Not Bought today" })} value={life.open_today} />
                <FigureButton label="Converted clients" onOpen={() => setDrill({ key: "converted", label: "Converted from Not Bought" })} value={life.converted_clients} />
                <FigureButton hint={`${life.cohort_converted} of ${life.cohort_clients} clients`} label="Not Bought conversion" onOpen={() => setDrill({ key: "cohort", label: "Not Bought clients in the period" })} value={`${life.conversion_pct}%`} />
                <Figure label="Average days to convert" value={life.avg_days_to_convert} />
                <FigureButton label="Repeat buyers" onOpen={() => setDrill({ key: "repeat_buyers", label: "Repeat buyers" })} value={life.repeat_buyers} />
                <Figure label="Average days between purchases" value={life.avg_days_between} />
              </div>
              <h3 className="mb-1 mt-4 text-sm font-semibold text-task-text">Open Not Bought by age{" "}
                <button className="font-normal text-task-text-muted underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setDrill({ key: "open_total", label: "Open Not Bought" })} type="button">({life.open_total.toLocaleString("en-IN")} clients)</button>
              </h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {NOT_BOUGHT_AGE_BUCKETS.map((bucket) => (
                  <FigureButton key={bucket.key} label={bucket.label} onOpen={() => setDrill({ key: `age_${bucket.key}`, label: `Open Not Bought, ${bucket.label}` })} value={life.buckets[bucket.key]} />
                ))}
              </div>
            </Panel>
          ) : null}

          <div className="mb-6 grid gap-6 lg:grid-cols-2">
            <Breakdown rows={data?.branches ?? []} title="By store" />
            <Breakdown rows={data?.crms ?? []} title="By CRM" />
            <Breakdown rows={(data?.salespeople ?? []).slice(0, 15)} title="By salesperson" />
            <Panel title={data?.trend.by === "month" ? "By month" : "By day"}>
              {data && data.trend.rows.length ? (
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-task-text-muted"><th className="py-1 font-semibold">{data.trend.by === "month" ? "Month" : "Day"}</th><th className="py-1 text-right font-semibold">Walk-ins</th><th className="py-1 text-right font-semibold">Bought</th><th className="py-1 text-right font-semibold">Not bought</th></tr></thead>
                  <tbody>{[...data.trend.rows].reverse().slice(0, 31).map((row) => (
                    <tr className="border-t border-task-border" key={row.day}>
                      <td className="py-1.5">{data.trend.by === "month" ? new Date(`${row.day}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : formatDate(row.day)}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.walkins}</td><td className="py-1.5 text-right tabular-nums">{row.bought}</td><td className="py-1.5 text-right tabular-nums">{row.not_bought}</td>
                    </tr>))}
                  </tbody>
                </table>
              ) : <p className="py-2 text-sm text-task-text-muted">No visits in this period.</p>}
            </Panel>
          </div>

          <Panel title="Recent visits">
            <VisitRows empty="No visits in this period." navigate={navigate} rows={data?.recent ?? []} />
          </Panel>
        </ReadState>
      )}

      {drill ? <DrillDrawer drill={drill} filters={filters} navigate={navigate} onClose={() => setDrill(null)} /> : null}
    </div>
  );
}

function keyOptions(rows: readonly CrmBreakdownRow[] | undefined, current: string) {
  const list = (rows ?? []).filter((row) => row.key !== "none");
  const options = list.map((row) => <option key={row.key} value={row.key}>{row.label}</option>);
  // A chosen person with no visits in a new period stays selectable.
  if (current && !list.some((row) => row.key === current)) options.unshift(<option key={current} value={current}>Chosen person</option>);
  return options;
}

function periodText(from: string | null, to: string | null): string {
  if (!from && !to) return "All walk-in visits";
  if (from === to) return `Walk-ins on ${formatDate(from)}`;
  return `Walk-ins from ${formatDate(from)} to ${formatDate(to)}`;
}

function Figure({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-task-border px-3 py-2">
      <p className="truncate text-xs text-task-text-muted">{label}</p>
      <p className="text-xl font-semibold tabular-nums text-task-text">{typeof value === "number" ? value.toLocaleString("en-IN") : value}</p>
      {hint ? <p className="truncate text-xs text-task-text-muted">{hint}</p> : null}
    </div>
  );
}

function FigureButton({ label, value, hint, onOpen, tone }: { label: string; value: number | string; hint?: string; onOpen: () => void; tone?: "warning" | undefined }) {
  return (
    <button aria-label={`${label}: ${typeof value === "number" ? value.toLocaleString("en-IN") : value}. Show the list`} className={cn(
      "min-w-0 rounded-lg border px-3 py-2 text-left transition-colors hover:border-gold/60 hover:bg-gold/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
      tone === "warning" ? "border-warning/50" : "border-task-border",
    )} onClick={onOpen} type="button">
      <span className="block truncate text-xs text-task-text-muted">{label}</span>
      <span className="block text-xl font-semibold tabular-nums text-task-text">{typeof value === "number" ? value.toLocaleString("en-IN") : value}</span>
      {hint ? <span className="block truncate text-xs text-task-text-muted">{hint}</span> : null}
    </button>
  );
}

function Breakdown({ title, rows }: { title: string; rows: readonly CrmBreakdownRow[] }) {
  return (
    <Panel count={rows.length} title={title}>
      {rows.length ? (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-task-text-muted"><th className="py-1 font-semibold">Name</th><th className="py-1 text-right font-semibold">Walk-ins</th><th className="py-1 text-right font-semibold">Bought</th><th className="py-1 text-right font-semibold">Not bought</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr className="border-t border-task-border" key={row.key}>
              <td className="max-w-[12rem] truncate py-1.5">{row.label}</td>
              <td className="py-1.5 text-right tabular-nums">{row.walkins}</td><td className="py-1.5 text-right tabular-nums">{row.bought}</td><td className="py-1.5 text-right tabular-nums">{row.not_bought}</td>
            </tr>))}
          </tbody>
        </table>
      ) : <p className="py-2 text-sm text-task-text-muted">No visits in this period.</p>}
    </Panel>
  );
}

function DrillDrawer({ drill, filters, navigate, onClose }: { drill: Drill; filters: CrmDashboardFilters; navigate: (to: string) => void; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const read = useServerRead(() => loadCrmDashboardDrill(filters, drill.key, page), [drill.key, page, JSON.stringify(filters)]);
  return (
    <Drawer description={read.data ? `${read.data.total.toLocaleString("en-IN")} in all` : undefined} onClose={onClose} title={drill.label} width="xl">
      <ReadState error={read.error} hasData={!!read.data} label="Loading the list" loading={read.loading} onRetry={read.reload}>
        <VisitRows empty="Nothing here." extra={(row) => <LifecycleExtra row={row} />} navigate={(to) => { onClose(); navigate(to); }} rows={read.data?.rows ?? []} />
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
    </Drawer>
  );
}
