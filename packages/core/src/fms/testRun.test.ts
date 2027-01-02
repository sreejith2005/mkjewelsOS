import { describe, expect, it } from "vitest";
import { normalizeFmsDefinition } from "./engine";
import { checkFmsTestExpectations, describeFmsTestCondition, describeFmsTestEvent, describeFmsTestResult, fmsTestFingerprint, fmsDefinitionRoutes, fmsTestCoverage, fmsTestNodes, fmsTestPreparedInput, fmsTestRouteMatches, fmsTestRoutes, fmsTestScriptFromRun, FMS_TEST_EVENT_TYPES, mergeFmsTestEvents, reusableFmsTestScript, type FmsTestEvent, type FmsTestRun } from "./testRun";

const definition = normalizeFmsDefinition({ name: "Enquiry", scope: "tenant", manualTrigger: true, assignmentVersion: 2, stages: [
  { key: "start", name: "Start", type: "form", order: 0, defaultNextStageKey: "call", formTemplateId: "6f1b3c1e-1111-4111-8111-111111111111" },
  { key: "call", name: "Call", type: "task", order: 1, defaultNextStageKey: "again", branchRules: [{ id: "r1", source: "outcome", operator: "equals", value: "yes", nextStageKey: "won", order: 0 }], sla: { dueDate: "", decisionMode: "yes_no", assignment: { mode: "previous_form", allowHandoff: true, sources: [{ sourceStageKey: "start", formTemplateId: "6f1b3c1e-1111-4111-8111-111111111111", fieldKey: "who" }] } } },
  { key: "again", name: "Again", type: "task", order: 2, defaultNextStageKey: "call" }, { key: "won", name: "Won", type: "end", order: 3, sla: { dueDate: "", terminal: { outcome: "won" } } },
] } as never);
let seq = 0;
const event = (type: FmsTestEvent["type"], stageKey?: string, detail: Record<string, unknown> = {}): FmsTestEvent => ({ seq: ++seq, type, stageKey, at: "2027-01-02T10:00:00Z", recordedAt: "2027-01-02T10:00:00Z", detail });
const run = (change: Partial<FmsTestRun> = {}): FmsTestRun => ({ id: "run", flowName: "Enquiry", lifecycle: "draft", status: "completed", clock: "2027-01-02T10:00:00Z", clockMoved: false, lastSeq: 1, startedAt: "2027-01-02T10:00:00Z", definition, visits: [], inputs: [], ...change });

describe("test execution state", () => {
  it("derives every step state from events and nothing else", () => {
    const events = [event("stage_started", "start", { visit: 1 }), event("stage_completed", "start"), event("route_selected", "start", { targetKey: "call" })];
    expect(fmsTestNodes(events).get("call")?.state).toBe("queued");
    events.push(event("stage_started", "call", { visit: 1, people: [{ id: "u", name: "Priya" }] }));
    expect(fmsTestNodes(events).get("call")).toMatchObject({ state: "running", people: "Priya" });
    events.push(event("input_required", "call"));
    expect(fmsTestNodes(events).get("call")?.state).toBe("awaiting_input");
    expect(fmsTestNodes(events).has("won")).toBe(false);
    events.push(event("stage_failed", "call", { message: "A decision outcome is required" }));
    expect(fmsTestNodes(events).get("call")).toMatchObject({ state: "failed", reason: "A decision outcome is required" });
    events.push(event("stage_completed", "call", { late: true }), event("end_reached", "won", { outcome: "won" }), event("stage_completed", "won"));
    expect(fmsTestNodes(events).get("call")).toMatchObject({ state: "completed", late: true });
    expect(fmsTestNodes(events).get("won")?.state).toBe("ended");
  });
  it("holds, resumes and stops only open steps", () => {
    const events = [event("stage_started", "start", { visit: 1 }), event("stage_completed", "start"), event("stage_started", "call", { visit: 2 }), event("stage_waiting", "call"), event("run_paused")];
    expect(fmsTestNodes(events).get("call")).toMatchObject({ state: "on_hold", visits: 2 });
    expect(fmsTestNodes([...events, event("run_resumed")]).get("call")?.state).toBe("awaiting_approval");
    const stopped = fmsTestNodes([...events, event("run_cancelled")]);
    expect([stopped.get("start")?.state, stopped.get("call")?.state]).toEqual(["completed", "cancelled"]);
  });
  it("explains a waiting join", () => {
    expect(fmsTestNodes([event("join_waiting", "join", { rule: "all", arrived: ["a"], expected: ["a", "b"] })]).get("join")).toMatchObject({ state: "waiting_branches", reason: "1 of 2 arrived" });
  });
  it("ignores repeated and late events", () => {
    const [a, b, c] = [event("run_started"), event("stage_started", "start"), event("stage_completed", "start")];
    const merged = mergeFmsTestEvents([a!, c!], [b!, c!, b!]);
    expect(merged.map((item) => item.seq)).toEqual([a!.seq, b!.seq, c!.seq]);
    expect(mergeFmsTestEvents(merged, [a!])).toBe(merged);
  });
  it("marks exactly the connections that were crossed", () => {
    const routes = fmsTestRoutes([event("route_selected", "call", { targetKey: "again" }), event("route_selected", "again", { targetKey: "call" }), event("route_selected", "call", { targetKey: "again" }), event("route_selected", "call", { targetKey: "won", ruleId: "r1" })]);
    expect(routes.find((route) => route.to === "again")?.count).toBe(2);
    expect(routes.filter((route) => route.last).map((route) => route.to)).toEqual(["won"]);
    expect(fmsTestRouteMatches({ from: "call", to: "won" }, routes.at(-1)!)).toBe(false);
  });
});

