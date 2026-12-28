import { InfoNote } from "@/components/InfoNote";
import { useMemo, useState, type ReactNode } from "react";
import { Clock3, Hourglass, Repeat2, Sparkles, UserCheck, UserPlus, type LucideIcon } from "@/components/icons";
import { CRM_DASHBOARD_PERIOD_LABELS, NOT_BOUGHT_AGE_BUCKETS, type CrmDashboardPeriod } from "@jewelos/core/crmWorkspace";
import { formatDate } from "@/features/customers/format";
import { Drawer, Pager } from "@/features/customers/crmUi";
import { CRM_PAGE_SIZE, loadCrmDashboard, loadCrmDashboardDrill, type CrmBreakdownRow, type CrmDashboard, type CrmDashboardFilters } from "./api";
import { LegendRow, OUTCOME_LABEL, ShareRing, SplitBar, TrendColumns, ageStyle, outcomeStyle, share, type TrendPoint } from "./CrmCharts";
import { LifecycleExtra, ReadState, useServerRead } from "./CrmShared";
import { VisitRows } from "./VisitRows";

/*
 * What the CRM dashboard and the CRM V2 dashboard share: the filters and the one read behind every figure
 * (crm_dashboard), and the cards both show. The two screens only arrange them.
 */

export type Drill = Readonly<{ key: string; label: string }>;
export type Breakdown = "branches" | "crms" | "salespeople";

