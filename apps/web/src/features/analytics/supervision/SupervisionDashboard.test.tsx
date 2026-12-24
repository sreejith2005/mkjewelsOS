// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  fetchSupervision: vi.fn(),
  fetchSupervisionOptions: vi.fn(),
  fetchSupervisionRecords: vi.fn(),
  fetchFollowUpSlots: vi.fn(),
  fetchSupervisionFollowUps: vi.fn(),
}));
vi.mock("@jewelos/data/analytics/index", () => api);
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: { tenant_id: null }, access: { permissions: new Set() } }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => () => {} }));

import { SupervisionDashboard } from "./SupervisionDashboard";
import { movedDashboardPath } from "@/features/reports/reportViews";

const counts = { assigned: 10, on_time: 3, late: 1, completed_untimed: 0, pending: 2, in_progress: 1, overdue: 3 };
const summary = {
  ...counts, work_items: 8, supervision_links: 12, excluded: 0, followed_up: 4, not_followed_up: 3, pending_followed_up: 3,
  overdue_followed_up: 1, overdue_not_followed_up: 2, escalated: 1, completed_after_follow_up: 2, temporary: 1, median_hours_to_first_follow_up: 2.5,
};
const payload = (canAll: boolean) => ({
  version: 1, generatedAt: "2026-12-03T08:00:00Z", timezone: "Asia/Kolkata", from: "2026-12-01", to: "2026-12-03", canAll,
  coordinatorId: canAll ? null : "c1", coverage: "all", summary,
  coordinators: canAll ? [{ coordinator_id: "c1", coordinator_name: "Priya", employees: 4, followed_up: 4, overdue_not_followed_up: 2, escalated_open: 1, temporary: 1, departments: ["CRM"], ...counts }] : [],
  employees: [{ user_profile_id: "e1", employee_name: "Asha", department_id: "d1", department_name: "CRM", followed_up: 4, ...counts }],
  departments: [{ id: "d1", name: "CRM", employees: 1, ...counts }],
  flows: [],
  backlog: { overdue_before_period: 5, people: 2 },
  uncovered: canAll ? 3 : null,
  callEvidence: "unavailable",
});
const options = (canAll: boolean, isCoordinator = true) => ({ canAll, isCoordinator, me: { id: "c1", name: "Priya" }, coordinators: [{ id: "c1", name: "Priya" }], branches: [], departments: [], employees: [], flows: [] });

const slotReport = { summary: { due: 10, done: 6, missed: 3, open: 1 }, coordinators: [{ coordinator_id: "c1", coordinator_name: "Priya", due: 10, done: 6, missed: 3, open: 1 }] };

afterEach(() => { cleanup(); api.fetchSupervisionFollowUps.mockReset(); vi.clearAllMocks(); window.history.replaceState({}, "", "/dashboard"); });

