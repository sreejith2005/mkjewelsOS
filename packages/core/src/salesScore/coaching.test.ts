import { describe, expect, it } from "vitest";
import type { AnalysisTranscriptSegment, SalesAnalysisOutput, SalesCheck } from "./analysis";
import { checkState, coachingNotes, languagesOf, speakerShare, speechBars, starsOf, strengthsOf, visitLabel, voicesOf } from "./coaching";
import { decidesLabel, speakerName } from "./people";
import { parseRecorderEvents, RECORDER_EVENT } from "../recording";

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
    expect(speakerShare(segments)).toEqual([{ name: "Salesperson", speaker: "employee", ms: 3000, turns: 1 }, { name: "Customer", speaker: "customer", ms: 1000, turns: 1 }]);
    expect(speakerShare([])).toEqual([]);
  });
  it("keeps unnamed voices apart, and counts their turns", () => {
    const voice = (id: string, number: string | null, start: number, text = "Hello") => ({ ...segment(id, "unknown", start, start + 1000, text), voice: number });
    const chat = [voice("1", "1", 0), voice("2", "2", 1000, "I want a ring"), voice("3", "1", 2000, "Which budget do you have"), voice("4", "2", 3000), voice("5", "2", 4000), voice("6", null, 5000)];
    expect(speakerShare(chat).map(({ name, ms, turns }) => [name, ms, turns])).toEqual([["Voice 2", 3000, 2], ["Voice 1", 2000, 2], ["Not sure who", 1000, 1]]);
    expect(voicesOf(chat)).toEqual([{ voice: "1", speaker: "unknown", sample: "Which budget do you have" }, { voice: "2", speaker: "unknown", sample: "I want a ring" }]);
    expect([speakerName({ speaker: "customer", voice: "2" }), speakerName({ speaker: "unknown" })]).toEqual(["Customer", "Not sure who"]);
    expect(voicesOf(segments), "a transcript from before voices were kept").toEqual([]);
  });
  it("says who it is only as far as it is certain", () => {
    const naming = { salesperson: "Priya", people: [{ person: 1, name: "Ramesh", confirmed: true, quote: null }, { person: 2, name: "Meena", confirmed: false, quote: null }] };
    const names = [{ speaker: "employee", person: 1 }, { speaker: "employee" }, { speaker: "employee", person: 2 }, { speaker: "customer", person: 1 }, { speaker: "customer", person: 2 }, { speaker: "customer", person: null }, { speaker: "unknown", voice: "3" }, { speaker: "unknown" }] as const;
    expect(names.map((line) => speakerName(line, naming))).toEqual(["Priya", "Priya", "Colleague", "Ramesh", "Customer 2", "Customer", "Voice 3", "Not sure who"]);
    expect([decidesLabel({ who: "person", person: 1, quote: null }, naming.people), decidesLabel({ who: "person", person: 2, quote: null }, naming.people), decidesLabel({ who: "absent", person: null, quote: null }), decidesLabel({ who: "shared", person: null, quote: null })]).toEqual(["Ramesh", "Customer 2", "Somebody who is not here", "Together"]);
  });
  it("has words for what a recorder did and keeps nothing but codes", () => {
    expect(parseRecorderEvents([{ at: 1, code: "continue", words: "x" }, { at: 2, code: "Ramesh" }, null])).toEqual([{ at: 1, code: "continue" }]); expect(parseRecorderEvents("x")).toEqual([]);
    expect(RECORDER_EVENT.microphone_on).toBe("Microphone on");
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
    expect(languagesOf([segment("1", "customer", 0, 1, "haar", "sd-IN"), segment("2", "customer", 1, 2, "h", "mr-IN"), segment("3", "customer", 1, 2, "h", "xx")])).toEqual(["Sindhi", "Marathi"]);
  });
});
