import { useState } from "react";
import { APPROVAL_CATEGORIES, SCORE_AREAS, TEMPLATE_FIELD_TYPES, areaLabel, label, type ColumnDef, type FieldDef, type TemplateField, type TemplateSection } from "@jewelos/core/marketing";
import { listMarketing, marketingWrite, saveMarketing } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button, Notice } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState, Panel, Segmented } from "@/features/customers/crmUi";
import { RecordList } from "./Records";
import { Ask, Input, Loaded, Mini, RecordForm, Table, num, saveThen, useLoad, useMarket, useRun, type Any, type Question } from "./kit";

const TABS = [["general", "General"], ["workstream", "Workstreams"], ["activity_type", "Activity types"], ["lookup", "Lists"], ["kpi", "KPIs"], ["report_template", "Report templates"], ["approvals", "Approvers"], ["access", "Brand access"]] as const;
const COLUMNS: Readonly<Record<string, readonly ColumnDef[]>> = {
  workstream: [["name", "Workstream"], ["code", "Code"], ["channel_id", "Channel", "name"], ["template_id", "Report template", "name"], ["description", "Note"], ["is_active", "In use", "yes"]],
  activity_type: [["name", "Activity type"], ["workstream_id", "Workstream", "name"], ["channel_id", "Channel", "name"], ["requires_performance", "Performance report", "yes"], ["is_active", "In use", "yes"]],
  lookup: [["name", "Name"], ["kind", "List", "status"], ["code", "Code"], ["sort_order", "Order", "num"], ["is_active", "In use", "yes"]],
  kpi: [["name", "KPI"], ["key", "Key"], ["category", "Category", "status"], ["unit", "Unit", "status"], ["aggregation", "How it adds up", "status"], ["calculation", "Calculation"], ["target_direction", "Target", "status"], ["is_active", "In use", "yes"]],
  report_template: [["name", "Template"], ["published_version", "Published version", "num"], ["min_evidence", "Evidence needed", "num"], ["approval_required", "Needs approval", "yes"], ["is_default", "Default", "yes"], ["is_active", "In use", "yes"]],
};
const GENERAL: readonly FieldDef[] = [
  ["reminders_enabled", "Send reminders and escalations", "bool"], ["due_soon_days", "Remind this many days before a deadline", "num"], ["escalate_manager_days", "Escalate to the reporting manager after (days late, 0: never)", "num"], ["escalate_mis_days", "Escalate to MIS after (days late, 0: never)", "num"], ["mis_profile_id", "MIS / Process Coordinator", "ref:person"], ["escalate_cmo_days", "Escalate to the CMO after (days late, 0: never)", "num"], ["cmo_profile_id", "CMO", "ref:person"],
  ["approval_reminder_days", "Remind approvers every (days)", "num"], ["payment_due_days", "Remind before a payment is due (days)", "num"], ["contract_renewal_days", "Remind before a contract renews (days)", "num"], ["budget_alert_percent", "Budget alert at (% used)", "num"], ["attribution_window_days", "Count results this many days after a campaign", "num"],
  ["routine_activity_limit", "Planners may approve activities up to this budget", "money"], ["allow_self_approval", "People may approve and verify their own requests", "bool"], ["performance_days", "Performance reports after (days, one on each line; the last is final)", "list"],
];

