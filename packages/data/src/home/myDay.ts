import { getSupabase } from "@jewelos/api-client/client";
import { decodeTaskPage, defaultTaskSearch } from "@jewelos/core";

export type HomeMyWorkRange = "overall" | "today";

/**
 * The signed-in person's own figures for Home's dark card (owner, 2026-12-09),
 * from the same reads the Tasks page shows, so the two always agree:
 * - tasks: My Tasks for the range (task_workspace_page, board): Overall is
 *   every task given to the person; Today is due today plus unfinished work
 *   from earlier days. `done` is the completed ones among them.
 * - fms: the person's FMS steps and start forms for the range
 *   (get_fms_task_workspace, scope "mine"): open, waiting and completed.
 */
export type HomeMyWork = Readonly<{ tasks: number; done: number; open: number; overdue: number; fms: number; fmsOpen: number }>;

export async function loadHomeMyWork(range: HomeMyWorkRange, signal?: AbortSignal): Promise<HomeMyWork> {
  let taskRequest = getSupabase().rpc("task_workspace_page", { p_filter: { ...defaultTaskSearch(), mode: "board", subsection: "mine", status: "pending", scope: range }, p_offset: 0, p_limit: 1 });
  let fmsRequest = getSupabase().rpc("get_fms_task_workspace", { p_filter: { dateScope: range, status: "active", scope: "mine" }, p_offset: 0, p_limit: 1 });
  if (signal) { taskRequest = taskRequest.abortSignal(signal); fmsRequest = fmsRequest.abortSignal(signal); }
  const [tasks, fms] = await Promise.all([taskRequest, fmsRequest]);
  if (tasks.error) throw tasks.error;
  const { counts } = decodeTaskPage(tasks.data);
  // FMS is optional on this card: without FMS access the count is left at 0.
  const fmsCounts = !fms.error && fms.data && typeof fms.data === "object" && !Array.isArray(fms.data)
    ? (fms.data as Record<string, unknown>).counts as Record<string, unknown> | undefined : undefined;
  const fmsCount = (key: string) => typeof fmsCounts?.[key] === "number" ? fmsCounts[key] as number : 0;
  return {
    tasks: counts.open + counts.completed,
    done: counts.completed,
    open: counts.open,
    overdue: counts.overdue,
    fms: fmsCount("active") + fmsCount("waiting") + fmsCount("completed"),
    fmsOpen: fmsCount("active"),
  };
}