describe("running a test again", () => {
  const script = fmsTestScriptFromRun(run({ starter: { id: "u1", name: "A" }, inputs: [{ kind: "start", stageKey: "start", answers: { who: "u2" } }, { kind: "clock", minutes: 60 }, { kind: "submit", stageKey: "call", visit: 1, outcome: "no" }, { kind: "hold" }, { kind: "submit", stageKey: "again", visit: 1 }, { kind: "evidence", stageKey: "call", visit: 2 }, { kind: "submit", stageKey: "call", visit: 2, outcome: "yes" }] }));
  it("keeps input per visit and never lends an earlier visit's answer", () => {
    expect(script.start?.answers).toEqual({ who: "u2" });
    expect(fmsTestPreparedInput(script, { stageKey: "call", visit: 1 })).toMatchObject({ outcome: "no", clockMinutes: 60 });
    expect(fmsTestPreparedInput(script, { stageKey: "call", visit: 2 })).toMatchObject({ outcome: "yes", evidence: true });
    expect(fmsTestPreparedInput(script, { stageKey: "call", visit: 3 })).toBeNull();
    expect(fmsTestPreparedInput(script, { stageKey: "call", visit: 1 }, [{ kind: "submit", stageKey: "call", visit: 1 }])).toBeNull();
  });
  it("gives each doer of one visit their own turn", () => {
    const shared = fmsTestScriptFromRun(run({ inputs: [{ kind: "submit", stageKey: "call", visit: 1, actorId: "a" }, { kind: "submit", stageKey: "call", visit: 1, actorId: "b" }] }));
    expect(fmsTestPreparedInput(shared, { stageKey: "call", visit: 1 })?.actorId).toBe("a");
    expect(fmsTestPreparedInput(shared, { stageKey: "call", visit: 1 }, [{ kind: "submit", stageKey: "call", visit: 1 }])?.actorId).toBe("b");
  });
  it("asks again for a changed step and for the steps it chose the employee of", () => {
    expect(reusableFmsTestScript(script, definition).dropped).toEqual([]);
    const moved = { ...definition, stages: definition.stages.map((stage) => ({ ...stage, position: { x: 9, y: 9 } })) };
    expect(reusableFmsTestScript(script, moved).dropped).toEqual([]);
    expect(fmsTestFingerprint(moved)).toBe(fmsTestFingerprint(definition));
    const newForm = { ...definition, stages: definition.stages.map((stage) => stage.key === "start" ? { ...stage, formTemplateId: "6f1b3c1e-2222-4222-8222-222222222222" } : stage) };
    const reused = reusableFmsTestScript(script, newForm);
    expect(reused.dropped).toEqual(["start", "call"]);
    expect(reused.script.start).toBeUndefined();
    expect(Object.keys(reused.script.steps)).toEqual(["again"]);
    expect(fmsTestFingerprint(newForm)).not.toBe(fmsTestFingerprint(definition));
  });
});

