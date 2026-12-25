// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TaskMutationCapability } from "@jewelos/core";
import type { TaskBundle } from "./api";
import { TaskCard } from "./TaskCard";

afterEach(cleanup);

// Pin the clock so the derived status stays deterministic against the fixture deadline.
beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-02T02:00:00.000Z")); });
afterAll(() => { vi.useRealTimers(); });

const capability: TaskMutationCapability = {
  access: "doer",
  canMutate: true,
  canUseElevatedActions: false,
  watcherLabel: null,
};

const fullTask = {
  actual_datetime: null,
  assignee_id: "doer-1",
  assigneeName: "Ashwini Kamble",
  assignerName: "Anita Shah",
  assignees: [{ id: "doer-1", name: "Ashwini Kamble" }],
  assignment_status: "assigned",
  branch_id: "branch-1",
  branch_name: "Pune Camp",
  buddy_assignment_allowed: true,
  category_id: null,
  checklist_completion_pct: 0,
  checklists: [{
    completed_at: null,
    completed_by: null,
    id: "check-1",
    is_completed: false,
    is_required: true,
    item_text: "Confirm the opening balance",
    sort_order: 0,
    task_instance_id: "task-1",
  }],
  core_task_label: "Showroom opening",
  created_by: "manager-1",
  delay_minutes: null,
  department_id: "department-1",
  department_name: "Retail Operations",
  description: "Inspect every showcase before opening.",
  due_datetime: "2026-09-02T04:30:00.000Z",
  due_time: "10:00:00",
  effective_due_datetime: "2026-09-02T04:30:00.000Z",
  form_template_id: null,
  hasAttachment: true,
  hasFormSubmission: false,
  id: "task-1",
  isWatchedByViewer: false,
  is_active: false,
  planned_datetime: "2026-09-02T03:30:00.000Z",
  planned_time: "09:00:00",
  priority: "high",
  requires_form: false,
  requires_remark: false,
  requires_upload: true,
  revised_datetime: "2026-09-02T05:00:00.000Z",
  schedule_kind: "daily",
  scheduled_date: "2026-09-02",
  source: "bulk_import",
  starts_on: "2026-09-01",
  status: "pending",
  task_template_id: "template-1",
  task_type: "checklist",
  tenant_id: "tenant-1",
  title: "Open the showroom",
  verification_required: true,
  verification_status: "pending",
  verifierName: "Nikita Patil",
  verifier_user_profile_id: "verifier-1",
} as TaskBundle;

function renderExpanded(task: TaskBundle = fullTask) {
  render(<TaskCard capability={capability} categoryLabel="Opening" onAction={vi.fn().mockResolvedValue(undefined)} task={task} />);
  expect(screen.getByText(task.title!)).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /View details/i }));
  return within(screen.getByRole("region", { name: `Details for ${task.title}` }));
}

describe("TaskDetails", () => {
  it("shows only what the header does not already say, in plain words", () => {
    const details = renderExpanded();

    // The description is on the card itself, open or closed, and is not repeated here.
    expect(screen.getAllByText("Inspect every showcase before opening.")).toHaveLength(1);
    expect(details.queryByText("Inspect every showcase before opening.")).toBeNull();
    for (const [label, value] of [
      ["Repeats", "Daily · paused"],
      ["Evidence", "Evidence required · Uploaded"],
      ["Verification", "Verification pending · Nikita Patil"],
      ["Core task", "Showroom opening"],
    ] as const) {
      expect(details.getByText(label).parentElement?.textContent).toBe(label + value);
    }
    expect(details.getByText(/2 Sept 2026, 10:30 am \(was 2 Sept 2026, 10:00 am\)/i)).not.toBeNull();
    // Already on the card face, obvious to the doer, or shown by the checklist itself.
    for (const label of ["Assigned to", "Branch", "Department", "Task type", "Start", "Priority", "Buddy coverage", "Schedule state", "Status"]) {
      expect(details.queryByText(label)).toBeNull();
    }
    expect(screen.queryByText(/FREQ=/i)).toBeNull();
    expect(screen.queryByText("template-1")).toBeNull();
  });

  it("shows who assigned the task and the whole description on a collapsed card, outside the title button", () => {
    const description = "Inspect every showcase before opening.\nReport any damage to the manager.";
    render(<TaskCard capability={capability} categoryLabel="Opening" onAction={vi.fn()} task={{
      ...fullTask, description,
    }} />);
    const toggle = screen.getByRole("button", { name: /View details/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Assigned by Anita Shah")).toBeTruthy();
    expect(screen.getByText("Ashwini Kamble")).toBeTruthy();
    expect(screen.getByText(/Inspect every showcase/).textContent).toBe(description);
    expect(within(toggle).queryByText(/Inspect every showcase/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getAllByText(/Report any damage/)).toHaveLength(1);
  });

  it("puts the description ahead of the checklist and the remaining details after it", () => {
    const details = renderExpanded();
    const checklist = details.getByRole("region", { name: "Checklist" });
    const description = screen.getByText("Inspect every showcase before opening.");
    expect(description.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(checklist.compareDocumentPosition(details.getByText("Repeats")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("adds nothing when a task has no description and no special requirements", () => {
    const details = renderExpanded({
      ...fullTask,
      core_task_label: null,
      description: null,
      hasAttachment: false,
      requires_upload: false,
      revised_datetime: null,
      schedule_kind: null,
      task_template_id: null,
      verification_required: false,
      verification_status: "not_required",
      verifierName: null,
      verifier_user_profile_id: null,
    } as TaskBundle);

    expect(details.queryByText("No description provided")).toBeNull();
    for (const label of ["Repeats", "Deadline moved", "Evidence", "Verification", "Core task"]) {
      expect(details.queryByText(label)).toBeNull();
    }
  });
});

describe("a CRM V2 follow-up's task (migration 0563)", () => {
  it("opens the client from the card, and no other task offers it", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const followUp: TaskBundle = { ...fullTask, source: "crm", title: "Hot follow-up: Zzq Asha (MKV-100021)", requires_upload: false, hasAttachment: false, checklists: [], task_template_id: null };
    const { unmount } = render(<TaskCard capability={capability} categoryLabel={null} onAction={onAction} task={followUp} />);
    fireEvent.click(screen.getByRole("button", { name: /^Open client/ }));
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledWith({ kind: "open_client", path: "/crm/v2/clients/MKV-100021" }));
    unmount();
    render(<TaskCard capability={capability} categoryLabel={null} onAction={onAction} task={{ ...followUp, source: "manual" }} />);
    expect(screen.queryByRole("button", { name: /^Open client/ })).toBeNull();
  });
});
