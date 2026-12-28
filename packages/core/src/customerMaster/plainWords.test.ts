import { expect, it } from "vitest";
import { calmName, calmText, nearDay, plainNote, wantedThings } from "./plainWords";

const TODAY = "2026-12-28";
it("reads a form remark as question and answer, answered questions only", () => {
  const note = "- IF THE CLIENT REQUESTS A CALL AT A LATER TIME, PLEASE NOTE THE SCHEDULED DATE AND TIME: 26-12-2026 14:02\n- DID YOU SEND MESSAGE ON WHATSAPP? : NO, DOES NOT USE WHATSAPP\n- DOES THE CUSTOMER WANT A BOX?: \n- REMARK: WANTS CZ SETS FROM MEERA\nAND A CHAIN";
  expect(plainNote(note, TODAY, ["MEERA Shah"])).toEqual({ changed: true, text: null, answers: [
    { question: "Call again", answer: "26 Dec, 2:02 pm" }, { question: "WhatsApp message sent", answer: "No, does not use WhatsApp" }, { question: "Remark", answer: "Wants CZ sets from Meera\nAnd a chain" },
  ] });
  expect(plainNote("- DID YOU SEND MESSAGE ON WHATSAPP? : YES - REMARK: CALL ON 03/01/2027", TODAY).answers).toEqual([{ question: "WhatsApp message sent", answer: "Yes" }, { question: "Remark", answer: "Call on 3 Jan 2027" }]);
  expect(plainNote("- SOMETHING NEW ASKED?: Blue", TODAY).answers).toEqual([{ question: "Something new asked?", answer: "Blue" }]);
});
it("leaves a normal remark as it is, and says when the original reads differently", () => {
  expect(plainNote("Prefers evening visits; likes VVS. Ref: 12:30", TODAY)).toEqual({ answers: [], text: "Prefers evening visits; likes VVS. Ref: 12:30", changed: false });
  expect(plainNote("LIKED THE NEW COLLECTION. WILL COME WITH HUSBAND", TODAY)).toMatchObject({ text: "Liked the new collection. Will come with husband", changed: true });
  expect(plainNote("- not a question, just a dash", TODAY).text).toBe("- not a question, just a dash");
});
it("keeps codes and short trade words, and people's own spelling", () => {
  expect(calmText("OLD CHAIN BLE184676 WITH CZ AND VVS STONES FOR CA")).toBe("Old chain BLE184676 with CZ and VVS stones for CA");
  expect(calmText("CZ")).toBe("CZ"); expect(calmText("iPhone case")).toBe("iPhone case"); expect(calmText("पुराना हार")).toBe("पुराना हार");
  expect(["ASHA MEHTA", "asha d'souza", "McDonald", "KD"].map(calmName)).toEqual(["Asha Mehta", "Asha D'Souza", "McDonald", "KD"]);
});
it("puts the words first and the codes beside them", () => {
  expect(wantedThings("BLE184676 ORD186411 OLD CHAIN")).toEqual([{ words: "Old chain", codes: ["BLE184676", "ORD186411"] }]);
  expect(wantedThings("Wedding set, OLD CHAIN (tag BLE184676), Tag GB-1, Old chain")).toEqual([{ words: "Wedding set", codes: [] }, { words: "Old chain", codes: ["BLE184676"] }, { words: "", codes: ["GB-1"] }]);
  expect(wantedThings("22kt gold chain")).toEqual([{ words: "22kt gold chain", codes: [] }]);
});
it("says near days in words", () => {
  expect(["2026-12-28T20:00:00Z", "2026-12-29", "2027-01-14", "2027-02-20", "2026-12-27", "2026-11-04"].map((day) => nearDay(day, TODAY))).toEqual(["Tomorrow", "Tomorrow", "in 17 days", "20 Feb 2027", "Yesterday", "4 Nov 2026"]);
});
