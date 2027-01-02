import type { FormAnswers } from "../forms/types.ts";
import type { FmsFlowDefinition, FmsStageDefinition } from "./types.ts";
import { hashFmsText, stableFmsJson } from "./definitionDiff.ts";

/**
 * Workflow Test Studio: the contract between the isolated test engine (`fms_test`, migration 0691) and the builder.
 * Every state shown on the canvas is derived here from recorded events; nothing here decides a route or a person.
 */
export const FMS_TEST_EVENT_TYPES = ["run_started", "trigger_evaluated", "row_checked", "stage_started", "input_required", "stage_waiting", "form_validated", "condition_evaluated",
  "route_selected", "assignment_resolved", "join_waiting", "effect_simulated", "stage_completed", "stage_failed", "stage_skipped", "stage_cancelled", "stage_overdue", "stage_log",
  "end_reached", "clock_advanced", "run_paused", "run_resumed", "run_completed", "run_failed", "run_cancelled"] as const;
export type FmsTestEventType = typeof FMS_TEST_EVENT_TYPES[number];
export type FmsTestPerson = Readonly<{ id: string; name: string }>;
/** `at` is the test clock; `recordedAt` is real time. */
export type FmsTestEvent = Readonly<{ seq: number; type: FmsTestEventType; stageKey?: string | undefined; visitId?: string | undefined; at: string; recordedAt: string; detail: Readonly<Record<string, unknown>> }>;
export type FmsTestVisit = Readonly<{
  id: string; stageKey: string; visit: number; status: "pending" | "in_progress" | "in_review" | "completed" | "rejected" | "blocked" | "overdue" | "skipped"; people: readonly FmsTestPerson[];
  dueAt?: string; startedAt?: string; finishedAt?: string; outcome?: string; remark?: string; previousVisitId?: string; path: readonly string[]; formSaved: boolean; answers?: FormAnswers;
  overdue?: boolean; evidence?: number; escalations?: number;
  doers?: readonly Readonly<{ id: string; name: string; status: string }>[]; checklist?: readonly Readonly<{ key: string; label: string; required: boolean; done: boolean }>[];
}>;
export type FmsTestRunStatus = "ready" | "waiting" | "on_hold" | "completed" | "failed" | "cancelled";
export type FmsTestFinish = "end_node" | "implicit" | "draft_boundary";
export type FmsTestRoute = Readonly<{ from: string; to: string; ruleId?: string | undefined }>;
/** What the tester entered for one step. Kept so a test can be run again; results are never kept or reused. */
export type FmsTestInput = Readonly<{
  kind: string; stageKey?: string | undefined; visit?: number | undefined; actorId?: string | undefined; answers?: FormAnswers | undefined; outcome?: string | undefined; decision?: string | undefined; remark?: string | undefined;
  checklist?: Readonly<Record<string, boolean>> | undefined; handoffs?: Readonly<Record<string, string>> | undefined; minutes?: number | undefined; reused?: boolean | undefined;
  event?: Readonly<Record<string, unknown>> | undefined; row?: Readonly<Record<string, string>> | undefined; title?: string | undefined; reason?: string | undefined; fromId?: string | undefined; toId?: string | undefined; targetKey?: string | undefined; assigneeId?: string | undefined;
}>;
export type FmsTestRunSummary = Readonly<{
  id: string; flowId?: string; flowName: string; flowVersion?: number; lifecycle: "unsaved" | "draft" | "published" | "archived"; fingerprint?: string; status: FmsTestRunStatus; finish?: FmsTestFinish; failure?: string;
  publishCheck?: Readonly<{ ok: boolean; message?: string }>; scenario?: Readonly<{ id?: string; name: string; expectations?: readonly FmsTestExpectation[] }>; replayOf?: string; starter?: FmsTestPerson; testedBy?: FmsTestPerson;
  clock: string; clockMoved: boolean; lastSeq: number; startedAt: string; finishedAt?: string; reached?: readonly string[]; routes?: readonly FmsTestRoute[];
  outcome?: Readonly<{ outcome: string; reasonCode?: string; stageKey: string; stageName: string; stopped: number }>; title?: string; reference?: string;
}>;
export type FmsTestRun = FmsTestRunSummary & Readonly<{ definition: FmsFlowDefinition; visits: readonly FmsTestVisit[]; inputs: readonly FmsTestInput[]; mine?: boolean }>;

