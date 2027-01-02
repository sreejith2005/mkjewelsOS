// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";

const data = vi.hoisted(() => ({ renewRecordingTicket: vi.fn(), listRecordingSessions: vi.fn(), startRecordingSession: vi.fn(), controlRecordingSession: vi.fn() }));
const reportRecorderEvents = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@jewelos/data/recordingLive", () => ({ reportRecorderEvents }));
vi.mock("@jewelos/data", () => ({ ...data, recordingSnapshot: vi.fn(), reportDeviceBattery: vi.fn(), RecordingStartError: class extends Error {} }));
const { RecordingBanner } = await import("./RecordingBanner");
const { useRecorder } = await import("./useRecorder");

const ids = { id: "07da35d8-42f2-4330-8395-3cde48910d01", tenant_id: "11111111-1111-4111-8111-111111111111", branch_id: "22222222-2222-4222-8222-222222222222", employee_id: "33333333-3333-4333-8333-333333333333", device_id: "f708d62d-9762-45e2-a54a-28d4de9ea3d0" };
const ticket = { session: { ...ids, status: "recording", next_sequence: 0, created_at: "2027-01-01T08:34:02Z", error_reason: null }, ticket: "t".repeat(64), expires_at: "2099-01-01T00:00:00Z", upload_url: "https://rec.example", stream_url: "wss://rec.example" };
const idle = { kind: "recorder.status", sessionId: null, session: null, state: "idle", error: "" };
const status = { kind: "recorder.status", sessionId: ids.id, session: { next_sequence: 0, ...ids }, state: "recording", sequence: 1, queuedBytes: 0, level: 0, elapsedMs: 2000, network: "connected", error: "" };
let sent: { kind: string; ticket?: string }[] = [];
const starts = () => sent.filter((message) => message.kind === "recorder.start");
const emit = async (detail: unknown) => { await act(async () => { window.dispatchEvent(new CustomEvent("jewelos-recorder", { detail })); await Promise.resolve(); }); };

beforeEach(() => {
  vi.useFakeTimers(); sent = []; localStorage.clear();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("JewelOSApp/1");
  Object.assign(window, { ReactNativeWebView: { postMessage: (raw: string) => { sent.push(JSON.parse(raw)); } }, __jewelosRecorderVersion: 1, __jewelosRecorderBridgeNonce: "a".repeat(64) });
  data.renewRecordingTicket.mockReset().mockResolvedValue(ticket); data.listRecordingSessions.mockReset().mockResolvedValue([]); data.startRecordingSession.mockReset().mockResolvedValue(ticket);
});
afterEach(async () => { await emit(idle); cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); for (const key of ["ReactNativeWebView", "__jewelosRecorderBridgeNonce", "__jewelosRecorderVersion", "__jewelosRecorderContinue"]) Reflect.deleteProperty(window, key); });

