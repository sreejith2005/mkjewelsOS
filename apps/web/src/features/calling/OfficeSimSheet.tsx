import { useState } from "react";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer } from "@/features/customers/crmUi";
import { sendNativeCalls } from "./nativeCalls";
import type { OfficeSimState } from "./phoneHistory";

const ELSEWHERE = "none";
let closed = false;

/**
 * "Which SIM is your office number?" (migration 0665): asked once per phone, when the company takes only official numbers'
 * calls and the SIM does not tell its number. "Not in this phone" leaves the phone alone. "Later" asks at the next start.
 */
export function OfficeSimSheet({ office }: Readonly<{ office: Pick<OfficeSimState, "ask" | "error" | "retry" | "choose"> }>) {
  const [open, setOpen] = useState(!closed);
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return null;
  const close = () => { closed = true; setOpen(false); };
  if (!office.ask) return (
    <Drawer onClose={close} title="Allow phone access">
      <div className="space-y-4 text-sm" data-testid="office-sim-refused">
        <p>JewelOS logs only the calls on your office SIM. Allow it to see which SIM is in this phone.</p>
        <Button className="min-h-11 w-full" onClick={office.retry} type="button">Allow</Button>
        <Button className="min-h-11 w-full" onClick={() => void sendNativeCalls("calls.access", { what: "app" }).catch(() => undefined)} type="button" variant="secondary">Open Android settings</Button>
      </div>
    </Drawer>
  );
  const { numbers, sims } = office.ask;
  const chosen = numbers.map((number) => picked[number.id]);
  const twice = chosen.some((sim, at) => sim && sim !== ELSEWHERE && chosen.indexOf(sim) !== at);
  const save = async () => {
    setBusy(true); setError(null);
    try { await office.choose(Object.fromEntries(sims.map((sim) => [sim.key, numbers.find((number) => picked[number.id] === sim.key)?.id ?? null]))); }
    catch (caught) { setError(errorMessage(caught)); setBusy(false); }
  };
  return (
    <Drawer onClose={close} title={numbers.length === 1 ? "Which SIM is your office number?" : "Which SIMs are your office numbers?"}>
      <div className="space-y-5 text-sm" data-testid="office-sim">
        <p>Only calls on your office SIM are logged. Calls on any other SIM stay on this phone.</p>
        {numbers.map((number) => (
          <fieldset key={number.id}>
            <legend className="mb-2 text-base font-bold text-task-text">{number.number}</legend>
            <div className="space-y-2">{[...sims, { key: ELSEWHERE, label: "Not in this phone" }].map((sim) => (
              <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl px-4 text-[15px] font-semibold text-task-text ring-1 ring-inset ring-task-border has-[:checked]:bg-tint-gold has-[:checked]:ring-gold" key={sim.key}>
                <input checked={picked[number.id] === sim.key} className="size-5 shrink-0 accent-gold" name={number.id} onChange={() => setPicked({ ...picked, [number.id]: sim.key })} type="radio" />{sim.label}
              </label>
            ))}</div>
          </fieldset>
        ))}
        {twice || error ? <p className="text-danger" role="alert">{twice ? "Choose a different SIM for each number." : error}</p> : null}
        <Button className="min-h-11 w-full" disabled={busy || twice || chosen.some((sim) => !sim)} onClick={() => void save()} type="button">Save</Button>
        <Button className="min-h-11 w-full" onClick={close} type="button" variant="ghost">Later</Button>
      </div>
    </Drawer>
  );
}

/** For tests. */
export function resetOfficeSimSheetForTests() { closed = false; }
