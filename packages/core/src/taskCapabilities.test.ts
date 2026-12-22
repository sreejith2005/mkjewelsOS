import { describe, expect, it } from "vitest";
import { canReviewTask, deriveTaskMutationCapability } from "./taskCapabilities";

describe("task mutation capability", () => {
  it("keeps an ordinary watcher read-only", () => {
    expect(deriveTaskMutationCapability({
      assigneeIds: ["someone-else"],
      isWatcher: true,
      viewerId: "viewer",
      viewerRole: "staff",
    })).toEqual({
      access: "watcher",
      canMutate: false,
      canUseElevatedActions: false,
      watcherLabel: "In Loop",
    });
  });

  it("permits doer actions for an ordinary active doer", () => {
    expect(deriveTaskMutationCapability({
      assigneeIds: ["viewer"],
      isWatcher: false,
      viewerId: "viewer",
      viewerRole: "doer",
    })).toMatchObject({ access: "doer", canMutate: true, canUseElevatedActions: false });
  });

  it("keeps an elevated viewer read-only when they are only a watcher", () => {
    expect(deriveTaskMutationCapability({
      assigneeIds: ["someone-else"],
      isWatcher: true,
      viewerId: "viewer",
      viewerRole: "manager",
    })).toEqual({
      access: "watcher",
      canMutate: false,
      canUseElevatedActions: false,
      watcherLabel: "In Loop",
    });
  });

  it("retains doer access when a doer also has a watcher row", () => {
    expect(deriveTaskMutationCapability({
      assigneeIds: ["viewer"], isWatcher: true, viewerId: "viewer", viewerRole: "manager",
    })).toMatchObject({ access: "elevated", canMutate: true, canUseElevatedActions: true });
  });

  it("never grants mutation access from watcher status alone", () => {
    for (const isWatcher of [false, true]) {
      expect(deriveTaskMutationCapability({
        assigneeIds: [],
        isWatcher,
        viewerId: "viewer",
        viewerRole: "housekeeping",
      }).canMutate).toBe(false);
    }
  });
});

describe("delegation review", () => {
  const task = { task_type: "delegation", status: "completed", verification_status: "pending", created_by: "delegator", assignees: [{ id: "doer" }] };
  it("lets the person who delegated it review completed work", () => expect(canReviewTask(task, "delegator")).toBe(true));
  it("never lets In Loop people, a Process Coordinator or the doer review", () => {
    expect(canReviewTask(task, "in-loop-coordinator")).toBe(false);
    expect(canReviewTask(task, "doer")).toBe(false);
    expect(canReviewTask({ ...task, assignees: [{ id: "delegator" }] }, "delegator")).toBe(false);
  });
  it.each([
    { status: "pending" }, { verification_status: "verified" }, { verification_status: "not_required" }, { task_type: "checklist" }, { task_type: "fms" },
  ])("denies review for %o", (patch) => expect(canReviewTask({ ...task, ...patch }, "delegator")).toBe(false));
});
