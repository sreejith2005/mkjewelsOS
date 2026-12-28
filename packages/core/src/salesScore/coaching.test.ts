import { describe, expect, it } from "vitest";
import type { AnalysisTranscriptSegment, SalesAnalysisOutput, SalesCheck } from "./analysis";
import { checkState, coachingNotes, languagesOf, speakerShare, speechBars, starsOf, strengthsOf, visitLabel } from "./coaching";

const check = (key: string, rating: number | null, gap: string | null = null): SalesCheck => ({ area: "greeting_sop", key, label: key, rating, gap, coach: gap && "Do it", evidence: [] });
// Only the fields these helpers read.
const output = (patch: Partial<SalesAnalysisOutput>) => ({ coaching_gaps: [], coaching_strengths: [], coaching_interventions: [], ...patch }) as unknown as SalesAnalysisOutput;
const segment = (id: string, speaker: AnalysisTranscriptSegment["speaker"], start: number, end: number, text = "one two", language = "hi") =>
  ({ id, speaker, start_ms: start, end_ms: end, raw_text: text, language }) as unknown as AnalysisTranscriptSegment;

describe("ratings as people read them", () => {
  it("turns 0–10 into one to five stars", () => {
    expect([0, 3, 5, 7, 10].map(starsOf)).toEqual([1, 2, 3, 4, 5]);
    expect([7, 6.9, 3.9].map(checkState)).toEqual(["done", "partial", "missed"]);
  });
});
describe("coaching notes", () => {
  it("lists partial and missed steps weakest first and leaves out what did not apply", () => {
    const notes = coachingNotes(output({ checks: [check("a", 5, "half"), check("b", 1, "none"), check("c", 9), check("d", null)] }), () => "Greeting");
    expect(notes.map((note) => [note.key, note.state, note.area, note.ratable])).toEqual([["b", "missed", "Greeting", true], ["a", "partial", "Greeting", true]]);
    expect(notes[0]).not.toHaveProperty("rating");
  });
  it("falls back to the general gaps of an older analysis, which cannot be marked", () => {
    const notes = coachingNotes(output({ coaching_gaps: [{ text: "Budget not asked", evidence: [] }], coaching_interventions: [{ text: "Ask the budget early", evidence: [] }] }), () => undefined);
    expect(notes).toEqual([{ key: "gap-0", area: null, step: null, state: null, gap: "Budget not asked", coach: "Ask the budget early", evidence: [], ratable: false }]);
  });
  it("shows named strengths before the steps done well", () => {
    expect(strengthsOf(output({ coaching_strengths: [{ text: "Warm", evidence: [] }], checks: [check("x", 8), check("y", 10), check("z", 4, "g")] })).map((item) => item.text)).toEqual(["Warm", "y", "x"]);
  });
});
describe("the visit", () => {
  it("names known values and stays silent on the rest", () => {
    expect([visitLabel("occasion", "wedding"), visitLabel("occasion", "divorce"), visitLabel("visit", null)]).toEqual(["Wedding", null, null]);
  });
});
describe("who spoke", () => {
  const segments = [segment("1", "employee", 0, 1000), segment("2", "employee", 1000, 3000), segment("3", "customer", 3000, 4000, "haan", "en"), segment("4", "employee", 4000, 5000, " ")];
  it("adds time and counts a turn only when the speaker changes", () => {
    expect(speakerShare(segments)).toMatchObject({ employee: { ms: 3000, turns: 1 }, customer: { ms: 1000, turns: 1 }, unknown: { ms: 0, turns: 0 } });
  });
  it("draws one bar for each stretch, tallest where most was said", () => {
    const bars = speechBars(segments, 5000, 5);
    expect(bars.map((bar) => bar.speaker)).toEqual(["employee", "employee", "employee", "customer", null]);
    expect(bars[0]?.level).toBe(1);
    expect(bars[4]?.level).toBe(0);
    expect(speechBars([], 0, 3).every((bar) => bar.level === 0)).toBe(true);
  });
  it("names the languages heard, most used first", () => {
    expect(languagesOf(segments)).toEqual(["Hindi", "English"]);
  });
});
