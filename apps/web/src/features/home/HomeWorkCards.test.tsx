// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeSummary } from "@/features/analytics/types";
import { HomeView } from "./HomeView";
import { buildWorkCards, dueLabel, HomeWorkCards, nextWork } from "./HomeWorkCards";

const task = (id: string, task_type: string, extra: Partial<HomeSummary["tasks"][number]> = {}): HomeSummary["tasks"][number] =>
  ({ id, title: `Task ${id}`, task_type, status: "pending", priority: "medium", due_at: "2026-09-23T12:00:00Z", overdue: false, checklist_completion: null, ...extra });

const summary: HomeSummary = {
  generated_at: "2026-09-23T04:00:00Z",
  tenant_local_date: "2026-09-23",
  timezone: "Asia/Kolkata",
  profile: { id: "user-1", name: "Asha Rao", role: "staff", branch_id: "branch-1", branch_name: "Main", department_id: "dept-1", department_name: null, working_status: "working" },
  tasks: [
    { ...task("11111111-1111-1111-1111-111111111111", "delegation"), title: "Polish display tray" },
    { ...task("22222222-2222-2222-2222-222222222222", "checklist", { overdue: true }), title: "Open the safe" },
  ],
  fms_stages: [],
  fms_starters: [{ id: "starter-1", fms_flow_id: "flow-1", form_template_id: "form-1", form_name: "Lead form", flow_name: "Instagram leads", stage_name: "Start", assigned_at: "2026-09-23T04:00:00Z" }],
  forms_awaiting_submission: [{ task_id: "11111111-1111-1111-1111-111111111111", form_template_id: "form-2", form_name: "Tray check", task_title: "Polish display tray", due_at: "2026-09-23T12:00:00Z" }],
  crm_followups: [{ id: "follow-1", client_id: "client-1", subject: "Call about bangles", due_date: "2026-09-23", status: "open", overdue: false }],
  unread_notifications: 0,
  availability_status: null,
  recent_activity: [],
  quick_actions: [],
};

vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ branch: null, profile: { id: "user-1", tenant_id: "tenant-1", user_role: "staff", employee_name: "Asha Rao" } }) }));
vi.mock("@/features/analytics/useAsyncData", () => ({ useAsyncData: () => ({ data: summary, error: null, loading: false, retry: vi.fn() }) }));
vi.mock("@/features/analytics/api", () => ({ fetchHomeSummary: vi.fn() }));
vi.mock("@/features/notifications/api", () => ({ subscribeToInbox: () => () => undefined }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));

afterEach(() => { cleanup(); });

