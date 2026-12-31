// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startCall: vi.fn(), reportCalls: vi.fn(), finishCallRecording: vi.fn(), callRecordingUploadUrl: vi.fn(), lookUpCaller: vi.fn(),
  reportWhatsAppCalls: vi.fn(), whatsAppNumber: vi.fn(), logWhatsAppMessage: vi.fn(),
}));
vi.mock("@jewelos/data/customers/calling", () => mocks);
vi.mock("./callFormData", () => ({ warmCallForm: vi.fn() }));
import { answerWhatsAppCheck, callSessionState, placeCall, leaveFormsToCard, resetCallSessionForTests, startCallSync, syncCalls } from "./callSession";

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

beforeEach(() => {
  sent = []; phone = () => ({}); resetCallSessionForTests({ phoneHistory: true }); mocks.startCall.mockResolvedValue(started);
  mocks.whatsAppNumber.mockResolvedValue({ dial: "+919820058701" }); mocks.logWhatsAppMessage.mockResolvedValue({ dial: "+919820058701" });
});
afterEach(() => {
  vi.restoreAllMocks(); vi.clearAllMocks();
  for (const key of ["ReactNativeWebView", "__jewelosCallsBridgeNonce", "__jewelosCallsVersion"]) Reflect.deleteProperty(window, key);
});

describe("placing a call", () => {
  it("WhatsApp opens on the client's number without logging a call; a call is logged only when the person says so (0592)", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await expect(placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi", listItemId: "item-1", channel: "whatsapp" })).resolves.toBe("whatsapp");
    expect(mocks.startCall).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://wa.me/919820058701", "_blank", "noopener,noreferrer");
    expect(callSessionState().sheet).toBeNull();
    expect(callSessionState().whatsapp).toMatchObject({ clientCode: "MKC-101", listItemId: "item-1" });
    await answerWhatsAppCheck("called");
    expect(mocks.startCall).toHaveBeenCalledWith("MKC-101", { listItemId: "item-1", channel: "whatsapp" });
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, clientCode: "MKC-101" });
    expect(callSessionState().whatsapp).toBeNull();
  });
  it("a WhatsApp message is kept as a message, not a call", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    await placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi", channel: "whatsapp" });
    await answerWhatsAppCheck("messaged");
    expect(mocks.logWhatsAppMessage).toHaveBeenCalledWith("MKC-101", "Messaged on WhatsApp", null);
    expect(mocks.startCall).not.toHaveBeenCalled();
    expect(callSessionState().sheet).toBeNull();
    expect(callSessionState().whatsapp).toBeNull();
  });
  it("in the Android app 2 WhatsApp is followed by the phone, so no call is asked about", async () => {
    inApp(2);
    phone = (message) => (message.kind === "calls.whatsapp" ? { placed: "whatsapp", tracking: true } : {});
    await placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi", channel: "whatsapp" });
    expect(sent[0]).toMatchObject({ kind: "calls.whatsapp", number: "+919820058701", store: "v1" });
    expect(callSessionState().whatsapp).toBeNull();
    expect(mocks.startCall).not.toHaveBeenCalled();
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
    // The sheet waits behind the dialler (owner 2026-12-22), so it is there the moment the call ends.
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id });
  });
});

