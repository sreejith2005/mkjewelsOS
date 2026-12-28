import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { AlertTriangle, CalendarClock, History, Settings2, ShieldCheck, UserCheck } from "@/components/icons";
import {
  SUPERVISION_GAP_LABELS,
  SUPERVISION_RESPONSIBILITY_LABELS,
} from "@jewelos/core/analytics/supervision";
import {
  buildResponsibilityMatrix,
  coordinatorAssignments,
  coordinatorRules,
  type PcAssignment,
  type PcCoordinator,
  type PcManagement,
  type PcReminderSettings,
  type PcResponsibilityKind,
  type PcTaskRuleKind,
  type PcUncoveredRow,
} from "@jewelos/core/processCoordinators";
import {
  addResponsibility,
  assignCoordinatorToGap,
  endCoverage,
  fetchPcManagement,
  fetchUncoveredWork,
  previewPcDepartments,
  revokeResponsibility,
  saveCoverage,
  saveDepartmentResponsibilities,
  saveReminderSettings,
  saveTaskRules,
  saveWorkflowResponsibilities,
  type DepartmentAssignment,
} from "@jewelos/data/users/processCoordinators";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { useBackTab } from "@/lib/backStack";
import { CoordinatorTicks, sameAssignments } from "./CoordinatorTicks";
import { ChoiceButtons, NOT_ACTIVE, PeopleTicks, type GroupedPerson } from "./PeopleTicks";

/**
 * Users › Process Coordinators (migration 0497). Department responsibility is the main path:
 * one click per coordinator opens their department list. Workflow (0641), recurring-task and
 * delegation (0654) and employee rules, coverage, gaps and reminders sit behind their own tabs. Nothing here decides supervision;
 * every change goes through an audited RPC and the database re-resolves open work.
 */

type Designations = ReadonlyMap<string, string>;
const NO_DESIGNATIONS: Designations = new Map();
type Tab = "matrix" | "workflows" | "recurring" | "delegations" | "coverage" | "gaps" | "advanced" | "reminders" | "history";
const TABS: ReadonlyArray<[Tab, string]> = [
  ["matrix", "Departments"],
  ["workflows", "FMS workflows"],
  ["recurring", "Recurring tasks"],
  ["delegations", "Delegations"],
  ["coverage", "Temporary coverage"],
  ["gaps", "Coverage required"],
  ["advanced", "Employee rules"],
  ["reminders", "Automatic reminders"],
  ["history", "History"],
];

const dateTime = (value: string | null) => (value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—");
const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

/** `designations`: each person's designation, from the people list of the Users page. */
export function ProcessCoordinatorManager({ designations = NO_DESIGNATIONS, onClose }: Readonly<{ designations?: Designations; onClose?: () => void }> = {}) {
  const [data, setData] = useState<PcManagement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get("tab") === "process-coordinators" ? "gaps" : "matrix"));
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab = useBackTab<Tab>("process-coordinators", tab, setTab, TABS.map(([key]) => key));
  const [editing, setEditing] = useState<PcCoordinator | null>(null);
  const [rulesOf, setRulesOf] = useState<Readonly<{ kind: RuleKind; coordinator: PcCoordinator }> | null>(null);
  const editRules = (kind: RuleKind) => (coordinator: PcCoordinator) => setRulesOf({ kind, coordinator });
  const [open, setOpen] = useState(() => !!onClose || new URLSearchParams(window.location.search).get("tab") === "process-coordinators");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await fetchPcManagement(signal);
      setData(next);
      setError(null);
    } catch (caught) {
      if (signal?.aborted) return;
      setError(errorText(caught));
    }
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, open]);

  return (
    <section aria-label="Process Coordinators" className="glass-card mb-4 rounded-xl p-4" id="process-coordinators">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-extrabold tracking-[-0.02em] text-champagne"><ShieldCheck className="size-4" /> Process Coordinators</h2>
        </div>
        <Button onClick={() => (onClose ? onClose() : setOpen((value) => !value))} type="button" variant="secondary">{open ? "Close" : "Manage"}</Button>
      </div>
      {open ? (
        <div className="mt-4 space-y-4">
          {error && !data ? <Notice tone="danger">{error} <button className="font-semibold underline" onClick={() => void load()} type="button">Retry</button></Notice> : null}
          {!data && !error ? <div aria-label="Loading Process Coordinators" className="skeleton h-40 rounded-xl" role="status" /> : null}
          {data ? (
            <>
              <Summary data={data} onOpenGaps={() => selectTab("gaps")} />
              <div aria-label="Process Coordinator views" className="flex flex-wrap gap-1 rounded-xl bg-charcoal/60 p-1" role="tablist">
                {TABS.map(([key, label]) => (
                  <button aria-selected={tab === key} className={`min-h-10 rounded-lg px-3 text-sm ${tab === key ? "bg-gold/15 font-semibold text-champagne ring-1 ring-gold/40" : "text-soft-grey hover:text-champagne"}`} key={key} onClick={() => selectTab(key)} role="tab" type="button">
                    {label}{key === "gaps" && data.uncovered ? <span className="ml-1.5 rounded-full bg-danger/20 px-1.5 text-xs text-danger">{data.uncovered}</span> : null}
                  </button>
                ))}
              </div>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {tab === "matrix" ? <Matrix data={data} onEdit={setEditing} onRules={editRules} /> : null}
              {tab === "workflows" ? <RuleMatrix data={data} kind="workflow" onEdit={editRules("workflow")} /> : null}
              {tab === "recurring" ? <RuleMatrix data={data} kind="recurring" onEdit={editRules("recurring")} /> : null}
              {tab === "delegations" ? <Delegations data={data} onRules={editRules} /> : null}
              {tab === "coverage" ? <Coverage data={data} onChanged={() => load()} /> : null}
              {tab === "gaps" ? <Gaps data={data} onChanged={() => load()} /> : null}
              {tab === "advanced" ? <Advanced data={data} onChanged={() => load()} /> : null}
              {tab === "reminders" ? <Reminders data={data} onChanged={() => load()} /> : null}
              {tab === "history" ? <HistoryList data={data} /> : null}
            </>
          ) : null}
        </div>
      ) : null}
      {editing && data ? <DepartmentEditor coordinator={editing} data={data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} /> : null}
      {rulesOf && data ? <RuleEditor coordinator={rulesOf.coordinator} data={data} designations={designations} kind={rulesOf.kind} onClose={() => setRulesOf(null)} onSaved={() => { setRulesOf(null); void load(); }} /> : null}
    </section>
  );
}

