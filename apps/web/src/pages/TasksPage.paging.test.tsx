// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TasksPage } from "./TasksPage";

const mocks = vi.hoisted(() => ({ page: vi.fn(), feed: vi.fn(), tabs: vi.fn(), search: vi.fn(), categories: vi.fn(), prepare: vi.fn(), duties: vi.fn(), realtime: vi.fn(), verify: vi.fn(), list: vi.fn() }));
vi.mock("@jewelos/data/tasks/assignments", () => ({ fetchPersonTaskList: mocks.list }));
vi.mock("@/auth/AuthContext", async () => {
  const { builtinAccessContext } = await vi.importActual<typeof import("@jewelos/core")>("@jewelos/core");
  const profile = { id: "admin", tenant_id: "tenant", user_role: "admin" as const };
  return { useAuth: () => ({ profile, access: builtinAccessContext(profile) }) };
});
vi.mock("@/features/tasks/api", () => ({
  loadTaskPage: mocks.page, loadTaskFeed: mocks.feed,
  loadTaskTabCounts: mocks.tabs, loadTaskSearchPage: mocks.search,
  ensureMyRecurringTasks: mocks.prepare,
  loadTaskFeedReferenceData: mocks.categories,
  loadTaskAuthoringReferenceData: vi.fn(), createDelegationTask: vi.fn(),
  reviseTask: vi.fn(), updateTask: vi.fn(), uploadAndCompleteTask: vi.fn(),
  uploadTaskAttachment: vi.fn(), loadFmsTaskDeepLink: vi.fn(),
  loadMyOnDemandDuties: mocks.duties, startOnDemandDuty: vi.fn(),
}));
vi.mock("@/features/recurringTodo/api", async () => ({ ...await vi.importActual<typeof import("@/features/recurringTodo/api")>("@/features/recurringTodo/api"), verifyRecurringTask: mocks.verify }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: mocks.realtime }));
vi.mock("@/features/tasks/TaskCard", () => ({ TaskCard: ({ task, onAction }: { task: { title: string; isWatchedByViewer?: boolean; status?: string }; onAction: (action: { kind: "review"; decision: "verified"; note: string }) => Promise<void> }) => <div>{task.title}{task.status === "completed" ? <button onClick={() => { void onAction({ kind: "review", decision: "verified", note: "" }).catch(() => undefined); }}>Review completed task</button> : null}</div> }));
vi.mock("@/features/tasks/TaskAdminControls", () => ({ TaskAdminControls: () => null }));

vi.mock("@/features/tasks/fms/FmsTaskWorkspace", async () => {
  const { useEffect } = await import("react");
  return { FMS_TASKS_PATH: "/tasks?view=fms", FmsTaskWorkspace: ({ onCount }: { onCount?: (count: number) => void }) => {
    useEffect(() => { queueMicrotask(() => onCount?.(3)); }, [onCount]);
    return <p>Filtered FMS results: 3</p>;
  } };
});

const page = (title: string, total = 12000) => ({
  tasks: [{ id: title, title, task_type: "delegation", assignees: [], isWatchedByViewer: false }],
  total, counts: { pending: total, overdue: 20, completed: 10, open: total + 20 },
});
beforeEach(() => { mocks.verify.mockReset(); mocks.verify.mockResolvedValue(undefined); mocks.search.mockReset(); mocks.page.mockReset(); mocks.feed.mockReset(); mocks.tabs.mockReset(); mocks.categories.mockReset(); mocks.categories.mockResolvedValue({ categories: [] }); mocks.prepare.mockReset(); mocks.prepare.mockResolvedValue({ created: 0 }); mocks.duties.mockReset(); mocks.duties.mockResolvedValue([]); mocks.tabs.mockResolvedValue({ mine: 4, delegated: 7, inLoop: 2, all: 13 }); window.history.replaceState({}, "", "/tasks"); });
afterEach(cleanup);

