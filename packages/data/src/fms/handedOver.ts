import { getSupabase } from "@jewelos/api-client/client";

export type FmsHandedOverRecord = Readonly<{
  instanceId: string; instanceStageId: string; formTemplateId: string | null; name: string; workflowName: string; stageName: string;
  reference: string; dueAt: string | null; overdue: boolean; canFill: boolean; assignees: readonly string[];
}>;

/** Open FMS steps the signed-in employee passed to someone else. */
export async function loadFmsHandedOver(query: string, offset = 0): Promise<{ total: number; records: FmsHandedOverRecord[] }> {
  const result = await getSupabase().rpc("get_fms_handed_over_work", { p_query: query, p_offset: offset, p_limit: 50 });
  if (result.error) throw new Error(result.error.message);
  // The shape is built by get_fms_handed_over_work (migration 0634) and covered by its database test.
  return result.data as unknown as { total: number; records: FmsHandedOverRecord[] };
}

/** True when the signed-in employee may fill this step for the person holding it. */
export async function canFillFmsForAssignee(instanceStageId: string): Promise<boolean> {
  const result = await getSupabase().rpc("fms_can_fill_for_assignee", { p_instance_stage_id: instanceStageId });
  if (result.error) throw new Error(result.error.message);
  return result.data === true;
}
