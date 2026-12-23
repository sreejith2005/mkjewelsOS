import type { UserRole } from "./roleMenu";

export type TaskMutationCapability = Readonly<{
  access: "doer" | "watcher" | "elevated" | "read_only";
  canMutate: boolean;
  canUseElevatedActions: boolean;
  watcherLabel: string | null;
}>;

const ELEVATED_TASK_ROLES = new Set<UserRole>(["super_admin", "admin", "manager"]);

export function deriveTaskMutationCapability({
  assigneeIds,
  isWatcher,
  viewerId,
  viewerRole,
}: Readonly<{
  assigneeIds: readonly string[];
  isWatcher: boolean;
  viewerId: string;
  viewerRole: UserRole;
}>): TaskMutationCapability {
  const isActiveDoer = assigneeIds.includes(viewerId);
  const watcherOnly = isWatcher && !isActiveDoer;
  const canUseElevatedActions = ELEVATED_TASK_ROLES.has(viewerRole) && !watcherOnly;
  const access = watcherOnly ? "watcher" : canUseElevatedActions ? "elevated" : isActiveDoer ? "doer" : "read_only";

  return {
    access,
    canMutate: access === "doer" || access === "elevated",
    canUseElevatedActions,
    watcherLabel: isWatcher ? "In Loop" : null,
  };
}

/**
 * Review authority is separate from permission to perform the assigned work. A completed delegated task
 * is reviewed by the person who delegated it (migration 0599, owner 2026-12-22); In Loop people,
 * Process Coordinators included, only watch and follow up. The doer never reviews their own work.
 */
export function canReviewTask(task: Readonly<{
  task_type: string | null; status: string | null; verification_status: string | null;
  created_by: string | null; assignees?: ReadonlyArray<Readonly<{ id: string }>> | undefined;
}>, viewerId: string | undefined): boolean {
  return Boolean(viewerId) && task.task_type === "delegation"
    && task.status === "completed" && task.verification_status === "pending"
    && task.created_by === viewerId && !(task.assignees ?? []).some((assignee) => assignee.id === viewerId);
}
