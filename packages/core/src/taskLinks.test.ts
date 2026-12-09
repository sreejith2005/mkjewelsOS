import { describe, expect, it } from "vitest";
import { parseTaskListLink, taskListPath } from "./taskLinks";

const id = "4d130000-0000-0000-0000-000000000006";

describe("Tasks links", () => {
  it("builds and reads back the tab, range, status and task", () => {
    const path = taskListPath({ taskId: id, view: "delegated", scope: "today", status: "completed" });
    expect(path).toBe(`/tasks?task_id=${id}&view=delegated&scope=today&status=completed`);
    expect(parseTaskListLink(path.slice("/tasks".length))).toEqual({ taskId: id, view: "delegated", scope: "today", status: "completed" });
  });

  it("ignores values it does not know", () => {
    expect(parseTaskListLink("?view=secret&scope=year&status=all&task_id=nope")).toEqual({});
    expect(taskListPath({})).toBe("/tasks");
  });
});