describe("expected results and coverage", () => {
  const visits = [{ id: "v1", stageKey: "call", visit: 1, status: "completed" as const, people: [{ id: "u2", name: "Priya" }], path: [], formSaved: true, dueAt: "2027-01-02T20:00:00Z", answers: { budget: 500, tags: ["a", "b"] } }];
  const events = [event("route_selected", "call", { targetKey: "won", ruleId: "r1" }), event("effect_simulated", "call", { effect: "create_task" })];
  const verdicts = (change: Partial<FmsTestRun>, list: Parameters<typeof checkFmsTestExpectations>[2]) => checkFmsTestExpectations(run({ visits, outcome: { outcome: "won", stageKey: "won", stageName: "Won", stopped: 0 }, ...change }), events, list).map((check) => check.verdict);
  it("compares a finished run", () => {
    expect(verdicts({}, [{ kind: "reached", stageKey: "call" }, { kind: "reached", stageKey: "again" }, { kind: "not_reached", stageKey: "again" }, { kind: "route", stageKey: "call", targetKey: "won" }, { kind: "route", stageKey: "call", targetKey: "again" }, { kind: "assignee", stageKey: "call", userId: "u2" }, { kind: "answer", stageKey: "call", fieldKey: "budget", value: "500" }, { kind: "answer", stageKey: "call", fieldKey: "tags", value: "c" }, { kind: "due", stageKey: "call", date: "2027-01-03" }, { kind: "outcome", outcome: "lost" }, { kind: "no_effect", effect: "create_task" }, { kind: "no_effect", effect: "update_customer" }]))
      .toEqual(["passed", "failed", "passed", "passed", "failed", "passed", "passed", "failed", "passed", "failed", "failed", "passed"]);
  });
  it("never passes what has not been decided yet", () => {
    const open: Parameters<typeof checkFmsTestExpectations>[2] = [{ kind: "not_reached", stageKey: "again" }, { kind: "no_effect", effect: "update_customer" }, { kind: "reached", stageKey: "again" }];
    expect(verdicts({ status: "waiting" }, open)).toEqual(["waiting", "waiting", "waiting"]);
    expect(verdicts({ status: "cancelled" }, open)).toEqual(["blocked", "blocked", "blocked"]);
  });
  it("counts only tests of this exact definition", () => {
    const fingerprint = fmsTestFingerprint(definition);
    expect(fmsDefinitionRoutes(definition)).toHaveLength(4);
    const one = fmsTestCoverage(definition, [{ fingerprint, reached: ["start", "call", "won"], routes: [{ from: "start", to: "call" }, { from: "call", to: "won", ruleId: "r1" }] }, { fingerprint: "older", reached: ["again"], routes: [] }]);
    expect(one).toMatchObject({ runs: 1, stages: { untested: ["again"] } });
    expect(one.routes.untested.map((route) => route.to)).toEqual(["again", "call"]);
  });
});

describe("words", () => {
  it("has a line for every event and never an empty one", () => { for (const type of FMS_TEST_EVENT_TYPES) expect(describeFmsTestEvent(event(type, "call", { outcome: "won", action: "approved" }), (key) => key), type).toBeTruthy(); });
  it("explains a route with its answer", () => {
    expect(describeFmsTestCondition(event("condition_evaluated", "call", { source: "form_answer", sourceKey: "interested", operator: "equals", expected: "Yes", actual: "No", matched: false }))).toBe("interested is Yes: not matched (the answer was No)");
    expect(describeFmsTestCondition(event("condition_evaluated", "call", { source: "outcome", operator: "equals", expected: "yes", actual: "yes", matched: true, note: "Matches, but an earlier route matched first" }))).toContain("earlier route");
  });
  it("separates a draft boundary from a completed workflow", () => {
    expect(describeFmsTestResult(run({ finish: "draft_boundary" }))).toBe("Reached current draft boundary");
    expect(describeFmsTestResult(run({ finish: "implicit" }))).toBe("The workflow completed");
  });
});
