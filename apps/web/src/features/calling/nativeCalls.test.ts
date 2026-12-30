// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeCallsError, nativeCallsHealth, onPhoneReturn, sendNativeCalls } from "./nativeCalls";

type Sent = Readonly<{ kind: string; requestId: string }>;
let sent: Sent[] = [], replies: (message: Sent) => unknown = () => undefined;
const kinds = () => sent.map((message) => message.kind);
const say = (message: Sent, data: unknown) => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: message.requestId, ok: true, data } }));
const refuse = (message: Sent, error: string) => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: message.requestId, ok: false, error } }));
/** What became of a request, without failing the test when it was refused. */
const outcome = (work: Promise<unknown>) => { const box: { value?: unknown; code?: string } = {}; work.then((value) => { box.value = value; }, (error: NativeCallsError) => { box.code = error.code; }); return box; };

beforeEach(() => {
  vi.useFakeTimers(); sent = []; replies = () => undefined;
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 JewelOSApp/1");
  Object.assign(window, { __jewelosCallsVersion: 8, __jewelosCallsBridgeNonce: "b".repeat(64), ReactNativeWebView: { postMessage: (raw: string) => {
    const message = JSON.parse(raw) as Sent; sent.push(message);
    const data = replies(message); if (data !== undefined) queueMicrotask(() => say(message, data));
  } } });
});
afterEach(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); vi.useRealTimers(); vi.restoreAllMocks(); for (const key of ["ReactNativeWebView", "__jewelosCallsBridgeNonce", "__jewelosCallsVersion"]) Reflect.deleteProperty(window, key); });

describe("waiting for the app", () => {
  it("waits for a person as long as the app itself is there", async () => {
    replies = (message) => message.kind === "calls.status" ? {} : undefined;
    const asked = outcome(sendNativeCalls("calls.settings", { incoming: true }));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(asked).toEqual({});
    // Asked once: the question is not put to Android again, only whether the app is there.
    expect(kinds().filter((kind) => kind === "calls.settings")).toHaveLength(1);
    expect(kinds().filter((kind) => kind === "calls.status").length).toBeGreaterThan(2);
    say(sent[0]!, { incoming: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.value).toEqual({ incoming: true });
  });

  it("says so when the app is silent, after one more try and in no more time than before", async () => {
    const read = outcome(sendNativeCalls("calls.status"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kinds()).toEqual(["calls.status", "calls.status"]);
    expect(new Set(sent.map((message) => message.requestId)).size).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read.code).toBe("no_answer");
    expect(nativeCallsHealth().problem).toMatchObject({ kind: "calls.status", code: "no_answer" });
    // A question for the person ends too when nobody is there.
    const asked = outcome(sendNativeCalls("calls.settings", { incoming: true }));
    await vi.advanceTimersByTimeAsync(41_000);
    expect(asked.code).toBe("no_answer");
  });

  it("never waits for ever, even when the app is there and Android's question is left open", async () => {
    replies = (message) => message.kind === "calls.status" ? {} : undefined;
    const asked = outcome(sendNativeCalls("calls.settings", { incoming: true }));
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(asked.code).toBe("not_answered");
  });

  it("is saved by the second try when the first message was lost", async () => {
    let first = true;
    replies = () => { if (first) { first = false; return undefined; } return { pending: 2 }; };
    const read = outcome(sendNativeCalls("calls.status"));
    await vi.advanceTimersByTimeAsync(10_001);
    expect(read.value).toEqual({ pending: 2 });
  });

  it("never sends twice what changes something", async () => {
    const ack = outcome(sendNativeCalls("calls.ack", { entryIds: ["l-1"] }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ack.code).toBe("no_answer");
    expect(kinds()).toEqual(["calls.ack"]);
  });
});

describe("one request at a time", () => {
  it("gives the same answer to everybody who asks the same", async () => {
    const [a, b] = [outcome(sendNativeCalls("calls.status")), outcome(sendNativeCalls("calls.status"))];
    expect(sent).toHaveLength(1);
    say(sent[0]!, { pending: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect([a.value, b.value]).toEqual([{ pending: 1 }, { pending: 1 }]);
    void outcome(sendNativeCalls("calls.status"));
    expect(sent).toHaveLength(2);
  });

  it("puts one question to Android at a time: a second one would be cancelled and look refused", async () => {
    const calls = outcome(sendNativeCalls("calls.settings", { incoming: true })), alerts = outcome(sendNativeCalls("alerts.register", { deviceId: "d" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(["calls.settings"]);
    refuse(sent[0]!, "permission_denied");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.code).toBe("permission_denied");
    // A refusal does not hold up the next question.
    expect(kinds()).toEqual(["calls.settings", "alerts.register"]);
    say(sent[1]!, { battery: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(alerts.value).toEqual({ battery: true });
  });

  it("reads an error only as a short code of the app", async () => {
    const dial = outcome(sendNativeCalls("calls.dial", { number: "+910000000000" }));
    refuse(sent[0]!, "java.lang.Exception: +91 98200 66501");
    await vi.advanceTimersByTimeAsync(0);
    expect(dial.code).toBe("command_rejected");
    expect(JSON.stringify(nativeCallsHealth())).not.toContain("66501");
  });
});

it("looks again when the person is back: the page shown again, the window in focus again, or the app saying so", async () => {
  const look = vi.fn(); const stop = onPhoneReturn(look);
  document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(1);
  window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(1);
  window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.active" } })); await vi.advanceTimersByTimeAsync(1);
  expect(look).toHaveBeenCalledTimes(3);
  stop(); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(1);
  expect(look).toHaveBeenCalledTimes(3);
});
