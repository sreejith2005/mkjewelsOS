// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskMutationCapability } from "@jewelos/core";
import type { TaskBundle } from "./api";
import { TaskCard } from "./TaskCard";
import { SectionChromeProvider } from "@/components/shell/sectionChrome";
vi.mock("@/features/fms/FmsWorkContext", () => ({ FmsWorkContext: () => null }));
vi.mock("./TaskRemarks", () => ({ TaskRemarks: () => null }));
vi.mock("./TaskSupervision", () => ({ TaskSupervision: () => null }));
vi.mock("./TaskDetails", () => ({ TaskDetails: () => null }));

// Phones: every presentation shows a task as one compact row that opens its own page with one primary action.
beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width: 639px") || query.includes("max-width: 767px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const capability: TaskMutationCapability = {
  access: "doer",
  canMutate: true,
  canUseElevatedActions: false,
  watcherLabel: null,
};

const task = {
  actual_datetime: null,
  assignee_id: "doer-1",
  assigneeName: "Ashwini Kamble",
  assignerName: "Anita Shah",
  assignees: [{ id: "doer-1", name: "Ashwini Kamble" }],
  assignment_status: "assigned",
  branch_id: "branch-1",
  branch_name: null,
  buddy_assignment_allowed: true,
  category_id: null,
  checklist_completion_pct: 0,
  checklists: [],
  coverageOriginalAssigneeName: null,
  coverage_original_assignee_id: null,
  coverage_status: null,
  core_task_label: null,
  created_by: "manager-1",
  delay_minutes: null,
  department_id: "department-1",
  department_name: null,
  description: null,
  due_datetime: null,
  due_time: null,
  effective_due_datetime: null,
  form_template_id: null,
  fms_work_source: null,
  fms_instance_id: null,
  fms_instance_stage_id: null,
  fms_starter_assignment_id: null,
  hasAttachment: false,
  hasFormSubmission: false,
  id: "task-1",
  isWatchedByViewer: false,
  is_active: null,
  planned_datetime: "2026-08-27T10:00:00.000Z",
  planned_time: null,
  priority: "medium",
  requires_form: false,
  requires_remark: false,
  requires_upload: false,
  revised_datetime: null,
  schedule_kind: null,
  scheduled_date: null,
  source: "manual",
  starts_on: null,
  status: "pending",
  task_template_id: null,
  task_type: "delegation",
  tenant_id: "tenant-1",
  title: "Direct completion task",
  verification_required: null,
  verification_status: null,
  verifierName: null,
  verifier_user_profile_id: null,
} as TaskBundle;

const withChecklist = (done: boolean[]) => ({ ...task, requires_upload: false, requires_form: false, checklists: done.map((value, index) => ({ id: `c${index}`, item_text: `Step ${index + 1}`, is_completed: value, is_required: true, sort_order: index, task_instance_id: task.id, completed_by: null, completed_at: null, deleted_at: null })) }) as unknown as TaskBundle;

it("shows a compact row, not the card's actions or details", () => {
  render(<TaskCard capability={capability} categoryLabel={null} onAction={async () => undefined} task={withChecklist([false, false])} />);
  const row = screen.getByRole("button", { name: /Open task/ });
  expect(row.getAttribute("data-task-row")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /Complete/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /checklist/i })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens the task on its own page with exactly one primary action, and Back closes it", () => {
  render(<TaskCard capability={capability} categoryLabel={null} onAction={async () => undefined} task={withChecklist([true, true])} />);
  fireEvent.click(screen.getByRole("button", { name: /Open task/ }));
  const page = screen.getByRole("dialog");
  expect(within(page).getAllByRole("button", { name: /Complete/ })).toHaveLength(1);
  fireEvent.click(within(page).getByRole("button", { name: "Back to tasks" }));
  fireEvent(window, new PopStateEvent("popstate"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("offers the next checklist step instead of Complete while steps are open", () => {
  render(<TaskCard capability={capability} categoryLabel={null} onAction={async () => undefined} task={withChecklist([true, false, false])} />);
  fireEvent.click(screen.getByRole("button", { name: /Open task/ }));
  const page = screen.getByRole("dialog");
  expect(within(page).queryByRole("button", { name: /Complete/ })).toBeNull();
  expect(within(page).getByRole("button", { name: /Continue checklist · 1 of 3/ })).toBeTruthy();
});

const inFrame = (node: React.ReactNode) => <SectionChromeProvider value={{ title: "Tasks", setTabs: () => undefined }}>{node}</SectionChromeProvider>;
it("in Classic's frame shows a card, with the one action on late work only", () => {
  const onAction = vi.fn().mockResolvedValue(undefined);
  const late = { ...task, status: "pending", planned_datetime: "2020-01-01T10:00:00Z" } as typeof task;
  const { rerender } = render(inFrame(<TaskCard capability={capability} categoryLabel={null} onAction={onAction} task={late} />));
  fireEvent.click(screen.getByRole("button", { name: /^Complete task/ }));
  return vi.waitFor(() => expect(onAction).toHaveBeenCalledWith({ kind: "complete" })).then(() => {
    rerender(inFrame(<TaskCard capability={capability} categoryLabel={null} onAction={onAction} task={{ ...late, planned_datetime: "2999-01-01T10:00:00Z" }} />));
    expect(screen.queryByRole("button", { name: /^Complete task/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open task/ }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: /^Complete task/ })).toBeTruthy();
  });
});
it("in Classic's frame offers no action to someone who may not change the task", () => {
  render(inFrame(<TaskCard capability={{ ...capability, access: "watcher", canMutate: false }} categoryLabel={null} onAction={vi.fn()} task={{ ...task, status: "pending", planned_datetime: "2020-01-01T10:00:00Z" } as typeof task} />));
  expect(screen.queryByRole("button", { name: /^Complete task/ })).toBeNull();
});
