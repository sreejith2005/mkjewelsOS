import { useState } from "react";
import { ACTION_STATE_LABEL, ACTION_STATES, ACTION_TIMING_LABEL, fmsAssignedWorkPath, type ActionItem, type ActionState, type ActionTiming } from "@jewelos/core";
import { fetchActionItems, markActionDone, WorkspaceError } from "@jewelos/data";
import { fetchSiOptions } from "@jewelos/data/recordingAnalytics";
import { CheckCircle2, Circle, MessageSquareText, Phone, Sparkles, Store, UserPlus, WhatsApp, type IconType } from "@/components/icons";
import { Chip, IconTile, LinkButton, Pills, type Tone } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { FollowUpDrawer } from "./FollowUpDrawer";
import { siPath } from "./routes";
import { EmptyState, ErrorState, Pager, PillSelect, SkeletonRows, useFlash, whenText } from "./ui";
import { useLoad } from "./useLoad";

const CHANNEL_ICON: Readonly<Record<string, IconType>> = { call: Phone, whatsapp: WhatsApp, visit: Store, other: MessageSquareText };
const TIMING_TONE: Readonly<Record<ActionTiming, Tone>> = { today: "rose", this_week: "amber", later: "slate" };

/** One suggested action with what can be done about it. Used here and inside a chat. */
export function ActionRow({ item, navigate, onChanged, onError, showChat, readOnly = false }: { item: ActionItem; navigate: (path: string) => void; onChanged: (message?: string) => void; onError: (message: string) => void; showChat: boolean; readOnly?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const work = item.fms_instance_id ? fmsAssignedWorkPath({ kind: "stage", instanceId: item.fms_instance_id, instanceStageId: null }) : item.task_id ? `/tasks?task_id=${encodeURIComponent(item.task_id)}` : null;
  const mark = async (done: boolean) => {
    setBusy(true);
    try { await markActionDone(item.analysis_id, item.action_index, done); onChanged(); } catch (cause) { onError(cause instanceof WorkspaceError ? cause.message : "That was not saved."); } finally { setBusy(false); }
  };
  return <div className="flex items-start gap-3 py-3">
    <IconTile icon={CHANNEL_ICON[item.channel ?? ""] ?? Sparkles} size={38} tone={item.state === "done" ? "slate" : "gold"} />
    <div className="min-w-0 flex-1 space-y-1">
      <p className="text-[15px] font-bold text-task-text">{item.action}</p>
      {item.reason ? <p className="text-[13px] text-task-text-muted">{item.reason}</p> : null}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-task-text-muted">
        {item.state === "done" ? <Chip tone="green">Done</Chip> : item.timing ? <Chip tone={TIMING_TONE[item.timing]}>{ACTION_TIMING_LABEL[item.timing]}</Chip> : null}
        {item.owner_name ? <span>{item.owner_name}{item.due_at && item.state !== "done" ? `, due ${whenText(item.due_at)}` : ""}</span> : null}
        {showChat ? <LinkButton className="min-h-11 max-w-full md:min-h-6" onClick={() => navigate(siPath.conversation(item.session_id))}><span className="truncate">{[item.title ?? "Open chat", item.owner_name === item.employee_name ? null : item.employee_name].filter(Boolean).join(" · ")}</span></LinkButton> : null}
      </div>
    </div>
    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">
      {work ? <Button onClick={() => navigate(work)} type="button" variant="ghost">Open {item.fms_instance_id ? "work" : "task"}</Button>
        : readOnly ? null : <>
          {item.state === "open" ? <Button aria-label={`Assign: ${item.action}`} className="px-3" disabled={busy} onClick={() => setAssigning(true)} type="button" variant="secondary"><UserPlus aria-hidden className="size-4" />Assign</Button> : null}
          <Button aria-label={`${item.marked ? "Not done" : "Done"}: ${item.action}`} aria-pressed={item.marked} className="size-11 p-0" disabled={busy} onClick={() => void mark(!item.marked)} type="button" variant="ghost">{item.marked ? <CheckCircle2 aria-hidden className="size-6 text-success" weight="fill" /> : <Circle aria-hidden className="size-6" />}</Button>
        </>}
    </div>
    {assigning ? <FollowUpDrawer item={item} onClose={() => setAssigning(false)} onCreated={(message) => { setAssigning(false); onChanged(message); }} /> : null}
  </div>;
}

const LIMIT = 20;
export function ActionsView({ isReviewer, navigate }: { isReviewer: boolean; navigate: (path: string) => void }) {
  const [state, setState] = useState<ActionState>("open");
  const [store, setStore] = useState(""); const [person, setPerson] = useState("");
  const [offset, setOffset] = useState(0);
  const [flash, setFlash] = useFlash(); const [error, setError] = useState<string | null>(null);
  const page = useLoad(() => fetchActionItems({ state, ...(store ? { branch_id: store } : {}), ...(person ? { employee_id: person } : {}) }, offset, LIMIT), [state, store, person, offset]);
  const options = useLoad(async () => (isReviewer ? await fetchSiOptions() : null), [isReviewer]);
  const d = page.data; const people = (options.data?.employees ?? []).filter((item) => !store || item.branch_id === store);
  return <div className="space-y-4">
    <PageTitle>{isReviewer ? "Follow-ups" : "My follow-ups"}</PageTitle>
    <div className="flex flex-wrap items-center gap-2">
      <Pills label="Status" onChange={(value) => { setState(value); setOffset(0); }} options={ACTION_STATES.map((value) => ({ value, label: ACTION_STATE_LABEL[value], count: d?.counts[value] }))} value={state} />
      {(options.data?.branches.length ?? 0) > 1 ? <PillSelect all="All stores" label="Store" onChange={(value) => { setStore(value); setPerson(""); setOffset(0); }} options={options.data!.branches.map(({ id, name }) => ({ value: id, label: name }))} value={store} /> : null}
      {people.length ? <PillSelect all="Everyone" label="Associate" onChange={(value) => { setPerson(value); setOffset(0); }} options={people.map(({ id, name }) => ({ value: id, label: name }))} value={person} /> : null}
      {d?.counts.overdue ? <Chip tone="rose">{d.counts.overdue} overdue</Chip> : null}
    </div>
    {flash ? <Notice tone="success">{flash}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    {page.error && !d ? <ErrorState message={page.error} onRetry={page.reload} /> : !d ? <SkeletonRows label="Loading actions" rows={5} />
      : d.rows.length ? <><ul className="ds-card divide-y divide-task-border px-4">{d.rows.map((item) => <li key={`${item.analysis_id}-${item.action_index}`}><ActionRow item={item} navigate={navigate} onChanged={(message) => { setError(null); if (message) setFlash(message); page.reload(); }} onError={setError} showChat /></li>)}</ul>
        <Pager busy={page.loading} limit={LIMIT} offset={offset} onOffset={setOffset} total={d.counts[state]} /></>
      : <EmptyState title={state === "open" ? "Nothing to do" : state === "assigned" ? "Nothing assigned" : "Nothing done yet"} />}
  </div>;
}
