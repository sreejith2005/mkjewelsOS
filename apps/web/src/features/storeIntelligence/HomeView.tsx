import { chatFiltersToQuery, chatsInNeed, istDateKey, type ChatFilters, type DayPerson, type LiveNow, type TodayView } from "@jewelos/core";
import type { SiChange } from "@jewelos/core/salesScore/analytics";
import { fetchActionItems, fetchToday } from "@jewelos/data";
import { fetchDay } from "@jewelos/data/recordingLive";
import { CheckCircle2, ClipboardList, Clock, MessagesSquare, Mic, Sparkles, Target, TriangleAlert } from "@/components/icons";
import { CountTile, StatCard } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { siPath } from "./routes";
import { EmptyState, ErrorState, Panel, SkeletonRows } from "./ui";
import { useLoad, type LoadState } from "./useLoad";

/** `better` says which way is good; left out for a figure that is neither good nor bad. */
export function Delta({ change, better }: { change: SiChange | null; better?: "up" | "down" | undefined }) {
  return change ? <span className={cn("text-xs font-bold", !better || change.direction === "flat" ? "text-task-text-muted" : change.direction === better ? "text-success" : "text-danger")}>{change.text}<span className="sr-only"> on the period before</span></span> : null;
}

/** Today only: does somebody need me, what waits for me, and how the day goes by store and person. */
export function HomeView({ live, canRecordUi, isReviewer, navigate }: { /** For those who follow chats live. */ live?: LoadState<LiveNow | null>; canRecordUi: boolean; isReviewer: boolean; navigate: (path: string) => void }) {
  const today = useLoad(fetchToday, [], 20_000); const work = useLoad(() => fetchActionItems({ state: "open" }, 0, 1), []);
  const t = today.data;
  if (today.error && !t) return <ErrorState message={today.error} onRetry={today.reload} />;
  if (!t) return <SkeletonRows label="Loading" rows={4} />;
  const todo = work.data?.counts;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageTitle>{isReviewer ? "Overview" : "My performance"}</PageTitle>
      {canRecordUi && t.can_record ? <Button className="min-h-[54px] w-full px-6 text-[17px] sm:w-auto" onClick={() => navigate(siPath.record())} type="button" variant={isReviewer ? "secondary" : "primary"}><Mic aria-hidden className="size-5" />Start conversation</Button> : null}
    </div>
    {!t.pilot_enabled ? <Notice>Recording is switched off for the business.</Notice> : null}
    {live?.data ? <NeedsYou live={live.data} navigate={navigate} /> : null}
    {isReviewer ? null : <MyCoaching navigate={navigate} view={t} />}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <CountTile icon={ClipboardList} label={todo?.overdue ? `Follow-ups to do, ${todo.overdue} overdue` : "Follow-ups to do"} onClick={() => navigate(siPath.actions())} tone={todo?.overdue ? "rose" : "gold"} value={todo?.open ?? "—"} />
      {t.review_queue === null
        ? <CountTile icon={CheckCircle2} label="Ready today" onClick={() => navigate(siPath.conversations("?stage=ready"))} tone="green" value={t.today.ready} />
        : <CountTile icon={CheckCircle2} label="Chats to review" onClick={() => navigate(siPath.conversations("?review=waiting"))} tone={t.review_queue ? "amber" : "green"} value={t.review_queue} />}
      <CountTile icon={Clock} label="Being prepared" onClick={() => navigate(siPath.conversations("?stage=processing"))} value={t.today.recording + t.today.saving + t.today.processing} />
      {isReviewer ? <CountTile icon={TriangleAlert} label="Chats with a problem" onClick={() => navigate(siPath.conversations("?stage=needs_attention"))} tone={t.today.needs_attention ? "rose" : "slate"} value={t.today.needs_attention} />
        : <CountTile icon={MessagesSquare} label="Recorded today" onClick={() => navigate(siPath.conversations())} value={t.today.total} />}
    </div>
    {isReviewer ? <Day navigate={navigate} /> : null}
  </div>;
}

/** One line that leads to Live, where the alerts are. */
function NeedsYou({ live, navigate }: { live: LiveNow; navigate: (path: string) => void }) {
  const need = chatsInNeed(live.chats); const going = live.chats.length;
  return <section className="ds-card flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
    <div className="min-w-0"><h2 className="text-[22px] font-extrabold tracking-[-0.02em] text-task-text">{need ? `${need} ${need === 1 ? "client needs" : "clients need"} you` : "No client needs you now"}</h2>
      <p className="text-[15px] text-task-text-muted">{going ? `${going} ${going === 1 ? "chat" : "chats"} going on` : "No chat is going on"}</p></div>
    {going ? <Button className="min-h-[54px] w-full px-6 text-[17px] sm:w-auto" onClick={() => navigate(siPath.live())} type="button" variant={need ? "primary" : "secondary"}>Open Live</Button> : null}
  </section>;
}

