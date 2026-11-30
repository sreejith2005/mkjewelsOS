import { describe, expect, it } from "vitest";
import { parseStdAiReply, stdAiSystemPrompt, stdAiUserPrompt, type StdAiBatch } from "./stdAi";

const batch: StdAiBatch = {
  run_id: "r1", field: "city", label: "City", policy: "place", domain: "place", left: 2,
  values: [{ code: "place:mumbai", label: "Mumbai", kind: "city", path: "Mumbai, Maharashtra, India" }],
  items: [
    { input_key: "mumbaii", customers: 3, answers: 3, status: "unmapped", examples: ["MUMBAII"], sheets: ["Master sheet"], candidates: [], similar: [] },
    { input_key: "sion mumbai", customers: 1, answers: 1, status: "unmapped", examples: ["SION, MUMBAI"], sheets: [], candidates: [],
      similar: [{ code: "place:mumbai", label: "Mumbai", kind: "city", path: "Mumbai, Maharashtra, India" }] },
  ],
};

describe("AI suggestions for Clean up data", () => {
  it("sends spellings and values only, never customer details", () => {
    const prompt = stdAiUserPrompt(batch);
    expect(prompt).toContain("place:mumbai = Mumbai, Maharashtra, India (city)");
    expect(prompt).toContain('"input_key":"sion mumbai"');
    expect(prompt).toContain("locality");
    expect(prompt).not.toMatch(/phone|name"/i);
    expect(stdAiSystemPrompt()).toContain("Never decide anything about a person's community");
  });

  it("reads map, new and status answers and drops anything not asked", () => {
    const reply = `Here you go:\n${JSON.stringify({ answers: [
      { input_key: "mumbaii", action: "map", code: "place:mumbai", confidence: 0.98, reason: "typo" },
      { input_key: "mumbaii", action: "status", status: "invalid", confidence: 1 },
      { input_key: "sion mumbai", action: "new", label: "Sion", kind: "locality", parent: "place:mumbai", confidence: 1.4 },
      { input_key: "someone else", action: "map", code: "place:mumbai", confidence: 1 },
      { input_key: "x", action: "delete" },
    ] })}`;
    expect(parseStdAiReply(reply, ["mumbaii", "sion mumbai"])).toEqual([
      { input_key: "mumbaii", action: "map", code: "place:mumbai", confidence: 0.98, reason: "typo" },
      { input_key: "sion mumbai", action: "new", label: "Sion", kind: "locality", parent: "place:mumbai", confidence: 1, reason: "" },
    ]);
  });

  it("returns nothing for a reply that is not JSON", () => {
    expect(parseStdAiReply("sorry", ["a"])).toEqual([]);
    expect(parseStdAiReply('{"answers": 3}', ["a"])).toEqual([]);
  });
});