export const FMS_TEST_OPEN_STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "in_review", "overdue"]);
export const isFmsTestLive = (run: Pick<FmsTestRunSummary, "status"> | null | undefined): boolean => !!run && ["ready", "waiting", "on_hold"].includes(run.status);
export const fmsTestOpenVisits = (run: Pick<FmsTestRun, "visits">): readonly FmsTestVisit[] => run.visits.filter((visit) => FMS_TEST_OPEN_STATUSES.has(visit.status));

/** Adds newly received events; a repeated or late delivery changes nothing and order never depends on arrival. */
export function mergeFmsTestEvents(current: readonly FmsTestEvent[], incoming: readonly FmsTestEvent[]): readonly FmsTestEvent[] {
  const known = new Set(current.map((event) => event.seq));
  const fresh = incoming.filter((event) => !known.has(event.seq) && known.add(event.seq));
  return fresh.length ? [...current, ...fresh].sort((left, right) => left.seq - right.seq) : current;
}

export type FmsTestNodeState = "idle" | "queued" | "running" | "awaiting_input" | "awaiting_approval" | "waiting_branches" | "completed" | "failed" | "skipped" | "on_hold" | "cancelled" | "ended";
export type FmsTestNode = Readonly<{ state: FmsTestNodeState; visits: number; reason?: string | undefined; people?: string | undefined; late?: boolean | undefined; overdue?: boolean | undefined }>;
export const FMS_TEST_NODE_LABELS: Readonly<Record<FmsTestNodeState, string>> = {
  idle: "Not reached", queued: "Queued", running: "Working", awaiting_input: "Waiting for input", awaiting_approval: "Waiting for approval", waiting_branches: "Waiting for other branches",
  completed: "Completed", failed: "Failed", skipped: "Skipped", on_hold: "On hold", cancelled: "Stopped", ended: "End reached",
};
const text = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;
const list = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];
const names = (value: unknown): string | undefined => list(value).flatMap((person) => person && typeof person === "object" && "name" in person ? [String(person.name)] : []).join(", ") || undefined;

/** The state of every step, from events alone. Steps without an event are absent: they were not reached. */
export function fmsTestNodes(events: readonly FmsTestEvent[]): ReadonlyMap<string, FmsTestNode> {
  const nodes = new Map<string, FmsTestNode>();
  const open = new Set<string>();
  const paused = new Map<string, FmsTestNodeState>();
  const put = (key: string, change: Partial<FmsTestNode>) => nodes.set(key, { ...(nodes.get(key) ?? { state: "idle", visits: 0 }), ...change });
  for (const event of events) {
    const key = event.stageKey; const detail = event.detail;
    if (event.type === "route_selected") { const target = text(detail.targetKey); if (target && !open.has(target)) put(target, { state: "queued", reason: undefined, late: undefined, overdue: undefined }); continue; }
    if (event.type === "run_paused") { for (const item of open) { paused.set(item, nodes.get(item)!.state); put(item, { state: "on_hold" }); } continue; }
    if (event.type === "run_resumed") { for (const [item, state] of paused) if (open.has(item)) put(item, { state }); paused.clear(); continue; }
    if (event.type === "run_cancelled") { for (const item of open) put(item, { state: "cancelled", reason: "The test was stopped" }); open.clear(); for (const [item, node] of nodes) if (node.state === "queued") put(item, { state: "cancelled" }); continue; }
    if (!key) continue;
    switch (event.type) {
      case "stage_started": open.add(key); put(key, { state: "running", visits: Number(detail.visit) || (nodes.get(key)?.visits ?? 0) + 1, people: names(detail.people), reason: undefined, late: undefined, overdue: undefined }); break;
      case "input_required": put(key, { state: "awaiting_input" }); break;
      case "stage_waiting": put(key, { state: "awaiting_approval" }); break;
      case "join_waiting": if (!open.has(key)) put(key, { state: "waiting_branches", reason: `${list(detail.arrived).length} of ${detail.rule === "any" ? 1 : list(detail.expected).length} arrived` }); break;
      case "stage_completed": open.delete(key); put(key, { state: nodes.get(key)?.state === "ended" ? "ended" : "completed", reason: undefined, late: detail.late === true, overdue: undefined }); break;
      case "stage_skipped": open.delete(key); put(key, { state: "skipped", visits: Number(detail.visit) || 1, reason: text(detail.reason) }); break;
      case "stage_cancelled": open.delete(key); put(key, { state: "cancelled", reason: text(detail.reason) }); break;
      case "stage_failed": put(key, { state: "failed", reason: text(detail.message) }); break;
      case "stage_overdue": put(key, { overdue: true }); break;
      case "end_reached": put(key, { state: "ended", reason: text(detail.outcome) }); break;
    }
  }
  return nodes;
}