describe("handing the phone's calls to the server", () => {
  const outbound = { entry_id: "o-1", call_id: CALL.id, store: "v1", direction: "outbound", phone: "+919820058701", started_ms: Date.now() - 90_000,
    ended_ms: Date.now() - 5_000, duration_seconds: 65, answered: true, uploaded: false, recording: { mime: "audio/mp4", bytes: 120000 } };
  const stranger = { entry_id: "i-1", call_id: null, store: null, direction: "inbound", phone: "+919811100000", started_ms: Date.now() - 60_000,
    ended_ms: Date.now() - 30_000, duration_seconds: 20, answered: true, uploaded: false };

  it("reports each call to its CRM, uploads the recording, hands other numbers to CRM V1 once, and opens the sheet of the call just made", async () => {
    inApp();
    phone = (message) => message.kind === "calls.pending" ? { entries: [outbound, stranger], waiting: 0 }
      : message.kind === "calls.dial" ? { placed: "call" } : {};
    await placeCall({ clientCode: "MKC-101", clientName: "Zzq Ravi" });
    mocks.reportCalls.mockImplementation((entries: Array<{ entry_id: string }>, store: string) => Promise.resolve(entries.map((entry) => entry.entry_id === "o-1"
      ? { entry_id: "o-1", action: "upload", call_id: CALL.id, upload_path: "t/main/x.m4a", mime: "audio/mp4", client_code: "MKC-101", needs_outcome: true }
      : { entry_id: entry.entry_id, action: "dropped", reason: `not_a_client_${store}` })));
    mocks.callRecordingUploadUrl.mockResolvedValue("https://x.supabase.co/storage/v1/object/upload/sign/call-recordings/t/main/x.m4a?token=abc");
    mocks.finishCallRecording.mockResolvedValue("uploaded");
    const stop = startCallSync({ canV2: true, phoneHistory: true });
    await syncCalls();

    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "o-1", call_id: CALL.id, answered: true, duration_seconds: 65 })], "v1");
    // Another number goes to CRM V1 only (migration 0592: kept in the person's own Call log); never to CRM V2.
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "i-1", direction: "inbound" })], "v1");
    expect(mocks.reportCalls).not.toHaveBeenCalledWith(expect.anything(), "v2");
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
    startCallSync({ canV2: false, phoneHistory: true });
    await syncCalls();
    expect(mocks.reportCalls).not.toHaveBeenCalled();
    expect(sent.some((message) => message.kind === "calls.ack")).toBe(false);
  });

  it("keeps the calls on the phone when the server cannot be reached, and says so", async () => {
    inApp();
    phone = (message) => message.kind === "calls.pending" ? { entries: [{ ...outbound, recording: undefined }], waiting: 0 } : {};
    mocks.reportCalls.mockRejectedValue(new Error("Network error"));
    startCallSync({ canV2: false, phoneHistory: true });
    await syncCalls();
    expect(callSessionState().syncError).toBe("Network error");
    expect(sent.some((message) => message.kind === "calls.ack")).toBe(false);
  });

  it("names a client who is calling", async () => {
    inApp();
    phone = (message) => (message.kind === "calls.pending" ? { entries: [], waiting: 0 } : {});
    mocks.lookUpCaller.mockImplementation((_number: string, store: string) => Promise.resolve(store === "v1"
      ? { client: { code: "MKC-103", name: "Zzq Kiran", city: "Mumbai", segment: "buyer", last_contacted_at: null, last_purchase_at: null }, last_contact: null, open_follow_up: null } : null));
    startCallSync({ canV2: true, phoneHistory: true });
    emit({ kind: "calls.ringing", number: "+919820058703" });
    await settle(); await settle();
    expect(callSessionState().ringing).toMatchObject({ number: "+919820058703", store: "v1", caller: { client: { code: "MKC-103" } } });
  });
});