describe("task workspace paging", () => {
  it("shows the active page and its total before requesting unopened totals or receiving categories", async () => {
    let finishPage: (value: ReturnType<typeof page>) => void = () => undefined;
    let finishTabs: (value: { delegated: number; fms: number }) => void = () => undefined;
    mocks.page.mockReturnValue(new Promise(resolve => { finishPage = resolve; }));
    mocks.tabs.mockReturnValue(new Promise(resolve => { finishTabs = resolve; }));
    mocks.categories.mockReturnValue(new Promise(() => {}));
    mocks.prepare.mockReturnValue(new Promise(() => {}));
    render(<TasksPage />);
    expect(mocks.page).toHaveBeenCalledTimes(1);
    expect(mocks.tabs).not.toHaveBeenCalled();
    expect(mocks.prepare).not.toHaveBeenCalled();

    await act(async () => { finishPage(page("Ready task", 80)); });
    expect(screen.getByText("Ready task")).toBeTruthy();
    expect(screen.getByRole("button", { name: "My Tasks (80)" })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Next" }).disabled).toBe(false);
    expect(mocks.tabs).toHaveBeenCalledTimes(1);
    expect(mocks.prepare).toHaveBeenCalledTimes(1);

    await act(async () => { finishTabs({ delegated: 2, fms: 9 }); });
    expect(screen.getByRole("button", { name: "FMS (9)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "My Tasks (80)" })).toBeTruthy();
  });

  it("shows one kind of work alone, keeps the tab's own number, and opens the person's whole list", async () => {
    mocks.page.mockImplementation((...args: unknown[]) => Promise.resolve(page(args[6] === "one_time" ? "One-time only" : "Everything", args[6] === "one_time" ? 1 : 80)));
    mocks.tabs.mockResolvedValue({ mine: 80, delegated: 2 });
    mocks.list.mockResolvedValue({ person: { id: "admin", name: "Admin" }, tasks: [{ kind: "one_time", item_id: "i1", task_id: "i1", title: "Call the plumber", schedule_kind: null, recurrence_rule: null, starts_on: null, planned_time: null, due_time: null, trigger_label: null, priority: "high", due_at: null, status: "pending", requires_upload: false, requires_form: false, shown: true }] });
    render(<TasksPage />);
    await screen.findByText("Everything");
    fireEvent.change(screen.getByLabelText("Type of task"), { target: { value: "one_time" } });
    expect(await screen.findByText("One-time only")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "My Tasks (80)" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "My task list" }));
    expect(await screen.findByText("Call the plumber")).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith(null, expect.anything());
  });

  it("does not call the person caught up while tasks are overdue", async () => {
    mocks.page.mockResolvedValue({ tasks: [], total: 0, counts: { pending: 0, overdue: 3, completed: 1, open: 3 } });
    render(<TasksPage />);
    expect(await screen.findByText("3 tasks are overdue")).toBeTruthy();
    expect(screen.queryByText("You're all caught up")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show overdue tasks" }));
    await waitFor(() => expect(mocks.page.mock.calls.at(-1)?.[3]).toBe("overdue"));
  });

  it("opens a task deep link while category labels are still loading", async () => {
    const taskId = "a2345678-1234-1234-1234-abcdef123456";
    window.history.replaceState({}, "", `/tasks?task_id=${taskId}`);
    mocks.feed.mockResolvedValue(page("Linked task").tasks);
    mocks.categories.mockReturnValue(new Promise(() => {}));
    render(<TasksPage />);
    expect(await screen.findByText("Linked task")).toBeTruthy();
    expect(mocks.feed).toHaveBeenCalledWith("admin", "", "", { tenantId: "tenant", recordId: taskId });
    expect(mocks.tabs).not.toHaveBeenCalled();
  });

  it("shows search results while the matching subsection badges are pending", async () => {
    mocks.page.mockResolvedValue(page("Board task"));
    mocks.search.mockResolvedValue({ ...page("Search result", 1), sections: { "Search result": "inLoop" } });
    mocks.tabs.mockImplementation((_all, _scope, _status, filters) => filters
      ? new Promise(() => {})
      : Promise.resolve({ mine: 4 }));
    render(<TasksPage />);
    await screen.findByText("Board task");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search all tasks" }), { target: { value: "held badge" } });
    expect(await screen.findByText("Search result")).toBeTruthy();
    expect(screen.getByText(/^1 results/)).toBeTruthy();
  });

  it("routes the delegator's review through the review contract without granting doer mutation", async () => {
    mocks.page.mockResolvedValue({ ...page("Review me", 1), tasks: [{ id: "review-task", title: "Review me", task_type: "delegation", status: "completed", verification_status: "pending", created_by: "admin", assignees: [{ id: "doer" }], isWatchedByViewer: false }] });
    render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Review completed task" }));
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledWith("review-task", "verified", ""));
  });

  it("does not send an In Loop person's review", async () => {
    mocks.page.mockResolvedValue({ ...page("Watched", 1), tasks: [{ id: "watched-task", title: "Watched", task_type: "delegation", status: "completed", verification_status: "pending", created_by: "someone-else", assignees: [{ id: "doer" }], isWatchedByViewer: true }] });
    render(<TasksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Review completed task" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("keeps restored FMS selected when it was opened from the In Loop URL", async () => {
    window.history.replaceState({ taskView: { version: 2, actorId: "admin", view: "fms", calendarScope: null, status: "pending", offset: 0, filters: { query: "", kind: "all", status: "all", priority: "all", from: "", to: "", subsection: "any", requirement: "all", sort: "due" } } }, "", "/tasks/in-loop");
    mocks.page.mockResolvedValue(page("Unexpected In Loop"));
    render(<TasksPage path="/tasks/in-loop" />);
    await screen.findByText("Filtered FMS results: 3");
    expect(screen.getByRole("button", { name: /^FMS/ }).getAttribute("aria-pressed")).toBe("true");
    expect(mocks.page).not.toHaveBeenCalled();
  });
  it("restores the originating task subsection, date scope and page", async () => {
    window.history.replaceState({ taskView: { version: 2, actorId: "admin", view: "delegated", calendarScope: "overall", status: "overdue", offset: 50, filters: { query: "", kind: "all", status: "all", priority: "all", from: "", to: "", subsection: "any", requirement: "all", sort: "due" } } }, "", "/tasks");
    mocks.page.mockResolvedValue(page("Returned task"));
    render(<TasksPage />);
    await screen.findByText("Returned task");
    await waitFor(() => expect(mocks.page).toHaveBeenLastCalledWith("admin", "tenant", "delegated", "overdue", 50, "overall"));
  });
  it("starts on Today even when an older version of the page remembered Overall", async () => {
    window.history.replaceState({ taskView: { actorId: "admin", view: "delegated", calendarScope: "overall", status: "overdue", offset: 50, filters: { query: "", kind: "all", status: "all", priority: "all", from: "", to: "", subsection: "any", requirement: "all", sort: "due" } } }, "", "/tasks");
    mocks.page.mockResolvedValue(page("Fresh task"));
    render(<TasksPage />);
    await screen.findByText("Fresh task");
    expect(mocks.page).toHaveBeenLastCalledWith("admin", "tenant", "mine", "pending", 0, "today");
  });
  it.each([["?scope=overall", "overall", "pending"], ["?view=delegated&scope=overdue&status=overdue", "overdue", "overdue"]])("lets a link's own range win: %s", async (search, scope, status) => {
    window.history.replaceState({}, "", `/tasks${search}`);
    mocks.page.mockResolvedValue(page("Linked"));
    render(<TasksPage />);
    await screen.findByText("Linked");
    expect(mocks.page).toHaveBeenLastCalledWith("admin", "tenant", expect.any(String), status, 0, scope);
  });
  it("does not present unloaded status counts as zero", async () => {
    mocks.page.mockImplementation(() => new Promise(() => {}));
    mocks.tabs.mockImplementation(() => new Promise(() => {}));
    render(<TasksPage />);
    expect(screen.queryAllByLabelText("0 tasks")).toHaveLength(0);
  });
  it("counts unopened FMS and ordinary tasks for Today, the default", async () => {
    mocks.page.mockResolvedValue(page("Task", 4));
    render(<TasksPage />);
    await screen.findByText("Task");
    expect(mocks.tabs).toHaveBeenCalledWith(true, "today", "pending", undefined, { dateScope: "today", scope: "all" }, "mine");
    expect(mocks.page).toHaveBeenCalledWith("admin", "tenant", "mine", "pending", 0, "today");
  });
  it("keeps searched counts and category drilldowns on the same filters including paged FMS results", async () => {
    mocks.page.mockResolvedValue(page("Board task"));
    mocks.search.mockResolvedValue({ ...page("Filtered task", 80), sections: { "Filtered task": "fms" } });
    mocks.tabs.mockImplementation((_all, _scope, _status, filters) => Promise.resolve(filters ? { mine: 12, delegated: 5, inLoop: 2, fms: 80, all: 99 } : { mine: 4 }));
    render(<TasksPage />);
    await screen.findByText("Board task");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search all tasks" }), { target: { value: "silver" } });
    await screen.findByText("Filtered task");
    await waitFor(() => expect(mocks.tabs).toHaveBeenCalledWith(true, "today", "pending", expect.objectContaining({ query: "silver", scope: "today" })));
    fireEvent.click(screen.getByRole("button", { name: "FMS (80)" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledWith("admin", "tenant", expect.objectContaining({ query: "silver", scope: "today", subsection: "fms" }), 0));
    expect(screen.queryByText("Filtered FMS results: 3")).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Search all tasks" })).toHaveProperty("value", "silver");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledWith("admin", "tenant", expect.objectContaining({ query: "silver", subsection: "fms" }), 50));
    fireEvent.click(screen.getByRole("button", { name: "Delegated (5)" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledWith("admin", "tenant", expect.objectContaining({ query: "silver", subsection: "delegated" }), 0));
  });

  it("keeps the whole FMS badge independent of the filtered workflow dataset", async () => {
    let finish: ((value: { mine: number; delegated: number; inLoop: number; fms: number; all: number }) => void) | undefined;
    mocks.tabs.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    window.history.replaceState({}, "", "/tasks?view=fms");
    render(<TasksPage />);
    await screen.findByText("Filtered FMS results: 3");
    expect(screen.queryByRole("button", { name: "FMS (3)" })).toBeNull();
    await act(async () => { finish?.({ mine: 4, delegated: 7, inLoop: 2, fms: 99, all: 112 }); });
    expect(screen.getByRole("button", { name: "FMS (99)" })).toBeTruthy();
  });

  it("shows anytime duties in the list itself, after every dated task, tagged Anytime (0629)", async () => {
    mocks.duties.mockResolvedValue([
      { templateId: "d1", title: "Greet customer", description: null, triggerLabel: "Per Customer", taskType: "delegation",
        priority: "medium", dueTime: null, requiresUpload: true, startedToday: 1, completedToday: 0, openCount: 1, openTaskId: "Started greeting", anytimeTaskIds: ["Started greeting"] },
      { templateId: "d2", title: "Polish the counter", description: null, triggerLabel: "As needed", taskType: "checklist",
        priority: "medium", dueTime: null, requiresUpload: false, startedToday: 0, completedToday: 0, openCount: 0, openTaskId: null, anytimeTaskIds: [] },
    ]);
    mocks.page.mockResolvedValue({ ...page("First of many", 2), tasks: [
      { id: "First of many", title: "First of many", task_type: "delegation", assignees: [], isWatchedByViewer: false },
      { id: "Started greeting", title: "Started greeting", task_type: "delegation", task_template_id: "d1", assignees: [], isWatchedByViewer: false },
    ] });
    render(<TasksPage />);
    await screen.findByText("First of many");
    const offered = await screen.findByText("Polish the counter");
    const dated = screen.getByText("First of many");
    // No closed bar to open: the duty is on the page, below the dated work.
    expect(screen.queryByRole("button", { name: /Anytime duties/ })).toBeNull();
    expect(dated.compareDocumentPosition(offered) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Do it today: Polish the counter" })).toBeTruthy();
    // A started one is in the list with the same plain tag; it is not offered twice.
    expect(screen.getAllByTestId("anytime-task-tag")).toHaveLength(1);
    expect(screen.queryByText("Greet customer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Overdue/ }));
    await waitFor(() => expect(screen.queryByText("Polish the counter")).toBeNull());
  });

  it("searches unopened subsections and restores the board on clear", async () => {
    mocks.page.mockResolvedValue(page("Board task"));
    mocks.search.mockResolvedValue({ ...page("Matching watched task", 1), sections: { "Matching watched task": "inLoop" } });
    render(<TasksPage />);
    await screen.findByText("Board task");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search all tasks" }), { target: { value: "watched" } });
    await screen.findByText("Matching watched task");
    expect(mocks.search).toHaveBeenCalledWith("admin", "tenant", expect.objectContaining({ query: "watched", subsection: "any" }), 0);
    expect(screen.getByText("In Loop", { selector: "span" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    await screen.findByText("Board task");
  });

  it("refreshes unopened My Tasks counts when recurring catch-up creates work", async () => {
    mocks.page.mockResolvedValue(page("Available task"));
    render(<TasksPage />);
    await screen.findByText("Available task");
    let finishPreparation: ((value: { created: number }) => void) | undefined;
    mocks.prepare.mockImplementationOnce(() => new Promise(resolve => { finishPreparation = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: /In Loop/ }));
    await waitFor(() => expect(finishPreparation).toBeTypeOf("function"));
    await waitFor(() => expect(screen.getByRole("button", { name: "My Tasks (4)" })).toBeTruthy());
    mocks.tabs.mockResolvedValue({ mine: 5, delegated: 7, inLoop: 12020, all: 13 });
    await act(async () => { finishPreparation?.({ created: 1 }); });
    await waitFor(() => expect(screen.getByRole("button", { name: "My Tasks (5)" })).toBeTruthy());
  });
  it("shows every authorized subsection count without opening the subsection", async () => {
    mocks.page.mockResolvedValue(page("First page", 4));
    render(<TasksPage />);
    await screen.findByText("First page");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Delegated (7)" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "In Loop (2)" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "All Tasks (13)" })).toBeTruthy();
    });
    expect(mocks.page).toHaveBeenCalledTimes(1);
  });
  it("keeps tasks usable when unopened subsection counts cannot refresh", async () => {
    mocks.page.mockResolvedValue(page("Available task"));
    mocks.tabs.mockRejectedValue(new Error("Counts temporarily unavailable"));
    render(<TasksPage />);
    await screen.findByText("Available task");
    expect(await screen.findByText(/Unable to refresh subsection counts/)).toBeTruthy();
  });
  it("keeps the current list after an interrupted refresh and replaces it on retry", async () => {
    mocks.page.mockResolvedValue(page("Available task"));
    render(<TasksPage />);
    await screen.findByText("Available task");
    mocks.page.mockRejectedValueOnce(new Error("Load task page", {
      cause: { code: "57014", message: "The request took too long. Please try again in a moment." },
    }));
    const refresh = mocks.realtime.mock.calls.at(-1)?.[0].refresh;
    await act(async () => { await refresh(); });
    expect(screen.getByText("Available task")).toBeTruthy();
    expect(screen.getByText(/Showing the last loaded list/)).toBeTruthy();
    mocks.page.mockResolvedValue(page("Current task"));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Current task");
    expect(screen.queryByText("Available task")).toBeNull();
  });
  it("uses complete counts and fetches only the selected page", async () => {
    mocks.page.mockResolvedValue(page("First page"));
    render(<TasksPage />);
    await screen.findByText("First page");
    expect(screen.getByText("1 - 50 of 12000")).toBeTruthy();
    expect(mocks.page).toHaveBeenCalledWith("admin", "tenant", "mine", "pending", 0, "today");
    expect(mocks.feed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(mocks.page).toHaveBeenCalledWith("admin", "tenant", "mine", "pending", 50, "today"));
    fireEvent.click(screen.getByRole("button", { name: /All Tasks/ }));
    await waitFor(() => expect(mocks.page).toHaveBeenCalledWith("admin", "tenant", "all", "pending", 0, "today"));
  });
  it("discards a late response after the selected tab changes", async () => {
    let finishOld: ((value: ReturnType<typeof page>) => void) | undefined;
    mocks.page.mockImplementation((_viewer: string, _tenant: string, view: string) => view === "mine"
      ? new Promise<ReturnType<typeof page>>((resolve) => { finishOld = resolve; })
      : Promise.resolve(page("Delegated page")));
    render(<TasksPage />);
    await waitFor(() => expect(mocks.page).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Delegated/ }));
    await screen.findByText("Delegated page");
    await act(async () => { finishOld?.(page("Old page")); });
    expect(screen.queryByText("Old page")).toBeNull();
    expect(screen.getByText("Delegated page")).toBeTruthy();
  });
  it("opens the tab, range and status a link names, and keeps the tabs on a linked task", async () => {
    mocks.page.mockResolvedValue(page("Delegated task", 3));
    window.history.replaceState({}, "", "/tasks?view=delegated&scope=today&status=completed");
    render(<TasksPage />);
    await waitFor(() => expect(mocks.page).toHaveBeenCalled());
    expect(mocks.page).toHaveBeenLastCalledWith("admin", "tenant", "delegated", "completed", 0, "today");
    expect(screen.getByRole("button", { name: /^Delegated/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "today" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();
    mocks.feed.mockResolvedValue([]);
    window.history.replaceState({}, "", "/tasks?task_id=4d130000-0000-0000-0000-000000000006&view=delegated");
    render(<TasksPage />);
    expect(screen.getByRole("button", { name: /^Delegated/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^My Tasks/ })).toBeTruthy();
  });

  it("keeps not-started anytime duties for the last page of a long list", async () => {
    mocks.duties.mockResolvedValue([{ templateId: "d2", title: "Polish the counter", description: null, triggerLabel: "As needed", taskType: "checklist",
      priority: "medium", dueTime: null, requiresUpload: false, startedToday: 0, completedToday: 0, openCount: 0, openTaskId: null, anytimeTaskIds: [] }]);
    mocks.page.mockResolvedValue(page("First of many", 120));
    render(<TasksPage />);
    await screen.findByText("First of many");
    await waitFor(() => expect(mocks.duties).toHaveBeenCalled());
    expect(screen.queryByText("Polish the counter")).toBeNull();
  });
});
