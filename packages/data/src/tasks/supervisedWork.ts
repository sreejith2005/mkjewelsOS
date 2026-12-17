import { getSupabase } from "@jewelos/api-client/client";
import {
  parseSupervisedWorkPage,
  supervisedWorkPayload,
  type SupervisedWorkFilter,
  type SupervisedWorkPage,
} from "@jewelos/core/processCoordinators";

/**
 * Tasks › Supervising (migration 0500): the work a Process Coordinator supervises, apart from
 * their own tasks. Read-only; the server scopes it to the caller. Superseded reads are aborted.
 */
export async function fetchSupervisedWork(
  filter: SupervisedWorkFilter,
  page: Readonly<{ offset: number; limit: number }>,
  signal?: AbortSignal,
): Promise<SupervisedWorkPage> {
  const request = getSupabase().rpc("get_supervised_work_v1", {
    p_filter: supervisedWorkPayload(filter),
    p_offset: page.offset,
    p_limit: page.limit,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseSupervisedWorkPage(data);
}

export async function completeSupervisedTask(taskId: string, doerIds: string[]): Promise<void> {
  const { error } = await getSupabase().rpc("pc_complete_task_on_behalf_v1", {
    p_task_id: taskId,
    p_expected_doer_ids: doerIds,
    p_confirmed: true,
  });
  if (error) throw new Error(error.message);
}
