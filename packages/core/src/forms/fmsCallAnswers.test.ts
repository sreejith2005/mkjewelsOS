import { describe, expect, it } from "vitest";
import { fmsCallAnswers, type FmsStepCall } from "./fmsCallAnswers";
import type { FormFieldDefinition } from "./types";

const now = new Date("2026-12-28T09:00:00Z");
const field = (key: string, label: string, type: FormFieldDefinition["type"], options?: string[]): FormFieldDefinition => ({
  key, label, type, sortOrder: 1, ...(options ? { options: options.map((text) => ({ value: text.toLowerCase().replace(/\W+/g, "_"), label: text })) } : {}),
});
// The wording of the workflow forms in use.
const STATUS = field("status", "STATUS", "select", ["INTERESTED PROCEED TO NEXT STEP", "INTERESTED FOLLOW-UP REQUIRED", "NOT INTERESTED CLOSE THIS LEAD", "CALL NOT CONNECTED", "PRICE INQUIRY – CLIENT WILL GET BACK"]);
const REMARK = field("remark", "REMARK", "text");
const NEXT = field("next", "NEXT FOLLOW UP DATE", "datetime");
const FORM = [STATUS, NEXT, REMARK];
const call = (over: Partial<FmsStepCall> = {}): FmsStepCall => ({
  id: "c1", at: "2026-12-28T08:45:00Z", direction: "outbound", channel: "phone", answered: false, durationSeconds: 0, outcome: null, interest: null, notes: null, followUpAt: null, staff: null, answers: [], ...over,
});
const fill = (over: Partial<FmsStepCall>, fields = FORM, taken = {}) => fmsCallAnswers(fields, [], call(over), now, taken);

describe("an FMS step's form opens with its call", () => {
  it("a call that was not answered, straight from the phone", () => {
    expect(fill({})).toEqual({ status: "call_not_connected", remark: "Called 28 Dec, 2:15 pm: not answered" });
  });
  it.each([["busy", "busy"], ["switched_off", "switched off"], ["not_reachable", "not reachable"], ["no_answer", "not answered"]] as const)("the caller's own result: %s", (outcome, text) => {
    expect(fill({ outcome })).toEqual({ status: "call_not_connected", remark: `Called 28 Dec, 2:15 pm: ${text}` });
  });
  it("prefers the exact option to the general one", () => {
    const status = field("s", "Call status", "radio", ["Connected", "Busy", "Not connected"]);
    expect(fill({ outcome: "busy" }, [status])).toEqual({ s: "busy" });
    expect(fill({ outcome: "switched_off" }, [status])).toEqual({ s: "not_connected" });
    expect(fill({ answered: true, durationSeconds: 60 }, [status])).toEqual({ s: "connected" });
  });
  it("never guesses whether the client is interested", () => {
    expect(fill({ answered: true, durationSeconds: 95 })).toEqual({});
    expect(fill({ answered: true, outcome: "connected", interest: "hot" })).toEqual({});
  });
  it("takes the note, the interest and the follow-up the caller saved", () => {
    expect(fill({ answered: true, outcome: "connected", interest: "warm", notes: " Wants bangles in January ", followUpAt: "2027-01-04T05:30:00Z" }))
      .toEqual({ status: "interested_follow_up_required", next: "2027-01-04T11:00", remark: "Wants bangles in January" });
    expect(fill({ answered: true, outcome: "connected", interest: "not_interested" })).toEqual({ status: "not_interested_close_this_lead" });
  });
  it("leaves out a follow-up that has passed, and uses the form's own kind of date", () => {
    expect(fill({ outcome: "busy", followUpAt: "2026-12-27T05:30:00Z" })).not.toHaveProperty("next");
    expect(fill({ followUpAt: "2027-01-03T20:00:00Z" }, [field("d", "Follow up date", "date")])).toEqual({ d: "2027-01-04" });
    expect(fill({}, [field("d", "Date of call", "date"), field("t", "Call date and time", "datetime"), field("x", "Delivery date", "date")])).toEqual({ d: "2026-12-28", t: "2026-12-28T14:15" });
  });
  it("fills a yes or no question about the call", () => {
    const asked = field("yn", "Call connected?", "select", ["Yes", "No"]);
    expect(fill({}, [asked])).toEqual({ yn: "no" });
    expect(fill({ answered: true }, [asked])).toEqual({ yn: "yes" });
    expect(fill({}, [field("yn", "Is the deposit received?", "select", ["Yes", "No"])])).toEqual({});
  });
  it("proves nothing from a missed call or from WhatsApp, which does not say if it was answered", () => {
    expect(fill({ direction: "inbound" })).toEqual({});
    expect(fill({ channel: "whatsapp" })).toEqual({});
    expect(fill({ channel: "whatsapp", outcome: "no_answer" })).toMatchObject({ status: "call_not_connected" });
  });
  it("does not choose between two options that say the same", () => {
    expect(fill({}, [field("s", "Status", "select", ["Not connected", "Call not connected", "Done"])])).toEqual({});
  });
  it("a question the call's own form also asked takes that answer first", () => {
    const answers = [{ label: "Type of appointment", type: "select", value: "video_call", text: "Video Call" }, { label: "Remark", type: "textarea", value: "From the call form", text: "From the call form" },
      { label: "Budget", type: "number", value: 50000, text: "50000" }, { label: "Store", type: "select", value: "bandra", text: "Bandra" }];
    expect(fill({ notes: "From the sheet", answers }, [field("a", "TYPE OF APPOINTMENT", "select", ["STORE VISIT", "VIDEO CALL"]), REMARK, field("b", "BUDGET", "number"), field("c", "BUDGET", "text"), field("s", "Store", "select", ["Borivali"])]))
      .toEqual({ a: "video_call", remark: "From the call form", b: 50000 });
  });
  it("does not touch answers already there, hidden or locked questions, or other wordings", () => {
    expect(fill({}, FORM, { status: "x", remark: "Imported" })).toEqual({});
    expect(fill({}, [{ ...REMARK, editable: false }, { ...STATUS, shown: false }, field("o", "Order remark for karigar", "text")])).toEqual({});
    expect(fmsCallAnswers(FORM, [], null, now)).toEqual({});
  });
  it("keeps to the question's length", () => {
    expect(fill({ notes: "abcdefghij" }, [{ ...REMARK, validation: { maxLength: 4 } }])).toEqual({ remark: "abcd" });
  });
});
