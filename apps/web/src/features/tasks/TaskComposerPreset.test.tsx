// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VoiceDeadline } from "@jewelos/core";
import type { UserProfile } from "@/types";
import type { TaskReferenceData } from "./api";
import type { VoiceTaskInterpretation } from "./voiceApi";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

// The recorder itself is exercised by hand; these tests cover what the composer
// does with an interpretation, which is where the assignment risk lives.
const { interpretationRef } = vi.hoisted(() => ({ interpretationRef: { current: null as VoiceTaskInterpretation | null } }));
vi.mock("./VoiceTaskCapture", () => ({
  VoiceTaskCapture: ({ onInterpreted }: { onInterpreted: (value: VoiceTaskInterpretation) => void }) => (
    <button onClick={() => interpretationRef.current && onInterpreted(interpretationRef.current)} type="button">Apply voice note</button>
  ),
}));

const { TaskComposer } = await import("./TaskComposer");

afterEach(() => {
  cleanup();
  toastSuccess.mockClear();
  interpretationRef.current = null;
});

const data = {
  branches: [{ id: "branch-1", name: "Bandra" }],
  categories: [{ id: "category-1", label: "Operations" }],
  priorities: [{ id: "priority-high", label: "High", value: "high" }, { id: "priority-low", label: "Low", value: "low" }],
  departments: [{ branch_id: "branch-1", id: "department-1", name: "Sales" }],
  designations: [],
  forms: [],
  templates: [],
  users: [
    { branch_id: "branch-1", buddy_id: null, secondary_buddy_id: null, reports_to_user_id: null, department_id: "department-1", employee_code: "E-1", employee_name: "Ashwini", first_name: "Ashwini", id: "user-1", last_name: null, tenant_id: "tenant-1", user_role: "manager", working_status: "active" },
    { branch_id: "branch-1", buddy_id: null, secondary_buddy_id: null, reports_to_user_id: null, department_id: "department-1", employee_code: "E-2", employee_name: "Teammate", first_name: "Teammate", id: "doer-1", last_name: null, tenant_id: "tenant-1", user_role: "staff", working_status: "active" },
  ],
} as TaskReferenceData;

const profile = {
  branch_id: "branch-1",
  department_id: "department-1",
  designation_id: null,
  id: "user-1",
  tenant_id: "tenant-1",
  user_role: "manager",
} as UserProfile;

const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

const resolvedDeadline: VoiceDeadline = {
  status: "resolved",
  dateExpression: "tomorrow",
  timeExpression: null,
  hasExplicitDate: true,
  hasExplicitTime: false,
  date: tomorrow.slice(0, 10),
  time: "19:00",
  timeSource: "default",
  range: null,
  plannedDatetime: tomorrow,
  timeZone: "Asia/Kolkata",
  note: "“tomorrow” → tomorrow, 7:00 PM (no time said, default 7:00 PM)",
};

const unresolvedDeadline = (overrides: Partial<VoiceDeadline>): VoiceDeadline => ({
  ...resolvedDeadline, date: null, time: null, timeSource: null, plannedDatetime: null, note: null, ...overrides,
});

const interpretation = (overrides: Partial<VoiceTaskInterpretation["draft"]> = {}, gaps: VoiceTaskInterpretation["gaps"] = []): VoiceTaskInterpretation => ({
  transcript: "Ask Teammate to count the stock by tomorrow",
  gaps,
  draft: {
    title: "Count the stock",
    description: "Front display only",
    assigneeId: "doer-1",
    assignmentReason: 'Matched "Teammate"',
    plannedDatetime: tomorrow,
    deadline: resolvedDeadline,
    priority: "low",
    taskType: "delegation",
    checklist: [],
    ...overrides,
  },
});

function renderComposer(overrides: Partial<Parameters<typeof TaskComposer>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue("task-1");
  render(<TaskComposer
    canUseVoice
    data={data}
    onClose={vi.fn()}
    onCreated={vi.fn()}
    onSave={onSave}
    onUploadAttachment={vi.fn()}
    profile={profile}
    {...overrides}
  />);
  return { onSave };
}

describe("TaskComposer from Home quick delegation", () => {
  it("opens already assigned to the person whose mic was tapped (Type instead)", () => {
    renderComposer({ presetAssigneeId: "doer-1" });

    expect(screen.getByTestId("preset-assignee-notice").textContent).toContain("Teammate");
    expect(screen.getByTestId("task-selector-users").textContent).toContain("Teammate");
  });

  it("drops the notice when the author changes the user by hand", () => {
    renderComposer({ presetAssigneeId: "doer-1" });
    fireEvent.click(screen.getByTestId("task-selector-users").querySelector("button") as HTMLButtonElement);
    fireEvent.click(screen.getByLabelText("Ashwini"));

    expect(screen.queryByTestId("preset-assignee-notice")).toBeNull();
  });

  it("keeps the tapped person when the note names somebody else", async () => {
    const { onSave } = renderComposer({ presetAssigneeId: "doer-1", initialVoice: interpretation({ assigneeId: "user-1", assignmentReason: 'Matched "Ashwini"' }) });

    expect((screen.getByPlaceholderText("Add Title") as HTMLInputElement).value).toBe("Count the stock");
    expect(screen.getByTestId("task-selector-users").textContent).toContain("Teammate");
    expect(screen.queryByTestId("voice-assignment-reason")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Assign Task/i }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect((onSave.mock.calls[0] as [unknown, string[]])[1]).toEqual(["doer-1"]);
  });

  it("does not report a missing user when the note named nobody", () => {
    renderComposer({ presetAssigneeId: "doer-1", initialVoice: interpretation({ assigneeId: null, assignmentReason: null }, ["assignee"]) });

    expect(screen.queryByTestId("voice-gap-alert")).toBeNull();
    expect(screen.getByTestId("task-selector-users").textContent).toContain("Teammate");
  });

  it("still asks for the deadline when the note did not give one", () => {
    renderComposer({ presetAssigneeId: "doer-1", initialVoice: interpretation({ plannedDatetime: null, deadline: unresolvedDeadline({ status: "missing", dateExpression: null }) }, ["due"]) });

    expect(screen.getByTestId("voice-gap-alert").textContent).not.toContain("User not selected.");
    expect(screen.getByTestId("voice-gap-alert")).toBeTruthy();
  });

  it("ignores a preset person this author cannot assign to", () => {
    renderComposer({ presetAssigneeId: "outside-scope" });

    expect(screen.queryByTestId("preset-assignee-notice")).toBeNull();
    expect(screen.getByTestId("task-selector-users").textContent).not.toContain("Teammate");
  });
});
