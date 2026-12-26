/**
 * What this phone allows, told to the server for Team > Phones (migration 0633): in the Android app the steps of
 * "Allow call logging", in a phone's browser only that it is an iPhone or an Android browser. A computer says nothing.
 */
import type { CallPhoneKind, CallPhoneStep } from "@jewelos/core";
import { reportCallPhone } from "@jewelos/data/customers/calling";
import { isJewelOSWebShell } from "@/features/recording/nativeCapture";
import { CALLS_APP_VERSION, callSetupSteps } from "./callSetupSteps";
import { nativeCallsVersion, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";

const DEVICE_KEY = "jewelos.calls.device";
const SENT_KEY = "jewelos.calls.phone-seen";
const AGAIN_MS = 6 * 60 * 60_000;

export function callPhoneKind(): CallPhoneKind | null {
  if (nativeCallsVersion() > 0) return "android_app";
  if (isJewelOSWebShell()) return null;
  // An iPad says "Macintosh", but has a touch screen.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return "iphone";
  return /Android/.test(navigator.userAgent) ? "android_browser" : null;
}

/** Sends the phone's state when it changed, else every six hours. Never blocks or fails anything else. */
export async function reportThisPhone(person: string): Promise<void> {
  const kind = callPhoneKind();
  if (!kind) return;
  try {
    const appVersion = kind === "android_app" ? nativeCallsVersion() : null;
    const setup: Partial<Record<CallPhoneStep, boolean>> = appVersion !== null && appVersion >= CALLS_APP_VERSION
      ? Object.fromEntries(callSetupSteps(await sendNativeCalls<NativeCallsStatus>("calls.status")).map((step) => [step.key, step.done])) : {};
    const state = JSON.stringify([person, kind, appVersion, setup]);
    const sent = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? "null") as { state?: unknown; at?: unknown } | null;
    if (sent?.state === state && typeof sent.at === "number" && Date.now() - sent.at < AGAIN_MS) return;
    let deviceId = window.localStorage.getItem(DEVICE_KEY);
    if (!deviceId) { deviceId = crypto.randomUUID(); window.localStorage.setItem(DEVICE_KEY, deviceId); }
    await reportCallPhone({ deviceId, kind, appVersion, setup });
    window.localStorage.setItem(SENT_KEY, JSON.stringify({ state, at: Date.now() }));
  } catch { /* sent the next time the app opens */ }
}
