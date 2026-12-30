import { useEffect, useRef, useState } from "react";
import { PhoneOff } from "@/components/icons";
import { AfterCallSheet } from "./AfterCallSheet";
import { callSessionState, startCallSync, syncCalls, useCallSession } from "./callSession";
import { warmCallForm } from "./callFormData";
import { closeOverlay } from "./nativeCalls";
import { useOfficeSims, usePhoneHistory } from "./phoneHistory";

/**
 * The page inside the after-call card that floats over other apps (app 4, migration 0600). It hands the phone's
 * ended calls to the server and shows the form of the call that just ended, exactly as in the app; when the form is
 * saved or skipped, or there is nothing to fill in, the card closes itself.
 */
export function CallSheetWindow({ allowed, canV2, phoneHistory, person = null }: Readonly<{ allowed: boolean; canV2: boolean; phoneHistory: boolean; person?: string | null }>) {
  const session = useCallSession();
  const [checked, setChecked] = useState(false);
  const hadSheet = useRef(false);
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
      const now = callSessionState();
      if (active && now.finishing && now.round === 0 && Date.now() < until) await look();
    };
    void syncCalls().then(look).finally(() => { if (active) setChecked(true); });
    return () => { active = false; };
  }, [allowed, known]);
  useEffect(() => {
    if (session.sheet) { hadSheet.current = true; return; }
    if (hadSheet.current) { const timer = window.setTimeout(closeOverlay, 400); return () => window.clearTimeout(timer); }
    if (checked) { const timer = window.setTimeout(closeOverlay, 2_000); return () => window.clearTimeout(timer); }
    return undefined;
  }, [session.sheet, checked]);

  return (
    <main className="min-h-[100dvh] bg-task-bg text-task-text">
      {session.sheet ? <AfterCallSheet key={session.sheet.callId} target={session.sheet} /> : (
        <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-6 text-center" role="status">
          {!allowed ? <><PhoneOff aria-hidden className="size-8 text-task-text-muted" /><p className="text-sm">Calls are not switched on for your account.</p></>
            : checked ? <p className="text-sm text-task-text-muted">Nothing to fill in for this call.</p>
            : <><span aria-hidden className="size-8 animate-spin rounded-full border-2 border-gold border-t-transparent" /><p className="text-sm text-task-text-muted">Saving the call…</p></>}
        </div>
      )}
    </main>
  );
}
