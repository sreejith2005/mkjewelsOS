// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  fetchTaskPerformance: vi.fn(),
  fetchTaskPerformanceOptions: vi.fn(),
  fetchTaskPerformanceRecords: vi.fn(),
  fetchTaskPerformanceStages: vi.fn(),
  fetchPerformanceWalkins: vi.fn(),
  fetchPerformanceFollowUps: vi.fn(),
}));
const auth = vi.hoisted(() => ({ permissions: new Set<string>() }));
vi.mock("@jewelos/data/analytics/index", () => api);
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: { tenant_id: null }, access: { permissions: auth.permissions } }) }));
vi.mock("@jewelos/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jewelos/core")>()),
  hasPermission: (_access: unknown, key: string) => auth.permissions.has(key),
}));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => () => {} }));
vi.mock("@jewelos/data/tasks/delegation", () => ({ loadTaskPenaltySettings: vi.fn().mockResolvedValue({ pointsPerLateTask: 2, pointsPerOverdueTask: 3 }) }));

import { PerformanceDashboard } from "./PerformanceDashboard";

const counts = { assigned: 10, on_time: 2, late: 2, completed_untimed: 1, pending: 2, in_progress: 1, overdue: 2 };
const payload = (scope: "me" | "team") => ({
  version: 1, generatedAt: "2026-11-05T08:00:00Z", timezone: "Asia/Kolkata", scope, canTeam: scope === "team", from: "2026-11-01", to: "2026-11-05", granularity: "day",
  summary: { ...counts, excluded: 2, excluded_rejected: 1, excluded_skipped: 1, excluded_stopped: 0, excluded_cancelled_run: 0, work_items: 9 },
  employees: [
    { user_profile_id: "43820000-0000-0000-0000-000000000003", employee_name: "Asha", branch_id: null, branch_name: "Main", department_id: null, department_name: "Sales", active: true, ...counts },
    { user_profile_id: "43820000-0000-0000-0000-000000000004", employee_name: "Bala", branch_id: null, branch_name: "Main", department_id: null, department_name: "Sales", active: true, assigned: 0, on_time: 0, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0 },
  ],
  flows: [{ flow_id: "63820000-0000-0000-0000-0000000000ff", flow_name: "Order FMS", visits: 2, ...counts, assigned: 3, on_time: 0, late: 1, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 2 }],
  trend: [{ bucket_start: "2026-11-04", due: 10, on_time: 2, late: 2, completed_untimed: 1, remaining: 5 }],
  kinds: [], branches: [], departments: [], backlog: { overdue_before_period: 3, people: 1 }, pendingStartForms: 1,
});
const options = { canTeam: true, me: { id: "x", name: "Me" }, branches: [], departments: [], employees: [], flows: [] };

const walkins = { total: 3, bought: 2, not_bought: 1, people: [{ user_profile_id: "43820000-0000-0000-0000-000000000003", total: 3, bought: 2, not_bought: 1 }] };
beforeEach(() => { api.fetchPerformanceFollowUps.mockReset(); api.fetchPerformanceWalkins.mockResolvedValue(walkins); Object.assign(window, { scrollTo: () => undefined }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); auth.permissions = new Set(); window.history.replaceState({}, "", "/dashboard"); });

