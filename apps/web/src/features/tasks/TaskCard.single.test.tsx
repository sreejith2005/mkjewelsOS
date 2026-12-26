// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveTaskMutationCapability, type UserRole } from "@jewelos/core";
import { SectionChromeProvider } from "@/components/shell/sectionChrome";
import type { TaskBundle } from "./api";
import { TaskCard, type TaskCardAction } from "./TaskCard";
vi.mock("@/features/fms/FmsWorkContext", () => ({ FmsWorkContext: () => null }));
vi.mock("./TaskRemarks", () => ({ TaskRemarks: () => null }));
vi.mock("./TaskSupervision", () => ({ TaskSupervision: () => null }));
vi.mock("./TaskDetails", () => ({ TaskDetails: () => null }));

const step = (done = false) => ({ id: "item", item_text: "Call ten clients", is_completed: done, is_required: true, sort_order: 1, task_instance_id: "task-1", completed_at: null, completed_by: null, deleted_at: null });
// Only the fields a card reads; the rest of the feed row does not matter here.
const task = (overrides: Record<string, unknown> = {}) => ({
  id: "task-1", title: "REFFERENCE CALLS", description: "Ask each client for two references.\nNote the names.", status: "pending", task_type: "delegation", priority: "medium",
  planned_datetime: "2999-01-01T10:00:00Z", due_datetime: null, revised_datetime: null, actual_datetime: null, assignee_id: "doer", assignees: [{ id: "doer", name: "Asha" }], assigneeName: "Asha", assignerName: "Anita", created_by: "boss",
  checklists: [step()], requires_upload: false, requires_form: false, requires_remark: false, hasAttachment: false, hasFormSubmission: false, isWatchedByViewer: false, category_id: null, source: "manual", form_template_id: null, ...overrides,
}) as unknown as TaskBundle;
const phone = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: /max-width: (639|767)px/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
const frame = (node: ReactNode) => <SectionChromeProvider value={{ title: "Tasks", setTabs: () => undefined }}>{node}</SectionChromeProvider>;
type Act = (action: TaskCardAction) => Promise<unknown>;
const show = (value: TaskBundle, onAction: Act, { viewer = "doer", role = "staff", classic = true }: { viewer?: string; role?: UserRole; classic?: boolean } = {}) => {
  const capability = deriveTaskMutationCapability({ assigneeIds: value.assignees.map((person) => person.id), isWatcher: value.isWatchedByViewer, viewerId: viewer, viewerRole: role });
  const card = <TaskCard capability={capability} categoryLabel={null} onAction={onAction as never} task={value} viewerId={viewer} />;
  return render(classic ? frame(card) : card);
};
const done = { outcome: "completed", gates: [], review: false };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe.each([["computer, Classic", false, true], ["computer, Customize", false, false], ["phone, Classic", true, true], ["phone, Customize", true, false]])("a one-step task on a %s", (_name, small, classic) => {
  const start = (value: TaskBundle, onAction: Act = vi.fn().mockResolvedValue(done), options = {}) => { if (small) phone(); return { onAction, ...show(value, onAction, { classic, ...options }) }; };

  it("shows its title, whole description and step without being opened", () => {
    const { container } = start(task());
    expect(screen.getByText("REFFERENCE CALLS")).toBeTruthy();
    expect(screen.getByText(/Ask each client for two references/).textContent).toContain("Note the names.");
    expect(screen.getByRole("checkbox", { name: /Call ten clients.*Tick to complete REFFERENCE CALLS/ })).toBeTruthy();
    expect(container.querySelector("button button, button a, button input")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("completes in one tap, without opening, and claims it only once the server has answered", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { onAction } = start(task(), vi.fn(() => new Promise((resolve) => { answer = resolve; })));
    const box = screen.getByRole("checkbox");
    fireEvent.click(box); fireEvent.click(box); fireEvent.click(box);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({ kind: "complete_item", checklistId: "item" });
    // The tick is there at once; "Task completed" waits for the server.
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(box.getAttribute("aria-busy")).toBe("true");
    expect(box.textContent).toContain("Saving…");
    expect(screen.queryByText("Task completed")).toBeNull();
    answer(done);
    expect(await screen.findByText("Task completed")).toBeTruthy();
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back to unticked after a failure, says so, and lets the person try again", async () => {
    const { onAction } = start(task(), vi.fn().mockRejectedValueOnce(new Error("No connection")).mockResolvedValueOnce(done));
    fireEvent.click(screen.getByRole("checkbox"));
    expect((await screen.findByRole("alert")).textContent).toBe("No connection");
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("checkbox"));
    await screen.findByText("Task completed");
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it("names the file it still needs, and is not done", async () => {
    start(task({ requires_upload: true }), vi.fn().mockResolvedValue({ outcome: "checked", gates: ["upload"], review: false }));
    expect(screen.getByText("Upload the file to finish")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Tick this step\. Upload the file to finish/ }));
    expect(await screen.findByText("Ticked. Upload the file to finish")).toBeTruthy();
    expect(screen.queryByText("Task completed")).toBeNull();
  });

  it("offers the next action once the step is ticked", () => {
    start(task({ requires_upload: true, checklists: [step(true)] }));
    expect(screen.getByLabelText("Upload task: REFFERENCE CALLS")).toBeTruthy();
    cleanup();
    const { onAction } = start(task({ checklists: [step(true)] }));
    fireEvent.click(screen.getByRole("button", { name: "Complete task: REFFERENCE CALLS" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    return waitFor(() => expect(onAction).toHaveBeenCalledWith({ kind: "complete" }));
  });

  it.each([["someone In Loop", { isWatchedByViewer: true }, { viewer: "watcher" }], ["an administrator who is not doing it", {}, { viewer: "boss", role: "admin" }], ["someone else", {}, { viewer: "other" }], ["a finished task", { status: "completed", checklists: [step(true)] }, {}], ["a task waiting for cover", { status: "blocked" }, {}]])("never offers the tick to %s", (_who, overrides, options) => {
    start(task(overrides), vi.fn(), options);
    expect(screen.getByText("Call ten clients")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("keeps a longer checklist and work without one as they were", () => {
    start(task({ checklists: [step(true), { ...step(), id: "two" }] }));
    expect(document.querySelector("[data-single-item]")).toBeNull();
    cleanup();
    start(task({ checklists: [], description: "  " }));
    expect(document.querySelector("[data-single-item]")).toBeNull();
    expect(document.querySelector("[data-task-description]")).toBeNull();
  });
});

describe("a long description", () => {
  it("opens in place, on its own, without opening the task", () => {
    show(task({ description: "Long words. ".repeat(40) }), vi.fn());
    const more = screen.getByRole("button", { name: "Show more: REFFERENCE CALLS" });
    const toggle = screen.getByRole("button", { name: /View details/ });
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Show less: REFFERENCE CALLS" }).getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("needs no control when it is short", () => {
    show(task(), vi.fn());
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });
});

it("shows an opened card's step once", () => {
  show(task(), vi.fn());
  fireEvent.click(screen.getByRole("button", { name: /View details/ }));
  expect(screen.getAllByText("Call ten clients")).toHaveLength(1);
});
