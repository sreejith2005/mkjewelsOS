import type { TaskFeedStatusFilter } from "./taskFeed";
import type { TaskWorkspaceView } from "./taskPage";
import type { TaskDateScope } from "./taskSearch";

/**
 * Links into the Tasks page that open the right tab (owner, 2026-12-09): a task
 * you delegated opens under Delegated, your own under My Tasks, one you review
 * under In Loop; Home's figures open the matching date range and status.
 * FMS work keeps its own link (fmsAssignedWorkPath).
 */
export type TaskListLink = Readonly<{ view?: TaskWorkspaceView; scope?: TaskDateScope; status?: TaskFeedStatusFilter; taskId?: string }>;

const VIEWS: readonly TaskWorkspaceView[] = ["mine", "delegated", "inLoop", "fms", "all"];
const SCOPES: readonly TaskDateScope[] = ["today", "overall", "overdue"];
const STATUSES: readonly TaskFeedStatusFilter[] = ["pending", "overdue", "completed"];

export function taskListPath(link: TaskListLink): string {
  const params = new URLSearchParams();
  if (link.taskId) params.set("task_id", link.taskId);
  if (link.view) params.set("view", link.view);
  if (link.scope) params.set("scope", link.scope);
  if (link.status) params.set("status", link.status);
  const query = params.toString();
  return query ? `/tasks?${query}` : "/tasks";
}

/** The tab, range and status a Tasks address asks for; anything unknown is left out. */
export function parseTaskListLink(search: string): TaskListLink {
  const params = new URLSearchParams(search);
  const view = params.get("view") as TaskWorkspaceView | null;
  const scope = params.get("scope") as TaskDateScope | null;
  const status = params.get("status") as TaskFeedStatusFilter | null;
  const taskId = params.get("task_id");
  return {
    ...(view && VIEWS.includes(view) ? { view } : {}),
    ...(scope && SCOPES.includes(scope) ? { scope } : {}),
    ...(status && STATUSES.includes(status) ? { status } : {}),
    ...(taskId && /^[0-9a-f-]{36}$/i.test(taskId) ? { taskId } : {}),
  };
}
