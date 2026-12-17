import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Printer } from "lucide-react";
import { achievement, campaignTree, label, type ActivityRow, type ColumnDef, type TreeNode } from "@jewelos/core/marketing";
import { marketingRead, marketingWrite } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button, Notice } from "@/components/ui";
import { BackButton, CrmPageHeader, Pager, Panel, Segmented } from "@/features/customers/crmUi";
import { InfoNote } from "@/components/InfoNote";
import { cn } from "@/lib/utils";
import { ActivityTable } from "./Activities";
import { Files, History, Targets } from "./parts";
import { Ask, AddButton, Bar, Facts, FilterBar, Loaded, Mini, RecordForm, Status, Table, day, inUnit, instant, num, pct, printDocument, rupees, useFilters, useLoad, useMarket, useRun, type Any, type Question } from "./kit";

const COLUMNS: readonly ColumnDef[] = [["name", "Campaign"], ["ref", "ID"], ["brand_id", "Brand", "name"], ["status", "Status", "status"], ["proposed_start", "Start", "date"], ["proposed_end", "End", "date"], ["owner_id", "Owner", "name"], ["approved", "Activities", "num"], ["completion", "Completion", "pct"], ["overdue", "Overdue", "num"], ["approved_budget", "Approved budget", "money"], ["actual", "Spent", "money"]];

/** "12 confirmed, 30 in verified reports": each figure with where it comes from, or N/A when there is none. */
const sources = (...items: readonly (readonly [value: unknown, from: string, unit?: string])[]): string => items.filter(([value]) => value !== null && value !== undefined).map(([value, from, unit]) => `${inUnit(value, unit)} ${from}`).join(", ") || "N/A";

