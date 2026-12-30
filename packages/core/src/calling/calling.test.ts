import { describe, expect, it } from "vitest";
import {
  callFilterPayload, callOutcomeLabel, officeSimOf, parseCallLogRule, parseOfficePhoneMissing, parseOfficeSims, parsePhoneHistoryStatus, parsePhoneSims, callSheetPayload, connectRate, isConnectedOutcome, parseCallListEntries,
  suggestedFollowUp, suggestedOutcome, talkTimeLabel,
} from "./calling";
import { CRM_MENU_PAGES, CRM_STORE_PATHS, crmMenuPageOfPath, parseCrmWorkspacePath } from "../customerMaster";

describe("calling outcomes", () => {
  it("counts only connected and call back as reached", () => {
    expect(isConnectedOutcome("connected")).toBe(true);
    expect(isConnectedOutcome("call_back")).toBe(true);
    for (const outcome of ["no_answer", "busy", "switched_off", "not_reachable", "wrong_number"] as const) expect(isConnectedOutcome(outcome)).toBe(false);
    expect(callOutcomeLabel(null)).toBe("Not saved");
  });

  it("opens the sheet on what the phone saw", () => {
    expect(suggestedOutcome({ answered: true, duration_seconds: 40 })).toBe("connected");
    expect(suggestedOutcome({ answered: false, duration_seconds: 0 })).toBe("no_answer");
    expect(suggestedOutcome({ answered: null, duration_seconds: null })).toBeNull();
  });
});

describe("suggested follow-up", () => {
  const now = new Date("2026-12-19T06:00:00Z"); // 11:30 in India
  it("is two days for a hot client, at 11:00 in India", () => {
    expect(suggestedFollowUp("connected", "hot", now)).toEqual({ kind: "hot", dueAt: new Date("2026-12-21T05:30:00Z") });
  });
  it("is later today for call back and for not reached", () => {
    expect(suggestedFollowUp("call_back", null, now)).toEqual({ kind: "call_later", dueAt: new Date("2026-12-19T08:00:00Z") });
    expect(suggestedFollowUp("busy", null, now)?.kind).toBe("retry");
  });
  it("is three months for a cold client and none for not interested or a wrong number", () => {
    expect(suggestedFollowUp("connected", "cold", now)?.kind).toBe("three_month");
    expect(suggestedFollowUp("connected", "not_interested", now)).toBeNull();
    expect(suggestedFollowUp("wrong_number", null, now)).toBeNull();
  });
});

describe("sheet and filters", () => {
  it("sends interest only for a call that connected, and trims notes", () => {
    expect(callSheetPayload({ outcome: "busy", interest: "hot", notes: "  " })).toEqual({ outcome: "busy" });
    expect(callSheetPayload({ outcome: "connected", interest: "warm", notes: " Likes rings ", follow_up: { kind: "call_later", due_at: "2026-12-26T05:30:00.000Z", reason: "" } }))
      .toEqual({ outcome: "connected", interest: "warm", notes: "Likes rings", follow_up: { kind: "call_later", due_at: "2026-12-26T05:30:00.000Z" } });
  });
  it("sends only the filters that are set", () => {
    expect(callFilterPayload({ from: "2026-12-01", staff: "", q: " Ravi " })).toEqual({ from: "2026-12-01", q: "Ravi" });
  });
});

describe("numbers", () => {
  it("rates connected out of outgoing calls", () => {
    expect(connectRate(0, 0)).toBeNull();
    expect(connectRate(8, 3)).toBe(38);
  });
  it("labels talk time", () => {
    expect(talkTimeLabel(0)).toBe("0 min");
    expect(talkTimeLabel(125)).toBe("2 min 5 s");
    expect(talkTimeLabel(3725)).toBe("1 h 2 min");
  });
  it("reads pasted Client IDs and numbers once each", () => {
    expect(parseCallListEntries("mkc-101\n98200 58701, MKC-101;+91 9820058701\n\nMKV-7")).toEqual(["MKC-101", "98200 58701", "+91 9820058701", "MKV-7"]);
  });
});

