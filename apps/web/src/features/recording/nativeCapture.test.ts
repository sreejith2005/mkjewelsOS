// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { askNativeEvents, continueNativeRecorder, nativeRecorderAvailable, sendNativeRecorder, useNativeCapture } from "./nativeCapture";
afterEach(() => { cleanup(); vi.restoreAllMocks(); for (const key of ["ReactNativeWebView", "__jewelosRecorderBridgeNonce", "__jewelosRecorderVersion", "__jewelosRecorderContinue"]) Reflect.deleteProperty(window, key); });
function shell() {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("JewelOSApp/1");
  const postMessage = vi.fn(); Object.defineProperty(window, "ReactNativeWebView", { configurable: true, value: { postMessage } }); return postMessage;
}
it("does not assume an older WebView shell contains the native recorder", () => {
  const post = shell(); expect(nativeRecorderAvailable()).toBe(false);
  expect(() => sendNativeRecorder("recorder.status")).toThrow("native_recorder_unavailable"); expect(post).not.toHaveBeenCalled();
});
it("requires the main-frame capability and sends its nonce without browser JWT", () => {
  const post = shell(); const nonce = "a".repeat(64);
  Object.defineProperty(window, "__jewelosRecorderVersion", { configurable: true, value: 1 });
  Object.defineProperty(window, "__jewelosRecorderBridgeNonce", { configurable: true, value: nonce });
  expect(nativeRecorderAvailable()).toBe(true); sendNativeRecorder("recorder.status");
  const value = JSON.parse(post.mock.calls[0]![0]); expect(value).toMatchObject({ ns: "jewelos-shell/1", kind: "recorder.status", bridgeNonce: nonce });
  expect(value).not.toHaveProperty("access_token"); expect(value).not.toHaveProperty("authorization");
});
it("treats an empty native error as healthy and preserves truthful upload credential state", () => {
  const hook = renderHook(useNativeCapture);
  act(() => window.dispatchEvent(new CustomEvent("jewelos-recorder", { detail: { kind: "recorder.status", state: "paused", sessionId: null, network: "ticket_required", queuedBytes: 1024, error: "" } })));
  expect(hook.result.current.error).toBeNull(); expect(hook.result.current.network).toBe("ticket_required"); expect(hook.result.current.queuedBytes).toBe(1024);
});
// What RecorderService.kt emits. Its session is the one webShellBridge.ts let through: ids and the next number, nothing else.
const ids = { id: "07da35d8-42f2-4330-8395-3cde48910d01", tenant_id: "11111111-1111-4111-8111-111111111111", branch_id: "22222222-2222-4222-8222-222222222222", employee_id: "33333333-3333-4333-8333-333333333333", device_id: "f708d62d-9762-45e2-a54a-28d4de9ea3d0" };
const status = { kind: "recorder.status", requestId: "r", sessionId: ids.id, session: { next_sequence: 0, ...ids }, state: "recording", sequence: 2, queuedBytes: 128056, level: 0.2, elapsedMs: 4000, network: "connected", error: "" };
const emit = (detail: unknown) => act(() => { window.dispatchEvent(new CustomEvent("jewelos-recorder", { detail })); });
it("shows a recording that the app reports with the session's ids only", () => {
  const hook = renderHook(useNativeCapture);
  emit(status);
  expect(hook.result.current).toMatchObject({ state: "recording", sessionId: ids.id, session: ids, elapsedMs: 4000, queuedBytes: 128056, error: null });
  const first = hook.result.current.session;
  emit({ ...status, elapsedMs: 6000 });
  expect(hook.result.current.elapsedMs).toBe(6000); expect(hook.result.current.session).toBe(first);
});
it("still shows that the microphone is on when the session's ids cannot be read", () => {
  const hook = renderHook(useNativeCapture);
  emit({ ...status, sessionId: null, session: null, state: "idle" });
  emit({ ...status, session: { id: "unreadable" } });
  expect(hook.result.current).toMatchObject({ state: "recording", sessionId: ids.id, session: null });
});
it("keeps the reason for a refused start through the status that follows every second, until the next try", () => {
  const post = shell(); const hook = renderHook(useNativeCapture);
  Object.defineProperty(window, "__jewelosRecorderVersion", { configurable: true, value: 1 });
  Object.defineProperty(window, "__jewelosRecorderBridgeNonce", { configurable: true, value: "a".repeat(64) });
  const idle = { ...status, sessionId: null, session: null, state: "idle" };
  emit(idle); emit({ kind: "recorder.error", requestId: "r", state: "needs_attention", error: "permission_denied" }); emit(idle);
  expect(hook.result.current.state).toBe("idle"); expect(hook.result.current.error).toContain("Allow Microphone and Notifications");
  sendNativeRecorder("recorder.start"); expect(post).toHaveBeenCalled(); emit(idle);
  expect(hook.result.current.error).toBeNull();
});
it("says why the phone stopped, and only while it is stopped by it", () => {
  const hook = renderHook(useNativeCapture);
  emit({ ...status, state: "needs_attention", error: "interrupted" }); expect(hook.result.current.error).toContain("A call or another app took the microphone");
  emit({ ...status, state: "needs_attention", error: "something_new" }); expect(hook.result.current.error).toContain("That did not work");
  emit({ ...status, state: "saving", error: "interrupted" }); expect(hook.result.current.error).toBeNull();
});

