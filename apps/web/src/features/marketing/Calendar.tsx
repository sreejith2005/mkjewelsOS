import { ChevronLeft, ChevronRight } from "lucide-react";
import { label, periodRange, financialYear, financialYearLabel } from "@jewelos/core/marketing";
import { marketingRead } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button } from "@/components/ui";
import { CrmPageHeader, Segmented } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { FilterBar, Loaded, day, useFilters, useLoad, useMarket, type Any } from "./kit";

const add = (value: string, days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (value: string) => (new Date(`${value}T00:00:00Z`).getUTCDay() + 6) % 7;
const moveMonth = (value: string, by: number) => { const date = new Date(`${value.slice(0, 7)}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + by); return date.toISOString().slice(0, 10); };
const monthTitle = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
type View = "year" | "month" | "week" | "day";

/** Everything with a date, from every Marketing record the person may see. Business dates are India's. */
export function MarketingCalendar() {
  const { boot, go, search } = useMarket();
  const { filters, set } = useFilters();
  const view = (search.get("view") ?? "month") as View;
  const at = search.get("on") ?? boot.today;
  const year = financialYear(at);
  const month = periodRange(`m-${at.slice(0, 7)}`)!;
  const start = add(at, -weekday(at));
  const range = view === "year" ? periodRange(`fy-${year}`)! : view === "month" ? { from: add(month.from, -weekday(month.from)), to: add(month.to, 6 - weekday(month.to)) } : view === "week" ? { from: start, to: add(start, 6) } : { from: at, to: at };
  const { from: _from, to: _to, ...rest } = filters;
  const state = useLoad(() => marketingRead<readonly Any[]>("marketing_calendar", { p_from: range.from, p_to: range.to, p_filters: rest as Json }), [range.from, range.to, JSON.stringify(rest)]);
  const step = (by: number) => set({ on: view === "year" ? moveMonth(at, by * 12) : view === "month" ? moveMonth(at, by) : add(at, by * (view === "week" ? 7 : 1)) });
  const title = view === "year" ? financialYearLabel(year) : view === "month" ? monthTitle(at) : view === "week" ? `${day(range.from)} to ${day(range.to)}` : day(at);
  const days = Array.from({ length: Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1 }, (_, index) => add(range.from, index));
  const item = (row: Any, index: number, long = false) => <button className={cn("block w-full rounded-md border-l-2 bg-task-muted px-1.5 py-1 text-left text-xs hover:bg-gold/10", row.done ? "border-success text-task-text-muted" : row.day < boot.today ? "border-danger" : "border-gold", !long && "truncate")} key={index} onClick={() => go(row.link)} title={`${label(row.kind)}: ${row.title}`} type="button"><span className="font-semibold">{label(row.kind)}</span> {row.title}{row.done ? " (done)" : ""}</button>;
  return (
    <>
      <CrmPageHeader title="Marketing Calendar" />
      <FilterBar keys={["brand_id", "campaign_id", "branch_id", "channel_id", "workstream_id", "agency_id", "owner_id"]} />
      <div className="mb-3 flex flex-wrap items-center gap-2"><Segmented label="View" onChange={(next) => set({ view: next })} options={[{ value: "year", label: "Year" }, { value: "month", label: "Month" }, { value: "week", label: "Week" }, { value: "day", label: "Day" }]} value={view} /><Button aria-label="Earlier" className="size-10 p-0" onClick={() => step(-1)} variant="secondary"><ChevronLeft className="size-4" /></Button><Button aria-label="Later" className="size-10 p-0" onClick={() => step(1)} variant="secondary"><ChevronRight className="size-4" /></Button><h2 className="text-base font-semibold">{title}</h2><Button onClick={() => set({ on: null })} variant="ghost">Today</Button></div>
      <Loaded state={state}>{(rows) => {
        const on = new Map<string, Any[]>();
        for (const row of rows) on.set(row.day, [...(on.get(row.day) ?? []), row]);
        if (view === "year") return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 12 }, (_, index) => moveMonth(range.from, index)).map((first) => { const items = rows.filter((row) => row.day.startsWith(first.slice(0, 7))); const main = items.filter((row) => ["campaign_start", "exhibition", "event"].includes(row.kind)); return <section className="rounded-xl border border-task-border bg-task-bg p-3" key={first}><button className="mb-2 flex w-full justify-between text-sm font-semibold hover:underline" onClick={() => set({ view: "month", on: first })} type="button"><span>{monthTitle(first)}</span><span className="font-normal text-task-text-muted">{items.length}</span></button><div className="space-y-1">{main.slice(0, 6).map((row, index) => item(row, index))}</div></section>; })}</div>;
        if (view === "day") return <div className="space-y-1">{(on.get(at) ?? []).map((row, index) => item(row, index, true))}{on.get(at)?.length ? null : <p className="text-sm text-task-text-muted">Nothing on this day.</p>}</div>;
        return <>
          <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-task-border bg-task-border md:grid">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((text) => <div className="bg-task-muted px-2 py-1 text-xs font-semibold text-task-text-muted" key={text}>{text}</div>)}
            {days.map((date) => { const items = on.get(date) ?? []; const shown = view === "week" ? items : items.slice(0, 4); return <div className={cn("min-h-28 space-y-1 bg-task-bg p-1.5", view === "month" && !date.startsWith(at.slice(0, 7)) && "opacity-50")} key={date}><button className={cn("rounded-full px-1.5 text-xs tabular-nums hover:underline", date === boot.today && "bg-gold font-bold text-on-gold")} onClick={() => set({ view: "day", on: date })} type="button">{Number(date.slice(8))}</button>{shown.map((row, index) => item(row, index, view === "week"))}{items.length > shown.length ? <button className="text-xs font-semibold text-gold-secondary" onClick={() => set({ view: "day", on: date })} type="button">{items.length - shown.length} more</button> : null}</div>; })}</div>
          <ul className="space-y-3 md:hidden">{days.filter((date) => on.has(date)).map((date) => <li key={date}><h3 className="mb-1 text-sm font-semibold">{day(date)}</h3><div className="space-y-1">{on.get(date)!.map((row, index) => item(row, index, true))}</div></li>)}{on.size ? null : <li className="text-sm text-task-text-muted">Nothing in these days.</li>}</ul></>;
      }}</Loaded>
    </>
  );
}
