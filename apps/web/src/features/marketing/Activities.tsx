import { useMemo, useState } from "react";
import { ACTIVITY_COLUMNS, label, type ColumnDef } from "@jewelos/core/marketing";
import { marketingRead, marketingWrite } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button, Notice } from "@/components/ui";
import { BackButton, CrmPageHeader, Pager, Panel } from "@/features/customers/crmUi";
import { Kpis, Stat } from "./Campaigns";
import { ImportActivities } from "./ImportActivities";
import { Files, History, Targets } from "./parts";
import { ReportSheet } from "./ReportSheet";
import { Ask, ExportButton, Facts, FilterBar, Loaded, Mini, RecordForm, Status, Table, day, num, pct, rupees, useFilters, useLoad, useMarket, useRun, withProgress, type Any, type Question } from "./kit";

/** A heading shows how far the work under it is; work itself shows what was delivered. */

const VIEW_KEY = "jewelos.marketing-tracker";
type Saved = Readonly<{ hidden: readonly string[]; views: Readonly<Record<string, string>> }>;
function readSaved(): Saved { try { const value = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? "{}") as Partial<Saved>; return { hidden: value.hidden ?? ["brand_id", "planned_start", "approval_status", "next_action"], views: value.views ?? {} }; } catch { return { hidden: [], views: {} }; } }

/** The questions that go with changing several activities at once. */
function bulkQuestion(action: string, ids: readonly string[], done: () => void): Question {
  const fields = action === "owner" ? [["owner_id", "Internal owner", "ref:person", "r"] as const] : action === "agency" ? [["agency_id", "Agency", "ref:agency", "r"] as const] : action === "dates" ? [["planned_start", "Planned start", "date"] as const, ["planned_end", "Deadline", "date"] as const] : action === "priority" ? [["priority", "Priority", "pick:low,medium,high,critical", "r"] as const] : [];
  const update = fields.length > 0;
  return { title: `${label(update ? `change_${action}` : action)}: ${ids.length} activities`, fields, confirm: update ? "Change" : label(action), danger: action === "cancel" || action === "archive", ...(update || action === "approve" ? {} : { label: "Reason", required: true }),
    run: async (note, values) => {
      const result = await marketingWrite<Any>("marketing_bulk_activities", { p_ids: [...ids], p_action: update ? "update" : action, p_data: (update ? values : { note }) as Json });
      if (result.failed.length) throw new Error(`${result.done} done, ${result.failed.length} not: ${result.failed.slice(0, 3).map((item: Any) => `${item.ref ?? "?"} ${item.message}`).join("; ")}`);
      done();
    } };
}

