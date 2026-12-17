import { marketingRead } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { InfoNote } from "@/components/InfoNote";
import { CrmPageHeader, Panel } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { Bar, FilterBar, Loaded, Table, inUnit, num, pct, rupees, useFilters, useLoad, useMarket, type Any } from "./kit";

type Card = readonly [title: string, value: string, to: string | null, flag?: "late" | "main" | undefined];

/** Figures in a row. Each opens the records it was counted from, with the same filters. */
function Cards({ cards }: { cards: readonly Card[] }) {
  const { go } = useMarket();
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {cards.map(([title, value, to, flag]) => {
        const body = <><span className={cn("block text-xl font-semibold tabular-nums", flag === "late" && value !== "0" && "text-danger")}>{value}</span><span className="block text-xs text-task-text-muted">{title}</span></>;
        const style = cn("min-h-16 rounded-xl border border-task-border bg-task-bg px-3 py-2 text-left", flag === "main" && "border-gold/50 bg-gold/10");
        return to ? <button className={cn(style, "hover:border-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold")} key={title} onClick={() => go(to)} type="button">{body}</button> : <div className={style} key={title}>{body}</div>;
      })}
    </div>
  );
}

export function Overview() {
  const { boot, go, search } = useMarket();
  const { filters } = useFilters();
  const state = useLoad(() => marketingRead<Any>("marketing_dashboard", { p_filters: filters as Json }), [JSON.stringify(filters)]);
  const link = (page: string, extra: Readonly<Record<string, string>> = {}) => {
    const params = new URLSearchParams(search);
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
    return `/marketing/${page}${params.size ? `?${params}` : ""}`;
  };
  return (
    <>
      <CrmPageHeader title="Marketing Overview" />
      <FilterBar />
      <Loaded state={state}>{(data) => {
        const { activities: a, campaigns: c, agencies: g, money: m, outcomes: o } = data;
        const list = (text: string, key: string, value: string, flag?: "late" | "main"): Card => [text, num(a[key]), link("activities", { state: value }), flag];
        return (
          <div className="space-y-4">
            <Panel title="What are we planning?"><Cards cards={[
              ["Campaigns", num(c.total), link("campaigns"), "main"], ["In planning", num(c.planning), link("campaigns", { campaign_status: "draft,planning,awaiting_approval" })], ["Approved", num(c.approved), link("campaigns", { campaign_status: "approved,scheduled" })], ["Running", num(c.active), link("campaigns", { campaign_status: "live,on_hold" })],
              ["Starting later", num(c.upcoming), link("campaigns", { campaign_status: "approved,scheduled" })], ["Execution completed", num(c.completed), link("campaigns", { campaign_status: "execution_completed,awaiting_performance,awaiting_final_review" })], ["Closed", num(c.closed), link("campaigns", { campaign_status: "closed" })],
              list("Planned activities", "planned", "planned"), list("Still to approve", "scope_pending", "scope_pending"), ...(g ? [["Agency plans pending", num(g.plans_pending), link("reports", { report: "pending_plans" })] as Card] : []),
            ]} /></Panel>
            <Panel action={<InfoNote label="activities" text="Only approved activities that are carried out themselves are counted, never the headings above them. Overdue and due today are also part of the other figures." />} title="What is being executed?"><Cards cards={[
              list("Approved activities", "approved", "approved", "main"), list("In progress", "in_progress", "in_progress"), list("Not started", "pending", "pending"), list("Waiting", "waiting", "waiting"), list("Blocked", "blocked", "blocked", "late"), list("Overdue (also counted above)", "overdue", "overdue", "late"), list("Due today (also counted above)", "due_today", "due_today"),
              ...(g ? [["Active agencies", num(g.active), "/marketing/agencies?status=active"], ["Approved proposals", num(g.proposals_approved), null], ["Agency deliverables pending", num(g.deliverables_pending), link("reports", { report: "deliverables" })], ["Agency deliverables late", num(g.deliverables_delayed), link("reports", { report: "deliverables" }), "late"]] as Card[] : []),
            ]} /></Panel>
            <Panel title="What is completed or delayed?"><Cards cards={[
              list("Completed", "completed", "completed", "main"), ["Completion", pct(a.completion_pct), null], ["On time", pct(a.on_time_pct), link("activities", { state: "on_time" })], list("Completion reports pending", "completion_pending", "completion_pending"), ["Reports sent", num(a.reports_submitted), link("activities", { report_status: "submitted,resubmitted,under_verification,approved,finalised" })],
              ["Reports to verify", num(a.reports_to_verify), link("activities", { report_status: "submitted,resubmitted,under_verification" })], ["Corrections needed", num(a.reports_corrections), link("activities", { report_status: "corrections_required" }), "late"], ["Reports approved", num(a.reports_approved), link("activities", { report_status: "approved,finalised" })],
              list("Performance reports pending", "performance_pending", "performance_pending", "late"), list("Final performance reports", "performance_done", "performance_done"), ...(g ? [["Agency deliverables accepted", num(g.deliverables_completed), link("reports", { report: "deliverables" })] as Card] : []),
            ]} /></Panel>
            {m ? <Panel action={<InfoNote label="money" text={m.basis === "campaigns" ? "The approved budget and expenses of the campaigns in these filters. Committed, spent, invoiced and paid are stages of the same money and are not added together." : "With a channel, workstream, agency, store or person chosen, the budgets and expenses of those activities."} />} title="How much have we spent?"><Cards cards={[
              ["Approved budget", rupees(m.approved_budget), link("campaigns"), "main"], ["Committed", rupees(m.committed), link("money")], ["Spent", rupees(m.actual), link("money")], ["Left", rupees(m.remaining), null], ["Budget used", pct(m.utilisation), null], ["Paid", rupees(m.paid), link("money", { tab: "payments" })], ["Outstanding", rupees(m.outstanding), link("money", { tab: "invoices" })],
              ["Outside campaigns", rupees(m.other), link("money")], ["Waiting for approval", rupees(m.waiting), link("approvals")],
            ]} /></Panel> : null}
            <Panel action={<InfoNote label="results" text="Confirmed results linked to a client, visit or order, each counted once. N/A means nothing has been recorded, which is not the same as zero." />} title="What results have we achieved?">
              <Cards cards={(o.recorded ? [["Leads", num(o.leads)], ["Qualified leads", num(o.qualified_leads)], ["Appointments", num(o.appointments)], ["Store visits", num(o.store_visits)], ["New customers", num(o.new_customers)], ["Buyers", num(o.buyers)], ["Orders", num(o.orders)], ...(boot.sees_money ? [["Confirmed revenue", inUnit(o.revenue, "currency")], ["Reported by agencies", inUnit(o.revenue_reported, "currency")], ["Estimated", inUnit(o.revenue_estimated, "currency")], ["Cost per lead", inUnit(o.cost_per_lead, "currency")], ["Cost per new customer", inUnit(o.cac, "currency")], ["ROAS", inUnit(o.roas)]] : []), ["Not confirmed yet", num(o.unverified)]] : [["Confirmed results", "N/A"]]).map(([title, value]) => [title!, value!, o.recorded ? link("reports", { report: "revenue" }) : null] as Card)} />
              {data.kpis.length ? <div className="mt-4"><h3 className="mb-2 text-sm font-semibold">From verified performance reports</h3><Table columns={[["name", "KPI"], ["target", "Target", "unit"], ["actual", "Actual", "unit"], ["unverified", "Not verified yet", "num"], ["note", "Note"]]} rows={data.kpis} /></div> : null}
            </Panel>
            <div className="grid gap-4 xl:grid-cols-2">
              {([["Online and offline", data.by_channel, "channel_id"], ["Workstreams", data.by_workstream, "workstream_id"]] as const).map(([title, rows, key]) => <Panel key={title} title={title}><ul className="space-y-1">{rows.map((row: Any) => <li key={row.key ?? "none"}><button className="grid w-full grid-cols-[minmax(0,1fr)_auto_7rem] items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-task-muted" disabled={!row.key} onClick={() => go(link("activities", { [key]: row.key, state: "approved" }))} type="button"><span className="truncate">{row.label}</span><span className="text-xs tabular-nums text-task-text-muted">{row.completed} of {row.approved}{row.overdue ? <span className="text-danger"> · {row.overdue} late</span> : null}</span><Bar value={row.completion_pct} /></button></li>)}</ul></Panel>)}
            </div>
            {data.attention.length ? <Panel title="Needs attention"><Table columns={[["name", "Activity"], ["campaign", "Campaign"], ["owner_id", "Internal owner", "name"], ["agency_id", "Agency", "name"], ["planned_end", "Due", "date"], ["execution_status", "Execution", "status"], ["blocker", "Blocker"]]} onOpen={(row) => go(`/marketing/activities/${row.id}`)} rows={data.attention} /></Panel> : null}
          </div>
        );
      }}</Loaded>
    </>
  );
}
