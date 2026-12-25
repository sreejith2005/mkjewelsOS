import { describe, expect, it } from "vitest";
import { LIBRARY_ACCESS_REFUSED, canFillFromLibrary, formMatchesLifecycle, libraryFillErrorMessage, parseFmsBuiltForms } from "./library";

describe("form library lifecycle filter", () => {
  it("includes archived history in all lifecycle without including it in current forms", () => {
    expect(formMatchesLifecycle("archived", "all")).toBe(true);
    expect(formMatchesLifecycle("archived", "active")).toBe(false);
    expect(formMatchesLifecycle("draft", "active")).toBe(true);
    expect(formMatchesLifecycle("published", "draft")).toBe(false);
    expect(formMatchesLifecycle("archived", "archived")).toBe(true);
  });
});

describe("FMS-built forms", () => {
  it("parses optional authorized workflow-stage pairs and rejects malformed links", () => {
    const link = { workflowId: "workflow", workflowName: "Sales", stageId: "stage", stageName: "Call" };
    expect(parseFmsBuiltForms([{ familyId: "family", links: [link, null, { workflowId: "invalid" }] }]).get("family")?.links).toEqual([link]);
    expect(parseFmsBuiltForms([{ familyId: "family", links: "invalid" }]).get("family")?.links).toBeUndefined();
    const versioned = { ...link, workflowFamilyId: "flow-family", workflowVersion: 3, workflowStatus: "published", stageOrder: 2, isCurrent: true };
    expect(parseFmsBuiltForms([{ familyId: "family", links: [versioned] }]).get("family")?.links).toEqual([versioned]);
    expect(parseFmsBuiltForms([{ familyId: "family", links: [{ ...link, workflowStatus: "deleted", workflowVersion: "3", isCurrent: "yes" }] }]).get("family")?.links).toEqual([link]);
  });
  it("reads families with optional workflow and step names and skips malformed rows", () => {
    const built = parseFmsBuiltForms([{ familyId: "f1", workflows: ["Instagram Leads"], steps: ["Call", ""] }, { familyId: "f2" }, { nope: 1 }, null, "x"]);
    expect([...built.keys()]).toEqual(["f1", "f2"]);
    expect(built.get("f1")).toEqual({ familyId: "f1", workflows: ["Instagram Leads"], steps: ["Call"] });
    expect(built.get("f2")).toEqual({ familyId: "f2", workflows: [], steps: [] });
    expect(parseFmsBuiltForms(null).size).toBe(0);
  });
});

describe("filling from the Library (0623)", () => {
  it("offers only forms the server lists, or every published form when the list is unknown", () => {
    const fillable = new Set(["a"]);
    expect(canFillFromLibrary(fillable, { id: "a", lifecycle: "published" })).toBe(true);
    expect(canFillFromLibrary(fillable, { id: "b", lifecycle: "published" })).toBe(false);
    expect(canFillFromLibrary(fillable, { id: "a", lifecycle: "draft" })).toBe(false);
    expect(canFillFromLibrary(null, { id: "b", lifecycle: "published" })).toBe(true);
  });
  it("turns an access refusal into plain words and keeps other messages", () => {
    expect(libraryFillErrorMessage(new Error("Submit: The form is outside the caller Forms Library scope"))).toBe(LIBRARY_ACCESS_REFUSED);
    expect(libraryFillErrorMessage(new Error("This exact published workflow is not available for the form"))).toBe(LIBRARY_ACCESS_REFUSED);
    expect(libraryFillErrorMessage(new Error("Required visible field note is missing"))).toBe("Required visible field note is missing");
  });
});