export function Tracker() {
  const { boot, go } = useMarket();
  const { filters, raw, set } = useFilters();
  const [saved, setSaved] = useState(readSaved);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<Question | null>(null);
  const page = Number(raw.get("page") ?? 0);
  const sort = raw.get("sort") ?? "planned_end";
  const desc = raw.get("desc") === "1";
  const state = useLoad(() => marketingRead<Any>("marketing_activities", { p_filters: filters as Json, p_sort: sort, p_desc: desc, p_limit: 25, p_offset: page * 25 }), [JSON.stringify(filters), page, sort, desc]);
  const keep = (next: Saved) => { setSaved(next); try { window.localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* only a convenience */ } };
  const columns = ACTIVITY_COLUMNS.filter(([key]) => !saved.hidden.includes(key));
  const here = raw.toString();
  return (
    <>
      <CrmPageHeader actions={<ExportButton columns={ACTIVITY_COLUMNS} filters={filters} report="activity_tracker" title="Activity Tracker" />} title="Activity Tracker" />
      <FilterBar searchLabel="Find an activity" status={["state", "approval_status", "report_status", "basis"]} />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">Sort<select className="field w-auto" onChange={(event) => set({ sort: event.target.value })} value={sort}>{[["planned_end", "Due"], ["planned_start", "Start"], ["name", "Activity"], ["campaign_name", "Campaign"], ["execution_status", "Status"], ["priority", "Priority"], ["created_at", "Newest"], ...(boot.sees_money ? [["approved_budget", "Budget"]] : [])].map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        <Mini onClick={() => set({ desc: desc ? null : "1" })}>{desc ? "Descending" : "Ascending"}</Mini>
        <details className="relative"><summary className="flex min-h-9 cursor-pointer list-none items-center rounded-lg px-2 text-xs font-semibold text-gold-secondary hover:bg-task-muted">Columns</summary><div className="absolute z-10 w-56 rounded-xl border border-task-border bg-task-bg p-2 shadow-lift">{ACTIVITY_COLUMNS.slice(1).filter(([, , format]) => boot.sees_money || format !== "money").map(([key, text]) => <label className="flex min-h-9 items-center gap-2" key={key}><input checked={!saved.hidden.includes(key)} className="size-4 accent-gold" onChange={(event) => keep({ ...saved, hidden: event.target.checked ? saved.hidden.filter((item) => item !== key) : [...saved.hidden, key] })} type="checkbox" />{text}</label>)}</div></details>
        <select aria-label="Saved views" className="field w-auto" onChange={(event) => { if (event.target.value) go(`/marketing/activities?${event.target.value}`); }} value=""><option value="">Saved views</option>{Object.entries(saved.views).map(([name, query]) => <option key={name} value={query}>{name}</option>)}</select>
        {here ? <Mini onClick={() => setAsk({ title: "Save this view", fields: [["name", "Name", "text", "r"]], confirm: "Save", done: "View saved", run: async (_, values) => keep({ ...saved, views: { ...saved.views, [values.name]: here } }) })}>Save view</Mini> : null}
        {Object.entries(saved.views).filter(([, query]) => query === here).map(([name]) => <Mini danger key={name} onClick={() => keep({ ...saved, views: Object.fromEntries(Object.entries(saved.views).filter(([key]) => key !== name)) })}>Delete view "{name}"</Mini>)}
      </div>
      {chosen.size ? <div className="sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-gold/50 bg-task-bg p-2 text-sm shadow-card"><span className="px-2 font-semibold">{chosen.size} chosen</span>{["owner", "agency", "dates", "priority", "approve", "cancel", "archive"].map((action) => <Mini danger={action === "cancel" || action === "archive"} key={action} onClick={() => setAsk(bulkQuestion(action, [...chosen], () => setChosen(new Set())))}>{label(action)}</Mini>)}<Mini onClick={() => setChosen(new Set())}>Clear</Mini></div> : null}
      <Loaded state={state}>{(data) => <>
        <Table chosen={chosen} columns={columns} empty="No activities found" emptyHint="Change the filters, or open a campaign to add activities." onOpen={(row) => go(`/marketing/activities/${row.id}`)} rows={data.rows.map(withProgress)} {...(boot.can.manage ? { onChoose: (ids: readonly string[], on: boolean) => setChosen((old) => { const next = new Set(old); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; }) } : {})} />
        <Pager onPage={(next) => set({ page: next ? String(next) : null })} page={page} size={25} total={data.total} />
      </>}</Loaded>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

const TREE_COLUMNS: readonly ColumnDef[] = [["title", "Activity"], ["agency_id", "Agency", "name"], ["owner_id", "Internal owner", "name"], ["planned_end", "Due", "date"], ["execution_status", "Execution", "status"], ["progress", "Progress", "pct"], ["report_status", "Report", "status"], ["budget", "Budget", "money"], ["actual", "Spent", "money"]];
const newActivity = (campaignId: string, parent?: Any): Any => ({ campaign_id: campaignId, ...(parent ? { parent_id: parent.id } : {}) });

/** A campaign's activities, each under its parent, with quick adding at every level. */
export function ActivityTable({ campaignId, rows, editable }: { campaignId: string; rows: readonly Any[]; editable: boolean }) {
  const { go } = useMarket();
  const [form, setForm] = useState<{ parent?: Any } | null>(null);
  const [importing, setImporting] = useState(false);
  const ordered = useMemo(() => {
    const known = new Set(rows.map((row) => row.id));
    const walk = (parent: string | null, depth: number): Any[] => rows.filter((row) => parent === null ? !row.parent_id || !known.has(row.parent_id) : row.parent_id === parent).flatMap((row) => [{ ...withProgress(row), title: `${"\u2003".repeat(depth)}${depth ? "↳ " : ""}${row.name}` }, ...walk(row.id, depth + 1)]);
    return walk(null, 0);
  }, [rows]);
  return (
    <Panel action={editable ? <span className="flex flex-wrap"><Mini onClick={() => setImporting(true)}>Import from Excel</Mini><Mini onClick={() => setForm({})}>Add main activity</Mini></span> : null} title="Activities">
      <Table actions={editable ? (row) => <Mini onClick={() => setForm({ parent: row })}>Add under</Mini> : undefined} columns={TREE_COLUMNS} empty="No activities yet" emptyHint="Start with the main activities. Details can come later from the agencies." onOpen={(row) => go(`/marketing/activities/${row.id}`)} rows={ordered} />
      {form ? <RecordForm defaults={form.parent ? { workstream_id: form.parent.workstream_id, channel_id: form.parent.channel_id, agency_id: form.parent.agency_id, branch_id: form.parent.branch_id, owner_id: form.parent.owner_id, activity_type_id: form.parent.activity_type_id, execution_type: form.parent.agency_id ? "agency" : "internal" } : { execution_type: "internal" }} entity="activity" onClose={() => setForm(null)} preset={newActivity(campaignId, form.parent)} title={form.parent ? `Under ${form.parent.name}` : "New main activity"} /> : null}
      {importing ? <ImportActivities campaignId={campaignId} mains={rows.filter((row) => !row.parent_id)} onClose={() => setImporting(false)} /> : null}
    </Panel>
  );
}

type Form = Readonly<{ entity: string; title: string; row?: Any; preset?: Any; defaults?: Any; only?: readonly string[] }>;
export function ActivityPage({ id }: { id: string }) {
  const { boot, go, name, search } = useMarket();
  const { run } = useRun();
  const state = useLoad(() => marketingRead<Any>("marketing_activity", { p_id: id }), [id]);
  const [form, setForm] = useState<Form | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const [scope, setScope] = useState(false);
  const report = search.get("report");
  const showReport = (reportId: string | null) => go(`/marketing/activities/${id}${reportId ? `?report=${reportId}` : ""}`);
  if (report) return <ReportSheet id={report} onBack={() => showReport(null)} />;
  return <Loaded state={state}>{(data) => {
    const a = data.activity; const plan = data.may_plan; const work = data.may_work; const leaf = a.is_leaf; const closed = ["closed", "cancelled"].includes(a.campaign_status);
    const done = ["submitted", "completed", "cancelled"].includes(a.execution_status); const approved = a.approval_status === "approved"; const running = leaf && approved && !done && !closed;
    const act = (action: string, extra: Partial<Question> = {}) => setAsk({ title: label(action), confirm: label(action), ...extra, run: (note, values) => marketingWrite("marketing_activity_action", { p_id: id, p_version: a.version, p_action: action, p_data: { ...values, note } as Json }) });
    const openReport = (kind: string, checkpoint?: string) => run(async () => showReport(await marketingWrite<string>("marketing_report_open", { p_activity: id, p_kind: kind, p_checkpoint: checkpoint ?? null })));
    const request = (category: string, title: string, extra: Partial<Question> = {}, entity = "activity", entityId = id) => setAsk({ title, confirm: "Send for approval", done: "Sent for approval", label: "Note for the approver", ...extra, run: (note, values) => marketingWrite("marketing_request_approval", { p_category: category, p_entity: entity, p_id: entityId, p_payload: values as Json, p_reason: note || null }) });
    const base = { campaign_id: a.campaign_id, activity_id: id };
    const o = data.collaboration; const asked = !approved && data.approvals.some((item: Any) => item.category === "activity_plan" && item.status === "pending");
    return (
      <>
        <CrmPageHeader back={<BackButton label={data.parents.length ? [a.campaign, ...data.parents.map((item: Any) => item.name)].join(" › ") : a.campaign} onClick={() => go(data.parents.length ? `/marketing/activities/${data.parents.at(-1).id}` : `/marketing/campaigns/${a.campaign_id}`)} />} title={a.name}
          meta={<span className="flex flex-wrap items-center gap-2">{a.ref}{leaf ? <Status late={a.is_overdue} value={a.execution_status} /> : null}<Status value={approved ? "approved" : asked ? "awaiting_approval" : a.scope_status === "approved" ? "not_requested" : a.scope_status} />{a.frequency !== "once" ? <span>Repeats {label(a.frequency).toLowerCase()}</span> : null}</span>}
          actions={<>
            {leaf && !approved && !done && !closed && data.may_approve ? <Button onClick={() => act("approve", { title: "Approve for execution", confirm: "Approve", text: `${name(a.owner_id)} will be told. The deadline, budget and quantities are then fixed.` })}>Approve</Button> : null}
            {leaf && !approved && !done && !closed && plan && !data.may_approve && !asked ? <Button onClick={() => request("activity_plan", "Send the activity for approval")}>Send for approval</Button> : null}
            {running && ["not_started", "pending", "awaiting_agency", "awaiting_approval"].includes(a.execution_status) && work ? <Button onClick={() => act("start", { title: "Start work", confirm: "Start", fields: [["actual_start", "Started on", "date", "r"]], start: { actual_start: boot.today }, ...(data.dependencies.some((item: Any) => !["completed", "cancelled"].includes(item.execution_status)) ? { label: "It waits for other work. Why can it start now?", required: true } : {}) })} variant="secondary">Start</Button> : null}
            {running && work ? <Button onClick={() => void openReport("completion")}>Mark as completed</Button> : null}
            {!done && !closed && plan ? <Button onClick={() => setForm({ entity: "activity", title: "Edit activity", row: { ...a, budget: a.proposed_budget }, ...(approved ? { only: ["name", "description", "objective", "owner_id", "accountable_id", "channel_id", "also_channel_ids", "workstream_id", "activity_type_id", "branch_id", "city", "agency_contact", "priority", "frequency", "requires_performance", "risks", "next_action", "remarks", "sort_order"] } : {}) })} variant="ghost">Edit</Button> : null}
            {closed ? null : <details className="relative"><summary className="inline-flex min-h-10 cursor-pointer list-none items-center rounded-full px-3 text-sm font-semibold text-task-text-muted hover:bg-task-muted">More</summary><div className="absolute right-0 z-10 flex w-60 flex-col items-start rounded-xl border border-task-border bg-task-bg p-2 shadow-lift">
              {running && work ? a.execution_status === "blocked" ? <Mini onClick={() => act("unblock")}>Unblock</Mini> : <><Mini onClick={() => act("block", { title: "Mark as blocked", label: "What is blocking it?", required: true, confirm: "Mark as blocked" })}>Mark as blocked</Mini><Mini onClick={() => act("wait_agency", { title: "Waiting for the agency", label: "What is needed from them?", confirm: "Save" })}>Waiting for agency</Mini><Mini onClick={() => act("wait_approval", { title: "Waiting for approval", label: "Of what?", confirm: "Save" })}>Waiting for approval</Mini></> : null}
              {running && work ? <><Mini onClick={() => setScope(true)}>Request a scope change</Mini><Mini onClick={() => request("creative_concept", "Ask for approval of the creative concept")}>Ask for concept approval</Mini><Mini onClick={() => request("final_creative", "Ask for approval of the final creative")}>Ask for creative approval</Mini></> : null}
              {plan ? <><Mini onClick={() => void run(() => marketingWrite("marketing_duplicate_activity", { p_id: id }), "Duplicated")}>Duplicate</Mini><Mini onClick={() => setAsk({ title: "Same work for other stores", fields: [["branches", "Stores", "refs:branch", "r"]], confirm: "Create", run: (_, values) => marketingWrite("marketing_duplicate_activity", { p_id: id, p_branch_ids: values.branches ?? [] }) })}>Copy to other stores</Mini></> : null}
              {plan && !done ? <Mini danger onClick={() => act("cancel", { title: "Cancel activity", confirm: "Cancel activity", label: "Reason", required: true, danger: true })}>Cancel activity</Mini> : null}
              {(a.execution_status === "completed" && (boot.can.verify || boot.can.approve)) || (a.execution_status === "cancelled" && plan) ? <Mini onClick={() => act("reopen", { label: "Reason", required: true })}>Reopen</Mini> : null}
              {plan ? <Mini danger onClick={() => setAsk({ title: "Archive activity", label: "Reason", required: true, danger: true, confirm: "Archive", run: async (note) => { await marketingWrite("marketing_archive", { p_entity: "activity", p_id: id, p_version: a.version, p_reason: note }); go(`/marketing/campaigns/${a.campaign_id}`); } })}>Archive</Mini> : null}
            </div></details>}
          </>} />
        {a.blocker ? <div className="mb-3"><Notice tone="danger">Blocked: {a.blocker}</Notice></div> : null}
        {a.cancel_reason && a.execution_status === "cancelled" ? <div className="mb-3"><Notice>Cancelled: {a.cancel_reason}</Notice></div> : null}
        <div className="space-y-4">
          <Panel title="Details"><Facts items={[["Internal owner", name(a.owner_id)], ["Accountable", a.accountable_id && name(a.accountable_id)], ["Agency", a.agency_id && name(a.agency_id)], ["Agency contact", a.agency_contact], ["Done by", label(a.execution_type)], ["Planned", `${day(a.planned_start)} to ${day(a.planned_end)}`], ["First deadline", a.approved_end && a.approved_end !== a.planned_end ? day(a.approved_end) : null], ["Actual", a.actual_start ? `${day(a.actual_start)} to ${day(a.actual_end)}` : null], ["Workstream", a.workstream_id && name(a.workstream_id)], ["Channel", [a.channel_id, ...(a.also_channel_ids ?? [])].filter(Boolean).map(name).join(", ")], ["Type", a.activity_type_id && name(a.activity_type_id)], ["Store", a.branch_id && name(a.branch_id)], ["City", a.city], ["Priority", label(a.priority)], ["Scope", label(a.scope_status)], ["Performance", label(a.performance_state)],
            ...(boot.sees_money ? [["Budget", rupees(a.budget)], ["First approved budget", a.original_budget !== a.approved_budget ? rupees(a.original_budget) : null], ["Spent", rupees(a.actual)], ["Payments", label(a.settlement)]] as [string, string | null][] : []), ["Objective", a.objective], ["Description", a.description], ["Next action", a.next_action], ["Risks", a.risks], ["Remarks", a.remarks], ["Waits for", data.dependencies.map((item: Any) => `${item.name} (${label(item.execution_status).toLowerCase()})`).join(", ")]]} />
            <div className="mt-2 flex flex-wrap">{plan && !done && !closed ? <Waits activity={a} current={data.dependencies} onAsk={setAsk} /> : null}{running && work ? <Mini onClick={() => act("progress", { title: "Update progress", confirm: "Save", fields: [["next_action", "Next action", "text"], ["remarks", "Remarks", "long"]], start: { next_action: a.next_action, remarks: a.remarks } })}>Update next action</Mini> : null}</div></Panel>

          {leaf ? <Panel action={plan && !approved && !done ? <Mini onClick={() => setForm({ entity: "deliverable", title: "New deliverable", preset: { activity_id: id }, defaults: { approved_qty: 1, unit: "item" } })}>Add deliverable</Mini> : running && work && data.deliverables.length ? <Mini onClick={() => setAsk({ title: "What has been delivered so far?", confirm: "Save", fields: data.deliverables.map((item: Any) => [item.id, `${item.name} (of ${num(item.approved_qty)} ${item.unit})`, "num"] as const), start: Object.fromEntries(data.deliverables.map((item: Any) => [item.id, item.delivered_qty])), run: (_, values) => marketingWrite("marketing_activity_action", { p_id: id, p_version: a.version, p_action: "progress", p_data: { lines: Object.entries(values).map(([deliverable_id, delivered_qty]) => ({ deliverable_id, delivered_qty: Number(delivered_qty ?? 0) })) } as Json }) })}>Update quantities</Mini> : null} title="Deliverables">
            <Table actions={plan && !approved && !done ? (row) => <><Mini onClick={() => setForm({ entity: "deliverable", title: "Edit deliverable", row })}>Edit</Mini><Mini danger onClick={() => void run(() => marketingWrite("marketing_archive", { p_entity: "deliverable", p_id: row.id, p_version: row.version, p_reason: null }), "Removed")}>Remove</Mini></> : undefined}
              columns={[["name", "Deliverable"], ["approved_qty", approved ? "Approved" : "Planned", "num"], ...(approved ? [["original_qty", "First approved", "num"] as const] : []), ["delivered_qty", "Delivered", "num"], ["accepted_qty", "Accepted", "num"], ["rejected_qty", "Rejected", "num"], ["left", "Pending", "num"], ["unit", "Unit"], ["due_on", "Due", "date"]]} empty="No deliverables yet" emptyHint="An activity needs at least one before it is approved." rows={data.deliverables.map((row: Any) => ({ ...row, left: Math.max(0, row.approved_qty - row.accepted_qty) }))} /></Panel> : null}

          {!leaf || (plan && !closed && !data.deliverables.length) ? <Panel action={plan && !closed ? <Mini onClick={() => setForm({ entity: "activity", title: `Under ${a.name}`, preset: newActivity(a.campaign_id, a), defaults: { workstream_id: a.workstream_id, channel_id: a.channel_id, activity_type_id: a.activity_type_id, agency_id: a.agency_id, owner_id: a.owner_id, branch_id: a.branch_id, execution_type: a.agency_id ? "agency" : "internal" } })}>Add sub-activity</Mini> : null} title="Sub-activities"><Table columns={[["name", "Activity"], ...TREE_COLUMNS.slice(1)]} empty="No sub-activities" onOpen={(row) => go(`/marketing/activities/${row.id}`)} rows={data.children.map(withProgress)} /></Panel> : null}

          {data.consolidated ? <Panel title="Report of everything under this activity"><div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat note={`${data.consolidated.counts.completed} of ${data.consolidated.counts.approved}`} title="Completion" value={pct(data.consolidated.counts.completion_pct)} /><Stat title="On time" value={pct(data.consolidated.counts.on_time_pct)} /><Stat title="Reports approved" value={num(data.consolidated.counts.reports_approved)} /><Stat late={data.consolidated.counts.overdue > 0} title="Overdue" value={num(data.consolidated.counts.overdue)} /></div><Table columns={[["name", "Deliverable"], ["approved", "Approved", "num"], ["delivered", "Delivered", "num"], ["accepted", "Accepted", "num"], ["rejected", "Rejected", "num"], ["unit", "Unit"]]} empty="Nothing approved yet" rows={data.consolidated.deliverables} /></Panel> : null}

          {!a.parent_id || data.assignments.length ? <Panel action={plan && !closed ? <span className="flex flex-wrap"><Mini onClick={() => setForm({ entity: "assignment", title: "Assign an agency", preset: base, defaults: { proposal_requested_on: boot.today, internal_owner_id: a.owner_id } })}>Assign agency</Mini>{boot.sees_money ? <Mini onClick={() => setForm({ entity: "proposal", title: "New proposal", preset: base, defaults: { submitted_on: boot.today, agency_id: data.assignments[0]?.agency_id } })}>Add proposal</Mini> : null}</span> : null} title="Agencies and their plans">
            <Table actions={plan && !closed ? (row) => <><Mini onClick={() => setForm({ entity: "assignment", title: "Agency assignment", row })}>Edit</Mini><Mini danger onClick={() => void run(() => marketingWrite("marketing_archive", { p_entity: "assignment", p_id: row.id, p_version: row.version, p_reason: null }), "Removed")}>Remove</Mini></> : undefined} columns={[["agency_id", "Agency", "name"], ["scope", "Scope"], ["internal_owner_id", "Internal owner", "name"], ["proposal_requested_on", "Requested", "date"], ["proposal_due_on", "Due", "date"], ["proposal_received_on", "Received", "date"]]} empty="No agency assigned" rows={data.assignments} />
            {data.proposals?.length ? <div className="mt-3"><Table columns={[["title", "Proposal"], ["ref", "ID"], ["version_no", "Version", "num"], ["agency_id", "Agency", "name"], ["status", "Status", "status"], ["converted_at", "Made into activities", "date"]]} onOpen={(row) => go(`/marketing/proposals/${row.id}`)} rows={data.proposals} /></div> : null}</Panel> : null}

          {leaf && (o || (plan && boot.workstreams.find((item: Any) => item.id === a.workstream_id)?.code === "influencer")) && !closed ? <Panel action={o ? work && !done ? <span className="flex flex-wrap"><Mini onClick={() => setForm({ entity: "collaboration", title: "Collaboration", row: o })}>Edit</Mini><Mini onClick={() => request("influencer_selection", "Ask for approval of the influencer", {}, "collaboration", o.id)}>Approve influencer</Mini>{boot.sees_money ? <Mini onClick={() => request("agency_commercials", "Ask for approval of the commercial", { fields: [["amount", "Amount", "money", "r"]], start: { amount: o.proposed_commercial } }, "collaboration", o.id)}>Approve commercial</Mini> : null}<Mini onClick={() => request("final_creative", "Ask for approval of the content", {}, "collaboration", o.id)}>Approve content</Mini></span> : null : <Mini onClick={() => setForm({ entity: "collaboration", title: "Influencer for this activity", preset: base })}>Set influencer</Mini>} title="Influencer">{o ? <Facts items={[["Influencer", o.influencer], ["Selection", <Status key="s" value={o.selection_status} />], ["Commercial", <Status key="c" value={o.commercial_status} />], ["Content", <Status key="f" value={o.content_status} />], ["Approved commercial", boot.sees_money ? rupees(o.approved_commercial) : null], ["Shoot", o.shoot_date && `${day(o.shoot_date)}${o.shoot_location ? `, ${o.shoot_location}` : ""}`], ["Publishing", o.publishing_date && day(o.publishing_date)], ["Usage rights", [o.usage_rights, o.usage_rights_expiry && `until ${day(o.usage_rights_expiry)}`].filter(Boolean).join(" ")], ["Concept", o.content_concept], ["Brief", o.creative_brief], ["Published", o.published_urls?.join("\n")], ["Assessment", o.assessment]]} /> : <p className="text-sm text-task-text-muted">No influencer chosen yet.</p>}</Panel> : null}

          {leaf && approved ? <Panel action={a.execution_status === "completed" && plan ? <Mini onClick={() => setForm({ entity: "checkpoint", title: "Another performance date", preset: { activity_id: id } })}>Add a date</Mini> : null} title="Reports"><ul className="space-y-2 text-sm">
            <li className="flex flex-wrap items-center gap-2"><span className="min-w-44 font-medium">Completion report</span>{data.report ? <><Status value={data.report.status} /><Mini onClick={() => showReport(data.report.id)}>{work && ["draft", "corrections_required"].includes(data.report.status) ? "Continue completion report" : "View completion report"}</Mini></> : <span className="text-task-text-muted">Opens with Mark as completed</span>}</li>
            {data.checkpoints.map((item: Any) => <li className="flex flex-wrap items-center gap-2" key={item.id}><span className="min-w-44 font-medium">{item.label}{item.is_final ? " (final)" : ""}</span><span className="text-task-text-muted">due {day(item.due_on)}</span>{item.report ? <><Status value={item.report.status} /><Mini onClick={() => showReport(item.report.id)}>{work && ["draft", "corrections_required"].includes(item.report.status) ? "Continue performance report" : "View performance report"}</Mini></> : work && !closed ? <Mini onClick={() => void openReport("performance", item.id)}>Submit performance report</Mini> : null}{item.due_on <= boot.today && !item.report ? <Status value="overdue" /> : null}</li>)}
          </ul></Panel> : null}

          <Kpis rows={data.kpis} title="Results" />
          {leaf ? <Targets activityId={id} campaignId={a.campaign_id} editable={plan && !done && !closed} kpis={data.kpis} targets={data.targets} /> : null}
          {leaf ? <Files editable={!closed && (work || boot.can.verify)} rows={data.evidence} target="activity" targetId={id} title="Evidence" /> : null}
          {data.scope_versions.length > 1 ? <Panel title="Scope versions"><Table columns={[["version_no", "Version", "num"], ["kind", "Kind", "status"], ["reason", "Reason"], ["additional_budget", "Budget change", "money"], ["new_deadline", "New deadline", "date"], ["items", "Quantities"], ["created_at", "Approved", "date"]]} rows={data.scope_versions.map((row: Any) => ({ ...row, items: row.snapshot?.deliverables?.map((item: Any) => `${item.name}: ${num(item.quantity)}`).join(", ") }))} /></Panel> : null}
          {data.approvals.length ? <Panel title="Approvals"><Table columns={[["category", "Approval", "status"], ["ref", "ID"], ["status", "Decision", "status"], ["requested_at", "Asked", "instant"], ["decided_at", "Decided", "instant"], ["remarks", "Remarks"]]} rows={data.approvals} /></Panel> : null}
          <History id={id} />
        </div>
        {form ? <RecordForm {...form} onClose={() => setForm(null)} /> : null}
        {scope ? <ScopeChange activity={a} deliverables={data.deliverables} onClose={() => setScope(false)} /> : null}
        {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
      </>
    );
  }}</Loaded>;
}

function Waits({ activity, current, onAsk }: { activity: Any; current: readonly Any[]; onAsk: (question: Question) => void }) {
  const { run } = useRun();
  return <Mini onClick={() => void run(async () => {
    const page = await marketingRead<Any>("marketing_activities", { p_filters: { campaign_id: activity.campaign_id }, p_limit: 200 });
    const others = page.rows.filter((row: Any) => row.id !== activity.id);
    onAsk({ title: "What does this wait for?", confirm: "Save", fields: others.map((row: Any) => [row.id, row.name, "bool"] as const), start: Object.fromEntries(current.map((item) => [item.id, true])), run: (_, values) => marketingWrite("marketing_set_dependencies", { p_activity: activity.id, p_depends_on: Object.entries(values).filter(([, on]) => on === true).map(([key]) => key) }) });
  })}>Change what it waits for</Mini>;
}

/** New quantities, deliverables, money and dates for approved work. Nothing changes until it is approved. */
function ScopeChange({ activity, deliverables, onClose }: { activity: Any; deliverables: readonly Any[]; onClose: () => void }) {
  const { boot } = useMarket();
  const fields = [...deliverables.map((item) => [item.id, `${item.name}: ${num(item.approved_qty)} now`, "num"] as const), ["new_name", "New deliverable", "text"] as const, ["new_qty", "Its quantity", "num"] as const, ...(boot.sees_money ? [["additional_budget", `Additional budget (now ${rupees(activity.approved_budget)})`, "money"] as const] : []), ["new_deadline", `New deadline (now ${day(activity.planned_end)})`, "date"] as const];
  return <Ask onClose={onClose} question={{ title: "Request a scope change", confirm: "Send for approval", done: "Sent for approval", label: "Reason", required: true, fields, start: Object.fromEntries(deliverables.map((item) => [item.id, item.approved_qty])), run: (note, values) => {
    const items = [...deliverables.filter((item) => values[item.id] !== item.approved_qty && values[item.id]).map((item) => ({ deliverable_id: item.id, quantity: values[item.id] })), ...(values.new_name ? [{ name: values.new_name, quantity: values.new_qty ?? 1 }] : [])];
    return marketingWrite("marketing_request_approval", { p_category: "additional_scope", p_entity: "activity", p_id: activity.id, p_reason: note, p_payload: { ...(items.length ? { items } : {}), ...(values.additional_budget ? { additional_budget: values.additional_budget } : {}), ...(values.new_deadline ? { new_deadline: values.new_deadline } : {}) } as Json });
  } }} />;
}

export function ProposalPage({ id }: { id: string }) {
  const { boot, go, name } = useMarket();
  const state = useLoad(async () => { const [head, items] = await Promise.all([marketingRead<Any>("marketing_list", { p_entity: "proposal", p_filters: { id } }), marketingRead<Any>("marketing_list", { p_entity: "proposal_item", p_filters: { proposal_id: id }, p_limit: 500 })]); if (!head.rows[0]) throw new Error("Proposal not found"); return { p: head.rows[0] as Any, items: items.rows as readonly Any[] }; }, [id]);
  const [form, setForm] = useState<Form | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  return <Loaded state={state}>{({ p, items }) => {
    const open = ["draft", "under_review", "revision_requested"].includes(p.status) && boot.can.manage;
    const act = (action: string, question: Partial<Question>) => setAsk({ title: label(action), ...question, run: async (note) => { const result = await marketingWrite<Any>("marketing_proposal_action", { p_id: id, p_version: p.version, p_action: action, p_note: note || null }); if (result.new_id) go(`/marketing/proposals/${result.new_id}`); } });
    return (
      <>
        <CrmPageHeader actions={boot.can.manage ? <>
          {open ? <Button onClick={() => setAsk({ title: "Send the proposal for approval", confirm: "Send for approval", done: "Sent for approval", label: "Note for the approver", run: (note) => marketingWrite("marketing_request_approval", { p_category: "agency_proposal", p_entity: "proposal", p_id: id, p_reason: note || null }) })}>Send for approval</Button> : null}
          {p.status === "approved" && !p.converted_at ? <Button onClick={() => act("convert", { title: "Create the activities", confirm: "Create activities", text: "Each group becomes one activity with its deliverables. This happens once." })}>Create activities</Button> : null}
          {open && p.status !== "under_review" ? <Button onClick={() => act("review", { title: "Start the review", confirm: "Start review" })} variant="secondary">Start review</Button> : null}
          {open && p.status !== "revision_requested" ? <Button onClick={() => act("request_revision", { title: "Ask the agency for changes", label: "What has to change?", required: true, confirm: "Save" })} variant="ghost">Request revision</Button> : null}
          {p.status !== "pending_approval" && p.status !== "replaced" ? <Button onClick={() => act("new_version", { title: "New version", label: "What changed?", confirm: "Create version" })} variant="ghost">New version</Button> : null}
          {open ? <Button onClick={() => setForm({ entity: "proposal", title: "Edit proposal", row: p, only: ["title", "submitted_on", "reviewer_id", "commercials", "timeline", "commercial_notes", "kpi_notes", "dependencies", "remarks"] })} variant="ghost">Edit</Button> : null}
        </> : null} back={<BackButton label={p.activity} onClick={() => go(`/marketing/activities/${p.activity_id}`)} />} meta={<span className="flex flex-wrap items-center gap-2">{p.ref} version {p.version_no}<Status value={p.status} />{name(p.agency_id)}</span>} title={p.title} />
        <div className="space-y-4">
          <Panel action={open ? <Mini onClick={() => setForm({ entity: "proposal_item", title: "New line", preset: { proposal_id: id }, defaults: { quantity: 1, unit: "item", group_name: items.at(-1)?.group_name, influencer_id: items.at(-1)?.influencer_id, sort_order: (items.at(-1)?.sort_order ?? 0) + 10 } })}>Add line</Mini> : null} title="Proposed deliverables"><Table actions={open ? (row) => <><Mini onClick={() => setForm({ entity: "proposal_item", title: "Edit line", row })}>Edit</Mini><Mini danger onClick={() => setAsk({ title: "Remove this line", confirm: "Remove", danger: true, run: () => marketingWrite("marketing_archive", { p_entity: "proposal_item", p_id: row.id, p_version: row.version, p_reason: null }) })}>Remove</Mini></> : undefined} columns={[["group_name", "Activity"], ["deliverable", "Deliverable"], ["quantity", "Quantity", "num"], ["unit", "Unit"], ["amount", "Amount", "money"], ["starts_on", "Starts", "date"], ["due_on", "Due", "date"], ["owner_id", "Internal owner", "name"], ["branch_id", "Store", "name"]]} empty="No lines yet" emptyHint="Lines with the same activity name become one activity." rows={items} /></Panel>
          <Panel title="Terms"><Facts items={[["Received", day(p.submitted_on)], ["Reviewer", p.reviewer_id && name(p.reviewer_id)], ["Total of the lines", rupees(p.amount)], ["Commercials", rupees(p.commercials)], ["Timeline", p.timeline], ["Commercial terms", p.commercial_notes], ["KPI targets", p.kpi_notes], ["Dependencies", p.dependencies], ["Remarks", p.remarks], ["Approved", p.approved_at && day(p.approved_at)], ["Made into activities", p.converted_at && day(p.converted_at)]]} /></Panel>
          <Files editable={boot.can.manage} target="proposal" targetId={id} title="Proposal documents" />
        </div>
        {form ? <RecordForm {...form} onClose={() => setForm(null)} /> : null}
        {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
      </>
    );
  }}</Loaded>;
}
