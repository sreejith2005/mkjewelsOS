import { useEffect, useState, type FormEvent } from "react";
import { callDurationLabel, callPartyName, type CallRecord } from "@jewelos/core";
import { loadCallLog, makeCallClient } from "@jewelos/data/customers/calling";
import { PhoneIncoming, PhoneOutgoing } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer, SkeletonRows } from "@/features/customers/crmUi";
import { callSessionState, openCallSheet, syncCalls } from "./callSession";

/** "Add interaction" was pressed on the phone (app 9): when the call ended, and its number when the phone knew it. */
export type AskedCall = Readonly<{ at: number; number: string | null }>;

/** A call's end as its history tells it leaves out the ringing, and the card takes a moment to open. */
export const JUST_ENDED_MS = 120_000;

/** The person's own call that just ended and still asks for something: its form, or whose number it is. */
export async function callJustEnded(person: string, since: number, options: Readonly<{ skip?: string | null; number?: string | null; asked?: boolean }> = {}): Promise<CallRecord | null> {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const rows = (await loadCallLog({ from: today, to: today, staff: person }, 0, 3)).rows;
  // The phone's number of the call, when it is known: a number may be masked here, its last four digits never are.
  const end = options.number?.replace(/\D/g, "").slice(-4) ?? "";
  const call = rows.find((row) => Date.parse(row.ended_at ?? row.dialed_at) >= since && (end.length < 4 || row.phone.replace(/\D/g, "").endsWith(end)));
  if (!call || call.id === options.skip) return null;
  // Pressed for by the person: whatever call it was.
  if (options.asked) return call;
  // A missed call waits under To fill in; a colleague's number is nobody's client.
  if (call.saved_at || (call.direction === "inbound" && call.answered !== true) || (!call.client && call.contact?.staff)) return null;
  return call;
}

/** The form of a client's call. */
export function openSheetOf(call: CallRecord): void {
  if (call.client) openCallSheet({ callId: call.id, store: "v1", clientCode: call.client.code, clientName: call.client.name, fromQueue: false });
}

const ARRIVES_MS = 15_000;
/**
 * JewelOS was opened from "Add interaction" (owner 2026-12-31): the call's form opens here. The call may still be on its way
 * from the phone, so it is looked for until it is there. A number that is no client yet gets a name first.
 */
export function EndedCall({ asked, person, onClose }: Readonly<{ asked: AskedCall; person: string; onClose: () => void }>) {
  const [stranger, setStranger] = useState<CallRecord | null>(null);
  const [state, setState] = useState<"looking" | "missing" | "saved">("looking");
  useEffect(() => {
    if (state !== "looking") return;
    let alive = true;
    const until = Date.now() + ARRIVES_MS;
    void (async () => {
      while (alive) {
        await syncCalls();
        const call = await callJustEnded(person, asked.at - JUST_ENDED_MS, { number: asked.number, asked: true }).catch(() => null);
        if (!alive) return;
        if (callSessionState().sheet) { onClose(); return; }
        if (call?.saved_at) { setState("saved"); return; }
        if (call?.client) { openSheetOf(call); onClose(); return; }
        if (call) { setStranger(call); return; }
        if (Date.now() > until) { setState("missing"); return; }
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      }
    })();
    return () => { alive = false; };
  }, [asked, person, state]);
  return (
    <Drawer onClose={onClose} title={stranger ? "New number" : "Add interaction"}>
      {stranger ? <NewNumber call={stranger} inDrawer onSaved={(call) => { openSheetOf(call); onClose(); }} onSkip={onClose} />
        : state === "looking" ? <SkeletonRows label="Opening the call" rows={4} />
        : <div className="space-y-4" role="status">
          <p>{state === "saved" ? "This call is already filled in." : "This call has not reached JewelOS yet. It will wait in Calls under To fill in."}</p>
          {state === "missing" ? <Button className="min-h-12 w-full" onClick={() => setState("looking")} type="button">Try again</Button> : null}
          <Button className="min-h-11 w-full" onClick={onClose} type="button" variant="secondary">Close</Button>
        </div>}
    </Drawer>
  );
}

/** A call with a number that is no client yet: a name makes it one and its form opens; otherwise it stays in the Call log. */
export function NewNumber({ call, inDrawer = false, onSaved, onSkip }: Readonly<{ /** The panel around it already has the title. */ inDrawer?: boolean; call: CallRecord; onSaved: (call: CallRecord) => void; onSkip: () => void }>) {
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
    <form className={inDrawer ? "space-y-5" : "space-y-5 px-5 pb-6 pt-5"} onSubmit={(event) => void save(event)}>
      <div>
        {inDrawer ? null : <h1 className="text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em]">New number</h1>}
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
