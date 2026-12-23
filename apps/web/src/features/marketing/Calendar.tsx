import { useState } from "react";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { marketingCampaignPath, workTitle, type CampaignRow, type Work } from "@jewelos/core/marketing";
import { readCampaigns, readWork } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { Loaded, longDay, useLoad, useMarket } from "./kit";

const add = (value: string, days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (value: string) => (new Date(`${value}T00:00:00Z`).getUTCDay() + 6) % 7;
const moveMonth = (value: string, by: number) => new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 10);
const monthTitle = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
type Entry = Readonly<{ id: string; title: string; under: string; link: string | null; look: "campaign" | "done" | "late" | "open" }>;

const entries = (campaigns: readonly CampaignRow[], work: readonly Work[]): ReadonlyMap<string, readonly Entry[]> => {
  const days = new Map<string, Entry[]>();
  const put = (day: string | null, entry: Entry) => { if (day) days.set(day, [...days.get(day) ?? [], entry]); };
  for (const row of campaigns.filter((item) => item.state !== "cancelled")) {
    const link = marketingCampaignPath(row.id);
    put(row.start, { id: `${row.id}s`, title: row.start === row.end ? row.name : `${row.name} starts`, under: "Campaign", link, look: "campaign" });
    if (row.key_date && row.key_date !== row.start && row.key_date !== row.end) put(row.key_date, { id: `${row.id}k`, title: `${row.name}: main day`, under: "Campaign", link, look: "campaign" });
    if (row.end !== row.start) put(row.end, { id: `${row.id}e`, title: `${row.name} ends`, under: "Campaign", link, look: "campaign" });
  }
  for (const item of work) put(item.due_on, { id: item.id, title: workTitle(item), under: item.what === "step" ? `${item.activity} · ${item.campaign}` : item.campaign, link: item.what === "step" ? item.can_open ? marketingCampaignPath(item.campaign_id) : null : marketingCampaignPath(item.id), look: item.is_done ? "done" : item.is_late ? "late" : "open" });
  return days;
};

/** A month of campaigns and work. On a phone it is a list of days. */
export function MarketingCalendar() {
  const { start, go } = useMarket();
  const [month, setMonth] = useState(`${start.today.slice(0, 7)}-01`);
  const [open, setOpen] = useState<string | null>(null);
  const from = add(month, -weekday(month));
  const last = add(moveMonth(month, 1), -1);
  const to = add(last, 6 - weekday(last));
  const campaigns = useLoad(readCampaigns, []);
  const work = useLoad(() => readWork({ from, to, done: true }), [from, to]);
  const days = Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 }, (_, index) => add(from, index));
  const item = (entry: Entry, long = false) => { const text = <><span className={cn("block font-semibold", !long && "truncate")}>{entry.title}</span>{long ? <span className="block text-task-text-muted">{entry.under}{entry.look === "done" ? " · Done" : entry.look === "late" ? " · Late" : ""}</span> : null}</>; const look = cn("block w-full min-w-0 rounded-md border-l-4 px-1.5 text-left text-xs", long ? "min-h-11 py-1.5 text-sm" : "py-0.5", entry.look === "campaign" ? "border-gold bg-gold/15" : entry.look === "done" ? "border-success bg-task-muted text-task-text-muted" : entry.look === "late" ? "border-danger bg-danger/10" : "border-task-border bg-task-muted"); const link = entry.link; return link ? <button className={cn(look, "hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold")} key={entry.id} onClick={() => go(link)} title={entry.title} type="button">{text}</button> : <div className={look} key={entry.id}>{text}</div>; };
  return (
    <>
      <CrmPageHeader title="Calendar" />
      <div className="mb-3 flex items-center gap-2"><Button aria-label="Month before" className="size-11 p-0" onClick={() => setMonth(moveMonth(month, -1))} variant="secondary"><ChevronLeft className="size-4" /></Button><h2 aria-live="polite" className="min-w-40 text-center text-base font-semibold">{monthTitle(month)}</h2><Button aria-label="Next month" className="size-11 p-0" onClick={() => setMonth(moveMonth(month, 1))} variant="secondary"><ChevronRight className="size-4" /></Button>{month.slice(0, 7) === start.today.slice(0, 7) ? null : <Button onClick={() => setMonth(`${start.today.slice(0, 7)}-01`)} variant="ghost">This month</Button>}</div>
      <Loaded state={campaigns}>{(rows) => <Loaded state={work}>{(list) => {
        const on = entries(rows, list.rows);
        const listed = days.filter((date) => date.startsWith(month.slice(0, 7)) && on.has(date));
        return <>
          <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-task-border bg-task-border md:grid">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((text) => <div className="bg-task-muted px-2 py-1 text-xs font-semibold text-task-text-muted" key={text}>{text}</div>)}
            {days.map((date) => { const all = on.get(date) ?? []; return <div className={cn("min-h-28 min-w-0 space-y-1 bg-task-bg p-1.5", !date.startsWith(month.slice(0, 7)) && "opacity-50")} key={date}><span className={cn("inline-grid min-w-6 place-items-center rounded-full px-1 text-xs tabular-nums", date === start.today && "bg-gold font-bold text-on-gold")}>{Number(date.slice(8))}</span>{all.slice(0, 3).map((entry) => item(entry))}{all.length > 3 ? <button className="min-h-6 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => setOpen(date)} type="button">{all.length - 3} more</button> : null}</div>; })}</div>
          <ul className="space-y-4 md:hidden">{listed.map((date) => <li key={date}><h3 className={cn("mb-1.5 text-sm font-semibold", date === start.today && "text-gold-secondary")}>{date === start.today ? "Today" : longDay(date)}</h3><div className="space-y-1.5">{on.get(date)!.map((entry) => item(entry, true))}</div></li>)}</ul>
          {listed.length ? null : <div className="md:hidden"><EmptyState title="Nothing in this month" /></div>}
          {open ? <Drawer onClose={() => setOpen(null)} title={longDay(open)}><div className="space-y-1.5">{on.get(open)?.map((entry) => item(entry, true))}</div></Drawer> : null}
        </>;
      }}</Loaded>}</Loaded>
    </>
  );
}
