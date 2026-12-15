import { describe, expect, it } from "vitest";
import { activityAnswerGroups } from "./activityRecord";

const base = { section: null, options: null, validation: null, names: {} };

describe("a CRM V2 activity's captured form (0561)", () => {
  it("shows every answer as staff read it, grouped by section, and marks what was not captured", () => {
    const groups = activityAnswerGroups([
      { ...base, key: "mobile", label: "Customer mobile", type: "phone", value: "••••••0520" },
      { ...base, key: "category", label: "Product category", type: "select", section: "visit", value: "gold_chain", options: [{ value: "gold_chain", label: "Chain Gold" }] },
      { ...base, key: "who", label: "Salesperson", type: "user_dropdown", section: "visit", value: "6b1c2a5e-0000-4000-8000-000000000001", names: { "6b1c2a5e-0000-4000-8000-000000000001": "Neha Jaiswal" } },
      { ...base, key: "budget", label: "Budget", type: "currency", section: "visit", value: 150000 },
      { ...base, key: "remark", label: "Discussion", type: "textarea", section: "visit", value: "" },
    ], [{ key: "visit", title: "Store visit" }]);
    expect(groups.map((group) => group.title)).toEqual([null, "Store visit"]);
    expect(groups[0]!.rows[0]).toMatchObject({ label: "Customer mobile", display: "••••••0520", answered: true });
    expect(groups[1]!.rows.map((row) => row.display)).toEqual(["Chain Gold", "Neha Jaiswal", "₹1,50,000.00", ""]);
    expect(groups[1]!.rows[3]!.answered).toBe(false);
  });

  it("shows an answer of a question type this app does not know as plain text", () => {
    const [group] = activityAnswerGroups([
      { ...base, key: "x", label: null, type: "something_new", value: "plain" },
    ], null);
    expect(group!.rows[0]).toMatchObject({ label: "x", display: "plain" });
  });
});
