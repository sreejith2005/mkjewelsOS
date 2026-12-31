import { useEffect, useRef, useState, type FormEvent } from "react";
import { callDurationLabel, callPartyName, type CallRecord } from "@jewelos/core";
import { loadCallLog, makeCallClient } from "@jewelos/data/customers/calling";
import { PhoneIncoming, PhoneOff, PhoneOutgoing } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { AfterCallSheet } from "./AfterCallSheet";
import { callSessionState, openCallSheet, startCallSync, syncCalls, useCallSession } from "./callSession";
import { warmCallForm } from "./callFormData";
import { closeOverlay } from "./nativeCalls";
import { useOfficeSims, usePhoneHistory } from "./phoneHistory";

const SHOWN_KEY = "jewelos.calls.card-shown";
/** The call this phone's card showed last, so a redial's card does not come back to it. Only its id. */
function shownLast(): string | null { try { return window.localStorage.getItem(SHOWN_KEY); } catch { return null; } }
function rememberShown(callId: string) { try { window.localStorage.setItem(SHOWN_KEY, callId); } catch { /* shown again at worst */ } }
/** A call's end as its history tells it leaves out the ringing, and the card takes a moment to open. */
const JUST_ENDED_MS = 120_000;

/** The person's own call that just ended and still asks for something: its form, or whose number it is. */
async function callJustEnded(person: string, since: number): Promise<CallRecord | null> {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [call] = (await loadCallLog({ from: today, to: today, staff: person }, 0, 1)).rows;
  if (!call || call.id === shownLast() || call.saved_at || Date.parse(call.ended_at ?? call.dialed_at) < since) return null;
  // A missed call waits under To fill in; a colleague's number is nobody's client.
  if ((call.direction === "inbound" && call.answered !== true) || (!call.client && call.contact?.staff)) return null;
  return call;
}

/**
 * The page inside the after-call card that floats over other apps (app 4, migration 0600). It hands the phone's
 * ended calls to the server and shows the form of the call that just ended, exactly as in the app; when the form is
 * saved or skipped, or there is nothing to fill in, the card closes itself. JewelOS behind it, or the app's own service,
 * may have handed the call over first: then the call is read from the person's own log. Since app 9 (owner 2026-12-31) the
 * card also comes after a call with a number JewelOS does not know: it is saved as a client first, then its form opens.
 */
export function CallSheetWindow({ allowed, canV2, phoneHistory, person = null }: Readonly<{ allowed: boolean; canV2: boolean; phoneHistory: boolean; person?: string | null }>) {
  const session = useCallSession();
  const [checked, setChecked] = useState(false);
  const hadSheet = useRef(false);
  const [stranger, setStranger] = useState<CallRecord | null>(null);
  const opened = useRef(Date.now());
  const history = usePhoneHistory(allowed && phoneHistory, person);
  const reading = history?.status === "on";
  const byNumber = reading && !!history.byNumber;
  const { sims } = useOfficeSims(byNumber, person);
  const known = history !== null && (!byNumber || sims !== null);
  useEffect(() => { if (allowed) warmCallForm(); }, [allowed]);
  useEffect(() => (allowed && known ? startCallSync({ canV2, phoneHistory: reading, ...(byNumber && sims ? { sims } : {}) }) : undefined), [allowed, known, canV2, reading, byNumber, sims]);
  useEffect(() => {
    if (!allowed || !known) return;
    let active = true;
    // The phone may still be writing the call: look twice, and while it says so for up to 12 seconds, before deciding
    // there is nothing to fill in.
    const until = Date.now() + 12_000;
    const look = async (): Promise<void> => {
      await new Promise((resolve) => window.setTimeout(resolve, 2_500));
      await syncCalls();
      if (await found()) return;
      const now = callSessionState();
      if (active && now.finishing && now.round === 0 && Date.now() < until) await look();
    };
    // The form opens by itself from what was just handed over; otherwise the log says which call it was.
    const found = async (): Promise<boolean> => {
      if (!active || callSessionState().sheet) return true;
      const call = person ? await callJustEnded(person, opened.current - JUST_ENDED_MS).catch(() => null) : null;
      if (!active || !call || callSessionState().sheet) return !!callSessionState().sheet;
      if (call.client) openCallSheet({ callId: call.id, store: "v1", clientCode: call.client.code, clientName: call.client.name, fromQueue: false });
      else { rememberShown(call.id); setStranger(call); }
      return true;
    };
    void syncCalls().then(async () => { if (!await found()) await look(); }).finally(() => { if (active) setChecked(true); });
    return () => { active = false; };
  }, [allowed, known, person]);
  useEffect(() => {
    if (session.sheet) { hadSheet.current = true; rememberShown(session.sheet.callId); return; }
    if (stranger) return;
    if (hadSheet.current) { const timer = window.setTimeout(closeOverlay, 400); return () => window.clearTimeout(timer); }
    if (checked) { const timer = window.setTimeout(closeOverlay, 2_000); return () => window.clearTimeout(timer); }
    return undefined;
  }, [session.sheet, checked, stranger]);

  return (
    <main className="min-h-[100dvh] bg-task-bg text-task-text">
      {session.sheet ? <AfterCallSheet key={session.sheet.callId} target={session.sheet} /> : stranger ? (
        <NewNumber call={stranger} onSaved={(call) => {
          if (call.client) openCallSheet({ callId: call.id, store: "v1", clientCode: call.client.code, clientName: call.client.name, fromQueue: false });
          setStranger(null);
        }} onSkip={closeOverlay} />
      ) : (
        <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-6 text-center" role="status">
          {!allowed ? <><PhoneOff aria-hidden className="size-8 text-task-text-muted" /><p className="text-sm">Calls are not switched on for your account.</p></>
            : checked ? <p className="text-sm text-task-text-muted">Nothing to fill in for this call.</p>
            : <><span aria-hidden className="size-8 animate-spin rounded-full border-2 border-gold border-t-transparent" /><p className="text-sm text-task-text-muted">Saving the call…</p></>}
        </div>
      )}
    </main>
  );
}

/** A call with a number that is no client yet: a name makes it one and its form opens; otherwise it stays in the Call log. */
function NewNumber({ call, onSaved, onSkip }: Readonly<{ call: CallRecord; onSaved: (call: CallRecord) => void; onSkip: () => void }>) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Type the client's name."); return; }
    setBusy(true); setError(null);
    try { onSaved(await makeCallClient(call.id, name.trim())); }
    catch (caught) { setError(errorMessage(caught)); setBusy(false); }
  };
  const Direction = call.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
  return (
    <form className="space-y-5 px-5 pb-6 pt-5" onSubmit={(event) => void save(event)}>
      <div>
        <h1 className="text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em]">New number</h1>
        <p className="mt-2 break-words text-lg font-bold tabular-nums">{callPartyName(call)}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-task-text-muted"><Direction aria-hidden className="size-4" />{call.device_outcome}{call.duration_seconds ? `, ${callDurationLabel(call.duration_seconds)}` : ""}</p>
      </div>
      <label className="block"><span className="label">Client name</span>
        <input className="field min-h-12" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
      </label>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      <div className="space-y-2">
        <Button className="min-h-12 w-full rounded-2xl text-base" disabled={busy} type="submit">{busy ? "Saving…" : "Save as client"}</Button>
        <Button className="min-h-11 w-full" onClick={onSkip} type="button" variant="ghost">Not a client</Button>
      </div>
    </form>
  );
}