describe("Home work cards", () => {
  it("limits the preview to five items while keeping the full count and task link", () => {
    const onNavigate = vi.fn();
    render(<HomeWorkCards data={{ ...summary, tasks: Array.from({ length: 9 }, (_, index) => task(`preview-${index}`, "checklist")) }} onNavigate={onNavigate} />);
    const card = within(screen.getByRole("article", { name: "Daily Checklist" }));
    expect(card.getAllByRole("listitem")).toHaveLength(5);
    expect(card.getByLabelText("9 waiting")).toBeTruthy();
    expect(card.queryByText("Task preview-5")).toBeNull();
    expect(card.getByText("Showing 5 of 9. See the full list in Tasks.")).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: "Open all tasks" }));
    expect(onNavigate).toHaveBeenCalledWith("/tasks");
  });
  it("puts each kind of work in its own card with a count", () => {
    render(<HomeView onNavigate={vi.fn()} />);
    const checklist = screen.getByRole("article", { name: "Daily Checklist" });
    const mine = screen.getByRole("article", { name: "My Tasks" });
    const fms = screen.getByRole("article", { name: "FMS Tasks" });

    expect(within(checklist).getByText("Open the safe")).toBeTruthy();
    expect(within(checklist).getByText("1 overdue")).toBeTruthy();
    expect(within(mine).getByText("Polish display tray")).toBeTruthy();
    expect(within(mine).getByText("Form: Tray check")).toBeTruthy();
    expect(within(fms).getByText("Instagram leads")).toBeTruthy();
    expect(within(fms).getByText("Starting form: Lead form")).toBeTruthy();
    expect(within(mine).getByLabelText("1 waiting")).toBeTruthy();
  });

  it("opens the exact task or FMS work, and the full lists from each card", () => {
    const onNavigate = vi.fn();
    render(<HomeView onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: /Polish display tray/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("/tasks?task_id=11111111-1111-1111-1111-111111111111&view=mine");
    fireEvent.click(screen.getByRole("button", { name: /Instagram leads/ }));
    expect(onNavigate.mock.lastCall?.[0]).toContain("starter");
    fireEvent.click(within(screen.getByRole("article", { name: "FMS Tasks" })).getByRole("button", { name: "Open FMS tasks" }));
    expect(onNavigate).toHaveBeenLastCalledWith("/tasks?view=fms");
  });

  it("switches cards from the labelled switcher", () => {
    render(<HomeView onNavigate={vi.fn()} />);
    const fmsTab = screen.getByRole("button", { name: "Show FMS Tasks, 1 waiting" });
    expect(screen.getByRole("button", { name: "Show Daily Checklist, 1 waiting" }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(fmsTab);
    expect(fmsTab.getAttribute("aria-current")).toBe("true");
  });

  it("shows a friendly empty state", () => {
    const cards = buildWorkCards({ ...summary, tasks: [], fms_starters: [] });
    expect(cards.map((card) => card.items.length)).toEqual([0, 0, 0]);
    expect(cards.map((card) => card.emptyTitle)).toEqual(["Checklist clear", "All caught up", "No steps waiting"]);
  });

  it("marks a count as partial when the server list hit its limit", () => {
    const tasks = Array.from({ length: 10 }, (_, index) => task(`t${index}`, "delegation"));
    const mine = buildWorkCards({ ...summary, tasks }).find((card) => card.id === "mine");
    expect(mine?.items).toHaveLength(10);
    expect(mine?.capped).toBe(true);
  });

  it("hides the old CRM follow-ups since the CRM cutover", () => {
    render(<HomeView onNavigate={vi.fn()} />);
    expect(screen.queryByText("CRM Follow-ups Due")).toBeNull();
    expect(screen.queryByText(/Call about bangles/)).toBeNull();
  });
});

it("labels due times relative to today in the company timezone", () => {
  const now = new Date("2026-09-23T06:00:00Z");
  expect(dueLabel("2026-09-23T12:00:00Z", "Asia/Kolkata", now)).toMatch(/^Today, 5:30/);
  expect(dueLabel("2026-09-24T04:00:00Z", "Asia/Kolkata", now)).toMatch(/^Tomorrow, 9:30/);
  expect(dueLabel(null, "Asia/Kolkata", now)).toBe("No due time");
});

it("distinguishes otherwise identical FMS actions by a short number, never the long reference", () => {
  const stages = ["FMS-20261109-00000041", "FMS-20261109-00000042"].map((reference_number, index) => ({ stage_id: `visit-${index}`, instance_id: `instance-${index}`, form_template_id: "form", form_name: "Call form", reference_number, instance_title: "Instagram leads", stage_name: "Introduction call", status: "pending", planned_datetime: null, sla_breached: false }));
  summary.fms_stages = stages;
  render(<HomeView onNavigate={vi.fn()} />);
  // In "Do next" and in the FMS card.
  expect(screen.getAllByText("Instagram leads — Introduction call · #41")).toHaveLength(2);
  expect(screen.getAllByText("Instagram leads — Introduction call · #42")).toHaveLength(2);
  expect(screen.queryByText(/FMS-2026/)).toBeNull();
  summary.fms_stages = [];
});

describe("Do next", () => {
  const stage = (id: string, planned_datetime: string | null, extra: Partial<HomeSummary["fms_stages"][number]> = {}): HomeSummary["fms_stages"][number] =>
    ({ stage_id: id, instance_id: `run-${id}`, form_template_id: null, form_name: null, reference_number: "FMS-20260923-00000001", instance_title: "ZZ100", stage_name: "Quality check", status: "in_progress", planned_datetime, sla_breached: false, record_name: "ZZ100", record_name_generic: false, ...extra });
  it("puts FMS steps with the tasks: late first, then by due time, starting forms last", () => {
    const rows = nextWork({ ...summary, fms_stages: [stage("later", "2026-10-01T10:00:00Z"), stage("late", "2026-09-22T10:00:00Z")] });
    expect(rows.map((row) => row.key)).toEqual(["late", "22222222-2222-2222-2222-222222222222", "11111111-1111-1111-1111-111111111111", "later", "starter-1"]);
    expect(rows[0]).toMatchObject({ title: "ZZ100 · Quality check", overdue: true });
    expect(rows[3]!.path).toContain("stage=later");
  });
  it("shows a step due next week when nothing else waits", () => {
    expect(nextWork({ ...summary, tasks: [], fms_starters: [], fms_stages: [stage("later", "2026-10-01T10:00:00Z")] })).toHaveLength(1);
  });
});