describe("whose phone history is taken (migration 0615)", () => {
  const base = { store: null, started_ms: Date.now() - 90_000, ended_ms: Date.now() - 5_000, uploaded: false, answered: true, duration_seconds: 30 };
  const history = { ...base, entry_id: "l-9", call_id: null, direction: "inbound", phone: "+919811100009", channel: "phone" };
  const whatsapp = { ...base, entry_id: "w-9", call_id: null, direction: "inbound", phone: "+919811100008", channel: "whatsapp" };
  const placed = { ...base, entry_id: "o-9", call_id: CALL.id, store: "v1", direction: "outbound", phone: "+919820058701", channel: "phone" };

  it("someone not chosen sends only calls placed from JewelOS; the rest is dropped on the phone, never sent", async () => {
    inApp(3);
    phone = (message) => (message.kind === "calls.pending" ? { entries: [history, whatsapp, placed], waiting: 0 } : {});
    mocks.reportCalls.mockResolvedValue([{ entry_id: "o-9", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    startCallSync({ canV2: false, phoneHistory: false });
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "o-9", call_id: CALL.id })], "v1");
    const reported = mocks.reportCalls.mock.calls.flatMap(([entries]) => (entries as Array<{ entry_id: string }>).map((entry) => entry.entry_id));
    expect(new Set(reported)).toEqual(new Set(["o-9"]));
    expect(mocks.reportWhatsAppCalls).not.toHaveBeenCalled();
    const acked = sent.filter((message) => message.kind === "calls.ack").flatMap((message) => message.entryIds as string[]);
    expect(new Set(acked)).toEqual(new Set(["l-9", "o-9", "w-9"]));
  });

  it("someone who does not call from JewelOS: the phone's calls go up, no form is asked for and nobody is named (0657)", async () => {
    inApp(6);
    phone = (message) => (message.kind === "calls.pending" ? { entries: [{ ...history, answered: true, log_id: "l-10" }], waiting: 0 } : {});
    mocks.reportCalls.mockResolvedValue([{ entry_id: "l-9", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    startCallSync({ canV2: false, phoneHistory: true, canCall: false });
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "l-9", log_id: "l-10" })], "v1");
    expect(callSessionState().sheet).toBeNull();
    expect(sent.some((message) => message.kind === "calls.mark")).toBe(false);
    emit({ kind: "calls.ringing", number: "+919820058703" });
    await settle(); await settle();
    expect(mocks.lookUpCaller).not.toHaveBeenCalled();
  });

  it("leaves the form of a call from the phone's own dialler to the card over it, not of one placed from JewelOS (app 9)", async () => {
    inApp(9);
    const now = Date.now();
    const call = { ...history, answered: true, started_ms: now - 60_000, ended_ms: now };
    phone = (message) => (message.kind === "calls.pending" ? { entries: [call], waiting: 0 } : {});
    mocks.reportCalls.mockImplementation(async ([entry]: { entry_id: string }[]) => [{ entry_id: entry!.entry_id, action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    startCallSync({ canV2: false, phoneHistory: true }); leaveFormsToCard(true);
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalled();
    expect(callSessionState().sheet).toBeNull();
    leaveFormsToCard(false); await syncCalls();
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id });
    resetCallSessionForTests({ phoneHistory: true }); leaveFormsToCard(true);
    phone = (message) => (message.kind === "calls.pending" ? { entries: [{ ...call, entry_id: "o-1", direction: "outbound", call_id: CALL.id, store: "v1" }], waiting: 0 } : {});
    await syncCalls();
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id });
  });

  it("by official number: only the official SIM's calls go up, a personal SIM's are forgotten, an unknown one waits (0665)", async () => {
    inApp(7);
    const row = (id: string, more: object) => ({ ...history, entry_id: id, answered: true, ...more });
    const entries = [row("l-1", { sim: "office" }), row("l-2", { sim: "own" }), row("l-3", { sim: "new" }), row("l-4", { sim: "none" }), row("r-5", {}), { ...whatsapp, entry_id: "w-6" }, placed];
    phone = (message) => (message.kind === "calls.pending" ? { entries, waiting: 0 } : {});
    mocks.reportCalls.mockImplementation(async (list: Array<{ entry_id: string }>) => list.map((entry) => ({ entry_id: entry.entry_id, action: "done", call_id: CALL.id })));
    mocks.reportWhatsAppCalls.mockImplementation(async (list: Array<{ entry_id: string }>) => list.map((entry) => ({ entry_id: entry.entry_id, action: "done", call_id: CALL.id })));
    const reported = () => new Map(mocks.reportCalls.mock.calls.flatMap(([list]) => (list as Array<{ entry_id: string; sim?: string }>).map((entry) => [entry.entry_id, entry.sim] as const)));
    const acked = () => new Set(sent.filter((message) => message.kind === "calls.ack").flatMap((message) => message.entryIds as string[]));
    const stop = startCallSync({ canV2: false, phoneHistory: true, sims: { office: true, own: false, new: null } });
    await syncCalls();
    expect(reported()).toEqual(new Map([["l-1", "office"], ["o-9", undefined]]));
    expect(mocks.reportWhatsAppCalls).not.toHaveBeenCalled();
    expect(acked()).toEqual(new Set(["l-1", "l-2", "l-4", "o-9"]));
    emit({ kind: "calls.ringing", number: "+919820058703" });
    await settle(); await settle();
    expect(mocks.lookUpCaller).not.toHaveBeenCalled();
    stop(); mocks.reportCalls.mockClear();
    // An office phone, all of whose SIMs are official: also a call without a SIM, and WhatsApp.
    startCallSync({ canV2: false, phoneHistory: true, sims: { office: true } });
    await syncCalls();
    expect(reported().get("r-5")).toBe("office");
    expect(mocks.reportWhatsAppCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "w-6", sim: "office" })]);
  });

  it("someone not chosen is not told who is ringing (the number is not sent)", async () => {
    inApp(3);
    phone = (message) => (message.kind === "calls.pending" ? { entries: [], waiting: 0 } : {});
    startCallSync({ canV2: true, phoneHistory: false });
    emit({ kind: "calls.ringing", number: "+919820058703" });
    await settle(); await settle();
    expect(mocks.lookUpCaller).not.toHaveBeenCalled();
  });

  it("the default is not to take the phone's history", async () => {
    resetCallSessionForTests();
    inApp(3);
    phone = (message) => (message.kind === "calls.pending" ? { entries: [history], waiting: 0 } : {});
    await syncCalls();
    expect(mocks.reportCalls).not.toHaveBeenCalled();
    expect(sent.find((message) => message.kind === "calls.ack")).toMatchObject({ entryIds: ["l-9"] });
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

});

