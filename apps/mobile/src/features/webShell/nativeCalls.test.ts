import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ command: vi.fn(), ask: vi.fn() }));
vi.mock("react-native", () => ({
  NativeModules: { JewelOSCalls: { command: phone.command, addListener: () => undefined, removeListeners: () => undefined } },
  NativeEventEmitter: class { addListener() { return { remove() {} }; } },
  Platform: { OS: "android", Version: 34 },
  PermissionsAndroid: {
    PERMISSIONS: new Proxy({}, { get: (_target, name) => `android.permission.${String(name)}` }),
    RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
    requestMultiple: phone.ask,
  },
}));
import { sendCallsCommand } from "./nativeCalls";

const all = (answer: string) => (names: string[]) => Promise.resolve(Object.fromEntries(names.map((name) => [name, answer])));
const register = { kind: "alerts.register", requestId: "a", url: "https://x.supabase.co", anonKey: "k".repeat(30), deviceId: "d", secret: "s" } as const;
const settings = { kind: "calls.settings", requestId: "b", incoming: true, whatsapp: true } as const;

describe("asking Android on behalf of the page (app 8)", () => {
  beforeEach(() => { phone.command.mockReset().mockResolvedValue("{}"); phone.ask.mockReset(); });

  it("asks one permission question at a time: a second one would be cancelled and look like a refusal", async () => {
    let open = 0, most = 0; const finish: (() => void)[] = [];
    phone.ask.mockImplementation((names: string[]) => { open += 1; most = Math.max(most, open); return new Promise((resolve) => finish.push(() => { open -= 1; resolve(Object.fromEntries(names.map((name) => [name, "granted"]))); })); });
    const first = sendCallsCommand(register), second = sendCallsCommand(settings);
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    finish[0]!();
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    finish[1]!();
    await Promise.all([first, second]);
    expect(most).toBe(1);
  });

  it("tells a refusal from a refusal for good, and keeps both for Call Diagnostics", async () => {
    phone.ask.mockImplementation(all("denied"));
    await expect(sendCallsCommand(settings)).rejects.toThrow("permission_denied");
    phone.ask.mockImplementation(all("never_ask_again"));
    await expect(sendCallsCommand(settings)).rejects.toThrow("permission_blocked");
    expect(JSON.parse(phone.command.mock.calls.at(-1)![0] as string)).toMatchObject({ kind: "calls.status", shellPermissions: { "android.permission.READ_CALL_LOG": "never_ask_again" } });
  });

  it("still answers when Android cannot ask, and the next question is not stuck behind it", async () => {
    phone.ask.mockRejectedValueOnce(new Error("Tried to use permissions API while not attached to an Activity.")).mockImplementation(all("granted"));
    await expect(sendCallsCommand(settings)).rejects.toThrow("activity_required");
    expect(JSON.parse(await sendCallsCommand(settings))).toMatchObject({ kind: "calls.reply", requestId: "b", ok: true });
  });

  it("logs calls without the recordings, the contacts or direct calling", async () => {
    phone.ask.mockImplementation((names: string[]) => Promise.resolve(Object.fromEntries(names.map((name) => [name, /READ_PHONE_STATE|READ_CALL_LOG/.test(name) ? "granted" : "never_ask_again"]))));
    expect(JSON.parse(await sendCallsCommand(settings))).toMatchObject({ ok: true });
  });
});