export type FmsTestEdgeUse = FmsTestRoute & Readonly<{ count: number; last: boolean }>;
/** Connections the engine crossed, and how often. */
export function fmsTestRoutes(events: readonly FmsTestEvent[]): readonly FmsTestEdgeUse[] {
  const used = new Map<string, FmsTestRoute & { count: number; seq: number }>();
  for (const event of events) {
    const to = text(event.detail.targetKey);
    if (event.type !== "route_selected" || !event.stageKey || !to) continue;
    const ruleId = text(event.detail.ruleId); const id = `${event.stageKey}>${to}>${ruleId ?? ""}`; const known = used.get(id);
    used.set(id, { from: event.stageKey, to, ruleId, count: (known?.count ?? 0) + 1, seq: event.seq });
  }
  const newest = Math.max(0, ...[...used.values()].map((route) => route.seq));
  return [...used.values()].map(({ seq, ...route }) => ({ ...route, last: seq === newest }));
}
/** The canvas connection an engine route used: the same route rule, or the plain next step when no rule matched. */
export const fmsTestRouteMatches = (edge: FmsTestRoute, route: FmsTestRoute): boolean => edge.from === route.from && edge.to === route.to && (edge.ruleId ?? "") === (route.ruleId ?? "");

// ------------------------------------------------------------------------------------------------ definitions and reuse
/** Everything about a step that can change its result. Moving its card does not. */
export const fmsStageFingerprint = (stage: FmsStageDefinition): string => hashFmsText(stableFmsJson({ ...stage, position: undefined, order: undefined }));
export function fmsTestFingerprint(definition: FmsFlowDefinition): string {
  return hashFmsText(stableFmsJson({ startMode: definition.startMode ?? "form", startTrigger: definition.startTrigger, uploadSchema: definition.uploadSchema, scope: definition.scope, branchId: definition.branchId, departmentId: definition.departmentId,
    assignmentVersion: definition.assignmentVersion, moduleContext: definition.moduleContext, stages: [...definition.stages].sort((left, right) => left.order - right.order).map((stage) => ({ ...stage, position: undefined })) }));
}

/** Sample input for a run: how it starts, then what each step is given, per visit. */
export type FmsTestStepInput = Omit<FmsTestInput, "kind" | "stageKey" | "visit" | "reused"> & Readonly<{ evidence?: boolean | undefined; clockMinutes?: number | undefined; /** Further turns of the same visit: each other doer, or the approval after its form. */ more?: readonly FmsTestStepInput[] | undefined }>;
export type FmsTestScript = Readonly<{ starterId?: string | undefined; start?: FmsTestStepInput | undefined; steps: Readonly<Record<string, readonly (FmsTestStepInput | null)[]>>; stages?: Readonly<Record<string, string>> | undefined }>;

/** The script of a finished or open run: every accepted input in its place. Manual actions such as Hold are not replayed. */
export function fmsTestScriptFromRun(run: Pick<FmsTestRun, "inputs" | "definition" | "starter">): FmsTestScript {
  const steps: Record<string, (FmsTestStepInput | null)[]> = {};
  let start: FmsTestStepInput | undefined; let clock = 0; const evidence = new Set<string>();
  for (const { kind, stageKey, visit, reused: _reused, ...input } of run.inputs) {
    if (kind === "clock") { clock += input.minutes ?? 0; continue; }
    const at = `${stageKey}:${visit ?? 1}`;
    if (kind === "evidence") { evidence.add(at); continue; }
    if (kind !== "start" && kind !== "submit") continue;
    if (!stageKey) continue;
    if (kind === "start") { start = input; continue; }
    const visits = steps[stageKey] ??= [];
    while (visits.length < (visit ?? 1)) visits.push(null);
    const turn: FmsTestStepInput = { ...input, ...(evidence.has(at) ? { evidence: true } : {}), ...(clock ? { clockMinutes: clock } : {}) };
    const first = visits[(visit ?? 1) - 1];
    visits[(visit ?? 1) - 1] = first ? { ...first, more: [...(first.more ?? []), turn] } : turn;
    clock = 0;
  }
  return { ...(run.starter ? { starterId: run.starter.id } : {}), ...(start ? { start } : {}), steps, stages: Object.fromEntries(run.definition.stages.map((stage) => [stage.key, fmsStageFingerprint(stage)])) };
}

