import { describe, expect, it, vi } from "vitest";
import { prepareTaskBulkDelete, executeTaskBulkDelete, readTaskDeleteTargets } from "./bulkDelete";
import type { EvidenceWorkspace } from "../taskEvidence/types";
const workspace = (ids: string[], total: number): EvidenceWorkspace => ({
  filters: { from: "2026-10-01", to: "2026-10-12", view: "all", page: 1, page_size: 100 },
  stats: { tasks_total: total, upload_tasks: 0, upload_tasks_with_evidence: 0, upload_tasks_awaiting_evidence: 0, completed: 0, remaining: total, overdue: 0, evidence_files: 0, evidence_bytes: 0 },
  tasks_total: total, missing: [], missing_total: 0,
  tasks: ids.map((task_id) => ({ task_id, task_type: "checklist", task_title: task_id, task_status: "pending", requires_upload: false, is_upload_work: false, overdue: false, branch_name: null, department_name: null, assignee_names: null, planned_datetime: "2026-10-12T00:00:00Z", due_datetime: null, actual_datetime: null, attachments: [] })),
});
describe("bulk task deletion", () => {
  it("includes 16 schedule-only targets alongside 15 generated schedules", async () => {
    const read = vi.fn().mockResolvedValue(workspace(Array.from({ length: 15 }, (_, i) => `task-${i}`), 15));
    const targets = vi.fn(async (ids: readonly string[]) => ids.map((id, i) => ({ id, task_template_id: `schedule-${i}` })));
    const schedules = vi.fn().mockResolvedValue(Array.from({ length: 31 }, (_, i) => ({ id: `schedule-${i}`, task_template_id: `schedule-${i}`, kind: "template" })));
    const result = await prepareTaskBulkDelete({ user_profile_id: "employee" }, null, read, targets, schedules);
    expect(result).toHaveLength(31);
    expect(result.filter((row) => row.kind === "template")).toHaveLength(16);
    expect(schedules).toHaveBeenCalledWith({ user_profile_id: "employee" });
    const remove = vi.fn().mockResolvedValue(undefined), removeSchedule = vi.fn().mockResolvedValue(undefined);
    const outcome = await executeTaskBulkDelete(result, true, "Correction", remove, vi.fn(), removeSchedule);
    expect(remove).toHaveBeenCalledTimes(15);
    expect(removeSchedule).toHaveBeenCalledTimes(16);
    expect(outcome.succeeded).toHaveLength(31);
  });
  it("can delete schedules when the occurrence list is empty", async () => {
    const result = await prepareTaskBulkDelete({}, null, vi.fn().mockResolvedValue(workspace([], 0)), vi.fn(), vi.fn().mockResolvedValue([{ id: "paused", task_template_id: "paused", kind: "template" }]));
    expect(result).toHaveLength(1);
  });
  it("collects all filtered pages before any write", async () => {
    const read = vi.fn().mockResolvedValueOnce(workspace(Array.from({ length: 100 }, (_, i) => String(i)), 101)).mockResolvedValueOnce(workspace(["100"], 101));
    const targets = vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, task_template_id: null })));
    const result = await prepareTaskBulkDelete({ user_profile_id: "employee", search: "wrong", view: "remaining" }, null, read, targets);
    expect(result).toHaveLength(101);
    expect(read.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ user_profile_id: "employee", search: "wrong", view: "remaining", page: 2, page_size: 100 }));
    expect(targets.mock.calls.every(([ids]) => ids.length <= 100)).toBe(true);
  });
  it("rejects a changing result set without broadening the deletion", async () => {
    const read = vi.fn().mockResolvedValueOnce(workspace(Array.from({ length: 100 }, (_, i) => String(i)), 101)).mockResolvedValueOnce(workspace([], 100));
    await expect(prepareTaskBulkDelete({}, null, read, vi.fn())).rejects.toThrow("changed");
  });
  it("loads only selected identities and rejects missing rows", async () => {
    const read = vi.fn();
    const targets = vi.fn().mockResolvedValue([]);
    await expect(prepareTaskBulkDelete({}, ["one"], read, targets)).rejects.toThrow("no longer available");
    expect(read).not.toHaveBeenCalled();
  });
  it("deletes a recurring series once and reports failures for retry", async () => {
    const remove = vi.fn(async (id: string) => { if (id === "bad") throw new Error("Permission denied"); });
    const result = await executeTaskBulkDelete([{ id: "a", task_template_id: "series" }, { id: "b", task_template_id: "series" }, { id: "bad", task_template_id: null }], true, "Correction", remove, vi.fn());
    expect(remove).toHaveBeenCalledTimes(2);
    expect(result.succeeded).toEqual(expect.arrayContaining(["a", "b"]));
    expect(result.failed).toEqual([{ id: "bad", message: "Permission denied" }]);
  });
  it("limits in-flight writes and leaves queued tasks for retry after a failure", async () => {
    let active = 0, peak = 0;
    const remove = vi.fn(async () => { active++; peak = Math.max(peak, active); await Promise.resolve(); active--; throw new Error("Denied"); });
    const targets = Array.from({ length: 10 }, (_, i) => ({ id: String(i), task_template_id: null }));
    const result = await executeTaskBulkDelete(targets, false, "", remove, vi.fn());
    expect(peak).toBe(3);
    expect(remove).toHaveBeenCalledTimes(3);
    expect(result.failed).toHaveLength(10);
    expect(result.failed.filter((row) => row.message.startsWith("Not attempted"))).toHaveLength(7);
  });
  it("deletes occurrences of an already-retired series individually", async () => {
    const tables: Record<string, Array<Record<string, unknown>>> = {
      task_instances: [{ id: "done-1", task_template_id: "retired" }, { id: "done-2", task_template_id: "retired" }, { id: "open", task_template_id: "live" }],
      task_templates: [{ id: "live" }],
    };
    const query = (table: string) => {
      const result = Promise.resolve({ data: tables[table], error: null });
      const chain = Object.assign(result, { select: () => chain, neq: () => chain, in: () => chain });
      return chain;
    };
    const targets = await readTaskDeleteTargets({ from: query } as unknown as Parameters<typeof readTaskDeleteTargets>[0], ["done-1", "done-2", "open"]);
    expect(targets).toEqual([{ id: "done-1", task_template_id: null }, { id: "done-2", task_template_id: null }, { id: "open", task_template_id: "live" }]);
    const remove = vi.fn().mockResolvedValue(undefined);
    const outcome = await executeTaskBulkDelete(targets, true, "", remove, vi.fn());
    expect(remove.mock.calls).toEqual(expect.arrayContaining([["done-1", false, ""], ["done-2", false, ""], ["open", true, ""]]));
    expect(outcome.failed).toEqual([]);
  });
  it("keeps ordinary tasks as occurrence deletes when series mode is selected", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    await executeTaskBulkDelete([{ id: "ordinary", task_template_id: null }], true, "Correcting assignments", remove, vi.fn());
    expect(remove).toHaveBeenCalledWith("ordinary", false, "Correcting assignments");
  });
  it("resolves selected FMS work, finished steps included, and deletes each run once when runs were chosen", async () => {
    const tables: Record<string, Array<Record<string, unknown>>> = {
      task_instances: [{ id: "task", task_template_id: null }],
      fms_instance_stages: [{ id: "step-a", fms_instance_id: "run-1", status: "in_progress" }, { id: "step-b", fms_instance_id: "run-1", status: "pending" }, { id: "done", fms_instance_id: "run-2", status: "completed" }],
      fms_starter_assignments: [{ id: "start", status: "pending" }],
    };
    const query = (table: string) => {
      let ids: string[] = [];
      const chain = { select: () => chain, neq: () => chain, in: (_: string, values: string[]) => { ids = values; return chain; },
        then: (resolve: (value: unknown) => void) => resolve({ data: (tables[table] ?? []).filter((row) => ids.includes(String(row.id))), error: null }) };
      return chain;
    };
    const client = { from: query } as unknown as Parameters<typeof readTaskDeleteTargets>[0];
    const targets = await readTaskDeleteTargets(client, ["task", "step-a", "step-b", "start"]);
    expect(targets).toEqual([
      { id: "task", task_template_id: null },
      { id: "step-a", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
      { id: "step-b", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
      { id: "start", task_template_id: null, kind: "fms_start" },
    ]);
    expect(await prepareTaskBulkDelete({}, ["done"], vi.fn(), (ids) => readTaskDeleteTargets(client, ids))).toEqual([{ id: "done", task_template_id: null, kind: "fms_step", fms_instance_id: "run-2" }]);
    await expect(prepareTaskBulkDelete({}, ["gone"], vi.fn(), (ids) => readTaskDeleteTargets(client, ids))).rejects.toThrow("no longer available");
    const remove = vi.fn().mockResolvedValue(undefined), cancel = vi.fn().mockResolvedValue(undefined);
    const outcome = await executeTaskBulkDelete(targets, false, "Duplicate run", remove, vi.fn(), undefined, cancel);
    expect(remove.mock.calls).toEqual([["task", false, "Duplicate run"]]);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cancel.mock.calls.map(([target]) => target.kind)).toEqual(["fms_step", "fms_start"]);
    expect(outcome.succeeded).toEqual(expect.arrayContaining(["task", "step-a", "step-b", "start"]));
  });
  it("keeps chosen stages separate, one after another within a run, and stops the rest of the run on a failure", async () => {
    const steps = ["a", "b", "c"].map((id) => ({ id, task_template_id: null, kind: "fms_step" as const, fms_instance_id: "run-1" }));
    let running = 0;
    const seen: string[] = [];
    const removeFms = vi.fn(async (target: { id: string }) => {
      running += 1; expect(running).toBe(1); seen.push(target.id);
      await Promise.resolve(); running -= 1;
      if (target.id === "b") throw new Error("This work changed since the preview. Check it again.");
    });
    const outcome = await executeTaskBulkDelete(steps, false, "Wrong", vi.fn(), vi.fn(), undefined, removeFms, "stage");
    expect(seen).toEqual(["a", "b"]);
    expect(outcome.succeeded).toEqual(["a"]);
    expect(outcome.failed.map((row) => row.id)).toEqual(["b", "c"]);
  });
  it("includes every FMS step in delete-all, finished ones too, for the person to decide about", async () => {
    const page = workspace(["task", "open-step", "closed-step"], 3);
    const rows = page.tasks.map((row) => row.task_id === "task" ? row : { ...row, task_type: "fms", work_kind: "fms_step", task_status: row.task_id === "open-step" ? "in_progress" : "completed" });
    const targets = vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, task_template_id: null })));
    await prepareTaskBulkDelete({}, null, vi.fn().mockResolvedValue({ ...page, tasks: rows }), targets);
    expect(targets).toHaveBeenCalledWith(["task", "open-step", "closed-step"]);
  });
});
