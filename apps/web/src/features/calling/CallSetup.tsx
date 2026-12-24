import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer } from "@/features/customers/crmUi";
import { nativeCallsVersion, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";

/**
 * Call logging on the phone (owner 2026-12-21, migration 0594): no switches on any screen. In the Android app JewelOS
 * asks, like an app asking for its permissions, whenever something is missing (once per app start if closed), and
 * walks the person through what Android must allow. Once allowed, logging stays on (the app only switches it on). App 3
 * reads every call from Android's call history; an older app is left to its own update prompt.
 */
export const CALLS_APP_VERSION = 3;

export function callSetupSteps(status: NativeCallsStatus) {
  return [
    { key: "calls", label: "Call history", done: status.incoming && status.permissions.phone_state && status.permissions.call_log },
    { key: "recordings", label: "Call recordings", done: status.permissions.recordings },
    { key: "whatsapp", label: "WhatsApp calls", done: !!status.whatsapp && !!status.access?.notifications },
    { key: "popup", label: "Call form over any screen", done: !!status.popup && !!status.access?.overlay },
    // The Phone app's own auto recording: Android cannot read that switch, so the person is taken there once, and again
    // when answered calls keep coming without a recording. Google's Phone app keeps its recordings: nothing to do.
    { key: "recorder", label: "Phone app recording", done: !!status.google_dialer || status.recorder === "ok" || (!!status.recorder_confirmed && status.recorder !== "missing") },
  ] as const;
}

/** In CallingHost, in the Android app only. */
export function CallSetupPrompt({ officeNumber = null }: Readonly<{ officeNumber?: string | null }>) {
  const version = nativeCallsVersion();
  const [status, setStatus] = useState<NativeCallsStatus | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A step Android was asked for once and still refuses opens the app's own Android settings instead.
  const [asked, setAsked] = useState("");
  const read = () => sendNativeCalls<NativeCallsStatus>("calls.status").then(setStatus, () => setStatus(null));
  useEffect(() => {
    if (version < CALLS_APP_VERSION) return;
    void read();
    // Coming back from Android's settings.
    const onVisible = () => { if (document.visibilityState === "visible") void read(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [version]);
  const steps = status ? callSetupSteps(status) : [];
  const next = steps.find((step) => !step.done);
  const ready = !!status && !next;
  // Opens by itself while something is missing; stays open (to say Done) until the person closes it.
  useEffect(() => { if (status && !ready && open === null) setOpen(true); }, [status, ready, open]);
  const toSettings = !!next && asked.includes(next.key);
  // Each step is asked for once by itself, the moment the app opens (owner 2026-12-21: like an app's permissions).
  useEffect(() => { if (open && next && !busy && !toSettings) void go(); }, [open, next?.key, busy, toSettings]);
  if (!status || !open) return null;

  async function go() {
    if (!next || !status) return;
    setBusy(true); setError(null);
    try {
      if (toSettings) await sendNativeCalls("calls.access", { what: "app" });
      else if (next.key === "calls" || next.key === "recordings" || !status.whatsapp || !status.popup) {
        setStatus(await sendNativeCalls<NativeCallsStatus>("calls.settings", { incoming: true, whatsapp: true, popup: true }));
      } else await sendNativeCalls("calls.access", { what: next.key === "whatsapp" ? "notifications" : next.key === "popup" ? "overlay" : "recorder" });
    } catch (caught) { setError(errorMessage(caught)); }
    setAsked(asked + next.key);
    await read();
    setBusy(false);
  }

  return (
    <Drawer onClose={() => setOpen(false)} title="Allow call logging">
      <div className="space-y-4 text-sm" data-testid="calls-setup">
        <p>{officeNumber ? `JewelOS logs the calls on your office phone (${officeNumber}), with their recordings.` : "JewelOS logs every call on this phone, with its recordings."} Your managers can see them. Once allowed, it stays on.</p>
        <p className="font-semibold">{steps.filter((step) => step.done).length} of {steps.length} allowed{next ? `. Next: ${next.label}` : ""}</p>
        {error ? <p className="text-danger" role="alert">{error}</p> : null}
        <Button className="min-h-11 w-full" disabled={busy} onClick={() => void (ready ? setOpen(false) : go())} type="button">
          {ready ? "Done" : toSettings ? "Open Android settings" : `Allow ${next?.label.toLowerCase() ?? ""}`}
        </Button>
      </div>
    </Drawer>
  );
}