/**
 * Keeps only the input that still fits the workflow. A step whose settings, linked form version or assignment changed is
 * asked again, and so is every step whose named employee it chose. Nothing but input is ever carried over.
 */
export function reusableFmsTestScript(script: FmsTestScript, definition: FmsFlowDefinition): Readonly<{ script: FmsTestScript; dropped: readonly string[] }> {
  if (!script.stages) return { script, dropped: [] };
  const now = new Map(definition.stages.map((stage) => [stage.key, fmsStageFingerprint(stage)]));
  const first = definition.stages[0]?.key;
  const changed = (key: string) => now.get(key) !== script.stages?.[key];
  const dropped = new Set(Object.keys(script.steps).filter(changed));
  for (const stage of definition.stages) if (stage.sla.assignment?.sources.some((source) => changed(source.sourceStageKey)) && script.steps[stage.key]) dropped.add(stage.key);
  const startDropped = !!first && !!script.start && changed(first) && (definition.startMode ?? "form") === "form";
  return {
    script: { ...script, ...(startDropped ? { start: undefined } : {}), steps: Object.fromEntries(Object.entries(script.steps).filter(([key]) => !dropped.has(key))), stages: Object.fromEntries(now) },
    dropped: [...(startDropped ? [first] : []), ...[...dropped].filter((key) => now.has(key))],
  };
}
/** The input prepared for exactly this visit. An earlier visit's answer is never used for a later one. */
export function fmsTestPreparedInput(script: FmsTestScript, visit: Pick<FmsTestVisit, "stageKey" | "visit">, inputs: readonly FmsTestInput[] = []): FmsTestStepInput | null {
  const turn = inputs.filter((input) => input.kind === "submit" && input.stageKey === visit.stageKey && input.visit === visit.visit).length;
  const first = script.steps[visit.stageKey]?.[visit.visit - 1];
  return (turn === 0 ? first : first?.more?.[turn - 1]) ?? null;
}

// ------------------------------------------------------------------------------------------------ expected results
export type FmsTestExpectation =
  | Readonly<{ kind: "reached" | "not_reached"; stageKey: string }>
  | Readonly<{ kind: "route"; stageKey: string; targetKey: string }>
  | Readonly<{ kind: "assignee"; stageKey: string; userId: string }>
  | Readonly<{ kind: "answer"; stageKey: string; fieldKey: string; value: string }>
  | Readonly<{ kind: "due"; stageKey: string; date: string }>
  | Readonly<{ kind: "outcome"; outcome: string }>
  | Readonly<{ kind: "no_effect"; effect: string }>;
export type FmsTestVerdict = "passed" | "failed" | "waiting" | "blocked";
export type FmsTestCheck = Readonly<{ expectation: FmsTestExpectation; verdict: FmsTestVerdict; actual: string }>;
const indiaDate = (value: string) => new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 10);

/** Compares a run with what its scenario expects. An unfinished run is "waiting", never "passed by default". */
export function checkFmsTestExpectations(run: FmsTestRun, events: readonly FmsTestEvent[], expectations: readonly FmsTestExpectation[] = run.scenario?.expectations ?? []): readonly FmsTestCheck[] {
  const live = isFmsTestLive(run); const stopped = run.status === "failed" || run.status === "cancelled";
  const unmet: FmsTestVerdict = live ? "waiting" : stopped ? "blocked" : "failed";
  const last = (key: string) => [...run.visits].reverse().find((visit) => visit.stageKey === key && visit.status !== "skipped");
  return expectations.map((expectation) => {
    const answer = (ok: boolean | null, actual: string): FmsTestCheck => ({ expectation, verdict: ok === null ? unmet : ok ? "passed" : "failed", actual });
    switch (expectation.kind) {
      case "reached": return answer(last(expectation.stageKey) ? true : null, last(expectation.stageKey) ? "Reached" : "Not reached");
      case "not_reached": return last(expectation.stageKey) ? answer(false, "Reached") : answer(live || stopped ? null : true, "Not reached");
      case "route": {
        const taken = events.filter((event) => event.type === "route_selected" && event.stageKey === expectation.stageKey).map((event) => String(event.detail.targetKey));
        return taken.includes(expectation.targetKey) ? answer(true, taken.join(", ")) : answer(taken.length && !live ? false : null, taken.join(", ") || "No route taken");
      }
      case "assignee": { const visit = last(expectation.stageKey); return answer(visit ? visit.people.some((person) => person.id === expectation.userId) : null, visit?.people.map((person) => person.name).join(", ") || "Not reached"); }
      case "answer": { const value = last(expectation.stageKey)?.answers?.[expectation.fieldKey]; return answer(value === undefined ? null : (Array.isArray(value) ? value.map(String).includes(expectation.value) : String(value) === expectation.value), value === undefined ? "No answer" : Array.isArray(value) ? value.join(", ") : String(value)); }
      case "due": { const visit = last(expectation.stageKey); return answer(visit ? !!visit.dueAt && indiaDate(visit.dueAt) === expectation.date : null, visit ? visit.dueAt ? indiaDate(visit.dueAt) : "No due date" : "Not reached"); }
      case "outcome": return answer(run.outcome ? run.outcome.outcome === expectation.outcome : null, run.outcome?.outcome ?? "No End Node reached");
      case "no_effect": { const seen = events.some((event) => event.type === "effect_simulated" && event.detail.effect === expectation.effect); return seen ? answer(false, "Would happen") : answer(live || stopped ? null : true, "Would not happen"); }
    }
  });
}

