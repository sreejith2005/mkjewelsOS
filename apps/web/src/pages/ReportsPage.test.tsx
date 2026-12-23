// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ report: vi.fn(), permissions: new Set<string>() }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: api.permissions }, profile: { id: "p1", user_role: "super_admin", tenant_id: "t1" } }) }));
vi.mock("@/features/analytics/performance/PerformanceDashboard", () => ({ PerformanceDashboard: () => <p>EM figures</p> }));
vi.mock("@jewelos/data/analytics/index", () => ({ fetchSupervisionOptions: vi.fn(() => new Promise(() => undefined)) }));
vi.mock("@/features/reports/ReportsView", () => ({ ReportsView: ({ keepAddress, only }: { keepAddress?: boolean; only?: readonly string[] }) => <p>{`list ${only?.join() ?? "all"} ${keepAddress ? "keeps" : "writes"}`}</p> }));
import { ReportsPage } from "./ReportsPage";

const sources = { tasks: "team", attendance: false, calls: null, crmV1: false, crmV2: false, queryStudio: false, insights: true } as const;
afterEach(() => { cleanup(); api.permissions = new Set(); });

it("keeps the EM report's own filters in the address and loads the export list only when asked", async () => {
  api.permissions = new Set(["dashboard.view_team_performance", "reports.export"]);
  window.history.replaceState({}, "", "/reports?view=em&period=quarter&from=2026-10-01&to=2026-12-31");
  render(<ReportsPage navigate={vi.fn()} sources={sources} />);
  expect(await screen.findByText("EM figures")).toBeTruthy();
  expect(screen.queryByText(/^list/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Export as a list" }));
  await waitFor(() => expect(screen.getByText("list employee_task_performance keeps")).toBeTruthy());
  expect(window.location.search).toContain("period=quarter");
});

it("does not offer the EM report without the permission, even by address", () => {
  window.history.replaceState({}, "", "/reports?view=em");
  render(<ReportsPage navigate={vi.fn()} sources={{ ...sources, tasks: "me" }} />);
  expect(screen.queryByText("EM figures")).toBeNull();
  expect(screen.queryByRole("button", { name: "EM report" })).toBeNull();
});
