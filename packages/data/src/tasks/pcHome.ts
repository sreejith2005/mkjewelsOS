import { getSupabase } from "@jewelos/api-client/client";
import { parsePcHomeWork, parsePcWorkList, pcWorkPayload, type PcHomeTab, type PcHomeWork, type PcWorkFilter, type PcWorkList } from "@jewelos/core/pcHome";

/**
 * Home for a Process Coordinator (migrations 0598, 0599): their own work and the work they supervise,
 * by tab. The server decides who is a coordinator; everyone else gets `isCoordinator: false`.
 * Superseded reads are aborted.
 */
export async function fetchPcHomeWork(view: PcHomeTab, limit = 30, signal?: AbortSignal): Promise<PcHomeWork> {
  const request = getSupabase().rpc("get_pc_home_work_v1", { p_view: view, p_limit: limit });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parsePcHomeWork(data);
}

/** The "All" list for one work type: tabs, FMS workflows and steps, people and a page of rows (0599). */
export async function fetchPcWorkList(filter: PcWorkFilter, page: Readonly<{ offset: number; limit: number }>, signal?: AbortSignal): Promise<PcWorkList> {
  const request = getSupabase().rpc("get_pc_work_list_v1", { p_filter: pcWorkPayload(filter), p_offset: page.offset, p_limit: page.limit });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  // A database without the follow-up sections (before 0613) refuses the filter: show the whole list as before.
  if (error?.code === "22023" && filter.follow) return fetchPcWorkList({ ...filter, follow: undefined }, page, signal);
  if (error) throw error;
  return parsePcWorkList(data);
}

/** A coordinator moves a delegated task's due date on the doer's request; the delegator and doers are told (0599). */
export async function revisePcTask(taskId: string, revisedTo: string, reason: string): Promise<void> {
  const { error } = await getSupabase().rpc("pc_revise_task_v1", { p_task_id: taskId, p_revised_to: revisedTo, p_remark: reason });
  if (error) throw new Error(error.message);
}
