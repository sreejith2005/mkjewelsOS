// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fmsTestFingerprint, normalizeFmsDefinition, type FmsFlowDefinition, type FmsTestEvent, type FmsTestRun } from "@jewelos/core";
import { FmsTestError } from "@jewelos/data/fms/testRuns";
import type { FmsData } from "../api";
import { FmsGraphCanvas } from "../FmsGraphCanvas";
import FmsTestPanel from "./FmsTestPanel";
import { useFmsTestRun } from "./useFmsTestRun";

const api = vi.hoisted(() => ({ create: vi.fn(), advance: vi.fn(), load: vi.fn(), runs: vi.fn(), scenarios: vi.fn(), save: vi.fn(), remove: vi.fn(), forms: vi.fn() }));
vi.mock("@jewelos/data/fms/testRuns", async (original) => ({ ...await original<typeof import("@jewelos/data/fms/testRuns")>(), createFmsTestRun: api.create, advanceFmsTestRun: api.advance, loadFmsTestRun: api.load, loadFmsTestRuns: api.runs, loadFmsTestScenarios: api.scenarios, saveFmsTestScenario: api.save, deleteFmsTestScenario: api.remove, loadFmsTestForms: api.forms }));
vi.mock("@jewelos/api-client/client", async (original) => ({ ...await original<typeof import("@jewelos/api-client/client")>(), getSupabase: () => { throw new Error("no live client in this test"); } }));

const definition = normalizeFmsDefinition({ name: "Enquiry", scope: "tenant", manualTrigger: true, assignmentVersion: 2, stages: [
  { key: "start", name: "Enquiry form", type: "form", order: 0, formTemplateId: "f1", defaultNextStageKey: "call" }, { key: "call", name: "Call", type: "task", order: 1, defaultNextStageKey: "done", branchRules: [{ id: "r1", source: "outcome", operator: "equals", value: "no", nextStageKey: "lost", order: 0 }], sla: { dueDate: "", decisionMode: "yes_no" } },
  { key: "done", name: "Hand over", type: "task", order: 2 }, { key: "lost", name: "Lost", type: "end", order: 3, sla: { dueDate: "", terminal: { outcome: "lost" } } },
] } as never);
const data = { users: [{ id: "u1", employee_name: "Bina", is_login_enabled: true, working_status: "active" }, { id: "u2", employee_name: "Chetan", is_login_enabled: true, working_status: "active" }], branches: [], departments: [], forms: [], formFields: {}, flows: [] } as unknown as FmsData;
let seq = 0;
const event = (type: FmsTestEvent["type"], stageKey?: string, detail: Record<string, unknown> = {}, visitId?: string): FmsTestEvent => ({ seq: ++seq, type, stageKey, visitId, at: "2027-01-02T10:00:00Z", recordedAt: "2027-01-02T10:00:00Z", detail });
const run = (change: Partial<FmsTestRun>): FmsTestRun => ({ id: "run1", flowName: "Enquiry", lifecycle: "draft", status: "ready", clock: "2027-01-02T10:00:00Z", clockMoved: false, lastSeq: seq, startedAt: "2027-01-02T10:00:00Z", fingerprint: fmsTestFingerprint(definition), definition, visits: [], inputs: [], mine: true, ...change });
const visit = (id: string, stageKey: string, number = 1) => ({ id, stageKey, visit: number, status: "in_progress" as const, people: [{ id: "u1", name: "Bina" }], path: [id], formSaved: false });
const created = () => ({ run: run({}), events: [event("run_started")] });
const atCall = () => { const events = [event("stage_started", "start", { visit: 1 }, "v0"), event("stage_completed", "start", {}, "v0"), event("route_selected", "start", { targetKey: "call" }, "v0"), event("stage_started", "call", { visit: 1 }, "v1"), event("input_required", "call", {}, "v1")]; return { run: run({ status: "waiting", reached: ["start", "call"], visits: [{ ...visit("v0", "start"), status: "completed", answers: { client: "Priya", tags: ["x", "y"], amount: 12, agreed: true } }, visit("v1", "call")] }), events, result: {} }; };
const ended = () => { const events = [event("condition_evaluated", "call", { ruleId: "r1", source: "outcome", operator: "equals", expected: "no", actual: "no", matched: true, targetKey: "lost" }, "v1"), event("stage_completed", "call", {}, "v1"), event("route_selected", "call", { targetKey: "lost", ruleId: "r1" }, "v1"), event("stage_started", "lost", {}, "v2"), event("end_reached", "lost", { outcome: "lost" }, "v2"), event("run_completed")]; return { run: run({ status: "completed", finish: "end_node", outcome: { outcome: "lost", stageKey: "lost", stageName: "Lost", stopped: 0 }, reached: ["start", "call", "lost"], visits: [{ ...visit("v0", "start"), status: "completed" }, { ...visit("v1", "call"), status: "completed", outcome: "no" }], inputs: [{ kind: "start", stageKey: "start", answers: { client: "Priya" } }, { kind: "submit", stageKey: "call", visit: 1, outcome: "no" }] }), events, result: {} }; };

