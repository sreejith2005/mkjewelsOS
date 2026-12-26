import { useRef, useState } from "react";
import { DAY_HALF_LABELS, FOLLOW_UP_CHANNEL_LABEL, FOLLOW_UP_CHANNELS, istDateKey, type ActionItem, type DayHalf, type FollowUpChannel } from "@jewelos/core";
import { createFollowUp, fetchFollowUpOptions, WorkspaceError } from "@jewelos/data";
import { Button, Notice } from "@/components/ui";
import { Drawer } from "./ui";
import { useLoad } from "./useLoad";

/** Turns one suggested action into one task, or one FMS run. A second tap or a rescore returns the same work. */
export function FollowUpDrawer({ item, onClose, onCreated }: { item: ActionItem; onClose: () => void; onCreated: (message: string) => void }) {
  const options = useLoad(() => fetchFollowUpOptions(item.session_id), [item.session_id]);
  const today = istDateKey(new Date());
  const [title, setTitle] = useState(item.action.slice(0, 200));
  const [note, setNote] = useState("");
  const [channel, setChannel] = useState<FollowUpChannel>(FOLLOW_UP_CHANNELS.find((value) => value === item.channel) ?? "call");
  const [ownerId, setOwnerId] = useState("");
  const [supervisorId, setSupervisorId] = useState("");
  const [dueDate, setDueDate] = useState(today);
  const [dueHalf, setDueHalf] = useState<DayHalf>("second_half");
  const [flowId, setFlowId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestKey = useRef<string>(crypto.randomUUID());
  const o = options.data; const supervisors = (o?.supervisors ?? []).filter((person) => person.id !== ownerId);
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const result = await createFollowUp({ analysisId: item.analysis_id, actionIndex: item.action_index, requestKey: requestKey.current, title, note, channel,
        ownerId: ownerId || null, supervisorId: supervisorId || null, dueDate, dueHalf, fmsFlowId: flowId || null });
      onCreated(result.alreadyCreated ? "This action already has a task." : result.fmsReference ? `Workflow ${result.fmsReference} started.` : "Task created.");
    } catch (cause) { setError(cause instanceof WorkspaceError ? cause.message : "The task could not be created."); setBusy(false); }
  };
  return <Drawer footer={<><Button className="flex-1" onClick={onClose} type="button" variant="ghost">Cancel</Button><Button className="flex-1" disabled={busy || !title.trim() || !dueDate} form="si-follow-up" type="submit">{busy ? "Saving…" : flowId ? "Start workflow" : "Create task"}</Button></>} onClose={onClose} title="Assign follow-up">
    <form className="space-y-4" id="si-follow-up" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <label className="block"><span className="label">Task</span><input className="field" data-autofocus maxLength={200} onChange={(e) => setTitle(e.target.value)} required value={title} /></label>
      <label className="block"><span className="label">How</span><select className="field" onChange={(e) => setChannel(e.target.value as FollowUpChannel)} value={channel}>{FOLLOW_UP_CHANNELS.map((value) => <option key={value} value={value}>{FOLLOW_UP_CHANNEL_LABEL[value]}</option>)}</select></label>
      <label className="block"><span className="label">Who</span><select className="field" onChange={(e) => setOwnerId(e.target.value)} value={ownerId}><option value="">The salesperson</option>{o?.owners.filter((person) => !person.is_salesperson).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="label">Due day</span><input className="field" min={today} onChange={(e) => setDueDate(e.target.value)} required type="date" value={dueDate} /></label>
        <label className="block"><span className="label">By</span><select className="field" onChange={(e) => setDueHalf(e.target.value as DayHalf)} value={dueHalf}><option value="first_half">{DAY_HALF_LABELS.first_half} (3 PM)</option><option value="second_half">{DAY_HALF_LABELS.second_half} (9 PM)</option></select></label>
      </div>
      {supervisors.length ? <label className="block"><span className="label">Keep informed (optional)</span><select className="field" onChange={(e) => setSupervisorId(e.target.value)} value={supervisorId}><option value="">No one</option>{supervisors.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label> : null}
      {o?.flows.length ? <label className="block"><span className="label">FMS workflow instead (optional)</span><select className="field" onChange={(e) => setFlowId(e.target.value)} value={flowId}><option value="">No, a task</option>{o.flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</select></label> : null}
      <label className="block"><span className="label">Note (optional)</span><textarea className="field min-h-20" maxLength={1000} onChange={(e) => setNote(e.target.value)} value={note} /></label>
    </form>
  </Drawer>;
}