export function Settings() {
  const { boot, go, search } = useMarket();
  const { run, busy } = useRun();
  const tab = search.get("tab") ?? "general";
  const [edit, setEdit] = useState<Any | null>(null);
  const [builder, setBuilder] = useState<string | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  if (!boot.can.settings) return <><CrmPageHeader title="Marketing Settings" /><Notice>You do not have permission to change Marketing settings.</Notice></>;
  if (!boot.workstreams.length) return <><CrmPageHeader title="Marketing Settings" /><EmptyState action={<Button disabled={busy} onClick={() => void run(() => marketingWrite("marketing_setup", {} as Record<PropertyKey, never>), "Marketing is set up")}>Set up from the master plan</Button>} title="Marketing is not set up yet">Adds the workstreams, report templates, KPIs and draft agencies.</EmptyState></>;
  const entity = tab in COLUMNS ? tab : null;
  return (
    <>
      <CrmPageHeader title="Marketing Settings" />
      <Segmented className="mb-4" label="Settings" onChange={(value) => go(`/marketing/settings?tab=${value}`)} options={TABS.map(([value, text]) => ({ value, label: text }))} value={tab} />
      {tab === "general" ? <General key={String(boot.settings?.version)} /> : tab === "approvals" ? <Approvers /> : tab === "access" ? <BrandAccess /> : entity ? (
        <RecordList actions={(row) => <>{entity === "report_template" ? <Mini onClick={() => setBuilder(row.id)}>Questions</Mini> : null}<Mini onClick={() => setEdit(row)}>Edit</Mini><Mini danger onClick={() => setAsk({ title: `Archive ${row.name}`, label: "Reason", danger: true, confirm: "Archive", run: (note) => marketingWrite("marketing_archive", { p_entity: entity, p_id: row.id, p_version: row.version, p_reason: note }) })}>Archive</Mini></>}
          add={entity === "report_template" ? false : "Add"} columns={COLUMNS[entity]!} defaults={{ is_active: true, ...(entity === "activity_type" ? { requires_performance: true } : {}) }} entity={entity} heading={false} key={entity} searchLabel="Find" title={label(entity)} />) : null}
      {entity === "report_template" ? <div className="mt-3"><Button onClick={() => setAsk({ title: "New report template", fields: [["name", "Name", "text", "r"], ["code", "Code (small letters, no spaces)", "text", "r"]], confirm: "Create", run: async (_, values) => { const saved = await saveMarketing("report_template", null, null, values); setBuilder(saved.id); } })} variant="secondary">New template</Button></div> : null}
      {edit && entity ? entity === "report_template" ? <TemplateDetails onClose={() => setEdit(null)} row={edit} /> : <RecordForm entity={entity} onClose={() => setEdit(null)} row={edit} title={`Edit ${edit.name}`} /> : null}
      {builder ? <TemplateBuilder id={builder} onClose={() => setBuilder(null)} /> : null}
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

function General() {
  const { boot } = useMarket();
  const { busy, run } = useRun();
  const saved = (boot.settings ?? { version: 1 }) as Any;
  const [draft, setDraft] = useState<Record<string, any>>({}); // eslint-disable-line @typescript-eslint/no-explicit-any -- values of the fields above
  const weights: Any = draft.scorecard_weights ?? saved.scorecard_weights ?? {};
  const total = Object.values(weights).reduce<number>((sum, value) => sum + Number(value || 0), 0);
  const save = () => run(() => marketingWrite("marketing_save_settings", { p_version: saved.version, p_data: { ...draft, ...(draft.performance_days ? { performance_days: draft.performance_days.map(Number) } : {}), ...(draft.scorecard_weights ? { scorecard_weights: Object.fromEntries(Object.entries(draft.scorecard_weights).filter(([, value]) => Number(value) > 0).map(([key, value]) => [key, Number(value)])) } : {}) } as Json }), "Saved");
  return (
    <form className="max-w-4xl space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Panel title="Reminders, approvals and dates"><div className="grid gap-3 sm:grid-cols-2">{GENERAL.map((def) => <Input def={def} key={def[0]} onChange={(value) => setDraft((old) => ({ ...old, [def[0]]: value }))} value={def[0] in draft ? draft[def[0]] : saved[def[0]]} />)}</div></Panel>
      <Panel title={`Agency scorecard weights (${num(total)} of 100)`}><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{SCORE_AREAS.map((key) => <Input def={[key, areaLabel(key), "num"]} key={key} onChange={(value) => setDraft((old) => ({ ...old, scorecard_weights: { ...weights, [key]: value } }))} value={weights[key]} />)}</div></Panel>
      <Button disabled={busy || !Object.keys(draft).length || total !== 100} type="submit">Save settings</Button>
    </form>
  );
}

function Approvers() {
  const { name } = useMarket();
  const [ask, setAsk] = useState<Question | null>(null);
  const state = useLoad(() => listMarketing<Any>("approval_rule", {}, 50), []);
  return <Panel title="Who approves what"><Loaded state={state}>{(data) => <Table actions={(row) => <Mini onClick={() => setAsk({ title: label(row.category), confirm: "Save", text: "With several people, each approves in this order. With nobody, anyone who approves marketing can.", fields: [...[1, 2, 3, 4].map((level) => [`a${level}`, `Approver ${level}`, "ref:person"] as const), ...(/concept|creative|selection/.test(row.category) ? [["live", "Needed before a campaign goes live", "bool"] as const] : [])], start: { ...Object.fromEntries((row.rule?.approver_ids ?? []).map((id: string, index: number) => [`a${index + 1}`, id])), live: row.rule?.required_for_live ?? false },
    run: (_, values) => saveMarketing("approval_rule", row.rule?.id ?? null, row.rule?.version ?? null, { ...(row.rule ? {} : { category: row.category }), approver_ids: [values.a1, values.a2, values.a3, values.a4].filter(Boolean), required_for_live: values.live ?? false }) })}>Change</Mini>} columns={[["category", "Approval", "status"], ["people", "Approvers"], ["live", "Needed to go live", "yes"]]} rows={APPROVAL_CATEGORIES.map((category) => { const rule = data.rows.find((item) => item.category === category); return { id: category, category, rule, people: rule?.approver_ids.length ? rule.approver_ids.map(name).join(", then ") : "Anyone who approves marketing", live: category === "campaign_plan" || rule?.required_for_live }; })} />}</Loaded>{ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}</Panel>;
}
function BrandAccess() {
  const [ask, setAsk] = useState<Question | null>(null);
  const brands = [["person", "Person", "ref:person", "r"], ["brands", "Only these brands (none: every brand)", "refs:brand"]] as const;
  return <Panel action={<Mini onClick={() => setAsk({ title: "Limit a person to brands", fields: brands, confirm: "Save", done: "Saved", run: (_, values) => marketingWrite("marketing_save_brand_access", { p_profile: values.person, p_brand_ids: values.brands ?? [] }) })}>Set brand access</Mini>} title="Brand access"><p className="text-sm text-task-text-muted">Everyone with Marketing sees every brand, unless limited here. Shared campaigns stay visible. Sections and actions are given in Permission Management.</p>{ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}</Panel>;
}

function TemplateDetails({ row, onClose }: { row: Any; onClose: () => void }) {
  return <Ask onClose={onClose} question={{ title: `Edit ${row.name}`, confirm: "Save", text: "Publish the questions again for a change of evidence or approval to apply to new reports.", fields: [["name", "Name", "text", "r"], ["min_evidence", "Evidence needed", "num", "r"], ["approval_required", "Needs an approver after MIS", "bool"], ["is_active", "In use", "bool"]], start: row, run: (_, values) => saveMarketing("report_template", row.id, row.version, { name: values.name, min_evidence: values.min_evidence, approval_required: values.approval_required, is_active: values.is_active }) }} />;
}

const FIELD_TYPE: FieldDef = ["type", "Type", `pick:${TEMPLATE_FIELD_TYPES.join(",")}`, "r"];
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
/** The questions of a report. Publishing makes a new version; reports already started keep theirs. */
function TemplateBuilder({ id, onClose }: { id: string; onClose: () => void }) {
  const { boot, refresh } = useMarket();
  const { busy, run } = useRun();
  const state = useLoad(() => listMarketing<Any>("report_template", { id }, 1), [id]);
  const [draft, setDraft] = useState<readonly TemplateSection[] | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const row = state.data?.rows[0];
  const sections: readonly TemplateSection[] = draft ?? row?.draft_schema.sections ?? [];
  const change = (at: number, next: Partial<TemplateSection>) => setDraft(sections.map((section, index) => index === at ? { ...section, ...next } : section));
  const move = <T,>(items: readonly T[], from: number, by: number): T[] => { const next = [...items]; const [item] = next.splice(from, 1); if (item !== undefined) next.splice(Math.max(0, from + by), 0, item); return next; };
  const save = async () => saveMarketing("report_template", id, row!.version, { draft_schema: { sections } });
  const field = (at: number, index: number | null) => {
    const old = index === null ? null : sections[at]!.fields[index]!;
    setAsk({ title: old ? "Edit question" : "New question", confirm: "Keep", done: "Kept in the draft", start: { ...old, options: old?.options, columns: old?.columns?.map((column) => column.type === "text" ? column.label : `${column.label}: ${column.type}`), show_field: old?.show_if?.field, show_equals: old?.show_if?.equals, editable_by: old?.editable_by ?? "anyone", kpi: old?.type === "kpi" ? boot.kpis.find((item) => (item as Any).key === old.key)?.id : null },
      fields: [["label", "Question", "text", "r"], FIELD_TYPE, ["required", "Required", "bool"], ["options", "Choices (for select)", "list"], ["columns", "Columns (for table), each as Name or Name: number, date, url", "list"], ["kpi", "KPI (for KPI)", "ref:kpi"], ["min", "Smallest value, or fewest files", "num"], ["max", "Largest value", "num"], ["numerator", "Calculated: key above the line", "text"], ["denominator", "Calculated: key below the line", "text"], ["multiplier", "Calculated: multiply by", "num"], ["unit", "Calculated: unit", "pick:number,currency,percent"], ["show_field", "Ask only when this key", "text"], ["show_equals", "has this answer", "text"], ["editable_by", "Filled in by", "pick:anyone,verifier,approver"]],
      run: async (_, v) => {
        const kpi = v.type === "kpi" ? boot.kpis.find((item) => item.id === v.kpi) as Any | undefined : undefined;
        if (v.type === "kpi" && !kpi) throw new Error("Choose the KPI");
        const next = { key: kpi?.key ?? old?.key ?? slug(v.label), label: v.label, type: v.type, ...(v.required ? { required: true } : {}), ...(/select/.test(v.type) ? { options: v.options ?? [] } : {}), ...(v.type === "table" ? { columns: (v.columns ?? []).map((text: string) => { const [title = "", kind = "text"] = text.split(":").map((part) => part.trim()); return { key: slug(title), label: title, type: kind }; }) } : {}),
          ...(v.min !== null && v.min !== undefined ? { min: v.min } : {}), ...(v.max !== null && v.max !== undefined ? { max: v.max } : {}), ...(v.type === "derived" ? { numerator: v.numerator, denominator: v.denominator, multiplier: v.multiplier ?? 1, unit: v.unit ?? "number" } : {}), ...(v.show_field ? { show_if: { field: v.show_field, equals: v.show_equals ?? "" } } : {}), ...(v.editable_by && v.editable_by !== "anyone" ? { editable_by: v.editable_by } : {}), ...(old?.source ? { source: old.source } : {}) } as TemplateField;
        if (sections.some((section, s) => section.fields.some((item, f) => item.key === next.key && !(s === at && f === index)))) throw new Error("Another question has the same name");
        change(at, { fields: index === null ? [...sections[at]!.fields, next] : sections[at]!.fields.map((item, i) => i === index ? next : item) });
      } });
  };
  return (
    <Drawer footer={<><Button disabled={busy || !draft} onClick={() => void run(save, "Draft saved").then((ok) => { if (ok) setDraft(null); })} variant="secondary">Save draft</Button><Button disabled={busy || !row} onClick={() => void run(() => saveThen(draft ? save : null, row!.version, refresh, (version) => marketingWrite("marketing_template_publish", { p_id: id, p_version: version })), "Published. New reports use this version.").then((ok) => { if (ok) onClose(); })}>Publish</Button></>} onClose={onClose} title={row ? `Questions: ${row.name}` : "Questions"} width="xl">
      <Loaded state={state}>{() => <div className="space-y-4">{sections.map((section, at) => <section className="rounded-xl border border-task-border p-3" key={at}>
        <div className="flex flex-wrap items-center gap-2"><input aria-label="Section title" className="field min-w-0 flex-1" onChange={(event) => change(at, { title: event.target.value })} value={section.title} /><select aria-label="Report" className="field w-auto" onChange={(event) => change(at, { stage: event.target.value as "completion" | "performance" })} value={section.stage ?? "completion"}><option value="completion">Completion report</option><option value="performance">Performance report</option></select><Mini onClick={() => setDraft(move(sections, at, -1))}>Up</Mini><Mini danger onClick={() => setDraft(sections.filter((_, index) => index !== at))}>Remove</Mini></div>
        <ul className="my-2 divide-y divide-task-border">{section.fields.map((item, index) => <li className="flex flex-wrap items-center gap-2 py-1 text-sm" key={item.key}><span className="min-w-0 flex-1">{item.label}{item.required ? " *" : ""} <span className="text-xs text-task-text-muted">{label(item.type)} · {item.key}{item.show_if ? ` · when ${item.show_if.field} is ${item.show_if.equals}` : ""}</span></span><Mini onClick={() => change(at, { fields: move(section.fields, index, -1) })}>Up</Mini>{item.type === "record" ? null : <Mini onClick={() => field(at, index)}>Edit</Mini>}<Mini danger onClick={() => change(at, { fields: section.fields.filter((_, i) => i !== index) })}>Remove</Mini></li>)}</ul>
        <Mini onClick={() => field(at, null)}>Add question</Mini></section>)}<Button onClick={() => setDraft([...sections, { title: "New section", stage: "completion", fields: [] }])} variant="secondary">Add section</Button></div>}</Loaded>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Drawer>
  );
}