function Summary({ data, onOpenGaps }: { data: PcManagement; onOpenGaps: () => void }) {
  const designated = data.coordinators.filter((c) => c.designated && c.active).length;
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Process Coordinators" value={String(designated)} hint="Employees with the Process Coordinator designation" />
      <Stat label="Away right now" value={String(data.coordinators.filter((c) => c.active && !c.available_now).length)} hint="Absent, week off, or on leave" />
      <Stat label="Coverage required" value={String(data.uncovered)} hint="Open work with no available coordinator" tone={data.uncovered ? "bad" : undefined} onClick={data.uncovered ? onOpenGaps : undefined} />
      <Stat label="Updating" value={data.reconciling ? String(data.reconciling) : "Up to date"} hint={data.reconciling ? "Work items being re-checked after a change" : "Every open item reflects the current setup"} />
    </div>
  );
}

function Stat({ label, value, hint, tone, onClick }: { label: string; value: string; hint: string; tone?: "bad" | undefined; onClick?: (() => void) | undefined }) {
  const body = <><span className="block text-xs text-soft-grey">{label}</span><span className={`mt-1 block text-xl font-semibold tabular-nums ${tone === "bad" ? "text-danger" : "text-champagne"}`}>{value}</span><span className="mt-0.5 block text-[0.6875rem] text-soft-grey">{hint}</span></>;
  const className = "rounded-lg border border-gold/15 p-3 text-left";
  return onClick ? <button className={`${className} hover:border-gold/50`} onClick={onClick} type="button">{body}</button> : <div className={className}>{body}</div>;
}

// ------------------------------------------------------------------------------- department matrix

