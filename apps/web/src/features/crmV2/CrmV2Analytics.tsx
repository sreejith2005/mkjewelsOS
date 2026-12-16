import { useState, type ReactNode } from "react";
import { ArrowDown, Lightbulb } from "lucide-react";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { CRM_PERFORMANCE_FIGURES, crmFindings, crmLowConversionCategories, crmRate, crmRateText, type CrmFilterList, type CrmServerFilters } from "@jewelos/core/crmAnalytics";
import { crmCustomerPath } from "@jewelos/core";
import { loadCrmAnalyticsDrill, type CrmAnalytics, type CrmAnalyticsRow, type CrmDim, type CrmDimRow, type CrmPerformanceRow } from "@jewelos/data/customers/crmAnalytics";
import { cn } from "@/lib/utils";
import { CRM_PAGE_SIZE } from "@/features/crm/api";
import { LegendRow, SplitBar, outcomeStyle } from "@/features/crm/CrmCharts";
import { AppLink, LifecycleExtra, ReadState, VisitRows, useServerRead } from "@/features/crm/CrmShared";
import { Card, nf } from "@/features/crm/crmDashboardParts";
import { Drawer, Pager, Segmented } from "@/features/customers/crmUi";

export type AnalyticsTab = "performance" | "clients" | "sources" | "products" | "referrals";
type Open = (key: string, label: string, row?: CrmAnalyticsRow) => void;
type Pick = (list: CrmFilterList, value: string, label: string) => void;
type TabProps = { data: CrmAnalytics; open: Open; pick: Pick; navigate: (to: string) => void };

/**
 * CRM V2's marketing analytics and CRM performance (owner brief 2026-12-16), from one read (crm_v2_analytics) with
 * the dashboard's filters. Every number opens the clients or visits it counts; pressing a name filters by it.
 */
export function CrmV2Analytics({ tab, data, filters, pick, navigate }: { tab: AnalyticsTab; data: CrmAnalytics; filters: CrmServerFilters; pick: Pick; navigate: (to: string) => void }) {
  const [drill, setDrill] = useState<{ key: string; label: string; row?: CrmAnalyticsRow | undefined } | null>(null);
  const open: Open = (key, label, row) => setDrill({ key, label, row });
  const props = { data, navigate, open, pick };
  const missing = data.totals.without_details ?? 0;
  return (
    <div className="space-y-4">
      {missing > 0 ? <p className="rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-task-text">{nf(missing)} walk-ins here have no saved form details, so they count only in the walk-in totals.</p> : null}
      {tab === "performance" ? <Performance {...props} /> : tab === "clients" ? <Clients {...props} /> : tab === "sources" ? <Sources {...props} /> : tab === "products" ? <Products {...props} /> : <Referrals {...props} />}
      {drill ? <AnalyticsDrill drill={drill} filters={filters} navigate={navigate} onClose={() => setDrill(null)} /> : null}
    </div>
  );
}

