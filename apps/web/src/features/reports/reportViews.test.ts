import { describe, expect, it } from "vitest";
import { allowedReportTabs, reportTabOf, type ReportSources } from "./reportTabs";
import { movedDashboardPath } from "./reportViews";

const sources: ReportSources = { tasks: "me", attendance: false, calls: null, crmV1: false, crmV2: false, queryStudio: false, insights: true };
const access = (permissions: readonly string[]) => ({ permissions: new Set(permissions) }) as unknown as Parameters<typeof allowedReportTabs>[1];

describe("Reports in one place", () => {
  it("offers the EM report and its export only with the permission", () => {
    expect(allowedReportTabs("staff", access([]), sources)).not.toContain("em");
    expect(allowedReportTabs("manager", access([]), sources)).not.toContain("em");
    expect(allowedReportTabs("super_admin", access(["dashboard.view_team_performance"]), { ...sources, tasks: "team" })).toContain("em");
  });
  it("offers Supervision to people who supervise", () => {
    expect(allowedReportTabs("staff", access([]), sources)).not.toContain("supervision");
    expect(allowedReportTabs("staff", access([]), sources, true)).toContain("supervision");
  });
  it("opens the view in the address, also when Management insights uses its own tab key", () => {
    const allowed = ["overview", "em", "insights", "tasks", "fms"] as const;
    expect(reportTabOf("?view=em&period=quarter", allowed)).toBe("em");
    expect(reportTabOf("?view=insights&tab=fms", allowed)).toBe("insights");
    expect(reportTabOf("?tab=fms", allowed)).toBe("fms");
    expect(reportTabOf("?view=em", ["overview", "tasks"])).toBe("overview");
    expect(reportTabOf("?report=employee_task_performance", allowed)).toBe("em");
  });
  it("sends old Dashboard addresses to where they live now", () => {
    expect(movedDashboardPath("")).toBeNull();
    expect(movedDashboardPath("?view=performance")).toBeNull();
    expect(movedDashboardPath("?scope=team&from=2026-11-01")).toBe("/reports?scope=team&from=2026-11-01&view=em");
    expect(movedDashboardPath("?view=supervision")).toBe("/reports?view=supervision");
    expect(movedDashboardPath("?tab=workflows&metric=overdue")).toBe("/reports?tab=workflows&metric=overdue&view=insights");
    expect(movedDashboardPath("?preset=this_month&groupBy=employee")).toContain("view=insights");
  });
});
