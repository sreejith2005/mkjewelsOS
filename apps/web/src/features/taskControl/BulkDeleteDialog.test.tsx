// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BulkDeleteDialog } from "./BulkDeleteDialog";
const api = vi.hoisted(() => ({ prepare: vi.fn(), execute: vi.fn(), preview: vi.fn(), remove: vi.fn() }));
const impact = (target: string, extra: Record<string, unknown> = {}) => ({ scope: "run", target_id: target, instance_id: "run-1", reference_number: "FMS-1", flow_name: "Repair", run_status: "active", stage_name: null, visit_number: null, visits: [], linked_runs: [], holds_run: false, removes_history: false, blocked: null, typed_confirmation: false, token: "token", counts: { stages: 1, open: 1, completed: 0, assignments: 1, task_mirrors: 0, notifications: 0, forms_kept: 0, files_kept: 0, customer_history_kept: 0 }, ...extra });
vi.mock("@jewelos/data/taskControl/bulkDelete", () => ({ prepareTaskBulkDelete: api.prepare, executeTaskBulkDelete: api.execute, readTaskDeleteTargets: vi.fn(), readTaskDeleteSchedules: vi.fn(), selectTaskBulkDeleteTargets: (rows: Array<{ kind?: string }>, series: boolean) => rows.filter((row) => row.kind !== "template" || series) }));
vi.mock("@/features/taskEvidence/api", () => ({ fetchTaskEvidenceWorkspace: vi.fn() }));
vi.mock("@/features/tasks/api", () => ({ adminDeleteTask: vi.fn() }));
vi.mock("@/features/taskTemplates/api", () => ({ deleteTaskTemplate: vi.fn() }));
vi.mock("@jewelos/data/taskControl/fmsWork", () => ({ cancelFmsStartForm: vi.fn() }));
vi.mock("@jewelos/data/taskControl/fmsRuntimeDeletion", () => ({ previewFmsDeletions: api.preview, deleteFmsRuntimeWork: api.remove, FMS_DELETION_BLOCK_TEXT: { join_waiting: "A later step is waiting." } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("defaults full Delete All to series deletion and still requires confirmation", async () => {
  api.prepare.mockResolvedValue([{ id: "one", task_template_id: "series" }, { id: "two", task_template_id: "series" }]);
  api.execute.mockResolvedValue({ succeeded: ["one", "two"], failed: [] });
  const finished = vi.fn().mockResolvedValue(undefined);
  render(<BulkDeleteDialog request={{ filter: { from: "2026-10-01", to: "2026-10-12", user_profile_id: "employee" }, selected: null }} onClose={vi.fn()} onFinished={finished} />);
  await screen.findByText("2 task(s) selected for deletion.");
  expect(api.execute).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Delete entire recurring series") as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText(/inactive and not-yet-generated schedules/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await waitFor(() => expect(api.execute).toHaveBeenCalledWith(expect.any(Array), true, "", expect.any(Function), expect.any(Function), expect.any(Function), expect.any(Function), "stage"));
  await waitFor(() => expect(finished).toHaveBeenCalled());
});
it("keeps Not completed deletion within the matching occurrences and FMS selection", async () => {
  api.prepare.mockResolvedValue([{ id: "one", task_template_id: "series" }]);
  api.execute.mockResolvedValue({ succeeded: ["one"], failed: [] });
  const filter = { range: "all_time", view: "remaining" };
  render(<BulkDeleteDialog request={{ filter, selected: null }} onClose={vi.fn()} onFinished={vi.fn().mockResolvedValue(undefined)} onOpenCompanyReset={vi.fn()} />);
  await screen.findByText("1 task(s) selected for deletion.");
  expect(api.prepare).toHaveBeenCalledWith(filter, null, expect.any(Function), expect.any(Function), undefined);
  expect(screen.queryByLabelText("Delete entire recurring series")).toBeNull();
  expect(screen.queryByRole("button", { name: "Preview company-wide deletion" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await waitFor(() => expect(api.execute).toHaveBeenCalledWith(expect.any(Array), false, "", expect.any(Function), expect.any(Function), expect.any(Function), expect.any(Function), "stage"));
});

it("shows partial failures rather than claiming all tasks were deleted", async () => {
  api.prepare.mockResolvedValue([{ id: "failed", task_template_id: null }]);
  api.execute.mockResolvedValue({ succeeded: [], failed: [{ id: "failed", message: "Permission denied" }] });
  render(<BulkDeleteDialog request={{ filter: {}, selected: ["failed"] }} onClose={vi.fn()} onFinished={vi.fn()} />);
  await screen.findByText("1 task(s) selected for deletion.");
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  expect(await screen.findByText(/Permission denied/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confirm deletion" })).toBeNull();
});
it("includes inactive schedules with no occurrences and allows occurrences-only opt out", async () => {
  api.prepare.mockResolvedValue([{ id: "paused", task_template_id: "paused", kind: "template" }]);
  render(<BulkDeleteDialog request={{ filter: {}, selected: null }} onClose={vi.fn()} onFinished={vi.fn()} />);
  await screen.findByText("1 schedule(s) selected for deletion.");
  expect((screen.getByRole("button", { name: "Confirm deletion" }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByLabelText("Delete entire recurring series"));
  expect((screen.getByRole("button", { name: "Confirm deletion" }) as HTMLButtonElement).disabled).toBe(true);
  expect(api.execute).not.toHaveBeenCalled();
});
it("offers an explicit company-wide preview after a filtered schedule deletion times out", async () => {
  const preview = vi.fn();
  api.prepare.mockResolvedValue([{ id: "schedule", task_template_id: "schedule", kind: "template" }]);
  api.execute.mockResolvedValue({ succeeded: [], failed: [{ id: "schedule", kind: "template", message: "Delete task template: canceling statement due to statement timeout" }] });
  render(<BulkDeleteDialog request={{ filter: {}, selected: null }} onClose={vi.fn()} onFinished={vi.fn().mockResolvedValue(undefined)} onOpenCompanyReset={preview} />);
  await screen.findByText("1 schedule(s) selected for deletion.");
  expect(preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await screen.findByText(/1 remain for retry/);
  fireEvent.click(screen.getByRole("button", { name: "Preview company-wide deletion" }));
  expect(preview).toHaveBeenCalledOnce();
});
it("asks which scope to delete, checks it, then needs a reason and DELETE; whole runs count once", async () => {
  api.prepare.mockResolvedValue([
    { id: "task", task_template_id: null },
    { id: "step-a", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
    { id: "step-b", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
    { id: "start", task_template_id: null, kind: "fms_start" },
  ]);
  api.execute.mockResolvedValue({ succeeded: ["task", "step-a", "step-b", "start"], failed: [] });
  render(<BulkDeleteDialog request={{ filter: {}, selected: ["task", "step-a", "step-b", "start"] }} onClose={vi.fn()} onFinished={vi.fn().mockResolvedValue(undefined)} />);
  await screen.findByText("1 task(s), 2 FMS stage(s), 1 FMS start form(s) selected for deletion.");
  const confirm = screen.getByRole("button", { name: "Confirm deletion" }) as HTMLButtonElement;
  // Neither scope is assumed, and nothing is checked or deleted before one is chosen.
  expect(screen.getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
  expect(api.preview).not.toHaveBeenCalled();
  expect(confirm.disabled).toBe(true);
  api.preview.mockResolvedValue([impact("run-1", { typed_confirmation: true, counts: { ...impact("x").counts, stages: 4, completed: 3 } })]);
  fireEvent.click(screen.getByRole("radio", { name: "The entire run they belong to" }));
  await screen.findByText("1 task(s), 1 FMS run(s), 1 FMS start form(s) selected for deletion.");
  expect(api.preview).toHaveBeenCalledWith("run", ["step-a", "step-b"]);
  expect(screen.getByText(/4 stages, 3 finished/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Duplicate runs" } });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value: "DELETE" } });
  expect(confirm.disabled).toBe(false);
  fireEvent.click(confirm);
  await waitFor(() => expect(api.execute).toHaveBeenCalledWith(expect.any(Array), false, "Duplicate runs", expect.any(Function), expect.any(Function), expect.any(Function), expect.any(Function), "run"));
  // The deletion uses the very impact that was shown.
  const removeFms = api.execute.mock.calls[0]![6] as (target: unknown, reason: string) => Promise<void>;
  await removeFms({ id: "step-a", kind: "fms_step", fms_instance_id: "run-1" }, "Duplicate runs");
  expect(api.remove).toHaveBeenCalledWith(expect.objectContaining({ target_id: "run-1", token: "token" }), "Duplicate runs", "DELETE");
});
it("names the stages it will not delete and leaves them out", async () => {
  api.prepare.mockResolvedValue([
    { id: "step-a", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
    { id: "step-b", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" },
  ]);
  api.preview.mockResolvedValue([impact("step-a", { scope: "stage", holds_run: true }), impact("step-b", { scope: "stage", stage_name: "Polish", blocked: "join_waiting" })]);
  api.execute.mockResolvedValue({ succeeded: ["step-a"], failed: [] });
  render(<BulkDeleteDialog request={{ filter: {}, selected: ["step-a", "step-b"] }} onClose={vi.fn()} onFinished={vi.fn().mockResolvedValue(undefined)} />);
  fireEvent.click(await screen.findByRole("radio", { name: "Only the 2 chosen stages" }));
  expect(await screen.findByText("1 stage will not be deleted:")).toBeTruthy();
  expect(screen.getByText("FMS-1 · Polish: A later step is waiting.")).toBeTruthy();
  expect(screen.getByText("1 run will wait on hold.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await waitFor(() => expect(api.execute.mock.calls[0]![0].map((row: { id: string }) => row.id)).toEqual(["step-a"]));
  expect(api.execute.mock.calls[0]![7]).toBe("stage");
});
it("deletes nothing when the FMS work could not be checked", async () => {
  api.prepare.mockResolvedValue([{ id: "step-a", task_template_id: null, kind: "fms_step", fms_instance_id: "run-1" }]);
  api.preview.mockRejectedValue(new Error("FMS deletion is not authorized"));
  render(<BulkDeleteDialog request={{ filter: {}, selected: ["step-a"] }} onClose={vi.fn()} onFinished={vi.fn()} />);
  fireEvent.click(await screen.findByRole("radio", { name: "Only the 1 chosen stage" }));
  expect(await screen.findByText("FMS deletion is not authorized")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Wrong" } });
  expect((screen.getByRole("button", { name: "Confirm deletion" }) as HTMLButtonElement).disabled).toBe(true);
});

it("shows an all-time FMS deletion without instructions about recurring tasks", async () => {
  api.prepare.mockResolvedValue([{ id: "step", task_template_id: null, kind: "fms_step", fms_instance_id: "run" }]);
  render(<BulkDeleteDialog request={{ filter: { range: "all_time", kind: "fms" }, selected: ["step"] }} onClose={vi.fn()} onFinished={vi.fn()} />);
  await screen.findByRole("radio", { name: "The entire run they belong to" });
  expect(screen.getByText(/All time\. Only your selected tasks/)).toBeTruthy();
  expect(screen.queryByText(/Recurring schedules continue|stops future generation/)).toBeNull();
});
