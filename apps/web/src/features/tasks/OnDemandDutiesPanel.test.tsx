// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OnDemandDuty } from "@jewelos/core";
import { OnDemandDutiesPanel } from "./OnDemandDutiesPanel";

const api = vi.hoisted(() => ({ load: vi.fn(), start: vi.fn() }));
vi.mock("@/features/tasks/api", () => ({ loadMyOnDemandDuties: api.load, startOnDemandDuty: api.start }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function duty(index: number, overrides: Partial<OnDemandDuty> = {}): OnDemandDuty {
  return { templateId: `t${index}`, title: `Duty ${index}`, description: null, triggerLabel: "Per Customer", taskType: "checklist",
    priority: "medium", dueTime: "20:00:00", requiresUpload: false, startedToday: 0, completedToday: 0, openCount: 0, openTaskId: null, anytimeTaskIds: [], ...overrides };
}

it("renders nothing when the viewer has no anytime duties", async () => {
  api.load.mockResolvedValue([]);
  const { container } = render(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} />);
  await waitFor(() => expect(api.load).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("shows every duty at once, tagged in plain words, and starts one for today", async () => {
  api.load.mockResolvedValue([duty(1), duty(2, { triggerLabel: "As needed" })]);
  api.start.mockResolvedValue("task-1");
  const open = vi.fn();
  const loaded = vi.fn();
  render(<OnDemandDutiesPanel onLoaded={loaded} onOpenTask={open} reloadKey={0} />);
  expect(await screen.findByText("Duty 1")).toBeTruthy();
  expect(screen.getByText("Duty 2")).toBeTruthy();
  expect(screen.queryByRole("button", { expanded: false })).toBeNull();
  expect(screen.getAllByText("Anytime")).toHaveLength(2);
  expect(screen.getByText("Only if needed today · Per Customer")).toBeTruthy();
  expect(loaded).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ templateId: "t1" })]));
  fireEvent.click(screen.getByRole("button", { name: "Do it today: Duty 1" }));
  await waitFor(() => expect(api.start).toHaveBeenCalledWith("t1"));
  await waitFor(() => expect(open).toHaveBeenCalledWith("task-1"));
});

it("does not offer a duty that already has an open task (it is in the list above)", async () => {
  api.load.mockResolvedValue([duty(1, { openCount: 1, openTaskId: "task-open", anytimeTaskIds: ["task-open"] }), duty(2)]);
  render(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} />);
  expect(await screen.findByText("Duty 2")).toBeTruthy();
  expect(screen.queryByText("Duty 1")).toBeNull();
});

it("says a duty was done today and offers to do it again", async () => {
  api.load.mockResolvedValue([duty(1, { completedToday: 2 })]);
  render(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} />);
  expect(await screen.findByText("Done 2 times today")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Do again: Duty 1" })).toBeTruthy();
});

it("waits for the list's last page, and searches a long list", async () => {
  api.load.mockResolvedValue(Array.from({ length: 9 }, (_, index) => duty(index + 1)));
  const { rerender } = render(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} showCards={false} />);
  await waitFor(() => expect(api.load).toHaveBeenCalled());
  expect(screen.queryByText("Duty 1")).toBeNull();
  rerender(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} showCards />);
  expect(await screen.findByText("Duty 9")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search as-needed tasks"), { target: { value: "duty 7" } });
  expect(screen.getByText("Duty 7")).toBeTruthy();
  expect(screen.queryByText("Duty 1")).toBeNull();
});

it("shows a failure instead of hiding the duties silently", async () => {
  api.load.mockRejectedValue(new Error("Load as-needed duties: denied"));
  render(<OnDemandDutiesPanel onOpenTask={vi.fn()} reloadKey={0} />);
  expect(await screen.findByText("Load as-needed duties: denied")).toBeTruthy();
});