describe("employee performance", () => {
  it("shows a staff member only their own performance with Task Control scores", async () => {
    api.fetchTaskPerformance.mockResolvedValue(payload("me"));
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, canTeam: false });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    expect(await screen.findByRole("heading", { name: "My performance" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /All employees/ })).toBeNull();
    expect(api.fetchTaskPerformance.mock.calls[0]?.[0]).toMatchObject({ scope: "me" });
    // 5 of 10 completed -> -50.0%; 2 on time of 5 completed -> -60.0%.
    expect(screen.getAllByText("−50.0%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("−60.0%").length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole("button", { name: "More details" }));
    const summary = screen.getByRole("table", { name: "Task work lifecycle" });
    expect(within(summary).getByRole("button", { name: "10 Total Task" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 No completion time" })).toBeTruthy();
    expect(screen.queryByText("Tasks assigned")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Completed vs remaining" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "On time vs delayed" })).toBeNull();
    // The two donuts repeated the lifecycle counts and were removed (2026-12-09).
    expect(screen.queryByRole("heading", { name: "Completed vs Pending" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "On-Time vs Delayed" })).toBeNull();
  });

  it("matches the reference matrix and breaks pending work into real app states", async () => {
    api.fetchTaskPerformance.mockResolvedValue(payload("me"));
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, canTeam: false });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "More details" }));
    const table = await screen.findByRole("table", { name: "Task work lifecycle" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["", "TOTAL", "COMPLETED", "PENDING %"]);
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["TASK COUNT", "COMPLETION"]);
    const rows = within(table).getAllByRole("row");
    expect(rows[1]?.textContent).toMatch(/Total Task.*Completed.*Task Not Done/);
    expect(rows[2]?.textContent).toMatch(/Completed.*On Time.*Delayed/);
    expect(within(rows[1]!).getByText("−50.0%")).toBeTruthy();
    expect(within(rows[2]!).getByText("−60.0%")).toBeTruthy();
    // The score/graph count all five unfinished assignments; the strip explains its parts.
    expect(within(rows[1]!).getByText("5 tasks")).toBeTruthy();
    const pending = screen.getByRole("table", { name: "Pending work breakdown" });
    expect(within(pending).getByRole("rowheader", { name: "PENDING" })).toBeTruthy();
    expect(within(pending).getByRole("button", { name: "2 Pending, not overdue" })).toBeTruthy();
    expect(within(pending).getByRole("button", { name: "1 In Progress" })).toBeTruthy();
    expect(within(pending).getByRole("button", { name: "2 Overdue" })).toBeTruthy();
    expect(screen.queryByText("Called But Stage Not Completed")).toBeNull();
  });

  it("opens exactly the overdue records behind the Overdue count", async () => {
    api.fetchTaskPerformance.mockResolvedValue(payload("me"));
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, canTeam: false });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 2, offset: 0, limit: 25, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "More details" }));
    await screen.findByRole("table", { name: "Task work lifecycle" });
    fireEvent.click(screen.getByRole("button", { name: "2 Overdue" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(api.fetchTaskPerformanceRecords).toHaveBeenCalledWith(expect.objectContaining({ selector: "overdue", filter: expect.objectContaining({ scope: "me" }) }), expect.anything()));
    expect(within(dialog).queryByText(/Work changed since the count/)).toBeNull();
  });

  it("gives authorized leadership the all-employee table with clickable counts", async () => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    api.fetchTaskPerformance.mockResolvedValue(payload("team"));
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 2, offset: 0, limit: 25, rows: [] });
    render(<PerformanceDashboard mode="em" />);
    expect(await screen.findByRole("heading", { name: "All employees" })).toBeTruthy();
    expect(api.fetchTaskPerformance.mock.calls[0]?.[0]).toMatchObject({ scope: "team" });
    fireEvent.click(screen.getByTitle("Open Asha: Overdue"));
    await waitFor(() => expect(api.fetchTaskPerformanceRecords).toHaveBeenCalledWith(
      expect.objectContaining({ selector: "overdue", filter: expect.objectContaining({ scope: "team", user_profile_id: "43820000-0000-0000-0000-000000000003" }) }), expect.anything()));
    // No assigned work reads "No data", never a failing score.
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
  });

  it("loads the inactive roster only when requested and drops it when switched off", async () => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    api.fetchTaskPerformance.mockResolvedValue(payload("team"));
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    render(<PerformanceDashboard mode="em" />);
    const include = await screen.findByRole("checkbox", { name: "Include inactive employees" });
    expect((include as HTMLInputElement).checked).toBe(false);
    expect(api.fetchTaskPerformanceOptions).toHaveBeenLastCalledWith(expect.anything(), false);

    fireEvent.click(include);
    await waitFor(() => expect(api.fetchTaskPerformanceOptions).toHaveBeenLastCalledWith(expect.anything(), true));
    expect(api.fetchTaskPerformance).toHaveBeenLastCalledWith(expect.objectContaining({ include_inactive: true }), expect.anything());

    fireEvent.click(include);
    await waitFor(() => expect(api.fetchTaskPerformanceOptions).toHaveBeenLastCalledWith(expect.anything(), false));
    expect(api.fetchTaskPerformance.mock.lastCall?.[0].include_inactive).toBeUndefined();
  });

  it("shows leadership how often each employee's tasks were followed up", async () => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    api.fetchTaskPerformance.mockResolvedValue(payload("team"));
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 5, offset: 0, limit: 25, rows: [] });
    const counts = { total: 10, three: 5, two: 2, one: 1, none: 2, follow_ups: 20, delayed: 3, delayed_followed_up: 2, delayed_not_followed_up: 1 };
    api.fetchPerformanceFollowUps.mockResolvedValue({ summary: counts, employees: [{ id: "u9", name: "Asha", ...counts }], coordinators: [] });
    render(<PerformanceDashboard mode="em" />);
    fireEvent.click(await screen.findByRole("button", { name: "Asha: 3 or more times, 5" }));
    await waitFor(() => expect(api.fetchTaskPerformanceRecords).toHaveBeenCalledWith(expect.objectContaining({ selector: "follow_ups_3", filter: expect.objectContaining({ user_profile_id: "u9", scope: "team" }) }), expect.anything()));
  });

  it("reports a failed load instead of drawing zeros", async () => {
    api.fetchTaskPerformance.mockRejectedValue({ code: "42501", message: "Team performance is not authorized" });
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    render(<PerformanceDashboard mode="em" />);
    expect(await screen.findByText("Your access does not include this view.")).toBeTruthy();
    expect(screen.queryByText("Tasks assigned")).toBeNull();
    expect(api.fetchTaskPerformance).toHaveBeenCalledTimes(1);
  });

  it.each(["workflow", "backlog"] as const)("opens matching %s attention records", async (target) => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    const data = payload("team");
    data.employees.push({ ...data.employees[0]!, user_profile_id: "43820000-0000-0000-0000-000000000005", employee_name: "Chitra", ...counts, assigned: 12, overdue: 4 });
    api.fetchTaskPerformance.mockResolvedValue(data);
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 4, offset: 0, limit: 25, rows: [] });
    render(<PerformanceDashboard mode="em" />);
    const attention = await screen.findByRole("region", { name: "Needs attention" });
    // People are listed once, in "Who is on time, who is delayed"; Needs attention no longer repeats them.
    expect(within(attention).queryByRole("group", { name: "Employee follow-up" })).toBeNull();
    const button = within(attention).getByRole("button", { name: target === "workflow" ? /Order FMS/ : /3 Older overdue assignments/ });
    fireEvent.click(button);
    const expected = target === "workflow" ? { selector: "overdue", filter: expect.objectContaining({ flow_id: data.flows[0]!.flow_id, kind: "fms" }) } : { selector: "backlog" };
    await waitFor(() => expect(api.fetchTaskPerformanceRecords).toHaveBeenLastCalledWith(expect.objectContaining(expected), expect.anything()));
    expect(screen.queryByRole("heading", { name: "FMS comparison" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Employee performance comparison" })).toBeNull();
  });

  it("keeps an empty cohort neutral while still surfacing older backlog", async () => {
    const data = payload("me");
    data.summary = { ...data.summary, assigned: 0, on_time: 0, late: 0, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 0, work_items: 0 };
    api.fetchTaskPerformance.mockResolvedValue(data);
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, canTeam: false });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "More details" }));
    const summary = await screen.findByRole("table", { name: "Task work lifecycle" });
    expect(within(summary).getAllByText("No data").length).toBeGreaterThanOrEqual(2);
    expect(within(summary).queryByText("No completion time")).toBeNull();
    expect(await screen.findByRole("button", { name: /3 Older overdue assignments/ })).toBeTruthy();
  });

  it("warns when counts do not reconcile", async () => {
    const data = payload("me");
    data.summary.assigned = 11;
    api.fetchTaskPerformance.mockResolvedValue(data);
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, canTeam: false });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    fireEvent.click(await screen.findByRole("button", { name: "More details" }));
    expect(await screen.findByText("These counts do not add up. Refresh; if it persists, report it.")).toBeTruthy();
  });

  it("reads one person's EM report: kinds of work, scores, penalty points, walk-ins and the period before", async () => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    const kinds = [{ work_kind: "fms_step", ...counts, assigned: 4, on_time: 1, late: 1, completed_untimed: 0, pending: 0, in_progress: 0, overdue: 2, completed: 2 }, { work_kind: "one_time", ...counts, assigned: 6, on_time: 1, late: 1, completed_untimed: 1, pending: 2, in_progress: 1, overdue: 0, completed: 3 }];
    api.fetchTaskPerformance.mockImplementation(async (filter: { user_profile_id?: string; from: string }) => filter.from < "2026-10-01" ? { ...payload("team"), summary: { ...payload("team").summary, ...counts, assigned: 8, overdue: 0 } } : { ...payload("team"), kinds, employees: payload("team").employees.filter((row) => !filter.user_profile_id || row.user_profile_id === filter.user_profile_id) });
    api.fetchTaskPerformanceOptions.mockResolvedValue({ ...options, designations: [{ id: "b6070000-0000-4000-8000-000000000001", name: "Salesperson" }] });
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    window.history.replaceState({}, "", "/reports?view=em&period=quarter&from=2026-10-01&to=2026-12-31");
    render(<PerformanceDashboard mode="em" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Asha/ }));
    expect(await screen.findByRole("heading", { name: "Asha" })).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("view")).toBe("em");
    const table = await screen.findByRole("table", { name: "By type of work" });
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Delegated tasks", "FMS steps", "Total"]);
    expect(within(table).getByRole("button", { name: "FMS steps: 2 Overdue" })).toBeTruthy();
    // 2 late x 2 + 2 overdue x 3, by the settings; walk-ins from the CRM's counts.
    const scores = screen.getByRole("region", { name: "Scores" });
    await waitFor(() => expect(scores.textContent).toContain("Penalty points10"));
    await waitFor(() => expect(scores.textContent).toContain("Before: 4"));
    await waitFor(() => expect(document.querySelector('dl[aria-label="Walk-ins"]')?.textContent).toBe("Walk-ins3Bought2Not bought1"));
    // The quarter is compared with the whole quarter before it.
    expect(api.fetchTaskPerformance).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-07-01", to: "2026-09-30" }), expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "All employees" }));
    expect(await screen.findByRole("heading", { name: "All employees" })).toBeTruthy();
  });

  it("never asks for anyone else's work on Home, whatever the address says", async () => {
    auth.permissions = new Set(["dashboard.view_team_performance"]);
    window.history.replaceState({}, "", "/home?scope=team&user_profile_id=43820000-0000-0000-0000-000000000003");
    api.fetchTaskPerformance.mockResolvedValue(payload("me"));
    api.fetchTaskPerformanceOptions.mockResolvedValue(options);
    api.fetchTaskPerformanceRecords.mockResolvedValue({ total: 0, offset: 0, limit: 8, rows: [] });
    render(<PerformanceDashboard mode="me" />);
    expect(await screen.findByRole("heading", { name: "My performance" })).toBeTruthy();
    for (const [filter] of api.fetchTaskPerformance.mock.calls) { expect(filter.scope).toBe("me"); expect(filter.user_profile_id).toBeUndefined(); }
    expect(screen.queryByLabelText("Employee")).toBeNull();
  });
});
