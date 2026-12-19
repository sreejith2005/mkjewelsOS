import { describe, expect, it } from "vitest";
import {
  callFilterPayload, callOutcomeLabel, callSheetPayload, connectRate, isConnectedOutcome, parseCallListEntries,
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
  it("has its own address in each CRM and sits after the Dashboard", () => {
    expect(CRM_STORE_PATHS.v1.calls).toBe("/crm/calls");
    expect(CRM_STORE_PATHS.v2.calls).toBe("/crm/v2/calls");
    expect(parseCrmWorkspacePath("/crm/calls")).toEqual({ section: "v1", view: "calls" });
    expect(parseCrmWorkspacePath("/crm/v2/calls")).toEqual({ section: "v2", view: "calls" });
    expect(crmMenuPageOfPath("/crm/v2/calls")).toBe("calls");
    expect(CRM_MENU_PAGES.map((page) => page.id).slice(0, 3)).toEqual(["walkin", "dashboard", "calls"]);
    expect(CRM_MENU_PAGES.find((page) => page.id === "calls")?.permission).toBe("crm.make_calls");
  });
});
