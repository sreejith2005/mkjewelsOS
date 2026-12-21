// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startCall: vi.fn(), reportCalls: vi.fn(), finishCallRecording: vi.fn(), callRecordingUploadUrl: vi.fn(), lookUpCaller: vi.fn(),
  reportWhatsAppCalls: vi.fn(), dialNumber: vi.fn(),
}));
vi.mock("@jewelos/data/customers/calling", () => mocks);
import { callSessionState, dialFromPad, placeCall, resetCallSessionForTests, startCallSync, syncCalls } from "./callSession";

const NONCE = "b".repeat(64);
type Sent = Record<string, unknown> & { kind: string; requestId: string };
let sent: Sent[] = [];
let phone: (message: Sent) => unknown = () => ({});

function inApp(version = 1) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 JewelOSApp/1");
  Object.defineProperty(window, "__jewelosCallsVersion", { configurable: true, value: version });
  Object.defineProperty(window, "__jewelosCallsBridgeNonce", { configurable: true, value: NONCE });
  Object.defineProperty(window, "ReactNativeWebView", { configurable: true, value: { postMessage: (raw: string) => {
    const message = JSON.parse(raw) as Sent;
    sent.push(message);
    const data = phone(message);
    queueMicrotask(() => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail: { kind: "calls.reply", requestId: message.requestId, ok: true, data } })));
  } } });
}
const emit = (detail: Record<string, unknown>) => window.dispatchEvent(new CustomEvent("jewelos-calls", { detail }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const CALL = { id: "11111111-1111-4111-8111-111111111111", client: { code: "MKC-101", name: "Zzq Ravi", do_not_call: false } };
const started = { call: CALL, dial: "+919820058701" };

beforeEach(() => { sent = []; phone = () => ({}); resetCallSessionForTests(); mocks.startCall.mockResolvedValue(started); });
afterEach(() => {
  vi.restoreAllMocks(); vi.clearAllMocks();
  for (const key of ["ReactNativeWebView", "__jewelosCallsBridgeNonce", "__jewelosCallsVersion"]) Reflect.deleteProperty(window, key);
});

describe("placing a call", () => {
  it("a WhatsApp call opens WhatsApp on the client's number and the sheet waits", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await expect(placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi", channel: "whatsapp" })).resolves.toBe("whatsapp");
    expect(mocks.startCall).toHaveBeenCalledWith("MKC-101", { listItemId: null, channel: "whatsapp" });
    expect(open).toHaveBeenCalledWith("https://wa.me/919820058701", "_blank", "noopener,noreferrer");
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, clientCode: "MKC-101" });
  });
  it("outside the app logs the call: the sheet opens at once", async () => {
    await expect(placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi" })).resolves.toBe("logged");
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, store: "v1", clientCode: "MKC-101" });
  });

  it("in the app asks the phone to dial, with the shell's nonce and the CRM of the client", async () => {
    inApp();
    phone = (message) => (message.kind === "calls.dial" ? { placed: "call" } : {});
    await expect(placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi", listItemId: "item-1", fromQueue: true })).resolves.toBe("dialled");
    expect(mocks.startCall).toHaveBeenCalledWith("MKC-101", { listItemId: "item-1", channel: "phone" });
    expect(sent[0]).toMatchObject({ ns: "jewelos-shell/1", bridgeNonce: NONCE, kind: "calls.dial", callId: CALL.id, number: "+919820058701", store: "v1" });
    expect(sent[0]).not.toHaveProperty("access_token");
    expect(callSessionState().dialing).toMatchObject({ callId: CALL.id, fromQueue: true });
    expect(callSessionState().sheet).toBeNull();
  });
});

