import { describe, expect, it } from "vitest";
import { parseFmsAssignedWorkPath } from "@jewelos/core";
import type { HomeSummary } from "@/features/analytics/types";
import { buildTodayRows, leftLabel } from "./todayRows";

const now = new Date("2026-12-18T08:00:00.000Z"); // 1:30 pm in Kolkata

function summary(overrides: Partial<HomeSummary> = {}): HomeSummary {
  return {
    generated_at: now.toISOString(), tenant_local_date: "2026-12-18", timezone: "Asia/Kolkata",
    profile: { id: "p", name: "Asha", role: "staff", branch_id: "b", branch_name: "Main", department_id: "d", department_name: "Sales", working_status: "active" },
    tasks: [], fms_stages: [], fms_starters: [], forms_awaiting_submission: [], crm_followups: [], unread_notifications: 0,
    availability_status: null, recent_activity: [], quick_actions: [], ...overrides,
  };
}

describe("buildTodayRows", () => {
  it("puts overdue work first, then by due time, undated last, with one permitted next step each", () => {
    const { rows } = buildTodayRows(summary({
      tasks: [
        { id: "t-later", title: "Submit closing photo", task_type: "checklist", priority: "medium", status: "pending", due_at: "2026-12-18T12:30:00.000Z", overdue: false, checklist_completion: null },
        { id: "t-late", title: "Call customer", task_type: "delegation", priority: "high", status: "pending", due_at: "2026-12-17T11:30:00.000Z", overdue: true, checklist_completion: null },
        { id: "t-done", title: "Already done", task_type: "delegation", priority: "low", status: "completed", due_at: "2026-12-18T05:00:00.000Z", overdue: false, checklist_completion: null },
      ],
      forms_awaiting_submission: [{ task_id: "t-later", form_template_id: "f", form_name: "Closing", task_title: "Submit closing photo", due_at: "2026-12-18T12:30:00.000Z" }],
      fms_starters: [{ id: "s1", fms_flow_id: "flow", form_template_id: "f2", form_name: "Visit", flow_name: "Home visit", stage_name: "Start", assigned_at: "2026-12-18T04:00:00.000Z" }],
    }), now);
    expect(rows.map((row) => row.title)).toEqual(["Call customer", "Submit closing photo", "Home visit"]);
    expect(rows[0]).toMatchObject({ when: "Overdue · Yesterday, 5:00 pm", action: "Open task", overdue: true });
    expect(rows[1]).toMatchObject({ when: "Today, 6:00 pm", action: "Open form" });
    expect(rows[2]).toMatchObject({ action: "Start form" });
    // No row ever offers to complete work directly.
    expect(rows.every((row) => !/complete|done|finish/i.test(row.action))).toBe(true);
  });

  it("links FMS work by its assignment, never by the form alone", () => {
    const { rows } = buildTodayRows(summary({
      fms_starters: [{ id: "starter-1", fms_flow_id: "flow", form_template_id: "form-1", form_name: "Visit", flow_name: "Visit", stage_name: "Start", assigned_at: "2026-12-18T04:00:00.000Z" }],
      fms_stages: [{ stage_id: "stage-9", instance_id: "inst-3", form_template_id: "form-1", form_name: "Visit", reference_number: "R-1", instance_title: "Visit", stage_name: "Check", status: "pending", planned_datetime: null, sla_breached: false }],
    }), now);
    const starter = rows.find((row) => row.key === "starter-starter-1");
    const stage = rows.find((row) => row.key === "stage-stage-9");
    expect(parseFmsAssignedWorkPath(starter?.path ?? "")).toMatchObject({ kind: "starter_form", starterAssignmentId: "starter-1" });
    expect(parseFmsAssignedWorkPath(stage?.path ?? "")).toMatchObject({ kind: "stage_form", instanceId: "inst-3", instanceStageId: "stage-9" });
  });

  it("marks a capped list so counts are never presented as exact", () => {
    const tasks = Array.from({ length: 10 }, (_, index) => ({ id: `t${index}`, title: `Task ${index}`, task_type: "delegation", priority: "low" as const, status: "pending", due_at: "2026-12-18T12:00:00.000Z", overdue: false, checklist_completion: null }));
    expect(buildTodayRows(summary({ tasks }), now).capped).toBe(true);
    expect(buildTodayRows(summary({ tasks: tasks.slice(0, 2) }), now).capped).toBe(false);
  });

  it("is empty when nothing is open", () => {
    expect(buildTodayRows(summary(), now).rows).toEqual([]);
  });
});

describe("leftLabel", () => {
  it("reads naturally", () => {
    expect(leftLabel(1)).toBe("1 task left");
    expect(leftLabel(2)).toBe("2 tasks left");
    expect(leftLabel(10, true)).toBe("10+ tasks left");
  });
});