describe("the Calls page", () => {
  it("is a section of its own since 0591; the old CRM addresses still parse and open it", () => {
    expect(CRM_STORE_PATHS.v1.calls).toBe("/crm/calls");
    expect(parseCrmWorkspacePath("/crm/calls")).toEqual({ section: "v1", view: "calls" });
    expect(parseCrmWorkspacePath("/crm/v2/calls")).toEqual({ section: "v2", view: "calls" });
    expect(crmMenuPageOfPath("/crm/v2/calls")).toBe("dashboard");
    expect(CRM_MENU_PAGES.map((page) => page.id)).not.toContain("calls");
  });
});

describe("calling list files (migration 0590)", () => {
  it("reads the usual column names in any order, quoted cells and a BOM", async () => {
    const { parseCallUploadCsv } = await import("./calling");
    const file = parseCallUploadCsv("\uFEFFAssigned To,Mobile Number,Offer,Client Name\r\nAsha,98200 58901,Diwali offer,\"Kadam, Sanket\"\nBina,9820058902,,Ravi\n,,,\n");
    expect(file.problem).toBeNull();
    expect(file.columns).toEqual({ name: "Client Name", phone: "Mobile Number", offer: "Offer", user: "Assigned To" });
    expect(file.rows).toEqual([
      { name: "Kadam, Sanket", phone: "98200 58901", offer: "Diwali offer", user: "Asha" },
      { name: "Ravi", phone: "9820058902", offer: "", user: "Bina" },
    ]);
  });
  it("reads semicolons and tabs, and needs a number column", async () => {
    const { parseCallUploadCsv } = await import("./calling");
    expect(parseCallUploadCsv("name;phone\nRavi;9820058901").rows[0]).toEqual({ name: "Ravi", phone: "9820058901", offer: "", user: "" });
    expect(parseCallUploadCsv("name\tnumber\tcaller\nRavi\t9820058901\tAsha").rows[0]?.user).toBe("Asha");
    expect(parseCallUploadCsv("name,offer\nRavi,Diwali").problem).toMatch(/mobile number/);
    expect(parseCallUploadCsv("phone").problem).toMatch(/heading line/);
  });
  it("continues the turns across parts, and writes a WhatsApp address and a thank-you", async () => {
    const { rotateSpread, whatsAppLink, thankYouMessage } = await import("./calling");
    expect(rotateSpread(["a", "b", "c"], 4)).toEqual(["b", "c", "a"]);
    expect(whatsAppLink("+91 98200 58901", "Thank you")).toBe("https://wa.me/919820058901?text=Thank%20you");
    expect(thankYouMessage("Sanket Kadam", "Diwali offer")).toBe("Thank you for your time, Sanket. As we discussed, the Diwali offer is on now. We look forward to welcoming you at MK Jewels.");
  });
  it("writes the calling report without customer details", async () => {
    const { callPerformanceCsv } = await import("./calling");
    expect(callPerformanceCsv({ can_review: true, people: [], offers: [], rows: [{ staff_id: "1", name: "Asha", offer: "Diwali, 2026", given: 10, pending: 4, calls: 8, list_calls: 6, connected: 5, positive: 2, visited: 1, bought: 0 }] }).split("\n")[1])
      .toBe("Asha,\"Diwali, 2026\",10,4,8,6,5,2,1,0");
  });
});

describe("the Calls section (migration 0591)", () => {
  it("opens each tab at its own address", async () => {
    const { callsTabOf, callsTabPath } = await import("./calling");
    expect(callsTabPath("home")).toBe("/calls");
    expect(callsTabPath("allocations")).toBe("/calls?tab=allocations");
    expect(callsTabOf("?tab=follow_ups")).toBe("follow_ups");
    expect(callsTabOf("?tab=nothing")).toBe("home");
  });
  it("reads a dialled number as a mobile to look up", async () => {
    const { dialableNumber } = await import("./calling");
    expect(dialableNumber("98200 59101")).toBe("+919820059101");
    expect(dialableNumber("09820059101")).toBe("+919820059101");
    expect(dialableNumber("919820059101")).toBe("+919820059101");
    expect(dialableNumber("+44 20 7946 0958")).toBe("+442079460958");
    expect(dialableNumber("98200")).toBeNull();
    expect(dialableNumber("1234567890")).toBeNull();
  });
});

