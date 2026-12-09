import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle, Clock3, Hourglass, PackageCheck, PackageOpen, Repeat2, RefreshCw, RotateCcw, Sparkles, Store, TrendingUp,
  UserCheck, UserPlus, Users, Hammer, X, type LucideIcon,
} from "lucide-react";
import { CollapsibleFilters } from "@/components/CollapsibleFilters";
import { CRM_DASHBOARD_PERIOD_LABELS, NOT_BOUGHT_AGE_BUCKETS, type CrmDashboardPeriod } from "@jewelos/core/crmWorkspace";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/customers/format";
import { Drawer, Pager, Segmented } from "@/features/customers/crmUi";
import { CRM_PAGE_SIZE, loadCrmDashboard, loadCrmDashboardDrill, type CrmBreakdownRow, type CrmDashboard, type CrmDashboardFilters } from "./api";
import { LegendRow, OUTCOME_LABEL, RankRow, ShareRing, SplitBar, TrendColumns, ageStyle, outcomeStyle, share, type TrendPoint } from "./CrmCharts";
import { LifecycleExtra, ReadState, VisitRows, useServerRead } from "./CrmShared";

type Drill = Readonly<{ key: string; label: string }>;
type Breakdown = "branches" | "crms" | "salespeople";

const QUICK_PERIODS: readonly CrmDashboardPeriod[] = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "all", "custom"];
const VISIT_KINDS: readonly Readonly<{ key: string; label: string; Icon: LucideIcon; hint: string }>[] = [
  { key: "order_placed", label: "Order placed", Icon: PackageOpen, hint: "a new order taken" },
  { key: "order_pickup", label: "Order pickup", Icon: PackageCheck, hint: "a ready order collected" },
  { key: "repair_placed", label: "Repair placed", Icon: Hammer, hint: "a repair handed in" },
  { key: "repair_pickup", label: "Repair pickup", Icon: Hammer, hint: "a repair collected" },
  { key: "upsale", label: "Upsale", Icon: TrendingUp, hint: "bought more on an order or repair visit" },
  { key: "product_return", label: "Product return", Icon: RotateCcw, hint: "a product brought back" },
];

