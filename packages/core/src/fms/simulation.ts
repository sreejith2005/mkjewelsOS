import { fmsFallbackStageKey, normalizeFmsDefinition, resolveFmsBranch } from "./engine.ts";
import type { FmsFlowDefinition, FmsStageDefinition, FmsTerminalOutcome } from "./types.ts";
import { normalizeFormAnswers } from "../forms/answers.ts";
import { validateCompleteForm } from "../forms/validation.ts";
import { fmsStageFormDefinition } from "./formSections.ts";
import { fmsAssignmentAllowsHandoff, fmsFormAssigneeQuestions } from "./assignmentAuthoring.ts";
import type { FormAnswers, FormTemplateDefinition } from "../forms/types.ts";

export type FmsSimulationInput = Readonly<{
  answers: Readonly<Record<string, readonly FormAnswers[]>>;
  importedValues?: Readonly<Record<string, string | number | boolean>>;
  forms?: Readonly<Record<string, FormTemplateDefinition>>;
  outcomes?: Readonly<Record<string, readonly string[]>>;
  handoffs?: Readonly<Record<string, readonly string[]>>;
  starterId?: string;
  /** Automatic start (0374): the person the source names, when the trigger assigns to them. */
  triggerAssigneeId?: string;
  maxEvents?: number;
}>;
export type FmsSimulationEvent = Readonly<{ stageKey: string; stageName: string; visit: number; status: "simulated" | "skipped" | "waiting" | "held" | "ended";
  assignmentMethod: string; selectedUserId: string | null; selectedUserIds: readonly string[]; routeRuleId: string | null; formTemplateId: string | null; outcome: string | null; answers: FormAnswers; note: string; terminalOutcome?: FmsTerminalOutcome | undefined }>;
/** The End Node a simulated run reached. Like the server, the first End Node closes the whole run. */
export type FmsSimulationTerminal = Readonly<{ stageKey: string; stageName: string; outcome: FmsTerminalOutcome; reasonCode: string | null; stoppedStageKeys: readonly string[] }>;
/** Deterministic authoring aid only. It never calls an API or creates work;
 * final routing, form visibility, coverage and eligibility remain server-owned. */
