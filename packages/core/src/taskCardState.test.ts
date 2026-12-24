import { describe, expect, it } from "vitest";
import { deriveTaskCardState, parseSingleItemCompletion, singleChecklistItem, taskEvidenceContentType, taskEvidenceFileError, taskFormLinkedModule, type TaskCardInput } from "./taskCardState";
import type { TaskMutationCapability } from "./taskCapabilities";

const NOW = new Date("2026-09-09T10:00:00.000Z");

const task = (overrides: Partial<TaskCardInput> = {}): TaskCardInput => ({
  actual_datetime: null,
  assignee_id: "user-1",
  due_datetime: "2026-09-09T18:00:00.000Z",
  id: "task-1",
  planned_datetime: "2026-09-09T18:00:00.000Z",
  revised_datetime: null,
  status: "pending",
  task_type: "checklist",
  requires_form: false,
  requires_upload: false,
  ...overrides,
});

const capability = (overrides: Partial<TaskMutationCapability> = {}): TaskMutationCapability => ({
  access: "doer",
  canMutate: true,
  canUseElevatedActions: false,
  watcherLabel: null,
  ...overrides,
});

const derive = (
  overrides: Partial<Parameters<typeof deriveTaskCardState>[0]> = {},
) =>
  deriveTaskCardState({
    task: task(),
    hasAttachment: false,
    hasFormSubmission: false,
    checklists: [],
    capability: capability(),
    now: NOW,
    ...overrides,
  });

