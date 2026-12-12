import { describe, expect, it } from "vitest";
import { customerEvidenceText, customerFamilyIdNote } from "./relationships";

describe("family and referral evidence", () => {
  it("writes each kind of evidence in words", () => {
    expect(customerEvidenceText({ type: "sheet", source: "Runo calling", row: 12, column: "Spouse Phone" })).toBe('Runo calling, row 12, column "Spouse Phone"');
    expect(customerEvidenceText({ type: "family_id", what: "Same Family ID on a sheet", code: "FAM-1", source: "Walk-in" })).toBe("Same Family ID on a sheet: FAM-1 (Walk-in)");
    expect(customerEvidenceText({ type: "person", what: "Added to the family", by: "Asha" })).toBe("Added to the family by Asha");
    expect(customerEvidenceText({ type: "review", what: "Review duplicates suggests \"Family on one number\"", rule: "R5" })).toContain("(R5)");
  });

  it("explains a Family ID search that finds more than the family, and says nothing when they agree", () => {
    expect(customerFamilyIdNote({ code: "FAM-1", customers: 5, in_this_family: 2, in_other_families: 2, merged_or_archived: 1 }))
      .toBe("Searching FAM-1 finds 5 customers: 2 in this family, 2 in another family, 1 merged or archived.");
    expect(customerFamilyIdNote({ code: "FAM-2", customers: 2, in_this_family: 2, in_other_families: 0, merged_or_archived: 0 })).toBeNull();
  });
});
