import { describe, expect, it } from "vitest";
import { readVoiceTaskLocally } from "./voiceLocalHints";
import { resolveVoiceDeadline } from "./voiceDeadline";

const people = ["SREEJITH MADHAVADAS", "NEHA JAISWAL", "DEEPA BHOSALE", "DEEPALI BHATE", "Ram Raimalani"];
const read = (text: string) => readVoiceTaskLocally(text, { peopleNames: people });
// Wednesday 10 December 2026, 2 pm in India.
const now = "2026-12-10T08:30:00Z";
const due = (text: string) => {
  const { hints } = read(text);
  return resolveVoiceDeadline({ dateExpression: hints.date_expression, timeExpression: hints.time_expression, now, timeZone: "Asia/Kolkata" });
};

describe("readVoiceTaskLocally", () => {
  it("reads a one-line task: title, deadline words and priority, no AI needed", () => {
    const reading = read("Count the display stock by tomorrow 5 pm, urgent");
    expect(reading.hints).toMatchObject({ title: "Count the display stock", date_expression: "tomorrow", time_expression: "5 pm", priority: "high", task_type: "delegation", checklist_items: [] });
    expect(reading.complex).toBe(false);
    expect(due("Count the display stock by tomorrow 5 pm, urgent").plannedDatetime).toBe("2026-12-11T11:30:00.000Z");
  });

  it("finds the person and keeps them out of the title", () => {
    const { hints } = read("Ask Sreejith to send the gold rate sheet on Friday");
    expect(hints).toMatchObject({ title: "Send the gold rate sheet", assignee_hint: "SREEJITH MADHAVADAS", date_expression: "friday" });
  });

  it("understands Hinglish deadline words", () => {
    const { hints } = read("Neha ko kal shaam tak customer list update karna hai");
    expect(hints.title).toBe("Customer list update");
    expect(hints.assignee_hint).toBe("NEHA JAISWAL");
    expect(hints.date_expression).toBe("tomorrow");
    expect(hints.time_expression).toBe("evening");
    expect(read("parso tak report bhejo").hints.date_expression).toBe("day after tomorrow");
  });

  it("keeps the speaker's capital letters in the title", () => {
    expect(read("Call Mr Shah about the Diwali order next Monday at 11").hints).toMatchObject({ title: "Call Mr Shah about the Diwali order", date_expression: "next monday", time_expression: "at 11" });
  });

  it("reads dates, ranges and relative days the deadline resolver understands", () => {
    expect(read("Polish the bangles by 15 December").hints.date_expression).toBe("15 december");
    expect(read("Finish the audit in 3 days").hints.date_expression).toBe("in 3 days");
    expect(read("Clean the vault end of the week").hints.date_expression).toBe("end of the week");
    expect(read("Clean the vault").hints.date_expression).toBeNull();
    expect(read("Call back the walk-in tomorrow").hints.title).toBe("Call back the walk-in");
  });

  it("does not guess a priority from the word important alone", () => {
    expect(read("Bring the important documents tomorrow").hints).toMatchObject({ title: "Bring the important documents", priority: null });
    expect(read("Low priority: tidy the back shelf").hints.priority).toBe("low");
  });

  it("only a first name that belongs to one person counts", () => {
    const twoDeepas = [...people, "DEEPA SHAH"];
    expect(readVoiceTaskLocally("Deepa should file the GST papers", { peopleNames: twoDeepas }).hints.assignee_hint).toBeNull();
    expect(readVoiceTaskLocally("Deepa Bhosale should file the GST papers", { peopleNames: twoDeepas }).hints.assignee_hint).toBe("DEEPA BHOSALE");
    expect(read("Deepa should file the GST papers").hints.assignee_hint).toBe("DEEPA BHOSALE");
  });

  it("marks long, step-by-step, many-person or Hindi-script notes as complex (worth the AI reader)", () => {
    expect(read("First count the rings, then weigh them, after that update the register and finally send me the total").complex).toBe(true);
    expect(read("Sreejith and Neha should both check the CCTV footage tomorrow").complex).toBe(true);
    expect(read("कल शाम तक स्टॉक गिनो").complex).toBe(true);
    expect(read("tomorrow").complex).toBe(true);
    expect(read(Array.from({ length: 45 }, () => "word").join(" ")).complex).toBe(true);
  });

  it("gives a long note a short title and keeps every detail in the description", () => {
    const { hints } = read("Check the stock of all gold chains in the front counter and the back store, note the weights and missing tags");
    expect(hints.title).toBe("Check the stock of all gold chains in the front counter");
    expect(hints.description).toBe("Check the stock of all gold chains in the front counter and the back store, note the weights and missing tags");
  });
});