describe("deriveTaskCardState", () => {
  it("offers completion on an ordinary assigned task", () => {
    const state = derive();
    expect(state.readOnly).toBe(false);
    expect(state.canComplete).toBe(true);
    expect(state.showDirectComplete).toBe(true);
    expect(state.showDirectUpload).toBe(false);
  });

  describe("an outstanding checklist gates completion", () => {
    // Migration 0342: the server refuses to complete a task with an open required item.
    it("waits for the required items, and says so", () => {
      const state = derive({
        checklists: [
          { is_completed: false, is_required: true },
          { is_completed: false, is_required: true },
        ],
      });
      expect(state.checklistPending).toBe(true);
      expect(state.canComplete).toBe(false);
      expect(state.checklistProgress.completedItems).toBe(0);
      expect(state.checklistProgress.totalItems).toBe(2);
    });

    it("an optional item never holds the task back", () => {
      const state = derive({ checklists: [{ is_completed: true, is_required: true }, { is_completed: false, is_required: false }] });
      expect(state.checklistPending).toBe(false);
      expect(state.canComplete).toBe(true);
    });

    it("names what is owed besides the checklist", () => {
      expect(derive({ task: task({ requires_upload: true, requires_form: true }) }).outstandingGates).toEqual(["upload", "form"]);
      expect(derive({ task: task({ requires_upload: true }), hasAttachment: true }).outstandingGates).toEqual([]);
    });
  });

  describe("read-only cases", () => {
    it("treats an FMS stage as read-only in the feed even for a doer", () => {
      expect(derive({ task: task({ task_type: "fms" }) }).readOnly).toBe(true);
    });

    it("treats an FMS stage as read-only even for an elevated viewer", () => {
      const state = derive({
        task: task({ task_type: "fms" }),
        capability: capability({ access: "elevated", canUseElevatedActions: true }),
      });
      expect(state.readOnly).toBe(true);
      expect(state.showDirectComplete).toBe(false);
    });

    it("is read-only when the viewer cannot mutate", () => {
      const state = derive({ capability: capability({ access: "read_only", canMutate: false }) });
      expect(state.readOnly).toBe(true);
      expect(state.showDirectComplete).toBe(false);
    });
  });

  describe("evidence and forms gate completion", () => {
    it("withholds completion until a required upload exists", () => {
      const state = derive({ task: task({ requires_upload: true, task_type: "delegation" }), hasAttachment: false });
      expect(state.requiresEvidence).toBe(true);
      expect(state.canComplete).toBe(false);
      expect(state.showDirectUpload).toBe(true);
    });

    it("allows completion once the upload is present", () => {
      const state = derive({ task: task({ requires_upload: true, task_type: "delegation" }), hasAttachment: true });
      expect(state.canComplete).toBe(true);
      expect(state.showDirectUpload).toBe(false);
    });

    it("honors an explicitly required upload on a checklist", () => {
      const state = derive({ task: task({ requires_upload: true, task_type: "checklist" }), hasAttachment: false });
      expect(state.requiresEvidence).toBe(true);
      expect(state.canComplete).toBe(false);
      expect(state.showDirectUpload).toBe(true);
      expect(state.showDirectComplete).toBe(true);
    });

    it("withholds completion until a required form is submitted", () => {
      const state = derive({ task: task({ requires_form: true }), hasFormSubmission: false });
      expect(state.canComplete).toBe(false);
      expect(state.formOnlyAction).toBe(true);
      // A form-only card shows the form action rather than a complete button.
      expect(state.showDirectComplete).toBe(false);
    });

    it("allows completion once the form is submitted", () => {
      expect(derive({ task: task({ requires_form: true }), hasFormSubmission: true }).canComplete).toBe(true);
    });

    it("stops treating the card as form-only once the task is completed", () => {
      const state = derive({ task: task({ requires_form: true, status: "completed" }) });
      expect(state.formOnlyAction).toBe(false);
      expect(state.completed).toBe(true);
    });
  });

  describe("revise", () => {
    it("offers revise on a delegation task to an elevated viewer", () => {
      const state = derive({
        task: task({ task_type: "delegation" }),
        capability: capability({ access: "elevated", canUseElevatedActions: true }),
      });
      expect(state.showReviseForm).toBe(true);
    });

    it("does not offer revise to an ordinary doer", () => {
      expect(derive({ task: task({ task_type: "delegation" }) }).showReviseForm).toBe(false);
    });

    it("does not offer revise on a checklist task", () => {
      const state = derive({
        capability: capability({ access: "elevated", canUseElevatedActions: true }),
      });
      expect(state.showReviseForm).toBe(false);
    });
  });

  describe("status", () => {
    it("marks a task overdue once its deadline has passed", () => {
      const state = derive({
        task: task({ due_datetime: "2026-09-09T08:00:00.000Z", planned_datetime: "2026-09-09T08:00:00.000Z" }),
      });
      expect(state.overdue).toBe(true);
    });

    it("prefers the revised deadline over the due date", () => {
      const state = derive({ task: task({ revised_datetime: "2026-09-10T18:00:00.000Z" }) });
      expect(state.deadline).toBe("2026-09-10T18:00:00.000Z");
      expect(state.overdue).toBe(false);
    });

    it("offers nothing on a blocked task", () => {
      const state = derive({ task: task({ status: "blocked" }) });
      expect(state.blocked).toBe(true);
      expect(state.showDirectComplete).toBe(false);
      expect(state.showReviseForm).toBe(false);
    });
  });
});

describe("singleChecklistItem", () => {
  const item = { id: "i1", is_completed: false, is_required: true };
  const read = (overrides: Partial<Parameters<typeof singleChecklistItem<typeof item>>[0]> = {}) =>
    singleChecklistItem({ task: { task_type: "delegation", status: "pending" }, checklists: [item], assigneeIds: ["user-1"], capability: capability(), viewerId: "user-1", ...overrides });

  it("offers the tick to an active doer of open work", () => {
    expect(read()).toEqual({ item, tappable: true });
  });

  it("shows it, without the tick, to anyone else", () => {
    expect(read({ viewerId: "admin-1", capability: capability({ access: "elevated", canUseElevatedActions: true }) })?.tappable).toBe(false);
    expect(read({ capability: capability({ access: "watcher", canMutate: false }) })?.tappable).toBe(false);
    expect(read({ viewerId: undefined })?.tappable).toBe(false);
  });

  it("closes on finished and blocked work", () => {
    expect(read({ task: { task_type: "delegation", status: "completed" } })?.tappable).toBe(false);
    expect(read({ task: { task_type: "delegation", status: "blocked" } })?.tappable).toBe(false);
  });

  it("is not for FMS work, an empty checklist or a longer one", () => {
    expect(read({ task: { task_type: "fms", status: "pending" } })).toBeNull();
    expect(read({ checklists: [] })).toBeNull();
    expect(read({ checklists: [item, { ...item, id: "i2" }] })).toBeNull();
  });
});

