import type { Json } from "../database.types.ts";

/** Workflow Test Studio functions (migration 0687), in both generated Database types. */
export type FmsTestFunctions = {
  create_fms_test_run: { Args: { p_flow_id: string; p_definition: Json; p_options?: Json }; Returns: Json };
  advance_fms_test_run: { Args: { p_run_id: string; p_action: Json; p_key: string; p_expected_seq: number }; Returns: Json };
  get_fms_test_run: { Args: { p_run_id: string; p_after_seq?: number }; Returns: Json };
  list_fms_test_runs: { Args: { p_flow_id?: string; p_limit?: number }; Returns: Json };
  list_fms_test_scenarios: { Args: { p_flow_id: string }; Returns: Json };
  save_fms_test_scenario: { Args: { p_flow_id: string; p_name: string; p_inputs: Json; p_expectations?: Json; p_scenario_id?: string }; Returns: string };
  delete_fms_test_scenario: { Args: { p_flow_id: string; p_scenario_id: string }; Returns: undefined };
};
