import { getSupabase } from "@jewelos/api-client/client";
import { decodeTaskPage, defaultTaskSearch } from "@jewelos/core";
import { isMissingRpc, markRpcMissing, rpcKnownMissing } from "./missingRpc";

export type HomeMyDay = Readonly<{ assigned: number; done: number; onTime: number; late: number; overdue: number; open: number }>;

/**
 * The caller's own day (migration 0522): work due today, still open from an
 * earlier day, or finished today, with how much is done.
 *
 * Until 0522 is applied on the server, the same numbers the Tasks page shows
 * under My Tasks > Today (task_workspace_page, already live) are used instead:
 * tasks due today or still open from before, pending, overdue and completed.
 */
export async function loadHomeMyDay(signal?: AbortSignal): Promise<HomeMyDay | null> {
  if (rpcKnownMissing("get_home_my_day")) return loadFromTasksToday(signal);
  let request = getSupabase().rpc("get_home_my_day");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) {
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("get_home_my_day");
    return loadFromTasksToday(signal);
  }
  const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const count = (key: string) => typeof value[key] === "number" ? value[key] as number : 0;
  return { assigned: count("assigned"), done: count("done"), onTime: count("on_time"), late: count("late"), overdue: count("overdue"), open: count("open") };
}

async function loadFromTasksToday(signal?: AbortSignal): Promise<HomeMyDay> {
  let request = getSupabase().rpc("task_workspace_page", { p_filter: { ...defaultTaskSearch(), mode: "board", subsection: "mine", status: "pending", scope: "today" }, p_offset: 0, p_limit: 1 });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const { counts } = decodeTaskPage(data);
  return { assigned: counts.open + counts.completed, done: counts.completed, onTime: 0, late: 0, overdue: counts.overdue, open: counts.open };
}
