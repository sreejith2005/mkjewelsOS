import { useEffect, useState } from "react";
import { Bell, CheckCircle2 } from "@/components/icons";
import { Button } from "@/components/ui";
import { browserAlertState, turnOnBrowserAlerts, type BrowserAlertState } from "./browserAlerts";

export const BROWSER_ALERT_TEXT: Readonly<Record<Exclude<BrowserAlertState, "unavailable">, string>> = {
  on: "On: new notifications also show on this device, even when JewelOS is closed.",
  off: "Off on this device.",
  blocked: "Blocked on this device. Allow notifications for JewelOS in the device's settings, then open this page again.",
  install: "On an iPhone or iPad: press Share, then Add to Home Screen, and open JewelOS from that icon to turn on alerts.",
};

export function useBrowserAlerts(profileId: string | undefined) {
  const [state, setState] = useState<BrowserAlertState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!profileId) return;
    let alive = true;
    browserAlertState(profileId).then((next) => { if (alive) setState(next); }).catch(() => undefined);
    return () => { alive = false; };
  }, [profileId]);
  const turnOn = async () => {
    if (!profileId) return;
    setBusy(true); setError(null);
    try { setState(await turnOnBrowserAlerts(profileId)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Phone alerts could not be switched on"); }
    finally { setBusy(false); }
  };
  return { state, busy, error, turnOn };
}

/** "Phone alerts" for an iPhone and for browsers; the Android app has its own card. */
export function BrowserAlertsCard({ profileId }: Readonly<{ profileId: string }>) {
  const { state, busy, error, turnOn } = useBrowserAlerts(profileId);
  if (!state || state === "unavailable") return null;
  return (
    <section aria-labelledby="phone-alerts-heading" className="ds-card flex flex-wrap items-center gap-3 p-4">
      {state === "on" ? <CheckCircle2 aria-hidden className="size-6 text-success" /> : <Bell aria-hidden className="size-6 text-gold-secondary" />}
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold" id="phone-alerts-heading">Phone alerts</h2>
        <p className="text-sm text-task-text-muted">{BROWSER_ALERT_TEXT[state]}</p>
        {error ? <p className="mt-1 text-sm text-danger" role="alert">{error}</p> : null}
      </div>
      {state === "off" ? <Button disabled={busy} onClick={() => void turnOn()} type="button">{busy ? "Switching on…" : "Turn on phone alerts"}</Button> : null}
    </section>
  );
}
