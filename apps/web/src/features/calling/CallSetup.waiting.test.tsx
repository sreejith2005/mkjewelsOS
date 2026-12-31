// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ mine: vi.fn(), retry: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadMyCallPhone: api.mine }));
vi.mock("./phoneStatus", () => ({ retryCallConnection: api.retry }));
import { CallSetupPrompt } from "./CallSetup";

type Sent = Readonly<{ kind: string; requestId: string }>;
const allowed = { incoming: true, pending: 0, whatsapp: true, popup: true, recorder: "ok",
  permissions: { call: true, phone_state: true, call_log: true, recordings: true, contacts: true }, access: { notifications: true, overlay: true } };
const fresh = { ...allowed, incoming: false, whatsapp: false, popup: false, recorder: "unknown",
  permissions: { call: false, phone_state: false, call_log: false, recordings: false, contacts: false } };
let sent: Sent[] = [], person: "reading" | "allowed" = "reading";
const answer = (message: Sent, data: unknown) => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: message.requestId, ok: true, data } }));
/** In steps: React puts a new timer up only between them. */
const wait = async (ms: number) => { for (let left = ms; left > 0; left -= 1_000) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 1_000)); }); };

beforeEach(() => {
  vi.useFakeTimers(); sent = []; person = "reading"; window.localStorage.clear(); api.retry.mockResolvedValue(undefined);
  api.mine.mockImplementation(async () => ({ problem: null, synced_at: new Date().toISOString() }));
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 JewelOSApp/1");
  Object.assign(window, { __jewelosCallsVersion: 6, __jewelosCallsBridgeNonce: "b".repeat(64), ReactNativeWebView: { postMessage: (raw: string) => {
    const message = JSON.parse(raw) as Sent;
    sent.push(message);
    // The app answers at once what it knows; "calls.settings" only when the person has answered Android's questions.
    if (message.kind !== "calls.settings") queueMicrotask(() => answer(message, person === "allowed" ? allowed : fresh));
  } } });
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks();
  for (const key of ["ReactNativeWebView", "__jewelosCallsBridgeNonce", "__jewelosCallsVersion"]) Reflect.deleteProperty(window, key);
});

it("does not say the phone is silent while the person is still answering Android's questions", async () => {
  render(<CallSetupPrompt />);
  await wait(100);
  expect(sent.filter((message) => message.kind === "calls.settings")).toHaveLength(1);
  await wait(45_000);
  expect(screen.queryByRole("alert")).toBeNull();
  // The last question is answered after 45 seconds.
  person = "allowed";
  answer(sent.find((message) => message.kind === "calls.settings")!, allowed);
  await wait(100);
  expect(screen.getByText(/6 of 6 allowed/)).toBeTruthy();
  expect(screen.queryByText(/did not answer/)).toBeNull();
});

const settle = async () => {
  render(<CallSetupPrompt person="p1" />);
  await wait(100); person = "allowed";
  answer(sent.find((message) => message.kind === "calls.settings")!, allowed);
  await wait(100); await wait(100);
};

it("says that calls arrive only when the server has them", async () => {
  await settle();
  expect(screen.getByText(/Calls reach JewelOS. Last checked/)).toBeTruthy();
});

it("everything allowed and still nothing arrives: it says so, and Retry connection tries again", async () => {
  api.mine.mockImplementation(async () => ({ problem: null, synced_at: null }));
  await settle();
  expect(screen.getByText(/6 of 6 allowed/)).toBeTruthy();
  expect(screen.getByText(/Checking that calls reach JewelOS/)).toBeTruthy();
  await wait(40_000);
  expect(screen.getByText(/this phone's calls do not reach JewelOS yet/)).toBeTruthy();
  api.mine.mockImplementation(async () => ({ problem: null, synced_at: new Date().toISOString() }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry connection" })); });
  expect(api.retry).toHaveBeenCalledWith("p1");
  await wait(6_000);
  expect(screen.getByText(/Calls reach JewelOS/)).toBeTruthy();
});

it("without an answer from the server it says that it could not check, not that calls are missing", async () => {
  api.mine.mockRejectedValue(new Error("offline"));
  await settle(); await wait(40_000);
  expect(screen.getByText(/could not check whether calls arrive/)).toBeTruthy();
});

it("does not hold up call logging on a phone that cannot record, or ask for it again", async () => {
  Object.assign(allowed, { recorder: "missing" });
  await settle();
  expect(screen.getByText(/5 of 6 allowed. Next: Phone app recording/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "This phone cannot record calls" })); });
  expect(screen.getByText(/5 of 5 allowed/)).toBeTruthy();
  cleanup(); person = "allowed";
  render(<CallSetupPrompt person="p1" />); await wait(100);
  expect(screen.queryByTestId("calls-setup")).toBeNull();
  Object.assign(allowed, { recorder: "ok" });
});
