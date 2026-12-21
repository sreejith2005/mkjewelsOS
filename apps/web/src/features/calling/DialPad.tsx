import { useEffect, useState } from "react";
import { Delete, MessageCircle, NotebookPen, Phone, UserPlus } from "lucide-react";
import { dialableNumber, type CallDialResult } from "@jewelos/core";
import { dialNumber } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer, ErrorPanel } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { dialFromPad } from "./callSession";

const KEYS: readonly (readonly [string, string])[] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];

/**
 * The dial pad (migration 0591), like Runo's: type a number; a client shows by name and is called, a number that is
 * nobody can be made a client first ("Create new customer"), or called without saving. "Log a received call" records
 * a call someone took where JewelOS cannot see calls (an iPhone, a computer) and opens its sheet.
 */
export function DialPad({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [found, setFound] = useState<CallDialResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = dialableNumber(typed);

  useEffect(() => {
    setFound(null); setError(null);
    if (!number) return;
    let live = true;
    setLooking(true);
    const timer = window.setTimeout(() => {
      dialNumber(number, "lookup").then((result) => { if (live) setFound(result); }).catch((caught: unknown) => { if (live) setError(errorMessage(caught)); })
        .finally(() => { if (live) setLooking(false); });
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [number]);

  const press = (key: string) => setTyped((current) => (current + key).slice(0, 20));
  const act = async (options: Readonly<{ channel?: "phone" | "whatsapp"; log?: boolean }>) => {
    if (!number) return;
    if (!found?.found && !name.trim()) { setCreating(true); setError("Type the client's name to make them a client."); return; }
    setBusy(true); setError(null);
    try {
      const result = await dialFromPad({ phone: number, name: found?.found ? null : name.trim(), ...options });
      if (result === "not_found") setError("This number could not be saved as a client.");
      else onClose();
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  const client = found?.found ? found.client : null;

  return (
    <Drawer description="Call any number" onClose={onClose} title="Dial pad">
      <div className="mx-auto flex max-w-xs flex-col gap-3" data-testid="dial-pad">
        <div className="flex min-h-[5.5rem] flex-col items-center justify-center rounded-xl border border-task-border px-3 py-2 text-center">
          {client ? (
            <>
              <span className="text-base font-semibold text-task-text">{client.name ?? client.code}</span>
              <span className="text-xs text-task-text-muted">{[client.code, client.city, client.last_contacted_at ? `Last contact ${formatDate(client.last_contacted_at)}` : null].filter(Boolean).join(" · ")}</span>
              {client.do_not_call ? <span className="text-xs font-semibold text-danger">Do not call</span> : null}
            </>
          ) : number && found && !found.found ? (
            creating ? (
              <label className="w-full text-left"><span className="label">Client name</span>
                <input autoFocus className="field" maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Name as the client gives it" value={name} />
              </label>
            ) : (
              <button className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gold/50 px-3 text-sm font-semibold text-gold-secondary hover:bg-gold/10" onClick={() => setCreating(true)} type="button">
                <UserPlus aria-hidden className="size-4" />Create new customer
              </button>
            )
          ) : <span className="text-xs text-task-text-muted">{looking ? "Looking up…" : "Type a number"}</span>}
        </div>

        <div className="flex items-center gap-2 border-b-2 border-gold/60">
          <input aria-label="Number" className="min-w-0 flex-1 bg-transparent py-2 text-center text-2xl font-semibold tracking-wide text-task-text outline-none"
            inputMode="tel" onChange={(event) => setTyped(event.target.value.replace(/[^\d+*# ]/g, "").slice(0, 20))} value={typed} />
          {typed ? <button aria-label="Delete a digit" className="flex size-11 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted" onClick={() => setTyped(typed.slice(0, -1))} type="button"><Delete aria-hidden className="size-5" /></button> : null}
        </div>

        <div className="grid grid-cols-3 gap-2">
          {KEYS.map(([key, letters]) => (
            <button aria-label={key} className="flex h-14 flex-col items-center justify-center rounded-full bg-task-muted text-task-text hover:bg-gold/15 active:bg-gold/25" key={key} onClick={() => press(key)} type="button">
              <span className="text-xl font-semibold leading-none">{key}</span>
              {letters ? <span className="text-[10px] tracking-widest text-task-text-muted">{letters}</span> : null}
            </button>
          ))}
        </div>

        {error ? <ErrorPanel message={error} /> : null}
        <div className="grid grid-cols-2 gap-2">
          <Button className="min-h-12" disabled={!number || busy || looking || !!client?.do_not_call} onClick={() => void act({ channel: "phone" })} type="button">
            <Phone aria-hidden className="h-4 w-4" />{client || !creating ? "Call" : "Create and call"}
          </Button>
          <Button className="min-h-12" disabled={!number || busy || looking || !!client?.do_not_call} onClick={() => void act({ channel: "whatsapp" })} type="button" variant="secondary">
            <MessageCircle aria-hidden className="h-4 w-4" />WhatsApp call
          </Button>
        </div>
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1">
          <Button className="min-h-11 px-2 text-xs" disabled={!number || busy || looking} onClick={() => void act({ log: true })} type="button" variant="ghost">
            <NotebookPen aria-hidden className="h-4 w-4" />Log a received call
          </Button>
          {number && found && !found.found ? <a className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-task-text-muted underline" href={`tel:${number}`}>Call without saving</a> : null}
        </div>
      </div>
    </Drawer>
  );
}
