import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ contexts: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: state.rpc, from: state.from }) }));
vi.mock("../fms/work", () => ({ loadFmsTaskContexts: state.contexts }));
import { fetchHomeSummary } from "./api";
it("resolves runtime and starter form details in parallel by their exact work IDs", async () => {
  state.from.mockClear();
  state.rpc.mockImplementation(async (name: string) => ({ data: name === "get_home_summary"
    ? { fms_stages: [{ stage_id: "visit", instance_id: "run" }, { stage_id: "unlinked", instance_id: "run" }] }
    : [{ id: "starter-assignment", form_template_id: "starter-form" }], error: null }));
  state.contexts.mockResolvedValue(new Map());
  let finishRuntime: (value: unknown) => void = () => undefined;
  const runtime = new Promise(resolve => { finishRuntime = resolve; });
  state.from.mockImplementation((table: string) => ({ select: () => ({ in: () => table === "fms_instance_stages" ? runtime
    : Promise.resolve({ data: [{ id: "starter-form", name: "Starter form" }], error: null }) }) }));

  const pending = fetchHomeSummary();
  await Promise.resolve();
  await Promise.resolve();
  expect(state.from.mock.calls.map(([table]) => table)).toEqual(["fms_instance_stages", "form_templates"]);

  finishRuntime({ data: [
    { id: "visit", definition: { form_template_id: "runtime-form", form: { name: "Pinned form v2" } } },
    { id: "unlinked", definition: null },
  ], error: null });
  const home = await pending;
  expect(home.fms_stages).toMatchObject([
    { stage_id: "visit", instance_id: "run", form_template_id: "runtime-form", form_name: "Pinned form v2" },
    { stage_id: "unlinked", form_template_id: null, form_name: null },
  ]);
  expect(home.fms_starters).toMatchObject([{ id: "starter-assignment", form_template_id: "starter-form", form_name: "Starter form" }]);
});

it("batch-hydrates the same authorized record name on the existing Home entry", async () => {
 // Starter rows come from a separate RPC, not get_home_summary.
 state.rpc.mockImplementation(async (name: string) => ({ data: name === "get_home_summary" ? { fms_stages: [{ stage_id: "visit", instance_id: "instance" }] } : [], error: null }));
 state.from.mockImplementation((table: string) => ({ select: () => ({ in: async () => ({ data: table === "fms_instance_stages" ? [{ id: "visit", definition: { form_template_id: null, form: null } }] : [], error: null }) }) }));
 state.contexts.mockResolvedValue(new Map([["visit", { recordName: "Rahul Shah", workflowName: "Enquiries", stageName: "Call", reference: "FMS-1", titleTemplate: "", receivedFields: [], journey: [], instructions: "", expectedResult: "", dueAt: null, assignedNames: [], shortDescription: "", dueLabel: "", nextCursor: null }]]));
 expect((await fetchHomeSummary()).fms_stages[0]?.record_name).toBe("Rahul Shah");
 expect(state.contexts).toHaveBeenCalledWith(["visit"]);
});