function Matrix({ data, onEdit, onRules }: { data: PcManagement; onEdit: (c: PcCoordinator) => void; onRules: (kind: RuleKind) => (c: PcCoordinator) => void }) {
  const [query, setQuery] = useState("");
  const coordinators = data.coordinators.filter((c) => c.designated && c.active);
  const rows = useMemo(() => buildResponsibilityMatrix(data.departments, coordinators, data.responsibilities), [data, coordinators]);
  const visible = rows.filter((row) => !query || row.department.name.toLowerCase().includes(query.toLowerCase()));
  if (coordinators.length === 0) {
    return <Notice>No active employee has the Process Coordinator designation. Set it in Edit user › Designation, then assign departments here.</Notice>;
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {coordinators.map((c) => (
          <article className="rounded-lg border border-gold/15 p-3" key={c.id}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex min-w-0 items-center gap-2 font-medium text-white"><PersonAvatar id={c.id} name={c.name} size={32} /><span className="truncate">{c.name}</span></p>
                <p className="text-xs text-soft-grey">{[c.branch_name, c.department_name].filter(Boolean).join(" · ")}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${c.available_now ? "bg-tint-green text-tint-green-ink" : "bg-warning/15 text-warning"}`}>{c.available_now ? "Available" : "Away"}</span>
            </div>
            <p className="mt-2 text-xs text-soft-grey">{c.employees} employees · {c.open_work} open · <span className={c.overdue_work ? "text-danger" : ""}>{c.overdue_work} overdue</span>{c.covering_work ? ` · ${c.covering_work} covering` : ""}</p>
            {data.canManage ? <div className="mt-2 flex flex-wrap gap-2"><Button className="h-9 min-h-9 px-3 text-xs" onClick={() => onEdit(c)} type="button" variant="secondary">Departments</Button>{CARD_RULES.map(([kind, label]) => <Button className="h-9 min-h-9 px-3 text-xs" key={kind} onClick={() => onRules(kind)(c)} type="button" variant="secondary">{label} ({coordinatorRules(data.responsibilities, c.id, kind).length})</Button>)}</div> : null}
          </article>
        ))}
      </div>
      <input aria-label="Search departments" className="field" onChange={(event) => setQuery(event.target.value)} placeholder="Search departments" value={query} />
      <div className="overflow-x-auto rounded-lg border border-gold/15">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">Department responsibility matrix</caption>
          <thead className="text-left text-xs text-soft-grey">
            <tr><th className="p-2 font-medium" scope="col">Department</th>{coordinators.map((c) => <th className="p-2 font-medium" key={c.id} scope="col">{c.name}</th>)}<th className="p-2 font-medium" scope="col">Coverage</th></tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr className="border-t border-gold/10" key={row.department.id}>
                <th className="p-2 text-left font-normal text-white" scope="row">{row.department.name}<span className="block text-[0.6875rem] text-soft-grey">{row.department.branch_name ?? "All branches"} · {row.department.employees} people</span></th>
                {coordinators.map((c) => {
                  const cell = row.cells[c.id];
                  const label = cell ? `${SUPERVISION_RESPONSIBILITY_LABELS[cell.responsibility]}${cell.backup_rank ? ` ${cell.backup_rank}` : ""}${cell.state !== "active" ? ` (${cell.state})` : ""}` : "—";
                  return (
                    <td className="p-2" key={c.id}>
                      {data.canManage ? <button aria-label={`${c.name}, ${row.department.name}: ${label}. Edit departments`} className={`min-h-9 rounded-md px-2 text-left ${cell ? "text-champagne" : "text-soft-grey"} hover:bg-gold/10`} onClick={() => onEdit(c)} type="button">{label}</button> : <span className={cell ? "text-champagne" : "text-soft-grey"}>{label}</span>}
                    </td>
                  );
                })}
                <td className="p-2"><span className={`rounded-full px-2 py-0.5 text-xs ${row.coverage === "covered" ? "bg-tint-green text-tint-green-ink" : row.coverage === "backup_only" ? "bg-warning/15 text-warning" : "bg-danger/15 text-danger"}`}>{row.coverage === "covered" ? "Covered" : row.coverage === "backup_only" ? "Backup only" : "Not covered"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DepartmentEditor({ coordinator, data, onClose, onSaved }: { coordinator: PcCoordinator; data: PcManagement; onClose: () => void; onSaved: () => void }) {
  const [branchId, setBranchId] = useState<string>("");
  const initial = useMemo(() => new Map(coordinatorAssignments(data.responsibilities, coordinator.id, branchId || null).map((a) => [a.department_id, a])), [data, coordinator.id, branchId]);
  const [selected, setSelected] = useState<Map<string, DepartmentAssignment>>(initial);
  useEffect(() => setSelected(new Map(initial)), [initial]);
  const [query, setQuery] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ employees: number; open_tasks: number; open_fms_steps: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const departments = data.departments.filter((d) => (!branchId || !d.branch_id || d.branch_id === branchId) && (!query || d.name.toLowerCase().includes(query.toLowerCase())));
  const changed = useMemo(() => {
    const ids = new Set([...initial.keys(), ...selected.keys()]);
    return [...ids].filter((id) => {
      const a = initial.get(id);
      const b = selected.get(id);
      return !a || !b || a.responsibility !== b.responsibility || a.backup_rank !== b.backup_rank;
    });
  }, [initial, selected]);

  useEffect(() => {
    if (changed.length === 0) { setPreview(null); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      previewPcDepartments(changed, controller.signal).then(setPreview).catch(() => { if (!controller.signal.aborted) setPreview(null); });
    }, 350);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [changed]);

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Map(prev);
    if (next.has(id)) next.delete(id); else next.set(id, { department_id: id, responsibility: "primary", backup_rank: null });
    return next;
  });
  const setKind = (id: string, responsibility: PcResponsibilityKind) => setSelected((prev) => {
    const next = new Map(prev);
    next.set(id, { department_id: id, responsibility, backup_rank: responsibility === "backup" ? (prev.get(id)?.backup_rank ?? 1) : null });
    return next;
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveDepartmentResponsibilities({ coordinatorId: coordinator.id, branchId: branchId || null, assignments: [...selected.values()], endsOn: endsOn || undefined, note: note.trim() || undefined });
      onSaved();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal mobileFullscreen onClose={onClose} title={`${coordinator.name} — departments`} wide>
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-soft-grey">Ticked departments are supervised by {coordinator.name}. Several coordinators can share a department. A backup steps in only when nobody else for that department is available.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Branch scope">
            <select className="field" onChange={(event) => setBranchId(event.target.value)} value={branchId}>
              <option value="">Every branch</option>
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Search departments"><input className="field" onChange={(event) => setQuery(event.target.value)} value={query} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setSelected((prev) => { const next = new Map(prev); for (const d of departments) if (!next.has(d.id)) next.set(d.id, { department_id: d.id, responsibility: "primary", backup_rank: null }); return next; })} type="button" variant="secondary">Select all shown</Button>
          <Button onClick={() => setSelected((prev) => { const next = new Map(prev); for (const d of departments) next.delete(d.id); return next; })} type="button" variant="ghost">Clear shown</Button>
        </div>
        <ul className="grid max-h-[50vh] gap-1.5 overflow-y-auto sm:grid-cols-2">
          {departments.map((d) => {
            const value = selected.get(d.id);
            return (
              <li className="rounded-lg border border-gold/15 p-2" key={d.id}>
                <label className="flex min-h-10 items-center gap-2">
                  <input checked={!!value} className="size-4" onChange={() => toggle(d.id)} type="checkbox" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-white">{d.name}</span><span className="block text-[0.6875rem] text-soft-grey">{d.branch_name ?? "All branches"} · {d.employees} people</span></span>
                </label>
                {value ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2 pl-6">
                    <select aria-label={`${d.name} responsibility`} className="field h-9 min-h-9 w-auto py-0 text-xs" onChange={(event) => setKind(d.id, event.target.value as PcResponsibilityKind)} value={value.responsibility}>
                      <option value="primary">Primary</option><option value="shared">Shared</option><option value="backup">Backup</option>
                    </select>
                    {value.responsibility === "backup" ? (
                      <select aria-label={`${d.name} backup order`} className="field h-9 min-h-9 w-auto py-0 text-xs" onChange={(event) => setSelected((prev) => new Map(prev).set(d.id, { ...value, backup_rank: Number(event.target.value) }))} value={value.backup_rank ?? 1}>
                        {[1, 2, 3].map((rank) => <option key={rank} value={rank}>{rank === 1 ? "First backup" : rank === 2 ? "Second backup" : "Third backup"}</option>)}
                      </select>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <details className="rounded-lg border border-gold/15 p-3">
          <summary className="min-h-10 cursor-pointer text-sm text-champagne">Temporary responsibility and note</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Field label="Ends on (leave empty for permanent)"><input className="field" onChange={(event) => setEndsOn(event.target.value)} type="date" value={endsOn} /></Field>
            <Field label="Note"><input className="field" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} /></Field>
          </div>
        </details>
        {changed.length ? (
          <Notice>
            {changed.length} department{changed.length === 1 ? "" : "s"} change.
            {preview ? ` Affects ${preview.employees} employees, ${preview.open_tasks} open tasks and ${preview.open_fms_steps} open FMS steps. Open work is re-assigned automatically; completed work keeps its history.` : " Checking the effect…"}
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy || changed.length === 0} type="submit">{busy ? "Saving…" : "Save departments"}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------- workflows (0641), recurring tasks and delegations (0654)

type RuleKind = "workflow" | PcTaskRuleKind;
type RuleItem = GroupedPerson & Readonly<{ hint: string }>;
const isPeople = (kind: RuleKind) => kind === "delegation_by" || kind === "delegation_to";
const CARD_RULES: ReadonlyArray<[RuleKind, string]> = [["workflow", "FMS workflows"], ["recurring", "Recurring tasks"], ["delegation_by", "Delegations"]];
const away = (name: string) => `When ${name} is away, their cover or a ticked backup follows them up; otherwise they are under Coverage required.`;
const RULES: Readonly<Record<RuleKind, Readonly<{ column: string; title: string; edit: string; empty: string; text: (name: string) => string }>>> = {
  workflow: { column: "FMS workflow", title: "FMS workflows", edit: "workflows", empty: "No FMS workflows yet.",
    text: (name) => `${name} follows up every step of a ticked workflow, whichever department does it. Steps ${name} does personally stay their own work.` },
  recurring: { column: "Department", title: "recurring tasks", edit: "departments", empty: "No departments yet.",
    text: (name) => `${name} follows up the recurring tasks of a ticked department, instead of the department's coordinator. ${away(name)}` },
  delegation_by: { column: "Given by", title: "delegations given by", edit: "people", empty: "Nobody chosen: delegations go by the doer's department.",
    text: (name) => `${name} follows up the one-time tasks a ticked person gives, whoever does them. No other coordinator sees them, unless ticked for the same person. ${away(name)}` },
  delegation_to: { column: "Given to", title: "delegations given to", edit: "people", empty: "Nobody chosen: delegations go by the doer's department.",
    text: (name) => `${name} follows up the one-time tasks given to a ticked person, instead of the department's coordinator. ${away(name)}` },
};

const stepsLabel = (n: number | undefined) => `${n ?? 0} open ${n === 1 ? "step" : "steps"}`;

/** What can be ticked. Somebody who left stays listed while a rule names them, so it can be removed. */
function ruleItems(data: PcManagement, kind: RuleKind, designations = NO_DESIGNATIONS): RuleItem[] {
  if (kind === "workflow") return data.flows.map((flow) => ({ id: flow.id, name: flow.name, hint: `${flow.live === false ? "Not live · " : ""}${stepsLabel(flow.open_steps)}` }));
  if (kind === "recurring") return data.departments.map((d) => ({ id: d.id, name: d.name, hint: `${d.branch_name ?? "All branches"} · ${d.open_recurring ?? 0} open` }));
  const departments = new Map(data.departments.map((d) => [d.id, d.name]));
  const people = data.employees.map((e): RuleItem => {
    const department = departments.get(e.department_id ?? ""); const designation = designations.get(e.id);
    return { id: e.id, name: e.name, department, designation, hint: [department, designation, `${(kind === "delegation_by" ? e.given : e.received) ?? 0} open`].filter(Boolean).join(" · ") };
  });
  const known = new Set(people.map((person) => person.id));
  for (const rule of data.responsibilities) if (rule.scope_kind === kind && rule.employee_id && !known.has(rule.employee_id)) { known.add(rule.employee_id); people.push({ id: rule.employee_id, name: rule.employee_name ?? "Unknown", hint: NOT_ACTIVE, department: NOT_ACTIVE, designation: NOT_ACTIVE }); }
  return people;
}

const ruleCoordinators = (data: PcManagement, kind: RuleKind) => data.coordinators.filter((c) => (c.designated && c.active) || (kind !== "workflow" && coordinatorRules(data.responsibilities, c.id, kind).length > 0));

function RuleMatrix({ data, kind, onEdit }: { data: PcManagement; kind: RuleKind; onEdit: (c: PcCoordinator) => void }) {
  const coordinators = ruleCoordinators(data, kind);
  const held = new Map(coordinators.map((c) => [c.id, new Map(coordinatorRules(data.responsibilities, c.id, kind).map((a) => [a.id, a]))]));
  const items = ruleItems(data, kind).filter((item) => !isPeople(kind) || coordinators.some((c) => held.get(c.id)?.has(item.id)));
  const { column, edit, empty } = RULES[kind];
  if (coordinators.length === 0) return <Notice>No active employee has the Process Coordinator designation.</Notice>;
  if (items.length === 0) return <Notice>{empty}</Notice>;
  return (
    <div className="overflow-x-auto rounded-lg border border-gold/15">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">{column} responsibility matrix</caption>
        <thead className="text-left text-xs text-soft-grey">
          <tr><th className="p-2 font-medium" scope="col">{column}</th>{coordinators.map((c) => <th className="p-2 font-medium" key={c.id} scope="col">{c.name}{c.active ? "" : " (not active)"}</th>)}<th className="p-2 font-medium" scope="col">Followed up by</th></tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const named = coordinators.some((c) => { const a = held.get(c.id)?.get(item.id); return a && a.responsibility !== "backup"; });
            return (
              <tr className="border-t border-gold/10" key={item.id}>
                <th className="p-2 text-left font-normal text-white" scope="row">{item.name}<span className="block text-[0.6875rem] text-soft-grey">{item.hint}</span></th>
                {coordinators.map((c) => {
                  const cell = held.get(c.id)?.get(item.id);
                  const label = cell ? `${SUPERVISION_RESPONSIBILITY_LABELS[cell.responsibility]}${cell.backup_rank ? ` ${cell.backup_rank}` : ""}` : "—";
                  return <td className="p-2" key={c.id}>{data.canManage ? <button aria-label={`${c.name}, ${item.name}: ${label}. Edit ${edit}`} className={`min-h-11 rounded-md px-2 text-left ${cell ? "text-champagne" : "text-soft-grey"} hover:bg-gold/10`} onClick={() => onEdit(c)} type="button">{label}</button> : <span className={cell ? "text-champagne" : "text-soft-grey"}>{label}</span>}</td>;
                })}
                <td className="p-2"><span className={`rounded-full px-2 py-0.5 text-xs ${named ? "bg-tint-green text-tint-green-ink" : "bg-gold/15 text-champagne"}`}>{named ? "Its coordinator" : "Department coordinator"}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Delegations({ data, onRules }: { data: PcManagement; onRules: (kind: RuleKind) => (c: PcCoordinator) => void }) {
  const [kind, setKind] = useState<"delegation_by" | "delegation_to">("delegation_by");
  return (
    <div className="space-y-3">
      <ChoiceButtons<typeof kind> onChange={setKind} options={[["delegation_by", "Given by a person"], ["delegation_to", "Given to a person"]]} value={kind} />
      {data.canManage ? <div className="flex flex-wrap gap-2">{ruleCoordinators(data, kind).map((c) => <Button key={c.id} onClick={() => onRules(kind)(c)} type="button" variant="secondary">Choose people for {c.name}</Button>)}</div> : null}
      <RuleMatrix data={data} kind={kind} onEdit={onRules(kind)} />
    </div>
  );
}

function RuleEditor({ coordinator, data, designations, kind, onClose, onSaved }: { coordinator: PcCoordinator; data: PcManagement; designations: Designations; kind: RuleKind; onClose: () => void; onSaved: () => void }) {
  const initial = useMemo(() => coordinatorRules(data.responsibilities, coordinator.id, kind), [data, coordinator.id, kind]);
  const [value, setValue] = useState<PcAssignment[]>(initial);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { edit, empty, text, title } = RULES[kind];
  // The rows ticked when it opened come first; a coordinator is never given their own work.
  const items = useMemo(() => {
    const ticked = new Set(initial.map((row) => row.id));
    return ruleItems(data, kind, designations).filter((item) => kind !== "delegation_to" || item.id !== coordinator.id).sort((a, b) => Number(ticked.has(b.id)) - Number(ticked.has(a.id)));
  }, [coordinator.id, data, designations, initial, kind]);
  const search = query.trim().toLowerCase();
  const ticks = { disabled: busy, items: useMemo(() => items.filter((item) => !search || `${item.name} ${item.hint}`.toLowerCase().includes(search)), [items, search]), label: RULES[kind].column, onChange: setValue, value };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try { await (kind === "workflow" ? saveWorkflowResponsibilities(coordinator.id, value) : saveTaskRules(coordinator.id, kind, value)); onSaved(); } catch (caught) { setError(errorText(caught)); setBusy(false); }
  };
  return (
    <Modal mobileFullscreen onClose={onClose} title={`${coordinator.name} — ${title}`} wide>
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-soft-grey">{text(coordinator.name)}</p>
        {items.length > 12 ? <Field label={`Search ${edit}`}><input className="field" onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} value={query} /></Field> : null}
        {!items.length ? <Notice>{empty}</Notice> : isPeople(kind) ? <PeopleTicks {...ticks} searching={!!search} /> : <CoordinatorTicks {...ticks} />}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <div className="sticky -bottom-5 -mx-5 flex items-center justify-end gap-2 border-t border-task-border bg-task-bg px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <span className="mr-auto text-sm text-soft-grey" role="status">{value.length} ticked</span>
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy || sameAssignments(value, initial)} type="submit">{busy ? "Saving…" : `Save ${edit}`}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------------------- coverage

function Coverage({ data, onChanged }: { data: PcManagement; onChanged: () => void }) {
  const coordinators = data.coordinators.filter((c) => c.designated && c.active);
  const now = new Date();
  const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [absent, setAbsent] = useState("");
  const [covering, setCovering] = useState("");
  const [department, setDepartment] = useState("");
  const [startsAt, setStartsAt] = useState(local(now));
  const [endsAt, setEndsAt] = useState(local(new Date(now.getTime() + 24 * 3_600_000)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveCoverage({ absentId: absent, coveringId: covering, departmentId: department || undefined, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), reason: reason.trim() || undefined });
      setReason("");
      onChanged();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };
  const end = async (id: string) => {
    try { await endCoverage(id); onChanged(); } catch (caught) { setError(errorText(caught)); }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-soft-grey">Leave and absence are handled automatically: an away coordinator is replaced by the takeover named here or, failing that, by the person their approved leave was handed to (when that person is a coordinator). Other coordinators of the same department carry on as usual. Backups step in only when nobody else is available.</p>
      {data.canManage ? (
        <form className="grid gap-3 rounded-lg border border-gold/15 p-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={submit}>
          <Field label="Away"><select className="field" onChange={(event) => setAbsent(event.target.value)} required value={absent}><option value="">Choose</option>{coordinators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Covered by"><select className="field" onChange={(event) => setCovering(event.target.value)} required value={covering}><option value="">Choose</option>{coordinators.filter((c) => c.id !== absent).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Departments"><select className="field" onChange={(event) => setDepartment(event.target.value)} value={department}><option value="">All of their work</option>{data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field label="From"><input className="field" onChange={(event) => setStartsAt(event.target.value)} required type="datetime-local" value={startsAt} /></Field>
          <Field label="Until"><input className="field" onChange={(event) => setEndsAt(event.target.value)} required type="datetime-local" value={endsAt} /></Field>
          <Field label="Reason"><input className="field" maxLength={500} onChange={(event) => setReason(event.target.value)} value={reason} /></Field>
          <div className="sm:col-span-2 lg:col-span-3"><Button disabled={busy} type="submit"><CalendarClock className="size-4" /> {busy ? "Saving…" : "Save takeover"}</Button></div>
        </form>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {data.coverages.length === 0 ? <p className="text-sm text-soft-grey">No takeovers yet.</p> : (
        <ul className="grid gap-2">
          {data.coverages.map((k) => (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold/15 p-3" key={k.id}>
              <div className="min-w-0 text-sm">
                <p className="text-white">{k.covering_name} covers {k.absent_name}{k.department_name ? ` · ${k.department_name}` : " · all work"}</p>
                <p className="text-xs text-soft-grey">{dateTime(k.starts_at)} → {dateTime(k.ends_at)}{k.reason ? ` · ${k.reason}` : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs ${k.state === "active" ? "bg-tint-green text-tint-green-ink" : k.state === "upcoming" ? "bg-gold/15 text-champagne" : "bg-charcoal text-soft-grey"}`}>{k.state === "active" ? "Active" : k.state === "upcoming" ? "Upcoming" : "Ended"}</span>
                {data.canManage && k.state !== "ended" ? <Button className="h-9 min-h-9 px-3 text-xs" onClick={() => void end(k.id)} type="button" variant="danger">End now</Button> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------- coverage gaps

function Gaps({ data, onChanged }: { data: PcManagement; onChanged: () => void }) {
  const [page, setPage] = useState<{ total: number; rows: PcUncoveredRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const reload = useCallback((signal?: AbortSignal) => fetchUncoveredWork(0, 50, signal).then(setPage).catch((caught) => { if (!signal?.aborted) setError(errorText(caught)); }), []);
  useEffect(() => { const controller = new AbortController(); void reload(controller.signal); return () => controller.abort(); }, [reload, data.generatedAt]);
  const coordinators = data.coordinators.filter((c) => c.designated && c.active);
  const assign = async (row: PcUncoveredRow) => {
    const id = choice[row.supervision_id];
    if (!id) return;
    try { await assignCoordinatorToGap(row.supervision_id, id); await reload(); onChanged(); } catch (caught) { setError(errorText(caught)); }
  };
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!page) return <div className="skeleton h-32 rounded-xl" role="status" aria-label="Loading coverage gaps" />;
  if (page.total === 0) return <Notice tone="success">Every open work item has a Process Coordinator.</Notice>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-soft-grey"><AlertTriangle className="mr-1 inline size-4 text-warning" />{page.total} open work item{page.total === 1 ? "" : "s"} need a coordinator. The lasting fix is a department mapping or a backup; you can also name a coordinator for one item.</p>
      <ul className="grid gap-2">
        {page.rows.map((row) => (
          <li className="rounded-lg border border-gold/15 p-3" key={row.supervision_id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <a className="font-medium text-white underline-offset-2 hover:underline" href={row.task_id ? `/tasks?task_id=${encodeURIComponent(row.task_id)}` : `/tasks/fms?instance=${encodeURIComponent(row.instance_id ?? "")}&stage=${encodeURIComponent(row.stage_id ?? "")}`}>{row.title}</a>
                <p className="text-xs text-soft-grey">{row.doer_name} · {row.department_name ?? "No department"}{row.branch_name ? ` · ${row.branch_name}` : ""} · due {dateTime(row.due)}</p>
                <p className="text-xs text-warning">{SUPERVISION_GAP_LABELS[row.gap_reason] ?? row.gap_reason}</p>
              </div>
              {data.canManage ? (
                <div className="flex items-center gap-2">
                  <select aria-label={`Coordinator for ${row.title}`} className="field h-9 min-h-9 w-auto py-0 text-xs" onChange={(event) => setChoice((prev) => ({ ...prev, [row.supervision_id]: event.target.value }))} value={choice[row.supervision_id] ?? ""}>
                    <option value="">Choose coordinator</option>
                    {coordinators.filter((c) => c.id !== row.doer_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <Button className="h-9 min-h-9 px-3 text-xs" disabled={!choice[row.supervision_id]} onClick={() => void assign(row)} type="button"><UserCheck className="size-4" /> Assign</Button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {page.total > page.rows.length ? <p className="text-xs text-soft-grey">Showing the first {page.rows.length}, soonest due first.</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------- advanced rules

function Advanced({ data, onChanged }: { data: PcManagement; onChanged: () => void }) {
  const coordinators = data.coordinators.filter((c) => c.designated && c.active);
  const [coordinator, setCoordinator] = useState("");
  const [target, setTarget] = useState("");
  const [responsibility, setResponsibility] = useState<PcResponsibilityKind>("primary");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const names = new Map(data.coordinators.map((c) => [c.id, c.name]));
  const rules = data.responsibilities.filter((r) => r.scope_kind === "employee");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addResponsibility({ scope_kind: "employee", coordinator_id: coordinator, responsibility, employee_id: target });
      setTarget("");
      onChanged();
    } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    const reason = window.prompt("Why is this rule being removed?");
    if (!reason) return;
    try { await revokeResponsibility(id, reason); onChanged(); } catch (caught) { setError(errorText(caught)); }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-soft-grey">An <strong>employee rule</strong> replaces the department rule for that one person.</p>
      {data.canManage ? (
        <form className="grid gap-3 rounded-lg border border-gold/15 p-3 sm:grid-cols-3" onSubmit={submit}>
          <Field label="Employee">
            <select className="field" onChange={(event) => setTarget(event.target.value)} required value={target}>
              <option value="">Choose</option>
              {data.employees.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
          <Field label="Coordinator"><select className="field" onChange={(event) => setCoordinator(event.target.value)} required value={coordinator}><option value="">Choose</option>{coordinators.filter((c) => c.id !== target).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Responsibility"><select className="field" onChange={(event) => setResponsibility(event.target.value as PcResponsibilityKind)} value={responsibility}><option value="primary">Primary</option><option value="shared">Shared</option><option value="backup">Backup</option></select></Field>
          <div className="sm:col-span-3"><Button disabled={busy} type="submit">{busy ? "Saving…" : "Add rule"}</Button></div>
        </form>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rules.length === 0 ? <p className="text-sm text-soft-grey">No employee rules.</p> : (
        <ul className="grid gap-2">
          {rules.map((r) => (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold/15 p-3 text-sm" key={r.id}>
              <span className="text-white">{names.get(r.coordinator_id) ?? "Coordinator"} · Employee: {r.employee_name ?? "Unknown"} · {SUPERVISION_RESPONSIBILITY_LABELS[r.responsibility]}{r.state !== "active" ? ` (${r.state})` : ""}</span>
              {data.canManage ? <Button className="h-9 min-h-9 px-3 text-xs" onClick={() => void remove(r.id)} type="button" variant="danger">Remove</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------- reminders

function Reminders({ data, onChanged }: { data: PcManagement; onChanged: () => void }) {
  const [value, setValue] = useState<PcReminderSettings>(data.settings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try { await saveReminderSettings(value); setMessage({ tone: "success", text: "Saved." }); onChanged(); } catch (caught) { setMessage({ tone: "danger", text: errorText(caught) }); } finally { setBusy(false); }
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <p className="text-sm text-soft-grey"><Settings2 className="mr-1 inline size-4" />Automatic reminders go to the Doer once per work item, however many coordinators supervise it. Coordinators can always send their own reminder from the task.</p>
      <label className="flex min-h-10 items-center gap-2 text-sm text-white"><input checked={value.auto_reminders_enabled} disabled={!data.canManage} onChange={(event) => setValue({ ...value, auto_reminders_enabled: event.target.checked })} type="checkbox" /> Send automatic reminders</label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Remind before the deadline">
          <select className="field" disabled={!data.canManage} onChange={(event) => setValue({ ...value, remind_before_minutes: event.target.value ? Number(event.target.value) : null })} value={value.remind_before_minutes ?? ""}>
            <option value="">No</option><option value="30">30 minutes before</option><option value="60">1 hour before</option><option value="180">3 hours before</option><option value="1440">1 day before</option>
          </select>
        </Field>
        <Field label="When overdue">
          <select className="field" disabled={!data.canManage} onChange={(event) => setValue({ ...value, remind_when_overdue: event.target.value === "yes" })} value={value.remind_when_overdue ? "yes" : "no"}><option value="yes">Remind</option><option value="no">Do not remind</option></select>
        </Field>
        <Field label="Repeat while overdue">
          <select className="field" disabled={!data.canManage} onChange={(event) => setValue({ ...value, repeat_every_hours: Number(event.target.value) })} value={value.repeat_every_hours}>
            {[4, 8, 24, 48, 72].map((h) => <option key={h} value={h}>Every {h < 24 ? `${h} hours` : h === 24 ? "day" : `${h / 24} days`}</option>)}
          </select>
        </Field>
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {data.canManage ? <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save reminders"}</Button> : null}
    </form>
  );
}

// ------------------------------------------------------------------------------- history

const HISTORY_LABELS: Readonly<Record<string, string>> = {
  pc_department_responsibilities_saved: "Departments changed",
  pc_workflow_responsibilities_saved: "FMS workflows changed",
  pc_flow_coordinators_saved: "Coordinators of a workflow changed",
  pc_recurring_rules_saved: "Recurring task departments changed",
  pc_delegation_rules_saved: "Delegation people changed",
  pc_responsibility_added: "Rule added",
  pc_responsibility_revoked: "Rule removed",
  pc_coverage_created: "Takeover added",
  pc_coverage_ended: "Takeover ended",
  pc_manual_supervision: "Coordinator named for one item",
  pc_reminder_settings_saved: "Reminder settings changed",
};

function HistoryList({ data }: { data: PcManagement }) {
  const entries = data.history.filter((h) => h.action in HISTORY_LABELS);
  if (entries.length === 0) return <p className="text-sm text-soft-grey">No changes yet.</p>;
  return (
    <ul className="grid gap-1.5">
      {entries.map((h) => {
        const value = (h.new_value ?? h.old_value) as Record<string, unknown> | null;
        const who = value && typeof value.coordinator === "string" ? value.coordinator : value && typeof value.covering === "string" ? `${String(value.covering)} for ${String(value.absent)}` : value && typeof value.workflow === "string" ? value.workflow : "";
        return (
          <li className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/10 px-3 py-2 text-sm" key={h.id}>
            <History className="size-4 text-soft-grey" />
            <span className="text-white">{HISTORY_LABELS[h.action]}</span>
            {who ? <span className="text-soft-grey">· {who}</span> : null}
            <span className="ml-auto text-xs text-soft-grey">{h.actor_name ?? "System"} · {dateTime(h.created_at)}</span>
          </li>
        );
      })}
    </ul>
  );
}
