import { describe, expect, it } from "vitest";
import { dupAiCostEstimate, dupAiSystemPrompt, dupAiUserPrompt, parseDupAiReply } from "./dupAi";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("duplicate AI", () => {
  it("keeps only valid answers for the cases asked, once each", () => {
    const text = `Here you go: {"answers":[
      {"id":"${A}","suggestion":"family","confidence":"high","reason":" Same surname "},
      {"id":"${A}","suggestion":"same","confidence":"high","reason":"dup"},
      {"id":"${B}","suggestion":"merge","confidence":"high","reason":"bad"},
      {"id":"other","suggestion":"same","confidence":"high","reason":"not asked"}]}`;
    expect(parseDupAiReply(text, [A, B])).toEqual([{ id: A, suggestion: "family", confidence: "high", reason: "Same surname" }]);
    expect(parseDupAiReply("no json", [A])).toEqual([]);
  });

  it("treats a missing confidence as low", () => {
    expect(parseDupAiReply(`{"answers":[{"id":"${A}","suggestion":"unsure"}]}`, [A])[0]).toMatchObject({ confidence: "low", reason: "" });
  });

  it("sends the batch as given and asks for JSON only", () => {
    expect(dupAiSystemPrompt()).toContain("Reply with JSON only");
    expect(JSON.parse(dupAiUserPrompt({ run_id: "r", left_today: 1, items: [] }))).toEqual({ cases: [] });
  });

  it("estimates a few cents for a batch", () => {
    expect(dupAiCostEstimate(0)).toBe(0);
    expect(dupAiCostEstimate(40)).toBeGreaterThan(0.01);
    expect(dupAiCostEstimate(40)).toBeLessThan(0.05);
  });
});