const noop = () => undefined;
function Studio({ value = definition, flowId = "flow1" }: { value?: FmsFlowDefinition; flowId?: string | null }) {
  const test = useFmsTestRun(value, flowId); const [key, setKey] = useState<string | null>(null);
  return <><FmsGraphCanvas definition={test.run?.definition ?? value} execution={test.execution} formFields={{}} inspectedKey={key} invalidKeys={new Set()} onAddAfter={noop} onCommand={commands} onConnect={noop} onDelete={noop} onDisconnect={noop} onDuplicate={noop} onMove={noop} onOpen={setKey} onReconnect={noop} onSelectionChange={noop} selectedKeys={[]} />
    <FmsTestPanel data={data} definition={value} flowId={flowId} following onClose={noop} onEdit={noop} onFollow={noop} onSelect={setKey} phone={false} selectedKey={key} test={test} /></>;
}

const commands = vi.fn();
const state = (name: string) => document.querySelector(`[data-node-key="${name}"]`)?.getAttribute("data-test-state");

beforeEach(() => { seq = 0; vi.resetAllMocks(); api.runs.mockResolvedValue([]); api.scenarios.mockResolvedValue([]); api.forms.mockResolvedValue({ options: { users: [{ id: "u1", label: "Bina" }], branches: [], departments: [], masters: [] }, forms: { f1: { name: "Enquiry", fields: [
  { key: "client", label: "Client", type: "text", sortOrder: 0, required: true }, { key: "agreed", label: "Agreed", type: "checkbox", sortOrder: 1, required: true }, { key: "tags", label: "Choices", type: "multiselect", sortOrder: 2, required: true, options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }] }, { key: "amount", label: "Amount", type: "number", sortOrder: 3, required: true }, { key: "photo", label: "Photo", type: "file", sortOrder: 4, required: true },
] } } }); });
afterEach(cleanup);

async function begin(user: ReturnType<typeof userEvent.setup>) {
  api.create.mockResolvedValue(created());
  await user.click(await screen.findByRole("button", { name: "Start test" }));
  await screen.findByText("Test form — no live submission");
}
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Client/), "Priya"); await user.click(screen.getByRole("checkbox", { name: /Agreed/ }));
  await user.click(screen.getByText("X")); await user.click(screen.getByText("Y")); await user.type(screen.getByLabelText(/Amount/), "12"); await user.click(screen.getByLabelText("Attach a stand-in file"));
  await user.click(screen.getByRole("button", { name: "Submit test form" }));
}

