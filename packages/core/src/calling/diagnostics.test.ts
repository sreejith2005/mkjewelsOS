import { describe, expect, it } from "vitest";
import { callErrorText, callPhoneChecks, callPhoneVerdicts, diagnosedFromHere, type CallPhoneFacts, type DiagnosedPhone, type MyCallPhone } from "./diagnostics";

const NOW = Date.parse("2026-12-30T10:00:00Z");
const report = { android: "15", sdk: 35, maker: "samsung", model: "SM-A356E", app: "1.0.31", bridge: 8, answered_ms: 42,
  permissions: { call: "granted", phone_state: "granted", phone_numbers: "granted", call_log: "granted", recordings: "granted", contacts: "granted", notifications: "granted" }, access: { notifications: true, overlay: true },
  sim: "ready", sims: 2, dialer: "samsung", logging: true, service: { registered: true, running: true }, background: { unrestricted: true, power_save: false, restricted: false, bucket: "active" },
  sync: { on: true, ok_at: NOW - 60_000, error: null, error_at: null, waiting: 0 }, recorder: { state: "ok", found_at: NOW - 3_600_000 } };
const row = { id: "d1", person_id: "p1", name: "ZZQ RIYA", department: "Sales", registered: true, can_open: true, can_call: true, history: "ok", problem: null, app_version: 8, facts: report, facts_at: "2026-12-30T09:59:00Z", seen_at: "2026-12-30T09:59:00Z",
  recording_at: null, sync: { at: "2026-12-30T09:58:00Z", last_call_at: "2026-12-30T09:40:00Z", waiting: 0, on_phone: 12, missing: 0, refused: 0, call_log: true, logging: true, battery: true } };
const phone = (change: Record<string, unknown> = {}, facts: Record<string, unknown> | null = {}): DiagnosedPhone => ({ ...row, ...change, facts: facts && { ...report, ...facts } }) as unknown as DiagnosedPhone;
const verdicts = (value: DiagnosedPhone) => Object.fromEntries(callPhoneVerdicts(value, NOW).map((check) => [check.key, check.state]));
const check = (value: DiagnosedPhone, key: string) => callPhoneChecks(value, NOW).find((item) => item.key === key)!;

