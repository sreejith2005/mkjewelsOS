import { describe, expect, it } from "vitest";
import { buildResponsibilityMatrix, coordinatorAssignments, coordinatorRules, type PcDepartment, type PcResponsibility } from "./processCoordinators";
import { decodeSupervisionSearch, encodeSupervisionSearch, parseSupervisionPayload, supervisionContext, supervisionSelectorCount } from "./analytics/supervision";

const dept = (id: string, name: string): PcDepartment => ({ id, name, branch_id: null, branch_name: null, employees: 3 });
let n = 0;
const rule = (coordinator: string, department: string, responsibility: PcResponsibility["responsibility"], state: PcResponsibility["state"] = "active"): PcResponsibility => ({
  id: `r${++n}`, coordinator_id: coordinator, scope_kind: "department", department_id: department, flow_family_id: null, employee_id: null,
  employee_name: null, branch_id: null, responsibility, backup_rank: responsibility === "backup" ? 1 : null, starts_on: "2026-12-01", ends_on: null,
  note: null, created_at: "2026-12-01T00:00:00Z", created_by_name: null, state,
});

describe("responsibility matrix", () => {
  // The owner's example: CRM and Accounts are each supervised by two coordinators.
  const departments = [dept("fin", "Finance"), dept("acc", "Accounts"), dept("crm", "CRM"), dept("sal", "Sales"), dept("hr", "HR"), dept("hk", "Housekeeping")];
  const coordinators = [{ id: "pc1" }, { id: "pc2" }, { id: "pc3" }];
  const rules = [
    rule("pc1", "fin", "primary"), rule("pc1", "acc", "primary"), rule("pc2", "crm", "primary"), rule("pc2", "sal", "primary"),
    rule("pc3", "crm", "shared"), rule("pc3", "acc", "shared"), rule("pc3", "hr", "primary"), rule("pc1", "hk", "backup"),
  ];
  const matrix = buildResponsibilityMatrix(departments, coordinators, rules);
  const row = (id: string) => matrix.find((r) => r.department.id === id)!;

  it("supports overlapping coordinators", () => {
    expect(row("crm").coordinators).toBe(2);
    expect(row("acc").cells.pc1?.responsibility).toBe("primary");
    expect(row("acc").cells.pc3?.responsibility).toBe("shared");
    expect(row("crm").cells.pc1).toBeNull();
  });

  it("marks backup-only and uncovered departments", () => {
    expect(row("hk").coverage).toBe("backup_only");
    expect(row("fin").coverage).toBe("covered");
    expect(buildResponsibilityMatrix([dept("x", "X")], coordinators, rules)[0]!.coverage).toBe("not_covered");
  });

  it("does not count upcoming rules as coverage", () => {
    expect(buildResponsibilityMatrix([dept("q", "Q")], coordinators, [rule("pc1", "q", "primary", "upcoming")])[0]!.coverage).toBe("not_covered");
  });

  it("builds one coordinator's saved list without expired rules", () => {
    const list = coordinatorAssignments([...rules, rule("pc1", "old", "primary", "expired")], "pc1", null);
    expect(list.map((a) => a.department_id).sort()).toEqual(["acc", "fin", "hk"]);
  });
});

describe("supervision filters", () => {
  it("round-trips through the URL and sends only server keys", () => {
    const filter = decodeSupervisionSearch("?view=supervision&period=custom&from=2026-11-01&to=2026-11-30&coverage=temporary&coordinator_id=0b6c0e1e-1d4a-4a52-9c1c-1a2b3c4d5e6f", "2026-12-03");
    expect(filter.coverage).toBe("temporary");
    expect(supervisionContext(filter)).toEqual({ from: "2026-11-01", to: "2026-11-30", coordinator_id: "0b6c0e1e-1d4a-4a52-9c1c-1a2b3c4d5e6f", coverage: "temporary" });
    expect(decodeSupervisionSearch(encodeSupervisionSearch(filter), "2026-12-03")).toEqual(filter);
  });

  it("falls back to this month on a broken link", () => {
    expect(decodeSupervisionSearch("?from=2020-01-01&to=2026-01-01", "2026-12-03")).toMatchObject({ from: "2026-12-01", to: "2026-12-03" });
    expect(decodeSupervisionSearch("?coordinator_id=not-a-uuid", "2026-12-03").coordinator_id).toBeUndefined();
  });
});

describe("supervision payload", () => {
  const counts = { assigned: 4, on_time: 1, late: 1, completed_untimed: 0, pending: 1, in_progress: 0, overdue: 1 };
  const payload = {
    version: 1, generatedAt: "x", timezone: "Asia/Kolkata", from: "2026-12-01", to: "2026-12-31", canAll: true, coordinatorId: null, coverage: "all",
    summary: { ...counts, work_items: 3, supervision_links: 6, excluded: 0, followed_up: 2, not_followed_up: 1, pending_followed_up: 1, overdue_followed_up: 0,
      overdue_not_followed_up: 1, escalated: 0, completed_after_follow_up: 1, temporary: 0, median_hours_to_first_follow_up: null },
    coordinators: [], employees: [], departments: [], flows: [], backlog: { overdue_before_period: 0, people: 0 }, uncovered: 2, callEvidence: "unavailable",
  };

  it("accepts a complete response and maps selectors to their counts", () => {
    const parsed = parseSupervisionPayload(payload);
    expect(supervisionSelectorCount(parsed.summary, "remaining")).toBe(2);
    expect(supervisionSelectorCount(parsed.summary, "overdue_not_followed_up")).toBe(1);
  });

  it("rejects a response with a missing count instead of showing zero", () => {
    expect(() => parseSupervisionPayload({ ...payload, summary: { ...payload.summary, followed_up: undefined } })).toThrow();
    expect(() => parseSupervisionPayload({ ...payload, callEvidence: undefined })).toThrow();
  });
});

describe("rules for one type of work (0641, 0653)", () => {
  const other = (scope_kind: PcResponsibility["scope_kind"], target: Partial<PcResponsibility>): PcResponsibility => ({ ...rule("pc1", "crm", "primary"), scope_kind, department_id: null, ...target });
  const rules = [rule("pc1", "crm", "primary"), other("workflow", { flow_family_id: "f1" }), other("recurring", { department_id: "sal", responsibility: "backup", backup_rank: 2 }), other("delegation_by", { employee_id: "boss" }),
    other("delegation_to", { employee_id: "clerk" }), other("recurring", { department_id: "fin", state: "expired" }), other("recurring", { department_id: "hr", coordinator_id: "pc2" })];
  it("lists each kind on its own, and leaves the department list as it was", () => {
    expect((["workflow", "recurring", "delegation_by", "delegation_to"] as const).map((kind) => coordinatorRules(rules, "pc1", kind))).toEqual([
      [{ id: "f1", responsibility: "primary", backup_rank: null }], [{ id: "sal", responsibility: "backup", backup_rank: 2 }], [{ id: "boss", responsibility: "primary", backup_rank: null }], [{ id: "clerk", responsibility: "primary", backup_rank: null }]]);
    expect(coordinatorAssignments(rules, "pc1", null).map((row) => row.department_id)).toEqual(["crm"]);
    expect(buildResponsibilityMatrix([dept("sal", "Sales")], [{ id: "pc1" }], rules)[0]!.coverage).toBe("not_covered");
  });
});
