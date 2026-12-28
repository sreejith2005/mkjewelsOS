import { useEffect, useRef, useState } from "react";
import { CALL_PHONE_ISSUES, callsTabPath, type CallPhoneProblem } from "@jewelos/core";
import { loadCallPhoneProblems } from "@jewelos/data/customers/calling";
import { PhoneOff } from "@/components/icons";
import { Button, Modal } from "@/components/ui";

const EVERY_MS = 2 * 60_000;
const seenKey = (person: string) => `jewelos.calls.problems-seen.${person}`;
/** Problems already shown to this person on this device; an unreadable store only means they are shown again. */
function seen(person: string): readonly string[] {
  try { const value: unknown = JSON.parse(window.localStorage.getItem(seenKey(person)) ?? "[]"); return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []; } catch { return []; }
}
function remember(person: string, ids: readonly string[]) {
  try { window.localStorage.setItem(seenKey(person), JSON.stringify(ids.slice(0, 200))); } catch { /* shown again next time */ }
}

/**
 * A pop-up on any page the moment somebody's calls stop coming (migration 0656, "Told when a phone's calls stop"): who, why
 * and what to do. Each problem opens it once; a new one opens it again with everything that is still wrong.
 */
export function CallPhoneProblems({ navigate, person }: Readonly<{ navigate: (to: string) => void; person: string }>) {
  const [problems, setProblems] = useState<readonly CallPhoneProblem[]>([]);
  const [open, setOpen] = useState(false);
  const shown = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let alive = true;
    shown.current = new Set(seen(person));
    const read = () => {
      if (document.visibilityState !== "visible") return;
      // Without an answer nothing is said; the phone alert comes on its own way.
      loadCallPhoneProblems().then((next) => {
        if (!alive) return;
        setProblems(next);
        if (next.some((problem) => !shown.current.has(problem.id))) setOpen(true);
        if (!next.length) setOpen(false);
      }, () => undefined);
    };
    const first = window.setTimeout(read, 3_000);
    const timer = window.setInterval(read, EVERY_MS);
    document.addEventListener("visibilitychange", read);
    return () => { alive = false; window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener("visibilitychange", read); };
  }, [person]);
  if (!open || !problems.length) return null;
  const close = () => {
    const ids = problems.map((problem) => problem.id);
    shown.current = new Set([...shown.current, ...ids]);
    remember(person, ids);
    setOpen(false);
  };
  return (
    <Modal onClose={close} title={problems.length === 1 ? "Calls are not coming from 1 phone" : `Calls are not coming from ${problems.length} phones`}>
      <div className="space-y-4" data-testid="call-phone-problems">
        <ul className="max-h-[50dvh] divide-y divide-task-border overflow-y-auto">{problems.map((problem) => (
          <li className="flex items-start gap-3 py-3 text-sm first:pt-0" key={problem.id}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-rose text-tint-rose-ink"><PhoneOff aria-hidden className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block break-words font-bold text-task-text">{problem.name}{problem.department ? <span className="font-normal text-task-text-muted"> · {problem.department}</span> : null}</span>
              <span className="block break-words text-danger">{CALL_PHONE_ISSUES[problem.kind][0]}</span>
              <span className="block break-words text-task-text-muted">{CALL_PHONE_ISSUES[problem.kind][1]}</span>
            </span>
          </li>
        ))}</ul>
        <div className="flex flex-wrap gap-2"><Button className="min-h-11" onClick={() => { close(); navigate(callsTabPath("team")); }} type="button">Open Phones</Button><Button className="min-h-11" onClick={close} type="button" variant="secondary">OK</Button></div>
      </div>
    </Modal>
  );
}
