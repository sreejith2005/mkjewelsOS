import { describe, expect, it } from "vitest";
import { CUSTOMER_FAMILY_RELATION_LABELS, CUSTOMER_FAMILY_RELATIONS, CUSTOMER_REVIEW_RULE_INFO, CUSTOMER_REVIEW_RULE_ORDER, CUSTOMER_REVIEW_RULES, familyPhrase, reviewBatchLabel, reviewRelationLabel, sameNameEvidenceFacts } from "./reviewRules";

describe("review duplicates by rule (migration 0537)", () => {
  it("describes every rule the database sorts cases into, in order", () => {
    expect([...CUSTOMER_REVIEW_RULE_ORDER].sort()).toEqual([...CUSTOMER_REVIEW_RULES].sort());
    for (const rule of CUSTOMER_REVIEW_RULES) expect(CUSTOMER_REVIEW_RULE_INFO[rule].rule).toBe(rule);
  });
  it("proposes what the owner agreed on 11 December 2026, and nothing for N1", () => {
    expect(["R1", "R2", "R3", "S3"].map((rule) => CUSTOMER_REVIEW_RULE_INFO[rule as "R1"].proposal)).toEqual(["same", "same", "same", "same"]);
    expect(CUSTOMER_REVIEW_RULE_INFO.R4.proposal).toBe("not_a_person");
    expect(CUSTOMER_REVIEW_RULE_INFO.R5.proposal).toBe("family");
    expect(["S1", "S2", "S4"].map((rule) => CUSTOMER_REVIEW_RULE_INFO[rule as "S1"].proposal)).toEqual(["different", "different", "different"]);
    expect(CUSTOMER_REVIEW_RULE_INFO.N1.proposal).toBeNull();
  });
  it("puts evidence into short facts, leaving out what is missing", () => {
    expect(sameNameEvidenceFacts({ dob: "same", email: "different", pincode: "missing", same_family: true })).toEqual([
      { label: "Date of birth same", tone: "same" }, { label: "Email differs", tone: "different" }, { label: "Same family", tone: "same" },
    ]);
    expect(sameNameEvidenceFacts(null)).toEqual([]);
  });
  it("words relations and batches", () => {
    expect(reviewRelationLabel("middle_name_added_or_dropped")).toBe("middle name added or dropped");
    expect(reviewBatchLabel({ action: "approve", rule: "R1", items: 4906 })).toBe("Approved 4,906 cases of R1 (Same name once tidied)");
    expect(reviewBatchLabel({ action: "family", rule: "R5", items: 1 })).toBe('Decided "Family member" for 1 case of R5 (Same surname, different first name)');
  });
});

describe("family members in Review duplicates (migration 0571)", () => {
  it("labels every relation the database accepts, unknown first", () => {
    expect(CUSTOMER_FAMILY_RELATIONS[0]).toBe("unknown");
    for (const relation of CUSTOMER_FAMILY_RELATIONS) expect(CUSTOMER_FAMILY_RELATION_LABELS[relation]).toBeTruthy();
  });
  it("words a relation, saying when it is a guess or not known", () => {
    expect(familyPhrase("Seema Mehta", "Rakesh Mehta", "wife", true)).toBe("Seema Mehta is Rakesh Mehta's wife");
    expect(familyPhrase("Seema Mehta", "Rakesh Mehta", "mother_in_law", false)).toBe("Seema Mehta is Rakesh Mehta's mother-in-law (not sure)");
    expect(familyPhrase("Seema Mehta", "Rakesh Mehta", "unknown", null)).toBe("Seema Mehta and Rakesh Mehta: same family, relation not known");
  });
});