describe("calls dialled from the phone's own dialler (migration 0592)", () => {
  it("are reported to CRM V1 and open their sheet", async () => {
    inApp(2);
    const entry = { entry_id: "d-1", call_id: null, store: null, direction: "outbound", phone: "+919820058701", started_ms: Date.now() - 90_000,
      ended_ms: Date.now() - 5_000, duration_seconds: 60, answered: true, uploaded: false, channel: "phone" };
    phone = (message) => (message.kind === "calls.pending" ? { entries: [entry], waiting: 0 } : {});
    mocks.reportCalls.mockResolvedValue([{ entry_id: "d-1", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledTimes(1);
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "d-1", direction: "outbound", call_id: null })], "v1");
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, store: "v1", clientCode: "MKC-101" });
  });
});

describe("every call on the phone (migration 0592)", () => {
  it("hands every other call to CRM V1 once, with rejected calls marked, and opens no sheet for a number that is not a client", async () => {
    inApp(2);
    const base = { call_id: null, store: null, started_ms: Date.now() - 90_000, ended_ms: Date.now() - 5_000, uploaded: false, channel: "phone" };
    const entries = [
      { ...base, entry_id: "i-1", direction: "inbound", phone: "+919820058799", duration_seconds: 0, answered: false, rejected: true },
      { ...base, entry_id: "d-2", direction: "outbound", phone: "+919820058798", duration_seconds: 40, answered: true },
    ];
    phone = (message) => (message.kind === "calls.pending" ? { entries, waiting: 0 } : {});
    mocks.reportCalls.mockResolvedValue([
      { entry_id: "i-1", action: "done", call_id: "c-1", client_code: null, needs_outcome: false },
      { entry_id: "d-2", action: "done", call_id: "c-2", client_code: null, needs_outcome: false },
    ]);
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledTimes(1);
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "i-1", rejected: true, answered: false }),
      expect.objectContaining({ entry_id: "d-2", direction: "outbound" })], "v1");
    expect(sent.find((message) => message.kind === "calls.ack")).toMatchObject({ entryIds: ["i-1", "d-2"] });
    expect(callSessionState().sheet).toBeNull();
  });
});

