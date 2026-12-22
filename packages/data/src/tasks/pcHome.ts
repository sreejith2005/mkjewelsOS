import { getSupabase } from "@jewelos/api-client/client";
import { parsePcHomeWork, type PcHomeTab, type PcHomeWork } from "@jewelos/core/pcHome";

/**
 * Home for a Process Coordinator (migration 0598): their own work and the work they supervise,
 * by tab. The server decides who is a coordinator; everyone else gets `isCoordinator: false`.
 * Superseded reads are aborted.
 */
export async function fetchPcHomeWork(view: PcHomeTab, limit = 30, signal?: AbortSignal): Promise<PcHomeWork> {
  const request = getSupabase().rpc("get_pc_home_work_v1", { p_view: view, p_limit: limit });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parsePcHomeWork(data);
}
