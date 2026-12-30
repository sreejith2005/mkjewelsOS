import { useCallback, useEffect, useState } from "react";
import { parsePhoneSims, type OfficeSimAnswer, type OfficeSims, type PhoneHistoryStatus, type PhoneSim } from "@jewelos/core";
import { loadPhoneHistoryStatus, officeSims } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { Drawer } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { nativeCallsAvailable, nativeCallsVersion, sendNativeCalls } from "./nativeCalls";

const OFF: PhoneHistoryStatus = { status: "off", officeNumber: null };
const ON_KEY = "jewelos.calls.phone-history-on";

/** Only whose phone was read, never a number. */
function lastTime(person: string | null): PhoneHistoryStatus | null {
  try {
    const kept = window.localStorage.getItem(ON_KEY);
    return person && kept === person ? { status: "on", officeNumber: null } : person && kept === `${person}|number` ? { status: "on", officeNumber: null, byNumber: true } : null;
  } catch { return null; }
}
function remember(person: string | null, next: PhoneHistoryStatus) {
  try { if (person && next.status === "on") window.localStorage.setItem(ON_KEY, next.byNumber ? `${person}|number` : person); else window.localStorage.removeItem(ON_KEY); } catch { /* asked again next time */ }
}

/**
 * Whether this phone's calls are taken (migrations 0615, 0616): only with "Take calls from the phone's history" and an
 * office phone number in Users. Null while not known yet: calls then wait on the phone, because syncing as "off"
 * would drop the phone's history for someone whose office phone is read. A failed read is tried again.
 * A phone that was read last time, for the same person, starts at once and is checked behind it (the server refuses
 * calls it may not take anyway): the after-call form does not wait for this answer.
 */
export function usePhoneHistory(permission: boolean, person: string | null = null): PhoneHistoryStatus | null {
  const ask = permission && nativeCallsAvailable();
  const [status, setStatus] = useState<PhoneHistoryStatus | null>(() => ask ? lastTime(person) : OFF);
  useEffect(() => {
    if (!ask) { setStatus(OFF); return; }
    setStatus(lastTime(person));
    let active = true;
    let timer: number | null = null;
    const read = () => {
      loadPhoneHistoryStatus().then((next) => { if (active) { setStatus(next); remember(person, next); } }, () => { if (active) timer = window.setTimeout(read, 30_000); });
    };
    read();
    return () => { active = false; if (timer !== null) window.clearTimeout(timer); };
  }, [ask, person]);
  return status;
}

let noticeClosed = false;

/** Chosen for call logging but no office phone in Users: nothing is connected, and the person is told why (once per app start). */
export function NoOfficePhoneNotice({ status }: Readonly<{ status: "no_office_number" | "same_as_personal" }>) {
  const [open, setOpen] = useState(!noticeClosed);
  if (!open) return null;
  const close = () => { noticeClosed = true; setOpen(false); };
  return (
    <Drawer onClose={close} title="No office phone number">
      <div className="space-y-4 text-sm" data-testid="calls-no-office-phone" role="status">
        <p>{status === "same_as_personal"
          ? "Your office phone number in Users is the same as your personal number, so the calls on this phone are not logged."
          : "You don't have an office phone number in Users, so the calls on this phone are not logged."}</p>
        <p>Calls you place with the Call button are still saved.</p>
        <Button className="min-h-11 w-full" onClick={close} type="button">OK</Button>
      </div>
    </Drawer>
  );
}

/** For tests. */
export function resetNoOfficePhoneNoticeForTests() { noticeClosed = false; }

/** The first app that says which SIM a call was on (migration 0665). */
export const SIM_APP_VERSION = 7;
const SIMS_KEY = "jewelos.calls.office-sims";
function lastSims(person: string | null): OfficeSims | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(SIMS_KEY) ?? "null") as { person?: unknown; sims?: unknown } | null;
    return person && kept?.person === person && kept.sims && typeof kept.sims === "object" ? kept.sims as OfficeSims : null;
  } catch { return null; }
}

export type OfficeSimState = Readonly<{
  /** Null while not known: the phone's calls wait. */ sims: OfficeSims | null;
  /** The question to the person: which SIM has which number. */ ask: Readonly<{ sims: readonly PhoneSim[]; numbers: OfficeSimAnswer["numbers"] }> | null;
  /** Android refused to name the SIMs. */ error: string | null; retry: () => void; choose: (choices: Readonly<Record<string, string | null>>) => Promise<void>;
}>;

/**
 * Whose number each SIM of this phone has, when the company takes calls by official number (migration 0665). What was known
 * last time is used while it is asked again; the server refuses other SIMs' calls anyway. An app before 7 names no SIM: its
 * calls wait on the phone for the update.
 */
export function useOfficeSims(active: boolean, person: string | null): OfficeSimState {
  const [state, setState] = useState<Pick<OfficeSimState, "sims" | "ask" | "error">>({ sims: null, ask: null, error: null });
  const [round, setRound] = useState(0);
  const take = useCallback((list: readonly PhoneSim[], answer: OfficeSimAnswer) => {
    const open = Object.values(answer.sims).includes(true) ? [] : list.filter((sim) => answer.sims[sim.key] === null);
    setState({ sims: answer.sims, ask: open.length && answer.numbers.length ? { sims: open, numbers: answer.numbers } : null, error: null });
    try { if (person) window.localStorage.setItem(SIMS_KEY, JSON.stringify({ person, sims: answer.sims })); } catch { /* asked again next time */ }
  }, [person]);
  useEffect(() => {
    if (!active) { setState({ sims: null, ask: null, error: null }); return; }
    if (nativeCallsVersion() < SIM_APP_VERSION) { setState({ sims: {}, ask: null, error: null }); return; }
    setState({ sims: lastSims(person), ask: null, error: null });
    let alive = true, timer: number | null = null;
    sendNativeCalls("calls.sims").then(parsePhoneSims).then(
      (list) => { const read = () => { officeSims(list).then((answer) => { if (alive) take(list, answer); }, () => { if (alive) timer = window.setTimeout(read, 30_000); }); }; read(); },
      (caught: unknown) => { if (alive) setState((now) => ({ ...now, error: errorMessage(caught) })); });
    return () => { alive = false; if (timer !== null) window.clearTimeout(timer); };
  }, [active, person, round, take]);
  const choose = useCallback(async (choices: Readonly<Record<string, string | null>>) => {
    const list = parsePhoneSims(await sendNativeCalls("calls.sims"));
    take(list, await officeSims(list, choices));
    // The app hands calls over by itself: it asks the server at once instead of in five minutes.
    void sendNativeCalls("calls.sims_changed").catch(() => undefined);
  }, [take]);
  return { ...state, retry: useCallback(() => setRound((value) => value + 1), []), choose };
}
