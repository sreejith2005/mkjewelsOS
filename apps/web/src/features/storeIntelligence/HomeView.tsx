import { useState } from "react";
import { formatDuration, type LiveNow, type TodayView } from "@jewelos/core";
import { siChange, siFiltersToQuery, siPeriodRange, siServerFilters, type SiAnalytics, type SiChange, type SiFilters } from "@jewelos/core/salesScore/analytics";
import { fetchToday } from "@jewelos/data";
import { fetchSiAnalytics } from "@jewelos/data/recordingAnalytics";
import { CheckCircle2, ClipboardList, Clock, MessagesSquare, Mic, Sparkles, Target, TriangleAlert } from "@/components/icons";
import { CountTile, LinkButton, Segmented, StatCard } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { AlertGroups } from "./AlertGroups";
import { ChatRow } from "./ChatRow";
import { ComboChart } from "./charts";
import { siPath } from "./routes";
import { EmptyState, ErrorState, Panel, SkeletonRows } from "./ui";
import { useLoad, type LoadState } from "./useLoad";

/** `better` says which way is good; left out for a figure that is neither good nor bad. */
export function Delta({ change, better }: { change: SiChange | null; better?: "up" | "down" | undefined }) {
  return change ? <span className={cn("text-xs font-bold", !better || change.direction === "flat" ? "text-task-text-muted" : change.direction === better ? "text-success" : "text-danger")}>{change.text}<span className="sr-only"> on the period before</span></span> : null;
}
/** Every day of the period; a day without chats is zero, without a score a gap. */
export function daysOf(data: SiAnalytics) {
  const byDate = new Map(data.by_day.map((day) => [day.date, day])); const days: { label: string; day: SiAnalytics["by_day"][number] | undefined }[] = [];
  for (let at = Date.parse(`${data.meta.from}T00:00:00Z`); at <= Date.parse(`${data.meta.to}T00:00:00Z`); at += 86_400_000) {
    const key = new Date(at).toISOString().slice(0, 10);
    days.push({ label: new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }), day: byDate.get(key) });
  }
  return days;
}