describe("supervision dashboard", () => {
  it("shows how often each task was followed up and opens the tasks with every follow-up", async () => {
    api.fetchSupervision.mockResolvedValue(payload(true));
    api.fetchSupervisionOptions.mockResolvedValue(options(true));
    const counts = { total: 10, three: 5, two: 2, one: 1, none: 2, follow_ups: 20, delayed: 3, delayed_followed_up: 2, delayed_not_followed_up: 1 };
    api.fetchSupervisionFollowUps.mockResolvedValue({ summary: counts, employees: [{ id: "e1", name: "Asha", ...counts }], coordinators: [{ id: "c1", name: "Priya", ...counts }] });
    api.fetchSupervisionRecords.mockResolvedValue({ total: 1, offset: 0, limit: 25, rows: [{
      work_id: "t1", person_id: "e1", employee_name: "Asha", department_name: "CRM", work_kind: "one_time", title: "Send stock list", task_id: "t1", instance_id: null, stage_id: null,
      reference_number: null, flow_name: null, stage_name: null, status: "completed", bucket: "late", excluded_reason: null, due: "2026-12-24T18:00:00+05:30", done_at: "2026-12-25T11:00:00+05:30",
      overdue_minutes: null, delay_minutes: 1020, coordinators: ["Priya"], temporary: false, follow_ups: 2, last_follow_up_at: null, last_action: "follow_up", escalated: false,
      follow_up_log: [{ at: "2026-12-24T15:00:00+05:30", action: "follow_up", by: "Priya", remark: "Called", revised_to: null }, { at: "2026-12-25T10:00:00+05:30", action: "reminder", by: "Priya", remark: null, revised_to: null }],
    }] });
    render(<SupervisionDashboard />);
    const table = await screen.findByRole("region", { name: "Follow-ups taken on each task" });
    expect(within(table).getByRole("button", { name: "Priya: 3 or more times, 5" })).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Priya: Delayed, followed up, 2" }));
    await waitFor(() => expect(api.fetchSupervisionRecords).toHaveBeenCalledWith(expect.objectContaining({ selector: "delayed_followed_up", filter: expect.objectContaining({ coordinator_id: "c1" }) }), expect.anything()));
    const log = await screen.findByRole("list", { name: "Follow-ups" });
    expect(log.textContent).toMatch(/before the deadline, Priya: Called/);
    expect(log.textContent).toMatch(/after the deadline, Priya: Reminder sent/);
    expect(screen.getByText("Followed up 2 times")).toBeTruthy();
  });

  it("is reachable by link", () => {
    expect(movedDashboardPath("?view=supervision&coverage=temporary")).toBe("/reports?view=supervision&coverage=temporary");
  });

  it("shows a coordinator their own supervised work and no coordinator table", async () => {
    api.fetchSupervision.mockResolvedValue(payload(false));
    api.fetchSupervisionOptions.mockResolvedValue(options(false));
    render(<SupervisionDashboard />);
    expect(await screen.findByRole("button", { name: "10 Supervised assignments" })).toBeTruthy();
    expect(screen.queryByText("Process Coordinator performance")).toBeNull();
    expect(screen.queryByText("Coverage required")).toBeNull();
    expect(screen.getByText(/Attempt Status Unknown/)).toBeTruthy();
    expect(screen.queryByLabelText("Process Coordinator")).toBeNull();
  });

  it("opens records for the same filter and checks they reconcile with the count", async () => {
    api.fetchSupervision.mockResolvedValue(payload(true));
    api.fetchSupervisionOptions.mockResolvedValue(options(true));
    api.fetchSupervisionRecords.mockResolvedValue({ total: 2, offset: 0, limit: 25, rows: [] });
    render(<SupervisionDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "2 Overdue, no follow-up" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByText(/2 supervised assignments/)).toBeTruthy());
    expect(api.fetchSupervisionRecords.mock.calls[0]?.[0]).toMatchObject({ selector: "overdue_not_followed_up", offset: 0 });
    expect(within(dialog).queryByText(/Work changed since/)).toBeNull();
  });

  it("narrows to one coordinator from the coordinator table", async () => {
    api.fetchSupervision.mockResolvedValue(payload(true));
    api.fetchSupervisionOptions.mockResolvedValue(options(true));
    render(<SupervisionDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Priya" }));
    await waitFor(() => expect(api.fetchSupervision.mock.calls.at(-1)?.[0]).toMatchObject({ coordinator_id: "c1" }));
    expect(window.location.search).toContain("coordinator_id=c1");
  });

  it("tells a non-coordinator there is nothing to supervise", async () => {
    api.fetchSupervision.mockResolvedValue(payload(false));
    api.fetchSupervisionOptions.mockResolvedValue(options(false, false));
    render(<SupervisionDashboard />);
    expect(await screen.findByText(/You are not a Process Coordinator/)).toBeTruthy();
  });

  it("shows EM rates from summed counts with the delayed rate negative", async () => {
    api.fetchSupervision.mockResolvedValue(payload(false));
    api.fetchSupervisionOptions.mockResolvedValue(options(false));
    render(<SupervisionDashboard />);
    // 4 completed of 10 -> 40.00%; 1 late of 4 completed -> -25.00%.
    expect(await screen.findByRole("button", { name: "Completion % 40.00%" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Delayed Rate % [−-]25\.00%/ })).toBeTruthy();
  });

  it("shows follow-up slots for the period, with done % over closed slots", async () => {
    api.fetchSupervision.mockResolvedValue(payload(true));
    api.fetchSupervisionOptions.mockResolvedValue(options(true));
    api.fetchFollowUpSlots.mockResolvedValue(slotReport);
    render(<SupervisionDashboard />);
    // 6 done of 9 closed slots -> 66.7%; the open slot is left out.
    expect(await screen.findByText("Follow-up slots", { selector: "h2,h3" })).toBeTruthy();
    expect(screen.getByText("66.7%")).toBeTruthy();
    expect(screen.getByText("6/9 · 66.7%")).toBeTruthy();
    expect(api.fetchFollowUpSlots.mock.calls[0]?.[0]).toMatchObject({ from: expect.any(String) });
  });
});
