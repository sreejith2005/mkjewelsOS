import { useEffect, useState } from "react";
import { MY_PHONE_PROBLEMS, type MyCallPhone } from "@jewelos/core";
import { loadMyCallPhone } from "@jewelos/data/customers/calling";
import { CheckCircle2, CircleAlert, LoaderCircle } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { CALLS_APP_VERSION, callSetupSteps, phoneCannotRecord, sayPhoneCannotRecord } from "./callSetupSteps";
import { nativeCallsVersion, onPhoneReturn, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";
import { retryCallConnection } from "./phoneStatus";

/**
 * Call logging on the phone (owner 2026-12-21, migration 0594): no switches on any screen. In the Android app JewelOS
 * asks, like an app asking for its permissions, whenever something is missing (once per app start if closed), and
 * walks the person through what Android must allow. Once allowed, logging stays on (the app only switches it on). App 3
 * reads every call from Android's call history; an older app is left to its own update prompt.
 * What Android allows is not yet proof that calls arrive: once all is allowed, JewelOS says whether they do (2026-12-30).
 */
/** In CallingHost, in the Android app only. */
export function CallSetupPrompt({ officeNumber = null, person = null }: Readonly<{ officeNumber?: string | null; person?: string | null }>) {
  const version = nativeCallsVersion();
  const [status, setStatus] = useState<NativeCallsStatus | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  // What went wrong belongs to its step: it goes when that step is done.
  const [failed, setFailed] = useState<Readonly<{ step: string; text: string }> | null>(null);
  const [cannotRecord, setCannotRecord] = useState(phoneCannotRecord);
  // A step Android was asked for once and still refuses opens the app's own Android settings instead.
  const [asked, setAsked] = useState("");
  // A silent app changes nothing here: what was read last stays, and Call Diagnostics says that it is silent.
  const read = () => sendNativeCalls<NativeCallsStatus>("calls.status").then(setStatus, () => undefined);
  useEffect(() => {
    if (version < CALLS_APP_VERSION) return;
    void read();
    // Coming back from Android's questions and settings.
    return onPhoneReturn(() => void read());
  }, [version]);
  const steps = status ? callSetupSteps(status).filter((step) => step.key !== "recorder" || step.done || !cannotRecord) : [];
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
    setBusy(true); setFailed(null);
    try {
      if (toSettings) await sendNativeCalls("calls.access", { what: "app" });
      else if (next.key === "calls" || next.key === "recordings" || !status.whatsapp || !status.popup) {
        setStatus(await sendNativeCalls<NativeCallsStatus>("calls.settings", { incoming: true, whatsapp: true, popup: true }));
      } else await sendNativeCalls("calls.access", { what: next.key === "whatsapp" ? "notifications" : next.key === "popup" ? "overlay" : "recorder" });
    } catch (caught) { setFailed({ step: next.key, text: errorMessage(caught) }); }
    setAsked(asked + next.key);
    await read();
    setBusy(false);
  }

  return (
    <Drawer onClose={() => setOpen(false)} title="Allow call logging">
      <div className="space-y-4 text-sm" data-testid="calls-setup">
        <p>{officeNumber ? `JewelOS logs the calls on your office phone (${officeNumber}), with their recordings.` : "JewelOS logs every call on this phone, with its recordings."} Your managers can see them. Once allowed, it stays on.</p>
        <p className="font-semibold">{steps.filter((step) => step.done).length} of {steps.length} allowed{next ? `. Next: ${next.label}` : ""}</p>
        {failed && failed.step === next?.key ? <p className="text-danger" role="alert">{failed.text}</p> : null}
        {ready ? <CallsArriving person={person} /> : null}
        <Button className="min-h-11 w-full" disabled={busy} onClick={() => void (ready ? setOpen(false) : go())} type="button">
          {ready ? "Done" : toSettings ? "Open Android settings" : `Allow ${next?.label.toLowerCase() ?? ""}`}
        </Button>
        {next?.key === "recorder" ? <Button className="min-h-11 w-full" onClick={() => { sayPhoneCannotRecord(); setCannotRecord(true); }} type="button" variant="ghost">This phone cannot record calls</Button> : null}
      </div>
    </Drawer>
  );
}

/** Whether this phone's calls reach JewelOS, in the server's words. Right after the setup the first ones take a moment. */
function CallsArriving({ person }: Readonly<{ person: string | null }>) {
  const [phone, setPhone] = useState<MyCallPhone | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const arriving = !!phone?.synced_at && Date.now() - Date.parse(phone.synced_at) < 15 * 60_000 && !phone.problem;
  const waiting = !arriving && tries < 6;
  useEffect(() => {
    if (arriving || tries >= 6) return;
    let alive = true;
    const timer = window.setTimeout(() => { loadMyCallPhone().then((next) => { if (alive) setPhone(next); }, () => undefined).finally(() => { if (alive) setTries((now) => now + 1); }); }, tries ? 5_000 : 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [arriving, tries]);
  if (arriving) return <p className="flex items-start gap-2" role="status"><CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />Calls reach JewelOS. Last checked {formatDateTime(phone.synced_at!)}.</p>;
  if (waiting) return <p className="flex items-start gap-2 text-task-text-muted" role="status"><LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />Checking that calls reach JewelOS…</p>;
  return (
    <div className="space-y-2" role="status">
      <p className="flex items-start gap-2"><CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />{phone?.problem ? MY_PHONE_PROBLEMS[phone.problem] : phone ? "Everything is allowed, but this phone's calls do not reach JewelOS yet." : "JewelOS could not check whether calls arrive. Look at the internet connection."}</p>
      <Button className="min-h-11 w-full" disabled={busy} onClick={() => { setBusy(true); void retryCallConnection(person).catch(() => undefined).finally(() => { setBusy(false); setTries(0); }); }} type="button" variant="secondary">Retry connection</Button>
    </div>
  );
}