describe("calls with numbers that are not clients (migration 0592)", () => {
  it("names the client, a colleague, or the number", async () => {
    const { callPartyName } = await import("./calling");
    expect(callPartyName({ client: { code: "MKC-1", name: "Zzq Ravi", do_not_call: false }, contact: null, phone: "919820058701" })).toBe("Zzq Ravi");
    expect(callPartyName({ client: null, contact: { staff: "Zzq Sanket" }, phone: "919820058799" })).toBe("JewelOS: Zzq Sanket");
    expect(callPartyName({ client: null, contact: { staff: null }, phone: "919820058799" })).toBe("+919820058799");
    expect(callPartyName({ client: null, contact: null, phone: "••••••8799" })).toBe("••••••8799");
  });
});

describe("the phone's history only from an office phone (0616)", () => {
  it("reads the person's state and treats anything else as off", () => {
    expect(parsePhoneHistoryStatus({ status: "on", office_number: "••••••1690" })).toEqual({ status: "on", officeNumber: "••••••1690" });
    expect(parsePhoneHistoryStatus({ status: "no_office_number", office_number: "x" })).toEqual({ status: "no_office_number", officeNumber: null });
    expect(parsePhoneHistoryStatus({ status: "surprise" })).toEqual({ status: "off", officeNumber: null });
    expect(parsePhoneHistoryStatus(null)).toEqual({ status: "off", officeNumber: null });
  });
  it("reads calls by official number (0665); anything unexpected takes nothing", () => {
    expect(parsePhoneHistoryStatus({ status: "on", rule: "official_number", office_number: "••••••1690" })).toEqual({ status: "on", officeNumber: "••••••1690", byNumber: true });
    const key = "a".repeat(24);
    expect(parsePhoneSims({ sims: [{ key, label: "SIM 1", number: "+919720066501" }, { key: "x" }, null] })).toEqual([{ key, label: "SIM 1", number: "+919720066501" }]);
    expect(parseOfficeSims({ sims: { [key]: true, b: "yes" }, numbers: [{ id: "n", number: "••••••6501" }, {}] })).toEqual({ sims: { [key]: true, b: null }, numbers: [{ id: "n", number: "••••••6501" }] });
    expect(officeSimOf({ sim: "s" }, { s: true })).toEqual({ act: "take", sim: "s" });
    expect(officeSimOf({ sim: "s" }, { s: false })).toEqual({ act: "drop" });
    for (const [call, sims] of [[{ sim: "s" }, {}], [{ sim: "s" }, { s: null }], [{}, {}], [{}, { s: true, t: false }], [{ channel: "whatsapp" }, { s: true, t: null }]] as const) expect(officeSimOf(call, sims)).toEqual({ act: "wait" });
    expect(officeSimOf({ channel: "whatsapp" }, { s: true, t: false })).toEqual({ act: "drop" });
    expect(officeSimOf({}, { s: true })).toEqual({ act: "take", sim: "s" });
    expect(parseCallLogRule({ rule: "else", numbers: [{ phone: "91", users: [{ name: "Zzq", state: "odd" }] }] })).toEqual({ rule: "designation", oldApps: 0, unmatched: 0, numbers: [{ phone: "91", owner: "", on: false, users: [{ name: "Zzq", state: "waiting" }] }] });
  });
  it("names a person once whose number is on the profile and in the official list", () => {
    expect(parseCallLogRule({ numbers: [{ phone: "91", users: [{ name: "Zzq", state: "sim" }, { name: "Zzq", state: "sim" }, { name: "Yyq", state: "sim" }] }] }).numbers[0]?.users.map((user) => user.name)).toEqual(["Zzq", "Yyq"]);
  });
  it("lists who has no office phone", () => {
    const missing = parseOfficePhoneMissing([{ id: "a", status: "none" }, { id: "b", status: "same_as_personal" }, { id: "c", status: "shared" }, { status: "none" }]);
    expect([...missing]).toEqual([["a", "none"], ["b", "same_as_personal"], ["c", "shared"]]);
  });
});