describe("handing the phone's calls to the server", () => {
  const outbound = { entry_id: "o-1", call_id: CALL.id, store: "v1", direction: "outbound", phone: "+919820058701", started_ms: Date.now() - 90_000,
    ended_ms: Date.now() - 5_000, duration_seconds: 65, answered: true, uploaded: false, recording: { mime: "audio/mp4", bytes: 120000 } };
  const stranger = { entry_id: "i-1", call_id: null, store: null, direction: "inbound", phone: "+919811100000", started_ms: Date.now() - 60_000,
    ended_ms: Date.now() - 30_000, duration_seconds: 20, answered: true, uploaded: false };

  it("reports each call to its CRM, uploads the recording, forgets strangers, and opens the sheet of the call just made", async () => {
    inApp();
    phone = (message) => message.kind === "calls.pending" ? { entries: [outbound, stranger], waiting: 0 }
      : message.kind === "calls.dial" ? { placed: "call" } : {};
    await placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi" });
    mocks.reportCalls.mockImplementation((entries: Array<{ entry_id: string }>, store: string) => Promise.resolve(entries.map((entry) => entry.entry_id === "o-1"
      ? { entry_id: "o-1", action: "upload", call_id: CALL.id, upload_path: "t/main/x.m4a", mime: "audio/mp4", client_code: "MKC-101", needs_outcome: true }
      : { entry_id: entry.entry_id, action: "dropped", reason: `not_a_client_${store}` })));
    mocks.callRecordingUploadUrl.mockResolvedValue("https://x.supabase.co/storage/v1/object/upload/sign/call-recordings/t/main/x.m4a?token=abc");
    mocks.finishCallRecording.mockResolvedValue("uploaded");
    const stop = startCallSync({ canV2: true });
    await syncCalls();

    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "o-1", call_id: CALL.id, answered: true, duration_seconds: 65 })], "v1");
    // The stranger is asked about in CRM V1, then CRM V2, then forgotten.
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "i-1", direction: "inbound" })], "v1");
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "i-1" })], "v2");
    expect(sent.find((message) => message.kind === "calls.upload")).toMatchObject({ entryId: "o-1", mime: "audio/mp4" });
    expect(sent.find((message) => message.kind === "calls.ack")).toMatchObject({ entryIds: ["i-1"] });
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id });
    expect(callSessionState().dialing).toBeNull();

    emit({ kind: "calls.uploaded", entryId: "o-1", ok: true });
    await settle(); await settle();
    expect(mocks.finishCallRecording).toHaveBeenCalledWith(CALL.id, true, "v1");
    expect(sent.filter((message) => message.kind === "calls.ack").at(-1)).toMatchObject({ entryIds: ["o-1"] });
    stop();
  });

  it("leaves CRM V2's calls on the phone for someone without CRM V2", async () => {
    inApp();
    phone = (message) => message.kind === "calls.pending" ? { entries: [{ ...outbound, entry_id: "o-2", store: "v2", recording: undefined }], waiting: 0 } : {};
    startCallSync({ canV2: false });
    await syncCalls();
    expect(mocks.reportCalls).not.toHaveBeenCalled();
    expect(sent.some((message) => message.kind === "calls.ack")).toBe(false);
  });

  it("keeps the calls on the phone when the server cannot be reached, and says so", async () => {
    inApp();
    phone = (message) => message.kind === "calls.pending" ? { entries: [{ ...outbound, recording: undefined }], waiting: 0 } : {};
    mocks.reportCalls.mockRejectedValue(new Error("Network error"));
    startCallSync({ canV2: false });
    await syncCalls();
    expect(callSessionState().syncError).toBe("Network error");
    expect(sent.some((message) => message.kind === "calls.ack")).toBe(false);
  });

  it("names a client who is calling", async () => {
    inApp();
    phone = (message) => (message.kind === "calls.pending" ? { entries: [], waiting: 0 } : {});
    mocks.lookUpCaller.mockImplementation((_number: string, store: string) => Promise.resolve(store === "v1"
      ? { client: { code: "MKC-103", name: "Zzq Kiran", city: "Mumbai", segment: "buyer", last_contacted_at: null, last_purchase_at: null }, last_contact: null, open_follow_up: null } : null));
    startCallSync({ canV2: true });
    emit({ kind: "calls.ringing", number: "+919820058703" });
    await settle(); await settle();
    expect(callSessionState().ringing).toMatchObject({ number: "+919820058703", store: "v1", caller: { client: { code: "MKC-103" } } });
  });
});

describe("the Calls section (migration 0591)", () => {
  it("hands WhatsApp calls the app saw to CRM V1 and opens the sheet of an answered one", async () => {
    inApp(2);
    const entry = { entry_id: "w-1", call_id: null, store: null, direction: "inbound", phone: "+919820058701", started_ms: Date.now() - 90_000,
      ended_ms: Date.now() - 5_000, duration_seconds: 80, answered: true, uploaded: false, channel: "whatsapp" };
    phone = (message) => (message.kind === "calls.pending" ? { entries: [entry], waiting: 0 } : {});
    mocks.reportWhatsAppCalls.mockResolvedValue([{ entry_id: "w-1", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    await syncCalls();
    expect(mocks.reportWhatsAppCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "w-1", direction: "inbound", phone: "+919820058701", duration_seconds: 80, answered: true })]);
    expect(mocks.reportCalls).not.toHaveBeenCalled();
    expect(sent.find((message) => message.kind === "calls.ack")).toMatchObject({ entryIds: ["w-1"] });
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, store: "v1", clientCode: "MKC-101" });
  });

  it("the dial pad logs a call received on an iPhone and opens its sheet", async () => {
    mocks.dialNumber.mockResolvedValue({ found: true, created: false, call: CALL });
    await expect(dialFromPad({ phone: "+919820058701", log: true })).resolves.toBe("logged");
    expect(mocks.dialNumber).toHaveBeenCalledWith("+919820058701", "log", { name: null, channel: "phone" });
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, store: "v1" });
  });

  it("the dial pad says when a number is nobody and no name was given", async () => {
    mocks.dialNumber.mockResolvedValue({ found: false });
    await expect(dialFromPad({ phone: "+919820058799" })).resolves.toBe("not_found");
    expect(callSessionState().sheet).toBeNull();
  });
});