export function Campaigns() {
  const { boot, go } = useMarket();
  const { filters, raw, set } = useFilters();
  const [form, setForm] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [ask, setAsk] = useState<Question | null>(null);
  const page = Number(raw.get("page") ?? 0);
  const state = useLoad(() => marketingRead<Any>("marketing_campaigns", { p_filters: { ...filters, templates } as Json, p_limit: 25, p_offset: page * 25 }), [JSON.stringify(filters), page, templates]);
  return (
    <>
      <CrmPageHeader actions={boot.can.manage ? <AddButton onClick={() => setForm(true)}>New campaign</AddButton> : null} title="Campaigns" />
      <FilterBar searchLabel="Find a campaign" status={["campaign_status"]} />
      <Segmented className="mb-3" label="Kind" onChange={(value) => setTemplates(value === "templates")} options={[{ value: "campaigns", label: "Campaigns" }, { value: "templates", label: "Templates" }]} value={templates ? "templates" : "campaigns"} />
      <Loaded state={state}>{(data) => <>
        <Table actions={templates ? (row) => <Mini onClick={() => setAsk({ title: `New campaign from ${row.name}`, fields: [["name", "Campaign name", "text", "r"], ["start", "Start", "date", "r"]], start: { name: row.name }, confirm: "Create", done: "Campaign created", run: async (_, values) => { const made = await marketingWrite<Any>("marketing_duplicate_campaign", { p_id: row.id, p_data: values as Json }); go(`/marketing/campaigns/${made.id}`); } })}>Use</Mini> : undefined}
          columns={COLUMNS} empty={templates ? "No templates yet" : "No campaigns found"} emptyHint={templates ? "Open a campaign and choose Save as template." : "Change the filters or add a campaign."} onOpen={(row) => go(`/marketing/campaigns/${row.id}`)} rows={data.rows.map((row: Any) => ({ ...row, completion: row.approved ? Math.round(row.completed * 1000 / row.approved) / 10 : null }))} />
        <Pager onPage={(next) => set({ page: next ? String(next) : null })} page={page} size={25} total={data.total} />
      </>}</Loaded>
      {form ? <RecordForm defaults={{ owner_id: boot.me, kind: "campaign", reach: "branches" }} entity="campaign" onClose={() => setForm(false)} onSaved={(saved) => go(`/marketing/campaigns/${saved.id}`)} title="New campaign" /> : null}
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

// The tree ---------------------------------------------------------------------------------------------------------------------
function Node({ node, depth, open, toggle, onOpen }: { node: TreeNode; depth: number; open: ReadonlySet<string>; toggle: (key: string) => void; onOpen: (id: string) => void }) {
  const { boot } = useMarket();
  const expanded = open.has(node.key);
  return (
    <li className={cn("relative", depth && "pl-4 sm:pl-6 before:absolute before:left-2 before:top-0 before:h-full before:border-l before:border-gold/50 before:content-[''] after:absolute after:left-2 after:top-7 after:w-2 sm:after:w-3 after:border-t after:border-gold/50 after:content-[''] last:before:h-7")}>
      {depth ? <ChevronRight aria-hidden className="absolute left-[0.9rem] top-[1.35rem] hidden size-3 text-gold-secondary sm:block" /> : null}
      <div className={cn("mb-2 flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl sm:flex-nowrap border bg-task-bg px-3 py-2 text-sm", depth ? "border-task-border" : "border-gold/60 bg-gold/10")}>
        {node.children.length ? <button aria-expanded={expanded} aria-label={`${expanded ? "Close" : "Open"} ${node.label}`} className="-ml-1 flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-task-muted" onClick={() => toggle(node.key)} type="button">{expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button> : null}
        <div className="min-w-0 flex-1 basis-2/3 sm:basis-0"><p className="text-[11px] uppercase tracking-wide text-task-text-muted">{label(node.kind)}</p>
          {node.activityId ? <button className="break-words text-left font-semibold underline-offset-2 hover:underline" onClick={() => onOpen(node.activityId!)} type="button">{node.label}</button> : <p className="break-words font-semibold">{node.label}</p>}</div>
        {node.activityId ? <Status late={node.overdue > 0} value={node.status === "not_approved" ? "not_requested" : node.status} /> : <div className="flex w-full flex-col gap-0.5 text-xs tabular-nums text-task-text-muted sm:w-auto sm:items-end"><Bar value={node.completion} /><span>{node.completed} done · {node.inProgress} in progress · {node.pending} to do of {node.approved}{node.planned > node.approved ? ` (+${node.planned - node.approved} to approve)` : ""}{node.overdue ? <span className="text-danger"> · {node.overdue} overdue</span> : null}</span></div>}
        {boot.sees_money ? <div className="hidden w-32 shrink-0 text-right text-xs tabular-nums sm:block"><span className="block font-semibold">{rupees(node.budget)}</span><span className="text-task-text-muted">spent {rupees(node.actual)}</span></div> : null}
      </div>
      {expanded && node.children.length ? <ul>{node.children.map((child) => <Node depth={depth + 1} key={child.key} node={child} onOpen={onOpen} open={open} toggle={toggle} />)}</ul> : null}
    </li>
  );
}
function Tree({ campaign, money, rows }: { campaign: string; money: Any | null; rows: readonly ActivityRow[] }) {
  const { name, go } = useMarket();
  const tree = useMemo(() => { const root = campaignTree(campaign, rows, name); /* The campaign also has costs that belong to no activity. */ return money ? { ...root, budget: money.approved_budget ?? root.budget, actual: money.actual } : root; }, [campaign, money, name, rows]);
  const keys = (node: TreeNode): string[] => node.children.length ? [node.key, ...node.children.flatMap(keys)] : [];
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([tree.key, ...tree.children.map((child) => child.key)]));
  return (
    <div>
      <div className="mb-2 flex gap-1"><Mini onClick={() => setOpen(new Set(keys(tree)))}>Open all</Mini><Mini onClick={() => setOpen(new Set([tree.key]))}>Close all</Mini></div>
      <ul className="max-w-5xl"><Node depth={0} node={tree} onOpen={(id) => go(`/marketing/activities/${id}`)} open={open} toggle={(key) => setOpen((old) => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; })} /></ul>
    </div>
  );
}

// One campaign -------------------------------------------------------------------------------------------------------------------
const ACTIONS: Readonly<Record<string, readonly string[]>> = { draft: ["plan"], approved: ["schedule", "go_live", "hold"], scheduled: ["go_live", "hold"], live: ["complete_execution", "hold"], on_hold: ["resume"], execution_completed: ["reopen"], awaiting_performance: ["reopen"], closed: ["reopen"], cancelled: ["reopen"] };
const ACTION_WORDS: Readonly<Record<string, string>> = { plan: "Start planning", schedule: "Schedule", go_live: "Go live", hold: "Put on hold", resume: "Resume", complete_execution: "Complete execution", cancel: "Cancel campaign", reopen: "Reopen" };
const PLAN_FIELDS = ["name", "brand_id", "proposed_start", "proposed_end", "reach", "branch_ids", "cities", "objective", "proposition", "offer_details", "expected_leads", "expected_qualified", "expected_appointments", "expected_footfall", "expected_new_customers", "expected_sales"];

export function CampaignPage({ id }: { id: string }) {
  const { boot, go, search, name } = useMarket();
  const state = useLoad(() => marketingRead<Any>("marketing_campaign", { p_id: id }), [id]);
  const [form, setForm] = useState<"edit" | "activity" | "profit" | "change" | "result" | "code" | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const tab = search.get("tab") ?? "activities";
  const { run } = useRun();
  return <Loaded state={state}>{(data) => {
    const c = data.campaign; const mine = data.may_plan; const approved = !!c.approved_at;
    const closed = ["closed", "cancelled"].includes(c.status); const locked = closed || c.status.startsWith("awaiting_final") || c.status === "awaiting_approval";
    const act = (action: string) => setAsk({ title: ACTION_WORDS[action]!, confirm: ACTION_WORDS[action]!, danger: action === "cancel", ...(["hold", "cancel", "reopen"].includes(action) ? { label: "Reason", required: true } : action === "complete_execution" ? { label: data.open.open_activities + data.open.unapproved_activities ? `${data.open.open_activities + data.open.unapproved_activities} activities are not complete. Why is the campaign complete without them?` : "Remarks" } : {}),
      fields: action === "go_live" || action === "complete_execution" ? [["date", "Date", "date"]] : [], start: { date: boot.today }, run: (note, values) => marketingWrite("marketing_campaign_action", { p_id: id, p_version: c.version, p_action: action, p_data: { ...values, note } as Json }) });
    const approval = (category: string, title: string, extra: Partial<Question> & { payload?: (values: Any) => Any } = {}) => setAsk({ title, confirm: "Send for approval", done: "Sent for approval", label: "Note for the approver", ...extra, run: (note, values) => marketingWrite("marketing_request_approval", { p_category: category, p_entity: "campaign", p_id: id, p_payload: (extra.payload?.(values) ?? {}) as Json, p_reason: note || null }) });
    const openCount = data.open.open_activities + data.open.unapproved_activities + data.open.pending_performance + data.open.pending_approvals;
    return (
      <>
        <CrmPageHeader back={<BackButton label="Campaigns" onClick={() => go("/marketing/campaigns")} />} meta={<span className="flex flex-wrap items-center gap-2">{c.ref}<Status value={c.status} />{c.settlement_open ? <Status value="part_paid" /> : null}<span>{c.brand_id ? name(c.brand_id) : "Shared"}</span><span>{day(c.actual_start ?? c.proposed_start)} to {day(c.actual_end ?? c.proposed_end)}</span></span>} title={c.name}
          actions={mine ? <>
            {!c.is_template && !approved && ["draft", "planning"].includes(c.status) ? <Button onClick={() => approval("campaign_plan", "Send the plan for approval")}>Send for approval</Button> : null}
            {["execution_completed", "awaiting_performance"].includes(c.status) ? <Button onClick={() => approval("campaign_closure", "Ask to close this campaign", { label: openCount ? "Exceptions: what stays open and why" : "Remarks", required: openCount > 0, text: openCount ? `Still open: ${data.open.open_activities + data.open.unapproved_activities} activities, ${data.open.pending_performance} performance reports, ${data.open.pending_approvals} approvals.` : null })}>Ask to close</Button> : null}
            {c.is_template ? null : (ACTIONS[c.status] ?? []).filter((action) => action !== "reopen" || boot.can.approve).map((action, index) => <Button key={action} onClick={() => act(action)} variant={index ? "ghost" : "secondary"}>{ACTION_WORDS[action]}</Button>)}
            {locked ? null : <Button onClick={() => setForm("edit")} variant="ghost">Edit</Button>}
            <details className="relative"><summary className="inline-flex min-h-10 cursor-pointer list-none items-center rounded-full px-3 text-sm font-semibold text-task-text-muted hover:bg-task-muted">More</summary><div className="absolute right-0 z-10 flex w-56 flex-col items-start rounded-xl border border-task-border bg-task-bg p-2 shadow-lift">
              {approved && !locked ? <><Mini onClick={() => setForm("change")}>Request a plan change</Mini>{boot.sees_money ? <Mini onClick={() => approval("campaign_budget", "Request a budget change", { fields: [["approved_budget", "New budget", "money", "r"]], start: { approved_budget: c.approved_budget }, label: "Reason", required: true, payload: (values) => ({ approved_budget: values.approved_budget }) })}>Request a budget change</Mini> : null}</> : null}
              {!closed ? <Mini onClick={() => approval("campaign_concept", "Ask for approval of the concept")}>Ask for concept approval</Mini> : null}
              {boot.can.manage ? <><Mini onClick={() => setAsk({ title: "Duplicate campaign", text: "Copies the plan and activities, not the results, expenses or reports.", fields: [["name", "Campaign name", "text", "r"], ["start", "Start", "date"]], start: { name: `${c.name} (copy)`, start: c.proposed_start }, confirm: "Duplicate", run: async (_, values) => { const made = await marketingWrite<Any>("marketing_duplicate_campaign", { p_id: id, p_data: values as Json }); go(`/marketing/campaigns/${made.id}`); } })}>Duplicate</Mini><Mini onClick={() => void run(() => marketingWrite("marketing_duplicate_campaign", { p_id: id, p_data: { name: c.name, as_template: true } }), "Template saved")}>Save as template</Mini></> : null}
              {boot.can.finance && !closed ? <Mini onClick={() => setForm("profit")}>Enter contribution profit</Mini> : null}
              {!closed ? <Mini danger onClick={() => act("cancel")}>Cancel campaign</Mini> : null}
              {["draft", "planning", "closed", "cancelled"].includes(c.status) ? <Mini danger onClick={() => setAsk({ title: "Archive campaign", label: "Reason", required: true, danger: true, confirm: "Archive", run: async (note) => { await marketingWrite("marketing_archive", { p_entity: "campaign", p_id: id, p_version: c.version, p_reason: note }); go("/marketing/campaigns"); } })}>Archive</Mini> : null}
            </div></details>
          </> : null} />
        {c.completion_exceptions ? <div className="mb-3"><Notice>{c.completion_exceptions}</Notice></div> : null}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat title="Completion" value={pct(data.counts.completion_pct)} note={`${data.counts.completed} of ${data.counts.approved} approved`} /><Stat title="Still to approve" value={num(data.counts.scope_pending)} /><Stat late={data.counts.overdue > 0} title="Overdue" value={num(data.counts.overdue)} />{data.money ? <Stat note={`of ${rupees(data.money.approved_budget ?? c.proposed_budget)}`} title="Spent" value={rupees(data.money.actual)} /> : <Stat title="On time" value={pct(data.counts.on_time_pct)} />}</div>
        <Segmented className="mb-4" label="Campaign" onChange={(value) => go(`/marketing/campaigns/${id}?tab=${value}`)} options={[{ value: "activities", label: "Activities" }, { value: "tree", label: "Tree" }, ...(data.full ? [{ value: "plan", label: "Plan" }, { value: "results", label: "Results" }, { value: "files", label: "Documents" }, ...(boot.sees_money ? [{ value: "final", label: "Final report" }] : []), { value: "history", label: "History" }] : [])]} value={tab} />
        {tab === "tree" ? <Tree campaign={c.name} money={data.money} rows={data.activities} /> : tab === "plan" ? <div className="space-y-4">
          <Panel title="Plan"><Facts items={[["Objective", c.objective], ["Proposition", c.proposition], ["Offer", c.offer_details], ["Category", c.category_id && name(c.category_id)], ["Owner", name(c.owner_id)], ["Accountable", name(c.accountable_id)], ["Proposed dates", `${day(c.proposed_start)} to ${day(c.proposed_end)}`], ["Stores", c.branch_ids?.length ? c.branch_ids.map(name).join(", ") : "All"], ["Cities", c.cities?.join(", ")], ["Target audience", c.target_audience], ["Customer segment", c.customer_segment], ["Customer insight", c.customer_insight], ["Customer motivation", c.customer_motivation], ["Product or collection", c.product_focus], ["Description", c.description],
            ...(boot.sees_money ? [["Proposed budget", rupees(c.proposed_budget)], ["First approved budget", rupees(c.original_budget)], ["Approved budget", rupees(c.approved_budget)], ["Expected sales", c.expected_sales && rupees(c.expected_sales)], ["Contribution profit", c.contribution_profit && `${rupees(c.contribution_profit)} (${c.contribution_note})`]] as [string, string][] : []),
            ["Expected leads", c.expected_leads], ["Expected qualified", c.expected_qualified], ["Expected appointments", c.expected_appointments], ["Expected footfall", c.expected_footfall], ["Expected new customers", c.expected_new_customers], ["Commercial feasibility", c.commercial_feasibility], ["Inventory", c.inventory_readiness], ["Risks", c.risks], ["Dependencies", c.dependencies], ["Review dates", c.review_dates?.map(day).join(", ")], ["Management remarks", c.management_remarks], ["Learnings", c.learnings], ["Recommendations", c.recommendations]]} /></Panel>
          <Targets campaignId={id} editable={mine && !closed} kpis={data.kpis} targets={data.targets} />
        </div> : tab === "results" ? <Results campaignId={id} data={data} editable={!closed} onAdd={() => setForm("result")} onCode={() => setForm("code")} /> : tab === "files" ? <Files editable={mine && !closed} target="campaign" targetId={id} /> : tab === "final" ? <FinalReport campaign={c} versions={data.final_reports ?? []} /> : tab === "history" ? <History id={id} />
          : <ActivityTable campaignId={id} editable={mine && !locked} rows={data.activities} />}
        {form === "edit" ? <RecordForm entity="campaign" onClose={() => setForm(null)} row={c} title="Edit campaign" {...(approved ? { only: ["category_id", "description", "target_audience", "customer_segment", "customer_insight", "customer_motivation", "product_focus", "owner_id", "accountable_id", "commercial_feasibility", "inventory_readiness", "risks", "dependencies", "review_dates", "management_remarks", "learnings", "recommendations"] } : {})} /> : null}
        {form === "profit" ? <RecordForm entity="campaign_profit" onClose={() => setForm(null)} row={c} title="Contribution profit" /> : null}
        {form === "change" ? <RecordForm entity="campaign" onClose={() => setForm(null)} only={PLAN_FIELDS} request={(changed, reason) => marketingWrite("marketing_request_approval", { p_category: "campaign_plan", p_entity: "campaign", p_id: id, p_payload: changed as Json, p_reason: reason })} row={c} title="Request a plan change" /> : null}
        {form === "result" ? <RecordForm defaults={{ occurred_on: boot.today, classification: "agency_reported", is_primary: true }} entity="attribution" onClose={() => setForm(null)} preset={{ campaign_id: id }} title="Add a result" /> : null}
        {form === "code" ? <RecordForm defaults={{ kind: "utm" }} entity="tracking_code" onClose={() => setForm(null)} preset={{ campaign_id: id }} title="New tracking code" /> : null}
        {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
      </>
    );
  }}</Loaded>;
}
export function Stat({ title, value, note, late }: { title: string; value: string; note?: string; late?: boolean }) {
  return <div className="rounded-xl border border-task-border bg-task-bg px-3 py-2"><p className="text-xs text-task-text-muted">{title}</p><p className={cn("text-lg font-semibold tabular-nums", late && "text-danger")}>{value}</p>{note ? <p className="text-xs text-task-text-muted">{note}</p> : null}</div>;
}


function Results({ campaignId, data, editable, onAdd, onCode }: { campaignId: string; data: Any; editable: boolean; onAdd: () => void; onCode: () => void }) {
  const { boot } = useMarket();
  const { run } = useRun();
  const o = data.outcomes; const w = data.walkins;
  const codes = useLoad(() => marketingRead<Any>("marketing_list", { p_entity: "tracking_code", p_filters: { campaign_id: campaignId } }), [campaignId]);
  const results = useLoad(() => marketingRead<Any>("marketing_list", { p_entity: "attribution", p_filters: { campaign_id: campaignId }, p_limit: 200 }), [campaignId]);
  const [ask, setAsk] = useState<Question | null>(null);
  const address = (row: Any) => { try { const url = new URL(row.destination); if (row.kind === "utm") { url.searchParams.set("utm_campaign", row.code); if (row.utm_source) url.searchParams.set("utm_source", row.utm_source); if (row.utm_medium) url.searchParams.set("utm_medium", row.utm_medium); } else url.searchParams.set("ref", row.code); return url.toString(); } catch { return row.code; } };
  return (
    <div className="space-y-4">
      <Panel action={<InfoNote label="confirmed results" text="Each result is linked to a CRM client or visit, an order or an outside reference, and is credited once. Figures that agencies only report as totals are under KPIs." />} title="Confirmed results"><Facts items={[["Leads", o.leads], ["Qualified leads", o.qualified_leads], ["Appointments", o.appointments], ["Store visits", o.store_visits], ["New customers", o.new_customers], ["Buyers", o.buyers], ["Orders", o.orders], ["B2B dealers", o.dealers], ["Not confirmed yet", o.unverified], ...(boot.sees_money ? [["Confirmed revenue", inUnit(o.revenue, "currency")], ["Reported by agencies (not confirmed)", inUnit(o.revenue_reported, "currency")], ["Estimated", inUnit(o.revenue_estimated, "currency")], ["Cost per lead", inUnit(o.cost_per_lead, "currency")], ["Cost per new customer", inUnit(o.cac, "currency")], ["ROAS", inUnit(o.roas)]] as [string, string][] : [])].map(([title, value]) => [String(title), o.recorded ? value === null ? "N/A" : String(value) : "N/A"] as const)} /></Panel>
      <Kpis rows={data.kpis} />
      {w ? <Panel action={<InfoNote label="walk-ins" text="Every walk-in recorded in CRM at the campaign's stores, whatever brought the customer. It is not credited to the campaign." />} title="All walk-ins at these stores"><Facts items={[[`${day(w.from)} to ${day(w.to)}`, num(w.during)], ["Same number of days before", num(w.before)]]} /></Panel> : null}
      <Panel action={editable ? <Mini onClick={onAdd}>Add a result</Mini> : null} title="Result records"><Loaded state={results}>{(page) => <Table actions={editable ? (row) => <>{boot.can.verify && !["directly_confirmed", "internally_verified"].includes(row.classification) ? <Mini onClick={() => void run(() => marketingWrite("marketing_save", { p_entity: "attribution", p_id: row.id, p_version: row.version, p_data: { classification: "internally_verified" } }), "Confirmed")}>Confirm</Mini> : null}<Mini danger onClick={() => setAsk({ title: "Remove this result", label: "Reason", danger: true, confirm: "Remove", run: (note) => marketingWrite("marketing_archive", { p_entity: "attribution", p_id: row.id, p_version: row.version, p_reason: note }) })}>Remove</Mini></> : undefined} columns={[["subject_key", "Code or number"], ["outcome", "Result", "status"], ["occurred_on", "Date", "date"], ["amount", "Amount", "money"], ["classification", "How sure", "status"], ["is_primary", "Counted", "yes"], ["branch_id", "Store", "name"], ["source", "Source"]]} rows={page.rows} />}</Loaded></Panel>
      <Panel action={editable && data.may_plan ? <Mini onClick={onCode}>New code</Mini> : null} title="Tracking codes"><Loaded state={codes}>{(page) => <Table columns={[["code", "Code"], ["kind", "Kind", "status"], ["address", "Address to use"], ["notes", "Notes"]]} rows={page.rows.map((row: Any) => ({ ...row, address: row.destination ? address(row) : "" }))} />}</Loaded></Panel>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </div>
  );
}

/** Targets and verified results side by side, with how far each got. */
export function Kpis({ rows, title = "KPIs" }: { rows: readonly Any[]; title?: string }) {
  if (!rows?.length) return null;
  return (
    <Panel title={title}><ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{rows.map((row) => { const done = achievement(row.target, row.actual, row.direction); return (
      <li key={row.key}><div className="flex justify-between gap-2 text-sm"><span className="font-medium">{row.name}</span><span className="tabular-nums">{inUnit(row.actual, row.unit)}{row.target !== null && row.target !== undefined ? <span className="text-task-text-muted"> of {inUnit(row.target, row.unit)}</span> : null}</span></div>{done !== null ? <Bar value={done} /> : null}{row.unverified ? <p className="text-xs text-warning">{row.unverified} not verified yet</p> : null}{row.note ? <p className="text-xs text-task-text-muted">{row.note}</p> : null}</li>); })}</ul></Panel>
  );
}

// The final report ------------------------------------------------------------------------------------------------------------------
const GROUP: readonly ColumnDef[] = [["label", "Name"], ["approved", "Approved", "num"], ["completed", "Completed", "num"], ["overdue", "Overdue", "num"], ["completion_pct", "Completion", "pct"], ["approved_budget", "Budget", "money"], ["actual", "Spent", "money"], ["variance", "Left", "money"]];
function FinalReport({ campaign, versions }: { campaign: Any; versions: readonly Any[] }) {
  const { boot, go } = useMarket();
  const [version, setVersion] = useState<number | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const state = useLoad(() => marketingRead<Any>("marketing_final_report", { p_campaign: campaign.id, p_version: version }), [campaign.id, version]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {versions.length ? <select aria-label="Version" className="field w-auto" onChange={(event) => setVersion(event.target.value ? Number(event.target.value) : null)} value={version ?? ""}><option value="">{campaign.status === "closed" ? "Approved report" : "Today's figures"}</option>{versions.map((item) => <option key={item.version_no} value={item.version_no}>Version {item.version_no}, {day(item.created_at)}</option>)}</select> : null}
        <Button onClick={() => printDocument(page.current, `${campaign.ref} ${campaign.name}`)} variant="secondary"><Printer className="size-4" />Print or save as PDF</Button>
      </div>
      <Loaded state={state}>{(r) => {
        const c = r.campaign; const m = r.money; const o = r.outcomes; const kpi = (key: string) => r.kpis.find((item: Any) => item.key === key);
        const acts: readonly Any[] = r.activities; const open = acts.filter((item) => item.execution_status !== "completed"); const late = acts.filter((item) => item.is_overdue || (item.actual_end && item.approved_end && item.actual_end > item.approved_end));
        const result = (title: string, key: string, confirmed: unknown) => [title, sources([o.recorded ? confirmed : null, "confirmed"], [kpi(key)?.actual, "in verified reports"])] as const;
        const said = (key: string) => acts.filter((item) => item.report?.[key]).map((item) => `${item.name}: ${item.report[key]}`).join("\n");
        const group = (title: string, rows: readonly Any[]) => <Panel title={title}><Table columns={GROUP} rows={rows} /></Panel>;
        return (
          <div className="max-w-5xl space-y-4" ref={page}>
            <header className="border-b-2 border-gold pb-3"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-secondary">{c.brand ?? "MK JEWELS and Jewelista"}</p><h2 className="text-2xl font-semibold">{c.name}</h2><p className="text-sm text-task-text-muted">Campaign Completion and Performance Report · {c.ref} · {r.version_no ? `Version ${r.version_no}, approved ${instant(r.closed_at)}` : `Not final. Figures at ${instant(r.generated_at)}`}</p></header>
            <Panel title="Executive summary"><Facts items={[["Status", label(c.status)], ["Dates", `${day(c.actual_start ?? c.proposed_start)} to ${day(c.actual_end ?? c.proposed_end)}`], ["Activities completed", `${r.counts.completed} of ${r.counts.approved} (${pct(r.counts.completion_pct)})`], ["On time", pct(r.counts.on_time_pct)], ["Approved budget", rupees(m.approved_budget)], ["Spent", rupees(m.actual)], ["Confirmed revenue", inUnit(o.revenue, "currency")], ["ROI", inUnit(r.roi, "percent")], ["Owner", c.owner], ["Accountable", c.accountable], ["Exceptions", r.exceptions]]} /></Panel>
            <Panel title="Objective and customer proposition"><Facts items={[["Objective", c.objective], ["Proposition", c.proposition], ["Offer", c.offer_details], ["Target audience", c.target_audience], ["Stores", c.branches?.join(", ") ?? "All"], ["Cities", c.cities?.join(", ")]]} /></Panel>
            <Panel title="Approved plan and its changes"><Facts items={[["First approved budget", rupees(c.original_budget)], ["Approved budget now", rupees(c.approved_budget)], ["Planned dates", `${day(c.proposed_start)} to ${day(c.proposed_end)}`]]} />{r.plan_changes.length ? <div className="mt-3"><Table columns={[["title", "Change"], ["category", "Kind", "status"], ["ref", "Approval"], ["reason", "Reason"], ["decided_at", "Approved", "date"]]} rows={r.plan_changes} /></div> : <p className="mt-2 text-sm text-task-text-muted">No changes after approval.</p>}</Panel>
            {group("Online and offline execution", r.by_channel)}{group("By workstream", r.by_workstream)}{group("By agency", r.by_agency)}{group("By store", r.by_branch)}
            <Panel title="Activities"><Table columns={[["name", "Activity"], ["channel", "Channel"], ["agency", "Agency"], ["owner", "Owner"], ["planned_end", "Due", "date"], ["actual_end", "Completed", "date"], ["execution_status", "Execution", "status"], ["actual", "Spent", "money"]]} onOpen={(row) => go(`/marketing/activities/${row.id}${row.report ? `?report=${row.report.id}` : ""}`)} rows={acts} /></Panel>
            <Panel title="Planned and delivered quantities"><Table columns={[["activity", "Activity"], ["name", "Deliverable"], ["original", "First approved", "num"], ["approved", "Approved", "num"], ["delivered", "Delivered", "num"], ["accepted", "Accepted", "num"], ["rejected", "Rejected", "num"], ["pending", "Pending", "num"]]} rows={r.deliverables} /></Panel>
            {open.length ? <Panel title="Pending and incomplete"><Table columns={[["name", "Activity"], ["execution_status", "Execution", "status"], ["planned_end", "Due", "date"], ["blocker", "Blocker"]]} rows={open} /></Panel> : null}
            {late.length ? <Panel title="Delayed, and why"><Table columns={[["name", "Activity"], ["approved_end", "First deadline", "date"], ["actual_end", "Completed", "date"], ["why", "Reason"]]} rows={late.map((item) => ({ ...item, why: item.report?.delay_reason ?? item.blocker }))} /></Panel> : null}
            <Panel title="Budget, payments and commitments"><Facts items={[["Approved budget", rupees(m.approved_budget)], ["Spent", rupees(m.actual)], ["Variance", rupees(m.remaining)], ["Budget used", pct(m.utilisation)], ["Committed", rupees(m.committed)], ["Invoiced", rupees(m.invoiced)], ["Paid", rupees(m.paid)], ["Outstanding", rupees(m.outstanding)]]} />{r.payments.length ? <div className="mt-3"><Table columns={[["vendor", "Agency or vendor"], ["invoice_no", "Invoice"], ["invoice_date", "Date", "date"], ["total", "Total", "money"], ["balance", "Left to pay", "money"]]} rows={r.payments} /></div> : null}</Panel>
            <Kpis rows={r.kpis} title="Planned and actual KPIs" />
            <Panel title="Business results"><Facts className="lg:grid-cols-2" items={[["Customer enquiries", sources([kpi("enquiries")?.actual, "in verified reports"])], result("Leads", "leads", o.leads), result("Qualified leads", "qualified_leads", o.qualified_leads), result("Appointments", "appointments", o.appointments), result("Footfall", "store_visits", o.store_visits), result("New customers", "new_customers", o.new_customers), result("Orders", "orders", o.orders), ["Attributed revenue", sources([o.revenue, "confirmed", "currency"], [o.revenue_reported, "reported by agencies", "currency"], [o.revenue_estimated, "estimated", "currency"])]]} /></Panel>
            {r.assessments.length ? <Panel title="Agency assessment"><Table columns={[["agency", "Agency"], ["month", "Month", "date"], ["total", "Score", "num"], ["assessment", "Assessment", "status"], ["remarks", "Remarks"]]} rows={r.assessments} /></Panel> : null}
            <Panel title="Evidence"><Table columns={[["title", "Evidence"], ["kind", "Kind", "status"], ["status", "Status", "status"], ["url", "Link"]]} rows={r.evidence} /></Panel>
            <Panel title="Learnings and recommendations"><Facts className="sm:grid-cols-1 lg:grid-cols-2" items={[["Issues", said("challenges")], ["What worked well", said("worked_well")], ["What should improve", said("improvements")], ["Corrective actions", said("corrective_actions")], ["Key learnings", c.learnings], ["Recommendations", c.recommendations], ["Management remarks", c.management_remarks]]} /></Panel>
            <Panel title="Approval"><Table columns={[["category", "Approval", "status"], ["status", "Decision", "status"], ["by", "By"], ["at", "On", "instant"], ["remarks", "Remarks"]]} rows={r.approvals} /></Panel>
            {boot.can.manage && campaign.status === "closed" && campaign.settlement_open ? <Notice>Payments for this campaign are still open.</Notice> : null}
          </div>
        );
      }}</Loaded>
    </>
  );
}
