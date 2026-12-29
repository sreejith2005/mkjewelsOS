import { PHONE_ALERT_REGISTRATION_KEY as KEY } from "./alertRegistrationStorage";
import { supabasePublicConfig } from "@jewelos/api-client";
import { registerPushDevice, unregisterPushDevice } from "@jewelos/data/notifications/phoneAlerts";
import { nativeCallsVersion, overlayBridge, sendNativeCalls } from "@/features/calling/nativeCalls";
import { currentBrowserPushEndpoint, resumeBrowserAlerts, stopBrowserAlerts } from "./browserAlerts";

/** What the Android app reports about phone alerts (app 4, migration 0600). */
export type PhoneAlertsStatus = Readonly<{ installation_id: string; device_id: string | null; notifications: boolean; battery: boolean;
  /** App 6 (migration 0657): the phone maker's own list of apps that may run in the background; "ask" until it was opened once. */
  autostart?: "not_needed" | "ask" | "opened" }>;

type Saved = { profileId: string; deviceId: string };

function saved(): Saved | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    return value && typeof value === "object" && typeof (value as Saved).profileId === "string" && typeof (value as Saved).deviceId === "string" ? value as Saved : null;
  } catch { return null; }
}
function save(value: Saved | null) {
  try { if (value) window.localStorage.setItem(KEY, JSON.stringify(value)); else window.localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/** Phone alerts work in the Android app from version 4 (not in a browser, not in the floating call card). */
export function phoneAlertsAvailable(): boolean {
  return nativeCallsVersion() >= 4 && !overlayBridge();
}

export function phoneAlertsStatus(): Promise<PhoneAlertsStatus> {
  return sendNativeCalls<PhoneAlertsStatus>("alerts.status");
}

/**
 * Registers this phone for the signed-in person, once per person and phone: a new sign-in on the phone replaces the
 * previous person's registration on the server. Android asks for notification permission the first time.
 */
export async function startPhoneAlerts(profileId: string, options: Readonly<{ force?: boolean }> = {}): Promise<PhoneAlertsStatus | null> {
  if (!phoneAlertsAvailable()) { await resumeBrowserAlerts(profileId); return null; }
  const status = await phoneAlertsStatus();
  const known = saved();
  if (!options.force && status.device_id && known?.profileId === profileId && known.deviceId === status.device_id) return status;
  const device = await registerPushDevice(status.installation_id);
  const next = await sendNativeCalls<PhoneAlertsStatus>("alerts.register", {
    url: supabasePublicConfig.url, anonKey: supabasePublicConfig.anonKey, deviceId: device.deviceId, secret: device.secret,
  });
  save({ profileId, deviceId: device.deviceId });
  return next;
}

export async function currentAlertRegistration(): Promise<{ deviceId: string | null; endpoint: string | null }> {
  if (phoneAlertsAvailable()) return { deviceId: (await phoneAlertsStatus()).device_id, endpoint: null };
  return { deviceId: null, endpoint: await currentBrowserPushEndpoint() };
}

/** Signing out: the server forgets this phone and the app stops asking. Never blocks sign-out for long. */
export async function stopPhoneAlerts(): Promise<void> {
  const app = phoneAlertsAvailable();
  if (app) save(null);
  const work = app ? (async () => {
    const status = await phoneAlertsStatus();
    await Promise.allSettled([unregisterPushDevice(status.installation_id), sendNativeCalls("alerts.unregister")]);
  })() : stopBrowserAlerts();
  await Promise.race([work.catch(() => undefined), new Promise((resolve) => window.setTimeout(resolve, 2_500))]);
}
