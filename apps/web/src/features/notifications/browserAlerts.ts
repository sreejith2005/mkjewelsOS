import { BROWSER_ALERT_REGISTRATION_KEY as KEY } from "./alertRegistrationStorage";
import { loadBrowserAlertKey, registerBrowserAlerts, unregisterBrowserAlerts } from "@jewelos/data/notifications/browserAlerts";
import { nativeCallsVersion } from "@/features/calling/nativeCalls";

/**
 * Alerts from the browser itself (web push, migration 0603): iPhone from the Home Screen icon, and Chrome, Edge,
 * Firefox or Safari elsewhere. Not in the Android app, which has its own alerts (0600).
 * `install`: an iPhone or iPad opened in the browser: it must be added to the Home Screen first.
 */
export type BrowserAlertState = "on" | "off" | "blocked" | "install" | "unavailable";

const saved = (): string | null => { try { return window.localStorage.getItem(KEY); } catch { return null; } };
const save = (profileId: string | null) => { try { if (profileId) window.localStorage.setItem(KEY, profileId); else window.localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const appleTouch = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function currentBrowserPushEndpoint(): Promise<string | null> {
  return supported() ? (await subscription())?.endpoint ?? null : null;
}

async function subscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration ? registration.pushManager.getSubscription() : null;
}

export async function browserAlertState(profileId: string): Promise<BrowserAlertState> {
  if (nativeCallsVersion() > 0) return "unavailable";
  if (!supported()) return appleTouch() ? "install" : "unavailable";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && saved() === profileId && await subscription() ? "on" : "off";
}

function keyBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function register(profileId: string): Promise<void> {
  const key = await loadBrowserAlertKey();
  if (!key) throw new Error("Phone alerts are not started yet. Ask your administrator.");
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  const current = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const { endpoint, keys } = current.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("This browser cannot show alerts");
  await registerBrowserAlerts({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
  save(profileId);
}

/** From a button press only: the browser asks for permission then, and iPhone refuses it any other way. */
export async function turnOnBrowserAlerts(profileId: string): Promise<BrowserAlertState> {
  if (await Notification.requestPermission() !== "granted") return Notification.permission === "denied" ? "blocked" : "off";
  await register(profileId);
  return "on";
}

/**
 * After sign-in: alerts are on for everyone (owner 2026-12-23), so a browser that already allows notifications is
 * registered for the person who is signed in now, without asking anything.
 */
export async function resumeBrowserAlerts(profileId: string): Promise<void> {
  if (nativeCallsVersion() > 0 || !supported() || Notification.permission !== "granted") return;
  if (saved() === profileId && await subscription()) return;
  await register(profileId);
}

/** Has the administrator started sending? Nobody is asked for a permission that would bring nothing. */
export async function browserAlertsStarted(): Promise<boolean> {
  return Boolean(await loadBrowserAlertKey());
}

/** Signing out: this browser stops getting the person's alerts. */
export async function stopBrowserAlerts(): Promise<void> {
  if (nativeCallsVersion() > 0 || !supported()) return;
  save(null);
  const current = await subscription();
  if (current) await Promise.allSettled([unregisterBrowserAlerts(current.endpoint), current.unsubscribe()]);
}
