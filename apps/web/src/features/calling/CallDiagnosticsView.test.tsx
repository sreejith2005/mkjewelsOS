// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadDiagnosedPhones: vi.fn(), loadMyCallPhone: vi.fn(), kind: "computer", version: 0, readPhoneFacts: vi.fn(), reportThisPhone: vi.fn(), retryCallConnection: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadDiagnosedPhones: api.loadDiagnosedPhones, loadMyCallPhone: api.loadMyCallPhone }));
vi.mock("./nativeCalls", () => ({ nativeCallsVersion: () => api.version }));
vi.mock("./phoneStatus", () => ({ callPhoneKind: () => api.kind, readPhoneFacts: api.readPhoneFacts, reportThisPhone: api.reportThisPhone, retryCallConnection: api.retryCallConnection }));
import { parseDiagnosedPhones, parseMyCallPhone } from "@jewelos/core";
import { CallDiagnosticsView } from "./CallDiagnosticsView";

const now = () => new Date().toISOString();
const facts = { android: "15", maker: "samsung", model: "SM-A356E", app: "1.0.31", bridge: 8, answered_ms: 42, permissions: { call: "granted", phone_state: "granted", call_log: "granted", recordings: "granted" }, sim: "ready", service: { registered: true, running: true }, background: { unrestricted: true } };
const row = (id: string, name: string, change: object = {}) => ({ id, name, department: "Sales", registered: true, can_open: true, can_call: true, history: "ok", problem: null, app_version: 8, facts, facts_at: now(), seen_at: now(), sync: { at: now(), waiting: 0, missing: 0, refused: 0 }, ...change });

beforeEach(() => {
  api.kind = "computer"; api.version = 0;
  api.loadDiagnosedPhones.mockImplementation(async () => parseDiagnosedPhones([row("a", "ZZQ ASHA", { problem: "not_allowed" }), row("b", "ZZQ BINA")]));
  api.loadMyCallPhone.mockImplementation(async () => parseMyCallPhone({ synced_at: now(), registered: true, history: "ok", can_call: true }));
  api.readPhoneFacts.mockResolvedValue({ facts, pushDevice: "d" }); api.reportThisPhone.mockResolvedValue(undefined); api.retryCallConnection.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

it("on a computer lists every phone, those that do not log first, with everything about one a press away", async () => {
  render(<CallDiagnosticsView me="p1" />);
  const list = await screen.findByRole("list", { name: "Phones" });
  expect(list.textContent).toContain("ZZQ ASHA"); expect(list.textContent).not.toContain("ZZQ BINA");
  expect(list.textContent).toContain("Call history is not allowed on the phone");
  expect(screen.queryByText("This phone")).toBeNull();
  fireEvent.click(within(list).getByRole("button", { name: /ZZQ ASHA/ }));
  expect(within(list).getByText("Samsung SM-A356E, Android 15")).toBeTruthy();
  expect(within(list).getByText("Last error")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^All/ }));
  expect(screen.getByRole("list", { name: "Phones" }).textContent).toContain("ZZQ BINA");
  fireEvent.click(screen.getByRole("button", { name: "Run Diagnostics" }));
  await waitFor(() => expect(api.loadDiagnosedPhones).toHaveBeenCalledTimes(2));
});

it("in the app checks the phone in hand at once, and tells the server the same", async () => {
  api.kind = "android_app"; api.version = 8;
  render(<CallDiagnosticsView me="p1" />);
  const card = (await screen.findByRole("heading", { name: "This phone" })).closest("section")!;
  await waitFor(() => expect(within(card).getByText("Answered in 42 ms")).toBeTruthy());
  await waitFor(() => expect(api.reportThisPhone).toHaveBeenCalledWith("p1", true));
  await waitFor(() => expect((within(card).getByRole("button", { name: "Run Diagnostics" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(within(card).getByRole("button", { name: "Run Diagnostics" }));
  await waitFor(() => expect(api.readPhoneFacts).toHaveBeenCalledTimes(2));
});

it("says that the app is silent instead of turning for ever, and Retry Connection brings it back", async () => {
  api.kind = "android_app"; api.version = 8;
  api.readPhoneFacts.mockRejectedValueOnce(new Error("The JewelOS app is not answering. Close it completely and open it again."));
  render(<CallDiagnosticsView me="p1" />);
  expect(await screen.findByText(/is not answering/)).toBeTruthy();
  const retry = screen.getByRole("button", { name: "Retry Connection" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(retry); });
  expect(api.retryCallConnection).toHaveBeenCalledWith("p1");
  expect(screen.getByRole("button", { name: "Connecting…" })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(screen.queryByText(/is not answering/)).toBeNull();
  expect(screen.getByText("Answered in 42 ms")).toBeTruthy();
});

it("keeps what the phone says when the server is not reached", async () => {
  api.kind = "android_app"; api.version = 8; api.loadMyCallPhone.mockRejectedValue(new Error("No connection"));
  render(<CallDiagnosticsView me="p1" />);
  expect(await screen.findByText("No connection")).toBeTruthy();
  expect(screen.getAllByText("Samsung SM-A356E, Android 15").length).toBeGreaterThan(0);
});