// ------------------------------------------------------------------------------------------------ coverage
export type FmsTestCoverage = Readonly<{ stages: Readonly<{ tested: readonly string[]; untested: readonly string[] }>; routes: Readonly<{ tested: readonly FmsTestRoute[]; untested: readonly FmsTestRoute[] }>; runs: number }>;
/** Every connection an author drew: each route rule, the plain next step and each parallel branch. */
export function fmsDefinitionRoutes(definition: FmsFlowDefinition): readonly FmsTestRoute[] {
  return definition.stages.flatMap((stage) => stage.type === "parallel_start" ? stage.parallelTargetStageKeys.map((to) => ({ from: stage.key, to }))
    : [...stage.branchRules.flatMap((rule) => rule.nextStageKey ? [{ from: stage.key, to: rule.nextStageKey, ruleId: rule.id }] : []), ...(stage.defaultNextStageKey && stage.type !== "branch" && stage.type !== "end" ? [{ from: stage.key, to: stage.defaultNextStageKey }] : [])]);
}
/** What the tests of exactly this definition have exercised together. Tests of an older definition do not count. */
export function fmsTestCoverage(definition: FmsFlowDefinition, runs: readonly Pick<FmsTestRunSummary, "fingerprint" | "reached" | "routes">[]): FmsTestCoverage {
  const fingerprint = fmsTestFingerprint(definition); const counted = runs.filter((run) => run.fingerprint === fingerprint);
  const reached = new Set(counted.flatMap((run) => run.reached ?? [])); const used = counted.flatMap((run) => run.routes ?? []); const all = fmsDefinitionRoutes(definition);
  const tested = (route: FmsTestRoute) => used.some((item) => fmsTestRouteMatches(route, item));
  return { runs: counted.length, stages: { tested: definition.stages.filter((stage) => reached.has(stage.key)).map((stage) => stage.key), untested: definition.stages.filter((stage) => !reached.has(stage.key)).map((stage) => stage.key) },
    routes: { tested: all.filter(tested), untested: all.filter((route) => !tested(route)) } };
}

// ------------------------------------------------------------------------------------------------ words
export const FMS_TEST_EFFECTS: Readonly<Record<string, string>> = {
  create_task: "Would create a task", notify_assignment: "Would notify the assignee", save_form: "Would save the form answers", update_customer: "Would record the customer in CRM", start_workflow: "Would start the linked workflow",
  send_notification: "Would send a notification", save_evidence: "Would save the evidence file", remind_overdue: "Would remind about overdue work", trigger_review: "Would keep the entry for an administrator to review",
};
const ACTIONS: Readonly<Record<string, string>> = { condition_skipped: "Condition not met", route_unmatched: "No route matched, so this path ends here", automatic_transition_limit: "Stopped: too many automatic steps in a row", follow_up_limit_reached: "Follow-up limit reached",
  actor_completed: "Marked as done", due_from_trigger: "Due date taken from the entry", approved: "Approved", rejected: "Rejected", revision_requested: "Revision requested", stopped_by_end_node: "Stopped by the End Node" };
