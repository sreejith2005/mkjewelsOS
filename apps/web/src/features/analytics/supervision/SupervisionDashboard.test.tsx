// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  fetchSupervision: vi.fn(),
  fetchSupervisionOptions: vi.fn(),
  fetchSupervisionRecords: vi.fn(),
  fetchFollowUpSlots: vi.fn(),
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

afterEach(() => { cleanup(); vi.clearAllMocks(); window.history.replaceState({}, "", "/dashboard"); });

describe("supervision dashboard", () => {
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
