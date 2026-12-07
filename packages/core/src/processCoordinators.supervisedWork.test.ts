import { describe, expect, it } from "vitest";
import { defaultSupervisedWorkFilter, parseSupervisedWorkPage, supervisedWorkPath, supervisedWorkPayload } from "./processCoordinators";

const counts = { open: 2, overdue: 1, today: 0, upcoming: 1, no_date: 0, completed: 1, needs_follow_up: 2, escalated: 0 };
const row = { work_id: "w1", kind: "task", task_id: "t1", stage_id: null, instance_id: null, title: "Call", reference_number: null, due: null,
  status: "pending", priority: "medium", done_at: null, bucket: "overdue", doer_ids: ["d1"], doer_names: "Asha", department_names: "Sales",
  temporary: false, follow_ups: 0, last_follow_up_at: null, last_action: null, escalated: false, next_follow_up_at: null, supervised_since: null };
const page = { coordinatorId: "c1", canAll: false, isCoordinator: true, total: 1, counts, doers: [{ id: "d1", name: "Asha" }], rows: [row] };

describe("Tasks › Supervising", () => {
  it("sends only the filters that are set", () => {
    expect(supervisedWorkPayload(defaultSupervisedWorkFilter())).toEqual({ view: "open" });
    expect(supervisedWorkPayload({ view: "overdue", follow: "needs", kind: "fms", doerId: "d1", query: "  call ", coordinatorId: "c2" }))
      .toEqual({ view: "overdue", follow: "needs", kind: "fms", doer_id: "d1", query: "call", coordinator_id: "c2" });
    expect(supervisedWorkPayload({ ...defaultSupervisedWorkFilter(), query: "x".repeat(300) }).query).toHaveLength(200);
  });

  it("accepts the server page and refuses a malformed one", () => {
    expect(parseSupervisedWorkPage(page).rows[0]?.title).toBe("Call");
    expect(() => parseSupervisedWorkPage({ ...page, counts: { ...counts, open: "2" } })).toThrow("Invalid supervised work");
    expect(() => parseSupervisedWorkPage({ ...page, rows: [{ ...row, bucket: "later" }] })).toThrow("Invalid supervised work");
    expect(() => parseSupervisedWorkPage(null)).toThrow("Invalid supervised work");
  });

  it("accepts pages before and after the server adds task details", () => {
    const details = { assignedBy: "Anita", description: "Check the tray", checklistCompleted: 1,
      checklistTotal: 2, requiresUpload: true, requiresForm: false };
    expect(parseSupervisedWorkPage(page).rows[0]?.details).toBeUndefined();
    expect(parseSupervisedWorkPage({ ...page, rows: [{ ...row, details }] }).rows[0]?.details).toEqual(details);
    expect(() => parseSupervisedWorkPage({ ...page, rows: [{ ...row, details: { ...details, requiresForm: "false" } }] }))
      .toThrow("Invalid supervised work");
  });

  it("opens a task or an FMS step through the shared links", () => {
    expect(supervisedWorkPath({ task_id: "t 1", instance_id: null, stage_id: null })).toBe("/tasks?task_id=t%201");
    expect(supervisedWorkPath({ task_id: null, instance_id: "i1", stage_id: "s1" })).toContain("i1");
    expect(supervisedWorkPath({ task_id: null, instance_id: null, stage_id: null })).toBeNull();
  });
});