describe("parseSingleItemCompletion", () => {
  it("reads the three outcomes", () => {
    expect(parseSingleItemCompletion({ outcome: "completed", gates: [], review: true })).toEqual({ outcome: "completed", gates: [], review: true });
    expect(parseSingleItemCompletion({ outcome: "checked", gates: ["upload", "other"] })).toEqual({ outcome: "checked", gates: ["upload"], review: false });
  });
  it("never reads an unknown answer as done", () => {
    expect(() => parseSingleItemCompletion(null)).toThrow();
    expect(() => parseSingleItemCompletion({ outcome: "ok", gates: [] })).toThrow();
  });
});

describe("taskFormLinkedModule", () => {
  it("files a delegation task's form under the only module the server accepts for it", () => {
    expect(taskFormLinkedModule("delegation")).toBe("delegation_task");
  });

  it("files every other task's form as a checklist task", () => {
    for (const type of ["checklist", "fms", null, undefined])
      expect(taskFormLinkedModule(type)).toBe("checklist_task");
  });
});

describe("taskEvidenceFileError", () => {
  const message = "Upload a photo or PDF up to 10 MB, or a video up to 50 MB.";

  it("accepts images and PDFs up to 10 MB", () => {
    expect(taskEvidenceFileError({ size: 1024, type: "image/jpeg" })).toBeNull();
    expect(taskEvidenceFileError({ size: 10 * 1024 * 1024, type: "application/pdf" })).toBeNull();
  });

  it("accepts phone videos up to 50 MB", () => {
    expect(taskEvidenceFileError({ size: 50 * 1024 * 1024, type: "video/mp4" })).toBeNull();
    expect(taskEvidenceFileError({ size: 20 * 1024 * 1024, type: "video/quicktime" })).toBeNull();
    expect(taskEvidenceFileError({ size: 1024, type: "video/3gpp" })).toBeNull();
    expect(taskEvidenceFileError({ size: 50 * 1024 * 1024 + 1, type: "video/mp4" })).toBe("Videos can be up to 50 MB. Record a shorter clip and try again.");
  });

  it("refuses other types, empty files, and photos or PDFs over 10 MB", () => {
    expect(taskEvidenceFileError({ size: 1024, type: "image/heic" })).toBe(message);
    expect(taskEvidenceFileError({ size: 1024, type: "video/x-msvideo" })).toBe(message);
    expect(taskEvidenceFileError({ size: 0, type: "image/png" })).toBe(message);
    expect(taskEvidenceFileError({ size: 10 * 1024 * 1024 + 1, type: "image/png" })).toBe(message);
  });
});

describe("taskEvidenceContentType", () => {
  it("keeps an accepted reported type", () => {
    expect(taskEvidenceContentType({ name: "clip.mp4", type: "video/mp4" })).toBe("video/mp4");
  });

  it("falls back to the extension when a picker reports no type", () => {
    expect(taskEvidenceContentType({ name: "VID_2026.MOV", type: "" })).toBe("video/quicktime");
    expect(taskEvidenceContentType({ name: "clip.3gp", type: "application/octet-stream" })).toBe("video/3gpp");
    expect(taskEvidenceContentType({ name: "notes.txt", type: "" })).toBeNull();
  });

  it("never overrides a reported type that is not accepted", () => {
    expect(taskEvidenceContentType({ name: "renamed.mp4", type: "image/gif" })).toBeNull();
  });
});