it("in the app, Start turns into a running recording that its owner controls", async () => {
  const hook = renderHook(() => useRecorder(ids.employee_id));
  await act(async () => { await hook.result.current.start(); });
  expect(starts()).toHaveLength(1);
  await emit(status);
  expect(hook.result.current).toMatchObject({ state: "recording", activeId: ids.id, canControl: true, error: null, captureError: null });
});
it("tells nobody that it records before the phone says so, and says when it never did", async () => {
  const hook = renderHook(() => useRecorder(ids.employee_id));
  await emit({ ...idle, kind: "recorder.error", state: "needs_attention", sessionId: undefined, error: "permission_denied" });
  await act(async () => { await hook.result.current.start(); });
  expect(hook.result.current).toMatchObject({ starting: true, state: "needs_attention", captureError: null });
  await emit(idle); await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
  expect(hook.result.current.starting).toBe(false); expect(hook.result.current.error).toMatch(/nothing is being recorded/);
  await act(async () => { await hook.result.current.start(); }); await emit(status);
  expect(hook.result.current).toMatchObject({ starting: false, state: "recording", error: null });
});
it("says on every page whether the microphone is on and how much is saved", async () => {
  const page = render(<RecordingBanner hidden={false} employeeId={ids.employee_id} onOpen={() => undefined} />);
  const bar = () => screen.getByRole("button").textContent;
  await emit({ ...status, elapsedMs: 61_000 }); expect(bar()).toBe("Recording · 1:01Open");
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); }); expect(bar()).toBe("Recording · 1:02Open");
  await emit({ ...status, state: "needs_attention", error: "interrupted", elapsedMs: 62_000 }); expect(bar()).toBe("Recording stopped · 1:02 · mic offOpen");
  await emit({ ...status, state: "saving", elapsedMs: 62_000, queuedBytes: 32 * 10_000 }); expect(bar()).toBe("Microphone off · 0:52 of 1:02 savedOpen");
  page.rerender(<RecordingBanner hidden employeeId={ids.employee_id} onOpen={() => undefined} />); expect(screen.queryByRole("button")).toBeNull();
});
it("shows the recording on every page and asks for no further ticket while it runs", async () => {
  render(<RecordingBanner hidden={false} employeeId={ids.employee_id} onOpen={() => undefined} />);
  await emit(status);
  expect(screen.getByRole("button").textContent).toContain("Recording");
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
  await emit({ ...status, state: "paused" });
  expect(starts()).toHaveLength(0);
});
it("fetches a ticket when the app needs one, and again until it has one", async () => {
  render(<RecordingBanner hidden={false} employeeId={ids.employee_id} onOpen={() => undefined} />);
  await emit(status); data.renewRecordingTicket.mockRejectedValueOnce(new Error("offline"));
  await emit({ ...status, network: "ticket_required" }); expect(starts()).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(45_000); }); expect(starts()).toHaveLength(1);
  await emit(status); await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); }); expect(starts()).toHaveLength(1);
});
it("wakes an unfinished recording once after the phone closed the app, so its audio goes on uploading", async () => {
  render(<RecordingBanner hidden={false} employeeId={ids.employee_id} onOpen={() => undefined} />);
  await emit({ ...status, state: "needs_attention", network: undefined, error: "interrupted" });
  expect(starts()).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); }); await emit({ ...status, state: "saving" });
  expect(starts()).toHaveLength(1);
});
it("does nothing for a recording of another person on this phone", async () => {
  render(<RecordingBanner hidden={false} employeeId={ids.tenant_id} onOpen={() => undefined} />);
  await emit({ ...status, state: "needs_attention", network: "ticket_required" });
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(data.renewRecordingTicket).not.toHaveBeenCalled();
});
it("goes on recording without internet in the newer app, and never after a refusal", async () => {
  Object.assign(window, { __jewelosRecorderContinue: 1 });
  const hook = renderHook(() => useRecorder(ids.employee_id)); await emit({ ...status, state: "paused" });
  data.controlRecordingSession.mockReset().mockRejectedValueOnce(Object.assign(new Error("offline"), { offline: true }));
  await act(async () => { await hook.result.current.control("resume"); });
  expect(sent.at(-1)).toMatchObject({ kind: "recorder.resume" }); expect(sent.at(-1)).not.toHaveProperty("ticket"); expect(hook.result.current.error).toBeNull();
  data.controlRecordingSession.mockResolvedValue(undefined); await act(async () => { window.dispatchEvent(new Event("online")); }); expect(data.controlRecordingSession).toHaveBeenCalledTimes(2);
  const before = sent.length; data.controlRecordingSession.mockRejectedValueOnce(new Error("refused"));
  await act(async () => { await hook.result.current.control("resume"); }); expect(sent).toHaveLength(before); expect(hook.result.current.error).toMatch(/did not answer/);
  await act(async () => { await hook.result.current.control("resume"); }); expect(sent.at(-1)).toMatchObject({ kind: "recorder.resume", ticket: ticket.ticket });
});
it("sends what the recorder did to Device tracking after a change", async () => {
  Object.assign(window, { __jewelosRecorderContinue: 1 });
  render(<RecordingBanner hidden={false} employeeId={ids.employee_id} onOpen={() => undefined} />); await emit(status); await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(sent.some((m) => m.kind === "recorder.events")).toBe(true); await emit({ kind: "recorder.events", events: [{ at: 5, code: "microphone_on" }] });
  expect(reportRecorderEvents).toHaveBeenCalledWith(expect.any(String), [{ at: 5, code: "microphone_on" }]);
});
