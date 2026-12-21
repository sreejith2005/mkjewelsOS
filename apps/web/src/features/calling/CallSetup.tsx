import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer } from "@/features/customers/crmUi";
import { nativeCallsVersion, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";
import { openOutside } from "./callSession";

/**
 * Call logging on the phone (owner 2026-12-21, migration 0594): no switches on any screen. In the Android app JewelOS
 * asks, like an app asking for its permissions, whenever something is missing (once per app start if closed), and
 * walks the person through what Android must allow. Once allowed, logging stays on (the app only switches it on). App 3
 * reads every call from Android's call history; an older app is asked to update first.
 */
export const CALLS_APP_VERSION = 3;
export const JEWELOS_APK = "https://github.com/sreejith2005/mkjewelsOS/releases/latest/download/JewelOS.apk";

export function callSetupSteps(status: NativeCallsStatus) {
  return [
    { key: "calls", label: "Calls and call history", done: status.incoming && status.permissions.phone_state && status.permissions.call_log },
    { key: "recordings", label: "Call recordings", done: status.permissions.recordings },
    { key: "whatsapp", label: "WhatsApp calls", done: !!status.whatsapp && !!status.access?.notifications },
    { key: "popup", label: "Open JewelOS when a call ends", done: !!status.popup && !!status.access?.overlay },
  ] as const;
}

/** In CallingHost, in the Android app only. */
export function CallSetupPrompt() {
  const version = nativeCallsVersion();
  const [status, setStatus] = useState<NativeCallsStatus | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A step Android was asked for once and still refuses opens the app's own Android settings instead.
  const [asked, setAsked] = useState("");
  const read = () => sendNativeCalls<NativeCallsStatus>("calls.status").then(setStatus, () => setStatus(null));
  useEffect(() => {
    if (!version) return;
    void read();
    // Coming back from Android's settings.
    const onVisible = () => { if (document.visibilityState === "visible") void read(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [version]);
  const steps = status ? callSetupSteps(status) : [];
  const next = steps.find((step) => !step.done);
  const update = version < CALLS_APP_VERSION;
  const ready = !update && !!status && !next;
  // Opens by itself while something is missing; stays open (to say Done) until the person closes it.
  useEffect(() => { if (status && !ready && open === null) setOpen(true); }, [status, ready, open]);
  if (!status || !open) return null;
  const toSettings = !!next && asked.includes(next.key);

  const go = async () => {
    if (update) { openOutside(JEWELOS_APK); return; }
    if (!next) return;
    setBusy(true); setError(null);
    try {
      if (toSettings) await sendNativeCalls("calls.access", { what: "app" });
      else if (next.key === "calls" || next.key === "recordings" || !status.whatsapp || !status.popup) {
        setStatus(await sendNativeCalls<NativeCallsStatus>("calls.settings", { incoming: true, whatsapp: true, popup: true }));
      } else await sendNativeCalls("calls.access", { what: next.key === "whatsapp" ? "notifications" : "overlay" });
    } catch (caught) { setError(errorMessage(caught)); }
    setAsked(asked + next.key);
    await read();
    setBusy(false);
  };

  return (
    <Drawer onClose={() => setOpen(false)} title="Allow call logging">
      <div className="space-y-4 text-sm" data-testid="calls-setup">
        <p>JewelOS logs every call on this phone, with its recordings. Your managers can see them. Once allowed, it stays on.</p>
        {update ? <p className="text-warning">Install the latest JewelOS app first.</p>
          : <p className="font-semibold">{steps.filter((step) => step.done).length} of {steps.length} allowed{next ? `. Next: ${next.label}` : ""}</p>}
        {error ? <p className="text-danger" role="alert">{error}</p> : null}
        <Button className="min-h-11 w-full" disabled={busy} onClick={() => void (ready ? setOpen(false) : go())} type="button">
          {ready ? "Done" : update ? "Update the app" : toSettings ? "Open Android settings" : `Allow ${next?.label.toLowerCase() ?? ""}`}
        </Button>
      </div>
    </Drawer>
  );
}