function AnalyticsDrill({ drill, filters, navigate, onClose }: { drill: { key: string; label: string; row?: CrmAnalyticsRow | undefined }; filters: CrmServerFilters; navigate: (to: string) => void; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const read = useServerRead(() => loadCrmAnalyticsDrill(filters, drill.key, drill.row, page), [JSON.stringify(drill), page, JSON.stringify(filters)]);
  return (
    <Drawer description={read.data ? `${nf(read.data.total)} in all` : undefined} onClose={onClose} title={drill.label} width="xl">
      <ReadState error={read.error} hasData={!!read.data} label="Loading the list" loading={read.loading} onRetry={read.reload}>
        <VisitRows empty="Nothing here." extra={(row) => <LifecycleExtra row={row} />} navigate={(to) => { onClose(); navigate(to); }} rows={read.data?.rows ?? []} statusLabel={visitResultLabel} />
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={read.data?.total ?? 0} />
      </ReadState>
    </Drawer>
  );
}

// Pieces ---------------------------------------------------------------------------------------------------
type Tile = Readonly<{ label: string; value: string | number; hint?: string; onOpen?: (() => void) | undefined }>;
function Tiles({ label, items }: { label: string; items: readonly Tile[] }) {
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
      {items.map((item) => {
        const body = (
          <>
            <span className="block text-xs font-medium text-task-text-muted">{item.label}</span>
            <span className="mt-0.5 block text-2xl font-semibold tabular-nums leading-tight text-task-text">{typeof item.value === "number" ? nf(item.value) : item.value}</span>
            {item.hint ? <span className="mt-0.5 block text-[11px] leading-snug text-task-text-muted">{item.hint}</span> : null}
          </>
        );
        return (
          <li key={item.label}>
            {item.onOpen ? <button className="h-full min-h-20 w-full ds-card p-3 text-left transition-colors hover:border-gold/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none sm:p-4" onClick={item.onOpen} type="button">{body}</button>
              : <div className="h-full min-h-20 ds-card p-3 sm:p-4">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

type Column<Row> = Readonly<{
  key: string; label: string; value: (row: Row) => number | null; text?: (row: Row) => string; onOpen?: (row: Row) => void;
  /** Draws the value as a bar out of 100. */
  bar?: boolean;
}>;
const SHOWN = 10;
/** A table sorted by the column pressed, with every count a button to its list. On a phone it scrolls sideways under a fixed first column. */
function FigureTable<Row extends { label: string }>({ label, first, rows, columns, onName, keyOf = (row) => row.label, empty = "Nothing recorded in this view." }: {
  label: string; first: string; rows: readonly Row[]; columns: readonly Column<Row>[]; onName?: ((row: Row) => void) | undefined; keyOf?: (row: Row) => string; empty?: string;
}) {
  const [sort, setSort] = useState(columns[0]!.key);
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="py-6 text-center text-sm text-task-text-muted">{empty}</p>;
  const by = columns.find((column) => column.key === sort) ?? columns[0]!;
  const sorted = [...rows].sort((a, b) => (by.value(b) ?? -1) - (by.value(a) ?? -1));
  const shown = all ? sorted : sorted.slice(0, SHOWN);
  return (
    <>
      <div className="scroll-x -mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <table aria-label={label} className="w-full min-w-max text-sm">
          <thead>
            <tr className="text-xs text-task-text-muted">
              <th className="sticky left-0 z-[1] bg-task-bg py-2 pr-3 text-left font-semibold" scope="col">{first}</th>
              {columns.map((column) => (
                <th aria-sort={column.key === by.key ? "descending" : "none"} className="px-2 text-right font-semibold" key={column.key} scope="col">
                  <button className={cn("inline-flex min-h-9 items-center gap-1 hover:text-task-text", column.key === by.key && "text-task-text")} onClick={() => setSort(column.key)} title={`Sort by ${column.label}`} type="button">{column.label}{column.key === by.key ? <ArrowDown aria-hidden className="size-3" /> : null}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr className="border-t border-task-border" key={keyOf(row)}>
                <th className="sticky left-0 z-[1] max-w-44 bg-task-bg py-1 pr-3 text-left font-semibold text-task-text sm:max-w-64" scope="row">
                  {onName ? <button className="min-h-9 break-words text-left hover:text-gold-secondary hover:underline" onClick={() => onName(row)} title="Show only this" type="button">{row.label}</button> : <span className="block break-words py-1.5">{row.label}</span>}
                </th>
                {columns.map((column) => {
                  const value = column.value(row);
                  const text = column.text?.(row) ?? (value === null ? "–" : nf(value));
                  return (
                    <td className="px-2 text-right tabular-nums text-task-text" key={column.key}>
                      {column.bar ? (
                        <span className="inline-flex items-center justify-end gap-2"><span aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-task-muted">{value ? <span className="block h-full rounded-full" style={{ ...outcomeStyle("bought"), width: `${Math.min(100, value)}%` }} /> : null}</span><span className="w-12 text-right">{text}</span></span>
                      ) : column.onOpen && value ? <button aria-label={`${row.label}, ${column.label}: ${text}. Show the list`} className="min-h-9 min-w-9 text-right font-semibold hover:text-gold-secondary hover:underline" onClick={() => column.onOpen!(row)} type="button">{text}</button>
                        : <span className={cn(!value && "text-task-text-muted")}>{text}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > SHOWN ? <button aria-expanded={all} className="mt-2 min-h-10 text-sm font-semibold text-gold-secondary hover:underline" onClick={() => setAll((value) => !value)} type="button">{all ? "Show fewer" : `Show all ${nf(sorted.length)}`}</button> : null}
    </>
  );
}

const DIM_FILTER: Partial<Record<CrmDim, CrmFilterList>> = { state: "states", city: "cities", source: "sources", community: "communities", branch: "branches", salesperson: "salespeople" };
function DimTable({ dim, name, data, open, pick, leads = false, extra = [] }: { dim: CrmDim; name: string; leads?: boolean; extra?: readonly Column<CrmDimRow>[] } & Omit<TabProps, "navigate">) {
  const rows = data.dims[dim] ?? [];
  const list = DIM_FILTER[dim];
  const to = (key: string, what: string) => (row: CrmDimRow) => open(key, `${what}: ${row.label}`, { dim, key: row.key });
  const columns: Column<CrmDimRow>[] = [
    { key: "walkins", label: "Walk-ins", value: (row) => row.walkins, onOpen: to("walkins", "Walk-ins") },
    { key: "clients", label: "Unique clients", value: (row) => row.clients, onOpen: to("clients", "Clients") },
    { key: "buyers", label: "Buyers", value: (row) => row.buyers, onOpen: to("buyers", "Buyers") },
    { key: "non_buyers", label: "Non-buyers", value: (row) => row.non_buyers, onOpen: to("non_buyers", "Non-buyers") },
    { key: "rate", label: "Conversion", value: (row) => crmRate(row.buyers, row.clients), text: (row) => crmRateText(row.buyers, row.clients), bar: true },
    ...(leads ? [
      { key: "leads", label: "Leads", value: (row: CrmDimRow) => row.leads, onOpen: to("leads", "Leads") },
      { key: "leads_converted", label: "Leads converted", value: (row: CrmDimRow) => row.leads_converted, onOpen: to("leads_converted", "Converted leads") },
    ] : []),
    ...extra,
  ];
  return <FigureTable columns={columns} first={name} keyOf={(row) => row.key} label={`${name} figures`} onName={list ? (row) => pick(list, row.key, row.label) : undefined} rows={rows} />;
}

/** Buyers and non-buyers of one group as a bar with its conversion. */
function GroupBar({ label, clients, buyers, nonBuyers, onBuyers, onNonBuyers }: { label: string; clients: number; buyers: number; nonBuyers: number; onBuyers: () => void; onNonBuyers: () => void }) {
  const parts = [
    { key: "bought", label: "Buyers", value: buyers, style: outcomeStyle("bought"), onOpen: onBuyers },
    { key: "not_bought", label: "Non-buyers", value: nonBuyers, style: outcomeStyle("not_bought"), onOpen: onNonBuyers },
    { key: "other", label: "Order, repair or other visit", value: Math.max(0, clients - buyers - nonBuyers), style: outcomeStyle("other") },
  ];
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold text-task-text">{label} <span className="font-normal text-task-text-muted">{nf(clients)} clients</span></span><span className="shrink-0 tabular-nums text-task-text"><span className="font-semibold">{crmRateText(buyers, clients)}</span> bought</span></div>
      <SplitBar label={label} parts={parts} />
      <div className="mt-2"><LegendRow items={parts} /></div>
    </div>
  );
}

// CRM Performance --------------------------------------------------------------------------------------------
function Performance({ data, open, pick }: TabProps) {
  const rows = data.crms;
  const sum = (key: keyof CrmPerformanceRow) => rows.reduce((total, row) => total + Number(row[key]), 0);
  const t = data.totals;
  const to = (key: string, what: string) => (row: CrmPerformanceRow) => open(key, `${what}: ${row.label}`, { dim: "crm", key: row.key });
  const choose = (row: CrmPerformanceRow) => { if (row.key !== "none") pick("crms", row.key, row.label); };
  const columns: Column<CrmPerformanceRow>[] = [
    { key: "clients", label: "Clients", value: (row) => row.clients, onOpen: to("clients", "Clients attended") },
    { key: "new_clients", label: "New clients", value: (row) => row.new_clients, onOpen: to("new_clients", "New clients") },
    { key: "walkins", label: "Walk-ins", value: (row) => row.walkins, onOpen: to("walkins", "Walk-ins") },
    { key: "buyers", label: "Buyers", value: (row) => row.buyers, onOpen: to("buyers", "Buyers") },
    { key: "rate", label: "Conversion", value: (row) => crmRate(row.buyers, row.clients), text: (row) => crmRateText(row.buyers, row.clients), bar: true },
    ...CRM_PERFORMANCE_FIGURES.map((figure) => ({ key: figure.key, label: figure.short, value: (row: CrmPerformanceRow) => row[figure.key], onOpen: to(figure.key, figure.label) })),
    { key: "referrals", label: "Referrals", value: (row) => row.referrals },
    { key: "companions", label: "Came along", value: (row) => row.companions, onOpen: to("companions", "With family or friends") },
  ];
  return (
    <>
      <Tiles items={[
        { label: "Clients attended", value: t.clients ?? 0, hint: `${nf(t.walkins ?? 0)} walk-ins`, onOpen: () => open("clients", "Clients attended") },
        { label: "New clients attended", value: t.new_clients ?? 0, hint: `${crmRateText(t.new_clients ?? 0, t.clients ?? 0)} of clients`, onOpen: () => open("new_clients", "New clients") },
        { label: "Buyers", value: t.buyers ?? 0, hint: `${crmRateText(t.buyers ?? 0, t.clients ?? 0)} of clients`, onOpen: () => open("buyers", "Buyers") },
        { label: "Referrals taken", value: data.referrals.received, hint: `from ${nf(data.referrals.givers)} clients` },
        ...CRM_PERFORMANCE_FIGURES.map((figure) => ({ label: figure.label, value: sum(figure.key), hint: `${crmRateText(sum(figure.key), t.walkins ?? 0)} of walk-ins`, onOpen: () => open(figure.key, figure.label) })),
      ]} label="Team total" />
      <Card subtitle="Press a CRM's name to see only their work, a number for its list, or a heading to sort" title="Performance by CRM">
        <div className="hidden sm:block"><FigureTable columns={columns} empty="No walk-ins or referrals in this view." first="CRM" keyOf={(row) => row.key} label="CRM performance" onName={choose} rows={rows} /></div>
        {/* On a phone: a card for each CRM, so every figure is on the screen. */}
        <ul aria-label="CRM performance" className="space-y-3 sm:hidden">
          {rows.map((row) => (
            <li className="rounded-xl border border-task-border p-3" key={row.key}>
              <button className="flex min-h-11 w-full items-center justify-between gap-3 text-left" onClick={() => choose(row)} type="button"><span className="min-w-0 break-words font-semibold text-task-text">{row.label}</span><span className="shrink-0 text-sm tabular-nums text-task-text-muted"><span className="font-semibold text-task-text">{crmRateText(row.buyers, row.clients)}</span> bought</span></button>
              <ul className="mt-1 grid grid-cols-3 gap-1">
                {columns.filter((column) => column.key !== "rate").map((column) => {
                  const body = <><span className="block text-lg font-semibold tabular-nums leading-tight text-task-text">{nf(column.value(row) ?? 0)}</span><span className="block text-[11px] leading-tight text-task-text-muted">{column.label}</span></>;
                  return <li key={column.key}>{column.onOpen && column.value(row) ? <button className="min-h-12 w-full rounded-lg px-1 py-1 text-left hover:bg-task-muted" onClick={() => column.onOpen!(row)} type="button">{body}</button> : <div className="flex min-h-12 flex-col justify-center px-1 py-1">{body}</div>}</li>;
                })}
              </ul>
            </li>
          ))}
          {!rows.length ? <li className="py-4 text-center text-sm text-task-text-muted">No walk-ins or referrals in this view.</li> : null}
        </ul>
        <p className="mt-3 text-xs text-task-text-muted">Birthdays and anniversaries count only when the visit added the date; one already on record is not counted again. A testimonial, feedback form, review or follow counts when the form says Yes. A client two CRMs attended counts for both, and once in the team total.</p>
      </Card>
    </>
  );
}

// Clients and walk-ins ---------------------------------------------------------------------------------------
function Clients({ data, open }: TabProps) {
  const t = (key: string) => data.totals[key] ?? 0;
  const d = data.database;
  const findings = crmFindings({ totals: data.totals, dims: data.dims as Readonly<Record<string, readonly CrmDimRow[]>>, reasons: data.reasons, categories: data.categories, referrals: data.referrals });
  const tile = (key: string, label: string, hint?: string): Tile => ({ label, value: t(key), onOpen: () => open(key, label), ...(hint ? { hint } : {}) });
  return (
    <>
      {findings.length ? (
        <Card action={<Lightbulb aria-hidden className="size-5 text-gold-secondary" />} subtitle="Read from the numbers in this view" title="Key findings">
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">{findings.map((finding) => <div key={finding.title}><dt className="text-xs font-semibold text-task-text-muted">{finding.title}</dt><dd className="text-sm text-task-text">{finding.text}</dd></div>)}</dl>
        </Card>
      ) : null}
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-task-text">Walk-ins</h2>
        <Tiles items={[
          tile("walkins", "Total walk-ins", "every visit"), tile("clients", "Unique walk-ins", "people, each counted once"),
          { label: "Repeat walk-ins", value: t("walkins") - t("clients"), hint: `${nf(t("came_again"))} people came more than once`, onOpen: () => open("came_again", "Came more than once") },
          tile("buyers", "Walk-in buyers"), tile("non_buyers", "Walk-in non-buyers", `${nf(t("clients") - t("buyers") - t("non_buyers"))} more came for an order, repair or other visit`),
          { label: "Walk-in conversion", value: crmRateText(t("sales"), t("walkins")), hint: `${nf(t("sales"))} purchases ÷ ${nf(t("walkins"))} walk-ins`, onOpen: () => open("sales", "Purchases") },
          { label: "Unique customer conversion", value: crmRateText(t("buyers"), t("clients")), hint: `${nf(t("buyers"))} buyers ÷ ${nf(t("clients"))} people`, onOpen: () => open("buyers", "Walk-in buyers") },
          tile("new_buyers", "New buyers", "first purchase"), tile("repeat_buyers", "Repeat buyers", "had bought before"), tile("new_clients", "New clients", "first visit"),
        ]} label="Walk-ins" />
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card subtitle="New clients are on their first store visit; existing clients came before, or their form says Existing Client" title="NBD and NCRR">
          <div className="space-y-5">
            <GroupBar buyers={t("nbd_buyers")} clients={t("new_clients")} label="NBD · New clients" nonBuyers={t("nbd_non_buyers")} onBuyers={() => open("nbd_buyers", "NBD buyers")} onNonBuyers={() => open("nbd_non_buyers", "NBD non-buyers")} />
            <GroupBar buyers={t("ncrr_buyers")} clients={t("existing_clients")} label="NCRR · Existing clients" nonBuyers={t("ncrr_non_buyers")} onBuyers={() => open("ncrr_buyers", "NCRR buyers")} onNonBuyers={() => open("ncrr_non_buyers", "NCRR non-buyers")} />
          </div>
        </Card>
        <Card subtitle="People added to CRM V2 in this period, by a visit, referral or form, and whether they have bought by today" title="Leads">
          <ul className="grid grid-cols-3 gap-2 text-center">
            {([["leads", "Total leads", d.leads], ["leads_converted", "Converted", d.leads_converted], ["leads_open", "Not converted", d.leads_open]] as const).map(([key, label, value]) => (
              <li key={key}><button className="w-full rounded-xl bg-task-muted px-2 py-3 hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => open(key, label)} type="button"><span className="block text-2xl font-semibold tabular-nums text-task-text">{nf(value)}</span><span className="block text-xs text-task-text-muted">{label}</span></button></li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-task-text">{crmRateText(d.leads_converted, d.leads)} of leads became buyers.</p>
          <h3 className="mt-5 text-sm font-semibold text-task-text">All clients in CRM V2 up to this date</h3>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
            {([["db_clients", "Clients", d.clients], ["db_buyers", "Buyers", d.buyers], ["db_non_buyers", "Non-buyers", d.non_buyers]] as const).map(([key, label, value]) => <div key={key}><dt className="text-xs text-task-text-muted">{label}</dt><dd><button className="min-h-9 text-lg font-semibold tabular-nums text-task-text hover:underline" onClick={() => open(key, label)} type="button">{nf(value)}</button></dd></div>)}
          </dl>
        </Card>
      </div>
    </>
  );
}

// Sources and places -----------------------------------------------------------------------------------------
function Sources(props: TabProps) {
  const { data, open } = props;
  const zones = (data.dims.zone ?? []).filter((row) => row.key !== "NONE");
  return (
    <>
      <Card subtitle="Walk-ins by the source on their form; leads by where the client first came from. Sale amounts are not recorded at a walk-in, so business is counted in buyers" title="Marketing sources"><DimTable {...props} dim="source" leads name="Source" /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card subtitle="By the state on the client's record" title="Maharashtra and other states">
          {zones.length ? <div className="space-y-5">{zones.map((row) => <GroupBar buyers={row.buyers} clients={row.clients} key={row.key} label={row.label} nonBuyers={row.non_buyers} onBuyers={() => open("buyers", `Buyers: ${row.label}`, { dim: "zone", key: row.key })} onNonBuyers={() => open("non_buyers", `Non-buyers: ${row.label}`, { dim: "zone", key: row.key })} />)}</div> : <p className="py-6 text-center text-sm text-task-text-muted">No state is recorded in this view.</p>}
        </Card>
        <Card title="States"><DimTable {...props} dim="state" name="State" /></Card>
      </div>
      <Card subtitle="Press a heading to sort: by buyers for the top cities, by leads for where interest is" title="Cities"><DimTable {...props} dim="city" leads name="City" /></Card>
      <Card subtitle="The Community / caste answer as it was recorded. The form has no separate religion question, and none is guessed" title="Religion / community">
        <DimTable {...props} dim="community" extra={[
          { key: "new_buyers", label: "New buyers", value: (row) => row.new_buyers, onOpen: (row) => open("new_buyers", `New buyers: ${row.label}`, { dim: "community", key: row.key }) },
          { key: "repeat_buyers", label: "Repeat buyers", value: (row) => row.buyers - row.new_buyers, onOpen: (row) => open("repeat_buyers", `Repeat buyers: ${row.label}`, { dim: "community", key: row.key }) },
          { key: "clients_total", label: "All clients", value: (row) => row.clients_total, onOpen: (row) => open("db_clients", `All clients: ${row.label}`, { dim: "community", key: row.key }) },
        ]} name="Community" />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Stores"><DimTable {...props} dim="branch" name="Store" /></Card>
        <Card title="Salespeople"><DimTable {...props} dim="salesperson" name="Salesperson" /></Card>
      </div>
    </>
  );
}

// Products and reasons ---------------------------------------------------------------------------------------
function Products({ data, open, pick }: TabProps) {
  const t = (key: string) => data.totals[key] ?? 0;
  const nonBuyers = t("non_buyers");
  const low = new Set(crmLowConversionCategories(data.categories).map((row) => row.label));
  const mostBought = [...data.categories].sort((a, b) => b.bought - a.bought)[0];
  const [by, setBy] = useState<"source" | "city" | "category">("source");
  type Category = CrmAnalytics["categories"][number];
  const to = (key: string, what: string) => (row: { label: string }) => open(key, `${what}: ${row.label}`, { dim: "category", key: row.label });
  return (
    <>
      <Card subtitle="People who visited and left without buying. One person can give more than one reason" title="Why clients did not buy">
        <ul className="mb-5 grid grid-cols-3 gap-2 text-center">
          {([["non_buyers", "Non-buyers", nonBuyers], ["nbd_non_buyers", "New clients", t("nbd_non_buyers")], ["ncrr_non_buyers", "Existing clients", t("ncrr_non_buyers")]] as const).map(([key, label, value]) => (
            <li key={key}><button className="w-full rounded-xl bg-task-muted px-2 py-3 hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => open(key, label === "Non-buyers" ? label : `Non-buyers: ${label.toLowerCase()}`)} type="button"><span className="block text-2xl font-semibold tabular-nums text-task-text">{nf(value)}</span><span className="block text-xs text-task-text-muted">{label}</span></button></li>
          ))}
        </ul>
        {data.reasons.length ? (
          <ul className="-mx-2 space-y-0.5">
            {data.reasons.map((row) => (
              <li key={row.label}>
                <button aria-label={`${row.label}: ${row.clients} non-buyers, ${crmRateText(row.clients, nonBuyers)}. Show the list`} className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => open("non_buyers", `Did not buy: ${row.label}`, { dim: "reason", key: row.label })} type="button">
                  <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 text-task-text">{row.label}</span><span className="shrink-0 tabular-nums text-task-text"><span className="font-semibold">{nf(row.clients)}</span> <span className="text-xs text-task-text-muted">{crmRateText(row.clients, nonBuyers)} · {nf(row.new_clients)} new</span></span></span>
                  <span aria-hidden className="mt-1 block h-2 overflow-hidden rounded-full bg-task-muted"><span className="block h-full rounded-full" style={{ ...outcomeStyle("not_bought"), width: `${crmRate(row.clients, nonBuyers) ?? 0}%` }} /></span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="py-4 text-center text-sm text-task-text-muted">No reasons are recorded in this view.</p>}
        {data.reasons_missing ? <p className="mt-2 text-xs text-task-text-muted">{nf(data.reasons_missing)} non-buyers have no reason on their form.</p> : null}
      </Card>
      {data.reasons_by.length ? (
        <Card action={<Segmented label="Show reasons by" onChange={setBy} options={[{ value: "source", label: "Source" }, { value: "city", label: "City" }, { value: "category", label: "Category" }]} value={by} />} subtitle="Non-buyers who gave the reason, for the five main reasons" title={`Reasons by ${by}`}><ReasonMatrix by={by} data={data} /></Card>
      ) : null}
      <Card subtitle="People who saw and bought each category. A category bought or ordered counts as seen" title="Category demand">
        {data.categories.length ? <p className="mb-3 text-sm text-task-text">Most seen: <span className="font-semibold">{data.categories[0]!.label}</span>.{mostBought?.bought ? <> Most bought: <span className="font-semibold">{mostBought.label}</span>.</> : null}{low.size ? <> High interest, low conversion: <span className="font-semibold">{[...low].join(", ")}</span>.</> : null}</p> : null}
        <FigureTable<Category> columns={[
          { key: "viewed", label: "Saw it", value: (row) => row.viewed, onOpen: to("viewed", "Saw") },
          { key: "bought", label: "Bought it", value: (row) => row.bought, onOpen: to("bought", "Bought") },
          { key: "not", label: "Did not buy it", value: (row) => row.viewed - row.bought, onOpen: to("not_bought", "Saw, did not buy") },
          { key: "rate", label: "Conversion", value: (row) => crmRate(row.bought, row.viewed), text: (row) => crmRateText(row.bought, row.viewed), bar: true },
          { key: "ordered", label: "Ordered", value: (row) => row.ordered, onOpen: to("ordered", "Ordered") },
        ]} first="Category" label="Category demand" onName={(row) => pick("categories", row.label, row.label)} rows={data.categories} />
      </Card>
      <Card subtitle={`The tag numbers written in walk-in forms${data.products_total > data.products.length ? `: the ${data.products.length} most seen of ${nf(data.products_total)}` : ""}`} title="Products">
        <FigureTable columns={[
          { key: "viewed", label: "Saw it", value: (row) => row.viewed, onOpen: (row) => open("viewed", `Saw ${row.label}`, { dim: "product", key: row.label }) },
          { key: "bought", label: "Bought it", value: (row) => row.bought, onOpen: (row) => open("bought", `Bought ${row.label}`, { dim: "product", key: row.label }) },
        ]} empty="No tag numbers are written in these forms." first="Tag" label="Products" onName={(row) => pick("products", row.label, row.label)} rows={data.products} />
      </Card>
    </>
  );
}

function ReasonMatrix({ data, by }: { data: CrmAnalytics; by: "source" | "city" | "category" }) {
  const reasons = data.reasons.slice(0, 5).map((row) => row.label);
  const rows = new Map<string, Record<string, number>>();
  for (const cell of data.reasons_by) if (cell.dim === by && reasons.includes(cell.reason)) rows.set(cell.label, { ...rows.get(cell.label), [cell.reason]: cell.clients });
  const list = [...rows].map(([label, counts]) => ({ label, counts, total: Object.values(counts).reduce((sum, n) => sum + n, 0) })).sort((a, b) => b.total - a.total);
  return <FigureTable<(typeof list)[number]> columns={reasons.map((reason) => ({ key: reason, label: reason, value: (row: (typeof list)[number]) => row.counts[reason] ?? 0 }))} first={by === "source" ? "Source" : by === "city" ? "City" : "Category"} key={by} label={`Reasons by ${by}`} rows={list} />;
}

// Referrals and family ---------------------------------------------------------------------------------------
function Referrals({ data, open, navigate }: TabProps) {
  const r = data.referrals, f = data.family, sales = data.totals.sales ?? 0;
  const client = (row: { client_code: string; client_name: string | null }): ReactNode => <AppLink href={crmCustomerPath(row.client_code)} navigate={navigate}>{row.client_name || row.client_code}</AppLink>;
  return (
    <>
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-task-text">Referrals</h2>
        <Tiles items={[
          { label: "Clients who gave referrals", value: r.givers }, { label: "Referrals received", value: r.received, hint: "from Add Referrals and walk-in forms, each person once" },
          { label: "Referred people who came", value: r.came, hint: `${crmRateText(r.came, r.received)} of referrals` }, { label: "Referred people who bought", value: r.bought, hint: `${crmRateText(r.bought, r.received)} referral conversion` },
          { label: "Purchases from referrals", value: crmRateText(r.sales, sales), hint: `${nf(r.sales)} of ${nf(sales)} purchases, by any referred client` },
        ]} label="Referrals" />
        <Card subtitle="The ten who gave the most" title="Top referral givers">
          <PeopleTable columns={["Given", "Came", "Bought"]} empty="No referrals in this view." rows={r.top.map((row) => ({ key: row.client_code, name: client(row), values: [row.given, row.came, row.bought] }))} />
        </Card>
      </section>
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-task-text">Families</h2>
        <Tiles items={[
          { label: "Clients with a family", value: f.clients, hint: `in ${nf(f.families)} families` }, { label: "Family members on record", value: f.members, hint: "besides each main client", onOpen: () => open("family_members", "Family members") },
          { label: "New family members", value: f.members_new, hint: "added in this period", onOpen: () => open("family_members_new", "New family members") },
          { label: "Family walk-ins", value: f.walkins }, { label: "Family buyers", value: f.buyers, hint: `${crmRateText(f.sales, sales)} of all purchases` },
          { label: "Referrals inside a family", value: r.family }, { label: "Came along", value: f.companions, hint: "family and friends written in walk-in forms", onOpen: () => open("companions", "With family or friends") },
        ]} label="Families" />
        <Card subtitle="Open the client for each member and their purchase history" title="Families in this period">
          <PeopleTable columns={["Members", "Walk-ins", "Buyers"]} empty="No family visited in this view." rows={f.top.map((row) => ({ key: row.household, name: client(row), values: [row.members, row.walkins, row.buyers] }))} />
        </Card>
      </section>
    </>
  );
}

function PeopleTable({ rows, columns, empty }: { rows: readonly { key: string; name: ReactNode; values: readonly number[] }[]; columns: readonly string[]; empty: string }) {
  if (!rows.length) return <p className="py-4 text-center text-sm text-task-text-muted">{empty}</p>;
  return (
    <table className="w-full text-sm">
      <thead><tr className="text-xs text-task-text-muted"><th className="py-2 text-left font-semibold" scope="col">Client</th>{columns.map((column) => <th className="px-2 py-2 text-right font-semibold" key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr className="border-t border-task-border" key={row.key}><td className="py-2.5 pr-2">{row.name}</td>{row.values.map((value, at) => <td className="px-2 py-2.5 text-right tabular-nums text-task-text" key={columns[at]}>{nf(value)}</td>)}</tr>)}</tbody>
    </table>
  );
}