const nf = (value: number) => value.toLocaleString("en-IN");
const monthLabel = (day: string, style: "short" | "long") => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", style === "short" ? { month: "short" } : { month: "long", year: "numeric" });
const dayLabel = (day: string, style: "short" | "long") => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", style === "short" ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short", year: "numeric" });
function monthEnd(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/**
 * The CRM Dashboard (owner brief 2026-12-07, redesigned the same day): the
 * walk-ins of a period told as a story (how many came, how many bought, what
 * else happened, how it moved over time, where and with whom) instead of a
 * wall of numbers. Every figure is counted on the server (crm_dashboard) and
 * opens the visits behind it (crm_dashboard_drill), so a figure and its list
 * always agree. Pressing a store, a person or a day narrows the whole page to
 * it, and every active filter shows as a chip that removes it. India days.
 */
export function CrmDashboardView({ navigate }: { navigate: (to: string) => void }) {
  const [period, setPeriod] = useState<CrmDashboardPeriod>("today");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [branch, setBranch] = useState("");
  const [crm, setCrm] = useState("");
  const [salesperson, setSalesperson] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [drill, setDrill] = useState<Drill | null>(null);
  const [breakdown, setBreakdown] = useState<Breakdown>("branches");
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
  const open = (key: string, label: string) => setDrill({ key, label });
  const remember = (key: string, label: string) => { if (key) setNames((current) => ({ ...current, [key]: label })); };
  const clearAll = () => { setBranch(""); setCrm(""); setSalesperson(""); setPeriod("today"); setFrom(""); setTo(""); };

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
  if (period === "custom" && from && to) chips.push({ label: periodLabel, clear: () => { setPeriod("today"); setFrom(""); setTo(""); } });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gold-secondary">CRM dashboard</p>
          <h1 className="page-title">{periodLabel}</h1>
          <p className="text-sm text-task-text-muted">{data ? periodText(data) : "Walk-ins, purchases and Not Bought clients"}</p>
        </div>
        <Button className="min-h-10" disabled={read.loading} onClick={read.reload} variant="secondary"><RefreshCw aria-hidden className={cn("h-4 w-4", read.loading && "animate-spin motion-reduce:animate-none")} />Refresh</Button>
      </header>

      {/* Filters: one button opens them; active ones stay visible as removable chips. */}
      <CollapsibleFilters id="crm-dashboard" summary={chips.length ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <ul aria-label="Active filters" className="contents">
            {chips.map((chip) => (
              <li key={chip.label}>
                <button aria-label={`Remove ${chip.label}`} className="flex min-h-8 items-center gap-1.5 rounded-full bg-gold/15 px-3 text-xs font-semibold text-task-text hover:bg-gold/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={chip.clear} type="button">
                  {chip.label}<X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <button className="min-h-8 px-2 text-xs font-semibold text-gold-secondary hover:underline" onClick={clearAll} type="button">Clear all</button>
        </span>
      ) : `${periodLabel} · all stores, CRMs and salespeople`}>
        <section aria-label="Filters" className="space-y-3 ds-card p-3 sm:p-4">
          <div aria-label="Period" className="scroll-x no-scrollbar -mx-1 flex gap-1 px-1" role="group">
            {QUICK_PERIODS.map((value) => (
              <button aria-pressed={period === value} className={cn(
                "min-h-9 shrink-0 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
                period === value ? "border-transparent bg-task-text text-task-bg" : "border-task-border text-task-text-muted hover:border-gold/50 hover:text-task-text",
              )} key={value} onClick={() => setPeriod(value)} type="button">{CRM_DASHBOARD_PERIOD_LABELS[value]}</button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {period === "custom" ? (
              <div className="grid grid-cols-2 gap-2 sm:col-span-3">
                <label className="block"><span className="label">From</span><input className="field" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
                <label className="block"><span className="label">To</span><input className="field" min={from || undefined} onChange={(event) => setTo(event.target.value)} type="date" value={to} /></label>
              </div>
            ) : null}
            <select aria-label="Store" className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              <option value="">All stores</option>
              {(data?.options.branches ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select aria-label="CRM" className="field" onChange={(event) => { setCrm(event.target.value); remember(event.target.value, event.target.selectedOptions[0]?.text ?? ""); }} value={crm}>
              <option value="">Every CRM</option>
              {keyOptions(data?.crms, crm, names)}
            </select>
            <select aria-label="Salesperson" className="field" onChange={(event) => { setSalesperson(event.target.value); remember(event.target.value, event.target.selectedOptions[0]?.text ?? ""); }} value={salesperson}>
              <option value="">Every salesperson</option>
              {keyOptions(data?.salespeople, salesperson, names)}
            </select>
          </div>
          <p className="text-xs text-task-text-muted">Tip: press a store, a person or a day below to show only that.</p>
        </section>
      </CollapsibleFilters>

      {!customReady ? <p className="text-sm text-task-text-muted">Choose both dates.</p> : (
        <ReadState error={read.error} hasData={!!data} label="Loading the dashboard" loading={read.loading} onRetry={read.reload}>
          {data ? <DashboardBody breakdown={breakdown} data={data} navigate={navigate} onBreakdown={setBreakdown} onOpen={open} onPick={pick} onPickPeriod={pickPeriod}
            picked={{ branches: branch, crms: crm, salespeople: salesperson }} /> : null}
        </ReadState>
      )}

      {drill ? <DrillDrawer drill={drill} filters={filters} navigate={navigate} onClose={() => setDrill(null)} /> : null}
    </div>
  );
}

function DashboardBody({ data, navigate, onOpen, onPick, onPickPeriod, breakdown, onBreakdown, picked }: {
  data: CrmDashboard; navigate: (to: string) => void; onOpen: (key: string, label: string) => void;
  onPick: (kind: Breakdown, row: CrmBreakdownRow) => void; onPickPeriod: (point: TrendPoint) => void;
  breakdown: Breakdown; onBreakdown: (value: Breakdown) => void; picked: Readonly<Record<Breakdown, string>>;
}) {
  const t = data.totals;
  const walkins = t.walkins ?? 0, bought = t.bought ?? 0, notBought = t.not_bought ?? 0;
  const other = Math.max(0, walkins - bought - notBought);
  const decided = bought + notBought;
  const life = data.lifecycle;
  const points: TrendPoint[] = data.trend.rows.map((row) => ({
    key: row.day, walkins: row.walkins, bought: row.bought, not_bought: row.not_bought,
    label: data.trend.by === "month" ? monthLabel(row.day, "long") : dayLabel(row.day, "long"),
    short: data.trend.by === "month" ? monthLabel(row.day, "short") : dayLabel(row.day, "short"),
  }));
  const rows = data[breakdown].slice(0, 12);
  const maxRow = Math.max(1, ...rows.map((row) => row.walkins));
  const outcomes = [
    { key: "bought", label: OUTCOME_LABEL.bought, value: bought, style: outcomeStyle("bought"), onOpen: () => onOpen("bought", "Bought") },
    { key: "not_bought", label: OUTCOME_LABEL.not_bought, value: notBought, style: outcomeStyle("not_bought"), onOpen: () => onOpen("not_bought", "Not bought") },
    { key: "other", label: OUTCOME_LABEL.other, value: other, style: outcomeStyle("other") },
  ];

  return (
    <div className="space-y-6">
      {(t.unclassified ?? 0) > 0 ? (
        <button className="flex w-full items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-left text-sm text-task-text hover:border-warning" onClick={() => onOpen("unclassified", "Visits with an unknown status")} type="button">
          <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-warning" />
          <span className="flex-1"><span className="font-semibold">{nf(t.unclassified ?? 0)} visits have a status the dashboard does not know</span>, so they count only as walk-ins. Show them</span>
        </button>
      ) : null}

      {walkins === 0 ? (
        <div className="rounded-2xl border border-dashed border-task-border px-6 py-12 text-center">
          <Users aria-hidden className="mx-auto h-10 w-10 text-task-text-muted" />
          <p className="mt-3 text-base font-semibold text-task-text">No walk-ins in this period</p>
          <p className="mt-1 text-sm text-task-text-muted">Choose a longer period, or remove a filter.</p>
        </div>
      ) : (
        <>
          {/* The headline: how many came and how many bought. */}
          <section aria-label="Walk-ins and purchases" className="grid gap-4 lg:grid-cols-2">
            <div className="relative overflow-hidden ds-card p-5 sm:p-6">
              <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
                <button className="group min-w-0 flex-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen("walkins", "Walk-ins")} type="button">
                  <span className="flex items-center gap-2 text-sm font-semibold text-task-text-muted"><Store aria-hidden className="h-4 w-4 text-gold-secondary" />Walk-ins</span>
                  <span className="mt-1 block text-5xl font-semibold tabular-nums tracking-tight text-task-text">{nf(walkins)}</span>
                  <span className="mt-1 block text-sm text-task-text-muted group-hover:text-gold">{nf(t.unique_clients ?? 0)} different clients · show the visits</span>
                </button>
                <ShareRing label="bought" percent={share(bought, decided)} />
              </div>
              <div className="relative mt-5 space-y-2">
                <SplitBar label="How the visits ended" parts={outcomes} />
                <LegendRow items={outcomes} />
                <p className="text-xs text-task-text-muted">{decided ? `${share(bought, decided)}% of the ${nf(decided)} visits with a bought / not bought answer ended in a purchase.` : "No visit here has a bought / not bought answer yet."} Other visits are pickups, exchanges and store visits.</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              <ClientsCard newClients={t.new_clients ?? 0} onOpen={onOpen} repeatClients={t.repeat_clients ?? 0} />
              <section aria-label="What else happened" className="ds-card p-5">
                <h2 className="text-sm font-semibold text-task-text">What else happened</h2>
                <ul className="mt-3 grid grid-cols-2 gap-1">
                  {VISIT_KINDS.map(({ key, label, Icon, hint }) => (
                    <li key={key}>
                      <button className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen(key, label)} title={`${label}: ${hint}`} type="button">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-task-muted text-task-text-muted"><Icon aria-hidden className="h-4 w-4" /></span>
                        <span className="min-w-0">
                          <span className="block text-lg font-semibold tabular-nums leading-tight text-task-text">{nf(t[key] ?? 0)}</span>
                          <span className="block truncate text-xs text-task-text-muted">{label}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </section>

          {/* Over time. */}
          <Card action={<LegendRow items={outcomes.map(({ onOpen: _ignored, ...rest }) => rest)} />} subtitle="Hover a column for its numbers; press it to show only that period"
            title={data.trend.by === "month" ? "Walk-ins by month" : "Walk-ins by day"}>
            {points.length > 1 ? (
              <>
                <TrendColumns onPick={onPickPeriod} points={points} />
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-xs font-semibold text-gold-secondary">Show the numbers</summary>
                  <table className="mt-2 w-full text-sm">
                    <thead><tr className="text-left text-xs text-task-text-muted"><th className="py-1 font-semibold">{data.trend.by === "month" ? "Month" : "Day"}</th><th className="py-1 text-right font-semibold">Walk-ins</th><th className="py-1 text-right font-semibold">Bought</th><th className="py-1 text-right font-semibold">Not bought</th></tr></thead>
                    <tbody>{[...points].reverse().map((point) => (
                      <tr className="border-t border-task-border" key={point.key}><td className="py-1.5">{point.label}</td><td className="py-1.5 text-right tabular-nums">{point.walkins}</td><td className="py-1.5 text-right tabular-nums">{point.bought}</td><td className="py-1.5 text-right tabular-nums">{point.not_bought}</td></tr>
                    ))}</tbody>
                  </table>
                </details>
              </>
            ) : <p className="py-6 text-center text-sm text-task-text-muted">Choose a period of more than one day to see how walk-ins moved.</p>}
          </Card>
        </>
      )}

      {/* Not Bought lifecycle. */}
      {life ? (
        <Card subtitle={`Clients who left without buying since ${formatDate(life.from)}, and how many came back to buy`} title="Not Bought clients">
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
                <button className="text-left text-sm font-semibold text-task-text hover:underline" onClick={() => onOpen("open_total", "Open Not Bought")} type="button">{nf(life.open_total)} still open today</button>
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
                      <span className="min-w-0"><span className="block text-base font-semibold tabular-nums leading-tight text-task-text">{nf(life.buckets[bucket.key])}</span><span className="block truncate text-[11px] text-task-text-muted">{bucket.label}</span></span>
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
      ) : null}

      {/* Who and where. */}
      {walkins > 0 ? (
        <Card action={<Segmented label="Group by" onChange={onBreakdown} options={[
          { value: "branches", label: "Stores", count: data.branches.length },
          { value: "crms", label: "CRM", count: data.crms.length },
          { value: "salespeople", label: "Salespeople", count: data.salespeople.length },
        ]} value={breakdown} />} subtitle="Press a row to show only that store or person; press it again to show everyone" title="Stores and people">
          <ul className="grid gap-x-6 gap-y-0.5 lg:grid-cols-2">
            {rows.map((row) => (
              <li key={row.key}>
                <RankRow active={picked[breakdown] === row.key} bought={row.bought} label={row.label} max={maxRow} notBought={row.not_bought}
                  onPick={row.key === "none" ? undefined : () => onPick(breakdown, row)} walkins={row.walkins} />
              </li>
            ))}
          </ul>
          {data[breakdown].length > rows.length ? <p className="mt-2 text-xs text-task-text-muted">The 12 with the most walk-ins, of {data[breakdown].length}.</p> : null}
        </Card>
      ) : null}

      {walkins > 0 ? (
        <Card subtitle="The newest walk-ins in this view" title="Latest visits">
          <VisitRows empty="No visits in this period." navigate={navigate} rows={data.recent} />
        </Card>
      ) : null}
    </div>
  );
}

function ClientsCard({ newClients, repeatClients, onOpen }: { newClients: number; repeatClients: number; onOpen: (key: string, label: string) => void }) {
  const total = newClients + repeatClients;
  return (
    <section aria-label="New and returning clients" className="ds-card p-5">
      <h2 className="text-sm font-semibold text-task-text">New and returning clients</h2>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <button className="rounded-xl bg-gold/10 px-3 py-2.5 text-left hover:bg-gold/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen("new_clients", "New clients")} type="button">
          <span className="flex items-center gap-1.5 text-xs text-task-text-muted"><Sparkles aria-hidden className="h-3.5 w-3.5 text-gold-secondary" />First visit</span>
          <span className="block text-2xl font-semibold tabular-nums text-task-text">{nf(newClients)}</span>
          <span className="block text-[11px] text-task-text-muted">{share(newClients, total)}% of clients</span>
        </button>
        <button className="rounded-xl bg-task-muted px-3 py-2.5 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen("repeat_clients", "Returning clients")} type="button">
          <span className="flex items-center gap-1.5 text-xs text-task-text-muted"><UserPlus aria-hidden className="h-3.5 w-3.5" />Came before</span>
          <span className="block text-2xl font-semibold tabular-nums text-task-text">{nf(repeatClients)}</span>
          <span className="block text-[11px] text-task-text-muted">{share(repeatClients, total)}% of clients</span>
        </button>
      </div>
    </section>
  );
}

function Fact({ Icon, label, value, onOpen }: { Icon: LucideIcon; label: string; value: string; onOpen?: () => void }) {
  const body = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-task-muted text-task-text-muted"><Icon aria-hidden className="h-4 w-4" /></span>
      <span className="min-w-0"><span className="block text-xl font-semibold tabular-nums leading-tight text-task-text">{value}</span><span className="block text-xs text-task-text-muted">{label}</span></span>
    </>
  );
  return (
    <li>
      {onOpen ? <button className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">{body}</button>
        : <div className="flex items-center gap-3 p-2">{body}</div>}
    </li>
  );
}

function Card({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="ds-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-task-text">{title}</h2>
          {subtitle ? <p className="text-xs text-task-text-muted">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function keyOptions(rows: readonly CrmBreakdownRow[] | undefined, current: string, names: Readonly<Record<string, string>>) {
  const list = (rows ?? []).filter((row) => row.key !== "none");
  const options = list.map((row) => <option key={row.key} value={row.key}>{row.label}</option>);
  // A chosen person with no visits in a new period stays selectable.
  if (current && !list.some((row) => row.key === current)) options.unshift(<option key={current} value={current}>{names[current] ?? "Chosen person"}</option>);
  return options;
}

function periodText(data: CrmDashboard): string {
  const { from, to } = data.period;
  if (!from && !to) return "Every walk-in recorded";
  if (from === to) return `Walk-ins on ${formatDate(from)}`;
  return `Walk-ins from ${formatDate(from)} to ${formatDate(to)}`;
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