const OPERATORS: Readonly<Record<string, string>> = { equals: "is", not_equals: "is not", contains: "contains", greater_than: "is more than", greater_than_or_equal: "is at least", less_than: "is less than", less_than_or_equal: "is at most", in: "is one of", not_empty: "is answered", default: "otherwise" };
const show = (value: unknown): string => value === null || value === undefined || value === "" ? "nothing" : Array.isArray(value) ? value.map(show).join(", ") : typeof value === "object" ? "a value" : String(value);

/** One evaluated route as a sentence: what was read, compared with what, and why it was or was not taken. */
export function describeFmsTestCondition(event: FmsTestEvent): string {
  const { source, sourceKey, operator, expected, actual, matched, note } = event.detail;
  const subject = source === "outcome" ? "Decision" : String(sourceKey ?? "Answer");
  const question = operator === "default" ? "Otherwise" : `${subject} ${OPERATORS[String(operator)] ?? String(operator)}${operator === "not_empty" ? "" : ` ${show(expected)}`}`;
  if (operator === "default") return matched ? "Otherwise: used when no other route matches" : question;
  return `${question}: ${matched ? "matched" : "not matched"} (the answer was ${show(actual)})${matched && note ? `. ${String(note)}` : ""}`;
}
/** A timeline line. `name` turns a step key into its name. */
export function describeFmsTestEvent(event: FmsTestEvent, name: (key: string) => string): string {
  const { detail } = event; const people = names(detail.people); const target = text(detail.targetKey); const by = people ? ` · ${people}` : "";
  switch (event.type) {
    case "run_started": return "Test started";
    case "trigger_evaluated": return detail.matched ? "The entry starts this workflow" : "The entry does not start this workflow";
    case "row_checked": return detail.status === "new" ? "The row is valid" : text(detail.message) ?? "The row cannot be used";
    case "stage_started": return `Step opened${by}`;
    case "input_required": return detail.for === "form" ? "Waiting for the form" : "Waiting to be marked as done";
    case "stage_waiting": return "Waiting for approval";
    case "form_validated": return "Form accepted";
    case "condition_evaluated": return describeFmsTestCondition(event);
    case "route_selected": return `Continues to ${target ? name(target) : "the next step"}`;
    case "assignment_resolved": return `Assigned to ${names(detail.effective) ?? "nobody"}${detail.covered ? ` in place of ${names(detail.selected) ?? "the chosen employee"}` : ""}`;
    case "join_waiting": return `Branches arrived: ${list(detail.arrived).map((key) => name(String(key))).join(", ")}`;
    case "effect_simulated": return `${FMS_TEST_EFFECTS[String(detail.effect)] ?? "Would change live data"}${by}`;
    case "stage_completed": return `Completed${detail.automatic ? "" : by}${detail.late ? " · late" : ""}`;
    case "stage_failed": return text(detail.message) ?? "Failed";
    case "stage_skipped": case "stage_cancelled": return text(detail.reason) ?? (event.type === "stage_skipped" ? "Skipped" : "Stopped");
    case "stage_overdue": return `Overdue${detail.canEscalate ? " · can be escalated" : ""}`;
    case "stage_log": return ACTIONS[String(detail.action)] ?? String(detail.action).replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
    case "end_reached": return `End Node reached: ${String(detail.outcome).replaceAll("_", " ")}`;
    case "clock_advanced": return "Test clock moved";
    case "run_paused": return "On hold"; case "run_resumed": return "Resumed";
    case "run_completed": return detail.notStarted ? "Nothing would start" : "Test finished"; case "run_failed": return text(detail.message) ?? "Test failed"; case "run_cancelled": return "Test stopped";
  }
}
/** The result in words. One passing path is never called a tested workflow. */
export function describeFmsTestResult(run: FmsTestRunSummary, events: readonly FmsTestEvent[] = []): string {
  if (run.status === "ready") return "Ready to start";
  if (run.status === "waiting") return "Waiting for input";
  if (run.status === "on_hold") return "On hold";
  if (run.status === "cancelled") return "Stopped";
  if (run.status === "failed") return run.failure ?? "Could not finish";
  if (events.some((event) => event.type === "run_completed" && event.detail.notStarted)) return "The workflow would not start from this entry";
  return run.finish === "end_node" ? `Ended at ${run.outcome?.stageName ?? "the End Node"}` : run.finish === "draft_boundary" ? "Reached current draft boundary" : "The workflow completed";
}
