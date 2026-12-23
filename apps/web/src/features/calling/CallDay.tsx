import { percentOf, talkTimeLabel, type CallHome } from "@jewelos/core";
import { loadCallHome, loadCallLog } from "@jewelos/data/customers/calling";
import { BarChart, Card, Progress } from "@/components/kit";
import { formatDate } from "@/features/customers/format";
import { indiaToday, useServerRead } from "@/features/crm/CrmShared";

/** Talk time in a small space: 5760 seconds is "1 h 36". */
export function talkShort(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : minutes ? `${minutes} min` : talkTimeLabel(seconds);
}

const dayIn = (at: string) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
/** The time for today, the day for any other: "7:16 pm", "18 Dec 2026". */
export function whenShort(at: string): string {
  return dayIn(at) === indiaToday() ? new Date(at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : formatDate(at);
}
/** When a client is due: "2 days late", "Due 5:00 pm", "Due 24 Dec 2026". */
export function dueShort(at: string): string {
  const late = Math.round((Date.parse(indiaToday()) - Date.parse(dayIn(at))) / 86_400_000);
  return late > 0 ? `${late} ${late === 1 ? "day" : "days"} late` : `Due ${whenShort(at)}`;
}

/** The person's own figures for today. Nothing is drawn while they load or if they cannot be read. */
export function useMyDay(round: number) {
  return useServerRead(async () => loadCallHome({ period: "today" }), [round]).data as CallHome | null;
}

export function MyDay({ round }: { round: number }) {
  const totals = useMyDay(round)?.totals;
  if (!totals) return null;
  const items = [["Calls", totals.calls], ["Connected", `${percentOf(totals.connected, totals.calls) ?? 0}%`], ["Talk time", talkShort(totals.talk_seconds)], ["Missed", totals.missed]] as const;
  return <Card title="My day"><dl className="grid grid-cols-2 gap-x-3 gap-y-3.5">{items.map(([label, value]) => <div className="flex min-w-0 flex-col-reverse" key={label}><dt className="text-[13px] text-task-text-muted">{label}</dt><dd className="break-words text-2xl font-extrabold leading-8 tracking-[-0.02em] tabular-nums text-task-text">{value}</dd></div>)}</dl></Card>;
}

/** Clients called today beside those still waiting. */
export function CalledToday({ left, round }: { left: number; round: number }) {
  const called = useMyDay(round)?.customers.total;
  if (called === undefined) return null;
  return <div><Progress done={called} height={10} tone="bg-hero-green" total={called + left} /><p className="mt-1.5 text-[13px] text-task-text-muted">{called} called today</p></div>;
}

const LOG_LIMIT = 100;
/** Today's calls by the hour they started, from the person's own call log; left out when the day has more than one page. */
export function CallsByHour({ me, round }: { me: string; round: number }) {
  const today = indiaToday();
  const data = useServerRead(async () => loadCallLog({ from: today, to: today, staff: me }, 0, LOG_LIMIT), [me, round, today]).data;
  if (!data?.rows?.length || data.total > data.rows.length) return null;
  const hours = data.rows.map((call) => Number(new Date(call.started_at ?? call.dialed_at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit" }).slice(0, 2)));
  const last = Math.max(...hours);
  const first = Math.min(Math.min(...hours), Math.max(0, last - 5));
  const name = (hour: number) => String(hour % 12 || 12);
  const points = Array.from({ length: last - first + 1 }, (_, index) => ({ label: name(first + index), title: `${name(first + index)} ${first + index < 12 ? "am" : "pm"}`, value: hours.filter((hour) => hour === first + index).length }));
  return <Card title="Calls by hour"><BarChart highlight={points.reduce((best, point, index) => point.value > (points[best]?.value ?? 0) ? index : best, 0)} label="Calls by hour today" points={points} tone="green" /></Card>;
}
