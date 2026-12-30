/**
 * Where this person uses JewelOS, told to the server for Team > Phones (migrations 0633, 0651): in the Android app also
 * the steps of "Allow call logging", elsewhere only that it is an iPhone, an Android browser or a computer.
 */
import { DIAGNOSTICS_APP_VERSION, type CallPhoneFacts, type CallPhoneKind, type CallPhoneStep } from "@jewelos/core";
import { reportCallPhone, reportCallPhoneFacts } from "@jewelos/data/customers/calling";
import { startPhoneAlerts, type PhoneAlertsStatus } from "@/features/notifications/phoneAlerts";
import { isJewelOSWebShell } from "@/features/recording/nativeCapture";
import { CALLS_APP_VERSION, callSetupSteps } from "./callSetupSteps";
import { nativeCallsHealth, nativeCallsVersion, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";

const DEVICE_KEY = "jewelos.calls.device";
const SENT_KEY = "jewelos.calls.phone-seen";
const AGAIN_MS = 6 * 60 * 60_000;

export function callPhoneKind(): CallPhoneKind {
  if (nativeCallsVersion() > 0 || isJewelOSWebShell()) return "android_app";
  // An iPad says "Macintosh", but has a touch screen.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return "iphone";
  return /Android/.test(navigator.userAgent) ? "android_browser" : "computer";
}

type Facts = CallPhoneFacts & Readonly<Record<string, unknown>>;

/**
 * What the app says about its phone, for Call Diagnostics (migration 0668). An app before 8 has no report of its own: what it
 * does say (what Android allows, the battery) is put in the same form, and the rest stays unknown. Null in a browser or a very
 * old app. Fails when the app does not answer. Never a number.
 */
export async function readPhoneFacts(): Promise<Readonly<{ facts: Facts; pushDevice: string | null }> | null> {
  const version = nativeCallsVersion();
  if (version < CALLS_APP_VERSION) return null;
  const started = performance.now();
  const own = version >= DIAGNOSTICS_APP_VERSION ? await sendNativeCalls<Facts>("calls.diagnostics") : null;
  const status = own ? null : await sendNativeCalls<NativeCallsStatus>("calls.status");
  const answered = Math.round(performance.now() - started);
  const alerts = version >= 4 ? await sendNativeCalls<PhoneAlertsStatus>("alerts.status").catch(() => null) : null;
  const allowed = (value: boolean | undefined) => value === undefined ? undefined : value ? "granted" as const : "denied" as const;
  const device = /Android ([\d.]+); ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(navigator.userAgent);
  const page = nativeCallsHealth().problem, at = own?.error?.at;
  const facts: Facts = own ?? (status ? {
    android: device?.[1], model: device && device[2] !== "K" ? device[2] : undefined, bridge: version, logging: status.incoming,
    permissions: { call: allowed(status.permissions.call), phone_state: allowed(status.permissions.phone_state), call_log: allowed(status.permissions.call_log), recordings: allowed(status.permissions.recordings),
      contacts: allowed(status.permissions.contacts), notifications: allowed(alerts?.notifications) },
    access: status.access, dialer: status.google_dialer ? "google" : undefined, recorder: { state: status.recorder },
    service: { registered: alerts ? !!alerts.device_id : undefined }, background: { unrestricted: alerts?.battery },
  } : {});
  return { pushDevice: alerts?.device_id ?? null, facts: { ...facts, answered_ms: answered, ...(page && !(typeof at === "number" && at > page.at) ? { error: page } : {}) } };
}

/** The part of the report that says something new; times and counts change all the time. */
function newsOf({ permissions, access, sim, sims, dialer, service, background, app, error, sync, recorder }: Facts): unknown[] {
  const code = (value: unknown, key: string) => (value as Record<string, unknown> | undefined)?.[key];
  return [permissions, access, sim, sims, dialer, service, background, app, code(error, "code"), code(sync, "error"), code(recorder, "state")];
}

/**
 * "Retry connection": is the app there, is this phone registered for the person, and are its calls handed over now? App 8 starts
 * its background service itself; an older one starts it when the phone is registered again.
 */
export async function retryCallConnection(person: string | null): Promise<void> {
  const version = nativeCallsVersion();
  await sendNativeCalls("calls.status");
  if (version >= DIAGNOSTICS_APP_VERSION && (await sendNativeCalls<{ registered?: boolean }>("calls.restart")).registered) return;
  if (version >= 4 && person) await startPhoneAlerts(person, { force: true });
}

/** Sends the phone's state when it changed, else every six hours (`now`: in any case). Never blocks or fails anything else. */
export async function reportThisPhone(person: string, now = false): Promise<void> {
  const kind = callPhoneKind();
  try {
    const appVersion = kind === "android_app" ? Math.max(1, nativeCallsVersion()) : null;
    const setup: Partial<Record<CallPhoneStep, boolean>> = appVersion !== null && appVersion >= CALLS_APP_VERSION
      ? Object.fromEntries(callSetupSteps(await sendNativeCalls<NativeCallsStatus>("calls.status")).map((step) => [step.key, step.done])) : {};
    const told = kind === "android_app" ? await readPhoneFacts().catch(() => null) : null;
    const state = JSON.stringify([person, kind, appVersion, setup, ...(told ? newsOf(told.facts) : [])]);
    const sent = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? "null") as { state?: unknown; at?: unknown } | null;
    if (!now && sent?.state === state && typeof sent.at === "number" && Date.now() - sent.at < AGAIN_MS) return;
    let deviceId = window.localStorage.getItem(DEVICE_KEY);
    if (!deviceId) { deviceId = crypto.randomUUID(); window.localStorage.setItem(DEVICE_KEY, deviceId); }
    await reportCallPhone({ deviceId, kind, appVersion, setup });
    if (told) await reportCallPhoneFacts(deviceId, told.facts, told.pushDevice);
    window.localStorage.setItem(SENT_KEY, JSON.stringify({ state, at: Date.now() }));
  } catch { /* sent the next time the app opens */ }
}
