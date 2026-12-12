import { describe, expect, it } from "vitest";
import { factText, otherFacts, profileFact } from "./profileModel";

describe("profile facts", () => {
  it("keeps No, false and 0 as values; only blanks are empty", () => {
    expect(factText("No")).toBe("No");
    expect(factText(false)).toBe("No");
    expect(factText(true)).toBe("Yes");
    expect(factText(0)).toBe("0");
    expect(factText("Not interested")).toBe("Not interested");
    expect(factText("")).toBeNull();
    expect(factText("  ")).toBeNull();
    expect(factText([])).toBeNull();
    expect(factText(null)).toBeNull();
  });

  it("shows a cleaned field the layout does not know as an other detail", () => {
    const page = { answers: [], standards: { purity_preference: { value: "22K", code: "x:22k", status: "standardized", readings: [] } } };
    expect(otherFacts(page).map((fact) => [fact.key, fact.value])).toEqual([["purity_preference", "22K"]]);
  });

  it("shows a cleaned value of No", () => {
    const page = { answers: [], standards: { gift_given: { value: "No", code: "x:no", status: "standardized", readings: [] } } };
    expect(profileFact(page, { key: "gift_given", label: "Gift given" }).value).toBe("No");
  });
});
