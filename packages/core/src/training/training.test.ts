import { describe, expect, it } from "vitest";
import { USER_ROLES, type UserRole } from "../roleMenu";
import { builtinAccessContext, hasPermission, resolvePageAccess } from "../permissions";
import { DEFAULT_SECTION_CONTROLS } from "../settings";
import { TRAINING_LESSONS, searchTrainingLessons, trainingLessonsFor } from "./index";

const forRole = (role: UserRole, controls = DEFAULT_SECTION_CONTROLS) => {
  const access = builtinAccessContext({ id: "p", user_role: role });
  return trainingLessonsFor((page) => resolvePageAccess(access, controls, page) === "allowed", (key) => hasPermission(access, key)).map((lesson) => lesson.id);
};

describe("training lessons by role", () => {
  it("gives the CRM team its own sections and nothing of the managers' or admins'", () => {
    expect(forRole("crm")).toEqual(["start", "home", "tasks", "attendance", "calls", "crm", "forms", "fms", "notifications", "reports", "ask_kiara", "settings"]);
  });

  it("leaves CRM and Calls out for staff and housekeeping", () => {
    for (const role of ["staff", "doer", "housekeeping"] as const) {
      expect(forRole(role)).not.toContain("crm");
      expect(forRole(role)).not.toContain("calls");
      expect(forRole(role)).not.toContain("team_attendance");
    }
    expect(forRole("housekeeping")).not.toContain("forms");
  });

  it("adds team lessons for managers, and permissions only for the Super Admin", () => {
    expect(forRole("manager")).toEqual(expect.arrayContaining(["team_attendance", "task_control", "users"]));
    for (const role of USER_ROLES) expect(forRole(role).includes("access"), role).toBe(role === "super_admin");
    expect(forRole("super_admin")).toHaveLength(TRAINING_LESSONS.length);
  });

  it("drops the lesson of a section switched off in Developer Mode", () => {
    const controls = { ...DEFAULT_SECTION_CONTROLS, section_availability: { ...DEFAULT_SECTION_CONTROLS.section_availability, calls: false } };
    expect(forRole("crm", controls)).not.toContain("calls");
  });

  it("has unique ids that are safe file names, and steps in every lesson", () => {
    expect(new Set(TRAINING_LESSONS.map((lesson) => lesson.id)).size).toBe(TRAINING_LESSONS.length);
    for (const lesson of TRAINING_LESSONS) {
      expect(lesson.id).toMatch(/^[a-z_]+$/);
      expect(lesson.steps.length).toBeGreaterThan(1);
    }
  });
});

it("finds lessons by a word in the title or a step", () => {
  expect(searchTrainingLessons(TRAINING_LESSONS, "password").map((lesson) => lesson.id)).toEqual(["start", "settings"]);
  expect(searchTrainingLessons(TRAINING_LESSONS, "apply LEAVE").map((lesson) => lesson.id)).toEqual(["attendance"]);
  expect(searchTrainingLessons(TRAINING_LESSONS, " ")).toHaveLength(TRAINING_LESSONS.length);
});
