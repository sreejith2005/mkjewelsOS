// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DelegatedWork } from "@jewelos/core";
import type { SupervisedWorkPage } from "@jewelos/core/processCoordinators";
import type { HomeSummary, HomeTask } from "@/features/analytics/types";
import { HomeView } from "./HomeView";

const mocks = vi.hoisted(() => ({ calendar: vi.fn(), delegated: vi.fn(), supervised: vi.fn(), layout: vi.fn(), saveLayout: vi.fn(), myDay: vi.fn(), calStatus: vi.fn(), calEvents: vi.fn(), calSync: vi.fn() }));
const now = new Date();
const inDays = (days: number, hour = 15) => { const date = new Date(now); date.setDate(date.getDate() + days); date.setHours(hour, 0, 0, 0); return date.toISOString(); };
const task = (id: string, title: string, due: string, overdue = false): HomeTask => ({ id, title, due_at: due, status: "pending", priority: "medium", overdue } as unknown as HomeTask);
const tomorrowWeekday = new Date(inDays(1)).getDay();
const summary: HomeSummary = {
  generated_at: now.toISOString(), tenant_local_date: now.toISOString().slice(0, 10), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  profile: { id: "me", name: "Me", role: "staff", branch_id: "b", branch_name: "Main", department_id: "d", department_name: null, working_status: "working" },
  tasks: [task("t1", "Polish display case", inDays(0, 23)), task("t2", "Call the supplier", inDays(1))],
  fms_stages: [], fms_starters: [], forms_awaiting_submission: [], crm_followups: [],
  unread_notifications: 3, availability_status: null, recent_activity: [], quick_actions: [],
};
const delegated: DelegatedWork = {
  open: 1, overdue: 1, completed_recent: 1, completed_late: 0, completed_days: 7,
  rows: [
    { task_id: "d1", title: "Count the stock", status: "pending", priority: "high", due: inDays(-1), completed_at: null, overdue: true, late: false, assignees: "Neha" },
    { task_id: "d2", title: "Send the invoice", status: "completed", priority: "medium", due: inDays(-2), completed_at: inDays(-2, 10), overdue: false, late: false, assignees: "Ravi" },
  ],
};
const supervised = (isCoordinator: boolean): SupervisedWorkPage => ({
  coordinatorId: "me", canAll: false, isCoordinator, total: 1, doers: [],
  counts: { open: isCoordinator ? 3 : 0, overdue: 1, today: 1, upcoming: 1, no_date: 0, completed: 0, needs_follow_up: 2, escalated: 0 },
  rows: isCoordinator ? [{ work_id: "w1", kind: "task", task_id: "s1", stage_id: null, instance_id: null, title: "Repair order 42", reference_number: null, due: inDays(-1), status: "pending", priority: null, done_at: null, bucket: "overdue", doer_ids: ["x"], doer_names: "Kiran", department_names: null, temporary: false, follow_ups: 0, last_follow_up_at: null, last_action: null, escalated: false, next_follow_up_at: null, supervised_since: null }] : [],
});

vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ branch: null, profile: { id: "me", tenant_id: "tenant-1", user_role: "staff", employee_name: "Meera Shah" } }) }));
vi.mock("@/features/analytics/useAsyncData", () => ({ useAsyncData: () => ({ data: summary, error: null, loading: false, retry: vi.fn() }) }));
vi.mock("@/features/analytics/api", () => ({ fetchHomeSummary: vi.fn(), fetchEmployeeTaskProgress: vi.fn() }));
vi.mock("@/features/notifications/api", () => ({ subscribeToInbox: () => () => undefined }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));
vi.mock("@jewelos/data/tasks/delegation", () => ({ loadMyDelegatedWork: mocks.delegated }));
vi.mock("@jewelos/data/tasks/supervisedWork", () => ({ fetchSupervisedWork: mocks.supervised }));
vi.mock("@/features/analytics/DashboardView", () => ({ DashboardView: ({ embedded }: { embedded?: boolean }) => <p>Reports body {embedded ? "embedded" : "page"}</p> }));
vi.mock("@jewelos/data/calendar/google", () => ({ loadGoogleCalendarStatus: mocks.calStatus, loadGoogleCalendarEvents: mocks.calEvents, syncGoogleCalendars: mocks.calSync }));
vi.mock("@jewelos/data/home/layout", () => ({ loadHomeLayoutV2: mocks.layout, saveHomeLayoutV2: mocks.saveLayout }));
vi.mock("@jewelos/data/home/myDay", () => ({ loadHomeMyWork: mocks.myDay }));
vi.mock("@jewelos/data/home/calendar", () => ({ loadHomeCalendar: mocks.calendar }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); mocks.calendar.mockResolvedValue(null); mocks.layout.mockResolvedValue({ hidden: [], order: [] }); mocks.myDay.mockRejectedValue(new Error("not loaded")); mocks.saveLayout.mockResolvedValue({ orderSaved: true }); mocks.calStatus.mockResolvedValue({ connected: false }); mocks.calSync.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); mocks.delegated.mockReset(); mocks.supervised.mockReset(); });