export const QUICK_PERIODS: readonly CrmDashboardPeriod[] = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "all", "custom"];
export const nf = (value: number) => value.toLocaleString("en-IN");
const monthLabel = (day: string, style: "short" | "long") => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", style === "short" ? { month: "short" } : { month: "long", year: "numeric" });
const dayLabel = (day: string, style: "short" | "long") => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", style === "short" ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short", year: "numeric" });
export function monthEnd(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/** The dashboard's period and filters, its read, and what pressing a store, a person or a day does. `start` is the period it opens on. */
export function useCrmDashboard(start: CrmDashboardPeriod) {
  const [period, setPeriod] = useState<CrmDashboardPeriod>(start);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState("");
  const [crm, setCrm] = useState("");
  const [salesperson, setSalesperson] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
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
  const remember = (key: string, label: string) => { if (key) setNames((current) => ({ ...current, [key]: label })); };
  const clearAll = () => { setBranch(""); setCrm(""); setSalesperson(""); setPeriod(start); setFrom(""); setTo(""); };

  const pick = (kind: Breakdown, row: CrmBreakdownRow) => {
    if (row.key === "none") return;
    remember(row.key, row.label);
    if (kind === "branches") setBranch((current) => current === row.key ? "" : row.key);
    else if (kind === "crms") setCrm((current) => current === row.key ? "" : row.key);
    else setSalesperson((current) => current === row.key ? "" : row.key);
  };
  const pickPeriod = (point: TrendPoint) => {
    setPeriod("custom");
    setFrom(point.key);
    setTo(data?.trend.by === "month" ? monthEnd(point.key) : point.key);
  };
  const periodLabel = period === "custom"
    ? (from && to ? (from === to ? dayLabel(from, "long") : `${formatDate(from)} – ${formatDate(to)}`) : "Custom dates")
    : CRM_DASHBOARD_PERIOD_LABELS[period];
  const chips: { label: string; clear: () => void }[] = [];
  if (branch) chips.push({ label: `Store: ${names[branch] ?? data?.options.branches.find((item) => item.id === branch)?.name ?? "chosen store"}`, clear: () => setBranch("") });
  if (crm) chips.push({ label: `CRM: ${names[crm] ?? "chosen person"}`, clear: () => setCrm("") });
  if (salesperson) chips.push({ label: `Salesperson: ${names[salesperson] ?? "chosen person"}`, clear: () => setSalesperson("") });
  if (period === "custom" && from && to) chips.push({ label: periodLabel, clear: () => { setPeriod(start); setFrom(""); setTo(""); } });
  return { period, setPeriod, from, setFrom, to, setTo, branch, setBranch, crm, setCrm, salesperson, setSalesperson, names, remember,
    filters, customReady, read, data, pick, pickPeriod, periodLabel, chips, clearAll };
}

export function trendPoints(data: CrmDashboard): TrendPoint[] {
  return data.trend.rows.map((row) => ({
    key: row.day, walkins: row.walkins, bought: row.bought, not_bought: row.not_bought,
    label: data.trend.by === "month" ? monthLabel(row.day, "long") : dayLabel(row.day, "long"),
    short: data.trend.by === "month" ? monthLabel(row.day, "short") : dayLabel(row.day, "short"),
  }));
}

type OutcomePart = Readonly<{ key: string; label: string; value: number; style: ReturnType<typeof outcomeStyle>; onOpen?: () => void }>;
/** Bought, not bought and the rest of the walk-ins; the first two open their visits. */
export function outcomeParts(data: CrmDashboard, onOpen: (key: string, label: string) => void): OutcomePart[] {
  const walkins = data.totals.walkins ?? 0, bought = data.totals.bought ?? 0, notBought = data.totals.not_bought ?? 0;
  return [
    { key: "bought", label: OUTCOME_LABEL.bought, value: bought, style: outcomeStyle("bought"), onOpen: () => onOpen("bought", "Bought") },
    { key: "not_bought", label: OUTCOME_LABEL.not_bought, value: notBought, style: outcomeStyle("not_bought"), onOpen: () => onOpen("not_bought", "Not bought") },
    { key: "other", label: OUTCOME_LABEL.other, value: Math.max(0, walkins - bought - notBought), style: outcomeStyle("other") },
  ];
}

/** Walk-ins over time, with the numbers as a table. */
export function TrendCard({ by, points, items, onPick }: { by: "day" | "month"; points: readonly TrendPoint[]; items: readonly OutcomePart[]; onPick: (point: TrendPoint) => void }) {
  return (
    <Card action={<LegendRow items={items.map(({ onOpen: _ignored, ...rest }) => rest)} />} info="Hover a column for its numbers; press it to show only that period"
      title={by === "month" ? "Walk-ins by month" : "Walk-ins by day"}>
      {points.length > 1 ? (
        <>
          <TrendColumns onPick={onPick} points={points} />
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-xs font-semibold text-gold-secondary">Show the numbers</summary>
            <table className="mt-2 w-full text-sm">
              <thead><tr className="text-left text-xs text-task-text-muted"><th className="py-1 font-semibold">{by === "month" ? "Month" : "Day"}</th><th className="py-1 text-right font-semibold">Walk-ins</th><th className="py-1 text-right font-semibold">Bought</th><th className="py-1 text-right font-semibold">Not bought</th></tr></thead>
              <tbody>{[...points].reverse().map((point) => (
                <tr className="border-t border-task-border" key={point.key}><td className="py-1.5">{point.label}</td><td className="py-1.5 text-right tabular-nums">{point.walkins}</td><td className="py-1.5 text-right tabular-nums">{point.bought}</td><td className="py-1.5 text-right tabular-nums">{point.not_bought}</td></tr>
              ))}</tbody>
            </table>
          </details>
        </>
      ) : <p className="py-6 text-center text-sm text-task-text-muted">Choose a period of more than one day to see how walk-ins moved.</p>}
    </Card>
  );
}

/** The Not Bought lifecycle: who came back to buy, and who is still open by age. */
export function NotBoughtCard({ life, onOpen }: { life: CrmDashboard["lifecycle"]; onOpen: (key: string, label: string) => void }) {
  return (
    <Card info={`Clients who left without buying since ${formatDate(life.from)}, and how many came back to buy`} title="Not Bought clients">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex items-center gap-5">
          <ShareRing label="came back" percent={Math.round(life.conversion_pct)} size={120} />
          <div className="min-w-0 space-y-1 text-sm">
            <button className="block text-left font-semibold text-task-text hover:underline" onClick={() => onOpen("cohort", "Not Bought clients in the period")} type="button">
              {nf(life.cohort_converted)} of {nf(life.cohort_clients)} Not Bought clients
            </button>
            <p className="text-task-text-muted">from this period later bought in any store.</p>
            {life.cohort_converted ? <p className="text-task-text-muted">On average they came back after <span className="font-semibold text-task-text">{life.avg_days_to_convert} days</span>.</p> : null}
          </div>
        </div>
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <button className="press-area text-left text-sm font-semibold text-task-text hover:underline" onClick={() => onOpen("open_total", "Open Not Bought")} type="button">{nf(life.open_total)} still open today</button>
            <span className="text-xs text-task-text-muted">by days since the visit · darker is older</span>
          </div>
          <div className="mt-2">
            <SplitBar height="h-5" label="Open Not Bought by age" parts={NOT_BOUGHT_AGE_BUCKETS.map((bucket, index) => ({
              key: bucket.key, label: bucket.label, value: life.buckets[bucket.key], style: ageStyle(index), onOpen: () => onOpen(`age_${bucket.key}`, `Open Not Bought, ${bucket.label}`),
            }))} />
          </div>
          <ul className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-4">
            {NOT_BOUGHT_AGE_BUCKETS.map((bucket, index) => (
              <li key={bucket.key}>
                <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen(`age_${bucket.key}`, `Open Not Bought, ${bucket.label}`)} type="button">
                  <span aria-hidden className="size-3 shrink-0 rounded-[3px]" style={ageStyle(index)} />
                  <span className="min-w-0"><span className="block text-base font-semibold tabular-nums leading-tight text-task-text">{nf(life.buckets[bucket.key])}</span><span className="block truncate text-xs text-task-text-muted">{bucket.label}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <ul className="mt-5 grid gap-1 border-t border-task-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact Icon={Clock3} label="Not Bought at today's visits" onOpen={() => onOpen("open_today", "Open Not Bought today")} value={nf(life.open_today)} />
        <Fact Icon={UserCheck} label="Came back and bought in this period" onOpen={() => onOpen("converted", "Converted from Not Bought")} value={nf(life.converted_clients)} />
        <Fact Icon={Repeat2} label="Bought again in this period" onOpen={() => onOpen("repeat_buyers", "Repeat buyers")} value={nf(life.repeat_buyers)} />
        <Fact Icon={Hourglass} label="Average days between purchases" value={String(life.avg_days_between)} />
      </ul>
    </Card>
  );
}

export function ClientsCard({ newClients, repeatClients, onOpen }: { newClients: number; repeatClients: number; onOpen: (key: string, label: string) => void }) {
  const total = newClients + repeatClients;
  return (
    <section aria-label="New and returning clients" className="ds-card p-5">
      <h2 className="text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text">New and returning clients</h2>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <button className="rounded-2xl bg-tint-gold px-4 py-3 text-left hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen("new_clients", "New clients")} type="button">
          <span className="flex items-center gap-1.5 text-xs text-task-text-muted"><Sparkles aria-hidden className="h-3.5 w-3.5 text-gold-secondary" />First visit</span>
          <span className="block text-2xl font-extrabold tracking-[-0.02em] tabular-nums text-task-text">{nf(newClients)}</span>
          <span className="block text-xs text-task-text-muted">{share(newClients, total)}% of clients</span>
        </button>
        <button className="rounded-2xl bg-task-muted px-4 py-3 text-left hover:bg-tint-slate focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen("repeat_clients", "Returning clients")} type="button">
          <span className="flex items-center gap-1.5 text-xs text-task-text-muted"><UserPlus aria-hidden className="h-3.5 w-3.5" />Came before</span>
          <span className="block text-2xl font-extrabold tracking-[-0.02em] tabular-nums text-task-text">{nf(repeatClients)}</span>
          <span className="block text-xs text-task-text-muted">{share(repeatClients, total)}% of clients</span>
        </button>
      </div>
    </section>
  );
}

export function Fact({ Icon, label, value, onOpen }: { Icon: LucideIcon; label: string; value: string; onOpen?: () => void }) {
  const body = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tint-slate text-tint-slate-ink"><Icon aria-hidden className="h-4 w-4" /></span>
      <span className="min-w-0"><span className="block text-xl font-extrabold tracking-[-0.02em] tabular-nums leading-tight text-task-text">{value}</span><span className="block text-xs text-task-text-muted">{label}</span></span>
    </>
  );
  return (
    <li>
      {onOpen ? <button className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">{body}</button>
        : <div className="flex items-center gap-3 p-2">{body}</div>}
    </li>
  );
}

/** `info` says how the card is counted, behind an "i" beside its title. */
export function Card({ title, info, action, children }: { title: string; info?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="ds-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1"><h2 className="text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text">{title}</h2>{info ? <InfoNote label={title} text={info} /> : null}</div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function keyOptions(rows: readonly CrmBreakdownRow[] | undefined, current: string, names: Readonly<Record<string, string>>) {
  const list = (rows ?? []).filter((row) => row.key !== "none");
  const options = list.map((row) => <option key={row.key} value={row.key}>{row.label}</option>);
  // A chosen person with no visits in a new period stays selectable.
  if (current && !list.some((row) => row.key === current)) options.unshift(<option key={current} value={current}>{names[current] ?? "Chosen person"}</option>);
  return options;
}

export function periodText(data: Pick<CrmDashboard, "period">): string {
  const { from, to } = data.period;
  if (!from && !to) return "Every walk-in recorded";
  if (from === to) return `Walk-ins on ${formatDate(from)}`;
  return `Walk-ins from ${formatDate(from)} to ${formatDate(to)}`;
}

export function DrillDrawer({ drill, filters, navigate, onClose, statusLabel }: {
  drill: Drill; filters: CrmDashboardFilters; navigate: (to: string) => void; onClose: () => void; statusLabel?: (status: string) => string | null;
}) {
  const [page, setPage] = useState(0);
  const read = useServerRead(() => loadCrmDashboardDrill(filters, drill.key, page), [drill.key, page, JSON.stringify(filters)]);
  return (
    <Drawer description={read.data ? `${read.data.total.toLocaleString("en-IN")} in all` : undefined} onClose={onClose} title={drill.label} width="xl">
      <ReadState error={read.error} hasData={!!read.data} label="Loading the list" loading={read.loading} onRetry={read.reload}>
        <VisitRows empty="Nothing here." extra={(row) => <LifecycleExtra row={row} />} navigate={(to) => { onClose(); navigate(to); }} rows={read.data?.rows ?? []} statusLabel={statusLabel} />
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
    </Drawer>
  );
}
