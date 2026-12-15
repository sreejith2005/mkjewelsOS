import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle, Hammer, PackageCheck, PackageOpen, RefreshCw, RotateCcw, ShoppingBag, Sparkles, TrendingUp, Users, UserX, Wrench, X, type LucideIcon,
} from "lucide-react";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { CRM_DASHBOARD_PERIOD_LABELS } from "@jewelos/core/crmWorkspace";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { CrmDashboard } from "@/features/crm/api";
import { LegendRow, RankRow, ShareRing, SplitBar, share, type TrendPoint } from "@/features/crm/CrmCharts";
import {
  Card, ClientsCard, DrillDrawer, NotBoughtCard, QUICK_PERIODS, TrendCard, keyOptions, nf, outcomeParts, periodText, trendPoints, useCrmDashboard,
  type Breakdown, type Drill,
} from "@/features/crm/crmDashboardParts";
import { ReadState, VisitRows } from "@/features/crm/CrmShared";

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
  gold: "bg-gold/10 text-gold-secondary", success: "bg-success/10 text-success", danger: "bg-danger/10 text-danger", plain: "bg-task-muted text-task-text-muted",
};
const STATUSES = TOTALS.filter((item) => item.key !== "walkins" && item.key !== "new_clients");
const BREAKDOWNS: readonly Readonly<{ kind: Breakdown; title: string }>[] = [
  { kind: "branches", title: "Branch Breakdown" }, { kind: "crms", title: "CRM Breakdown" }, { kind: "salespeople", title: "Salesperson Breakdown" },
];
const ROWS_SHOWN = 8;

/**
 * CRM V2's dashboard (owner 2026-12-15): the old CRM's dashboard (its totals, walk-in trend, status distribution,
 * branch and CRM breakdowns, recent visits; this month first) over CRM V2, with the Not Bought follow-up of the
 * CRM dashboard. One read (crm_dashboard) counts everything; every figure opens the visits behind it. It counts
 * CRM V2 visits only while CRM V2 is isolated (customer.crm_visits, migration 0560).
 */