describe("Home reporting and follow-ups", () => {
  it("shows one set of figures, Total tasks, Pending, Done and Overdue, with no repeated cards", async () => {
    mocks.delegated.mockResolvedValue(delegated);
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    expect(screen.queryByText("High priority")).toBeNull();
    expect(screen.queryByText("Unread notifications")).toBeNull();
    const figures = screen.getByRole("group", { name: "Your figures for today" });
    expect(within(figures).getAllByRole("button").map((button) => button.textContent ?? "")).toEqual([
      expect.stringContaining("Total tasks"), expect.stringContaining("Pending"), expect.stringContaining("Done"), expect.stringContaining("Overdue"),
    ]);
    expect(screen.queryByText("Your overdue")).toBeNull();
    expect(await screen.findByRole("heading", { name: /Delegated by you/ })).toBeTruthy();
  });

  it("starts on Today, counts tasks and FMS work together, and switches to Overall", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    mocks.myDay.mockImplementation((range: string) => Promise.resolve(range === "today"
      ? { total: 6, pending: 1, done: 4, overdue: 1 }
      : { total: 20, pending: 3, done: 15, overdue: 2 }));
    const navigate = vi.fn();
    render(<HomeView onNavigate={navigate} />);
    expect(await screen.findByText("4 of 6 tasks for today are done.")).toBeTruthy();
    expect(screen.getByText("Today’s Completion")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Today" }).getAttribute("aria-pressed")).toBe("true");
    const today = screen.getByRole("group", { name: "Your figures for today" });
    // The cards count up to their value; wait for the final numbers.
    await waitFor(() => expect(within(today).getByRole("button", { name: /Total tasks/ }).textContent).toMatch(/^6/), { timeout: 2000 });
    await waitFor(() => expect(within(today).getByRole("button", { name: /Done/ }).textContent).toMatch(/^4/), { timeout: 2000 });
    expect(within(today).getByRole("button", { name: /Pending/ }).textContent).toMatch(/^1/);
    expect(within(today).getByRole("button", { name: /Overdue/ }).textContent).toMatch(/^1/);
    fireEvent.click(within(today).getByRole("button", { name: /Done/ }));
    expect(navigate).toHaveBeenCalledWith("/tasks?view=mine&scope=today&status=completed");
    fireEvent.click(screen.getByRole("button", { name: "Overall" }));
    expect(await screen.findByText("15 of 20 tasks are done.")).toBeTruthy();
    expect(screen.getByText("Your Completion")).toBeTruthy();
    const overall = screen.getByRole("group", { name: "Your figures overall" });
    await waitFor(() => expect(within(overall).getByRole("button", { name: /Total tasks/ }).textContent).toMatch(/^20/), { timeout: 2000 });
    fireEvent.click(within(overall).getByRole("button", { name: /Overdue/ }));
    expect(navigate).toHaveBeenLastCalledWith("/tasks?view=mine&scope=overdue&status=overdue");
    expect(mocks.myDay).toHaveBeenCalledWith("overall", expect.anything());
  });

  it("lets any day of the week be chosen to see what is due then", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    const week = screen.getByRole("group", { name: "This week: choose a day" });
    const days = within(week).getAllByRole("button");
    expect(days).toHaveLength(7);
    expect(screen.getByRole("list", { name: "Due today" }).textContent).toContain("Polish display case");
    // Tomorrow is in this week unless today is Sunday.
    if (now.getDay() !== 0) {
      const tomorrow = days[(tomorrowWeekday + 6) % 7]!;
      fireEvent.click(tomorrow);
      expect(tomorrow.getAttribute("aria-pressed")).toBe("true");
      const list = screen.getByRole("list", { name: /^Due (?!today)/ });
      expect(list.textContent).toContain("Call the supplier");
      expect(list.textContent).not.toContain("Polish display case");
    }
  });

  it("puts work you delegated on the calendar card too, from get_home_calendar", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    mocks.calendar.mockResolvedValue([
      { id: "t1", title: "Polish display case", due: inDays(0, 23), status: "pending", priority: "medium", overdue: false, delegated: false, assignees: "Meera Shah" },
      { id: "g1", title: "DEMO", due: inDays(0, 22), status: "pending", priority: "high", overdue: false, delegated: true, assignees: "SREEJITH MADHAVADAS" },
    ]);
    const navigate = vi.fn();
    render(<HomeView onNavigate={navigate} />);
    const list = await screen.findByRole("list", { name: "Due today" });
    await waitFor(() => expect(list.textContent).toContain("DEMO"));
    expect(list.textContent).toContain("Delegated to SREEJITH MADHAVADAS");
    expect(list.textContent).toContain("Polish display case");
    expect(screen.getByText(/1 due today · 1 delegated/)).toBeTruthy();
    fireEvent.click(within(list).getByText("DEMO"));
    expect(navigate).toHaveBeenCalledWith("/tasks?task_id=g1&view=delegated");
  });

  it("before 0527, still shows open delegated work on the calendar card", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [{ task_id: "d3", title: "Check the vault", status: "pending", priority: "medium", due: inDays(0, 22), completed_at: null, overdue: false, late: false, assignees: "Neha" }] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Due today" });
    await waitFor(() => expect(list.textContent).toContain("Check the vault"));
    expect(list.textContent).toContain("Delegated to Neha");
    expect(list.textContent).toContain("Polish display case");
  });

  it("shows what you delegated, with completions and the people doing it", async () => {
    mocks.delegated.mockResolvedValue(delegated);
    mocks.supervised.mockResolvedValue(supervised(false));
    const navigate = vi.fn();
    render(<HomeView onNavigate={navigate} />);
    const open = await screen.findByRole("list", { name: "Still open" });
    expect(open.textContent).toContain("Count the stock");
    expect(open.textContent).toContain("Neha");
    expect(open.textContent).toContain("Overdue");
    expect(screen.getByRole("list", { name: "Completed" }).textContent).toContain("Ravi");
    fireEvent.click(screen.getByText("Count the stock"));
    expect(navigate).toHaveBeenCalledWith("/tasks?task_id=d1&view=delegated");
    expect(screen.queryByText("Follow-ups for you")).toBeNull();
  });

  it("gives Process Coordinators their follow-ups on Home", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(true));
    const navigate = vi.fn();
    render(<HomeView onNavigate={navigate} />);
    await vi.advanceTimersByTimeAsync(700);
    const list = await screen.findByRole("list", { name: "Supervised work to follow up" });
    expect(list.textContent).toContain("Repair order 42");
    expect(list.textContent).toContain("not followed up");
    fireEvent.click(screen.getByRole("button", { name: /Supervising/ }));
    expect(navigate).toHaveBeenCalledWith("/tasks?view=supervising");
  });
});