// Continue. What an app up to 1.0.31 does when the ticket is still being used: it refuses, and a second later takes the same button.
const ticket = { session: { ...ids, status: "paused" as const, next_sequence: 3, created_at: "2027-01-02T06:30:00Z", error_reason: null }, ticket: "t".repeat(64), expires_at: "2099-01-01T00:00:00Z", upload_url: "https://rec.example", stream_url: "wss://rec.example" };
function app(one: boolean) {
  const post = shell();
  Object.defineProperty(window, "__jewelosRecorderVersion", { configurable: true, value: 1 });
  Object.defineProperty(window, "__jewelosRecorderBridgeNonce", { configurable: true, value: "a".repeat(64) });
  if (one) Object.defineProperty(window, "__jewelosRecorderContinue", { configurable: true, value: 1 });
  return () => post.mock.calls.map(([raw]) => JSON.parse(raw as string) as { kind: string; ticket?: string; sessionId?: string });
}
const refused = { ...status, state: "needs_attention", error: "command_rejected" };
it("sends Continue and its ticket as one command to the newer app, also without a ticket", () => {
  const sent = app(true); continueNativeRecorder(ids.id, ticket); continueNativeRecorder(ids.id, null);
  expect(sent().map(({ kind, sessionId, ticket: t }) => [kind, sessionId, Boolean(t)])).toEqual([["recorder.resume", ids.id, true], ["recorder.resume", ids.id, false]]);
});
it("tries Continue once more by itself on an older app, before it says anything", () => {
  vi.useFakeTimers(); const sent = app(false); const hook = renderHook(useNativeCapture);
  emit({ ...status, state: "paused" }); act(() => continueNativeRecorder(ids.id, ticket)); emit(refused);
  expect(hook.result.current).toMatchObject({ state: "paused", error: null });
  act(() => { vi.advanceTimersByTime(1500); }); expect(sent().map((m) => m.kind)).toEqual(["recorder.start", "recorder.resume", "recorder.resume"]);
  emit(status); expect(hook.result.current).toMatchObject({ state: "recording", error: null });
  act(() => continueNativeRecorder(ids.id, ticket)); emit(refused); act(() => { vi.advanceTimersByTime(1500); }); emit(refused);
  expect(hook.result.current).toMatchObject({ state: "needs_attention", error: "The phone did not take that. Press Continue again." }); expect(sent()).toHaveLength(6);
  vi.useRealTimers();
});
it("does not open the microphone by itself after Pause or Finish", () => {
  vi.useFakeTimers(); const sent = app(false); renderHook(useNativeCapture);
  emit({ ...status, state: "paused" }); act(() => continueNativeRecorder(ids.id, ticket)); emit(refused); act(() => sendNativeRecorder("recorder.stop", ids.id)); act(() => { vi.advanceTimersByTime(9000); });
  expect(sent().at(-1)?.kind).toBe("recorder.stop"); vi.useRealTimers();
});
it("has its own words for every reason, and speaks of the internet or the permission only when that is the cause", () => {
  const hook = renderHook(useNativeCapture); const said = new Set<string>();
  const codes = ["audio_busy", "microphone_unavailable", "command_rejected", "ticket_required", "capture_stopping", "foreground_timeout", "queue_unavailable", "device_busy", "interrupted", "queue_full", "session_limit", "storage_failed", "capture_failed", "ingestion_rejected"];
  for (const error of codes) {
    emit({ ...status, state: "needs_attention", error }); const words = hook.result.current.error!; said.add(words);
    expect(words, error).not.toContain("That did not work"); expect(/internet/i.test(words), error).toBe(["ticket_required", "queue_full"].includes(error)); expect(words, error).not.toMatch(/permission/i);
  }
  expect(said.size).toBe(codes.length);
});
it("hands on what the recorder did, codes and times only", () => {
  const sent = app(true); renderHook(useNativeCapture); const heard = vi.fn(); const stop = askNativeEvents(heard);
  expect(sent().at(-1)?.kind).toBe("recorder.events");
  emit({ kind: "recorder.events", events: [{ at: 1, code: "continue" }, { at: "x", code: "pause" }, { at: 2, code: "Ramesh Shah" }, 7] }); expect(heard).toHaveBeenCalledWith([{ at: 1, code: "continue" }]);
  stop(); emit({ kind: "recorder.events", events: [] }); expect(heard).toHaveBeenCalledTimes(1);
});