describe("Workflow Test Studio", () => {
  it("fills the real form with typed answers and a stand-in file, and lights up only what the engine crossed", async () => {
    const user = userEvent.setup(); render(<Studio />); await begin(user);
    api.advance.mockResolvedValueOnce(atCall()); await fill(user);
    await waitFor(() => expect(state("call")).toBe("awaiting_input"));
    expect(api.advance.mock.calls[0]![1]).toMatchObject({ kind: "start", answers: { client: "Priya", agreed: true, tags: ["x", "y"], amount: 12, photo: "test-file" } });
    expect(state("start")).toBe("completed"); expect(state("done")).toBe("idle"); expect(state("lost")).toBe("idle");
    expect(document.querySelectorAll('[data-test-route="taken"]')).toHaveLength(1);
    api.advance.mockResolvedValueOnce(ended());
    await user.click(screen.getByRole("button", { name: "No" })); await user.click(screen.getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(state("lost")).toBe("ended"));
    expect(api.advance.mock.calls[1]![1]).toMatchObject({ kind: "submit", visitId: "v1", actorId: "u1", outcome: "no" });
    expect(document.querySelectorAll('[data-test-route="taken"]')).toHaveLength(2); expect(state("done")).toBe("idle");
    expect(screen.getAllByText("Ended at Lost").length).toBeGreaterThan(0);
    expect(screen.getByText(/3 of 4 steps/)).toBeTruthy();
  });

  it("shows a broken draft's reason without losing the builder", async () => {
    const user = userEvent.setup(); render(<Studio flowId={null} />);
    api.create.mockRejectedValue(new FmsTestError('"Call" continues to a step that no longer exists', "23514"));
    await user.click(await screen.findByRole("button", { name: "Start test" }));
    expect(await screen.findByText('"Call" continues to a step that no longer exists')).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start test" })).toBeTruthy();
    expect(api.create.mock.calls[0]![0]).toBeNull();
  });

  it("keeps a refused step open and says why", async () => {
    const user = userEvent.setup(); render(<Studio />); await begin(user);
    api.advance.mockResolvedValueOnce(atCall()); await fill(user); await screen.findByRole("button", { name: "Mark as done" });
    const open = atCall(); api.advance.mockResolvedValueOnce({ run: { ...open.run, lastSeq: ++seq }, events: [{ ...event("stage_failed", "call", { message: "A decision outcome is required" }, "v1") }], result: { error: "A decision outcome is required" } });
    await user.click(screen.getByRole("button", { name: "Mark as done" }));
    expect((await screen.findAllByText("A decision outcome is required")).length).toBeGreaterThan(0);
    await waitFor(() => expect(state("call")).toBe("failed"));
    expect(screen.getByRole("button", { name: "Mark as done" })).toBeTruthy();
  });

  it("asks for a lost reply again under the same key, and reloads a stale window", async () => {
    const user = userEvent.setup(); render(<Studio />); await begin(user);
    api.advance.mockRejectedValueOnce(new FmsTestError("TypeError: Failed to fetch", "")); await fill(user);
    await screen.findByText(/No answer from the server/); expect(state("call")).toBe("idle");
    api.advance.mockResolvedValueOnce(atCall()); await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(state("call")).toBe("awaiting_input"));
    expect(api.advance.mock.calls[1]).toEqual(api.advance.mock.calls[0]);
    api.advance.mockRejectedValueOnce(new FmsTestError("This test moved on in another window.", "PT409")); api.load.mockResolvedValueOnce({ run: ended().run, events: [] });
    await user.click(screen.getByRole("button", { name: "+1 hour" }));
    await screen.findByText(/moved on in another window/); expect(api.load).toHaveBeenCalled();
  });

  it("asks who does a step nobody is assigned to", async () => {
    const user = userEvent.setup(); render(<Studio />); await begin(user);
    api.advance.mockResolvedValueOnce({ run: run({}), events: [], result: { choices: [{ stageKey: "call", stageName: "Call", allowHandoff: true, issue: "No eligible employee for step Call" }] } }); await fill(user);
    const section = await screen.findByRole("region", { name: "Next employee" });
    expect(within(section).getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true);
    await user.selectOptions(within(section).getByLabelText("Call"), "u2");
    api.advance.mockResolvedValueOnce(atCall()); await user.click(within(section).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(api.advance.mock.calls[1]![1]).toMatchObject({ kind: "start", handoffs: { call: "u2" } }));
  });

  it("runs again with the same input as a new test, and asks a changed step again", async () => {
    const user = userEvent.setup(); api.runs.mockResolvedValue([ended().run]); api.load.mockResolvedValueOnce(ended()); render(<Studio />);
    await user.click(await screen.findByRole("tab", { name: "Tests" })); await user.click(await screen.findByRole("button", { name: /Ended at Lost/ }));
    await screen.findByText(/Recorded test/);
    api.create.mockResolvedValueOnce({ run: run({ id: "run2" }), events: [event("run_started")] }); api.advance.mockResolvedValueOnce({ ...atCall(), run: { ...atCall().run, id: "run2" } }).mockResolvedValueOnce({ ...ended(), run: { ...ended().run, id: "run2" } });
    await user.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(api.advance).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[0]![2]).toMatchObject({ replayOf: "run1" });
    expect(api.advance.mock.calls.map((call) => [call[0], call[1].kind, call[1].reused])).toEqual([["run2", "start", true], ["run2", "submit", true]]);
    cleanup(); api.advance.mockClear(); api.load.mockResolvedValueOnce(ended()); api.create.mockResolvedValueOnce({ run: run({ id: "run3" }), events: [event("run_started")] }); api.advance.mockResolvedValueOnce({ ...atCall(), run: { ...atCall().run, id: "run3" } });
    render(<Studio value={{ ...definition, stages: definition.stages.map((stage) => stage.key === "call" ? { ...stage, requiresRemark: true } : stage) }} />);
    await user.click(await screen.findByRole("tab", { name: "Tests" })); await user.click(await screen.findByRole("button", { name: /Ended at Lost/ }));
    expect(await screen.findByText(/earlier version of the workflow/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Run again" }));
    expect(await screen.findByText(/asked again: Call/)).toBeTruthy(); await screen.findByText("Waiting for input at Call");
    expect(api.advance).toHaveBeenCalledTimes(1);
  });

  it("lets nothing advance after Stop, even a reply already on its way", async () => {
    const user = userEvent.setup(); render(<Studio />); await begin(user);
    let answer: (value: unknown) => void = noop; api.advance.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; })); await fill(user);
    await waitFor(() => expect(state("start")).toBe("running"));
    const now = atCall(); api.load.mockResolvedValueOnce(now); api.advance.mockResolvedValueOnce({ run: { ...now.run, status: "cancelled" }, events: [event("run_cancelled")], result: {} });
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect((await screen.findAllByText("Stopped")).length).toBeGreaterThan(0);
    await act(async () => { answer(ended()); });
    await waitFor(() => expect(state("call")).toBe("cancelled")); expect(state("lost")).toBe("idle");
    expect(api.advance.mock.calls[1]![1]).toEqual({ kind: "cancel" });
  });

  it("cannot edit the workflow while a test is shown", async () => {
    const user = userEvent.setup(); render(<Studio />); await screen.findByRole("button", { name: "Start test" });
    const card = document.querySelector<HTMLElement>('[data-node-key="call"]')!;
    expect(within(card).queryByRole("button")).toBeNull();
    screen.getByLabelText("Workflow canvas").focus(); await user.keyboard("{Delete}{Control>}z{/Control}"); expect(commands).not.toHaveBeenCalled();
    expect(card.getAttribute("aria-label")).toContain("Not reached");
  });

  it("starts in each of the workflow's own ways", async () => {
    const user = userEvent.setup(); const started = async () => { await waitFor(() => expect(api.advance).toHaveBeenCalled()); const action = api.advance.mock.calls[0]![1]; cleanup(); api.advance.mockClear(); return action; };
    const first = { ...definition.stages[1]!, order: 0 }; const open = async (value: FmsFlowDefinition) => { api.create.mockResolvedValueOnce({ run: run({ definition: value, fingerprint: fmsTestFingerprint(value) }), events: [event("run_started")] }); api.advance.mockResolvedValueOnce(atCall()); render(<Studio value={value} />); await user.click(await screen.findByRole("button", { name: "Start test" })); };
    await open({ ...definition, startMode: "manual", stages: [first] });
    await user.click(await screen.findByRole("button", { name: "Start test" })); expect(await started()).toMatchObject({ kind: "start", title: "Enquiry" });
    await open({ ...definition, startMode: "data_upload", uploadSchema: { version: 1, fields: [{ id: "order_no", label: "Order No", aliases: [], type: "identifier", required: true, unique: true }] } as never, stages: [first] });
    await user.type(await screen.findByLabelText("Order No (key) *"), "A-1"); await user.click(screen.getByRole("button", { name: "Start test" })); expect(await started()).toMatchObject({ row: { order_no: "A-1" } });
    await open({ ...definition, startMode: "automatic", startTrigger: { source: { type: "crm_walkin" }, conditions: { id: "g", kind: "group", combinator: "and", enabled: true, children: [] }, mapping: [], assignment: { mode: "stage_rules", onUnresolved: "stage_rules" }, reentry: "one_per_event", onCaseClosed: "record_only" }, stages: [first] });
    await screen.findByText(/Sample entry/); await user.type(screen.getAllByRole("textbox")[0]!, "Priya"); await user.click(screen.getByRole("button", { name: "Start test" })); expect(Object.values((await started()).event).flat()).toContain("Priya");
  });
});