describe("the sheet at once, the recording later (migration 0595)", () => {
  it("reports a call before its recording is found, keeps it on the phone, and tells the phone the client's number", async () => {
    inApp(3);
    const entry = { entry_id: "l-9", call_id: null, store: null, direction: "inbound", phone: "+919820058701", started_ms: Date.now() - 60_000,
      ended_ms: Date.now() - 2_000, duration_seconds: 50, answered: true, uploaded: false, channel: "phone", recording_wait: true };
    let entries: unknown[] = [entry];
    phone = (message) => (message.kind === "calls.pending" ? { entries, waiting: 1, soon: false } : {});
    mocks.reportCalls.mockResolvedValue([{ entry_id: "l-9", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: true }]);
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledWith([expect.objectContaining({ entry_id: "l-9", recording_wait: true })], "v1");
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, clientCode: "MKC-101" });
    expect(sent.some((message) => message.kind === "calls.ack")).toBe(false);
    expect(sent.find((message) => message.kind === "calls.mark")).toMatchObject({ number: "+919820058701" });
    // Still looking: not reported again.
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenCalledTimes(1);
    // Found: reported with the recording, uploaded, then forgotten.
    entries = [{ ...entry, recording_wait: false, recording: { mime: "audio/mp4", bytes: 9000 } }];
    mocks.reportCalls.mockResolvedValue([{ entry_id: "l-9", action: "done", call_id: CALL.id, client_code: "MKC-101", needs_outcome: false }]);
    await syncCalls();
    expect(mocks.reportCalls).toHaveBeenLastCalledWith([expect.objectContaining({ entry_id: "l-9", recording: { mime: "audio/mp4", bytes: 9000 } })], "v1");
    expect(sent.find((message) => message.kind === "calls.ack")).toMatchObject({ entryIds: ["l-9"] });
  });
});

describe("the form the moment the call is saved (0633)", () => {
  it("opens with the call the server answered, before the recording is handed over", async () => {
    inApp(5);
    const entry = { entry_id: "l-20", call_id: null, store: null, direction: "inbound", phone: "+919820058701", started_ms: Date.now() - 60_000,
      ended_ms: Date.now() - 2_000, duration_seconds: 50, answered: true, uploaded: false, channel: "phone", recording: { mime: "audio/mp4", bytes: 9000 } };
    phone = (message) => (message.kind === "calls.pending" ? { entries: [entry], waiting: 0 } : {});
    const record = { ...CALL, status: "ended", duration_seconds: 50 };
    mocks.reportCalls.mockResolvedValue([{ entry_id: "l-20", action: "upload", call_id: CALL.id, upload_path: "t/main/y.m4a", mime: "audio/mp4", client_code: "MKC-101", needs_outcome: true, call: record }]);
    // The upload address never arrives.
    mocks.callRecordingUploadUrl.mockReturnValue(new Promise(() => undefined));
    void syncCalls();
    await settle(); await settle();
    expect(callSessionState().sheet).toMatchObject({ callId: CALL.id, clientName: "Zzq Ravi", record });
  });

  it("saves the call that just ended before an older backlog", async () => {
    inApp(5);
    const entries = Array.from({ length: 60 }, (_, index) => ({ entry_id: `b-${index}`, call_id: null, store: null, direction: "inbound", phone: "+919820058701",
      started_ms: Date.now() - (60 - index) * 3_600_000 - 60_000, ended_ms: Date.now() - (60 - index) * 3_600_000, duration_seconds: 5, answered: true, uploaded: false, channel: "phone" }));
    phone = (message) => (message.kind === "calls.pending" ? { entries, waiting: 0 } : {});
    mocks.reportCalls.mockImplementation((part: Array<{ entry_id: string }>) => Promise.resolve(part.map((item) => ({ entry_id: item.entry_id, action: "done", call_id: item.entry_id, client_code: null, needs_outcome: false }))));
    await syncCalls();
    expect(mocks.reportCalls.mock.calls[0]![0][0]).toMatchObject({ entry_id: "b-59" });
    expect(mocks.reportCalls).toHaveBeenCalledTimes(2);
    // Ended just now: it goes by itself, and the backlog after it.
    mocks.reportCalls.mockClear();
    entries.push({ ...entries[0]!, entry_id: "now", ended_ms: Date.now() - 3_000 });
    await syncCalls();
    expect(mocks.reportCalls.mock.calls.map(([part]) => part.length)).toEqual([1, 50, 10]);
    expect(mocks.reportCalls.mock.calls[0]![0][0]).toMatchObject({ entry_id: "now" });
  });
});
