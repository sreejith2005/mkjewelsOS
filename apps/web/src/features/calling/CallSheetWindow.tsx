import { useEffect, useRef, useState } from "react";
import type { CallRecord } from "@jewelos/core";
import { PhoneOff } from "@/components/icons";
import { AfterCallSheet } from "./AfterCallSheet";
import { callSessionState, startCallSync, syncCalls, useCallSession } from "./callSession";
import { warmCallForm } from "./callFormData";
import { JUST_ENDED_MS, NewNumber, callJustEnded, openSheetOf } from "./EndedCall";
import { closeOverlay } from "./nativeCalls";
import { useOfficeSims, usePhoneHistory } from "./phoneHistory";

const SHOWN_KEY = "jewelos.calls.card-shown";
/** The call this phone's card showed last, so a redial's card does not come back to it. Only its id. */
function shownLast(): string | null { try { return window.localStorage.getItem(SHOWN_KEY); } catch { return null; } }
function rememberShown(callId: string) { try { window.localStorage.setItem(SHOWN_KEY, callId); } catch { /* shown again at worst */ } }
/**
 * The page inside the after-call card that floats over other apps (app 4, migration 0600). It hands the phone's
 * ended calls to the server and shows the form of the call that just ended, exactly as in the app; when the form is
 * saved or skipped, or there is nothing to fill in, the card closes itself. JewelOS behind it, or the app's own service,
 * may have handed the call over first: then the call is read from the person's own log. Only apps 4 to 8 open this page:
 * since app 9 the phone shows "Add interaction" itself and the form opens in JewelOS (EndedCall).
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
      const call = person ? await callJustEnded(person, opened.current - JUST_ENDED_MS, { skip: shownLast() }).catch(() => null) : null;
      if (!active || !call || callSessionState().sheet) return !!callSessionState().sheet;
      if (call.client) openSheetOf(call);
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
          openSheetOf(call); setStranger(null);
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
