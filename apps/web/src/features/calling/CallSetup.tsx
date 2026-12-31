import { useEffect, useRef, useState } from "react";
import { MY_PHONE_PROBLEMS, type MyCallPhone } from "@jewelos/core";
import { loadMyCallPhone } from "@jewelos/data/customers/calling";
import { CheckCircle2, CircleAlert, LoaderCircle } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import type { PhoneAlertsStatus } from "@/features/notifications/phoneAlerts";
import { cn } from "@/lib/utils";
import { CALLS_APP_VERSION, REFUSED_GUIDE, phoneCannotRecord, phoneSetupSteps, sayPhoneCannotRecord, type SetupStepKey } from "./callSetupSteps";
import { nativeCallsVersion, onPhoneReturn, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";
import { retryCallConnection } from "./phoneStatus";

/**
 * Call logging on the phone (owner 2026-12-21, migration 0594; locked since 2026-12-31): in the Android app, for people whose
 * calls are taken, JewelOS does not go on until the phone allows everything it needs, like WhatsApp. It shows one step at a
 * time with what to press, looks again whenever the person comes back, and asks again when something is taken away later.
 * Signing out stays possible. A silent app locks nobody out: without its answer nothing is asked.
 * What Android allows is not yet proof that calls arrive: once all is allowed, JewelOS says whether they do (2026-12-30).
 */
/** Android's own questions over JewelOS; every other step is one of its settings. */
const SETTINGS_PERMISSION: Readonly<Partial<Record<SetupStepKey, string>>> = { calls: "Phone, then Call logs,", recordings: "Music and audio (or Files)", contacts: "Contacts" };

/** In CallingHost, in the Android app only. */
export function CallSetupPrompt({ officeNumber = null, person = null, onSignOut }: Readonly<{ officeNumber?: string | null; person?: string | null; onSignOut?: (() => void) | undefined }>) {
  const version = nativeCallsVersion();
  const [phone, setPhone] = useState<Readonly<{ status: NativeCallsStatus; alerts: PhoneAlertsStatus | null }> | null>(null);
  /** Something was missing since JewelOS opened: after the last step it says so once. */
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // What went wrong belongs to its step: it goes when that step is done.
  const [failed, setFailed] = useState<Readonly<{ step: string; text: string }> | null>(null);
  const [cannotRecord, setCannotRecord] = useState(phoneCannotRecord);
  // A step Android was asked for once and still refuses opens the app's own Android settings instead.
  const [asked, setAsked] = useState<ReadonlySet<SetupStepKey>>(new Set());
  // A silent app changes nothing here: what was read last stays, and Call Diagnostics says that it is silent.
  const read = async () => {
    try {
      const [status, alerts] = await Promise.all([sendNativeCalls<NativeCallsStatus>("calls.status"), version >= 4 ? sendNativeCalls<PhoneAlertsStatus>("alerts.status").catch(() => null) : null]);
      setPhone({ status, alerts });
    } catch { /* what was read last stays */ }
  };
  useEffect(() => {
    if (version < CALLS_APP_VERSION) return;
    void read();
    // Coming back from Android's questions and settings.
    return onPhoneReturn(() => void read());
  }, [version]);
  const steps = phone ? phoneSetupSteps(phone.status, phone.alerts, cannotRecord) : [];
  const next = steps.find((step) => !step.done);
  const ready = !!phone && !next;
  useEffect(() => { if (next) setAsking(true); }, [next?.key]);
  const refused = !!next && !next.opens && asked.has(next.key);
  // Android's own questions come by themselves, one after another; before a settings page the person reads what to press.
  useEffect(() => { if (next && !next.opens && !busy && !refused) void go(); }, [next?.key, busy, refused]);
  // On a small phone the later steps start below the screen.
  const currentStep = useRef<HTMLLIElement>(null);
  useEffect(() => { currentStep.current?.scrollIntoView?.({ block: "center" }); }, [next?.key]);
  // Some phones do not say that the person is back: looked at again while a settings page was opened and the step is open.
  const opened = !!next && asked.has(next.key);
  useEffect(() => {
    if (!opened) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, 3_000);
    return () => window.clearInterval(timer);
  }, [opened, next?.key]);
  if (!phone || (ready && !asking)) return null;

  async function go() {
    if (!next || !phone) return;
    const { status } = phone;
    setBusy(true); setFailed(null);
    try {
      // The app's own switches first: Android's settings alone log nothing.
      if (!next.opens ? !refused : !status.whatsapp || !status.popup) await sendNativeCalls<NativeCallsStatus>("calls.settings", { incoming: true, whatsapp: true, popup: true });
      if (next.opens || refused) await sendNativeCalls("calls.access", { what: next.opens ?? "app" });
    } catch (caught) { setFailed({ step: next.key, text: errorMessage(caught) }); }
    setAsked(new Set([...asked, next.key]));
    await read();
    setBusy(false);
  }

  const guide = !next ? [] : refused ? REFUSED_GUIDE(SETTINGS_PERMISSION[next.key] ?? next.label) : next.guide;
  // Android 13 and later greys these two switches out for an app that was not installed from the Play Store.
  const greyed = opened && (next.key === "popup" || next.key === "whatsapp");
  return (
    <Drawer footer={
      <div className="w-full space-y-2">
        <Button className="min-h-12 w-full rounded-2xl text-base" disabled={busy} onClick={() => void (ready ? setAsking(false) : go())} type="button">
          {ready ? "Done" : refused ? "Open Android settings" : next?.opens ? "Open settings" : "Allow"}
        </Button>
        {next?.key === "recorder" ? <Button className="min-h-11 w-full" onClick={() => { sayPhoneCannotRecord(); setCannotRecord(true); }} type="button" variant="ghost">This phone cannot record calls</Button> : null}
        {!ready && onSignOut ? <Button className="min-h-11 w-full" onClick={onSignOut} type="button" variant="ghost">Sign out</Button> : null}
      </div>
    } locked={!ready} onClose={() => setAsking(false)} title="Allow call logging">
      <div className="space-y-4 text-[15px]" data-testid="calls-setup">
        <p>{officeNumber ? `JewelOS logs only the calls on your office number (${officeNumber}), with their recordings.` : "JewelOS logs the calls on your office number, with their recordings."} Your managers can see them.</p>
        <p className="font-semibold" role="status">{steps.filter((step) => step.done).length} of {steps.length} allowed{next ? `. Next: ${next.label}` : ""}</p>
        {ready ? <CallsArriving person={person} /> : null}
        <ol className="space-y-2">{steps.map((step, at) => {
          const current = step.key === next?.key;
          return (
            <li aria-current={current ? "step" : undefined} className={cn("rounded-2xl px-4 py-3", current ? "bg-tint-gold text-tint-gold-ink" : "bg-task-muted text-task-text")} key={step.key} ref={current ? currentStep : undefined}>
              <p className="flex items-center gap-3 font-semibold">
                {step.done ? <CheckCircle2 aria-hidden className="size-6 shrink-0 text-success" /> : <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold", current ? "bg-gold text-on-gold" : "bg-tint-slate text-tint-slate-ink")}>{at + 1}</span>}
                <span className="min-w-0 flex-1">{step.label}</span>{step.done ? <span className="text-xs font-normal text-task-text-muted">Allowed</span> : null}
              </p>
              {current ? <div className="mt-2 space-y-2 pl-9">
                <ol className="list-decimal space-y-1 pl-4">{guide.map((line) => <li key={line}>{line}</li>)}</ol>
                {failed && failed.step === step.key ? <p className="text-danger" role="alert">{failed.text}</p> : null}
                {greyed ? <div className="space-y-2">
                  <p>Is the switch grey? Press App info, then ⋮ at the top right, then Allow restricted settings. Then press Open settings again.</p>
                  <Button className="min-h-11" onClick={() => void sendNativeCalls("calls.access", { what: "app" }).catch(() => undefined)} type="button" variant="secondary">App info</Button>
                </div> : null}
              </div> : null}
            </li>
          );
        })}</ol>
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