const sum = (rows: readonly DayPerson[], key: "chats" | "converted" | "follow_up" | "lost") => rows.reduce((total, row) => total + row[key], 0);
function Day({ navigate }: { navigate: (path: string) => void }) {
  const day = useLoad(fetchDay, [], 30_000); const rows = day.data;
  if (day.error && !rows) return <ErrorState message={day.error} onRetry={day.reload} />;
  if (!rows) return <SkeletonRows label="Loading today" rows={3} />;
  const date = istDateKey(new Date()); const open = (more: ChatFilters) => navigate(siPath.conversations(chatFiltersToQuery({ date_from: date, date_to: date, ...more })));
  const stores = [...new Set(rows.map((row) => row.branch_id))].map((id) => { const of = rows.filter((row) => row.branch_id === id); return { id, name: of[0]!.branch_name, of }; }); // Each id comes from a row.
  const active = rows.filter((row) => row.chats); const quiet = rows.filter((row) => !row.chats);
  return <>
    {stores.length > 1 ? <Panel title="Stores today"><DayList label="Stores today" rows={stores.map(({ id, name, of }) => { const now = of.filter((one) => one.recording).length; return { id, name, note: "", live: now ? `${now} recording` : "", chats: sum(of, "chats"), converted: sum(of, "converted"), follow_up: sum(of, "follow_up"), lost: sum(of, "lost"), open: () => open({ branch_id: id }) }; }).sort((a, b) => b.chats - a.chats)} /></Panel> : null}
    <Panel title="People today">{active.length ? <DayList label="People today" rows={active.map((row) => ({ ...row, id: row.id + row.branch_id, note: stores.length > 1 ? row.branch_name : "", live: row.recording ? "Recording" : "", open: () => open({ branch_id: row.branch_id, employee_id: row.id }) }))} /> : <EmptyState title="No chats yet today" />}
      {quiet.length ? <details className="mt-3 text-[15px] text-task-text"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold">No chat yet: {quiet.length}</summary><p className="text-task-text-muted">{quiet.map((row) => row.name).join(", ")}</p></details> : null}</Panel>
  </>;
}
type DayRow = Readonly<{ id: string; name: string; note: string; live: string; chats: number; converted: number; follow_up: number; lost: number; open: () => void }>;
/** One line each, readable on a phone: the name, how the chats ended, and how many there were. */
const DayList = ({ rows, label }: { rows: readonly DayRow[]; label: string }) => <ul aria-label={label} className="divide-y divide-task-border">{rows.map((row) => <li key={row.id}><button className="flex min-h-14 w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left hover:bg-task-muted" onClick={row.open} type="button">
  <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-bold text-task-text">{row.name}{row.live ? <span className="ml-2 whitespace-nowrap text-[13px] text-danger">{row.live}</span> : null}</span>
    <span className="block text-[13px] text-task-text-muted">{[row.note, ...([["converted", "converted"], ["follow_up", "follow up"], ["lost", "lost"]] as const).flatMap(([key, word]) => (row[key] ? [`${row[key]} ${word}`] : []))].filter(Boolean).join(" · ")}</span></span>
  <span className="text-right text-xl font-extrabold tabular-nums text-task-text">{row.chats}<span className="block text-[13px] font-semibold text-task-text-muted">{row.chats === 1 ? "chat" : "chats"}</span></span></button></li>)}</ul>;

function MyCoaching({ view, navigate }: { view: TodayView; navigate: (path: string) => void }) {
  const c = view.coaching;
  if (!c.reviewed) return null;
  return <div className="grid gap-3 sm:grid-cols-3">
    <StatCard icon={Target} label="My average score" onClick={() => navigate(siPath.conversations())} sub={`${c.reviewed} reviewed`} tone="gold" value={c.average_score === null ? "—" : Math.round(c.average_score)} />
    {c.strength ? <StatCard icon={CheckCircle2} label="Doing well" sub={`${c.strength.average.toFixed(1)} out of 10`} tone="green" value={<span className="text-lg">{c.strength.label}</span>} /> : null}
    {c.focus ? <StatCard icon={Sparkles} label="Work on" sub={c.tip?.text ?? `${c.focus.average.toFixed(1)} out of 10`} tone="amber" value={<span className="text-lg">{c.focus.label}</span>} /> : null}
  </div>;
}
