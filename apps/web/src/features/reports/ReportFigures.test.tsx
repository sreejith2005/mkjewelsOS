// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttendanceRegister } from "@jewelos/core/attendance";
const mocks = vi.hoisted(() => ({ tasks: vi.fn(), register: vi.fn(), home: vi.fn(), team: vi.fn(), crm: vi.fn(), analytics: vi.fn() }));
vi.mock("@jewelos/data/analytics/index", () => ({ fetchTaskPerformance: mocks.tasks }));
vi.mock("@jewelos/data/attendance/api", () => ({ loadAttendanceRegister: mocks.register }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadCallHome: mocks.home, loadCallTeam: mocks.team }));
vi.mock("@jewelos/data/customers/crmAnalytics", () => ({ loadCrmAnalytics: mocks.analytics }));
vi.mock("@jewelos/data/customers/crmWorkspace", () => ({ loadCrmDashboard: mocks.crm }));
import { ReportFigures, checkedInByDay, onTimeShare } from "./ReportFigures";
import { reportTabOf, type ReportSources } from "./reportTabs";

const none: ReportSources = { tasks: null, attendance: false, calls: null, crmV1: false, crmV2: false, queryStudio: false, insights: false };
const point = (day: string, on_time: number, late: number) => ({ bucket_start: day, due: 10, on_time, late, completed_untimed: 0, remaining: 0 });
const payload = (on_time: number, late: number) => ({ summary: { on_time, late, completed_untimed: 0, overdue: 1 }, employees: [], trend: [point("2026-12-01", on_time, late), point("2026-12-02", 0, 0), point("2026-12-03", on_time, late)] });
beforeEach(() => { Object.values(mocks).forEach((mock) => mock.mockResolvedValue({})); mocks.crm.mockResolvedValue({ totals: {}, trend: { by: "day", rows: [] } }); mocks.analytics.mockResolvedValue({ reasons: [] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("counts on time out of completed, and gives no share when nothing was completed", () => {
  expect(onTimeShare({ on_time: 3, late: 1, completed_untimed: 0 })).toBe(75);
  expect(onTimeShare({ on_time: 0, late: 0, completed_untimed: 0 })).toBeNull();
});

it("counts who checked in out of who was expected, leaving out weekly offs and days to come", () => {
  const day = (date: string, status: string, came: boolean) => ({ day: date, status, in: came ? `${date}T04:30:00Z` : null });
  const register = { people: [{ days: [day("2026-12-01", "present", true), day("2026-12-02", "week_off", false), day("2026-12-03", "upcoming", false)] }, { days: [day("2026-12-01", "absent", false), day("2026-12-02", "week_off", true)] }] } as unknown as AttendanceRegister;
  expect(checkedInByDay(register, "2026-12-02")).toEqual([{ day: "2026-12-01", came: 1, expected: 2 }, { day: "2026-12-02", came: 1, expected: 1 }]);
});

it("compares with the period before only from the server's own counts", async () => {
  mocks.tasks.mockResolvedValueOnce(payload(8, 2)).mockResolvedValueOnce(payload(7, 3));
  render(<ReportFigures onTab={vi.fn()} sources={{ ...none, tasks: "me" }} tab="tasks" />);
  expect(await screen.findByText("10 points up")).toBeTruthy();
  expect(mocks.tasks.mock.calls.every(([filter]) => filter.scope === "me")).toBe(true);
  // A day with nothing completed has no point on the line.
  expect(screen.getByRole("img", { name: /Tasks done on time/ }).getAttribute("aria-label")).not.toContain("2 Dec");
});

it("reads nothing the person may not open", async () => {
  render(<ReportFigures onTab={vi.fn()} sources={{ ...none, crmV1: true }} tab="overview" />);
  await waitFor(() => expect(mocks.crm).toHaveBeenCalledWith(expect.objectContaining({ period: "custom" }), "v1"));
  for (const read of [mocks.tasks, mocks.register, mocks.home, mocks.team]) expect(read).not.toHaveBeenCalled();
  expect(screen.queryByText("Tasks on time")).toBeNull();
  expect(screen.queryByRole("group", { name: "CRM shown" })).toBeNull();
});

it("opens the tab that holds a linked report, and never one the person lacks", () => {
  expect(reportTabOf("?report=fms_stage_visits", ["overview", "tasks", "fms"])).toBe("fms");
  expect(reportTabOf("?report=people_availability", ["overview", "fms"])).toBe("overview");
  expect(reportTabOf("?tab=calls", ["tasks"])).toBe("tasks");
});
