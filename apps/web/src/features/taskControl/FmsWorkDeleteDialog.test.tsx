// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskRow } from "@/features/taskEvidence/types";

const api = vi.hoisted(() => ({ preview: vi.fn(), remove: vi.fn(), cancel: vi.fn() }));
vi.mock("@jewelos/data/taskControl/fmsRuntimeDeletion", async () => ({
  ...await vi.importActual<typeof import("@jewelos/data/taskControl/fmsRuntimeDeletion")>("@jewelos/data/taskControl/fmsRuntimeDeletion"),
  previewFmsDeletion: api.preview, deleteFmsRuntimeWork: api.remove,
}));
vi.mock("@jewelos/data/taskControl/fmsWork", () => ({ cancelTaskControlFmsWork: api.cancel }));
const { FmsWorkDeleteDialog } = await import("./FmsWorkDeleteDialog");
const { FmsDeletionStaleError } = await import("@jewelos/data/taskControl/fmsRuntimeDeletion");

const row = { task_id: "visit", task_title: "Polish", task_type: "fms", work_kind: "fms_step", work_context: "Repair · FMS-1", task_status: "overdue", assignee_names: "Asha, Bina", planned_datetime: "2026-12-20T06:30:00Z" } as TaskRow;
const counts = { stages: 1, open: 1, completed: 0, assignments: 2, task_mirrors: 0, notifications: 1, forms_kept: 0, files_kept: 0, customer_history_kept: 0 };
const base = { instance_id: "run", reference_number: "FMS-1", flow_name: "Repair", run_status: "active", stage_name: "Polish", visit_number: 2, linked_runs: [], blocked: null, removes_history: false,
  visits: [{ id: "visit", stage_name: "Polish", visit_number: 2, status: "overdue", due: "2026-12-20T06:30:00Z", done_at: null, assignees: ["Asha", "Bina"] }] };
const stage = { ...base, scope: "stage", target_id: "visit", counts, holds_run: true, typed_confirmation: false, token: "stage-token" };
const run = { ...base, scope: "run", target_id: "run", counts: { ...counts, stages: 4, completed: 3, assignments: 5, forms_kept: 2, files_kept: 1 }, holds_run: false, removes_history: true, typed_confirmation: true, token: "run-token",
  linked_runs: [{ reference_number: "FMS-9", flow_name: "Delivery", status: "active" }] };
beforeEach(() => { api.preview.mockResolvedValue({ stage, run }); api.remove.mockResolvedValue({ outcome: "deleted", reference_number: "FMS-1", run_on_hold: true }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const open = () => { const done = vi.fn().mockResolvedValue(undefined), close = vi.fn(); render(<FmsWorkDeleteDialog onClose={close} onDone={done} row={row} />); return { done, close }; };
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const reason = (value: string) => fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value } });

it("offers the two scopes with what each would do, and chooses neither", async () => {
  open();
  const only = await screen.findByRole("radio", { name: /Only this stage/ }) as HTMLInputElement;
  const entire = screen.getByRole("radio", { name: /The entire run FMS-1/ }) as HTMLInputElement;
  await waitFor(() => expect(only.disabled).toBe(false));
  expect([only.checked, entire.checked]).toEqual([false, false]);
  expect(button("Delete").disabled).toBe(true);
  expect(screen.getByText(/Polish \(visit 2\) · 2 assignments/)).toBeTruthy();
  expect(screen.getByText(/4 stages: 1 open, 3 finished · 5 assignments/)).toBeTruthy();
  expect(screen.getByText(/2 submitted forms, 1 uploaded file/)).toBeTruthy();
  expect(screen.getByText("Delivery FMS-9 (Active)")).toBeTruthy();
  expect(screen.getByText("The run waits on hold. Resume or cancel it from the run.")).toBeTruthy();
  expect(screen.getByText(/Overdue · Asha, Bina · Due/)).toBeTruthy();
});

it("deletes only the stage, after a reason, with the previewed state", async () => {
  const { done } = open();
  fireEvent.click(await screen.findByRole("radio", { name: /Only this stage/ }));
  expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
  expect(button("Delete this stage").disabled).toBe(true);
  reason("Raised twice");
  fireEvent.click(button("Delete this stage"));
  fireEvent.click(button("Deleting…"));
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(api.remove).toHaveBeenCalledTimes(1);
  expect(api.remove).toHaveBeenCalledWith(expect.objectContaining({ scope: "stage", token: "stage-token" }), "Raised twice", "");
  expect(api.cancel).not.toHaveBeenCalled();
});

it("needs DELETE typed exactly for a run, and asks again after the choice changes", async () => {
  open();
  fireEvent.click(await screen.findByRole("radio", { name: /The entire run/ }));
  reason("Test run");
  const type = (value: string) => fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), { target: { value } });
  type("delete");
  expect(button("Delete the entire run").disabled).toBe(true);
  type("DELETE");
  expect(button("Delete the entire run").disabled).toBe(false);
  fireEvent.click(screen.getByRole("radio", { name: /Only this stage/ }));
  fireEvent.click(screen.getByRole("radio", { name: /The entire run/ }));
  expect(button("Delete the entire run").disabled).toBe(true);
});

it("makes the person look again when the work moved on", async () => {
  api.remove.mockRejectedValueOnce(new FmsDeletionStaleError("This work changed since the preview. Check it again."));
  const { done } = open();
  fireEvent.click(await screen.findByRole("radio", { name: /Only this stage/ }));
  reason("Raised twice");
  fireEvent.click(button("Delete this stage"));
  await screen.findByText(/changed since the preview/);
  expect(button("Delete this stage").disabled).toBe(true);
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(button("Check again"));
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(button("Delete this stage").disabled).toBe(false));
});

it("says why a scope is not possible instead of offering it", async () => {
  api.preview.mockResolvedValue({ stage: { ...stage, blocked: "join_waiting" }, run: { ...run, blocked: "history_super_admin" } });
  open();
  expect(await screen.findByText(/A later step is waiting for this finished step/)).toBeTruthy();
  expect(screen.getByText(/Only a Super Admin can delete that/)).toBeTruthy();
  expect(screen.getAllByRole("radio").every((radio) => (radio as HTMLInputElement).disabled)).toBe(true);
});

it("keeps cancelling a run as its own action, and offers nothing when the preview fails", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel the run instead" }));
  expect(screen.getByRole("dialog", { name: "Cancel FMS run" })).toBeTruthy();
  expect(screen.getByText(/Completed steps, submitted forms and history are kept/)).toBeTruthy();
  cleanup();
  api.preview.mockRejectedValue(new Error("FMS deletion is not authorized"));
  open();
  expect(await screen.findByText(/not authorized/)).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
  expect(button("Delete").disabled).toBe(true);
});
