import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform, type Permission } from "react-native";
import type { CallsCommand } from "./webShellBridge";

/**
 * JewelOS Calling (migration 0588): the native module that dials over the phone's own SIM, keeps the calls that
 * ended (also while the app is closed) and uploads a call's recording. Absent on older shells, where the web falls
 * back to the phone's dialler.
 */
interface CallsNative { command(raw: string): Promise<string | null>; bridgeToken?: () => Promise<string>; addListener(name: string): void; removeListeners(count: number): void }
// React Native's native module registry is untyped; validate its methods before use.
const candidate: unknown = NativeModules.JewelOSCalls;
function native(): CallsNative | null {
  if (!candidate || typeof candidate !== "object" || !("command" in candidate) || typeof candidate.command !== "function") return null;
  return candidate as CallsNative;
}

export async function callsBridgeToken(): Promise<string | null> {
  const module = native();
  if (typeof module?.bridgeToken !== "function") return null;
  try { const token = await module.bridgeToken(); return /^[a-f0-9]{64}$/.test(token) ? token : null; } catch { return null; }
}

/** What each command needs from Android. Asked the first time it is used; a refusal is answered, never retried silently. */
export function callsPermissionsFor(kind: CallsCommand["kind"], incoming: boolean, sdk: number, whatsapp = false): Permission[] {
  const P = PermissionsAndroid.PERMISSIONS;
  // The phone's own recordings: audio files on Android 13+, storage before.
  const audio = sdk >= 33 ? P.READ_MEDIA_AUDIO : P.READ_EXTERNAL_STORAGE;
  switch (kind) {
    case "calls.dial": return [P.CALL_PHONE, P.READ_PHONE_STATE, P.READ_CALL_LOG, audio];
    // WhatsApp calls show a saved contact's name: the contacts turn it into the number (migration 0591).
    // App 3 (migration 0594): switching on asks for direct calling too, so the call button dials without a second press.
    case "calls.settings": return [...(incoming ? [P.READ_PHONE_STATE, P.READ_CALL_LOG, audio, P.CALL_PHONE] : []), ...(whatsapp ? [P.READ_CONTACTS] : [])];
    // Which SIMs are in the phone, and the number of each where it tells it (app 7, migration 0665).
    case "calls.sims": return [P.READ_PHONE_STATE, P.READ_PHONE_NUMBERS];
    // Phone alerts (app 4): Android 13+ asks before an app may show notifications.
    case "alerts.register": return sdk >= 33 && P.POST_NOTIFICATIONS ? [P.POST_NOTIFICATIONS] : [];
    default: return [];
  }
}

/**
 * Android takes one permission question at a time: a second one asked meanwhile is cancelled and comes back as refused for
 * good. On a new phone the notifications' question and call logging's came together, so each waits for the one before it.
 */
let asking: Promise<unknown> = Promise.resolve();
function askAndroid(permissions: Permission[]): Promise<Readonly<Record<string, string>>> {
  const answer = asking.then(() => PermissionsAndroid.requestMultiple(permissions));
  asking = answer.catch(() => undefined);
  // Android can only ask over an open screen.
  return answer.catch(() => { throw new Error("activity_required"); });
}

/**
 * Sends one page command to Android. `origin` is the app's own web origin (from its configuration, never from the
 * page): Android keeps it so the after-call card floating over other apps loads only JewelOS (app 4).
 */
export async function sendCallsCommand(command: CallsCommand, origin?: string): Promise<string> {
  const module = native();
  if (!module) throw new Error("calls_unavailable");
  if (Platform.OS !== "android") throw new Error("unsupported_device");
  const permissions = callsPermissionsFor(command.kind, command.kind === "calls.settings" && command.incoming === true, Number(Platform.Version),
    command.kind === "calls.settings" && command.whatsapp === true);
  let shellPermissions: Readonly<Record<string, string>> | undefined;
  if (permissions.length) {
    const result = shellPermissions = await askAndroid(permissions);
    // Dialling works without the call log or the recordings (the call is still placed and logged by the page);
    // only the dialler permission is required for an automatic call, and the app falls back to the dial pad without it.
    // Calls from clients need what they ask for; WhatsApp calls still log numbers without the contacts.
    // Logging every call needs the phone state and the call history; recordings and direct calling are asked for, not required.
    const required: Permission[] = [PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE, PermissionsAndroid.PERMISSIONS.READ_CALL_LOG];
    if (command.kind === "calls.settings" && command.incoming === true && required.some((permission) => result[permission] !== PermissionsAndroid.RESULTS.GRANTED)) {
      // Kept for Call Diagnostics: refused once, or for good.
      await module.command(JSON.stringify({ kind: "calls.status", requestId: command.requestId, shellPermissions })).catch(() => undefined);
      throw new Error(required.some((permission) => result[permission] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? "permission_blocked" : "permission_denied");
    }
  }
  const reply = await module.command(JSON.stringify({ ...command, ...(origin ? { shellOrigin: origin } : {}), ...(shellPermissions ? { shellPermissions } : {}) }));
  const value: unknown = reply ? JSON.parse(reply) : {};
  return JSON.stringify({ kind: "calls.reply", requestId: command.requestId, ok: true, data: value && typeof value === "object" ? value : {} });
}

export function subscribeCalls(listener: (raw: string) => void): () => void {
  const module = native();
  if (!module) return () => {};
  const subscription = new NativeEventEmitter(module).addListener("JewelOSCalls", listener);
  return () => subscription.remove();
}