describe("Customise Home", () => {
  it("hides a section and saves the choice for the person", async () => {
    mocks.delegated.mockResolvedValue(delegated);
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    expect(await screen.findByRole("list", { name: "Still open" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Customise" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Customise Home" })).getByRole("checkbox", { name: /Delegated and follow-ups/ }));
    expect(screen.queryByRole("list", { name: "Still open" })).toBeNull();
    expect(mocks.saveLayout).toHaveBeenCalledWith(null, { hidden: ["follow_ups"], order: [] });
    expect(screen.getByRole("heading", { name: /Needs attention now/ })).toBeTruthy();
  });

  it("moves a section up and saves the new order", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Customise" }));
    const dialog = screen.getByRole("dialog", { name: "Customise Home" });
    expect((within(dialog).getByRole("button", { name: "Move My tasks up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Move Your work up" }));
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalledWith(null, { hidden: [], order: ["quick_delegation", "my_tasks", "attention", "work", "follow_ups", "reports"] }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Move Your work up" }));
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenLastCalledWith(null, { hidden: [], order: ["quick_delegation", "my_tasks", "work", "attention", "follow_ups", "reports"] }));
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");
    expect(headings.findIndex((text) => text.includes("Your work"))).toBeLessThan(headings.findIndex((text) => text.includes("Needs attention now")));
  });

  it("shows delegated work and follow-ups as two tabs of one card", async () => {
    mocks.delegated.mockResolvedValue(delegated);
    mocks.supervised.mockResolvedValue(supervised(true));
    render(<HomeView onNavigate={vi.fn()} />);
    await vi.advanceTimersByTimeAsync(700);
    const tabs = await screen.findByRole("tablist", { name: "Delegated and follow-ups" });
    expect(within(tabs).getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("list", { name: "Still open" })).toBeTruthy();
    fireEvent.click(within(tabs).getByRole("tab", { name: /Follow-ups for you/ }));
    expect(screen.queryByRole("list", { name: "Still open" })).toBeNull();
    expect(screen.getByRole("list", { name: "Supervised work to follow up" })).toBeTruthy();
  });

  it("starts from the saved layout", async () => {
    mocks.layout.mockResolvedValue({ hidden: ["work", "attention"], order: [] });
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Your work/ })).toBeNull());
    expect(screen.queryByRole("heading", { name: /Needs attention now/ })).toBeNull();
    expect(screen.getByRole("group", { name: "This week: choose a day" })).toBeTruthy();
  });
});

describe("Home includes the Dashboard", () => {
  it("shows the reports on Home for people with Dashboard access, and only for them", async () => {
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView canReports onNavigate={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Reports" })).toBeTruthy();
    expect(await screen.findByText("Reports body embedded")).toBeTruthy();
    cleanup();
    render(<HomeView onNavigate={vi.fn()} />);
    expect(screen.queryByRole("heading", { name: "Reports" })).toBeNull();
  });
});

describe("Google Calendar on Home", () => {
  it("shows the day's Google events when the calendar is connected", async () => {
    mocks.calStatus.mockResolvedValue({ connected: true });
    mocks.calEvents.mockResolvedValue({ connected: true, events: [{ id: "g1", title: "Supplier visit", start: inDays(0, 16), end: inDays(0, 17), allDay: false, link: "https://calendar.google.com/e/g1" }] });
    mocks.delegated.mockResolvedValue({ ...delegated, rows: [] });
    mocks.supervised.mockResolvedValue(supervised(false));
    render(<HomeView onNavigate={vi.fn()} />);
    const list = await screen.findByRole("list", { name: "Google Calendar today" });
    expect(list.textContent).toContain("Supplier visit");
    expect(mocks.calSync).toHaveBeenCalledTimes(1);
  });
});
