import { useState } from "react";
import { customerName, decidesLabel, type ChatPeople } from "@jewelos/core";
import { confirmPerson } from "@jewelos/data/recordingLive";
import { Button } from "@/components/ui";

/** Who decides, and names that were said and nobody has confirmed yet. Each with the words that show it. */
export function PeopleBar({ sessionId, people = [], decides = null, onChanged }: Partial<ChatPeople> & { sessionId: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const asked = people.filter((one) => !one.confirmed);
  if (!asked.length && !decides) return null;
  const answer = async (person: number, name: string, ok: boolean) => { setBusy(true); setError(null); try { await confirmPerson(sessionId, person, name, ok); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); onChanged(); } };
  return <div className="mb-3 space-y-2 border-b border-task-border pb-3">
    {decides ? <div><p className="text-[17px] font-bold text-task-text">Decides: {decidesLabel(decides, people)}</p>{decides.quote ? <p className="break-words text-[15px] text-task-text-muted">“{decides.quote}”</p> : null}</div> : null}
    {asked.map((one) => <div className="flex flex-wrap items-center gap-2" key={one.person}>
      <p className="min-w-0 flex-1 basis-40 break-words text-[15px] text-task-text">{customerName(one.person)}: <b>{one.name}?</b>{one.quote ? <span className="block text-task-text-muted">“{one.quote}”</span> : null}</p>
      <Button aria-label={`Yes, ${one.name}`} disabled={busy} onClick={() => void answer(one.person, one.name, true)} type="button" variant="secondary">Yes</Button>
      <Button aria-label={`No, not ${one.name}`} disabled={busy} onClick={() => void answer(one.person, one.name, false)} type="button" variant="ghost">No</Button>
    </div>)}
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
  </div>;
}
