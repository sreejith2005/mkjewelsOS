import { useState } from "react";
import { AlertTriangle, PackageCheck, PackageOpen, RefreshCw, RotateCcw, Store, TrendingUp, Users, Hammer, X, type LucideIcon } from "lucide-react";
import { CollapsibleFilters } from "@/components/CollapsibleFilters";
import { CRM_DASHBOARD_PERIOD_LABELS } from "@jewelos/core/crmWorkspace";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Segmented } from "@/features/customers/crmUi";
import type { CrmBreakdownRow, CrmDashboard } from "./api";
import { LegendRow, RankRow, ShareRing, SplitBar, share, type TrendPoint } from "./CrmCharts";
import { ReadState, VisitRows } from "./CrmShared";
import {
  Card, ClientsCard, DrillDrawer, NotBoughtCard, QUICK_PERIODS, TrendCard, keyOptions, nf, outcomeParts, periodText, trendPoints, useCrmDashboard,
  type Breakdown, type Drill,
} from "./crmDashboardParts";

const VISIT_KINDS: readonly Readonly<{ key: string; label: string; Icon: LucideIcon; hint: string }>[] = [
  { key: "order_placed", label: "Order placed", Icon: PackageOpen, hint: "a new order taken" },
  { key: "order_pickup", label: "Order pickup", Icon: PackageCheck, hint: "a ready order collected" },
  { key: "repair_placed", label: "Repair placed", Icon: Hammer, hint: "a repair handed in" },
  { key: "repair_pickup", label: "Repair pickup", Icon: Hammer, hint: "a repair collected" },
  { key: "upsale", label: "Upsale", Icon: TrendingUp, hint: "bought more on an order or repair visit" },
  { key: "product_return", label: "Product return", Icon: RotateCcw, hint: "a product brought back" },
];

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
  const [drill, setDrill] = useState<Drill | null>(null);
  const [breakdown, setBreakdown] = useState<Breakdown>("branches");
  const { period, setPeriod, from, setFrom, to, setTo, branch, setBranch, crm, setCrm, salesperson, setSalesperson, names, remember,
    filters, customReady, read, data, pick, pickPeriod, periodLabel, chips, clearAll } = useCrmDashboard("today");
  const open = (key: string, label: string) => setDrill({ key, label });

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
  const decided = bought + notBought;
  const life = data.lifecycle;
  const points = trendPoints(data);
  const rows = data[breakdown].slice(0, 12);
  const maxRow = Math.max(1, ...rows.map((row) => row.walkins));
  const outcomes = outcomeParts(data, onOpen);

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

          <TrendCard by={data.trend.by} items={outcomes} onPick={onPickPeriod} points={points} />
        </>
      )}

      {life ? <NotBoughtCard life={life} onOpen={onOpen} /> : null}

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
