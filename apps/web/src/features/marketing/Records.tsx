import { useMemo, useState, type ReactNode } from "react";
import { APPROVAL_CATEGORIES, MEETING_NAMES, RATED_AREAS, REPORTS, areaLabel, financialYear, financialYearLabel, label, type ColumnDef } from "@jewelos/core/marketing";
import { listMarketing, marketingRead, marketingWrite, saveMarketing, type Filters } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button, Notice } from "@/components/ui";
import { BackButton, CrmPageHeader, Drawer, Pager, Panel, Segmented } from "@/features/customers/crmUi";
import { Stat } from "./Campaigns";
import { Files } from "./parts";
import { AddButton, Ask, ExportButton, Facts, FilterBar, Loaded, Mini, RecordForm, Status, Table, day, instant, num, pct, rupees, useFilters, useLoad, useMarket, useRun, withProgress, type Any, type Question } from "./kit";

type Form = Readonly<{ entity: string; title: string; row?: Any; preset?: Any; defaults?: Any; only?: readonly string[] }>;
const archive = (entity: string, row: Any, done?: () => void): Question => ({ title: `Archive ${row.name ?? row.title ?? row.description ?? row.invoice_no ?? "this"}`, label: "Reason", required: true, danger: true, confirm: "Archive", run: async (note) => { await marketingWrite("marketing_archive", { p_entity: entity, p_id: row.id, p_version: row.version, p_reason: note }); done?.(); } });

/** A page of one kind of record: find, add, open. */
export function RecordList({ entity, title, columns, searchLabel, filters = {}, choose, add, defaults, children, actions, onOpen, map, heading = true }: {
  entity: string; title: string; columns: readonly ColumnDef[]; searchLabel?: string; filters?: Filters; choose?: readonly [key: string, options: readonly string[]]; add?: string | false; defaults?: Any; children?: (row: Any, close: () => void) => ReactNode; actions?: ((row: Any) => ReactNode) | undefined; onOpen?: (row: Any) => void; map?: (row: Any) => Any; heading?: boolean;
}) {
  const { search, go, path } = useMarket();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [form, setForm] = useState(false);
  const picked = choose ? search.get(choose[0]) ?? "" : "";
  const all: Filters = { ...filters, ...(query.trim() ? { q: query.trim() } : {}), ...(choose && picked ? { [choose[0]]: picked } : {}) };
  const state = useLoad(() => listMarketing<Any>(entity, all, 25, page * 25), [entity, JSON.stringify(all), page]);
  const set = (key: string, value: string | null) => { const params = new URLSearchParams(search); if (value) params.set(key, value); else params.delete(key); go(`${path}${params.size ? `?${params}` : ""}`); };
  const openId = search.get(entity);
  const single = useLoad(() => openId && children ? listMarketing<Any>(entity, { id: openId }, 1) : Promise.resolve({ rows: [] as readonly Any[], total: 0 }), [entity, openId, !!children]);
  const found = openId ? single.data?.rows[0] : undefined; const opened = found && map ? map(found) : found;
  return (
    <>
      {heading ? <CrmPageHeader actions={add ? <AddButton onClick={() => setForm(true)}>{add}</AddButton> : null} title={title} /> : add ? <div className="mb-3 flex justify-end"><AddButton onClick={() => setForm(true)}>{add}</AddButton></div> : null}
      {searchLabel || choose ? <div className="mb-4 flex flex-wrap gap-2">{searchLabel ? <input aria-label={searchLabel} className="field min-w-0 flex-1 basis-48" onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder={searchLabel} type="search" value={query} /> : null}{choose ? <select aria-label={label(choose[0])} className="field w-auto" onChange={(event) => { setPage(0); set(choose[0], event.target.value || null); }} value={picked}><option value="">All</option>{choose[1].map((option) => <option key={option} value={option}>{label(option)}</option>)}</select> : null}</div> : null}
      <Loaded state={state}>{(data) => data.hidden ? <Notice>Amounts are not shown to you.</Notice> : <><Table actions={actions} columns={columns} onOpen={onOpen ?? (children ? (row) => set(entity, row.id) : undefined)} rows={map ? data.rows.map(map) : data.rows} /><Pager onPage={setPage} page={page} size={25} total={data.total} /></>}</Loaded>
      {form ? <RecordForm defaults={defaults ?? {}} entity={entity} onClose={() => setForm(false)} title={add || title} /> : null}
      {opened && children ? <Drawer onClose={() => set(entity, null)} title={opened.name ?? opened.title ?? opened.description ?? opened.invoice_no ?? opened.ref} width="xl">{children(opened, () => set(entity, null))}</Drawer> : null}
    </>
  );
}
function useForms() {
  const [form, setForm] = useState<Form | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  return { setForm, setAsk, forms: <>{form ? <RecordForm {...form} onClose={() => setForm(null)} /> : null}{ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}</> };
}

