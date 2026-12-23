import { describe, expect, it } from "vitest";
import { TASK_CONTROL_TAB_LABELS } from "../taskControlView";
import { TASK_SUBSECTION_LABELS } from "../taskSearch";
import { featureChildren } from "./featureRegistry";

// Written out in the registry to keep the Tasks modules off the first screen; they must stay the same tabs.
describe("Developer Mode parts of Tasks and Task Control", () => {
  it("are the Tasks lists", () => {
    const lists = featureChildren("checklist_tasks").filter((part) => !["checklist_tasks.supervising", "checklist_tasks.calendar"].includes(part.id));
    expect(lists.map((part) => [part.id.replace("checklist_tasks.", ""), part.label])).toEqual(Object.entries(TASK_SUBSECTION_LABELS));
  });
  it("are the Task Control tabs", () => {
    expect(featureChildren("task_templates").map((part) => [part.id.replace("task_templates.", ""), part.label])).toEqual(TASK_CONTROL_TAB_LABELS.map(([id, label]) => [id, label]));
  });
});
