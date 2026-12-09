import { getSupabase } from "@jewelos/api-client/client";
import { decodeTaskPage, defaultTaskSearch } from "@jewelos/core";
import { isMissingRpc, markRpcMissing, rpcKnownMissing } from "./missingRpc";

export type HomeMyWorkRange = "today" | "overall";

/**
 * The signed-in person's own work for Home's card (owner, 2026-12-09): tasks
 * and FMS steps together. total = pending + done + overdue.
 * - today: due today, still open from an earlier day, or completed today
 * - overall: everything ever given to the person
 */
export type HomeMyWork = Readonly<{ total: number; pending: number; done: number; overdue: number }>;

const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;

/**
 * get_home_my_work (migration 0523) counts the same assignment rows as Quick
 * delegation and Employee performance. Until 0523 is applied, the Tasks
 * page's own counts are used: My Tasks plus My FMS work for the same range.
 */
export async function loadHomeMyWork(range: HomeMyWorkRange, signal?: AbortSignal): Promise<HomeMyWork> {
  if (!rpcKnownMissing("get_home_my_work")) {
    let request = getSupabase().rpc("get_home_my_work", { p_range: range });
    if (signal) request = request.abortSignal(signal);
    const { data, error } = await request;
    if (!error) {
      const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
      return { total: number(value.total), pending: number(value.pending), done: number(value.done), overdue: number(value.overdue) };
    }
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("get_home_my_work");
  }
  return loadFromTasksPage(range, signal);
}

async function loadFromTasksPage(range: HomeMyWorkRange, signal?: AbortSignal): Promise<HomeMyWork> {
  let taskRequest = getSupabase().rpc("task_workspace_page", { p_filter: { ...defaultTaskSearch(), mode: "board", subsection: "mine", status: "pending", scope: range }, p_offset: 0, p_limit: 1 });
  let fmsRequest = getSupabase().rpc("get_fms_task_workspace", { p_filter: { dateScope: range, status: "active", scope: "mine" }, p_offset: 0, p_limit: 1 });
  if (signal) { taskRequest = taskRequest.abortSignal(signal); fmsRequest = fmsRequest.abortSignal(signal); }
  const [tasks, fms] = await Promise.all([taskRequest, fmsRequest]);
  if (tasks.error) throw tasks.error;
  const { counts } = decodeTaskPage(tasks.data);
  // Without FMS access the FMS part is simply 0.
  const fmsCounts = !fms.error && fms.data && typeof fms.data === "object" && !Array.isArray(fms.data)
    ? (fms.data as Record<string, unknown>).counts as Record<string, unknown> | undefined : undefined;
  const fmsPending = number(fmsCounts?.pending) + number(fmsCounts?.waiting);
  const fmsOverdue = number(fmsCounts?.overdue);
  const fmsDone = number(fmsCounts?.completed);
  const pending = counts.pending + fmsPending;
  const done = counts.completed + fmsDone;
  const overdue = counts.overdue + fmsOverdue;
  return { total: pending + done + overdue, pending, done, overdue };
}
