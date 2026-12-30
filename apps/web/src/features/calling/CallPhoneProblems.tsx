import { useEffect, useRef, useState } from "react";
import { CALL_PHONE_ISSUES, callsTabPath, type CallPhoneProblem } from "@jewelos/core";
import { loadDailyCallPhoneProblems } from "@jewelos/data/customers/calling";
import { PhoneOff } from "@/components/icons";
import { Button, Modal } from "@/components/ui";

/** The day in India, where a new day begins for everybody. */
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * Whose calls do not come, why and what to do (migration 0657): a pop-up once a day, when the person opens JewelOS (owner
 * 2026-12-30). The server counts the day, so a phone and a computer do not show it twice. It never opens while they work:
 * a problem that starts later is a notification, and is in Calls > Team > Phones.
 */
export function CallPhoneProblems({ navigate }: Readonly<{ navigate: (to: string) => void }>) {
  const [problems, setProblems] = useState<readonly CallPhoneProblem[]>([]);
  const asked = useRef("");
  useEffect(() => {
    let alive = true;
    const read = () => {
      // Left open overnight, coming back to it is the next day's opening.
      if (document.visibilityState !== "visible" || asked.current === today()) return;
      asked.current = today();
      // Without an answer nothing is said; the phone alert comes on its own way.
      loadDailyCallPhoneProblems().then((next) => { if (alive && next.length) setProblems(next); }, () => undefined);
    };
    const first = window.setTimeout(read, 3_000);
    document.addEventListener("visibilitychange", read);
    return () => { alive = false; window.clearTimeout(first); document.removeEventListener("visibilitychange", read); };
  }, []);
  if (!problems.length) return null;
  const close = () => setProblems([]);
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