/** How this month is going, what needs you, and the latest chats. */
export function HomeView({ live, canRecordUi, navigate }: { /** For those who follow chats live. */ live?: LoadState<LiveNow | null>; canRecordUi: boolean; navigate: (path: string) => void }) {
  const today = useLoad(fetchToday, [], 20_000);
  const t = today.data;
  if (today.error && !t) return <ErrorState message={today.error} onRetry={today.reload} />;
  if (!t) return <SkeletonRows label="Loading" rows={4} />;
  const waiting = t.today.recording + t.today.saving + t.today.processing;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageTitle>Store Intelligence</PageTitle>
      {live && t.today.recording ? <Button className="min-h-12 w-full sm:w-auto" onClick={() => navigate(siPath.live())} type="button" variant="secondary"><span aria-hidden className="size-2.5 animate-pulse rounded-full bg-danger motion-reduce:animate-none" />{t.today.recording} live now</Button> : null}
      {canRecordUi && t.can_record ? <Button className="min-h-12 w-full px-6 text-base sm:w-auto" onClick={() => navigate(siPath.record())} type="button"><Mic aria-hidden className="size-5" />Start conversation</Button> : null}
    </div>
    {!t.pilot_enabled ? <Notice>Recording is switched off for the business.</Notice> : null}
    {live?.data?.chats.length ? <AlertGroups chats={live.data.chats} onChanged={live.reload} onOpen={(id) => navigate(siPath.live(id))} /> : null}
    {t.is_reviewer ? <Month navigate={navigate} /> : <MyCoaching navigate={navigate} view={t} />}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <CountTile icon={MessagesSquare} label="Recorded today" onClick={() => navigate(siPath.conversations())} tone="gold" value={t.today.total} />
      <CountTile icon={Clock} label="Being prepared" onClick={() => navigate(siPath.conversations("?stage=processing"))} value={waiting} />
      {t.review_queue === null
        ? <CountTile icon={CheckCircle2} label="Ready today" onClick={() => navigate(siPath.conversations("?stage=ready"))} tone="green" value={t.today.ready} />
        : <CountTile icon={CheckCircle2} label="To review" onClick={() => navigate(siPath.conversations("?review=waiting"))} tone={t.review_queue ? "amber" : "green"} value={t.review_queue} />}
      <CountTile icon={TriangleAlert} label="Need attention" onClick={() => navigate(siPath.conversations("?stage=needs_attention"))} tone={t.today.needs_attention ? "rose" : "slate"} value={t.today.needs_attention} />
    </div>
    <div className={cn("grid gap-4", t.next_actions.length && "lg:grid-cols-2")}>
      <Panel action={<LinkButton onClick={() => navigate(siPath.conversations())}>See all</LinkButton>} title="Latest chats">
        {t.recent.length ? <ul>{t.recent.slice(0, 5).map((card) => <li key={card.id}><ChatRow card={card} onOpen={() => navigate(siPath.conversation(card.id))} showDate showPerson={t.is_reviewer} /></li>)}</ul> : <EmptyState title="No chats yet" />}
      </Panel>
      {t.next_actions.length ? <Panel action={<LinkButton onClick={() => navigate(siPath.actions())}>See all</LinkButton>} title="Next actions">
        <ul className="space-y-1">{t.next_actions.slice(0, 5).map((item) => <li key={`${item.analysis_id}-${item.action_index}`}><button className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm font-semibold text-task-text hover:bg-task-muted" onClick={() => navigate(siPath.conversation(item.session_id))} type="button"><ClipboardList aria-hidden className="size-5 shrink-0 text-gold-secondary" /><span className="line-clamp-2">{item.action}</span></button></li>)}</ul>
      </Panel> : null}
    </div>
  </div>;
}

function Month({ navigate }: { navigate: (path: string) => void }) {
  const [line, setLine] = useState<"score" | "duration">("score");
  const filters: SiFilters = { period: "month", ...siPeriodRange("month"), branch_ids: [], employee_ids: [] };
  const month = useLoad(() => fetchSiAnalytics(siServerFilters(filters)), [filters.from, filters.to]);
  if (month.error && !month.data) return <ErrorState message={month.error} onRetry={month.reload} />;
  if (!month.data) return <SkeletonRows label="Loading this month" rows={3} />;
  const { current: c, prior: p } = month.data; const days = daysOf(month.data); const minutes = (ms: number | null | undefined) => (ms == null ? null : Math.round(ms / 6000) / 10);
  const average = line === "score" ? c.average_score : minutes(c.average_duration_ms);
  const open = () => navigate(siPath.insights("sales", siFiltersToQuery(filters)));
  return <>
    <div className="grid grid-cols-3 gap-2 sm:gap-3">{([
      ["Average score", c.average_score === null ? "—" : Math.round(c.average_score), siChange(c.average_score, p.average_score, "points"), "up"],
      ["Chats", c.sessions, siChange(c.sessions, p.sessions, "count"), "up"],
      ["Average length", c.average_duration_ms === null ? "—" : formatDuration(c.average_duration_ms), siChange(c.average_duration_ms, p.average_duration_ms, "count"), undefined],
    ] as const).map(([label, value, change, better]) => <button className="ds-card min-w-0 px-3 py-3 text-left transition-shadow hover:shadow-lift sm:px-5 sm:py-4" key={label} onClick={open} type="button">
      <span className="block text-[13px] font-semibold leading-4 text-task-text-muted">{label}</span><span className="mt-1 block text-xl font-extrabold tabular-nums tracking-[-0.02em] text-task-text sm:text-3xl">{value}</span><Delta better={better} change={change} /></button>)}</div>
    {c.sessions ? <Panel action={<Segmented label="Line" onChange={setLine} options={[{ id: "score", label: "Score" }, { id: "duration", label: "Length" }]} value={line} />} info="Bars are chats a day. The line is the day's average; the dotted line is this month's average." title="Chats this month">
      <ComboChart bars={days.map(({ day }) => day?.sessions ?? 0)} domain={line === "score" ? [0, 100] : [0, 5]} format={line === "score" ? (value) => String(Math.round(value)) : (value) => `${Math.round(value * 10) / 10}m`} label="Chats this month" labels={days.map(({ label }) => label)}
        lines={[{ name: line === "score" ? "Score" : "Length", values: days.map(({ day }) => (line === "score" ? day?.average_score ?? null : minutes(day?.average_duration_ms))), className: "stroke-gold" },
          ...(average === null ? [] : [{ name: "Average", values: days.map(() => average), className: "stroke-task-text-muted", dashed: true }])]} />
    </Panel> : null}
  </>;
}

function MyCoaching({ view, navigate }: { view: TodayView; navigate: (path: string) => void }) {
  const c = view.coaching;
  if (!c.reviewed) return null;
  return <div className="grid gap-3 sm:grid-cols-3">
    <StatCard icon={Target} label="My average score" onClick={() => navigate(siPath.conversations())} sub={`${c.reviewed} reviewed`} tone="gold" value={c.average_score === null ? "—" : Math.round(c.average_score)} />
    {c.strength ? <StatCard icon={CheckCircle2} label="Doing well" sub={`${c.strength.average.toFixed(1)} out of 10`} tone="green" value={<span className="text-lg">{c.strength.label}</span>} /> : null}
    {c.focus ? <StatCard icon={Sparkles} label="Work on" sub={c.tip?.text ?? `${c.focus.average.toFixed(1)} out of 10`} tone="amber" value={<span className="text-lg">{c.focus.label}</span>} /> : null}
  </div>;
}