describe("Call Diagnostics (migration 0668)", () => {
  it("finds nothing wrong with a phone that works", () => {
    expect(verdicts(phone())).toEqual({ logging: "ok", calling: "ok", recording: "ok" });
    expect(callPhoneChecks(phone(), NOW).filter((item) => item.state !== "ok")).toEqual([]);
    expect(check(phone(), "phone").says).toBe("Samsung SM-A356E, Android 15");
  });

  it("judges logging, calling and recording apart", () => {
    // A salesperson whose office phone is logged but who does not call from JewelOS.
    expect(verdicts(phone({ can_call: false }))).toEqual({ logging: "ok", calling: "unknown", recording: "ok" });
    // No recording never stops logging or calling.
    expect(verdicts(phone({}, { recorder: { state: "missing", found_at: null } }))).toEqual({ logging: "ok", calling: "ok", recording: "warn" });
    expect(callPhoneVerdicts(phone({}, { dialer: "google", recorder: { state: "unknown" } }), NOW)[2]!.says).toMatch(/Not available/);
    // Never claims a recording that was not seen.
    expect(callPhoneVerdicts(phone({}, { recorder: { state: "unknown" } }), NOW)[2]).toMatchObject({ state: "unknown", says: "No recording seen yet" });
    // Without a SIM there is no calling; the calls it had are here all the same.
    expect(verdicts(phone({}, { sim: "none" }))).toMatchObject({ logging: "ok", calling: "bad" });
  });

  it("does not take everything being allowed for proof: what has arrived decides", () => {
    expect(callPhoneVerdicts(phone({ sync: null }), NOW)[0]).toMatchObject({ state: "bad", says: "Nothing has arrived from this phone yet" });
    expect(callPhoneVerdicts(phone({ sync: { ...row.sync, at: "2026-12-30T07:00:00Z" } }), NOW)[0]).toMatchObject({ state: "bad", says: "The phone stopped sending calls" });
    expect(callPhoneVerdicts(phone({ problem: "old_app" }), NOW)[0]).toMatchObject({ state: "bad", says: "Old app" });
    expect(callPhoneVerdicts(phone({ registered: false }), NOW)[0]!.says).toBe("The phone is signed out");
  });

  it("tells refused from refused for good, and not asked from not needed", () => {
    const value = phone({}, { permissions: { ...report.permissions, call_log: "blocked", contacts: "denied", notifications: "not_needed" } });
    expect(check(value, "may_call_log")).toMatchObject({ state: "bad", says: expect.stringMatching(/only Android settings/) });
    expect(check(value, "may_contacts")).toMatchObject({ state: "warn" });
    expect(check(value, "may_notifications")).toMatchObject({ state: "ok" });
  });

  it("names a sleeping Samsung and says where to wake it; an app free of battery limits is not asleep", () => {
    expect(check(phone({}, { background: { unrestricted: false, restricted: false, bucket: "rare" } }), "battery")).toMatchObject({ state: "bad", fix: expect.stringMatching(/sleeping apps/) });
    expect(check(phone({}, { background: { unrestricted: true, restricted: false, bucket: "rare" } }), "battery").state).toBe("ok");
    expect(check(phone({}, { background: { unrestricted: false, restricted: false, bucket: "active" } }), "battery")).toMatchObject({ state: "warn", says: expect.stringMatching(/late/) });
  });

  it("an app that cannot report about itself is old, not broken", () => {
    const old = phone({ app_version: 6 }, null);
    expect(check(old, "app")).toMatchObject({ state: "warn", fix: "Install the newest JewelOS app." });
    expect(check(old, "sim")).toMatchObject({ state: "unknown", says: "This app is too old to say" });
    expect(check(old, "battery").state).toBe("ok");
    expect(verdicts(old).logging).toBe("ok");
  });

  it("shows the last error as its code and in words", () => {
    expect(check(phone({}, { error: { code: "no_answer", kind: "calls.status", at: NOW } }), "error")).toMatchObject({ says: "no_answer: The app did not answer", at: NOW });
    expect(check(phone({}, { sync: { ...report.sync, error: "no_network", error_at: NOW } }), "error").says).toBe("no_network: No internet");
    expect(callErrorText("server_503")).toBe("The server refused it");
    expect(callErrorText("something_new")).toBe("Something failed");
  });

  it("the phone in hand: its own report, and the server's word about the person", () => {
    const mine: MyCallPhone = { problem: null, synced_at: "2026-12-30T09:59:00Z", last_call_at: null, waiting: 1, missing: 0, refused: 0, registered: true, history: "ok", can_call: true };
    const here = diagnosedFromHere(report as unknown as CallPhoneFacts, mine, 8, new Date(NOW).toISOString());
    expect(verdicts(here)).toEqual({ logging: "ok", calling: "ok", recording: "ok" });
    expect(check(here, "sync").says).toBe("1 waiting");
    // The app is silent and the server not reached: nothing is made up.
    const nothing = diagnosedFromHere(null, null, 6);
    expect(check(nothing, "bridge").state).toBe("unknown");
    expect(callPhoneChecks(nothing, NOW).some((item) => item.state === "ok")).toBe(false);
  });

  it("does not break on a word it does not know yet", () => {
    const value = phone({ problem: "something_new", history: "ok" }, { sim: "esim_only", permissions: { call_log: "granted", phone_state: "granted", call: "later" } });
    expect(callPhoneVerdicts(value, NOW)[0]).toMatchObject({ state: "bad", says: "something_new" });
    expect(check(value, "may_call").says).toBe("later");
    expect(check(value, "sim").state).toBe("unknown");
    expect(callPhoneChecks(phone({}, { permissions: undefined, background: undefined, access: undefined, service: undefined, sync: undefined }), NOW)).toHaveLength(19);
  });
});