// Annual plan --------------------------------------------------------------------------------------------------------------------
const MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
const monthName = (month: number) => new Date(2000, month - 1, 1).toLocaleString("en-IN", { month: "long" });
export function Planner() {
  const { boot, go, search, name } = useMarket();
  const { setForm, setAsk, forms } = useForms();
  const { run } = useRun();
  const year = Number(search.get("year") ?? financialYear(boot.today));
  const [opened, setOpened] = useState<string | null>(null);
  const state = useLoad(() => listMarketing<Any>("plan_item", { financial_year: String(year) }, 500), [year]);
  const convert = (row: Any) => run(async () => { const made = await marketingWrite<Any>("marketing_plan_convert", { p_id: row.id, p_version: row.version }); go(`/marketing/campaigns/${made.campaign_id}`); }, "Campaign created");
  return (
    <>
      <CrmPageHeader actions={<><select aria-label="Financial year" className="field w-auto" onChange={(event) => go(`/marketing/plan?year=${event.target.value}`)} value={year}>{[-1, 0, 1, 2].map((step) => financialYear(boot.today) + step).map((item) => <option key={item} value={item}>{financialYearLabel(item)}</option>)}</select>{boot.can.manage ? <AddButton onClick={() => setForm({ entity: "plan_item", title: "Plan a campaign", preset: { financial_year: year }, defaults: { month: String(Number(boot.today.slice(5, 7))) } })}>Plan a campaign</AddButton> : null}</>} title="Annual Marketing Plan" />
      <Loaded state={state}>{(data) => { const current = data.rows.find((row) => row.id === opened); return <>
        {boot.sees_money ? <p className="mb-3 text-sm text-task-text-muted">{data.total} planned · estimated {rupees(data.rows.reduce((sum, row) => sum + Number(row.estimated_budget ?? 0), 0))}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{MONTHS.map((month) => { const rows = data.rows.filter((row) => row.month === month); return (
          <section className="rounded-xl border border-task-border bg-task-bg p-3" key={month}><h2 className="mb-2 flex justify-between text-sm font-semibold"><span>{monthName(month)} {month < 4 ? year + 1 : year}</span>{boot.sees_money && rows.length ? <span className="font-normal text-task-text-muted">{rupees(rows.reduce((sum, row) => sum + Number(row.estimated_budget ?? 0), 0))}</span> : null}</h2>
            <ul className="space-y-2">{rows.map((row) => <li key={row.id}><button className="w-full rounded-lg border border-task-border p-2 text-left text-sm hover:border-gold" onClick={() => setOpened(row.id)} type="button"><span className="block font-medium">{row.title}</span><span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-task-text-muted">{row.brand_id ? name(row.brand_id) : "Shared"}<Status value={row.campaign_id ? "done" : row.approval_status} />{row.planning_progress}% planned</span></button></li>)}</ul></section>); })}</div>
        {current ? <Drawer footer={<>{boot.can.manage && !current.campaign_id ? <><Button onClick={() => setAsk(archive("plan_item", current, () => setOpened(null)))} variant="ghost">Archive</Button>{current.approval_status !== "pending" ? <Button onClick={() => setForm({ entity: "plan_item", title: "Edit plan", row: { ...current, month: String(current.month) } })} variant="secondary">Edit</Button> : null}{["not_requested", "rejected", "correction"].includes(current.approval_status) ? <Button onClick={() => setAsk({ title: "Send the concept for approval", label: "Note", confirm: "Send for approval", run: (note) => marketingWrite("marketing_request_approval", { p_category: "campaign_concept", p_entity: "plan_item", p_id: current.id, p_reason: note || null }) })} variant="secondary">Send for approval</Button> : null}<Button onClick={() => void convert(current)}>Create campaign</Button></> : current.campaign_id ? <Button onClick={() => go(`/marketing/campaigns/${current.campaign_id}`)}>Open campaign</Button> : null}</>} onClose={() => setOpened(null)} title={current.title} width="lg">
          <Facts className="lg:grid-cols-3" items={[["Month", `${monthName(current.month)} ${financialYearLabel(year)}`], ["Approval", <Status key="a" value={current.approval_status} />], ["Category", current.category_id && name(current.category_id)], ["Stores", current.branch_ids.map(name).join(", ") || "All"], ["Estimated budget", boot.sees_money ? rupees(current.estimated_budget) : null], ["Main activities", current.proposed_workstream_ids.map(name).join(", ")], ["Agencies", current.proposed_agency_ids.map(name).join(", ")], ["Concept", current.concept], ["Customer motivation", current.customer_motivation], ["Why customers will visit", current.visit_reason], ["Offer", current.offer], ["Commercial feasibility", current.commercial_feasibility], ["Margin and inventory", current.margin_inventory], ["Strategy", current.strategy], ["Other activities", current.proposed_activities], ["Expected results", current.expected_results], ["Expected leads", current.expected_leads], ["Expected appointments", current.expected_appointments], ["Expected footfall", current.expected_footfall], ["Expected revenue", current.expected_revenue && rupees(current.expected_revenue)], ["Discussed on", current.brainstormed_on && day(current.brainstormed_on)], ["Decisions", current.decisions]]} /></Drawer> : null}
      </>; }}</Loaded>
      {forms}
    </>
  );
}

// Agencies and influencers ------------------------------------------------------------------------------------------------------------
export function Agencies() {
  const { boot, go, name } = useMarket();
  const { setForm, setAsk, forms } = useForms();
  return (
    <>
      <RecordList add={boot.can.manage ? "New agency" : false} choose={["status", ["draft", "active", "on_hold", "ended"]]} columns={[["name", "Agency"], ["ref", "ID"], ["agency_type_id", "Type", "name"], ["services", "Services"], ["status", "Status", "status"], ["relationship_owner_id", "Internal owner", "name"], ["contract_end", "Contract end", "date"]]} defaults={{ status: "draft" }} entity="agency" searchLabel="Find an agency" title="Agencies">{(row, close) => (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1"><Mini onClick={() => go(`/marketing/activities?agency_id=${row.id}`)}>Activities</Mini><Mini onClick={() => go(`/marketing/reports?report=deliverables&agency_id=${row.id}`)}>Deliverables</Mini>{boot.can.manage ? <><Mini onClick={() => setForm({ entity: "agency", title: "Edit agency", row })}>Edit</Mini><Mini danger onClick={() => setAsk(archive("agency", row, close))}>Archive</Mini></> : null}</div>
          <Facts className="lg:grid-cols-3" items={[["Status", <Status key="s" value={row.status} />], ["Type", row.agency_type_id && name(row.agency_type_id)], ["Brands", row.brand_ids.map(name).join(", ")], ["Workstreams", row.workstream_ids.map(name).join(", ")], ["Cities", row.cities.join(", ")], ["Services", row.services], ["Contact", row.contact_person], ["Phone", row.phone], ["Email", row.email], ["Internal owner", row.relationship_owner_id && name(row.relationship_owner_id)], ["Contract", row.contract_start && `${day(row.contract_start)} to ${day(row.contract_end)}`], ["Renewal", row.renewal_date && day(row.renewal_date)], ["Monthly retainer", row.monthly_retainer && rupees(row.monthly_retainer)], ["Commercials", row.commercials], ["Payment terms", row.payment_terms], ["Scope of work", row.scope_of_work], ["Service levels", row.service_levels], ["Remarks", row.remarks]]} />
          {boot.sees_all ? <Scorecard agencyId={row.id} /> : null}
          {boot.sees_all ? <CorrectiveActions agencyId={row.id} /> : null}
          {boot.sees_money ? <Files editable={boot.can.manage} target="agency" targetId={row.id} title="Contract documents" /> : null}
        </div>)}</RecordList>
      {forms}
    </>
  );
}
function CorrectiveActions({ agencyId }: { agencyId: string }) {
  const { boot } = useMarket();
  const { setForm, forms } = useForms();
  const state = useLoad(() => listMarketing<Any>("corrective_action", { agency_id: agencyId }), [agencyId]);
  return <Panel action={boot.can.manage ? <Mini onClick={() => setForm({ entity: "corrective_action", title: "New corrective action", defaults: { agency_id: agencyId, status: "open" } })}>Add action</Mini> : null} title="Corrective actions"><Loaded state={state}>{(data) => <Table columns={[["title", "Action"], ["owner_id", "Owner", "name"], ["due_on", "Due", "date"], ["status", "Status", "status"], ["outcome", "Outcome"]]} onOpen={boot.can.manage ? (row) => setForm({ entity: "corrective_action", title: "Corrective action", row }) : undefined} rows={data.rows} />}</Loaded>{forms}</Panel>;
}
function Scorecard({ agencyId }: { agencyId: string }) {
  const { boot, name } = useMarket();
  const [month, setMonth] = useState(boot.today.slice(0, 7));
  const state = useLoad(() => marketingRead<Any>("marketing_scorecard", { p_agency: agencyId, p_month: `${month}-01` }), [agencyId, month]);
  const [ask, setAsk] = useState<Question | null>(null);
  return (
    <Panel action={<input aria-label="Month" className="field w-auto" max={boot.today.slice(0, 7)} onChange={(event) => { if (event.target.value) setMonth(event.target.value); }} type="month" value={month} />} title="Monthly scorecard">
      <Loaded state={state}>{(card) => {
        const areas = [...new Set([...Object.keys(card.weights), ...Object.keys(card.calculated), ...RATED_AREAS])].filter((key) => key !== "proposals");
        const rate = (approve: boolean) => setAsk({ title: approve ? "Approve the scorecard" : "Rate this month", confirm: approve ? "Approve" : "Save", text: approve ? "The figures are then fixed." : "From 1 (poor) to 5 (excellent), with the reason.", fields: [...RATED_AREAS.flatMap((key) => [[`${key}:score`, areaLabel(key), "pick:1,2,3,4,5"], [`${key}:remark`, "Reason", "text"]] as const), ["assessment", "Assessment", "pick:excellent,good,satisfactory,needs_improvement,unsatisfactory", approve ? "r" : ""], ["remarks", "Remarks", "long"]], start: { ...Object.fromEntries(Object.entries(card.ratings as Any).flatMap(([key, value]) => [[`${key}:score`, String(value.score)], [`${key}:remark`, value.remark]])), assessment: card.assessment, remarks: card.remarks },
          run: (_, values) => marketingWrite("marketing_scorecard_save", { p_agency: agencyId, p_month: `${month}-01`, p_ratings: Object.fromEntries(RATED_AREAS.filter((key) => values[`${key}:score`]).map((key) => [key, { score: Number(values[`${key}:score`]), remark: values[`${key}:remark`] ?? "" }])) as Json, p_assessment: values.assessment ?? null, p_remarks: values.remarks ?? null, p_approve: approve }) });
        return <>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3"><Stat note={card.weight_used < 100 && card.total !== null ? `from ${num(card.weight_used)}% of the weights` : ""} title="Score out of 100" value={card.total === null ? "N/A" : num(card.total)} /><Stat title="Activities due" value={num(card.activities_due)} /><Stat title="Assessment" value={label(card.assessment)} /></div>
          <Table columns={[["area", "Area"], ["kind", "How"], ["score", "Score", "pct"], ["weight", "Weight", "num"], ["remark", "Reason"]]} rows={areas.map((key) => { const rated = card.ratings[key]; return { id: key, area: areaLabel(key), kind: RATED_AREAS.includes(key) ? "Rated by a person" : "Calculated", score: rated ? rated.score * 20 : card.calculated[key], weight: card.weights[key] ?? 0, remark: rated?.remark }; })} />
          {card.status === "approved" ? <p className="mt-2 text-xs text-task-text-muted">Approved by {name(card.approved_by)}, {instant(card.approved_at)}</p> : <div className="mt-2 flex flex-wrap">{boot.can.manage ? <Mini onClick={() => rate(false)}>Rate</Mini> : null}{boot.can.approve ? <Mini onClick={() => rate(true)}>Approve scorecard</Mini> : null}</div>}
        </>;
      }}</Loaded>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Panel>
  );
}
export function Influencers() {
  const { boot, name } = useMarket();
  const { setForm, setAsk, forms } = useForms();
  return (
    <>
      <RecordList add={boot.can.manage ? "New influencer" : false} choose={["status", ["prospect", "active", "paused", "do_not_use"]]} columns={[["name", "Influencer"], ["instagram_handle", "Instagram"], ["city", "City"], ["content_category", "Content"], ["followers", "Followers", "num"], ["engagement_rate", "Engagement", "pct"], ["agency_id", "Agency", "name"], ["collaborations", "Collaborations", "num"], ["status", "Status", "status"]]} defaults={{ status: "active" }} entity="influencer" searchLabel="Find by name, handle or city" title="Influencers">{(row, close) => (
        <div className="space-y-4">{boot.can.manage ? <div className="flex gap-1"><Mini onClick={() => setForm({ entity: "influencer", title: "Edit influencer", row })}>Edit</Mini><Mini danger onClick={() => setAsk(archive("influencer", row, close))}>Archive</Mini></div> : null}
          <Facts className="lg:grid-cols-3" items={[["Instagram", row.instagram_handle && `@${row.instagram_handle}`], ["City", row.city], ["Content", row.content_category], ["Followers", num(row.followers)], ["Average views", num(row.average_views)], ["Engagement rate", pct(row.engagement_rate)], ["Agency", row.agency_id && name(row.agency_id)], ["Average rating", row.rating && `${row.rating} of 5`], ["Profiles", row.profile_links.join("\n")], ["Audience", row.audience_demographics], ["Contact", row.contact_details], ["Remarks", row.remarks]]} />
          <Collaborations influencerId={row.id} /></div>)}</RecordList>
      {forms}
    </>
  );
}
function Collaborations({ influencerId }: { influencerId: string }) {
  const { go } = useMarket();
  const state = useLoad(() => listMarketing<Any>("collaboration", { influencer_id: influencerId }, 200), [influencerId]);
  return <Panel title="Collaborations"><Loaded state={state}>{(data) => <Table columns={[["what", "Activity"], ["campaign_id", "Campaign", "name"], ["approved_commercial", "Commercial", "money"], ["publishing_date", "Published", "date"], ["state", "Status", "status"], ["rating", "Rating", "num"]]} onOpen={(row) => go(`/marketing/activities/${row.activity_id}`)} rows={data.rows.map((row) => ({ ...row, what: row.activity.name, state: row.activity.execution_status }))} />}</Loaded></Panel>;
}

// Approvals ---------------------------------------------------------------------------------------------------------------------------------
/** One value of a request, in words: amounts in rupees, dates as dates, ids as names. */
const ORDER = ["objective", "start", "end", "budget", "stores", "cities", "main_activities", "kpi_targets", "accountable_id"];
const shown = (key: string, value: unknown, name: (id: unknown) => string): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map((item) => item && typeof item === "object" ? Object.entries(item as Any).map(([inner, part]) => shown(inner, part, name)).join(" ") : shown(key, item, name)).join(", ");
  if (typeof value === "object") return Object.entries(value).map(([inner, part]) => `${label(inner)}: ${shown(inner, part, name)}`).join("\n");
  if (typeof value === "number") return /budget|amount|commercial|proposed|sales|revenue/.test(key) ? rupees(value) : num(value);
  const text = String(value);
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(text) ? name(text) : /^\d{4}-\d{2}-\d{2}$/.test(text) ? day(text) : text;
};
export function Approvals() {
  const { boot, name, search, go } = useMarket();
  const [ask, setAsk] = useState<Question | null>(null);
  const tab = search.get("show") ?? (search.get("approval") ? "all" : "mine");
  const link = (row: Any) => row.entity === "campaign" ? `/marketing/campaigns/${row.entity_id}` : row.entity === "proposal" ? `/marketing/proposals/${row.entity_id}` : row.entity === "report" ? `/marketing/activities/${row.activity_id}?report=${row.entity_id}` : row.entity === "plan_item" ? "/marketing/plan" : row.entity === "budget" ? "/marketing/money?tab=budgets" : row.activity_id ? `/marketing/activities/${row.activity_id}` : row.campaign_id ? `/marketing/campaigns/${row.campaign_id}` : "/marketing/money";
  const decide = (row: Any, decision: string, confirm: string) => setAsk({ title: `${confirm}: ${row.title}`, confirm, done: confirm === "Approve" ? "Approved" : "Sent back", label: decision === "approved" ? "Remarks" : "Reason", required: decision === "rejected" || decision === "correction", danger: decision === "rejected", run: (note) => marketingWrite("marketing_decide", { p_id: row.id, p_decision: decision, p_note: note || null }) });
  return (
    <>
      <CrmPageHeader title="Approvals" />
      <Segmented className="mb-4" label="Show" onChange={(value) => go(`/marketing/approvals?show=${value}`)} options={[{ value: "mine", label: "Waiting for me", count: boot.waiting.approvals }, { value: "pending", label: "All waiting" }, { value: "all", label: "All" }]} value={tab} />
      <RecordList actions={(row) => row.can_decide ? <><Mini onClick={() => decide(row, "approved", "Approve")}>Approve</Mini><Mini onClick={() => decide(row, "correction", "Request correction")}>Correction</Mini><Mini danger onClick={() => decide(row, "rejected", "Reject")}>Reject</Mini></> : row.status === "pending" && row.requested_by === boot.me ? <Mini onClick={() => decide(row, "withdrawn", "Withdraw")}>Withdraw</Mini> : null}
        choose={["category", APPROVAL_CATEGORIES]} columns={[["title", "What"], ["category", "Approval", "status"], ["ref", "ID"], ["requested_by", "Asked by", "name"], ["requested_at", "Asked", "instant"], ["assigned_to", "Approver", "name"], ["status", "Status", "status"]]} entity="approval" filters={tab === "mine" ? { mine: true } : tab === "pending" ? { status: "pending" } : {}} heading={false} key={tab} title="Approvals">{(row) => {
          const change = row.payload?.patch ?? (row.payload && Object.keys(row.payload).length ? row.payload : null);
          return <div className="space-y-4"><Facts className="lg:grid-cols-3" items={[["Approval", label(row.category)], ["Status", <Status key="s" value={row.status} />], ["Level", `${row.level} of ${row.levels}`], ["Asked by", `${name(row.requested_by)}, ${instant(row.requested_at)}`], ["Approver", row.assigned_to ? name(row.assigned_to) : "Anyone who approves marketing"], ["Campaign", row.campaign_id && name(row.campaign_id)], ["Reason", row.reason], ["Decided", row.decided_at && `${name(row.decided_by)}, ${instant(row.decided_at)}`], ["Remarks", row.remarks]]} />
            {change ? <Panel title="What is asked"><Facts className="lg:grid-cols-2" items={Object.entries(change as Any).filter(([key]) => !["before", "patch"].includes(key)).sort(([one], [two]) => ORDER.indexOf(one) - ORDER.indexOf(two)).map(([key, value]) => [label(key.replace(/_id$/, "")), `${row.payload.before?.[key] !== undefined ? `${shown(key, row.payload.before[key], name)} → ` : ""}${shown(key, value, name)}`])} /></Panel> : null}
            <div className="flex flex-wrap gap-2"><Button onClick={() => go(link(row))} variant="secondary">Open the record</Button>{row.can_decide ? <><Button onClick={() => decide(row, "approved", "Approve")}>Approve</Button><Button onClick={() => decide(row, "correction", "Request correction")} variant="ghost">Request correction</Button><Button onClick={() => decide(row, "rejected", "Reject")} variant="danger">Reject</Button></> : null}</div></div>;
        }}</RecordList>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

// Completion reports --------------------------------------------------------------------------------------------------------------------------
export function ReportsList() {
  const { go, search } = useMarket();
  const kind = search.get("kind") ?? "completion";
  return (
    <>
      <CrmPageHeader title="Completion Reports" />
      <Segmented className="mb-4" label="Kind" onChange={(value) => go(`/marketing/completion${value === "performance" ? "?kind=performance" : ""}`)} options={[{ value: "completion", label: "Completion" }, { value: "performance", label: "Performance" }]} value={kind} />
      <RecordList choose={["status", ["draft", "submitted", "resubmitted", "under_verification", "corrections_required", "approved", "finalised"]]} columns={[["what", "Activity"], ["ref", "Report"], ["campaign_id", "Campaign", "name"], ["agency", "Agency", "name"], ["owner", "Internal owner", "name"], ...(kind === "performance" ? [["checkpoint", "Report for"] as const] : []), ["status", "Status", "status"], ["submitted_at", "Sent", "instant"], ["approved_at", "Approved", "instant"]]} entity="report" filters={{ kind }} heading={false} key={kind} map={(row) => ({ ...row, what: row.activity.name, agency: row.activity.agency_id, owner: row.activity.owner_id })} onOpen={(row) => go(`/marketing/activities/${row.activity_id}?report=${row.id}`)} searchLabel="Find by report ID" title="Completion Reports" />
    </>
  );
}

// Money --------------------------------------------------------------------------------------------------------------------------------------------
export function Money() {
  const { boot, go, search, name } = useMarket();
  const { filters } = useFilters();
  const { setForm, setAsk, forms } = useForms();
  const tab = search.get("tab") ?? "expenses";
  const [shares, setShares] = useState<Any | null>(null);
  const totals = useLoad(() => boot.sees_money ? marketingRead<Any>("marketing_dashboard", { p_filters: filters as Json }) : Promise.resolve({ money: null }), [JSON.stringify(filters)]);
  if (!boot.sees_money) return <><CrmPageHeader title="Budget & Payments" /><Notice>Amounts are not shown to you.</Notice></>;
  const only: Filters = { ...(filters.campaign_id ? { campaign_id: filters.campaign_id } : {}), ...(filters.agency_id ? { agency_id: filters.agency_id } : {}) };
  return (
    <>
      <CrmPageHeader actions={<ExportButton columns={REPORTS[0]![1][3]![2]} filters={filters} report="summary_campaign" title="Campaign budget" />} title="Budget & Payments" />
      <FilterBar keys={["brand_id", "campaign_id", "agency_id"]} />
      <Loaded state={totals}>{({ money: m }) => m ? <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat title="Approved budget" value={rupees(m.approved_budget)} /><Stat note={pct(m.utilisation)} title="Spent" value={rupees(m.actual)} /><Stat title="Paid" value={rupees(m.paid)} /><Stat title="Outstanding" value={rupees(m.outstanding)} /></div> : null}</Loaded>
      <Segmented className="mb-4" label="Records" onChange={(value) => { const params = new URLSearchParams(search); params.set("tab", value); go(`/marketing/money?${params}`); }} options={[{ value: "expenses", label: "Expenses" }, { value: "invoices", label: "Invoices" }, { value: "payments", label: "Payments" }, { value: "budgets", label: "Yearly budgets" }]} value={tab} />
      {tab === "expenses" ? <RecordList actions={boot.can.finance ? (row) => <>{row.status === "approved" ? <Mini onClick={() => setForm({ entity: "invoice", title: "New invoice", preset: { expense_id: row.id }, defaults: { invoice_date: boot.today } })}>Add invoice</Mini> : null}</> : undefined} add={boot.can.finance ? "New expense" : false} columns={[["description", "Expense"], ["ref", "ID"], ["campaign_id", "Campaign", "name"], ["payee", "Agency or vendor"], ["committed_amount", "Committed", "money"], ["incurred_amount", "Incurred", "money"], ["invoiced", "Invoiced", "money"], ["paid", "Paid", "money"], ["status", "Status", "status"]]} defaults={{ incurred_on: boot.today, ...only }} entity="expense" filters={only} heading={false} key={`e${JSON.stringify(only)}`} map={(row) => ({ ...row, payee: row.agency_id ? name(row.agency_id) : row.vendor_name, split: row.shares.map((share: Any) => `${name(share.branch_id ?? share.campaign_id ?? share.brand_id)} ${num(share.percent)}%`).join(", ") })} searchLabel="Find an expense" title="Expenses">{(row, close) => <div className="space-y-4">
            {boot.can.finance ? <div className="flex flex-wrap gap-1">{row.status === "approved" ? <Mini onClick={() => { setShares(row); close(); }}>Split</Mini> : null}<Mini onClick={() => { setForm({ entity: "expense", title: "Edit expense", row, only: ["description", "kind", "committed_amount", "incurred_amount", "incurred_on", "over_budget_reason"] }); close(); }}>Edit</Mini><Mini danger onClick={() => setAsk(archive("expense", row, close))}>Archive</Mini></div> : null}
            <Facts className="lg:grid-cols-3" items={[["ID", row.ref], ["Status", <Status key="s" value={row.status} />], ["Kind", label(row.kind)], ["Campaign", row.campaign_id && name(row.campaign_id)], ["Activity", row.activity], ["Agency or vendor", row.payee], ["Committed", rupees(row.committed_amount)], ["Incurred", rupees(row.incurred_amount)], ["Incurred on", row.incurred_on && day(row.incurred_on)], ["Invoiced", rupees(row.invoiced)], ["Paid", rupees(row.paid)], ["Shared by", row.split], ["Reason", row.over_budget_reason], ["Remarks", row.remarks]]} /></div>}</RecordList>
        : tab === "invoices" ? <RecordList actions={boot.can.finance ? (row) => row.credit_note_for || row.balance <= 0 ? null : <Mini onClick={() => setForm({ entity: "payment", title: `Payment for ${row.invoice_no}`, preset: { invoice_id: row.id }, defaults: { amount: row.balance, paid_on: boot.today, mode: "bank_transfer" } })}>Record payment</Mini> : undefined} columns={[["invoice_no", "Invoice"], ["payee", "Agency or vendor"], ["campaign_id", "Campaign", "name"], ["invoice_date", "Date", "date"], ["due_on", "Due", "date"], ["amount", "Amount", "money"], ["tax", "Tax", "money"], ["total", "Total", "money"], ["balance", "Left to pay", "money"], ["state", "Status", "status"]]} entity="invoice" filters={filters.agency_id ? { agency_id: filters.agency_id } : {}} heading={false} key="i" map={(row) => ({ ...row, payee: row.agency_id ? name(row.agency_id) : row.vendor_name, state: row.credit_note_for ? "credit_note" : row.balance <= 0 ? "settled" : row.due_on && row.due_on < boot.today ? "overdue" : row.balance < row.total ? "part_paid" : "open" })} searchLabel="Find an invoice" title="Invoices">{(row, close) => <div className="space-y-4">{boot.can.finance && !row.credit_note_for ? <div className="flex flex-wrap gap-1">{row.balance > 0 ? <Mini onClick={() => { setForm({ entity: "invoice", title: `Credit note for ${row.invoice_no}`, preset: { expense_id: row.expense_id, credit_note_for: row.id }, defaults: { invoice_date: boot.today } }); close(); }}>Credit note</Mini> : null}<Mini danger onClick={() => setAsk(archive("invoice", row, close))}>Archive</Mini></div> : null}<Files editable={boot.can.finance} target="invoice" targetId={row.id} title="Invoice and payment proof" /></div>}</RecordList>
        : tab === "payments" ? <RecordList actions={boot.can.finance ? (row) => <Mini danger onClick={() => setAsk(archive("payment", row))}>Cancel payment</Mini> : undefined} columns={[["invoice_no", "Invoice"], ["payee", "Agency or vendor"], ["paid_on", "Paid on", "date"], ["amount", "Amount", "money"], ["mode", "Mode", "status"], ["reference", "Reference"]]} entity="payment" heading={false} key="p" map={(row) => ({ ...row, payee: row.agency_id ? name(row.agency_id) : row.vendor_name })} title="Payments" />
        : <RecordList actions={boot.can.finance ? (row) => row.approval_status === "pending" ? null : <><Mini onClick={() => setForm({ entity: "budget", title: "Edit budget", row, only: ["proposed", "notes"] })}>Edit</Mini>{row.approval_status !== "approved" || row.proposed !== row.approved ? <Mini onClick={() => setAsk({ title: "Send the budget for approval", label: "Reason", required: row.approved !== null, confirm: "Send for approval", run: (note) => marketingWrite("marketing_request_approval", { p_category: "campaign_budget", p_entity: "budget", p_id: row.id, p_reason: note || null }) })}>Send for approval</Mini> : null}</> : undefined} columns={[["what", "Budget for"], ["level", "Level", "status"], ["year", "Year"], ["proposed", "Proposed", "money"], ["original_approved", "First approved", "money"], ["approved", "Approved", "money"], ["approval_status", "Approval", "status"], ["notes", "Notes"]]} entity="budget" heading={false} key="b" map={(row) => ({ ...row, year: financialYearLabel(row.financial_year), what: name(row[`${row.level}_id`]) })} title="Yearly budgets" />}
      {tab === "budgets" && boot.can.finance ? <div className="mt-3"><AddButton onClick={() => setForm({ entity: "budget", title: `Budget for ${financialYearLabel(financialYear(boot.today))}`, preset: { financial_year: financialYear(boot.today) }, defaults: { level: "brand" } })}>New yearly budget</AddButton></div> : null}
      {shares ? <Shares expense={shares} onClose={() => setShares(null)} /> : null}
      {forms}
    </>
  );
}
/** Who carries a shared expense. It has to add up to 100 percent. */
function Shares({ expense, onClose }: { expense: Any; onClose: () => void }) {
  const { boot } = useMarket();
  const { busy, run } = useRun();
  const [rows, setRows] = useState<readonly Any[]>(expense.shares.length ? expense.shares.map((share: Any) => ({ kind: share.branch_id ? "branch_id" : share.campaign_id !== expense.campaign_id ? "campaign_id" : "brand_id", id: share.branch_id ?? (share.campaign_id !== expense.campaign_id ? share.campaign_id : share.brand_id), percent: share.percent })) : [{ kind: "brand_id", id: "", percent: 50 }, { kind: "brand_id", id: "", percent: 50 }]);
  const total = Math.round(rows.reduce((sum, row) => sum + Number(row.percent || 0), 0) * 10_000) / 10_000;
  const change = (index: number, next: Any) => setRows(rows.map((row, at) => at === index ? { ...row, ...next } : row));
  const options = { brand_id: boot.lookups.filter((item) => item.kind === "brand"), campaign_id: boot.campaigns, branch_id: boot.branches };
  return (
    <Drawer footer={<><span className="mr-auto text-sm">{rupees(expense.incurred_amount || expense.committed_amount)} · {num(total)}%</span><Button disabled={busy || (rows.length > 0 && (total !== 100 || rows.some((row) => !row.id)))} onClick={() => void run(() => marketingWrite("marketing_save_allocations", { p_expense: expense.id, p_rows: rows.map((row) => ({ [row.kind]: row.id, percent: Number(row.percent) })) as Json }), "Saved").then((ok) => { if (ok) onClose(); })}>Save</Button></>} onClose={onClose} title={`Split ${expense.description}`}>
      <div className="space-y-2">{rows.map((row, index) => <div className="grid grid-cols-[7rem_minmax(0,1fr)_5rem_auto] items-center gap-2" key={index}><select aria-label="Shared by" className="field" onChange={(event) => change(index, { kind: event.target.value, id: "" })} value={row.kind}><option value="brand_id">Brand</option><option value="campaign_id">Campaign</option><option value="branch_id">Store</option></select><select aria-label="Which" className="field" onChange={(event) => change(index, { id: event.target.value })} value={row.id}><option value="">—</option>{options[row.kind as keyof typeof options].map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select><input aria-label="Percent" className="field" max={100} min={0} onChange={(event) => change(index, { percent: event.target.value })} step="any" type="number" value={row.percent} /><Mini danger onClick={() => setRows(rows.filter((_, at) => at !== index))}>Remove</Mini></div>)}<Mini onClick={() => setRows([...rows, { kind: "brand_id", id: "", percent: Math.max(0, 100 - total) }])}>Add a share</Mini></div>
    </Drawer>
  );
}

// Reports -------------------------------------------------------------------------------------------------------------------------------------------------
export function Reports() {
  const { boot, go, search, path } = useMarket();
  const { filters } = useFilters();
  const key = search.get("report"); const title = search.get("title");
  const all = REPORTS.flatMap(([, reports]) => reports);
  const report = key ? all.find((item) => item[0] === key && (!title || item[1] === title)) ?? null : null;
  const stream = report?.[3]?.workstream; const workstream = stream ? boot.workstreams.find((item) => item.code === stream)?.id : undefined;
  const all2 = useMemo(() => ({ ...filters, ...(workstream ? { workstream_id: workstream } : {}) }), [filters, workstream]);
  const open = (next: readonly [string, string] | null) => { const params = new URLSearchParams(search); params.delete("title"); params.delete("report"); if (next) { params.set("report", next[0]); params.set("title", next[1]); } go(`${path}${params.size ? `?${params}` : ""}`); };
  if (!report) return <><CrmPageHeader title="Performance Reports" /><div className="grid gap-4 md:grid-cols-2">{REPORTS.map(([group, reports]) => <Panel key={group} title={group}><ul>{reports.map((item) => <li key={item[1]}><button className="min-h-10 w-full rounded-lg px-2 text-left text-sm font-medium hover:bg-task-muted" onClick={() => open([item[0], item[1]])} type="button">{item[1]}</button></li>)}</ul></Panel>)}</div></>;
  return <><CrmPageHeader actions={<ExportButton columns={report[2]} filters={all2} report={report[0]} title={report[1]} />} back={<BackButton label="All reports" onClick={() => open(null)} />} title={report[1]} /><FilterBar status={/^(summary_(campaign|brand|agency)|activity|overdue|completed|pending|deliverables|kpi)/.test(report[0]) ? ["basis"] : []} /><ReportRows columns={report[2]} filters={all2} key={report[1]} report={report[0]} /></>;
}
const BASIS: Readonly<Record<string, string>> = { due: "due dates", start: "start dates", completed: "completion dates", created: "creation dates" };
function ReportRows({ report, columns, filters }: { report: string; columns: readonly ColumnDef[]; filters: Filters }) {
  const { go } = useMarket();
  const [page, setPage] = useState(0);
  const state = useLoad(() => marketingRead<Any>("marketing_report_rows", { p_key: report, p_filters: filters as Json, p_limit: 50, p_offset: page * 50 }), [report, JSON.stringify(filters), page]);
  const dated = filters.from ? `${day(filters.from)} to ${day(filters.to)}` : "All dates";
  const byCampaign = ["acquisition", "roi", "revenue", "learnings"].includes(report);
  return <>
    <p className="mb-2 text-xs text-task-text-muted">{dated}, by {report === "scorecards" ? "month" : byCampaign ? "campaign dates" : `activity ${BASIS[String(filters.basis ?? "due")]}; money by campaign dates`}. *Overdue is also part of the other counts.</p>
    <Loaded state={state}>{(data) => data.hidden ? <Notice>Amounts are not shown to you.</Notice> : <><Table columns={columns} empty="No records for these filters" onOpen={(row) => { if (row.main_id) go(`/marketing/activities/${row.id}`); else if (row.activity_id) go(`/marketing/activities/${row.activity_id}`); else if (row.campaign_id) go(`/marketing/campaigns/${row.campaign_id}`); else if (report.startsWith("summary_") && /_(campaign|agency|channel|workstream|branch|brand|owner)$/.test(report) && row.key) go(report === "summary_campaign" ? `/marketing/campaigns/${row.key}` : `/marketing/activities?state=approved&${report.slice(8)}_id=${row.key}`); else if (row.group_id && report === "kpi_campaign") go(`/marketing/campaigns/${row.group_id}?tab=results`); }} rows={data.rows.map(withProgress)} />{data.total > data.rows.length || page ? <Pager onPage={setPage} page={page} size={50} total={data.total} /> : null}</>}</Loaded>
  </>;
}

// Meetings -------------------------------------------------------------------------------------------------------------------------------------------------------
export function Meetings() {
  const { boot, go, name } = useMarket();
  const { setForm, setAsk, forms } = useForms();
  const { run } = useRun();
  return (
    <>
      <CrmPageHeader actions={boot.can.meetings ? <AddButton onClick={() => setAsk({ title: "Which meeting?", fields: [["name", "Meeting", `pick:${MEETING_NAMES.join(",")},Other`, "r"]], confirm: "Next", done: "Now set the time", run: async (_, values) => { const picked = String(values.name); setForm({ entity: "meeting", title: "New meeting", defaults: { name: picked === "Other" ? null : picked, recurrence: picked.startsWith("Weekly") ? "weekly" : picked.startsWith("Fortnightly") ? "fortnightly" : picked.startsWith("Monthly") ? "monthly" : "none", participant_ids: [boot.me], status: "scheduled" } }); } })}>New meeting</AddButton> : null} title="Meetings & MOM" />
      <RecordList choose={["status", ["scheduled", "held", "cancelled"]]} columns={[["name", "Meeting"], ["ref", "ID"], ["starts_at", "When", "instant"], ["recurrence", "Repeats", "status"], ["actions_open", "Open actions", "num"], ["status", "Status", "status"]]} entity="meeting" heading={false} title="Meetings">{(row) => (
        <div className="space-y-4">
          {boot.can.meetings ? <div className="flex flex-wrap gap-1"><Mini onClick={() => setForm({ entity: "meeting", title: "Minutes", row })}>Edit meeting and minutes</Mini>{row.recurrence !== "none" ? <Mini onClick={() => void run(async () => { const next = await marketingWrite<string>("marketing_meeting_next", { p_id: row.id }); go(`/marketing/meetings?meeting=${next}`); })}>Next meeting</Mini> : null}</div> : null}
          <Facts className="lg:grid-cols-2" items={[["When", instant(row.starts_at)], ["Participants", row.participant_ids.map(name).join(", ")], ["Campaigns", row.campaign_ids.map(name).join(", ")], ["Agenda", row.agenda], ["Discussion", row.discussion], ["Decisions", row.decisions], ["Still to decide", row.open_decisions], ["Follow-up", row.follow_up_on && day(row.follow_up_on)]]} />
          <Actions meeting={row} title="Action points" />
          {row.previous_id ? <Previous id={row.previous_id} /> : null}
        </div>)}</RecordList>
      {forms}
    </>
  );
}
function Actions({ meeting, title, openOnly }: { meeting: Any; title: string; openOnly?: boolean }) {
  const { boot, go } = useMarket();
  const { setForm, forms } = useForms();
  const { run } = useRun();
  const state = useLoad(() => listMarketing<Any>("meeting_action", { meeting_id: meeting.id }, 200), [meeting.id]);
  return <Panel action={boot.can.meetings && !openOnly ? <Mini onClick={() => setForm({ entity: "meeting_action", title: "New action", preset: { meeting_id: meeting.id }, defaults: { status: "open" } })}>Add action</Mini> : null} title={title}><Loaded state={state}>{(data) => <Table actions={(row) => row.task_instance_id ? <Mini onClick={() => go(`/tasks?task_id=${row.task_instance_id}`)}>Open task</Mini> : boot.can.meetings ? <><Mini onClick={() => void run(() => marketingWrite("marketing_action_task", { p_id: row.id }), "Task created")}>Create task</Mini>{row.status === "open" ? <Mini onClick={() => void run(() => saveMarketing("meeting_action", row.id, row.version, { status: "done" }), "Done")}>Done</Mini> : null}</> : null} columns={[["title", "Action"], ["owner_id", "Owner", "name"], ["due_on", "Due", "date"], ["state", "Status", "status"]]} empty={openOnly ? "Nothing open" : "No actions yet"} onOpen={boot.can.meetings ? (row) => { if (!row.task_instance_id) setForm({ entity: "meeting_action", title: "Edit action", row }); } : undefined} rows={openOnly ? data.rows.filter((row) => row.state === "open") : data.rows} />}</Loaded>{forms}</Panel>;
}
function Previous({ id }: { id: string }) {
  const state = useLoad(() => listMarketing<Any>("meeting", { id }, 1), [id]);
  return <Loaded state={state}>{({ rows: [row] }) => row ? <><Panel title={`Previous minutes, ${instant(row.starts_at)}`}><Facts className="lg:grid-cols-2" items={[["Decisions", row.decisions], ["Still to decide", row.open_decisions], ["Discussion", row.discussion]]} /></Panel><Actions meeting={row} openOnly title="Still open from last time" /></> : null}</Loaded>;
}

export function Escalations() {
  const { go, search } = useMarket();
  const open = search.get("show") !== "all";
  return <><CrmPageHeader title="Escalations" /><Segmented className="mb-4" label="Show" onChange={(value) => go(`/marketing/escalations${value === "all" ? "?show=all" : ""}`)} options={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} value={open ? "open" : "all"} /><RecordList columns={[["what", "Activity"], ["campaign_id", "Campaign", "name"], ["agency", "Agency", "name"], ["owner", "Internal owner", "name"], ["deadline", "Deadline", "date"], ["level", "Level", "status"], ["escalated_to", "Escalated to", "name"], ["created_at", "Escalated", "instant"], ["resolved_at", "Resolved", "instant"]]} entity="escalation" filters={open ? { open: true } : {}} heading={false} key={String(open)} map={(row) => ({ ...row, what: row.activity.name, agency: row.activity.agency_id, owner: row.activity.owner_id })} onOpen={(row) => go(`/marketing/activities/${row.activity_id}`)} title="Escalations" /></>;
}
