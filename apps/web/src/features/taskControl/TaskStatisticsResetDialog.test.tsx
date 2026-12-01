// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskStatisticsResetDialog } from "./TaskStatisticsResetDialog";

const reset = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/data/taskControl/companyTaskReset", () => ({ resetTaskStatistics: reset }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("requires a reason and confirmation before resetting displayed task statistics", async () => {
  reset.mockResolvedValue("2026-12-01T12:00:00Z");
  const onReset = vi.fn().mockResolvedValue(undefined);
  render(<TaskStatisticsResetDialog onClose={vi.fn()} onReset={onReset} />);
  const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Reset statistics" });
  fireEvent.change(screen.getByLabelText("Type RESET TASK STATISTICS"), { target: { value: "RESET TASK STATISTICS" } });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Start tracking again" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(reset).toHaveBeenCalledWith(expect.anything(), "RESET TASK STATISTICS", "Start tracking again"));
  await screen.findByText(/Task statistics reset/);
  expect(onReset).toHaveBeenCalledOnce();
});
