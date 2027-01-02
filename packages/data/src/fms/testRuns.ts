import { getSupabase } from "@jewelos/api-client/client";
import type { FmsTestFunctions } from "@jewelos/core";
import { fmsTestFingerprint, resolveFormOptions, type FmsFlowDefinition, type FmsTestEvent, type FmsTestExpectation, type FmsTestInput, type FmsTestRun, type FmsTestRunSummary, type FmsTestScript, type FormTemplateDefinition, type Json } from "@jewelos/core";
import { loadFormDynamicOptions, loadTaskForms } from "../forms/api";
import { newRequestKey } from "../runtime";

/** Workflow Test Studio (0687). Every call runs in the isolated test area; none can change live work. */
export type FmsTestSnapshot = Readonly<{ run: FmsTestRun; events: readonly FmsTestEvent[] }>;
export type FmsTestChoice = Readonly<{ stageKey: string; stageName: string; employeeName?: string; effectiveUserId?: string; method?: string; allowHandoff: boolean; issue?: string }>;
/** `choices`: the next step has nobody yet. `requirements`: the input was saved, but the step needs more. `error`: the step was refused and the test kept its last good state. */
export type FmsTestAdvance = FmsTestSnapshot & Readonly<{ result: Readonly<{ error?: string; choices?: readonly FmsTestChoice[]; requirements?: readonly string[]; notStarted?: boolean }> }>;
export type FmsTestAction = Omit<FmsTestInput, "stageKey" | "visit"> & Readonly<{ visitId?: string; to?: string; review?: boolean; clientCode?: string; note?: string; branchId?: string; departmentId?: string }>;
export type FmsTestScenario = Readonly<{ id: string; name: string; inputs: FmsTestScript; expectations: readonly FmsTestExpectation[]; updatedAt: string }>;

type Reply = { data: unknown; error: { message: string; code?: string } | null };
/** The client's own overloads are at the compiler's depth limit; this names exactly the studio's functions and arguments. */
const call = <Name extends keyof FmsTestFunctions>(name: Name, args: FmsTestFunctions[Name]["Args"]): PromiseLike<Reply> => {
  const client = getSupabase();
  return (client.rpc as unknown as (name: string, args: object) => PromiseLike<Reply>).call(client, name, args);
};

/** The server's own words, without a technical prefix: they are written for the person building the workflow. */
export class FmsTestError extends Error { constructor(message: string, readonly code: string | undefined) { super(message); this.name = "FmsTestError"; } }
/** The test moved on elsewhere (another tab): reload it, then act again. */
export const isStaleFmsTest = (error: unknown): boolean => error instanceof FmsTestError && error.code === "PT409";
const unwrap = <T>({ data, error }: Reply): T => { if (error) throw new FmsTestError(error.message, error.code); return data as T; };

export const newFmsTestKey = newRequestKey;
export const createFmsTestRun = async (flowId: string | null, definition: FmsFlowDefinition, options: Readonly<{ starterId?: string | undefined; replayOf?: string | undefined; scenario?: Readonly<{ id?: string; name: string; expectations: readonly FmsTestExpectation[] }> | undefined }> = {}): Promise<FmsTestSnapshot> =>
  unwrap(await call("create_fms_test_run", { p_flow_id: flowId as string, p_definition: definition as unknown as Json, p_options: { ...options, fingerprint: fmsTestFingerprint(definition) } as unknown as Json }));
/** Repeating a call with the same key returns the first answer, so a lost reply can safely be asked for again. */
export const advanceFmsTestRun = async (runId: string, action: FmsTestAction, key: string, expectedSeq: number): Promise<FmsTestAdvance> =>
  unwrap(await call("advance_fms_test_run", { p_run_id: runId, p_action: action as unknown as Json, p_key: key, p_expected_seq: expectedSeq }));
export const loadFmsTestRun = async (runId: string, afterSeq = 0): Promise<FmsTestSnapshot> => unwrap(await call("get_fms_test_run", { p_run_id: runId, p_after_seq: afterSeq }));
export const loadFmsTestRuns = async (flowId: string | null): Promise<readonly FmsTestRunSummary[]> => unwrap(await call("list_fms_test_runs", flowId ? { p_flow_id: flowId } : {}));
export const loadFmsTestScenarios = async (flowId: string): Promise<readonly FmsTestScenario[]> => unwrap(await call("list_fms_test_scenarios", { p_flow_id: flowId }));
export const saveFmsTestScenario = async (flowId: string, scenario: Readonly<{ id?: string | undefined; name: string; inputs: FmsTestScript; expectations: readonly FmsTestExpectation[] }>): Promise<string> =>
  unwrap(await call("save_fms_test_scenario", { p_flow_id: flowId, p_name: scenario.name, p_inputs: scenario.inputs as unknown as Json, p_expectations: scenario.expectations as unknown as Json, ...(scenario.id ? { p_scenario_id: scenario.id } : {}) }));
export const deleteFmsTestScenario = async (flowId: string, scenarioId: string): Promise<void> => { unwrap(await call("delete_fms_test_scenario", { p_flow_id: flowId, p_scenario_id: scenarioId })); };

export type FmsTestForms = Readonly<{ forms: Readonly<Record<string, FormTemplateDefinition>>; options: Awaited<ReturnType<typeof loadFormDynamicOptions>> }>;
/** The exact linked form versions, as the signed-in person may read them. */
export async function loadFmsTestForms(definition: FmsFlowDefinition): Promise<FmsTestForms> {
  const ids = [...new Set(definition.stages.flatMap((stage) => stage.formTemplateId ? [stage.formTemplateId] : []))];
  const [forms, options] = await Promise.all([loadTaskForms(ids, []), loadFormDynamicOptions()]);
  return { options, forms: Object.fromEntries(forms.bundles.map((form) => [form.id, resolveFormOptions({ name: form.name, description: form.description ?? undefined, sections: form.sections, fields: form.fields }, options.masters)])) };
}
