import { describe, expect, it } from "vitest";
import { routineLabel, timelineLine, type TimelineLineEntry } from "./timelineLine";

const TODAY = "2026-12-29";
const call = (over: Partial<TimelineLineEntry> = {}): TimelineLineEntry => ({
  occurred_at: "2026-12-28T09:21:00Z", channel: "call", direction: "outbound", purpose: "other", outcome: null, result: "neutral", successful: true, non_contact_reason: null, notes: null,
  staff: "RAVI SHAH", attended_by: null, branch: null, kind: "call", source: "runo", products: [], follow_ups: [], appointments: [], ...over });
const line = (over: Partial<TimelineLineEntry> = {}) => timelineLine(call(over), TODAY);

describe("a contact on the timeline in plain words", () => {
  it("says what the client said, not how it was recorded", () => {
    const out = line({ outcome: "Order Followup", process_name: "Default process", notes: "customer said ap delivery karwa dijiye", attended_by: "Karan Rao", branch: "BANDRA", call: { duration_seconds: 62 } as never });
    expect(out).toMatchObject({ title: "Order follow-up", said: "Customer said ap delivery karwa dijiye", meta: ["Call, 1 min 2 s", "Ravi Shah", "Karan Rao", "Bandra"], routine: false });
    expect(JSON.stringify(out)).not.toMatch(/Default process|Neutral/);
  });
  it("names a call of which nothing is known, and folds it", () => {
    expect(line({ call: { duration_seconds: 45 } as never })).toMatchObject({ title: "Spoke on the phone", meta: ["Call, 45 s", "Ravi Shah"], routine: true });
    expect(line({ direction: "inbound" }).title).toBe("They called");
    for (const outcome of ["Not contacted", "unanswered", "Not answered"]) expect(line({ outcome, result: "not_connected", successful: false })).toMatchObject({ title: "Did not answer", tone: "quiet", routine: true });
    expect(line({ result: "not_connected", successful: false, non_contact_reason: "SWITCHED OFF" }).title).toBe("Did not answer: switched off");
    expect(line({ result: "not_connected", successful: false, direction: "inbound" }).title).toBe("Missed their call");
  });
  it("never folds a call with an outcome, a remark, a product or something planned", () => {
    expect(line({ outcome: "Invited To Store", result: "positive" })).toMatchObject({ title: "Invited to store", tone: "good", routine: false });
    expect(line({ outcome: "Invited To Exhibhition" }).title).toBe("Invited to exhibition");
    expect(line({ outcome: "Not Interested", result: "negative" }).tone).toBe("bad");
    expect(line({ notes: "Call after Diwali" }).routine).toBe(false);
    expect(line({ products: [{ code: null, category: "RING", interest: "seen" }] }).routine).toBe(false);
    expect(line({ follow_ups: [{ status: "pending" }] }).routine).toBe(false);
  });
  it("leaves out a remark without news", () => {
    for (const notes of ["RNR", "not answering", "Busy", "- REMARK: NOT PICKING UP"]) expect(line({ notes, outcome: "Not contacted", result: "not_connected" })).toMatchObject({ said: null, routine: true });
    expect(line({ notes: "Busy with a wedding, call in January", result: "not_connected" }).said).toBe("Busy with a wedding, call in January");
  });
  it("takes the remark out of a form's questions, or its first answers", () => {
    expect(line({ notes: "- DID YOU SEND MESSAGE ON WHATSAPP? : YES\n- REMARK: WANTS TO SEE CZ SETS" }).said).toBe("Wants to see CZ sets");
    expect(line({ notes: "- DID YOU SEND MESSAGE ON WHATSAPP? : YES\n- WHICH METAL : ROSE GOLD" }).said).toBe("Which metal: Rose gold");
  });
  it("shows a visit with its result and products", () => {
    const visit = line({ kind: "visit", channel: "walk_in", purpose: "visit", outcome: "NO", branch: "Bandra", products: [{ code: "BLE1", category: "BANGLES", interest: "seen" }] });
    expect(visit).toMatchObject({ title: "Store visit", tone: "milestone", result: "Did not buy", products: [{ label: "Looked at", value: "Bangles BLE1" }], meta: ["Ravi Shah", "Bandra"] });
  });
  it("shows purchases, orders and repairs by what happened", () => {
    expect(line({ kind: "purchase", channel: "software", purpose: "purchase", outcome: "Bought", products: [{ code: "MS1", category: "Mangalsutra gold", interest: "purchase" }] })).toMatchObject({ title: "Purchase", products: [{ label: "Bought", value: "Mangalsutra gold MS1" }] });
    expect(line({ kind: "purchase", channel: "not_recorded", purpose: "purchase", outcome: "FIRST PURCHASE DATE" }).title).toBe("First purchase");
    expect(line({ kind: "other", channel: "not_recorded", purpose: "order", source: "order_fms", fms_stage: "10. UPDATE TO CLIENT (PRODUCT READY AT STORE)" })).toMatchObject({ title: "Order: update to client (product ready at store)", tone: "milestone" });
    expect(line({ kind: "other", channel: "not_recorded", purpose: "order", outcome: "Order placed" }).title).toBe("Order placed");
    expect(line({ kind: "other", channel: "not_recorded", purpose: "repair", outcome: "Repair handed in" }).title).toBe("Repair handed in");
  });
  it("names a form by its outcome, its step or itself", () => {
    const form = { kind: "other", channel: "not_recorded", source: "app_fms", process_name: "Demo form", fms: { name: "Demo FMS", reference: "D-1", stage: "2. SEND VIDEO" } } as const;
    expect(line(form).title).toBe("Send video"); expect(line({ ...form, outcome: "Video sent" }).title).toBe("Video sent");
    expect(line({ ...form, source: "app_form", fms: null }).title).toBe("Demo form");
  });
  it("counts folded calls honestly", () => {
    const no = { result: "not_connected", outcome: null }, yes = { result: "neutral", outcome: null };
    expect(routineLabel([no, no])).toBe("2 calls not answered"); expect(routineLabel([yes, yes])).toBe("2 calls, nothing written down");
    expect(routineLabel([yes, no, no])).toBe("3 calls, nothing written down: 1 answered, 2 not");
  });
});
