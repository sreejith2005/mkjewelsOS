import { useEffect, useState } from "react";
import { Bell, CheckCircle2 } from "@/components/icons";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { sendNativeCalls } from "@/features/calling/nativeCalls";
import { BrowserAlertsCard } from "./BrowserAlertsCard";
import { phoneAlertsAvailable, phoneAlertsStatus, startPhoneAlerts, type PhoneAlertsStatus } from "./phoneAlerts";

/**
 * Phone alerts in the Android app (migration 0600): whether this phone shows JewelOS notifications in the phone's
 * notification shade, and the two Android switches it needs. Elsewhere, the browser's own alerts (0603).
 */
export function PhoneAlertsCard() {
  const { profile } = useAuth();
  const [status, setStatus] = useState<PhoneAlertsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const available = phoneAlertsAvailable();
  useEffect(() => {
    if (!available) return;
    const read = () => { void phoneAlertsStatus().then(setStatus).catch(() => undefined); };
    read();
    const onVisible = () => { if (document.visibilityState === "visible") read(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [available]);
  if (!profile) return null;
  if (!available) return <BrowserAlertsCard profileId={profile.id} />;
  const on = Boolean(status?.device_id && status.notifications);
  const turnOn = async () => {
    setBusy(true); setError(null);
    try { setStatus(await startPhoneAlerts(profile.id, { force: true })); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Phone alerts could not be switched on"); }
    finally { setBusy(false); }
  };
  const battery = () => { void sendNativeCalls("calls.access", { what: "battery" }).catch(() => undefined); };
  return (
    <section aria-labelledby="phone-alerts-heading" className="ds-card flex flex-wrap items-center gap-3 p-4">
      {on ? <CheckCircle2 aria-hidden className="size-6 text-success" /> : <Bell aria-hidden className="size-6 text-gold-secondary" />}
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold" id="phone-alerts-heading">Phone alerts</h2>
        <p className="text-sm text-task-text-muted">{on ? "On: new notifications also show on this phone, even when JewelOS is closed." : "Off on this phone."}</p>
        {error ? <p className="mt-1 text-sm text-danger" role="alert">{error}</p> : null}
      </div>
      {!on ? <Button disabled={busy} onClick={() => void turnOn()} type="button">{busy ? "Switching on…" : "Turn on phone alerts"}</Button> : null}
      {on && status && !status.battery ? <Button onClick={battery} type="button" variant="secondary">Allow in the background</Button> : null}
    </section>
  );
}