export function CrmV2Dashboard({ navigate }: { navigate: (to: string) => void }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const { period, setPeriod, from, setFrom, to, setTo, branch, setBranch, crm, setCrm, salesperson, setSalesperson, names, remember,
    filters, customReady, read, data, pick, pickPeriod, chips, clearAll } = useCrmDashboard("this_month");
  const open = (key: string, label: string) => setDrill({ key, label });
  // On a phone the periods scroll sideways; the chosen one is brought into view.
  const chosen = useRef<HTMLButtonElement>(null);
  useEffect(() => { chosen.current?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [period]);
  return (
    <div className="space-y-4">
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-task-text">Dashboard</h1>
          <p className="text-sm text-task-text-muted">{data ? periodText(data) : "Walk-ins, purchases and Not Bought clients"}</p>
        </div>
        <Button className="min-h-10 rounded-xl" disabled={read.loading} onClick={read.reload} type="button" variant="secondary"><RefreshCw aria-hidden className={cn("h-4 w-4", read.loading && "animate-spin motion-reduce:animate-none")} />Refresh</Button>
      </header>

      <section aria-label="Filters" className="space-y-3 ds-card p-3 sm:p-4">
        <div aria-label="Period" className="scroll-x no-scrollbar -mx-1 flex gap-1.5 px-1" role="group">
          {QUICK_PERIODS.map((value) => (
            <button aria-pressed={period === value} className={cn(
              "min-h-10 shrink-0 rounded-xl border px-3.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
              period === value ? "border-task-text bg-task-text text-task-bg" : "border-task-border text-task-text hover:border-gold/45",
            )} key={value} onClick={() => setPeriod(value)} ref={period === value ? chosen : undefined} type="button">{CRM_DASHBOARD_PERIOD_LABELS[value]}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
          {period === "custom" ? (
            <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-3 sm:gap-3">
              <Choice label="From"><input className="field" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></Choice>
              <Choice label="To"><input className="field" min={from || undefined} onChange={(event) => setTo(event.target.value)} type="date" value={to} /></Choice>
            </div>
          ) : null}
          <Choice label="Store / Branch">
            <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              <option value="">All stores</option>
              {(data?.options.branches ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Choice>
          <Choice label="CRM">
            <select className="field" onChange={(event) => { setCrm(event.target.value); remember(event.target.value, event.target.selectedOptions[0]?.text ?? ""); }} value={crm}>
              <option value="">Every CRM</option>
              {keyOptions(data?.crms, crm, names)}
            </select>
          </Choice>
          <Choice className="col-span-2 sm:col-span-1" label="Salesperson">
            <select className="field" onChange={(event) => { setSalesperson(event.target.value); remember(event.target.value, event.target.selectedOptions[0]?.text ?? ""); }} value={salesperson}>
              <option value="">Every salesperson</option>
              {keyOptions(data?.salespeople, salesperson, names)}
            </select>
          </Choice>
        </div>
        {chips.length ? (
          <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
            {chips.map((chip) => (
              <li key={chip.label}><button aria-label={`Remove ${chip.label}`} className="flex min-h-8 items-center gap-1.5 rounded-full bg-gold/15 px-3 text-xs font-semibold text-task-text hover:bg-gold/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={chip.clear} type="button">{chip.label}<X aria-hidden className="h-3.5 w-3.5" /></button></li>
            ))}
            <li><button className="min-h-8 px-2 text-xs font-semibold text-gold-secondary hover:underline" onClick={clearAll} type="button">Clear all</button></li>
          </ul>
        ) : null}
      </section>

      {!customReady ? <p className="text-sm text-task-text-muted">Choose both dates.</p> : (
        <ReadState error={read.error} hasData={!!data} label="Loading the dashboard" loading={read.loading} onRetry={read.reload}>
          {data ? <Body data={data} navigate={navigate} onOpen={open} onPick={pick} onPickPeriod={pickPeriod} picked={{ branches: branch, crms: crm, salespeople: salesperson }} /> : null}
        </ReadState>
      )}
      {drill ? <DrillDrawer drill={drill} filters={filters} navigate={navigate} onClose={() => setDrill(null)} statusLabel={visitResultLabel} /> : null}
    </div>
  );
}

function Body({ data, navigate, onOpen, onPick, onPickPeriod, picked }: {
  data: CrmDashboard; navigate: (to: string) => void; onOpen: (key: string, label: string) => void;
  onPick: ReturnType<typeof useCrmDashboard>["pick"]; onPickPeriod: (point: TrendPoint) => void; picked: Readonly<Record<Breakdown, string>>;
}) {
  const t = data.totals;
  const walkins = t.walkins ?? 0, bought = t.bought ?? 0, decided = bought + (t.not_bought ?? 0);
  const outcomes = outcomeParts(data, onOpen);
  return (
    <div className="space-y-4">
      {(t.unclassified ?? 0) > 0 ? (
        <button className="flex w-full items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-left text-sm text-task-text hover:border-warning" onClick={() => onOpen("unclassified", "Visits with an unknown status")} type="button">
          <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-warning" />
          <span><span className="font-semibold">{nf(t.unclassified ?? 0)} visits have a status the dashboard does not know</span>, so they count only as walk-ins. Show them</span>
        </button>
      ) : null}

      <ul aria-label="Totals" className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-5">
        {TOTALS.map(({ key, label, Icon, tone }) => (
          <li key={key}>
            <button className="flex h-full min-h-20 w-full items-center gap-3 ds-card p-3 text-left transition-colors hover:border-gold/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none sm:p-4" onClick={() => onOpen(key, label)} type="button">
              <span className={cn("hidden size-10 shrink-0 place-items-center rounded-xl min-[400px]:grid md:hidden xl:grid", TONES[tone])}><Icon aria-hidden className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block text-xs font-medium text-task-text-muted">{label}</span>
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
            <Card subtitle="Out of all walk-ins. A visit can count in more than one; press a status to see its visits" title="Walk-in Status Distribution">
              <StatusBars onOpen={onOpen} totals={t} walkins={walkins} />
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card subtitle="Of the visits with a bought / not bought answer" title="How visits ended">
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
                <Card key={kind} subtitle="Press a row to show only it; press again to show everyone" title={title}>
                  <ul className="-mx-3 space-y-0.5">
                    {rows.map((row) => (
                      <li key={row.key}><RankRow active={picked[kind] === row.key} bought={row.bought} label={row.label} max={max} notBought={row.not_bought} onPick={row.key === "none" ? undefined : () => onPick(kind, row)} walkins={row.walkins} /></li>
                    ))}
                  </ul>
                  {data[kind].length > rows.length ? <p className="mt-2 text-xs text-task-text-muted">The {ROWS_SHOWN} with the most walk-ins, of {data[kind].length}.</p> : null}
                </Card>
              );
            })}
          </div>
          <Card subtitle="The newest walk-ins in this view. Press a client to open their Client 360" title="Recent Visits">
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
              <span aria-hidden className="h-3 overflow-hidden rounded-r-[4px] bg-task-muted">{value ? <span className="block h-full min-w-1 rounded-r-[4px] bg-gold-secondary" style={{ width: `${(value / walkins) * 100}%` }} /> : null}</span>
              <span className="text-right tabular-nums text-task-text"><span className="font-semibold">{nf(value)}</span> <span className="text-xs text-task-text-muted">{share(value, walkins)}%</span></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Choice({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <label className={cn("block", className)}><span className="mb-1 block text-xs font-semibold text-task-text">{label}</span>{children}</label>;
}