export function simulateFmsDefinition(raw: FmsFlowDefinition, input: FmsSimulationInput) {
  const flow = normalizeFmsDefinition(raw); const byKey = new Map(flow.stages.map(stage => [stage.key, stage]));
  const events: FmsSimulationEvent[] = []; const visits = new Map<string, number>();
  type Token = { key: string; path: number[]; cohort: string | null; branch: string | null };
  const queue: Token[] = flow.stages[0] ? [{ key: flow.stages[0].key, path: [], cohort: null, branch: null }] : [];
  const arrivals = new Map<string, Map<string, number[]>>();
  const released = new Set<string>();
  const scopes = new Map<string, { targets: readonly string[]; parentCohort: string | null; parentBranch: string | null }>();
  const eventScopes = new Map<number, { cohort: string | null; branch: string | null }>();
  const scopeLineage = (context: { cohort: string | null; branch: string | null } | undefined) => {
    const lineage: { cohort: string; branch: string | null }[] = []; const seen = new Set<string>();
    while (context?.cohort && !seen.has(context.cohort)) {
      seen.add(context.cohort); lineage.push({ cohort: context.cohort, branch: context.branch });
      const parent = scopes.get(context.cohort);
      context = parent ? { cohort: parent.parentCohort, branch: parent.parentBranch } : undefined;
    }
    return lineage;
  };
  let serial = 0;
  let terminal: FmsSimulationTerminal | null = null;
  const limit = Math.max(1, Math.min(input.maxEvents ?? 100, 500));
  const context = flow.startMode === "data_upload" ? Object.fromEntries((flow.uploadSchema?.fields ?? []).flatMap(field => {
    const value = input.importedValues?.[field.id];
    return field.condition && value !== undefined && value !== "" ? [["upload." + field.id, value]] : [];
  })) : undefined;
  const route = (stage: FmsStageDefinition, answers: Readonly<Record<string, unknown>>, outcome: string | null) =>
    resolveFmsBranch(stage.branchRules, { formAnswers: answers, outcome, ...(context ? { context } : {}) })?.nextStageKey ?? fmsFallbackStageKey(stage);
  while (queue.length && events.length < limit) {
    const token = queue.shift()!; const stage = byKey.get(token.key);
    if (!stage) throw new Error(`Simulation route points to missing step ${token.key}`);
    const visit = (visits.get(stage.key) ?? 0) + 1;
    const supplied = input.answers[stage.key]?.[visit - 1] ?? input.answers[stage.key]?.[0] ?? {};
    // A section-scoped stage is simulated with exactly the section its doer answers.
    const linkedForm = stage.formTemplateId ? input.forms?.[stage.formTemplateId] : undefined;
    const form = linkedForm ? fmsStageFormDefinition(stage, linkedForm) : undefined;
    const answers = form ? normalizeFormAnswers(form, supplied) : supplied;
    const outcome = input.outcomes?.[stage.key]?.[visit - 1] ?? input.outcomes?.[stage.key]?.[0] ?? null;
    const condition = stage.sla.conditional;
    const expected = condition ? "decisionOptionKey" in condition ? condition.decisionOptionKey : condition.outcome : null;
    const priorDecision = condition ? token.path.map(index => events[index]!).reverse().find(event => event.stageKey === condition.decisionStageKey) : null;
    const skipped = !!condition && priorDecision?.outcome !== expected;
    let selected: string | null = null; let selectedIds: string[] = []; let method = "automatic"; let note = ""; let status: FmsSimulationEvent["status"] = skipped ? "skipped" : "simulated";
    const previousHuman = token.path.map(index => events[index]!).reverse().find(event => event.status === "simulated" && ["form", "task", "approval"].includes(byKey.get(event.stageKey)?.type ?? ""));
    const previousEmployee = previousHuman?.selectedUserIds.length === 1 ? previousHuman.selectedUserIds[0] ?? null : null;
    const config = stage.sla.assignment;
    const automatic = ["branch", "parallel_start", "parallel_join", "notification", "end"].includes(stage.type);
    if (!automatic && !skipped) {
      method = config?.mode ?? "legacy";
      if (stage.key === flow.stages[0]?.key && token.path.length === 0 && (flow.startMode ?? "form") === "form") selected = input.starterId ?? null;
      else if (stage.key === flow.stages[0]?.key && token.path.length === 0 && input.triggerAssigneeId) { selected = input.triggerAssigneeId; method = "trigger_source"; }
      else if (config?.mode === "fixed_employee" || !config) {
        selectedIds = [...new Set(stage.assigneeRules.flatMap(rule => rule.type === "specific_user" && rule.userProfileId ? [rule.userProfileId] : []))];
        if (selectedIds.length === 1) selected = selectedIds[0] ?? null;
        else if (selectedIds.length > 1 && !stage.allowMultipleDoers) { selectedIds = []; note = "Choose one fixed employee or enable multiple doers."; }
      }
      else if (config.mode === "previous_form" && config.followFormAssignee) {
        const previousStage = previousHuman ? byKey.get(previousHuman.stageKey) : undefined;
        const previousForm = previousHuman?.formTemplateId ? input.forms?.[previousHuman.formTemplateId] : undefined;
        // Only the questions the previous step answered (its section) can hand the work over.
        const answeredForm = previousForm && previousStage ? fmsStageFormDefinition(previousStage, previousForm) ?? previousForm : previousForm;
        const questions = answeredForm?.fields.filter(field => field.type === "user_dropdown") ?? [];
        const { named: choices, only } = fmsFormAssigneeQuestions(questions, previousStage?.sla.assignmentFieldKey);
        const onlyAnswer = only ? previousHuman?.answers[only.key] : undefined;
        const previousScope = previousHuman ? eventScopes.get(events.indexOf(previousHuman)) : undefined;
        const previousLineage = scopeLineage(previousScope);
        const mergedBranches = token.path.some(index => events[index]?.status === "simulated"
          && ["form", "task", "approval"].includes(byKey.get(events[index]!.stageKey)?.type ?? "")
          && scopeLineage(eventScopes.get(index)).some(other => previousLineage.some(own => own.cohort === other.cohort && own.branch !== other.branch)));
        if (mergedBranches) note = "Simple assignment after a parallel join needs an explicit advanced assignment rule.";
        else if (previousHuman?.formTemplateId && !previousForm) note = "Load the preceding Form to simulate Assigned To.";
        else if (choices.length === 0) selected = typeof onlyAnswer === "string" && onlyAnswer ? onlyAnswer : previousEmployee;
        else if (choices.length === 1 && typeof previousHuman?.answers[choices[0]!.key] === "string" && previousHuman.answers[choices[0]!.key]) selected = String(previousHuman.answers[choices[0]!.key]);
        else note = "Choose one Assigned To employee in the preceding form, or configure an advanced assignment rule.";
      }
      else if (config.mode === "previous_form") {
        for (const index of [...token.path].reverse()) {
          const prior = events[index]!;
          if (prior.status !== "simulated") continue;
          const source = config.sources.find(source => source.sourceStageKey === prior.stageKey && source.formTemplateId === prior.formTemplateId && (!source.routeRuleId || source.routeRuleId === prior.routeRuleId));
          if (source && typeof prior.answers[source.fieldKey] === "string" && prior.answers[source.fieldKey]) { selected = String(prior.answers[source.fieldKey]); break; }
        }
      } else if (config.mode === "previous_stage_employee") selected = previousEmployee;
      if (fmsAssignmentAllowsHandoff(config)) selected =input.handoffs?.[stage.key]?.[visit - 1] ?? selected;
      if (!selected && !selectedIds.length && config?.fallbackRule && !config.followFormAssignee) {
        const fallback = config.fallbackRule;
        selected = fallback.type === "specific_user" ? fallback.userProfileId ?? null : fallback.type === "reporter" ? input.starterId ?? null : fallback.type === "previous_step_doer" ? previousEmployee : null;
        method = "configured_fallback";
      }
      if (selected) selectedIds = [selected];
      if (!selectedIds.length) { status = "waiting"; note ||= config?.mode === "hierarchy" ? "Hierarchy resolves on the server for the real employee and scope." : "Provide an employee answer or an explicit handoff. A previous step with multiple doers needs an explicit completing employee."; }
      if (form) { const validation = validateCompleteForm(form, supplied); if (!validation.valid) { status = "waiting"; note = validation.issues[0]?.message ?? "Complete the sample Form."; } }
      if (stage.sla.followUp && visit > stage.sla.followUp.maxVisits) { status = "held"; note = "Configured follow-up limit reached."; }
    }
    if (stage.type === "parallel_join" && token.cohort) {
      const key = `${token.cohort}:${stage.key}`;
      if (released.has(key)) continue;
      const scope = scopes.get(token.cohort);
      const cohort = arrivals.get(key) ?? new Map<string, number[]>();
      cohort.set(token.branch ?? token.key, token.path); arrivals.set(key, cohort);
      const required = stage.joinRule === "specific" ? stage.joinRequiredStageKeys : scope?.targets ?? [];
      const ready = stage.joinRule === "any" || required.every(key => cohort.has(key));
      if (!ready) { status = "waiting"; note = "Waiting for the other parallel branches."; }
      else {
        released.add(key);
        token.path = [...new Set([...cohort.values()].flat())].sort((a, b) => a - b);
        token.cohort = scope?.parentCohort ?? null; token.branch = scope?.parentBranch ?? null;
      }
    }
    if (stage.type === "end" && !skipped) {
      // Global terminal policy: the End Node finishes the workflow; queued sibling work never starts.
      const outcome = stage.sla.terminal?.outcome ?? "other";
      visits.set(stage.key, visit);
      events.push({ stageKey: stage.key, stageName: stage.name, visit, status: "ended", assignmentMethod: "automatic", selectedUserId: null, selectedUserIds: [], routeRuleId: null, formTemplateId: null, outcome: null, answers: {}, note: "Workflow ended automatically. No task or form is created.", terminalOutcome: outcome });
      terminal = { stageKey: stage.key, stageName: stage.name, outcome, reasonCode: stage.sla.terminal?.reasonCode ?? null, stoppedStageKeys: [...new Set(queue.map(item => item.key))] };
      queue.length = 0;
      break;
    }
    visits.set(stage.key, visit);
    const index = events.push({ stageKey: stage.key, stageName: stage.name, visit, status, assignmentMethod: method, selectedUserId: selected, selectedUserIds: selectedIds, routeRuleId: skipped ? null : resolveFmsBranch(stage.branchRules, { formAnswers: answers, outcome, ...(context ? { context } : {}) })?.id ?? null, formTemplateId: stage.formTemplateId ?? null, outcome, answers: skipped ? {} : answers, note }) - 1;
    eventScopes.set(index, { cohort: token.cohort, branch: token.branch });
    if (status === "waiting" || status === "held" || stage.type === "end") continue;
    const path = [...token.path, index];
    if (stage.type === "parallel_start" && !skipped) {
      const cohort = `${stage.key}:${++serial}`;
      scopes.set(cohort, { targets: stage.parallelTargetStageKeys, parentCohort: token.cohort, parentBranch: token.branch });
      for (const key of stage.parallelTargetStageKeys) queue.push({ key, path, cohort, branch: key });
    } else {
      const next = skipped ? stage.defaultNextStageKey : route(stage, answers, outcome);
      if (next) queue.push({ ...token, key: next, path });
    }
  }
  return { events, terminal, limitReached: queue.length > 0, warnings: ["Simulation creates no work. The server revalidates forms, routes, employee permissions and availability at submission."] };
}
