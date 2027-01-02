import { useState } from "react";
import { alertGroups, chatsInNeed, groupName, groupNote, istTime, type LiveAlert, type LiveChat } from "@jewelos/core";
import { answerLiveAlert, stepIn } from "@jewelos/data/recordingLive";
import { ChevronDown } from "@/components/icons";
import { Chip, Segmented } from "@/components/kit";
import { Button } from "@/components/ui";

const SHOWN = 2;

/** One group is one running chat: whose it is, what is wrong, what to do, and one button that answers all of it. */
export function AlertGroups({ chats, onChanged, onOpen }: { chats: readonly LiveChat[]; onChanged: () => void; /** Left out on the chat's own page. */ onOpen?: (sessionId: string) => void }) {
  const [by, setBy] = useState<"client" | "person">("client"); const [picked, setPicked] = useState<string | null>(null);
  const groups = alertGroups(chats, by); const need = chatsInNeed(chats);
  if (!groups.length) return onOpen ? <p className="text-[17px] font-bold text-task-text">No client needs you now</p> : null;
  const open = groups.some((chat) => chat.id === picked) ? picked : groups[0]!.id; // There is at least one.
  return <section aria-label="Alerts" aria-live="polite" className="space-y-3">
    {onOpen ? <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-[22px] font-extrabold tracking-[-0.02em] text-task-text">{need ? `${need} ${need === 1 ? "client needs" : "clients need"} you` : "No client needs you now"}</h2>
      {groups.length > 1 ? <Segmented label="Group alerts" onChange={setBy} options={[{ id: "client", label: "By client" }, { id: "person", label: "By salesperson" }]} value={by} /> : null}</div> : null}
    {groups.map((chat, i) => <div className="space-y-2" key={chat.id}>
      {by === "person" && groups[i - 1]?.employee_name !== chat.employee_name ? <h3 className="text-[15px] font-bold text-task-text-muted">{chat.employee_name} · {groups.reduce((sum, other) => sum + (other.employee_name === chat.employee_name ? other.group!.open : 0), 0)} open</h3> : null}
      <Group chat={chat} onChanged={onChanged} open={chat.id === open} {...(onOpen ? { onOpen: () => onOpen(chat.id), onPick: () => setPicked(chat.id) } : {})} />
    </div>)}
  </section>;
}

function Group({ chat, open, onPick, onOpen, onChanged }: { chat: LiveChat; open: boolean; onPick?: () => void; onOpen?: () => void; onChanged: () => void }) {
  const [all, setAll] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const group = chat.group!; // alertGroups gives only chats with one.
  const act = async (work: () => Promise<unknown>, then?: () => void) => { setBusy(true); setError(null); try { await work(); then?.(); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); onChanged(); } };
  const waiting = group.list.filter((alert) => !alert.answer); const shown = all ? group.list : waiting.slice(0, SHOWN); const more = waiting.length - SHOWN; const answered = group.list.length - waiting.length;
  const head = <><span className="min-w-0 flex-1"><span className="block break-words text-xl font-extrabold text-task-text">{groupName(chat)}</span><span className="block text-[15px] text-task-text-muted">{groupNote(chat)}</span></span>
    {group.open ? <Chip tone={group.at_risk ? "rose" : "amber"}>{group.open}<span className="sr-only"> open alerts</span></Chip> : null}</>;
  if (!open) return <button aria-expanded={false} className="ds-card flex min-h-16 w-full items-center gap-3 p-4 text-left" onClick={onPick} type="button">{head}<ChevronDown aria-hidden className="size-5 shrink-0" /></button>;
  return <article aria-label={groupName(chat)} className="ds-card space-y-3 p-4">
    {onOpen ? <button className="flex w-full items-center gap-3 text-left" onClick={onOpen} type="button">{head}</button> : <div className="flex items-center gap-3">{head}</div>}
    <ul className="divide-y divide-task-border">{shown.map((alert) => <Row alert={alert} busy={busy} key={alert.id} onNotUseful={() => void act(() => answerLiveAlert(alert.id, "not_useful"))} />)}</ul>
    {!all && (more > 0 || answered) ? <Button className="-ml-4" onClick={() => setAll(true)} type="button" variant="ghost">{[...(more > 0 ? [`${more} more ${more === 1 ? "alert" : "alerts"}`] : []), ...(answered ? [`${answered} answered`] : [])].join(", ")}</Button> : null}
    {group.going ? <p className="text-[15px] font-bold text-success">{group.going} is going</p> : null}
    {group.at_risk ? <div><p className="mb-2 text-[15px] font-bold text-danger">Sale at risk</p><Button className="min-h-[54px] w-full text-[17px]" disabled={busy} onClick={() => void act(() => stepIn(chat.id), onOpen)} type="button">Step in</Button></div> : null}
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
  </article>;
}

const Row = ({ alert, busy, onNotUseful }: { alert: LiveAlert; busy: boolean; onNotUseful: () => void }) => <li className="space-y-1 py-3 first:pt-0">
  <div className="flex items-center justify-between gap-2"><Chip tone={alert.answer ? "slate" : alert.serious ? "rose" : "amber"}>{alert.title}</Chip><span className="text-[13px] text-task-text-muted">{istTime(alert.created_at)}</span></div>
  <p className="break-words text-base text-task-text">“{alert.quote}”</p>
  <p className="break-words text-[17px] font-bold text-task-text">{alert.advice}</p>
  {alert.answer ? <p className="text-[13px] text-task-text-muted">{alert.answered_by ?? "Somebody"}: {alert.answer === "taken" ? "going" : "not useful"}</p> : <Button className="-ml-4" disabled={busy} onClick={onNotUseful} type="button" variant="ghost">Not useful</Button>}
</li>;
