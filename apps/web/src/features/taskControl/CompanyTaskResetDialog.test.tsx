// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanyTaskResetDialog } from "./CompanyTaskResetDialog";

const api = vi.hoisted(() => ({ preview: vi.fn(), reset: vi.fn() }));
vi.mock("@jewelos/data/taskControl/companyTaskReset", () => ({
  COMPANY_TASK_RESET_CONFIRMATION: "DELETE ALL TASKS",
  previewCompanyTaskReset: api.preview,
  resetCompanyTasks: api.reset,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("requires the exact phrase and a reason before sending the confirmed snapshot", async () => {
  api.preview.mockResolvedValue({ tasks: 125, schedules: 18, imports: 0, snapshot: "preview" });
  api.reset.mockResolvedValue({ tasks: 125, schedules: 18, imports: 0 });
  const onDeleted = vi.fn().mockResolvedValue(undefined);
  render(<CompanyTaskResetDialog onClose={vi.fn()} onDeleted={onDeleted} />);

  await screen.findByText(/125 tasks and 18 recurring schedules/);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Confirm deletion" });
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Replace old tasks" } });
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Type DELETE ALL TASKS"), { target: { value: "DELETE ALL TASKS" } });
  fireEvent.click(button);

  await waitFor(() => expect(api.reset).toHaveBeenCalledWith(expect.anything(), "preview", "DELETE ALL TASKS", "Replace old tasks"));
  await screen.findByText(/Deleted 125 tasks and 18 recurring schedules/);
  expect(onDeleted).toHaveBeenCalledOnce();
});

it("shows a stale preview error without reporting a successful deletion", async () => {
  api.preview.mockResolvedValue({ tasks: 1, schedules: 0, imports: 0, snapshot: "preview" });
  api.reset.mockRejectedValue(new Error("Tasks changed. Close this dialog and preview the deletion again."));
  const onDeleted = vi.fn();
  render(<CompanyTaskResetDialog onClose={vi.fn()} onDeleted={onDeleted} />);
  await screen.findByText(/1 task and 0 recurring schedules/);
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Replace old tasks" } });
  fireEvent.change(screen.getByLabelText("Type DELETE ALL TASKS"), { target: { value: "DELETE ALL TASKS" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await screen.findByText(/Tasks changed/);
  expect(onDeleted).not.toHaveBeenCalled();
});
