import { useState, type FormEvent } from "react";
import { MessageSquarePlus, Star } from "lucide-react";
import {
  addCrmV2Remark, createCrmV2FollowUp, loadCrmV2Tab, withdrawCrmV2Remark,
  type CrmV2FollowUpKind, type CrmV2Remark,
} from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer, ErrorPanel, Pill } from "@/features/customers/crmUi";
import { followUpLabel, formatDateTime } from "@/features/customers/format";
import { indiaToday, useCrmWorkspace, useServerRead } from "@/features/crm/CrmShared";

const KINDS: readonly CrmV2FollowUpKind[] = ["hot", "cold", "call_later", "three_month", "retry", "no_show", "not_bought", "other"];

/** A day and a time in India as an instant. */
export function indiaInstant(day: string, time: string): string {
  return new Date(`${day}T${time || "11:00"}:00+05:30`).toISOString();
}

/** Create follow-up: kind, India day and time, reason, and who does it (the person by default). */
export function FollowUpDrawer({ clientCode, clientName, onClose, onDone }: { clientCode: string; clientName: string; onClose: () => void; onDone: () => void }) {
  const workspace = useCrmWorkspace();
  const [kind, setKind] = useState<CrmV2FollowUpKind>("hot");
  const [day, setDay] = useState(indiaToday());
  const [time, setTime] = useState("11:00");
  const [reason, setReason] = useState("");
  const [assignee, setAssignee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) { setError("Say what the follow-up is for."); return; }
    if (!day) { setError("Choose the follow-up date."); return; }
    setBusy(true); setError(null);
    try {
      await createCrmV2FollowUp({ clientCode, kind, dueAt: indiaInstant(day, time), reason: reason.trim(), assignedTo: assignee || null });
      onDone();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer description={clientName} onClose={onClose} title="Create follow-up">
      <form className="space-y-3" id="crm-v2-follow-up" onSubmit={(event) => void submit(event)}>
        <label className="block"><span className="label">Kind</span>
          <select className="field" data-autofocus onChange={(event) => setKind(event.target.value as CrmV2FollowUpKind)} value={kind}>
            {KINDS.map((item) => <option key={item} value={item}>{followUpLabel(item)}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className="label">Date</span><input className="field" min={indiaToday()} onChange={(event) => setDay(event.target.value)} type="date" value={day} /></label>
          <label className="block"><span className="label">Time</span><input className="field" onChange={(event) => setTime(event.target.value)} type="time" value={time} /></label>
        </div>
        <label className="block"><span className="label">What is it for</span>
          <textarea className="field min-h-24" maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Show the new bridal collection" value={reason} />
        </label>
        <label className="block"><span className="label">Who follows up</span>
          <select className="field" onChange={(event) => setAssignee(event.target.value)} value={assignee}>
            <option value="">Me</option>
            {(workspace.info?.staff ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        {error ? <ErrorPanel message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save follow-up"}</Button>
        </div>
      </form>
    </Drawer>
  );
}

export function RemarkDrawer({ clientCode, clientName, onClose, onDone }: { clientCode: string; clientName: string; onClose: () => void; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [important, setImportant] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!body.trim()) { setError("Write the remark."); return; }
    setBusy(true); setError(null);
    try { await addCrmV2Remark(clientCode, body.trim(), important); onDone(); onClose(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer description={clientName} onClose={onClose} title="Add remark">
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <label className="block"><span className="label">Remark</span>
          <textarea className="field min-h-32" data-autofocus maxLength={1000} onChange={(event) => setBody(event.target.value)} placeholder="Prefers evening visits; likes antique finish" value={body} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm text-task-text">
          <input checked={important} className="h-4 w-4" onChange={(event) => setImportant(event.target.checked)} type="checkbox" />Important (shown first, on the customer's page)
        </label>
        {error ? <ErrorPanel message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save remark"}</Button>
        </div>
      </form>
    </Drawer>
  );
}

/** Remarks, important first; the author (or a CRM manager) can withdraw one. */
export function RemarksCard({ clientCode, round, onAdd, onChanged }: { clientCode: string; round: number; onAdd: () => void; onChanged: () => void }) {
  const read = useServerRead(() => loadCrmV2Tab(clientCode, "remarks", 0, 5), [clientCode, round]);
  const [error, setError] = useState<string | null>(null);
  const withdraw = async (remark: CrmV2Remark) => {
    setError(null);
    try { await withdrawCrmV2Remark(remark.id); onChanged(); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  return (
    <section className="rounded-xl border border-task-border bg-task-bg p-3" data-testid="crm-v2-remarks">
      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="flex-1 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Remarks{read.data ? ` (${read.data.total})` : ""}</h2>
        <Button className="min-h-11 px-2 text-xs sm:min-h-8" onClick={onAdd} type="button" variant="ghost"><MessageSquarePlus aria-hidden className="h-3.5 w-3.5" />Add remark</Button>
      </div>
      {read.error && !read.data ? <ErrorPanel message={read.error} onRetry={read.reload} /> : null}
      {error ? <ErrorPanel message={error} /> : null}
      {read.data && !read.data.rows.length ? <p className="text-sm text-task-text-muted">No remarks yet.</p> : null}
      <ul className="space-y-2">
        {(read.data?.rows ?? []).map((remark) => (
          <li className="text-sm" key={remark.id}>
            <p className="whitespace-pre-wrap break-words text-task-text">
              {remark.important ? <Pill className="mr-1 align-middle" icon={<Star />} tone="gold">Important</Pill> : null}{remark.body}
            </p>
            <p className="text-xs text-task-text-muted">
              {[remark.created_by, formatDateTime(remark.created_at)].filter(Boolean).join(" · ")}
              {remark.can_withdraw ? <> · <button className="inline-flex min-h-11 items-center font-semibold hover:text-danger hover:underline sm:min-h-0" onClick={() => void withdraw(remark)} type="button">Withdraw</button></> : null}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
