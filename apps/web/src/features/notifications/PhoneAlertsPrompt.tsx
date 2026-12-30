import { useEffect, useRef, useState } from "react";
import { BellRinging, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { onPhoneReturn, sendNativeCalls } from "@/features/calling/nativeCalls";
import { browserAlertState, browserAlertsStarted, turnOnBrowserAlerts } from "./browserAlerts";
import { phoneAlertsAvailable, phoneAlertsStatus, startPhoneAlerts } from "./phoneAlerts";

/** What the phone or browser still has to allow; null when alerts are on or cannot be. */
type Need = "allow" | "blocked" | "install" | "app_notifications" | "app_background" | "app_autostart";

const TEXT: Readonly<Record<Need, readonly [title: string, text: string, action: string | null]>> = {
  allow: ["Allow notifications", "Get your tasks and reminders on this device, even when JewelOS is closed.", "Allow"],
  blocked: ["Notifications are blocked", "On an iPhone: Settings, Notifications, JewelOS, Allow Notifications. In a browser: press the icon beside the address and allow notifications.", null],
  install: ["Get reminders on this iPhone", "Press Share, then Add to Home Screen. Open JewelOS from that icon and allow notifications.", null],
  app_notifications: ["Allow notifications", "Get your tasks and reminders on this phone, even when JewelOS is closed.", "Open settings"],
  app_background: ["Keep JewelOS running", "Allow JewelOS to run in the background, so reminders and calls come on time.", "Allow"],
  app_autostart: ["One more switch", "This phone stops apps in the background. Switch JewelOS on in the list that opens.", "Open the list"],
};
/**
 * Advice that has no button is shown at most once a week; running in the background, once closed with "Not now", at most once
 * a day; another question once each time JewelOS starts.
 */
const DAY = 86_400_000;
const pause = (need: Need) => !TEXT[need][2] ? 7 * DAY : need === "app_background" || need === "app_autostart" ? DAY : 0;
const seenKey = (need: Need) => `jewelos.alertsPrompt.${need}`;
function seenRecently(need: Need): boolean {
  try { return Date.now() - Number(window.localStorage.getItem(seenKey(need)) ?? 0) < pause(need); } catch { return false; }
}

async function appNeed(profileId: string): Promise<Need | null> {
  // Registers this phone; Android asks for its notification permission here, the first time.
  const status = await startPhoneAlerts(profileId) ?? await phoneAlertsStatus();
  return !status.notifications ? "app_notifications" : !status.battery ? "app_background" : status.autostart === "ask" ? "app_autostart" : null;
}
async function browserNeed(profileId: string): Promise<Need | null> {
  await startPhoneAlerts(profileId);
  const state = await browserAlertState(profileId);
  if (state === "on" || state === "unavailable" || !await browserAlertsStarted()) return null;
  return state === "off" ? "allow" : state;
}

/**
 * Phone alerts are on for everyone (owner 2026-12-23): there is no switch. When JewelOS starts, this device is
 * registered by itself, and only what the phone's own maker insists on asking is asked here, once: the browsers show
 * their permission question only after a press.
 */
export function PhoneAlertsPrompt({ profileId }: Readonly<{ profileId: string }>) {
  const [need, setNeed] = useState<Need | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = useRef(false);
  const look = useRef(() => undefined as void);
  // A question of Android's is up: some phones do not say when it is answered, so it is looked at for a minute.
  const [asked, setAsked] = useState(0);
  const app = phoneAlertsAvailable();
  useEffect(() => {
    let alive = true;
    closed.current = false;
    const read = () => { void (app ? appNeed(profileId) : browserNeed(profileId)).then((next) => { if (alive && !closed.current) setNeed(next && !seenRecently(next) ? next : null); }).catch(() => undefined); };
    look.current = () => { if (!closed.current) read(); };
    const timer = window.setTimeout(read, 1_500);
    // Back from the phone's questions or settings.
    const onVisible = () => { if (document.visibilityState === "visible") look.current(); };
    if (!app) document.addEventListener("visibilitychange", onVisible);
    const stop = app ? onPhoneReturn(() => look.current()) : () => document.removeEventListener("visibilitychange", onVisible);
    return () => { alive = false; window.clearTimeout(timer); stop(); };
  }, [app, profileId]);
  useEffect(() => {
    if (!asked || !need) return;
    const every = window.setInterval(() => look.current(), 3_000);
    const enough = window.setTimeout(() => window.clearInterval(every), 60_000);
    return () => { window.clearInterval(every); window.clearTimeout(enough); };
  }, [asked, need]);
  if (!need) return null;
  const [title, text, action] = TEXT[need];
  const close = () => {
    closed.current = true;
    if (pause(need)) try { window.localStorage.setItem(seenKey(need), String(Date.now())); } catch { /* asked again next time */ }
    setNeed(null);
  };
  const allow = async () => {
    setBusy(true); setError(null);
    try {
      if (need === "allow") {
        const state = await turnOnBrowserAlerts(profileId);
        if (state === "blocked") setNeed("blocked"); else close();
      } else { setAsked(asked + 1); await sendNativeCalls("calls.access", { what: need === "app_background" ? "battery" : need === "app_autostart" ? "autostart" : "app" }); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Notifications could not be switched on. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="alerts-prompt-heading" className="fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-40 mx-auto max-w-md rounded-2xl border border-task-border bg-task-bg p-4 text-task-text shadow-2xl">
      <div className="flex items-start gap-3">
        <BellRinging aria-hidden className="mt-0.5 size-6 shrink-0 text-gold-secondary" />
        <div className="min-w-0 flex-1">
          <h2 className="font-extrabold tracking-[-0.02em]" id="alerts-prompt-heading">{title}</h2>
          <p className="mt-0.5 text-sm text-task-text-muted">{text}</p>
          {error ? <p className="mt-1 text-sm text-danger" role="alert">{error}</p> : null}
        </div>
        <button aria-label="Not now" className="-mr-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-task-muted" onClick={close} type="button"><X aria-hidden className="size-5" /></button>
      </div>
      {action ? <Button className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => void allow()} type="button">{busy ? "One moment…" : action}</Button> : null}
    </section>
  );
}
